//! 한국투자증권(한투) Open API: 국내 주식 시세만 받는다 (조회 전용).
//! - 0.56.0: 실시간 체결 (웹소켓) → 풋프린트
//! - 0.57.0: 통합(KRX + 넥스트레이드) 실시간 체결 `H0UNCNT0`로 바꿈 (프리 08:00 ~ 애프터 20:00),
//!   지난 1분봉 조회 `kis_minutes` 추가 (사용자 결정 2026-12-07: "한투 과거 분봉 + 받은 체결 … 실제 주문 안 되게 코드 짜 놓고")
//! - 0.57.1 (사용자: "정규장은 KRX"): 통합은 정규장에 넥스트레이드 체결이 섞여 KRX 봉(야후 · 토스)과 달랐다 →
//!   실시간도 종목마다 구독 하나를 시각에 따라 바꾼다: 08:55~15:35 (한국) KRX `H0STCNT0`, 그 밖은 넥스트레이드 `H0NXCNT0` (`tr_at`).
//!   한투 실시간 구독은 연결 하나에 3개까지였다 (2026-12-07, 4번째 = OPSP0008 MAX SUBSCRIBE OVER, KRX · 넥스트레이드 합쳐서,
//!   해제하면 바로 자리가 빈다) → 넘치면 그 수를 배워(`cap`) 화면이 보낸 순서(앞 = 화면 칸)대로 그만큼만 구독한다.
//!
//! 지키는 것 (alpaca.rs · toss.rs와 같은 원칙):
//! - 키(앱키 · 앱시크릿)와 접근 토큰은 Rust 안에만 둔다. 화면(JS)으로는 절대 넘기지 않는다 (토큰은 메모리에만, 저장도 안 함).
//! - 부르는 REST 주소는 세 개로 못 박혀 있다: 웹소켓 접속키 발급, 접근 토큰 발급, 국내주식 분봉 조회 하나 (아래 상수 세 개).
//!   주문 · 잔고 · 계좌 주소는 이 코드에 글자로도 없다 (시험 `only_quote_paths`가 막는다) → 토큰이 있어도 이 앱은 그 API를 부를 수 없다.
//! - 분봉 조회는 TR(FHKST03010230)이 상수, 시장은 KRX "J" · 넥스트레이드 "NX" 두 개 중 하나만 (0.57.1, `MINUTE_MARKETS`).
//!   화면이 넘길 수 있는 것은 종목코드 6자리 · 날짜 8자리 · 시각 6자리 숫자 · 그 시장 글자뿐.
//! - 웹소켓은 한투 실시간 시세 서버(`ops.koreainvestment.com`) 하나, 구독하는 TR은 국내주식 실시간체결가 KRX `H0STCNT0` · 넥스트레이드 `H0NXCNT0` 둘뿐.
//!   내 주문 체결통보처럼 계좌가 걸린 TR은 이 코드에 없다.
//! - 화면이 넘길 수 있는 것은 "볼 종목코드 목록"뿐 (영문 대문자 · 숫자 6자리, 최대 40개, 앞이 먼저).
//! - 체결은 0.25초마다 (종목, 초, 가격, 매수/매도 구분, 거래소)로 묶어서 화면에 보낸다.
//!
//! 확인한 것 (2026-12-07, 가짜 키로): 접속키 발급이 틀리면 HTTP 403 `{"rt_cd":"1","msg1":"유효하지 않은 AppKey입니다.","msg_cd":"EGW00103"}`,
//! 웹소켓에 틀린 접속키로 구독하면 `{"header":{"tr_id":"H0STCNT0",…},"body":{"rt_cd":"1","msg_cd":"OPSP0011","msg1":"invalid approval : …"}}` 뒤 연결을 끊는다.
//! 분봉 (2026-12-07, 사용자 키로 하이닉스): 한 번에 120개 · 최신부터 · 날짜를 넘어 이어짐 · 약 1년 전까지. 봉 시각 = 그 1분의 시작.
//! KRX(J) 1분봉은 09:00(시가 동시호가 포함)~15:19, 15:30(종가 동시호가 하나) = 야후와 거래량까지 같다 (16:00~19:59에도 줄이 있지만 안 쓴다).
//! 넥스트레이드(NX)는 08:00~08:49 프리, 15:40~19:59 애프터 (정규장 줄도 있지만 안 쓴다). 넥스트레이드에 없는 종목은 빈 목록.
//! 토큰은 1분에 한 번만 새로 받을 수 있고 (EGW00133), 하루 안에 다시 받으면 같은 토큰이 온다 → 두 PC가 같이 써도 서로 끊지 않는다.
//! 초당 요청이 많으면 EGW00201 → 화면(sources/kis.js)이 1초에 한 번씩 줄 세워 부른다.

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
const TOKEN_PATH: &str = "/oauth2/tokenP";
const MINUTE_PATH: &str = "/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice";
const MINUTE_TR: &str = "FHKST03010230"; // 주식일별분봉조회
// 0.57.1 (사용자: "정규장은 KRX"): 정규장은 KRX(J), 프리 · 애프터는 넥스트레이드(NX) 1분봉을 따로 받는다.
// 0.57.0의 통합(UN)은 정규장 봉에 넥스트레이드 체결이 섞여 거래량이 1.4~1.5배였다 (야후 · 토스 KRX 봉과 다름)
const MINUTE_MARKETS: [&str; 2] = ["J", "NX"];
const WS_REAL: &str = "ws://ops.koreainvestment.com:21000/tryitout";
const WS_DEMO: &str = "ws://ops.koreainvestment.com:31000/tryitout";
// 국내주식 실시간체결가 (0.57.1): KRX · 넥스트레이드를 시각에 따라 (0.56.0은 KRX만, 0.57.0은 통합 H0UNCNT0)
const TR_KRX: &str = "H0STCNT0";
const TR_NXT: &str = "H0NXCNT0";
/// 한국 시각 [08:55, 15:35)은 KRX, 그 밖은 넥스트레이드 (하루 중 초).
/// 넥스트레이드 프리는 08:50에, KRX 종가 동시호가 체결은 15:30에 끝나고, 넥스트레이드 애프터는 15:40에 시작한다 → 바꾸는 때는 체결이 없는 틈
const KRX_FROM: i64 = 8 * 3600 + 55 * 60;
const KRX_TO: i64 = 15 * 3600 + 35 * 60;
/// 분봉 조회 사이 최소 간격 (화면도 1초씩 띄우지만, 여기서 한 번 더 막는다)
const MINUTE_GAP: Duration = Duration::from_millis(500);
const KEYRING_SERVICE: &str = "fake-trading-power-chart";
const KEYRING_USER: &str = "kis";
const MAX_CODES: usize = 40;
/// 접속키는 24시간 쓸 수 있다 → 20시간 지나면 새로 받는다
const APPROVAL_TTL: Duration = Duration::from_secs(20 * 3600);

