"""3차 확인: 장세(R20 · R50)별 하루 움직임을 긴 일봉으로.  python long_daily.py"""
import json, urllib.request, datetime as d
import numpy as np, pandas as pd
rng = np.random.default_rng(7)
u = "https://query1.finance.yahoo.com/v8/finance/chart/069500.KS?interval=1d&period1=1034000000&period2=1797465600"
r = json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=60))["chart"]["result"][0]
q = r["indicators"]["quote"][0]; x = pd.DataFrame({k: q[k] for k in ("open", "close", "volume")}, index=[d.datetime.fromtimestamp(t + 32400, d.UTC).strftime("%Y%m%d") for t in r["timestamp"]]).dropna()
x = x[(x.volume > 0) & (x.open > 0)]; x = x[x.index <= "20261216"]; x = x[~x.index.duplicated()]
print(len(x), x.index[0], x.index[-1])
pc = x.close.shift(1); x["장중"] = (x.close / x.open - 1) * 100; x["밤사이"] = (x.open / pc - 1) * 100; x["하루"] = (x.close / pc - 1) * 100
def ci(v): m = rng.choice(v, (3000, len(v))).mean(1); return np.percentile(m, [2.5, 97.5])
for n in (20, 50):
    m = x.close.rolling(n).mean(); up = (x.close > m) & (m > m.shift(5)); dn = (x.close < m) & (m < m.shift(5)); g = (up.astype(int) - dn.astype(int)).shift(1)
    for nm, lo, hi in (("지난 1년 빼고", "0", "20251211"), ("2015년부터 (지난 1년 빼고)", "20150101", "20251211"), ("지난 1년", "20251212", "20261216")):
        for k, kn in ((1, "상승장"), (-1, "하락장"), (0, "애매")):
            y = x[(g == k) & (x.index >= lo) & (x.index <= hi)]
            if len(y) < 10: continue
            print(f"R{n} {nm} {kn} {len(y)}일 " + " | ".join(f"{c} {y[c].mean():+.3f}% ({ci(y[c].to_numpy())[0]:+.3f}~{ci(y[c].to_numpy())[1]:+.3f}) 오른 날 {(y[c]>0).mean()*100:.0f}%" for c in ("장중", "밤사이", "하루")))
