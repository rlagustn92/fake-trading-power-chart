"""OKX EWY 무기한 선물의 지난 미결제약정 → _data/k200/ewy_oi_<봉>.json [[시각(초), 계약, 개, 달러]…]   python fetch_okx_oi.py"""
import json, os, time, urllib.request, datetime as dt
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "k200")
def g(u):
    for i in range(5):
        try: return json.load(urllib.request.urlopen(urllib.request.Request("https://www.okx.com" + u, headers={"User-Agent": "Mozilla/5.0"}), timeout=20))
        except urllib.error.HTTPError as e:
            if e.code != 429: return {"msg": f"HTTP {e.code}"}
            time.sleep(3 * (i + 1))
    return {"msg": "429"}
for p in ("5m", "1H", "1D"):
    out = {}; e = ""; msg = ""
    for i in range(60):
        r = g(f"/api/v5/rubik/stat/contracts/open-interest-history?instId=EWY-USDT-SWAP&period={p}&limit=100" + (f"&end={e}" if e else "")); x = r.get("data") or []; msg = r.get("msg")
        new = [z for z in x if z[0] not in out]
        if not new: break
        for z in new: out[z[0]] = [int(z[0]) // 1000, *map(float, z[1:])]
        e = min(out, key=int); time.sleep(.7)
    v = [out[k] for k in sorted(out, key=int)]; json.dump(v, open(os.path.join(OUT, f"ewy_oi_{p}.json"), "w"))
    f = lambda z: dt.datetime.fromtimestamp(z[0]).strftime("%Y-%m-%d %H:%M") + f" ${z[3]/1e6:.1f}M"
    print(p, len(v), "줄", f(v[0]) + " ~ " + f(v[-1]) if v else "", msg, flush=True)