// 체결 한 건의 칸 번호 (한투 공식 예제 open-trading-api ccnl_total.py · ccnl_krx.py: 0 ~ 34번은 통합 · KRX가 같은 순서,
// 넥스트레이드 H0NXCNT0도 같다: 2026-12-07 실제 체결로 확인)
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

/// 볼 종목코드 (앞이 먼저: 한도가 차면 뒤부터 못 본다)
type Codes = Vec<String>;
/// 구독 하나 = (TR, 종목코드)
type Sub = (&'static str, String);

#[derive(Default)]
pub struct Stream {
    tx: Mutex<Option<watch::Sender<Codes>>>,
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

/// 0.25초 동안의 체결 묶음: 종목 c, 체결 시각 t (유닉스 초), 가격 p, 수량 합 q, 구분 d (1 매수 · 5 매도 · 0 그 밖), 건수 n, 장 구분 k,
/// 거래소 x (0 KRX · 1 넥스트레이드, 0.57.1)
#[derive(Serialize, Clone, Debug, PartialEq)]
struct Tr {
    c: String,
    t: i64,
    p: f64,
    q: f64,
    d: u8,
    n: u32,
    k: String,
    x: u8,
}

/// 연결 상태. cap = 한투가 받아 주는 구독 수 (넘쳐서 배웠을 때만)
#[derive(Serialize, Clone)]
struct Status {
    ok: bool,
    msg: String,
    code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cap: Option<usize>,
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

// ── 접근 토큰 (0.57.0): 분봉 조회에만 쓴다. 메모리에만 두고 화면에 넘기지 않는다 ──

struct Token {
    appkey: String,
    demo: bool,
    token: String,
    until: Instant,
}

fn token_slot() -> &'static tokio::sync::Mutex<Option<Token>> {
    static T: std::sync::OnceLock<tokio::sync::Mutex<Option<Token>>> = std::sync::OnceLock::new();
    T.get_or_init(|| tokio::sync::Mutex::new(None))
}

/// 받아 둔 토큰 (같은 키 · 만료 10분 전까지) 또는 새로 받기. 잠금을 잡고 받으니 동시에 두 번 받지 않는다
async fn token(c: &Creds) -> Result<String, String> {
    let mut g = token_slot().lock().await;
    if let Some(t) = g.as_ref() {
        if t.appkey == c.appkey && t.demo == c.demo && Instant::now() < t.until {
            return Ok(t.token.clone());
        }
    }
    let body = serde_json::json!({ "grant_type": "client_credentials", "appkey": c.appkey, "appsecret": c.appsecret });
    let res = client()
        .post(format!("{}{}", rest_base(c.demo), TOKEN_PATH))
        .header("content-type", "application/json; charset=utf-8")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| format!("요청 실패: {}", e.without_url()))?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(format!("토큰 {}", error_text(status, &text)));
    }
    let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
    let tok = match v["access_token"].as_str() {
        Some(k) if !k.is_empty() && k.len() <= 4096 => k.to_string(),
        _ => return Err("토큰이 오지 않았어요".into()),
    };
    let secs = v["expires_in"].as_i64().or_else(|| v["expires_in"].as_str().and_then(|s| s.parse().ok())).unwrap_or(86400);
    let until = Instant::now() + Duration::from_secs(secs.clamp(1200, 86400 * 2) as u64 - 600);
    *g = Some(Token { appkey: c.appkey.clone(), demo: c.demo, token: tok.clone(), until });
    Ok(tok)
}

