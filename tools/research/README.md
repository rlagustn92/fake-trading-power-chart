# 실험 스크립트

[docs/실험기록.md](../../docs/실험기록.md)에 적힌 시험을 돌린 스크립트다. 앱에는 안 쓰인다. 결론은 그 문서에 있으니, 같은 시험은 다시 돌리지 말고 새 조건을 시험할 때만 고쳐 쓴다.

- 받은 봉 · 결과는 `tools/research/_data/`에 쓴다. 이 폴더와 이 아래의 `*.json` · `*.txt`는 git에 안 올라간다 (공개 저장소에 시세를 다시 나눠 주지 않는다).
- 부르는 곳은 공개 시세(바이낸스 klines)와 한투 시세 조회 · 실시간 체결뿐이다. 주문 · 잔고 · 계좌 주소는 없다.
- 한투 스크립트는 키를 그 PC의 Windows 자격 증명 관리자(앱이 저장한 `fake-trading-power-chart` / `kis`)에서 읽고, 키 · 토큰 · 접속키를 출력하거나 저장하지 않는다. 사용자 EXE가 켜져 있을 때는 실시간 시험(probe3 ~ 8, twopc)을 돌리지 않는다.

## 2026-12-box-kama — 자동 박스 + CCI · KAMA · 델타 · 거래량 (실험기록 §1)
- `node fetch.mjs _data/perp` — 바이낸스 무기한선물 10개 15분봉 2년 · 1시간봉 4년 (taker-buy 거래량 포함)
- `node analyze.mjs _data/perp ../../web [fake]` — 앱의 `scanBoxes`로 박스를 찾고 이탈 · 가짜 이탈 · 거르개별 R 계산
- `node tvcheck.mjs ../../web` — KAMA를 TradingView 값과 맞춰 보기 (NEARUSDT 4시간봉)

## 2026-12-wanbro — 완브로 RSI (실험기록 §2)
- `node fetch_spot.mjs _data/spot` — 바이낸스 현물 10개 주봉 · 일봉 · 4시간봉
- `node wanbro.mjs _data/spot _data/wanbro.txt` — 설계서 방식(주봉 이평 프레임)
- `wanbro2.mjs` · `wanbro2b.mjs` — 영상 방식 주봉 다이버 프레임 비교, `wanbro3.mjs` — 다이버 목록 · 연도별, `wanbro4.mjs` — 영상 순서 그대로 (0.56.0이 따른 규칙). 인자는 `wanbro.mjs`와 같다

## 2026-12-cycle-set — 순환매 세트 (실험기록 §4, 회의 메모 2026-12-09 순환매 세트 §7)
- `python fetch.py` — 바이낸스 무기한선물 BTC·ETH 15분봉 · 1시간봉 (2024-08~) · 일봉 (2022-01~) · BTC 5분봉 → `_data/cycle/` (이미 받은 파일은 건너뜀, 약 3분)
- `score.html` + `score.mjs` — 앱의 `web/indicators/cycle.js`를 그대로 import해서 채점한다 (Node 없이 브라우저에서). 저장소 루트를 정적 서버로 열고 (`python -m http.server 5291 --bind 127.0.0.1`) `http://localhost:5291/tools/research/2026-12-cycle-set/score.html`을 열면 표 · 판정이 나온다 (`window.RESULT`에 숫자). 결과 글은 `_data/cycle/result.txt`에 옮겨 둔다
- `python loose.py [check]` — 느슨한 준비 (B) · 느슨한 신호를 추가 자리로 (C) 채점 (실험기록 §12, 회의 메모 2026-12-15 순환매 느슨한 준비). `fetch.py`가 받은 BTC 15분 · 일봉 뒤에 2026-12-15까지 꼬리와 1분봉 두 구간을 `_data/cycle/loose/`에 받는다. `cycle.js` · `calc.js`를 파이썬으로 옮긴 것이라 `check`로 §4 표 1과 같은지 먼저 본다 → 화면 + `_data/cycle/loose/result.txt`

