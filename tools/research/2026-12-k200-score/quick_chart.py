"""최근 2일 + 오늘의 선물 5분봉과 순수 PCR(시가 근처, 최근 15분). 값 = (가격 − 기준) x 10 정수   python quick_chart.py"""
import json, os, pandas as pd
from test2 import D, fut, mn
from quick_cmp2 import load, vals
for d, base in (("20261215", 740), ("20261216", 730), ("today", 770)):
    j = json.load(open(os.path.join(D, "today.json" if d == "today" else f"opt_atm/{d}.json")))
    if d == "today": g = pd.DataFrame(j["fut"], columns=["t", "o", "h", "l", "c", "v"]); g["m"] = g.t.map(mn); g = g[g.m < g.m.max() // 5 * 5]
    else: g = fut[fut.d == d]
    g = g[(g.m >= 540) & (g.m < 930)].sort_values("m"); x = load(j); b = g.groupby(g.m // 5 * 5).agg(o=("o", "first"), h=("h", "max"), l=("l", "min"), c=("c", "last"))
    print(d, base, j["exp"], len(b), ",".join(str(round((v - base) * 10)) if i < 4 else str(round(v * 100)) for m, r in zip(b.index, b.to_numpy()) for i, v in enumerate([*r, vals(x, m + 5)[0]])))
