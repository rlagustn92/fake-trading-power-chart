//! 풋프린트: 바이낸스 날짜별 체결 파일 (0.51.0)
//!
//! 바이낸스 체결 API(`/fapi/v1/aggTrades`)는 최근 2일 것만 준다 (2026-12-06 확인: code -4166
//! "Search window is restricted to recent 2 days only", 체결 번호로 물어도 같음).
//! 그보다 지난 봉은 바이낸스가 공개하는 날짜별 파일(data.binance.vision, UTC 하루 = zip 안 CSV 하나)을 받아
//! 하루치를 1분 조각 1,440개로 market.db의 footprint 표에 넣는다. 화면(`web/flow/footprint.js`)은 그 뒤 PC에서 꺼내 쓴다.
//! 1분 조각 글자 모양은 `encodePiece`와 같다: "체결 수|qe|k0|dk:매수:매도,…", 체결이 없던 분은 "0|".

use crate::db::Db;
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read};
use tauri::State;

/// 종목 이름 (주소에 들어가므로 대문자 · 숫자만)
fn check_sym(s: &str) -> Result<(), String> {
    if s.is_empty() || s.len() > 30 || !s.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
        return Err(format!("종목 이름이 이상해요: {s}"));
    }
    Ok(())
}

/// "YYYY-MM-DD" → 그날 UTC 0시 (유닉스 초)
pub fn day_start(day: &str) -> Result<i64, String> {
    let b = day.as_bytes();
    let ok = b.len() == 10 && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() });
    if !ok {
        return Err(format!("날짜가 이상해요: {day}"));
    }
    let n = |r: std::ops::Range<usize>| day[r].parse::<i64>().unwrap_or(0);
    let (y, m, d) = (n(0..4), n(5..7), n(8..10));
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return Err(format!("날짜가 이상해요: {day}"));
    }
    // 그레고리력 날짜 → 1970-01-01부터 날 수
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Ok((era * 146097 + doe - 719468) * 86400)
}

fn archive_url(sym: &str, day: &str) -> Result<String, String> {
    check_sym(sym)?;
    day_start(day)?;
    Ok(format!("https://data.binance.vision/data/futures/um/daily/aggTrades/{sym}/{sym}-aggTrades-{day}.zip"))
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(900))
        .build()
        .map_err(|e| e.to_string())
}

/// 수량 글자: 유효 숫자 9자리, 0은 빈칸 (`fmtQ`와 같은 뜻)
fn fmt_q(x: f64) -> String {
    if x == 0.0 || !x.is_finite() {
        return String::new();
    }
    let v: f64 = format!("{x:.8e}").parse().unwrap_or(x);
    format!("{v}")
}

/// 1분 조각 하나: 가격 칸 q = 10^qe (그 분 첫 체결 가격의 0.005% 이하인 10의 거듭제곱)
struct Minute {
    n: u64,
    qe: i32,
    q: f64,
    cells: BTreeMap<i64, (f64, f64)>,
}

impl Minute {
    fn new(p: f64) -> Self {
        let qe = (p * 0.00005).log10().floor() as i32;
        Minute { n: 0, qe, q: 10f64.powi(qe), cells: BTreeMap::new() }
    }
    fn add(&mut self, p: f64, q: f64, sell: bool) {
        let k = (p / self.q + 1e-6).floor() as i64;
        let c = self.cells.entry(k).or_insert((0.0, 0.0));
        if sell {
            c.1 += q;
        } else {
            c.0 += q;
        }
        self.n += 1;
    }
    fn encode(&self) -> String {
        let Some((&k0, _)) = self.cells.iter().next() else {
            return format!("{}|", self.n);
        };
        let body: Vec<String> = self.cells.iter().map(|(k, (b, s))| format!("{}:{}:{}", k - k0, fmt_q(*b), fmt_q(*s))).collect();
        format!("{}|{}|{}|{}", self.n, self.qe, k0, body.join(","))
    }
}

/// zip 안 첫 파일 읽개 (바이낸스 파일은 CSV 하나짜리). 압축 안 함(0) · deflate(8)만
fn zip_first_entry(zip: &[u8]) -> Result<Box<dyn Read + '_>, String> {
    if zip.len() < 30 || zip[0..4] != [0x50, 0x4b, 0x03, 0x04] {
        return Err("zip 파일이 아니에요".into());
    }
    let u16at = |i: usize| u16::from_le_bytes([zip[i], zip[i + 1]]) as usize;
    let start = 30 + u16at(26) + u16at(28);
    if start > zip.len() {
        return Err("zip 파일이 잘렸어요".into());
    }
    let body = &zip[start..];
    match u16at(8) {
        0 => Ok(Box::new(body)),
        8 => Ok(Box::new(flate2::read::DeflateDecoder::new(body))),
        m => Err(format!("zip 압축 방식 {m}은 못 읽어요")),
    }
}