## 2026-12-mood-events — 분위기 카드 사건 모으기 (회의 메모 2026-12-09 16:23 분위기 카드)
- `python fetch.py` — 바이낸스 현물 BTC · ETH 일봉 + 야후 일봉 11개 (QQQ · SPY · SOXX · KRE · 브렌트 · 금 · 미 10년 금리 · 달러 지수 · 엔화 · VIX · 코스피), 2017-09~ → `_data/mood/` (야후에는 이름을 밝힌 User-Agent를 쓴다)
- `python screen.py` — 큰 날 뽑기 (기본 4종목 고정 % · 추가 종목 평소의 3배) → 붙은 날 묶기 → `_data/mood/episodes.txt` · `episodes.json`
- `python label.py <출력.csv>` — 묶음 이름 · 손으로 넣는 사건 · 배경 띠 → [docs/회의/2026-12-09_1623_분위기카드_사건.csv](../../docs/회의/2026-12-09_1623_분위기카드_사건.csv). 이름은 이 파일 안에 있다 (사실만, 기사 문장 없음)

## 2026-12-shakeout — 개미 털기 지표: 하락장 바닥과 주봉선, 털고 복귀 (실험기록 §5)
- `RULES.md` — 결과 보기 전에 정한 규칙
- `python fetch.py` — 야후 일봉 QQQ · 나스닥100 지수(^NDX) · 3개월 국채(^IRX) · 10년 국채(^TNX) → `_data/shakeout/` (이름을 밝힌 User-Agent)
- `python score.py` — 채점 1 (하락장 바닥 vs 주봉 50·100·150·200선 + 금리 · 경기침체, 큰 하락장 묶음 보기) · 채점 2 (털고 복귀 롱 · 숏 vs 선 근처 아무 날) → 화면 + `_data/shakeout/result.txt`
- `python export_db.py <market.db 복사본>` — 앱 저장소에서 QQQ 5분봉(프리 · 애프터 포함)을 꺼냄 → `_data/shakeout/QQQ_5m.json` (켜진 앱의 원본 말고 `-wal` · `-shm`까지 복사한 것을 준다, 읽기만)
- `python inflect.py` — 채점 3 (15분 · 5분 전날 매물대 닿음 롱 · 숏, 지정가 · 되튐 확인 vs 같은 시각 아무 봉) · 채점 4 (정규장 vs 23시간 매물대) → 화면 + `_data/shakeout/inflect.txt` (실험기록 §6)

## 2026-12-ema9 — 5분봉 9 EMA 눌림목 + 캔들 매수·매도 압력 (실험기록 §7)
- `python ema9.py` — 규칙은 파일 머리말. BTC 5분봉 (`2026-12-cycle-set/fetch.py`가 받은 것) · QQQ 5분봉 (`2026-12-shakeout/export_db.py`가 꺼낸 것)으로 눌림 · 돌파 · 압력 거르개 · 50 % 분할 · 첫 눌림 vs 같은 추세 아무 봉 → 화면 + `_data/ema9/result.txt`

## 2026-12-vwma-rotation — 거가중 순환매 (실험기록 §8, 회의 메모 2026-12-13 거가중 순환매)
- `RULES.md` — 1 · 2 · 3 · 4차 규칙과 판정 (각각 결과 보기 전에 씀)
- `python fetch.py` — 바이낸스 무기한선물 BTC · ETH · SOL 4시간봉 (상장부터) → `_data/vwrot/`
- `python score.py` · `score2.py` · `score3.py` · `score4.py` — 1차 (앵커 없이) · 2차 (앵커 + 추세 방향, 익절 셋) · 3차 (역추세 · 전환 규칙 넷) · 4차 (시작 자리 후보 다섯) → 화면 + `_data/vwrot/result*.txt`
- `python dump.py` — 2 · 3 · 4차 판 목록을 `_data/vwrot/py_rounds.json`으로
- `match.html` + `match.mjs` — 앱의 `web/indicators/vwrot.js`를 import해서 `py_rounds.json`과 판 단위로 비교. 저장소 루트를 정적 서버로 열고 (`python -m http.server 5291 --bind 127.0.0.1`) `http://localhost:5291/tools/research/2026-12-vwma-rotation/match.html` → 제목 "맞춤 ✔"

