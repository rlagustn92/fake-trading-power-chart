# 거가중 순환매 채점용 4시간봉 받기 (RULES.md)
# 바이낸스 무기한선물 공개 klines (읽기만) → tools/research/_data/vwrot/SYM_4h.json  [[t초, o, h, l, c, v], ...] (끝난 봉만)
# 돌리기: python tools/research/2026-12-vwma-rotation/fetch.py   (이미 받은 파일은 건너뜀, 1분 안쪽)
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "_data" / "vwrot"
OUT.mkdir(parents=True, exist_ok=True)
PLAN = [("BTCUSDT", "2019-09-01"), ("ETHUSDT", "2019-11-20"), ("SOLUSDT", "2020-09-10")]
SPAN = 4 * 3600
GAP = 0.55


def sec(day):
    return int(datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())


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


def main():
    now = int(time.time())
    for sym, day in PLAN:
        f = OUT / f"{sym}_4h.json"
        if f.exists():
            print("있음", f.name, flush=True)
            continue
        t = sec(day)
        rows = []
        while t < now:
            got = get(f"https://fapi.binance.com/fapi/v1/klines?symbol={sym}&interval=4h&startTime={t * 1000}&limit=1500")
            time.sleep(GAP)
            if not got:
                break
            for k in got:
                ts = k[0] // 1000
                if ts + SPAN > now:
                    continue  # 만드는 중인 봉
                rows.append([ts, float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5])])
            t = got[-1][0] // 1000 + SPAN
            if len(got) < 1500:
                break
        f.write_text(json.dumps(rows, separators=(",", ":")))
        print(sym, len(rows), "봉", datetime.fromtimestamp(rows[0][0], timezone.utc), "~", datetime.fromtimestamp(rows[-1][0], timezone.utc), flush=True)


if __name__ == "__main__":
    main()
