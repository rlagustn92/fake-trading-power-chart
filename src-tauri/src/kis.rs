//! 한국투자증권(한투) Open API: 국내 주식 실시간 체결(KRX)만 받는다 (0.56.0, 조회 전용).
//!
//! 지키는 것 (alpaca.rs · toss.rs와 같은 원칙):
//! - 키(앱키 · 앱시크릿)는 Windows 자격 증명 관리자에만 저장하고, 화면(JS)으로는 절대 넘기지 않는다.
//! - 부르는 REST 주소는 웹소켓 접속키 발급(`/oauth2/Approval`) 하나뿐이다. 접근 토큰은 받지 않는다 (그 발급 주소가 이 코드에 없다)
//!   → 주문 · 잔고 · 계좌 API는 접근 토큰이 있어야 부를 수 있으니, 이 앱은 그 API를 부를 수단 자체가 없다.
//! - 웹소켓은 한투 실시간 시세 서버(`ops.koreainvestment.com`) 하나, 구독하는 TR은 `H0STCNT0`(국내주식 실시간체결가 KRX) 하나뿐.
//!   내 주문 체결통보처럼 계좌가 걸린 TR은 이 코드에 없다.
//! - 화면이 넘길 수 있는 것은 "볼 종목코드 목록"뿐 (영문 대문자 · 숫자 6자리, 최대 40개 = 한투 세션 한도 41건 안).
//! - 체결은 0.25초마다 (종목, 초, 가격, 매수/매도 구분)으로 묶어서 화면에 보낸다.
//!
//! 확인한 것 (2026-12-07, 가짜 키로): 접속키 발급이 틀리면 HTTP 403 `{"rt_cd":"1","msg1":"유효하지 않은 AppKey입니다.","msg_cd":"EGW00103"}`,
//! 웹소켓에 틀린 접속키로 구독하면 `{"header":{"tr_id":"H0STCNT0",…},"body":{"rt_cd":"1","msg_cd":"OPSP0011","msg1":"invalid approval : …"}}` 뒤 연결을 끊는다.

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_http::reqwest;
use tokio::sync::watch;
use tokio_tungstenite::tungstenite::Message;

const REST_REAL: &str = "https://openapi.koreainvestment.com:9443";
const REST_DEMO: &str = "https://openapivts.koreainvestment.com:29443";
const APPROVAL_PATH: &str = "/oauth2/Approval";
const WS_REAL: &str = "ws://ops.koreainvestment.com:21000/tryitout";
const WS_DEMO: &str = "ws://ops.koreainvestment.com:31000/tryitout";
const TR_ID: &str = "H0STCNT0";
const KEYRING_SERVICE: &str = "fake-trading-power-chart";
const KEYRING_USER: &str = "kis";
const MAX_CODES: usize = 40;
/// 접속키는 24시간 쓸 수 있다 → 20시간 지나면 새로 받는다
const APPROVAL_TTL: Duration = Duration::from_secs(20 * 3600);

// H0STCNT0 한 건의 칸 번호 (한투 공식 예제 open-trading-api ccnl_krx.py의 순서)
const F_CODE: usize = 0; // MKSC_SHRN_ISCD 종목코드
const F_TIME: usize = 1; // STCK_CNTG_HOUR 체결 시각 HHMMSS (한국 시간)
const F_PRICE: usize = 2; // STCK_PRPR 체결가
const F_QTY: usize = 12; // CNTG_VOL 체결 수량
const F_SIDE: usize = 21; // CCLD_DVSN 1 매수 · 3 장전 · 5 매도
const F_DATE: usize = 33; // BSOP_DATE 영업일 YYYYMMDD
const F_MKOP: usize = 34; // NEW_MKOP_CLS_CODE 첫 글자 1 장개시전 · 2 장중 · 3 장종료후 · 4 시간외단일가

#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct Creds {
    appkey: String,
    appsecret: String,
    #[serde(default)]
    demo: bool,
}

