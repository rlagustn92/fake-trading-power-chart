"""선물과 순수 PCR이 어긋날 때 (RULES.md 어긋남 시험).  python diverge.py   (quick_cmp2.py를 먼저)"""
import json, os
import numpy as np, pandas as pd
from test2 import D
rng = np.random.default_rng(7); A = pd.read_pickle(os.path.join(D, "cmp2.pkl")).reset_index(drop=True); H = (5, 15, 30, 60)
r = pd.Series(json.load(open(os.path.join(D, "k200_1d.json")))).sort_index(); m = r.rolling(20).mean(); rg = (((r > m) & (m > m.shift(5))).astype(int) - ((r < m) & (m < m.shift(5))).astype(int)).shift(1); A["g"] = [rg.get(d) for d in A.d]
ds = sorted(A.d.unique()); cut = ds[int(len(ds) * .6)]; big = A.now.abs() >= A.now.abs().quantile(.4); s = np.sign(A.now)

import test2 as Z; G = {d: x.set_index("m").c for d, x in Z.fut.groupby("d")}
def ext(d, T):
    c = G[d]; w = c[(c.index >= T - 60) & (c.index < T - 5)]; n = c[(c.index >= T - 5) & (c.index < T)]
    return 0 if len(w) < 40 or not len(n) else 1 if n.max() > w.max() else -1 if n.min() < w.min() else 0
A["x"] = [ext(d, T) for d, T in zip(A.d, A["T"])]
def boot(t):
    q = t.groupby("d").r.agg(["sum", "count"]).to_numpy(); z = q[rng.integers(0, len(q), (3000, len(q)))].sum(1); return np.percentile(z[:, 0] / z[:, 1], [2.5, 97.5])
def line(nm, j, side):
    """side = 들어갈 쪽 (+1 롱, −1 숏)"""
    out = f"  {nm:<26} {A.d[j].nunique():>2}일 {int(j.sum()):>4}칸"
    for h in H:
        t = pd.DataFrame({"d": A.d, "r": side * A[h]})[j].dropna()
        if len(t) < 15: out += f" | {h}분 부족"; continue
        lo, hi = boot(t); a, b = t.r[t.d < cut].mean(), t.r[t.d >= cut].mean(); out += f" | {h}분 {(t.r>0).mean()*100:.0f}% {t.r.mean():+.3f} ({lo:+.2f}~{hi:+.2f}) 앞{a:+.2f} 뒤{b:+.2f}"
    print(out)
print(len(ds), "일, 앞/뒤 나눔", cut, "| 값은 '선물이 꺾이는 쪽'으로 들어갔을 때")
for k in ("V2", "V3"):
    line(f"A {k} 어긋남", big & (A[k] * s <= -.1), -s); line(f"  {k} 같은 쪽", big & (A[k] * s >= .1), -s)
line("  선물만 (전체)", big, -s)
for u, nm in ((1, "오름+풋 쪽 → 숏"), (-1, "내림+콜 쪽 → 롱")): line("A V2 " + nm, big & (s == u) & (A.V2 * s <= -.1), -s)
line("B 새 고점·저점 어긋남", (A.x != 0) & (A.V2 * A.x <= 0), -A.x); line("  새 고점·저점 같은 쪽", (A.x != 0) & (A.V2 * A.x > 0), -A.x)
dn = A.g == -1
line("C 하락장 오름+풋 쪽 → 숏", dn & big & (s > 0) & (A.V2 <= -.1), -1.0 + 0 * s); line("  하락장 오름+콜 쪽 → 숏", dn & big & (s > 0) & (A.V2 >= .1), -1.0 + 0 * s); line("  하락장 내림+풋 쪽 → 숏", dn & big & (s < 0) & (A.V2 <= -.1), -1.0 + 0 * s); line("  하락장 내림+콜 쪽 → 숏", dn & big & (s < 0) & (A.V2 >= .1), -1.0 + 0 * s)
