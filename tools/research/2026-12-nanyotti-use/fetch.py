# 나뇨띠 지표 쓰는 법 채점용 3분봉 받기 (RULES.md). 바이낸스 무기한선물 공개 klines (읽기만)
# → tools/research/_data/nanyo-use/SYM_3m.json  [[t초, o, h, l, c, v], ...] (끝난 봉만)
# 돌리기: python tools/research/2026-12-nanyotti-use/fetch.py BTCUSDT   (약 4분, 무게 10 · 0.7초 간격 = 1분에 약 800)
import json
import sys
import time
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "_data" / "nanyo-use"
OUT.mkdir(parents=True, exist_ok=True)
START = 1732406400  # 2024-11-24 00:00 UTC (채점은 2024-12-24부터)
END = 1798070400  # 2026-12-24 00:00 UTC
sym = sys.argv[1]
t, rows = START, []
while t < END:
    for k in range(5):
        try:
            with urllib.request.urlopen(f"https://fapi.binance.com/fapi/v1/klines?symbol={sym}&interval=3m&startTime={t * 1000}&limit=1500", timeout=30) as r:
                got = json.loads(r.read())
            break
        except Exception as e:  # 한도 · 네트워크면 쉬고 다시
            print(e, flush=True)
            time.sleep(65 if getattr(e, "code", 0) in (418, 429) else 5)
    else:
        sys.exit("5번 실패")
    if not got:
        break
    rows += [[k[0] // 1000, *(float(x) for x in k[1:6])] for k in got if k[0] // 1000 + 180 <= END]
    t = got[-1][0] // 1000 + 180
    time.sleep(0.7)
(OUT / f"{sym}_3m.json").write_text(json.dumps(rows, separators=(",", ":")))
print(sym, len(rows))