#[derive(Default)]
pub struct Stream {
    tx: Mutex<Option<watch::Sender<BTreeSet<String>>>>,
}

/// 받아 둔 접속키 (앱키 · 모의 여부가 같을 때만 다시 쓴다)
struct Approval {
    appkey: String,
    demo: bool,
    key: String,
    at: Instant,
}
static APPROVAL: Mutex<Option<Approval>> = Mutex::new(None);

#[derive(Serialize)]
pub struct KeyStatus {
    saved: bool,
    hint: Option<String>,
    demo: bool,
}

/// 0.25초 동안의 체결 묶음: 종목 c, 체결 시각 t (유닉스 초), 가격 p, 수량 합 q, 구분 d (1 매수 · 5 매도 · 0 그 밖), 건수 n, 장 구분 k
#[derive(Serialize, Clone, Debug, PartialEq)]
struct Tr {
    c: String,
    t: i64,
    p: f64,
    q: f64,
    d: u8,
    n: u32,
    k: String,
}

#[derive(Serialize, Clone)]
struct Status {
    ok: bool,
    msg: String,
    code: Option<String>,
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())
}

fn load_creds() -> Option<Creds> {
    let s = entry().ok()?.get_password().ok()?;
    serde_json::from_str(&s).ok()
}

/// 앱키 앞 4글자 + 끝 4글자만 (앱시크릿은 어떤 형태로도 돌려주지 않음)
fn mask(id: &str) -> String {
    let n = id.chars().count();
    if n <= 10 {
        return "••••".into();
    }
    let head: String = id.chars().take(4).collect();
    let tail: String = id.chars().skip(n - 4).collect();
    format!("{head}…{tail}")
}

fn valid_code(s: &str) -> bool {
    s.len() == 6 && s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
}

fn rest_base(demo: bool) -> &'static str {
    if demo { REST_DEMO } else { REST_REAL }
}

fn ws_url(demo: bool) -> &'static str {
    if demo { WS_DEMO } else { WS_REAL }
}

fn client() -> &'static reqwest::Client {
    static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    C.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent(concat!("fake-trading-power-chart/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("http client")
    })
}

/// 한투 오류 본문에서 알림 글자만 (본문 전체를 화면 · 로그에 넘기지 않음)
fn error_text(status: u16, body: &str) -> String {
    let v: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
    let msg = v["msg1"].as_str().or(v["error_description"].as_str()).unwrap_or("");
    let code = v["msg_cd"].as_str().or(v["error_code"].as_str()).unwrap_or("");
    let msg: String = msg.chars().take(120).collect();
    format!("HTTP {status} {msg} {code}").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 웹소켓 접속키 받기 (이 앱이 부르는 유일한 한투 REST 주소)
async fn issue_approval(c: &Creds) -> Result<String, String> {
    let body = serde_json::json!({ "grant_type": "client_credentials", "appkey": c.appkey, "secretkey": c.appsecret });
    let res = client()
        .post(format!("{}{}", rest_base(c.demo), APPROVAL_PATH))
        .header("content-type", "application/json; charset=utf-8")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| format!("요청 실패: {}", e.without_url()))?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(error_text(status, &text));
    }
    let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
    match v["approval_key"].as_str() {
        Some(k) if !k.is_empty() && k.len() <= 200 => Ok(k.to_string()),
        _ => Err("접속키가 오지 않았어요".into()),
    }
}

/// 받아 둔 접속키 (20시간 안 · 같은 키) 또는 새로 받기
async fn approval(c: &Creds) -> Result<String, String> {
    if let Ok(g) = APPROVAL.lock() {
        if let Some(a) = g.as_ref() {
            if a.appkey == c.appkey && a.demo == c.demo && a.at.elapsed() < APPROVAL_TTL {
                return Ok(a.key.clone());
            }
        }
    }
    let key = issue_approval(c).await?;
    if let Ok(mut g) = APPROVAL.lock() {
        *g = Some(Approval { appkey: c.appkey.clone(), demo: c.demo, key: key.clone(), at: Instant::now() });
    }
    Ok(key)
}

