# 다음 작업 시작점 (다른 PC·다른 AI용 인수인계)

고친 날 **2026-12-07** (0.59.0). 이 파일에는 **다른 PC나 새 AI로 옮겨 갈 때 필요한 것만** 둔다. 지금 상태 · EXE에서 확인 안 한 것 · 정해야 할 것 · 다음 할 일은 [STATUS.md](STATUS.md) 한 곳에만 쓴다. 이 파일은 버전마다 고치지 않는다 (준비 방법이나 이 아래 내용이 바뀔 때만).
2026-12-07까지의 옛 내용(0.35.0까지의 상태 목록 등)은 [docs/archive/NEXT_START_HERE_2026-11-06_to_12-07.md](docs/archive/NEXT_START_HERE_2026-11-06_to_12-07.md)에 그대로 있다.

> **2026-11-03부터 소스는 GitHub 공개 저장소 https://github.com/rlagustn92/fake-trading-power-chart** (원조 POWER CHART AND BACKTEST와 같은 방식). 바뀐 기록은 git 기록과 이 폴더의 글에 남는다. AI가 쓰던 메모(대화 기억)는 PC 안 다른 곳에 있어서 같이 가지 않는다 → 필요한 것은 전부 여기 글에 적어 둔다.

## 먼저 읽을 순서
1. [CLAUDE.md](CLAUDE.md) (Claude Code는 자동으로 읽음 — 규칙 · 보안 · 원본과 다른 점 · 설계와 함정)
2. [STATUS.md](STATUS.md) (지금 버전, EXE에서 확인 안 한 것, 정해야 할 것, 다음 할 일)
3. 필요할 때만: [CHANGELOG.md](CHANGELOG.md) 맨 위 (최근 버전) · [docs/실험기록.md](docs/실험기록.md) (실험 · 백테스트 전에 꼭) · [README.md](README.md) (사용법) · [FAKE_TRADING_기획서.md](FAKE_TRADING_기획서.md) (기획) · [DATA_RESEARCH.md](DATA_RESEARCH.md) (어디서 데이터를 얼마나 받나)

## 배경 (사용자와 합의된 것)
- 사용자는 한국어로 말하고, UI도 한국어. 쉽고 단순하게, 큰 글씨. 사용자는 코딩을 직접 하지 않는다. **영어로 된 선택지는 피한다** (영어라서 모르고 잘못 고른 적이 있다).
- **문제를 들으면 먼저 쉬운 말로 원인 · 고칠 방법 · 부작용을 설명하고, 사용자가 "고치자"고 하면 그때 고친다** (사용자 2026-11-01: "앞으로 먼가 문제가 있으면 어떻게 고칠 건지 쉽게 나한테 설명하고 내가 고치자면 그때 고치자"). "확인해 봐"는 고치라는 뜻이 아니다. "고쳐줘 · 만들어 · 넣어"는 바로 해도 된다.
- **모의매매는 실제 거래소(바이낸스 · 하이퍼리퀴드)와 같은 게 가장 중요** (사용자: "실제와 같은 게 중요해"). 체결 · 청산 · 리플레이를 건드릴 때는 실제와 무엇이 같고 다른지 먼저 말한다 (지금 다른 점: 익절은 한 틱 넘어야, 같은 1분에 둘 다 닿으면 손절 먼저, 청산은 체결가 꼬리 기준 — 실제는 마크 가격이라 우리가 조금 더 깐깐함. 사용자가 아직 안 정한 것은 STATUS.md "정해야 할 것").
- 원본 `POWER CHART AND BACKTEST`는 **건드리지 않는다.** 이 폴더가 그 복제본 `FAKE TRADING POWER CHART`다 (2026-10-30 복제).
- 실전 주문은 나중에 별도 프로그램 `REAL TRADING POWER CHART`. 지금은 만들지 않는다.
- 리플레이 데이터: **Binance 주식 무기한선물 1분봉** (사용자 결정 2026-10-30). Hyperliquid는 3.5일뿐이라 보조. 국내 주식은 토스 1분봉(약 4년, 0.7.0), 0.57.0부터 한투 1분봉(약 1년, 키가 있을 때).

## 옛 버전으로 내릴 때 주의 (0.35.0부터)
- 파일은 그대로 `trades.json` 하나(v2)라 백업 · 가져오기는 바뀐 것 없이 두 프로필을 같이 옮긴다.
- 하지만 0.34.1 이하는 바깥 잔고 · 기록(= ⏪ 리플레이 프로필)만 읽고, 저장할 때 `live`(📡 실시간 프로필) 칸을 지운다. **내리기 전에 💾 백업을 만들어 두라고 말할 것.**
- 0.15.0부터 예전 버전 EXE는 GitHub Releases에 버전마다 남는다. 그 전 것(`release\FAKE TRADING POWER CHART 0.12.1.exe` ~ `0.14.1.exe`)은 GitHub에 없어서 사용자 PC에 그대로 둔다.

