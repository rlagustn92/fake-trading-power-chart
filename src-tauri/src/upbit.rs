//! 업비트 공개 시세 (0.55.0): 📈 큰 흐름 창의 "업비트 확인" 단추를 누를 때만.
//!
//! 화면(웹뷰)의 HTTP 플러그인은 요청에 Origin(웹페이지에서 보냄) 머리글을 붙인다. 업비트는 Origin이 붙은 요청을
//! 따로 아주 좁게 제한해서(2026-12-06 확인: 연달아 두 번째부터 429, Remaining-Req group=origin) 목록 · 시세 두 요청 중
//! 하나가 늘 거절됐다. 여기(앱 본체)서 보내면 Origin이 없어서 업비트의 보통 제한(초당 10번)을 받는다.
//! 받을 수 있는 주소는 두 개뿐이다. 키 · 로그인 · 주문 없음.

fn url_of(kind: &str) -> Result<&'static str, String> {
    match kind {
        "markets" => Ok("https://api.upbit.com/v1/market/all?is_details=true"),
        "tickers" => Ok("https://api.upbit.com/v1/ticker/all?quote_currencies=KRW"),
        _ => Err(format!("업비트에서 받을 수 없는 것: {kind}")),
    }
}

/// kind = "markets"(원화 마켓 목록 · 경고) 또는 "tickers"(원화 마켓 시세 전체) → 받은 JSON 글자 그대로
#[tauri::command]
pub async fn upbit_get(kind: String) -> Result<String, String> {
    let url = url_of(&kind)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(concat!("fake-trading-power-chart/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let r = client.get(url).header("Accept", "application/json").send().await.map_err(|e| format!("업비트 연결 실패: {e}"))?;
    if !r.status().is_success() {
        return Err(format!("HTTP {} {url}", r.status().as_u16()));
    }
    r.text().await.map_err(|e| format!("업비트 받기 실패: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_two_addresses() {
        assert!(url_of("markets").unwrap().starts_with("https://api.upbit.com/v1/market/all"));
        assert!(url_of("tickers").unwrap().starts_with("https://api.upbit.com/v1/ticker/all"));
        assert!(url_of("orders").is_err());
        assert!(url_of("https://evil.example").is_err());
        assert!(url_of("").is_err());
    }
}