async fn forget_token() {
    *token_slot().lock().await = None;
}

/// 1분봉 하나 (t = 그 1분의 시작, 유닉스 초)
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct MinRow {
    t: i64,
    o: f64,
    h: f64,
    l: f64,
    c: f64,
    v: f64,
}

fn num(v: &serde_json::Value) -> Option<f64> {
    v.as_str().and_then(|s| s.trim().parse::<f64>().ok()).or_else(|| v.as_f64())
}

/// 분봉 응답 → 시간순 1분봉 (값이 이상한 줄은 버린다)
fn read_minutes(body: &serde_json::Value) -> Vec<MinRow> {
    let mut out: Vec<MinRow> = Vec::new();
    for r in body["output2"].as_array().map(|a| a.as_slice()).unwrap_or(&[]) {
        let (Some(d), Some(h)) = (r["stck_bsop_date"].as_str(), r["stck_cntg_hour"].as_str()) else { continue };
        let Some(t) = kst_unix(d, h) else { continue };
        let (Some(o), Some(hi), Some(lo), Some(c)) = (num(&r["stck_oprc"]), num(&r["stck_hgpr"]), num(&r["stck_lwpr"]), num(&r["stck_prpr"])) else { continue };
        if !(o > 0.0 && hi > 0.0 && lo > 0.0 && c > 0.0) {
            continue;
        }
        let v = num(&r["cntg_vol"]).filter(|v| *v >= 0.0).unwrap_or(0.0);
        out.push(MinRow { t: t - t.rem_euclid(60), o, h: hi.max(o).max(c), l: lo.min(o).min(c), c, v });
    }
    out.sort_by_key(|r| r.t);
    out.dedup_by_key(|r| r.t);
    out
}

fn digits(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_digit())
}

/// 분봉 조회 사이 간격 지키기 (마지막으로 부른 때)
fn minute_gate() -> &'static tokio::sync::Mutex<Option<Instant>> {
    static G: std::sync::OnceLock<tokio::sync::Mutex<Option<Instant>>> = std::sync::OnceLock::new();
    G.get_or_init(|| tokio::sync::Mutex::new(None))
}