## 과거 봉 받기 속도 — 왜 이 속도인가 (사용자 요청 2026-11-01: "왜 야후·토스·알파카는 속도 안 올리는지 적어 놔")
| 출처 | 지금 속도 | 왜 더 안 올리나 |
|---|---|---|
| **바이낸스** (코인·주식 무기한선물) | 0.12.1부터 한도의 **50%** (1분 무게 1,200/2,400, 1,000봉 창 3개씩). BTC 2년 약 1.5분 | 사용자와 정한 선. 같은 IP를 원본 POWER CHART 등이 같이 쓴다. 넘기면 429 → 418(IP 차단 몇 분~며칠) |
| **알파카** (미국 주식 5분봉 2016년~, 1분봉 12개월) | 요청당 최대 1만 봉, 3덩어리씩 함께, Rust 관문이 **1분 150번** | 무료 플랜 한도 1분 200번 → 이미 75%. 처음 열 때 뒤에서 알아서 다 받아서 누를 버튼도 없다 |
| **야후** (토스 키 없는 국내 주식, 지수·환율) | 몇 번 요청이면 끝 | 느린 게 아니라 주는 양이 정해져 있다 (1분 30일·5분 60일·1시간 2년). 비공식이라 많이 두드리면 막힌다. User-Agent 속이기 금지 |
| **토스** (국내 주식 1분봉 약 4년) | 200개씩, 초당 약 6번 (Rust 관문 0.072초 간격) = 토스 한도의 약 1/3. 2년 3~5분 | **Market Board와 토큰·한도를 같이 쓴다** (`market-board` 이름). 올리면 Market Board 시세가 막힐 수 있다. 사용자가 원하면 절반까지 올려 1.5배 가능 (아직 안 함) |

(한투 1분봉 속도는 CLAUDE.md 0.57.0 · 0.57.1: 1초에 1번, 1년치 약 30분.)

## 새로 받은 저장소에서 시험 돌리기
1. `python tools/devserver.py 5280` (빈 `tools/dev-data`가 생긴다)
2. http://localhost:5280/ 을 한 번 열고 기다린다 → QQQ · KRW=X 일봉
3. 같은 페이지(시험 페이지 말고)의 브라우저 콘솔에서 TQQQ · SQQQ 일봉을 받는다:
   ```js
   const { loadConfig } = await import('/config.js'); const { createData } = await import('/core/data.js'); const { describe } = await import('/core/symbols.js');
   const data = createData(await loadConfig()); for (const s of ['TQQQ', 'SQQQ']) await data.ensure(describe(s), '1D', { force: true });
   ```
4. http://localhost:5280/tests/test.html → "✔ 모두 맞음" (2026-12-07에 644개)
- 야후를 못 받는 곳(예: 2026-12-07 클라우드 세션)에서는 QQQ · TQQQ · SQQQ 일봉이 없어 백테스트 시험 5개가 "데이터가 없어요"로 틀린다. 코드 문제가 아니다.

## 새 PC로 옮길 때
- **코드 · 문서**: GitHub에서 받기 (`git clone https://github.com/rlagustn92/fake-trading-power-chart`). 프로그램만 쓸 거면 Releases의 `FAKE-TRADING-POWER-CHART.exe` 하나면 된다.
- **사용자 데이터**(거래 기록 · 설정 · 받은 봉)는 이 폴더가 아니라 `%APPDATA%\fake-trading-power-chart\`에 있다 → 프로그램 ⚙ 설정 → 데이터 → 💾 백업 만들기 → `FAKE-TRADING-날짜` 폴더를 새 PC의 EXE 옆에 두고 처음 켜기. 알파카 · 토스 · 한투 키는 새 PC에서 다시 넣기.
- 개발 · 테스트만: Python. EXE까지: Rust, VS Build Tools(C++), WebView2, `cargo install tauri-cli`. (사용자 PC에는 2026-10-30 · 11-03에 VS 2022 Build Tools · Rust · tauri-cli · git · gh를 설치했다. GitHub 로그인 rlagustn92, `workflow` 권한까지.)
- `tools/dev-data/market.db`는 원본 개발 저장소를 복사한 것 + 받은 봉 (git에 안 올림). 원본 개발 설정은 `config.from-original.json`으로 비켜 뒀다.
- 친구에게 앱을 줄 때: EXE + market.db (앱을 끄고 복사). 키는 자격 증명 관리자에만 있어 파일에 없다. 사용자는 DB를 줘도 된다고 정함.

## 사용자가 새 PC·새 AI에게 붙여 넣을 말
> GitHub 저장소 https://github.com/rlagustn92/fake-trading-power-chart 를 받아서 NEXT_START_HERE.md → CLAUDE.md → STATUS.md 순서로 읽고 이어서 유지보수해 줘. 답은 한국어로 쉽게 해줘. 내가 말한 것 말고는 기능을 바꾸지 마.