fn forget_approval() {
    if let Ok(mut g) = APPROVAL.lock() {
        *g = None;
    }
}

#[tauri::command]
pub fn kis_key_status() -> KeyStatus {
    match load_creds() {
        Some(c) => KeyStatus { saved: true, hint: Some(mask(&c.appkey)), demo: c.demo },
        None => KeyStatus { saved: false, hint: None, demo: false },
    }
}

/// 키 저장: 먼저 접속키를 실제로 한 번 받아 보고, 성공할 때만 자격 증명 관리자에 저장한다
#[tauri::command]
pub async fn kis_save_key(appkey: String, appsecret: String, demo: bool) -> Result<KeyStatus, String> {
    let appkey = appkey.trim().to_string();
    let appsecret = appsecret.trim().to_string();
    let ok = |s: &str| !s.is_empty() && s.len() <= 512 && s.chars().all(|c| c.is_ascii_graphic());
    if !ok(&appkey) || !ok(&appsecret) {
        return Err("키 형식이 올바르지 않아요 (공백 · 한글 없이 복사해서 붙여넣기)".into());
    }
    let creds = Creds { appkey, appsecret, demo };
    forget_approval();
    approval(&creds).await.map_err(|e| format!("키 확인 실패: {e}"))?;
    entry()?
        .set_password(&serde_json::to_string(&creds).unwrap())
        .map_err(|e| format!("키 저장 실패: {e}"))?;
    Ok(kis_key_status())
}

#[tauri::command]
pub fn kis_delete_key(state: State<'_, Stream>) -> Result<(), String> {
    forget_approval();
    if let Ok(g) = state.tx.lock() {
        if let Some(tx) = g.as_ref() {
            let _ = tx.send(BTreeSet::new()); // 연결을 닫는다
        }
    }
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn status(app: &AppHandle, ok: bool, msg: &str, code: Option<&str>) {
    let _ = app.emit("kis-stream", Status { ok, msg: msg.chars().take(160).collect(), code: code.map(|c| c.to_string()) });
}

/// 볼 종목코드 바꾸기 (빈 목록이면 연결을 닫는다). 처음 부르면 연결을 시작한다
#[tauri::command]
pub fn kis_stream_set(app: AppHandle, state: State<'_, Stream>, codes: Vec<String>) -> Result<(), String> {
    let set: BTreeSet<String> = codes.into_iter().filter(|s| valid_code(s)).take(MAX_CODES).collect();
    let mut g = state.tx.lock().map_err(|_| "잠금 실패".to_string())?;
    if let Some(tx) = g.as_ref() {
        if !tx.is_closed() {
            let _ = tx.send(set);
            return Ok(());
        }
    }
    if set.is_empty() {
        return Ok(());
    }
    let (tx, rx) = watch::channel(set);
    *g = Some(tx);
    tauri::async_runtime::spawn(run(app, rx));
    Ok(())
}

async fn run(app: AppHandle, mut rx: watch::Receiver<BTreeSet<String>>) {
    let mut backoff = 2u64;
    loop {
        if rx.borrow().is_empty() {
            if rx.changed().await.is_err() {
                return;
            }
            continue;
        }
        let Some(creds) = load_creds() else {
            status(&app, false, "no_key", None);
            // 키를 넣거나 목록이 바뀔 때까지 기다린다 (화면이 장중에 다시 부른다)
            if rx.changed().await.is_err() {
                return;
            }
            continue;
        };
        let wait = match approval(&creds).await {
            Err(e) => {
                status(&app, false, &format!("접속키 실패: {e}"), None);
                // 키가 틀림(4xx)이면 오래, 인터넷 문제면 짧게
                if e.contains("HTTP 4") { 300 } else { backoff.max(10) }
            }
            Ok(key) => match session(&app, &mut rx, &key, creds.demo).await {
                Ok(()) => {
                    backoff = 2;
                    0
                }
                Err(e) => {
                    if e.contains("OPSP0011") || e.contains("invalid approval") {
                        forget_approval(); // 접속키가 만료됨 → 다음에 새로
                    }
                    status(&app, false, &e, None);
                    // 같은 앱키로 다른 곳이 이미 붙어 있으면 오래 기다린다
                    if e.contains("ALREADY IN USE") { 120 } else { backoff }
                }
            },
        };
        if wait > 0 {
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(wait)) => {}
                ch = rx.changed() => if ch.is_err() { return; },
            }
            backoff = (backoff * 2).min(60);
        }
        if rx.has_changed().is_err() {
            return;
        }
    }
}