## 2026-12-ichimoku — 일목균형표 (실험기록 §9, 회의 메모 2026-12-13 일목균형표)
- `RULES.md` — 결과 보기 전에 정한 규칙과 판정 (메모 §4 · §5)
- `python fetch.py` — 바이낸스 무기한선물 BTC · ETH · SOL 4시간 · 1시간 · 15분봉 (2019-10~) → `_data/ichimoku/`
- `score.html` + `score.mjs` — 앱의 `web/indicators/ichimoku.js`를 import해서 채점 (신호 · 정리 = 앱과 같은 함수). 저장소 루트를 정적 서버로 열고 (`python -m http.server 5291 --bind 127.0.0.1`) `http://localhost:5291/tools/research/2026-12-ichimoku/score.html` → 표 · 판정 (`window.RESULT`). 결과 글은 `_data/ichimoku/result.txt`에 옮겨 둔다

## 2026-12-ichimoku-cloud — 일목 구름 지지 · 저항, 평평한 선행스팬 B (실험기록 §10)
- `RULES.md` — 결과 보기 전에 정한 규칙과 판정
- `python fetch.py` — 바이낸스 현물 코인 10개 + 야후 주식 22개 · 글 예시 2개 일봉 → `_data/ichimoku-cloud/` (이름을 밝힌 User-Agent)
- `python score.py` — 일봉 · 주봉 구름 지지 · 저항 · 평평한 B vs 같은 상황 아무 가격 → 화면 + `_data/ichimoku-cloud/result.txt` (윈도 콘솔은 `PYTHONIOENCODING=utf-8`)

## 2026-12-nanyotti-cloud-tp — 나뇨띠 구름 = 익절 목표 (실험기록 §11, 회의 메모 2026-12-14 나뇨띠 앞쪽 구름)
- `RULES.md` — 결과 보기 전에 정한 규칙, 맨 아래에 결과
- `python fetch.py` — 바이낸스 무기한선물 BTC · ETH 3분봉 2년 · 1분봉 1년 → `_data/nanyo-cloud/` (이미 받은 파일은 건너뜀, 약 20분)
- `score.html` + `score.mjs` — 앱의 `web/indicators/cloudboard.js` · `calc.js`를 import해서 채점 (목표 = 앱 표와 같은 `cloudTarget`). 저장소 루트를 정적 서버로 열고 (`python -m http.server 5291 --bind 127.0.0.1`) `http://localhost:5291/tools/research/2026-12-nanyotti-cloud-tp/score.html` → 표 · 판정 (`window.RESULT`). 결과 글은 `_data/nanyo-cloud/result.txt`에 옮겨 둔다

## 2026-12-k200-score — 코스피200 단타 점수 1차 (실험기록 §13)
- `python fetch.py` · `python fetch_okx.py` — 야후 KODEX 200 · 레버리지 · 인버스2X 5분봉 60일, OKX EWY 5분 · 1분봉 → `_data/k200/` (키 없음, 약 1분)
- `python score.py` (항목별) · `combo.py` (조합, 롱/숏 따로, 2년치 1시간봉) · `follow.py` (EWY가 따라가는 정도) · `products.py` (EWY · 레버리지 비용 넣기). 콘솔은 `PYTHONIOENCODING=utf-8`
- 2 · 3차 (§14, 규칙은 `RULES.md`): `kisfo.py` (한투 선물 · 옵션 조회 공통) → `fetch_fut.py` (선물 · KODEX 1분봉 1년, 약 2,600회) → `fetch_opt.py` (옵션, 이어 받기 됨, 약 40분) → `test2.py [opt]` · `test3.py` (장세 먼저) · `long_daily.py` (2007년부터 일봉). 앱을 끄고 돌린다 (같은 키)
- `probe_depth.py` · `probe_depth2.py` · `probe_opt.py` · `probe_week.py` — 분봉이 언제부터 나오는지, 종목 코드 모양
- `probe_oi.py` · `fetch_okx_oi.py` — 미결제약정: 한투는 지금 값만 (지난 기록 없음), OKX EWY는 5분 5일 · 1시간 60일
- `record_oi.py` — 선물 근월물 가격 · 거래량 · 미결제약정을 장중(08:45 ~ 15:45) 15초마다 `_data/k200/live/oi_<날짜>.csv`에 저장 (2026-12-17 10:20부터). 날마다 켜야 하고, 두 번 켜도 하나만 돈다
- 간단판: `quick_atm.py 30` (시가 근처 콜 8 · 풋 8, 약 4분) → `quick_cmp2.py` (비교) · `quick_chart.py` (그림 값). `leadlag.py` (선물 · 옵션 앞뒤 순서). `diverge.py` (둘이 어긋날 때). `quick.py` · `quick_cmp.py`는 종목을 전날 거래량으로 고른 앞 판
- 5차 (§15): `masters.py` (변동성 돌파 · 시가 범위 돌파 · 소음 구간 · 실패한 돌파) · `masters_check.py` (검산) · `masters_daily.py` (시대별 일봉, 야후) · `overnight.py` (밤사이) · `orb_old.py` (시가 범위 돌파를 앞 기간 1시간봉으로). EWY 배당락 날(2026-12-15)은 `test2.py`의 `EXDIV`로 뺀다