/// 국내 주식 1분봉: market("J" KRX · "NX" 넥스트레이드) · date(YYYYMMDD) hour(HHMMSS) 시각까지 최신부터 120개 → 시간순.
/// 오류는 글자 앞에 한투 코드: "EGW00201 …" (초당 한도) · "no_key" (키 없음) · "토큰 HTTP 403 … EGW00133" (토큰 1분 한도)
#[tauri::command]
pub async fn kis_minutes(code: String, date: String, hour: String, market: String) -> Result<Vec<MinRow>, String> {
    if !valid_code(&code) || !digits(&date, 8) || !digits(&hour, 6) || kst_unix(&date, &hour).is_none() {
        return Err("종목코드 · 날짜 · 시각 형식이 올바르지 않아요".into());
    }
    let Some(market) = MINUTE_MARKETS.iter().find(|m| **m == market) else {
        return Err("시장은 J(KRX) · NX(넥스트레이드)만 돼요".into());
    };
    let Some(creds) = load_creds() else { return Err("no_key".into()) };
    for attempt in 0..2 {
        {
            let mut last = minute_gate().lock().await;
            if let Some(at) = *last {
                let gone = at.elapsed();
                if gone < MINUTE_GAP {
                    tokio::time::sleep(MINUTE_GAP - gone).await;
                }
            }
            *last = Some(Instant::now());
        }
        let tok = token(&creds).await?;
        // 값은 모두 위에서 숫자 · 영문 대문자만 남겼다 → 따로 인코딩할 글자가 없다
        let url = format!(
            "{}{}?FID_COND_MRKT_DIV_CODE={}&FID_INPUT_ISCD={}&FID_INPUT_HOUR_1={}&FID_INPUT_DATE_1={}&FID_PW_DATA_INCU_YN=Y&FID_FAKE_TICK_INCU_YN=",
            rest_base(creds.demo),
            MINUTE_PATH,
            market,
            code,
            hour,
            date
        );
        let res = client()
            .get(url)
            .header("content-type", "application/json; charset=utf-8")
            .header("authorization", format!("Bearer {tok}"))
            .header("appkey", &creds.appkey)
            .header("appsecret", &creds.appsecret)
            .header("tr_id", MINUTE_TR)
            .header("custtype", "P")
            .header("tr_cont", "")
            .send()
            .await
            .map_err(|e| format!("요청 실패: {}", e.without_url()))?;
        let status = res.status().as_u16();
        let text = res.text().await.unwrap_or_default();
        let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
        let code_of = v["msg_cd"].as_str().unwrap_or("");
        // 토큰이 만료됐거나 틀림 → 한 번만 새로 받아 다시
        if attempt == 0 && (code_of == "EGW00123" || code_of == "EGW00121" || status == 401) {
            forget_token().await;
            continue;
        }
        if !(200..300).contains(&status) {
            return Err(error_text(status, &text));
        }
        if v["rt_cd"].as_str() != Some("0") {
            let msg: String = v["msg1"].as_str().unwrap_or("").chars().take(120).collect();
            return Err(format!("{code_of} {msg}").trim().to_string());
        }
        return Ok(read_minutes(&v));
    }
    Err("토큰을 다시 받지 못했어요".into())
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
    forget_token().await;
    approval(&creds).await.map_err(|e| format!("키 확인 실패: {e}"))?;
    entry()?
        .set_password(&serde_json::to_string(&creds).unwrap())
        .map_err(|e| format!("키 저장 실패: {e}"))?;
    Ok(kis_key_status())
}

