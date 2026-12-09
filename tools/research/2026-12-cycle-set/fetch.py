# 순환매 세트 채점용 봉 받기 (실험기록 §4 · 회의 메모 2026-12-09 순환매 세트 §7)
# 바이낸스 무기한선물 공개 klines (읽기만) → tools/research/_data/cycle/SYM_TF.json  [[t초, o, h, l, c, v], ...] (끝난 봉만)
# 돌리기: python tools/research/2026-12-cycle-set/fetch.py   (이미 받은 파일은 건너뜀, 약 3분)
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "_data" / "cycle"
OUT.mkdir(parents=True, exist_ok=True)

def sec(day):
    return int(datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())

# (종목, 봉, 시작일): 15분봉 2024-08-01부터 (앞 900봉은 준비 구간) · 일봉 2022-01부터 (장세 EMA200) · 1시간봉은 계단 단위 u · 5분봉은 참고
PLAN = [
    ("BTCUSDT", "1d", "2022-01-01"),
    ("ETHUSDT", "1d", "2022-01-01"),
    ("BTCUSDT", "1h", "2024-07-25"),
    ("ETHUSDT", "1h", "2024-07-25"),
    ("BTCUSDT", "15m", "2024-08-01"),
    ("ETHUSDT", "15m", "2024-08-01"),
    ("BTCUSDT", "5m", "2024-08-01"),
]
SPAN = {"5m": 300, "15m": 900, "1h": 3600, "1d": 86400}
GAP = 0.55  # 1,500봉 = 무게 10 → 분당 약 1,090 (바이낸스 한도 2,400의 절반 아래)

def get(url):
    for _ in range(5):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code in (418, 429):
                print("한도", e.code, "→ 65초 쉼", flush=True)
                time.sleep(65)
                continue
            raise
        except (urllib.error.URLError, TimeoutError) as e:
            print("네트워크", e, flush=True)
            time.sleep(5)
    raise RuntimeError("5번 실패: " + url)

def main(only=None):
    now = int(time.time())
    for sym, tf, day in PLAN:
        if only and f"{sym}_{tf}" not in only:
            continue
        f = OUT / f"{sym}_{tf}.json"
        if f.exists():
            print("있음", f.name, flush=True)
            continue
        span = SPAN[tf]
        t = sec(day)
        rows = []
        while t < now:
            url = f"https://fapi.binance.com/fapi/v1/klines?symbol={sym}&interval={tf}&startTime={t * 1000}&limit=1500"
            got = get(url)
            time.sleep(GAP)
            if not got:
                break
            for k in got:
                ts = k[0] // 1000
                if ts + span > now:
                    continue  # 만드는 중인 봉
                rows.append([ts, float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5])])
            t = got[-1][0] // 1000 + span
            if len(got) < 1500:
                break
        f.write_text(json.dumps(rows, separators=(",", ":")))
        print(sym, tf, len(rows), "봉", datetime.fromtimestamp(rows[0][0], timezone.utc).date(), "~", datetime.fromtimestamp(rows[-1][0], timezone.utc), flush=True)

if __name__ == "__main__":
    main(set(sys.argv[1:]) or None)