/// 체결 CSV(agg_trade_id,price,quantity,first_trade_id,last_trade_id,transact_time,is_buyer_maker) → 그날 1분 조각 1,440개 + 체결 수.
/// is_buyer_maker = true → 시장가로 판 체결(매도). 시각이 마이크로초(16자리)여도 읽는다
pub fn day_pieces(csv: impl Read, day0: i64) -> Result<(Vec<(i64, String)>, u64), String> {
    let mut mins: BTreeMap<i64, Minute> = BTreeMap::new();
    let mut trades = 0u64;
    for line in BufReader::new(csv).lines() {
        let line = line.map_err(|e| format!("파일 읽기 실패: {e}"))?;
        let f: Vec<&str> = line.trim_end().split(',').collect();
        if f.len() < 7 || !f[0].starts_with(|c: char| c.is_ascii_digit()) {
            continue; // 머리 줄 · 빈 줄
        }
        let (Ok(p), Ok(q), Ok(mut t)) = (f[1].parse::<f64>(), f[2].parse::<f64>(), f[5].parse::<i64>()) else {
            continue;
        };
        if t > 100_000_000_000_000 {
            t /= 1000;
        }
        let mt = t.div_euclid(60_000) * 60;
        if mt < day0 || mt >= day0 + 86400 || !(p > 0.0) {
            continue;
        }
        mins.entry(mt).or_insert_with(|| Minute::new(p)).add(p, q, f[6].eq_ignore_ascii_case("true"));
        trades += 1;
    }
    let rows = (0..1440)
        .map(|i| {
            let mt = day0 + i * 60;
            (mt, mins.get(&mt).map(|m| m.encode()).unwrap_or_else(|| "0|".to_string()))
        })
        .collect();
    Ok((rows, trades))
}

/// 그날 파일 크기(바이트). 파일이 없으면 None
#[tauri::command]
pub async fn fp_archive_size(sym: String, day: String) -> Result<Option<u64>, String> {
    let url = archive_url(&sym, &day)?;
    let r = http()?.head(&url).send().await.map_err(|e| format!("바이낸스 파일 확인 실패: {e}"))?;
    if r.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !r.status().is_success() {
        return Err(format!("바이낸스 파일 확인 실패: HTTP {}", r.status().as_u16()));
    }
    let len = r.headers().get(reqwest::header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|s| s.parse().ok());
    Ok(Some(len.unwrap_or(0)))
}