#[tauri::command]
pub fn kis_delete_key(state: State<'_, Stream>) -> Result<(), String> {
    forget_approval();
    if let Ok(mut g) = token_slot().try_lock() {
        *g = None; // 받는 중이면 그대로 둔다: 키가 없으니 다음 조회가 "no_key"로 끝난다
    }
    if let Ok(g) = state.tx.lock() {
        if let Some(tx) = g.as_ref() {
            let _ = tx.send(Vec::new()); // 연결을 닫는다
        }
    }
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn status(app: &AppHandle, ok: bool, msg: &str, code: Option<&str>) {
    let _ = app.emit("kis-stream", Status { ok, msg: msg.chars().take(160).collect(), code: code.map(|c| c.to_string()), cap: None });
}

/// 볼 종목코드: 형식이 맞는 것만, 겹친 것은 처음 것만, 순서는 그대로, 최대 40개
fn clean_codes(codes: Vec<String>) -> Codes {
    let mut seen = BTreeSet::new();
    codes.into_iter().filter(|s| valid_code(s) && seen.insert(s.clone())).take(MAX_CODES).collect()
}

/// 볼 종목코드 바꾸기 (빈 목록이면 연결을 닫는다). 처음 부르면 연결을 시작한다
#[tauri::command]
pub fn kis_stream_set(app: AppHandle, state: State<'_, Stream>, codes: Vec<String>) -> Result<(), String> {
    let set = clean_codes(codes);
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

async fn run(app: AppHandle, mut rx: watch::Receiver<Codes>) {
    let mut backoff = 2u64;
    let mut cap = MAX_CODES; // 한투가 받아 주는 구독 수 (넘치면 배운다, 앱을 다시 켜면 처음부터)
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
            Ok(key) => match session(&app, &mut rx, &key, creds.demo, &mut cap).await {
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

fn sub_msg(key: &str, tr_type: &str, tr: &str, code: &str) -> String {
    serde_json::json!({
        "header": { "approval_key": key, "custtype": "P", "tr_type": tr_type, "content-type": "utf-8" },
        "body": { "input": { "tr_id": tr, "tr_key": code } }
    })
    .to_string()
}

/// 이 시각(유닉스 초)에 구독할 TR: 한국 시각 [08:55, 15:35) KRX, 그 밖은 넥스트레이드
fn tr_at(unix: i64) -> &'static str {
    let s = (unix + 9 * 3600).rem_euclid(86400);
    if (KRX_FROM..KRX_TO).contains(&s) { TR_KRX } else { TR_NXT }
}

fn now_unix() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// 구독할 것: 앞에서 cap개 종목 × 지금 TR
fn wanted(codes: &[String], cap: usize, tr: &'static str) -> Vec<Sub> {
    codes.iter().take(cap.max(1)).map(|c| (tr, c.clone())).collect()
}

async fn session(app: &AppHandle, rx: &mut watch::Receiver<Codes>, key: &str, demo: bool, cap: &mut usize) -> Result<(), String> {
    let (ws, _) = tokio::time::timeout(Duration::from_secs(15), tokio_tungstenite::connect_async(ws_url(demo)))
        .await
        .map_err(|_| "연결 시간 초과".to_string())?
        .map_err(|e| format!("연결 실패: {e}"))?;
    let (mut w, mut r) = ws.split();
    status(app, true, "connected", None);
    let mut subscribed: BTreeSet<Sub> = BTreeSet::new(); // 보낸 구독
    let mut confirmed: BTreeSet<Sub> = BTreeSet::new(); // 한투가 성공이라고 답한 구독
    let mut codes = rx.borrow().clone();
    let mut tr = tr_at(now_unix());
    sync(app, &mut w, &mut subscribed, &mut confirmed, &wanted(&codes, *cap, tr), key).await?;

    let mut pending: Vec<Tr> = Vec::new();
    let mut index: HashMap<(String, i64, u64, u8, String, u8), usize> = HashMap::new();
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
                                Sys::Sub(t_id, code) => {
                                    // 지금도 구독 중인 것만 (보내자마자 푼 구독의 늦은 성공 답으로 화면이 저장을 다시 켜지 않게)
                                    if let Some(s) = subscribed.iter().find(|(a, c)| *a == t_id && *c == code).cloned() {
                                        confirmed.insert(s);
                                        status(app, true, "sub", Some(&code));
                                    }
                                }
                                Sys::Over(t_id, code) => {
                                    // 한도가 찼다: 한투는 받은 순서대로 처리하니, 이 답 앞에 성공한 수가 한도다
                                    subscribed.retain(|(a, c)| !(*a == t_id && *c == code));
                                    *cap = confirmed.len().max(1).min(*cap);
                                    let _ = app.emit("kis-stream", Status { ok: true, msg: "limit".into(), code: Some(code), cap: Some(*cap) });
                                }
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
                codes = if ch.is_err() { Vec::new() } else { rx.borrow().clone() };
                if codes.is_empty() {
                    let _ = w.close().await;
                    status(app, false, "idle", None);
                    return Ok(());
                }
                sync(app, &mut w, &mut subscribed, &mut confirmed, &wanted(&codes, *cap, tr), key).await?;
            }
            _ = flush.tick() => {
                if !pending.is_empty() {
                    index.clear();
                    let _ = app.emit("kis-trades", std::mem::take(&mut pending));
                }
                // 08:55 · 15:35에 KRX ↔ 넥스트레이드 바꾸기 (먼저 풀고 새로 구독)
                let now_tr = tr_at(now_unix());
                if now_tr != tr {
                    tr = now_tr;
                    sync(app, &mut w, &mut subscribed, &mut confirmed, &wanted(&codes, *cap, tr), key).await?;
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

/// 구독 바꿀 것 (풀 것, 새로 할 것): 새로 할 것은 want 순서대로
fn plan(subscribed: &BTreeSet<Sub>, want: &[Sub]) -> (Vec<Sub>, Vec<Sub>) {
    let del = subscribed.iter().filter(|s| !want.contains(s)).cloned().collect();
    let add = want.iter().filter(|s| !subscribed.contains(*s)).cloned().collect();
    (del, add)
}

/// 구독 목록 맞추기: 안 보는 것을 먼저 풀고 (자리를 비워야 한도 안에 들어간다), 새로 보는 것을 앞에서부터 등록 (0.05초 간격).
/// 푼 종목은 화면에 "unsub"으로 알린다 → 그 종목은 다시 구독 성공할 때까지 1분 조각을 저장하지 않는다 (안 받는 동안을 "체결 없음"으로 쓰지 않게)
async fn sync<S>(app: &AppHandle, w: &mut S, subscribed: &mut BTreeSet<Sub>, confirmed: &mut BTreeSet<Sub>, want: &[Sub], key: &str) -> Result<(), String>
where
    S: SinkExt<Message> + Unpin,
    S::Error: std::fmt::Display,
{
    let (del, add) = plan(subscribed, want);
    for s in &del {
        w.send(Message::Text(sub_msg(key, "2", s.0, &s.1).into())).await.map_err(|e| e.to_string())?;
        subscribed.remove(s);
        confirmed.remove(s);
        status(app, false, "unsub", Some(&s.1));
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    for s in &add {
        w.send(Message::Text(sub_msg(key, "1", s.0, &s.1).into())).await.map_err(|e| e.to_string())?;
        subscribed.insert(s.clone());
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    Ok(())
}

#[derive(Debug, PartialEq)]
enum Sys {
    Ping,
    /// 구독 성공 (TR, 종목)
    Sub(String, String),
    /// 구독 한도 넘침 (TR, 종목)
    Over(String, String),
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
            return Sys::Sub(tr.to_string(), code);
        }
        return Sys::Other;
    }
    if rt.is_empty() {
        return Sys::Other;
    }
    if msg.contains("ALREADY IN SUBSCRIBE") {
        return Sys::Sub(tr.to_string(), code);
    }
    // 2026-12-07: 연결 하나에 4번째 구독 → OPSP0008 MAX SUBSCRIBE OVER
    if mcd == "OPSP0008" || msg.contains("MAX SUBSCRIBE OVER") {
        return Sys::Over(tr.to_string(), code);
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
fn read_trades(text: &str, pending: &mut Vec<Tr>, index: &mut HashMap<(String, i64, u64, u8, String, u8), usize>) {
    let mut parts = text.splitn(4, '|');
    let (Some(enc), Some(tr), Some(cnt), Some(data)) = (parts.next(), parts.next(), parts.next(), parts.next()) else { return };
    if enc != "0" {
        return;
    }
    let x = match tr {
        TR_KRX => 0,
        TR_NXT => 1,
        _ => return,
    };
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
        let key = (code.to_string(), t, p.to_bits(), d, k.clone(), x);
        if let Some(&j) = index.get(&key) {
            pending[j].q += q;
            pending[j].n += 1;
        } else {
            index.insert(key, pending.len());
            pending.push(Tr { c: code.to_string(), t, p, q, d, n: 1, k, x });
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
        assert_eq!(TR_KRX, "H0STCNT0");
        assert_eq!(TR_NXT, "H0NXCNT0");
        assert_eq!(TOKEN_PATH, "/oauth2/tokenP");
        assert_eq!(MINUTE_PATH, "/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice");
        assert_eq!(MINUTE_TR, "FHKST03010230");
        assert_eq!(MINUTE_MARKETS, ["J", "NX"]);
    }

    #[test]
    fn only_quote_paths() {
        // 0.57.0: 토큰은 받지만, 부를 수 있는 조회 주소는 분봉 조회 하나뿐이어야 한다.
        // 주문 · 계좌 · 잔고 · 체결통보 주소와 TR은 이 파일에 글자로도 없어야 한다 (이 시험 자신은 쪼개서 적는다)
        let src = include_str!("kis.rs");
        let code = src.split(concat!("#[cfg", "(test)]")).next().unwrap(); // 시험 부분은 빼고 센다
        assert_eq!(code.matches(concat!("/ua", "pi/")).count(), 1, "조회 주소는 MINUTE_PATH 하나");
        assert_eq!(code.matches(concat!("/oau", "th2/")).count(), 2, "접속키 · 토큰 발급 두 개");
        for bad in [
            concat!("/tra", "ding/"),
            concat!("order", "-cash"),
            concat!("order", "-credit"),
            concat!("order", "-rvsecncl"),
            concat!("inquire-", "balance"),
            concat!("inquire-", "psbl"),
            concat!("inquire-", "daily-ccld"),
            concat!("inquire-", "account"),
            concat!("overseas", "-stock"),
            concat!("H0ST", "CNI0"),
            concat!("H0ST", "CNI9"),
            concat!("TTT", "C0"),
            concat!("VTT", "C0"),
        ] {
            assert!(!src.contains(bad), "{bad}");
        }
    }

    #[test]
    fn minute_rows_are_read() {
        // 2026-12-04 하이닉스 통합 1분봉 실제 답의 모양 (최신부터, 값은 글자)
        let body: serde_json::Value = serde_json::from_str(
            r#"{"rt_cd":"0","msg_cd":"MCA00000","msg1":"정상처리 되었습니다.","output1":{"stck_prpr":"1263000"},"output2":[
            {"stck_bsop_date":"20261204","stck_cntg_hour":"154000","stck_oprc":"1254000","stck_hgpr":"1258000","stck_lwpr":"1254000","stck_prpr":"1256000","cntg_vol":"18424","acml_tr_pbmn":"1"},
            {"stck_bsop_date":"20261204","stck_cntg_hour":"153000","stck_oprc":"1253000","stck_hgpr":"1253000","stck_lwpr":"1253000","stck_prpr":"1253000","cntg_vol":"245257","acml_tr_pbmn":"1"},
            {"stck_bsop_date":"20261204","stck_cntg_hour":"151900","stck_oprc":"1260000","stck_hgpr":"1260000","stck_lwpr":"1257000","stck_prpr":"1258000","cntg_vol":"18381","acml_tr_pbmn":"1"},
            {"stck_bsop_date":"20261204","stck_cntg_hour":"151800","stck_oprc":"0","stck_hgpr":"0","stck_lwpr":"0","stck_prpr":"0","cntg_vol":"0","acml_tr_pbmn":"0"},
            {"stck_bsop_date":"2026120","stck_cntg_hour":"151700","stck_oprc":"1","stck_hgpr":"1","stck_lwpr":"1","stck_prpr":"1","cntg_vol":"1","acml_tr_pbmn":"0"}
            ]}"#,
        )
        .unwrap();
        let rows = read_minutes(&body);
        let t0 = kst_unix("20261204", "151900").unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0], MinRow { t: t0, o: 1260000.0, h: 1260000.0, l: 1257000.0, c: 1258000.0, v: 18381.0 });
        assert_eq!(rows[1].t, t0 + 11 * 60);
        assert_eq!(rows[1].v, 245257.0);
        assert_eq!(rows[2].t, t0 + 21 * 60);
        assert!(read_minutes(&serde_json::json!({"rt_cd": "0"})).is_empty());
    }

    #[test]
    fn minute_args_are_checked() {
        assert!(digits("20261204", 8));
        assert!(!digits("2026-12-", 8));
        assert!(digits("153000", 6));
        assert!(!digits("15300", 6));
        assert!(!digits("15:300", 6));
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
        let mut f = vec!["0"; 46]; // KRX · 넥스트레이드 TR도 46칸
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
        assert_eq!(p[0], Tr { c: "005930".into(), t: t0, p: 71900.0, q: 15.0, d: 1, n: 2, k: "20".into(), x: 0 });
        assert_eq!(p[1], Tr { c: "005930".into(), t: t0, p: 71800.0, q: 3.0, d: 5, n: 1, k: "20".into(), x: 0 });
        assert_eq!(p[2], Tr { c: "000660".into(), t: t0 + 1, p: 180000.0, q: 1.0, d: 0, n: 1, k: "20".into(), x: 0 });
        // 넥스트레이드 체결은 x = 1 (같은 초 · 가격이어도 KRX 묶음과 따로)
        read_trades(&msg.replace("H0STCNT0", "H0NXCNT0"), &mut p, &mut ix);
        assert_eq!(p.len(), 6);
        assert_eq!(p[3], Tr { c: "005930".into(), t: t0, p: 71900.0, q: 15.0, d: 1, n: 2, k: "20".into(), x: 1 });
        // 암호화 · 다른 TR · 칸 수가 안 맞으면 넘긴다
        let before = p.len();
        read_trades(&msg.replacen("0|", "1|", 1), &mut p, &mut ix);
        read_trades(&msg.replace("H0STCNT0", "H0STASP0"), &mut p, &mut ix);
        read_trades(&msg.replace("H0STCNT0", "H0UNCNT0"), &mut p, &mut ix); // 0.57.0의 통합 TR은 이제 안 받는다
        read_trades("0|H0STCNT0|002|a^b^c", &mut p, &mut ix);
        assert_eq!(p.len(), before);
    }

    #[test]
    fn venue_follows_clock() {
        let at = |hms: &str| tr_at(kst_unix("20261207", hms).unwrap());
        assert_eq!(at("080000"), TR_NXT); // 넥스트레이드 프리
        assert_eq!(at("085459"), TR_NXT);
        assert_eq!(at("085500"), TR_KRX); // 정규장 앞 (아직 체결 없음)
        assert_eq!(at("153000"), TR_KRX); // 종가 동시호가
        assert_eq!(at("153459"), TR_KRX);
        assert_eq!(at("153500"), TR_NXT); // 애프터는 15:40부터
        assert_eq!(at("195959"), TR_NXT);
    }

    #[test]
    fn subscriptions_follow_order_and_cap() {
        let codes: Vec<String> = ["005930", "000660", "005380", "051910"].iter().map(|s| s.to_string()).collect();
        let w = wanted(&codes, 3, TR_KRX);
        assert_eq!(w, vec![(TR_KRX, "005930".to_string()), (TR_KRX, "000660".to_string()), (TR_KRX, "005380".to_string())]);
        assert_eq!(wanted(&codes, 0, TR_KRX).len(), 1);
        // 15:35: KRX를 다 풀고 넥스트레이드를 앞에서부터
        let now: BTreeSet<Sub> = w.iter().cloned().collect();
        let (del, add) = plan(&now, &wanted(&codes, 3, TR_NXT));
        assert_eq!(del.len(), 3);
        assert!(del.iter().all(|s| s.0 == TR_KRX));
        assert_eq!(add, wanted(&codes, 3, TR_NXT));
        // 화면에 새 종목이 앞에 오면: 맨 뒤 것을 풀고 새 것을
        let codes2: Vec<String> = ["035420", "005930", "000660", "005380"].iter().map(|s| s.to_string()).collect();
        let (del, add) = plan(&now, &wanted(&codes2, 3, TR_KRX));
        assert_eq!(del, vec![(TR_KRX, "005380".to_string())]);
        assert_eq!(add, vec![(TR_KRX, "035420".to_string())]);
        // 형식 · 겹침 정리, 순서는 그대로
        let c = clean_codes(vec!["000660".into(), "x".into(), "005930".into(), "000660".into()]);
        assert_eq!(c, vec!["000660".to_string(), "005930".to_string()]);
    }

    #[test]
    fn system_messages() {
        assert_eq!(system(r#"{"header":{"tr_id":"PINGPONG","datetime":"20261207090000"}}"#), Sys::Ping);
        assert_eq!(
            system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"005930","encrypt":"N"},"body":{"rt_cd":"0","msg_cd":"OPSP0000","msg1":"SUBSCRIBE SUCCESS","output":{"iv":"x","key":"y"}}}"#),
            Sys::Sub("H0STCNT0".into(), "005930".into())
        );
        // 2026-12-07 실제로 받은 답: 연결 하나에 4번째 구독
        assert_eq!(
            system(r#"{"header":{"tr_id":"H0NXCNT0","tr_key":"051910","encrypt":"N"},"body":{"rt_cd":"1","msg_cd":"OPSP0008","msg1":"MAX SUBSCRIBE OVER"}}"#),
            Sys::Over("H0NXCNT0".into(), "051910".into())
        );
        assert_eq!(system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"005930"},"body":{"rt_cd":"0","msg1":"UNSUBSCRIBE SUCCESS"}}"#), Sys::Other);
        // 2026-12-07 가짜 접속키로 실제로 받은 답 (값은 바꿈)
        assert_eq!(
            system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"005930","encrypt":"N"},"body":{"rt_cd":"1","msg_cd":"OPSP0011","msg1":"invalid approval : 00000000-0000"}}"#),
            Sys::Fatal("OPSP0011 invalid approval".into())
        );
        assert_eq!(system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"005930"},"body":{"rt_cd":"1","msg_cd":"OPSP0002","msg1":"ALREADY IN SUBSCRIBE"}}"#), Sys::Sub("H0STCNT0".into(), "005930".into()));
        assert!(matches!(system(r#"{"header":{"tr_id":"H0STCNT0","tr_key":"999999"},"body":{"rt_cd":"1","msg_cd":"OPSP9999","msg1":"SOMETHING"}}"#), Sys::CodeErr(c, _) if c == "999999"));
    }

    #[test]
    fn errors_keep_only_message() {
        assert_eq!(error_text(403, r#"{"rt_cd":"1","msg1":"유효하지 않은 AppKey입니다.","msg_cd":"EGW00103"}"#), "HTTP 403 유효하지 않은 AppKey입니다. EGW00103");
        assert_eq!(error_text(500, "not json"), "HTTP 500");
    }

    #[test]
    fn subscribe_message_shape() {
        let v: serde_json::Value = serde_json::from_str(&sub_msg("K", "1", TR_NXT, "005930")).unwrap();
        assert_eq!(v["header"]["approval_key"], "K");
        assert_eq!(v["header"]["tr_type"], "1");
        assert_eq!(v["header"]["custtype"], "P");
        assert_eq!(v["body"]["input"]["tr_id"], "H0NXCNT0");
        assert_eq!(v["body"]["input"]["tr_key"], "005930");
    }
}