fn sub_msg(key: &str, tr_type: &str, code: &str) -> String {
    serde_json::json!({
        "header": { "approval_key": key, "custtype": "P", "tr_type": tr_type, "content-type": "utf-8" },
        "body": { "input": { "tr_id": TR_ID, "tr_key": code } }
    })
    .to_string()
}

async fn session(app: &AppHandle, rx: &mut watch::Receiver<BTreeSet<String>>, key: &str, demo: bool) -> Result<(), String> {
    let (ws, _) = tokio::time::timeout(Duration::from_secs(15), tokio_tungstenite::connect_async(ws_url(demo)))
        .await
        .map_err(|_| "연결 시간 초과".to_string())?
        .map_err(|e| format!("연결 실패: {e}"))?;
    let (mut w, mut r) = ws.split();
    status(app, true, "connected", None);
    let mut subscribed: BTreeSet<String> = BTreeSet::new();
    let want = rx.borrow().clone();
    sync(&mut w, &mut subscribed, &want, key).await?;

    let mut pending: Vec<Tr> = Vec::new();
    let mut index: HashMap<(String, i64, u64, u8, String), usize> = HashMap::new();
    let mut flush = tokio::time::interval(Duration::from_millis(250));
    let mut heard = Instant::now();
    loop {
        tokio::select! {
            m = r.next() => {
                heard = Instant::now();
                match m {
                    Some(Ok(Message::Text(t))) => {
                        let t = t.as_str();
                        if t.starts_with('0') || t.starts_with('1') {
                            read_trades(t, &mut pending, &mut index);
                        } else {
                            match system(t) {
                                Sys::Ping => { let _ = w.send(pong_of(t)).await; }
                                Sys::Sub(code) => status(app, true, "sub", Some(&code)),
                                Sys::Fatal(e) => return Err(e),
                                Sys::CodeErr(code, e) => status(app, false, &e, Some(&code)),
                                Sys::Other => {}
                            }
                        }
                    }
                    Some(Ok(Message::Ping(p))) => { let _ = w.send(Message::Pong(p)).await; }
                    Some(Ok(Message::Close(_))) | None => return Err("연결이 끊김".into()),
                    Some(Err(e)) => return Err(e.to_string()),
                    _ => {}
                }
            }
            ch = rx.changed() => {
                let want = if ch.is_err() { BTreeSet::new() } else { rx.borrow().clone() };
                if want.is_empty() {
                    let _ = w.close().await;
                    status(app, false, "idle", None);
                    return Ok(());
                }
                sync(&mut w, &mut subscribed, &want, key).await?;
            }
            _ = flush.tick() => {
                if !pending.is_empty() {
                    index.clear();
                    let _ = app.emit("kis-trades", std::mem::take(&mut pending));
                }
                // 10분 동안 아무것도 안 오면 (핑퐁도 없음) 다시 연결
                if heard.elapsed() > Duration::from_secs(600) {
                    return Err("10분 동안 응답 없음".into());
                }
            }
        }
    }
}

/// 한투 PINGPONG 답: 받은 글자를 그대로 퐁으로 (공식 예제 `ws.pong(raw)`). 제어 프레임 한도(125바이트)를 넘으면 글자로 돌려준다
fn pong_of(raw: &str) -> Message {
    if raw.len() <= 125 {
        Message::Pong(raw.as_bytes().to_vec().into())
    } else {
        Message::Text(raw.to_string().into())
    }
}

