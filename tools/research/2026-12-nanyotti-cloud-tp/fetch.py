# 나뇨띠 구름 익절 목표 채점용 봉 받기 (RULES.md)
# 바이낸스 무기한선물 공개 klines (읽기만) → tools/research/_data/nanyo-cloud/SYM_TF.json  [[t초, o, h, l, c, v], ...] (끝난 봉만)
# 3분봉 최근 2년 · 1분봉 최근 1년 (+ 준비 봉 2일: 구름 52 + 26칸 · ATR 14)
# 돌리기: python tools/research/2026-12-nanyotti-cloud-tp/fetch.py   (이미 받은 파일은 건너뜀, 약 20분)
# 한 번에 1500봉 (무게 10), 0.8초 간격 = 1분에 무게 약 750 (앱이 같이 켜져 있어도 바이낸스 한도 2400 아래)
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "_data" / "nanyo-cloud"
OUT.mkdir(parents=True, exist_ok=True)
SYMS = ["BTCUSDT", "ETHUSDT"]
# (봉, 초, 채점 시작) — 채점 시작은 RULES.md와 같다. 받기는 그 2일 전부터
TFS = [("3m", 180, "2024-12-14"), ("1m", 60, "2025-12-14")]
END = "2026-12-14"  # 이 날 00:00 UTC 전에 끝난 봉까지 (한 번만 잰다)
GAP = 0.8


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
    end = sec(END)
    for tf, span, start in TFS:
        for sym in SYMS:
            f = OUT / f"{sym}_{tf}.json"
            if f.exists():
                print("있음", f.name, flush=True)
                continue
            t = sec(start) - 2 * 86400
            rows = []
            calls = 0
            while t < end:
                got = get(f"https://fapi.binance.com/fapi/v1/klines?symbol={sym}&interval={tf}&startTime={t * 1000}&limit=1500")
                calls += 1
                time.sleep(GAP)
                if not got:
                    break
                for k in got:
                    ts = k[0] // 1000
                    if ts + span > end:
                        continue
                    rows.append([ts, float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5])])
                t = got[-1][0] // 1000 + span
                if calls % 50 == 0:
                    print(sym, tf, len(rows), "봉 …", datetime.fromtimestamp(t, timezone.utc), flush=True)
                if len(got) < 1500:
                    break
            f.write_text(json.dumps(rows, separators=(",", ":")))
            print(sym, tf, len(rows), "봉", datetime.fromtimestamp(rows[0][0], timezone.utc), "~", datetime.fromtimestamp(rows[-1][0], timezone.utc), flush=True)
    sys.exit(0)


if __name__ == "__main__":
    main()
