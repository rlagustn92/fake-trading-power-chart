"""자료 읽기 (코인은 ../_data/vwrot, 주식은 야후 일봉을 받아 ../_data/swing10에 저장).  python data.py"""
import json, os, urllib.request, datetime as dt
import numpy as np, pandas as pd
H = os.path.dirname(os.path.abspath(__file__)); D = os.path.join(H, "..", "_data"); O = os.path.join(D, "swing10"); os.makedirs(O, exist_ok=True)
SY = {"EWY": ("EWY", -18000), "KODEX 레버리지": ("122630.KS", 32400), "SK하이닉스": ("000660.KS", 32400), "삼성전자": ("005930.KS", 32400), "SOXL": ("SOXL", -18000)}
COST = {"BTC": .10, "ETH": .10, "SOL": .10, "EWY": .11, "KODEX 레버리지": .04, "SK하이닉스": .11, "삼성전자": .11, "SOXL": .11}
def yahoo(n):
    s, tz = SY[n]; f = os.path.join(O, s + ".json")
    if not os.path.exists(f):
        u = f"https://query1.finance.yahoo.com/v8/finance/chart/{s}?interval=1d&period1=946684800&period2=1797465600&events=div"
        open(f, "wb").write(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read())
    r = json.load(open(f))["chart"]["result"][0]; q = r["indicators"]["quote"][0]
    x = pd.DataFrame({"o": q["open"], "h": q["high"], "l": q["low"], "c": q["close"], "v": q["volume"], "a": r["indicators"]["adjclose"][0]["adjclose"]}, index=pd.to_datetime([dt.datetime.fromtimestamp(t + tz, dt.UTC).strftime("%Y-%m-%d") for t in r["timestamp"]])).dropna()
    x = x[(x.v > 0) & (x.o > 0)]; x = x[~x.index.duplicated()]; x = x[(x.index <= "2026-12-16") & (x.index >= ("2005" if n == "SK하이닉스" else "2000"))]; k = x.a / x.c
    for c in "ohlc": x[c] = x[c] * k
    return x[list("ohlc")]
def coin(s):
    x = pd.DataFrame(json.load(open(os.path.join(D, "vwrot", s + "USDT_4h.json"))), columns=list("tohlcv")); x.index = pd.to_datetime(x.t, unit="s"); return x[list("ohlc")]
def load():
    """종목 → (일봉, 길 봉, 날마다 다음 날 첫 길 봉 번호, 하루 봉 수, 최대 봉 수)"""
    out = {}
    for s in ("BTC", "ETH", "SOL"):
        p = coin(s); g = p.groupby(p.index.normalize()); n = g.size(); d = g.agg(o=("o", "first"), h=("h", "max"), l=("l", "min"), c=("c", "last"))[n == 6]; nx = p.index.searchsorted(d.index + pd.Timedelta(days=1)); out[s] = (d, p, nx, 6, 72)
    for s in SY: d = yahoo(s); out[s] = (d, d, np.arange(1, len(d) + 1), 1, 8)
    return out
if __name__ == "__main__":
    for s, (d, p, nx, *_ ) in load().items(): r = d.c.pct_change().abs(); print(f"{s:<9} {d.index[0].date()} ~ {d.index[-1].date()} {len(d)}일 · 하루 평균 {r.mean()*100:.1f}% · 가장 큰 하루 {d.c.pct_change().max()*100:+.0f}% {d.c.pct_change().min()*100:+.0f}% ({d.c.pct_change().idxmax().date()}, {d.c.pct_change().idxmin().date()})")
    print(yahoo("EWY").tail(4).round(2).to_string())