/// 구독 목록 맞추기: 새로 보는 종목은 등록, 안 보는 종목은 해제 (0.05초 간격)
async fn sync<S>(w: &mut S, subscribed: &mut BTreeSet<String>, want: &BTreeSet<String>, key: &str) -> Result<(), String>
where
    S: SinkExt<Message> + Unpin,
    S::Error: std::fmt::Display,
{
    let del: Vec<String> = subscribed.difference(want).cloned().collect();
    let add: Vec<String> = want.difference(subscribed).cloned().collect();
    for code in &del {
        w.send(Message::Text(sub_msg(key, "2", code).into())).await.map_err(|e| e.to_string())?;
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    for code in &add {
        w.send(Message::Text(sub_msg(key, "1", code).into())).await.map_err(|e| e.to_string())?;
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    *subscribed = want.clone();
    Ok(())
}

#[derive(Debug, PartialEq)]
enum Sys {
    Ping,
    Sub(String),
    Fatal(String),
    CodeErr(String, String),
    Other,
}

/// JSON 시스템 메시지 읽기: PINGPONG · 구독 성공 · 오류
fn system(text: &str) -> Sys {
    let v: serde_json::Value = serde_json::from_str(text).unwrap_or_default();
    let tr = v["header"]["tr_id"].as_str().unwrap_or("");
    if tr == "PINGPONG" {
        return Sys::Ping;
    }
    let code = v["header"]["tr_key"].as_str().unwrap_or("").to_string();
    let rt = v["body"]["rt_cd"].as_str().unwrap_or("");
    let msg: String = v["body"]["msg1"].as_str().unwrap_or("").chars().take(120).collect();
    let mcd = v["body"]["msg_cd"].as_str().unwrap_or("");
    if rt == "0" {
        if msg.contains("UNSUBSCRIBE") {
            return Sys::Other;
        }
        if msg.contains("SUBSCRIBE") {
            return Sys::Sub(code);
        }
        return Sys::Other;
    }
    if rt.is_empty() {
        return Sys::Other;
    }
    if msg.contains("ALREADY IN SUBSCRIBE") {
        return Sys::Sub(code);
    }
    // 접속키 틀림 · 같은 앱키 중복 접속은 연결 전체 문제 → 다시 연결
    if mcd == "OPSP0011" || msg.contains("invalid approval") || msg.contains("ALREADY IN USE") {
        let msg = msg.split(':').next().unwrap_or("").trim().to_string(); // 접속키 값은 빼고
        return Sys::Fatal(format!("{mcd} {msg}").trim().to_string());
    }
    Sys::CodeErr(code, format!("{mcd} {msg}").trim().to_string())
}

/// 한국 시간 YYYYMMDD + HHMMSS → 유닉스 초
fn kst_unix(date: &str, time: &str) -> Option<i64> {
    if date.len() != 8 || time.len() != 6 || !date.bytes().chain(time.bytes()).all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n = |s: &str| s.parse::<i64>().ok();
    let (y, m, d) = (n(&date[0..4])?, n(&date[4..6])?, n(&date[6..8])?);
    let (hh, mi, ss) = (n(&time[0..2])?, n(&time[2..4])?, n(&time[4..6])?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || hh > 23 || mi > 59 || ss > 60 {
        return None;
    }
    Some(days_from_civil(y, m, d) * 86400 + hh * 3600 + mi * 60 + ss - 9 * 3600)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// "0|H0STCNT0|003|f^f^…" (건수만큼 이어 붙은 칸) → 묶음에 더하기. 암호화(1로 시작) · 다른 TR은 넘긴다
fn read_trades(text: &str, pending: &mut Vec<Tr>, index: &mut HashMap<(String, i64, u64, u8, String), usize>) {
    let mut parts = text.splitn(4, '|');
    let (Some(enc), Some(tr), Some(cnt), Some(data)) = (parts.next(), parts.next(), parts.next(), parts.next()) else { return };
    if enc != "0" || tr != TR_ID {
        return;
    }
    let Ok(count) = cnt.trim().parse::<usize>() else { return };
    let f: Vec<&str> = data.split('^').collect();
    if count == 0 || f.len() % count != 0 {
        return;
    }
    let per = f.len() / count;
    if per <= F_MKOP {
        return;
    }
    for i in 0..count {
        let g = &f[i * per..(i + 1) * per];
        let code = g[F_CODE];
        if !valid_code(code) {
            continue;
        }
        let (Ok(p), Ok(q)) = (g[F_PRICE].trim().parse::<f64>(), g[F_QTY].trim().parse::<f64>()) else { continue };
        if !(p > 0.0) || !(q > 0.0) {
            continue;
        }
        let Some(t) = kst_unix(g[F_DATE], g[F_TIME]) else { continue };
        let d = match g[F_SIDE] {
            "1" => 1,
            "5" => 5,
            _ => 0,
        };
        let k: String = g[F_MKOP].chars().take(2).collect();
        let key = (code.to_string(), t, p.to_bits(), d, k.clone());
        if let Some(&j) = index.get(&key) {
            pending[j].q += q;
            pending[j].n += 1;
        } else {
            index.insert(key, pending.len());
            pending.push(Tr { c: code.to_string(), t, p, q, d, n: 1, k });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hosts_are_fixed() {
        assert_eq!(REST_REAL, "https://openapi.koreainvestment.com:9443");
        assert_eq!(REST_DEMO, "https://openapivts.koreainvestment.com:29443");
        assert_eq!(APPROVAL_PATH, "/oauth2/Approval");
        assert_eq!(WS_REAL, "ws://ops.koreainvestment.com:21000/tryitout");
        assert_eq!(WS_DEMO, "ws://ops.koreainvestment.com:31000/tryitout");
        assert_eq!(TR_ID, "H0STCNT0");
    }

    #[test]
    fn no_token_or_order_paths() {
        // 접근 토큰 · 주문 · 계좌 주소는 이 파일에 문자열로도 없어야 한다 (이 시험 자신은 쪼개서 적는다)
        let src = include_str!("kis.rs");
        for bad in [concat!("token", "P"), concat!("/uapi/", "domestic-stock/v1/trading"), concat!("order", "-cash"), concat!("inquire-", "balance"), concat!("H0ST", "CNI0")] {
            assert!(!src.contains(bad), "{bad}");
        }
    }

    #[test]
    fn codes_are_checked() {
        assert!(valid_code("005930"));
        assert!(valid_code("0091C0"));
        assert!(!valid_code("5930"));
        assert!(!valid_code("005930.KS"));
        assert!(!valid_code("00593a"));
        assert!(!valid_code("\"}],{x"));
    }

    #[test]
    fn mask_hides_key_shape() {
        assert_eq!(mask("PSabcdefghijklmnopqrstuvwxyz1234"), "PSab…1234");
        assert_eq!(mask("short"), "••••");
    }

    #[test]
    fn kst_time() {
        // 2026-12-07 09:00:00 KST = 2026-12-07 00:00:00 UTC
        assert_eq!(kst_unix("20261207", "090000"), Some(1796601600));
        assert_eq!(kst_unix("19700101", "090000"), Some(0));
        assert_eq!(kst_unix("2026127", "090000"), None);
        assert_eq!(kst_unix("20261307", "090000"), None);
        assert_eq!(kst_unix("20261207", "9:00:0"), None);
    }

    fn rec(code: &str, time: &str, price: &str, qty: &str, side: &str, mkop: &str) -> String {
        let mut f = vec!["0"; 46];
        f[F_CODE] = code;
        f[F_TIME] = time;
        f[F_PRICE] = price;
        f[F_QTY] = qty;
        f[F_SIDE] = side;
        f[F_DATE] = "20261207";
        f[F_MKOP] = mkop;
        f.join("^")
    }

    #[test]
    fn trades_are_parsed_and_grouped() {
        let msg = format!(
            "0|H0STCNT0|004|{}^{}^{}^{}",
            rec("005930", "090001", "71900", "10", "1", "20"),
            rec("005930", "090001", "71900", "5", "1", "20"),
            rec("005930", "090001", "71800", "3", "5", "20"),
            rec("000660", "090002", "180000", "1", "3", "20")
        );
        let mut p = Vec::new();
        let mut ix = HashMap::new();
        read_trades(&msg, &mut p, &mut ix);
        assert_eq!(p.len(), 3);
        let t0 = 1796601601;
        assert_eq!(p[0], Tr { c: "005930".into(), t: t0, p: 71900.0, q: 15.0, d: 1, n: 2, k: "20".into() });
        assert_eq!(p[1], Tr { c: "005930".into(), t: t0, p: 71800.0, q: 3.0, d: 5, n: 1, k: "20".into() });
        assert_eq!(p[2], Tr { c: "000660".into(), t: t0 + 1, p: 180000.0, q: 1.0, d: 0, n: 1, k: "20".into() });
        // 암호화 · 다른 TR · 칸 수가 안 맞으면 넘긴다
        let before = p.len();
        read_trades(&msg.replacen("0|", "1|", 1), &mut p, &mut ix);
        read_trades(&msg.replace("H0STCNT0", "H0STASP0"), &mut p, &mut ix);
        read_trades("0|H0STCNT0|002|a^b^c", &mut p, &mut ix);
        assert_eq!(p.len(), before);
    }

    #[test]
    fn system_messages() {
        assert_eq!(system(r#"{"header":{"tr_id":"PINGPONG","datetime":"20261207090000"}}"#), Sys::Ping);
        assert_eq!(
            system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"005930","encrypt":"N"},"body":{"rt_cd":"0","msg_cd":"OPSP0000","msg1":"SUBSCRIBE SUCCESS","output":{"iv":"x","key":"y"}}}"#),
            Sys::Sub("005930".into())
        );
        assert_eq!(system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"005930"},"body":{"rt_cd":"0","msg1":"UNSUBSCRIBE SUCCESS"}}"#), Sys::Other);
        // 2026-12-07 가짜 접속키로 실제로 받은 답 (값은 바꿈)
        assert_eq!(
            system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"005930","encrypt":"N"},"body":{"rt_cd":"1","msg_cd":"OPSP0011","msg1":"invalid approval : 00000000-0000"}}"#),
            Sys::Fatal("OPSP0011 invalid approval".into())
        );
        assert_eq!(system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"005930"},"body":{"rt_cd":"1","msg_cd":"OPSP0002","msg1":"ALREADY IN SUBSCRIBE"}}"#), Sys::Sub("005930".into()));
        assert!(matches!(system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"999999"},"body":{"rt_cd":"1","msg_cd":"OPSP9999","msg1":"SOMETHING"}}"#), Sys::CodeErr(c, _) if c == "999999"));
    }

    #[test]
    fn errors_keep_only_message() {
        assert_eq!(error_text(403, r#"{"rt_cd":"1","msg1":"유효하지 않은 AppKey입니다.","msg_cd":"EGW00103"}"#), "HTTP 403 유효하지 않은 AppKey입니다. EGW00103");
        assert_eq!(error_text(500, "not json"), "HTTP 500");
    }

    #[test]
    fn subscribe_message_shape() {
        let v: serde_json::Value = serde_json::from_str(&sub_msg("K", "1", "005930")).unwrap();
        assert_eq!(v["header"]["approval_key"], "K");
        assert_eq!(v["header"]["tr_type"], "1");
        assert_eq!(v["header"]["custtype"], "P");
        assert_eq!(v["body"]["input"]["tr_id"], "H0STCNT0");
        assert_eq!(v["body"]["input"]["tr_key"], "005930");
    }
}
