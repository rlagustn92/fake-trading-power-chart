"""앱 connors.js와 같은 셈인지 대조할 값 (가짜 봉 3,000개, tests.js가 같은 봉을 만든다).  python app_check.py"""
import numpy as np, pandas as pd
import split3 as S3
from confirm import t2
def fake(n=3000, seed=7):
    x = seed; out = []; p = 100.
    def u():
        nonlocal x; x = x * 48271 % 2147483647; return x / 2147483647
    for i in range(n):
        o = p * (1 + (u() - .5) * .01); c = o * (1 + (u() - .5) * .08 + (.004 if i // 200 % 2 == 0 else -.004)); h = max(o, c) * (1 + u() * .02); l = min(o, c) * (1 - u() * .02); out.append((o, h, l, c)); p = c
    return pd.DataFrame(out, columns=list("ohlc"))
d = fake(); g = t2(d).to_numpy(); P = tuple(d[k].to_numpy() for k in "ohlc")
for N in (12, 8):
    for en in ("B 0·−1.5·−3", "A 한 번에"):
        kind, st = S3.ENT[en]; free = 0; out = []
        for i in np.flatnonzero(g):
            j = i + 1
            if j < free or j + N > len(d): continue
            r, q, k = S3.walk(P, j, int(g[i]), N, 1, kind, st, S3.EX["X3 10 절반·끝"]); out.append((i, g[i], r, q, k)); free = k + 1
        a = np.array(out); print(N, en, len(a), "롱", int((a[:, 1] > 0).sum()), "합", round(a[:, 2].sum(), 6), "찬 크기 합", round(a[:, 3].sum(), 6), "끝난 날 합", int(a[:, 4].sum()), "첫 신호", [int(x) for x in a[:3, 0]])