## 2026-12-swing10 — 며칠 들고 10% 먹기, 롱 · 숏 (실험기록 §16)
- `python data.py` (야후 일봉 받기 + 값 확인, 코인은 `_data/vwrot`의 4시간봉) → `score.py` (종목별 10% 도달 비율 · 방법 6개) → `fetch_new.py` (새 종목 26개) → `confirm.py` (확인 · 검산) → `money.py` (계좌 모양) → `split3.py` (3번 나눠 들어가기 · 나눠 팔기) → `app_check.py` (앱 `web/indicators/connors.js`와 같은 셈인지 맞출 값, tests.js에 적음). 규칙은 `RULES.md`

## 2026-12-turn-candle — 긴 꼬리 · 도지 캔들은 변곡점인가 (실험기록 §17)
- `python score.py [wick|body|count]` — 방향 · 안 깨진 비율 · 검색에 걸리는 개수. 자료는 `2026-12-swing10`의 `data.py` · `fetch_new.py`로 받은 것을 그대로 쓴다 (먼저 그 둘을 한 번 돌린다)

## 2026-12-linebreak — 삼선전환 · 렌코 · 카기 + 이평선 (실험기록 §18) · 책의 조합 (§19)
- `python nison.py [candle|kinds|book|firm|every|neck|kagi|kagi2|renko|vol|record|check]` — 캔들 신호 + 세 차트, 뒤집힐 때 나가기, 튼튼한지 확인. 규칙은 `RULES.md`
- `python score.py [combo|near|way|vol|state|sym|check]` — 조합 비교 · 옆 숫자 · 나가기 · 거래량 · 들어가는 때 · 종목별 · 앱 시험(tests.js)이 견줄 숫자. 부분마다 1분 안. 자료와 나가기는 `2026-12-swing10`의 것을 그대로 쓴다 (먼저 그쪽 `data.py` · `fetch_new.py`를 한 번 돌린다)

## 2026-12-nanyotti-use — 나뇨띠 지표를 쉬운 규칙대로 쓰면 (실험기록 §20)
- `RULES.md` — 결과를 보기 전에 정한 규칙 · 합격 기준
- `python fetch.py BTCUSDT` (ETHUSDT도, 하나에 약 4분) → `node score.mjs BTCUSDT` (1초). 앱의 `cloudboard.js` · `calc.js`를 import한다

## 2026-12-kis — 한투 재기 (실험기록 §3, CLAUDE.md 0.57.0 · 0.57.1)
- `kiscred.py` · `probe2.py` — 자격 증명 관리자에서 키 읽기 · 토큰(메모리만) · 1분봉 조회 공통 함수
- `minute_probe.py` · `today_probe.py` — 1분봉 조회 모양 · 깊이 · 한도
- `compare2.py <market.db 복사본>` — 한투 J · UN 1분봉을 앱 규칙대로 묶어 저장된 야후 5분 · 1시간봉과 비교
- `fixture.py` · `fixture2.py <폴더> <코드> <J 쪽수> <NX 쪽수>` — 개발 서버 시험 자료 (`tools/dev-data/kis/`, 쓰고 지움)
- `probe.py` · `probe3.py` ~ `probe8.py` — 실시간 응답 모양, 넥스트레이드에 없는 종목, 구독 한도(연결마다 3), 해제 뒤 자리
- `twopc.py` · `twopc2.py` — 같은 키로 두 연결(= 두 PC)
- 자막 → 글: `../vtt2txt.py <자막.vtt> <글.txt>` (자막 · 글은 저장소에 올리지 않는다)