/// 그날 파일을 받아 1분 조각 1,440개를 PC에 넣기 → (넣은 분 수, 체결 수, 파일 바이트)
#[tauri::command]
pub async fn fp_archive(db: State<'_, Db>, sym: String, day: String) -> Result<(usize, u64, usize), String> {
    let url = archive_url(&sym, &day)?;
    let day0 = day_start(&day)?;
    let r = http()?.get(&url).send().await.map_err(|e| format!("바이낸스 파일 받기 실패: {e}"))?;
    if r.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(format!("바이낸스에 {day} 파일이 아직 없어요"));
    }
    if !r.status().is_success() {
        return Err(format!("바이낸스 파일 받기 실패: HTTP {}", r.status().as_u16()));
    }
    let bytes = r.bytes().await.map_err(|e| format!("바이낸스 파일 받기 실패: {e}"))?;
    let size = bytes.len();
    let (rows, trades) = tauri::async_runtime::spawn_blocking(move || -> Result<_, String> { day_pieces(zip_first_entry(&bytes)?, day0) })
        .await
        .map_err(|e| e.to_string())??;
    let n = rows.len();
    db.run(move |c| {
        let tx = c.transaction()?;
        {
            let mut st = tx.prepare_cached("INSERT OR REPLACE INTO footprint (sym, t, d) VALUES (?1, ?2, ?3)")?;
            for (t, d) in &rows {
                st.execute(rusqlite::params![sym, t, d])?;
            }
        }
        tx.commit()?;
        Ok(())
    })
    .await?;
    Ok((n, trades, size))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_start_and_names() {
        assert_eq!(day_start("1970-01-01").unwrap(), 0);
        assert_eq!(day_start("2026-11-25").unwrap(), 1795564800); // 바이낸스 파일 첫 체결 1795564801027 ms
        assert_eq!(day_start("2024-02-29").unwrap(), 1709164800);
        assert!(day_start("2026-13-01").is_err());
        assert!(day_start("2026/11/25").is_err());
        assert!(check_sym("BTCUSDT").is_ok());
        assert!(check_sym("BTC/../x").is_err());
        assert!(archive_url("1000PEPEUSDT", "2026-11-25").unwrap().ends_with("/1000PEPEUSDT/1000PEPEUSDT-aggTrades-2026-11-25.zip"));
    }

    #[test]
    fn pieces_from_csv() {
        // BTC 4만 → 1달러 칸. 42000.3 · 42000.7은 한 칸, 시장가 매도는 오른쪽
        let day0 = day_start("2026-11-25").unwrap();
        let t = day0 * 1000;
        let csv = format!(
            "agg_trade_id,price,quantity,first_trade_id,last_trade_id,transact_time,is_buyer_maker\n\
             1,42000.3,1.5,1,1,{},false\n2,42000.7,2,2,2,{},true\n3,42003.1,0.25,3,3,{},false\n4,42003.1,0.5,4,4,{},true\n\
             5,42010,1,5,5,{},false\n6,1,1,6,6,{},false\n",
            t + 1000,
            t + 2000,
            t + 3000,
            t + 4000,
            (t + 120_500) * 1000, // 마이크로초로 적힌 셋째 분
            t + 86_400_000,       // 다음 날 → 버림
        );
        let (rows, trades) = day_pieces(csv.as_bytes(), day0).unwrap();
        assert_eq!(rows.len(), 1440);
        assert_eq!(trades, 5);
        assert_eq!(rows[0], (day0, "4|0|42000|0:1.5:2,3:0.25:0.5".to_string()));
        assert_eq!(rows[1].1, "0|");
        assert_eq!(rows[2].1, "1|0|42010|0:1:");
        assert_eq!(fmt_q(0.1 + 0.2), "0.3");
        assert_eq!(fmt_q(0.0), "");
    }

    #[test]
    fn zip_stored_and_deflated() {
        use std::io::Write;
        let csv = b"h\n1,0.93,3,1,1,1795564801027,false\n";
        let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        enc.write_all(csv).unwrap();
        let deflated = enc.finish().unwrap();
        for (method, data) in [(0u16, csv.to_vec()), (8u16, deflated)] {
            let mut z = vec![0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0];
            z.extend_from_slice(&method.to_le_bytes());
            z.extend_from_slice(&[0; 16]);
            z.extend_from_slice(&5u16.to_le_bytes()); // 이름 5글자
            z.extend_from_slice(&0u16.to_le_bytes());
            z.extend_from_slice(b"a.csv");
            z.extend_from_slice(&data);
            let mut s = String::new();
            zip_first_entry(&z).unwrap().read_to_string(&mut s).unwrap();
            assert_eq!(s.as_bytes(), csv);
        }
        assert!(zip_first_entry(b"not a zip at all, definitely not one").is_err());
    }

    /// 진짜 바이낸스 파일 (인터넷 필요): cargo test fp_archive_live -- --ignored
    #[test]
    #[ignore]
    fn fp_archive_live() {
        let bytes = tauri::async_runtime::block_on(async {
            let r = http().unwrap().get(archive_url("OUSDT", "2026-11-25").unwrap()).send().await.unwrap();
            r.bytes().await.unwrap()
        });
        let (rows, trades) = day_pieces(zip_first_entry(&bytes).unwrap(), day_start("2026-11-25").unwrap()).unwrap();
        // 01:45 ~ 02:00 UTC (15분봉 하나) 매수 · 매도 합 → 바이낸스 15분봉과 비교하려고 출력
        let mut b = 0.0;
        let mut s = 0.0;
        let mut n = 0u64;
        for (t, d) in &rows {
            if *t >= 1795571100 && *t < 1795572000 {
                let f: Vec<&str> = d.split('|').collect();
                n += f[0].parse::<u64>().unwrap();
                if f.len() > 3 && !f[3].is_empty() {
                    for c in f[3].split(',') {
                        let x: Vec<&str> = c.split(':').collect();
                        b += x[1].parse::<f64>().unwrap_or(0.0);
                        s += x[2].parse::<f64>().unwrap_or(0.0);
                    }
                }
            }
        }
        println!("trades {trades} · 15m 01:45 aggTrades {n} buy {b:.1} sell {s:.1}");
        assert!(trades > 1000);
    }
}
