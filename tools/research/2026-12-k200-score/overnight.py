"""밤사이(종가 → 다음 시가)와 장중(시가 → 종가)을 시대별로.  python overnight.py"""
from masters_daily import get, ci
import numpy as np, pandas as pd
for s, n, era in (("069500.KS", "KODEX 200", ("2007", "2013", "2020", "2025")), ("122630.KS", "KODEX 레버리지", ("2010", "2013", "2020", "2025"))):
    x = get(s, 32400); on = ((x.open / x.close.shift(1) - 1) * 100 - .04).dropna(); day = (x.close / x.open - 1) * 100 - .04; m = x.close.rolling(20).mean(); up = ((x.close > m) & (m > m.shift(5))).shift(1); dn = ((x.close < m) & (m < m.shift(5))).shift(1)
    on = on[on.abs() < 25]; print(f"\n== {n} {x.index[0]} ~ {x.index[-1]} (비용 0.04% 뺌)")
    for a, b in list(zip(era, era[1:] + ("2027",))) + [(era[0], "2027")]:
        v, w = on[(on.index >= a) & (on.index < b)], day[(day.index >= a) & (day.index < b)]; q = (1 + v / 100).cumprod(); U, D_ = v[up.reindex(v.index) == True], v[dn.reindex(v.index) == True]
        print(f"  {a}~{int(b)-1} 밤사이 {v.mean():+.3f} ({ci(v.to_numpy())[0]:+.3f}~{ci(v.to_numpy())[1]:+.3f}) 맞음 {(v>0).mean()*100:.0f}% 최악 {v.min():+.1f}% 크게 깎인 때 {(q/q.cummax()-1).min()*100:.0f}% | 장중 {w.mean():+.3f} ({ci(w.to_numpy())[0]:+.3f}~{ci(w.to_numpy())[1]:+.3f}) | 밤사이 상승장 {U.mean():+.3f}(n{len(U)}) 하락장 {D_.mean():+.3f}(n{len(D_)})")
