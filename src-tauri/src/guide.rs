//! 📖 쉬운 설명 (0.77.0): 지표 설명서 웹페이지를 인터넷 브라우저로 연다.
//!
//! 화면(JS)은 지표 id만 넘긴다. 주소는 여기 고정이라 다른 웹페이지 · 파일 · 프로그램은 열 수 없다.

const BASE: &str = "https://rlagustn92.github.io/fake-trading-power-chart/guide/";

/// id는 영어 소문자 · 숫자 · 밑줄만 (점 · 빗금 · 물음표가 없으니 다른 주소로 바꿔치기할 수 없다)
fn guide_url(id: &str) -> Result<String, String> {
    let ok = !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if !ok {
        return Err("설명서 이름이 이상해요".into());
    }
    Ok(format!("{BASE}{id}.html"))
}

/// 기본 브라우저로 설명서 한 장을 연다
#[tauri::command]
pub fn open_guide(id: String) -> Result<(), String> {
    let url = guide_url(&id)?;
    std::process::Command::new("explorer").arg(url).spawn().map(|_| ()).map_err(|e| format!("브라우저 열기 실패: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_guide_pages() {
        assert_eq!(guide_url("nanyotti").unwrap(), "https://rlagustn92.github.io/fake-trading-power-chart/guide/nanyotti.html");
        assert_eq!(guide_url("hl52").unwrap(), format!("{BASE}hl52.html"));
        assert!(guide_url("rsi_div").is_ok());
        for bad in ["", "RSI", "../index", "a/b", "a.b", "a?b", "a#b", "a b", "a%2e", "a\\b", "a&calc", "a\"b", "한글", "https://evil.example", "c:", "@evil", "\n"] {
            assert!(guide_url(bad).is_err(), "막혀야 함: {bad:?}");
        }
        assert!(guide_url(&"a".repeat(41)).is_err());
    }
}
