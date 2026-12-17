"""5차 긴 확인: 변동성 돌파(윌리엄스)를 시대별 일봉으로 (RULES.md 5차).  python masters_daily.py"""
import json, urllib.request, datetime as d
import numpy as np, pandas as pd
rng = np.random.default_rng(7)
def get(s, tz):
    u = f"https://query1.finance.yahoo.com/v8/finance/chart/{s}?interval=1d&period1=700000000&period2=1797465600"
    r = json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=60))["chart"]["result"][0]
    q = r["indicators"]["quote"][0]; x = pd.DataFrame({k: q[k] for k in ("open", "high", "low", "close", "volume")}, index=[d.datetime.fromtimestamp(t + tz, d.UTC).strftime("%Y%m%d") for t in r["timestamp"]]).dropna()
    x = x[(x.volume > 0) & (x.open > 0) & (x.high > x.low)]; return x[~x.index.duplicated()][lambda z: z.index <= "20261216"]
def ci(v): m = rng.choice(v, (3000, len(v))).mean(1); return np.percentile(m, [2.5, 97.5])
if __name__ == "__main__":
    for s, n, tz, era in (("069500.KS", "KODEX 200", 32400, ("2007", "2013", "2020", "2025")), ("SPY", "미국 SPY", -18000, ("1993", "2000", "2010", "2020", "2025")), ("QQQ", "미국 QQQ", -18000, ("1999", "2010", "2020", "2025"))):
        x = get(s, tz); rg = (x.high - x.low).shift(1); print(f"\n== {n} {len(x)}일 {x.index[0]} ~ {x.index[-1]} (비용 0.04% 뺌)"); same = (x.open == x.low).mean(); print(f"   (시가 = 저가인 날 {same*100:.1f}%)")
        for k in (.3, .5, .7):
            U, D_ = x.open + rg * k, x.open - rg * k; R = {"롱": ((x.close / U - 1) * 100 - .04)[x.high > U], "숏": (-(x.close / D_ - 1) * 100 - .04)[x.low < D_]}
            for a, b in zip(era, era[1:] + ("2027",)):
                print(f"  k{k} {a}~{int(b)-1} " + " | ".join(f"{t} {len(v)}번 맞음 {(v>0).mean()*100:.0f}% 평균 {v.mean():+.3f} ({ci(v.to_numpy())[0]:+.3f}~{ci(v.to_numpy())[1]:+.3f})" for t, v in ((t, r[(r.index >= a) & (r.index < b)]) for t, r in R.items())))
