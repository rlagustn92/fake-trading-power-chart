"""OKX EWY-USDT-SWAP 봉 (공개 API, 키 없음): 5분봉 60일 + 1분봉 9일 → _data/k200/ewy_5m.json · ewy_1m.json,
   KODEX 200 · 레버리지 1분봉 7일 (야후)   python fetch_okx.py"""
import json, os, time, urllib.request
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "k200")
def get(u):
    for i in range(4):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=30))
        except Exception as e: err = e; time.sleep(1.5)
    raise err
def okx(bar, start):
    out, after = {}, ""
    while True:
        d = get(f"https://www.okx.com/api/v5/market/history-candles?instId=EWY-USDT-SWAP&bar={bar}&limit=100" + (f"&after={after}" if after else ""))["data"]
        if not d: break
        for r in d:
            if r[8] == "1": out[int(r[0]) // 1000] = [float(x) for x in r[1:6]]
        after = d[-1][0]
        if int(after) // 1000 < start: break
        time.sleep(.11)
    return [[t, *out[t]] for t in sorted(out) if t >= start]
now = time.time()
for bar, days in (("5m", 285), ("1m", 9)):  # 5분봉은 상장(2026-03-11)부터
    r = okx(bar, now - days * 86400); json.dump(r, open(os.path.join(OUT, f"ewy_{bar}.json"), "w")); print("EWY", bar, len(r))
for n, s in (("k200", "069500.KS"), ("lev", "122630.KS")):
    q = get(f"https://query1.finance.yahoo.com/v8/finance/chart/{s}?interval=1m&range=7d")["chart"]["result"][0]; x = q["indicators"]["quote"][0]
    r = [v for v in map(list, zip(q["timestamp"], *[x[k] for k in ("open", "high", "low", "close", "volume")])) if None not in v]
    json.dump(r, open(os.path.join(OUT, f"{n}_1m.json"), "w")); print(n, "1m", len(r))
