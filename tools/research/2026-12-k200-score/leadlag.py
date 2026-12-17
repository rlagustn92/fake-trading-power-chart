"""선물과 옵션 중 무엇이 먼저 움직이나 (1분 · 5분).  python leadlag.py
   옵션 쏠림 = 그 칸의 (콜 쏠림 − 풋 쏠림)/2, 옵션 값 = 같은 행사가 콜 − 풋 + 행사가 (옵션으로 만든 선물 값)"""
import json, os, glob
import numpy as np, pandas as pd
from test2 import D, fut
from quick_cmp2 import load
from test2 import mn
rng = np.random.default_rng(7); G = {d: g.set_index("m") for d, g in fut.groupby("d")}
def grid(step):
    out = []
    for f in sorted(glob.glob(os.path.join(D, "opt_atm", "*.json"))):
        d = os.path.basename(f)[:8]; j = json.load(open(f)); n = sum(map(len, j["bars"].values())); x = load(j); x = x[(x.m >= 540) & (x.m < 920)]; g = G[d]; g = g[(g.index >= 540) & (g.index < 920)]
        x["k"] = x.m // step * step; w = x.groupby(["k", "s"])[["w", "buy"]].sum().unstack(fill_value=0); ix = range(540, 920, step)
        im = lambda s: (2 * w["buy"][s] / w["w"][s].replace(0, np.nan) - 1).reindex(ix).fillna(0)
        c = g.c.groupby(g.index // step * step).last().reindex(ix); r = np.log(c).diff() * 100
        syn = []
        for code in j["bars"]:
            if code[0] == "B" and "C" + code[1:] in j["bars"]:
                a, b = [pd.Series({mn(q[0]): q[4] for q in j["bars"][z]}) for z in (code, "C" + code[1:])]; t = (a - b).dropna() + int(code[-3:]); t = t[(t.index >= 540) & (t.index < 920)]; syn.append(t.groupby(t.index // step * step).last().reindex(ix))
        s = pd.concat(syn, axis=1) if syn else pd.DataFrame(index=ix); sr = (np.log(s).diff() * 100).mean(axis=1)
        out.append(pd.DataFrame({"d": d, "liq": n >= 3800, "f": r, "o": (im("B") - im("C")) / 2, "s": sr}))
    return pd.concat(out)
def lag(A, col, ks):
    res = {}
    for k in ks:
        y = A.groupby("d").f.shift(-k); ok = A[col].notna() & y.notna(); res[k] = np.corrcoef(A[col][ok], y[ok])[0, 1]
    return res
def ci(A, col, k, n=300):
    ds = A.d.unique(); P = {d: g for d, g in A.assign(y=A.groupby("d").f.shift(-k)).dropna(subset=[col, "y"]).groupby("d")}; ds = [d for d in ds if d in P]; v = []
    for _ in range(n): q = pd.concat([P[d][[col, "y"]] for d in rng.choice(ds, len(ds))]); v.append(q.corr().iloc[0, 1])
    return np.percentile(v, [2.5, 97.5])
for step, ks in ((1, range(-5, 6)), (5, range(-3, 4))):
    A = grid(step)
    for nm, a in (("모든 날", A), ("거래 많은 날", A[A.liq])):
        print(f"\n== {step}분 칸, {nm} {a.d.nunique()}일 (− = 선물이 먼저, + = 옵션이 먼저)")
        for c, n in (("o", "옵션 쏠림"), ("s", "옵션 값")):
            r = lag(a, c, ks); print(f"  {n}:", "  ".join(f"{k*step:+d}분 {v:+.3f}" for k, v in r.items()))
            print("     95% 폭:", {f"{k*step:+d}분": [round(z, 3) for z in ci(a, c, k)] for k in (-1, 1)})
        # 서로를 더 설명하나: 자기 지난 값 3칸을 넣은 뒤 상대의 지난 3칸이 더해 주는 R²
        for c, n in (("o", "옵션 쏠림"), ("s", "옵션 값")):
            g = a.groupby("d"); X = pd.DataFrame({**{f"f{i}": g.f.shift(i) for i in (1, 2, 3)}, **{f"o{i}": g[c].shift(i) for i in (1, 2, 3)}, "f": a.f, "o": a[c]}).dropna(); z = lambda cols: np.c_[np.ones(len(X)), X[cols]]
            def r2(y, cols): m = z(cols); b = np.linalg.lstsq(m, X[y], rcond=None)[0]; return 1 - ((X[y] - m @ b) ** 2).sum() / ((X[y] - X[y].mean()) ** 2).sum()
            F, O_ = ["f1", "f2", "f3"], ["o1", "o2", "o3"]; print(f"  {n}: 옵션 과거 → 선물 설명 +{(r2('f', F+O_)-r2('f', F))*100:.2f}%p | 선물 과거 → 옵션 설명 +{(r2('o', F+O_)-r2('o', O_))*100:.2f}%p (n {len(X)})")
