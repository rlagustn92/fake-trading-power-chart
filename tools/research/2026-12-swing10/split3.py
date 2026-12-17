"""3번 나눠 들어가기 (RULES.md).  python split3.py"""
import numpy as np, pandas as pd
import score as Z
from confirm import OLD, NEW, use, t2, ci
ENT = {"A 한 번에": ("px", (0,)), "B 0·−1.5·−3": ("px", (0, 1.5, 3)), "C 0·−2·−4": ("px", (0, 2, 4)), "D 하루씩": ("day", (0, 1, 2))}
EX = {"X1 +10 전부": ((10, 1.),), "X2 5·10·끝": ((5, 1 / 3), (10, 1 / 3)), "X3 10 절반·끝": ((10, .5),)}
def walk(P, j, s, N, per, kind, steps, tps, sl=5.):
    o, h, l, c = P; e = o[j]; S = e * (1 - s * sl / 100); n = len(steps); w = 1 / n; q = w; cost = w * e; left = None; pnl = 0.; m = min(j + N, len(o)); fills = [0]; out = 0.  # out = 판 몫(찬 것 대비)
    nt = 0; got = 0.; pend = list(steps[1:]); base = 0.
    ex = []  # (가격, 찬 물량 가운데 몫)
    frac = 1.
    for k in range(j, m):
        gap = k > j
        if kind == "day" and pend and k == j + pend[0] * per: cost += w * o[k]; q += w; pend.pop(0)
        if gap and s * (o[k] - S) <= 0: ex.append((o[k], frac)); frac = 0; break
        hitS = l[k] <= S if s > 0 else h[k] >= S; T = e * (1 + s * tps[nt][0] / 100) if nt < len(tps) else None; hitT = T is not None and (h[k] >= T if s > 0 else l[k] <= T)
        if kind == "px" and pend and (hitS or not hitT):
            while pend:
                L = e * (1 - s * pend[0] / 100)
                if (l[k] <= L if s > 0 else h[k] >= L): f = (min(o[k], L) if s > 0 else max(o[k], L)) if gap else L; cost += w * f; q += w; pend.pop(0)
                else: break
        if hitS: ex.append((S, frac)); frac = 0; break
        while nt < len(tps):
            T = e * (1 + s * tps[nt][0] / 100)
            if not (h[k] >= T if s > 0 else l[k] <= T): break
            f = (max(o[k], T) if s > 0 else min(o[k], T)) if gap else T; a = min(frac, tps[nt][1]); ex.append((f, a)); frac -= a; nt += 1; pend = []
        if frac <= 1e-9: break
    if frac > 1e-9: ex.append((c[min(k, m - 1)], frac))
    avg = cost / q; return s * sum(a * (x / avg - 1) for x, a in ex) * 100 * q, q, k
def run(X, ent, tps):
    kind, st = ENT[ent]; out = []
    for s, (d, p, nx, per, N) in X.items():
        P = tuple(p[k].to_numpy() for k in "ohlc"); g = t2(d).to_numpy(); free = 0; lo = s in Z.LONG_ONLY; cst = Z.COST[s]; av = np.mean(st) if kind == "px" else 0; risk = (5 - av) / (1 - av / 100) + cst
        for i in np.flatnonzero(g):
            j = nx[i]; q = int(g[i])
            if j >= len(P[0]) or j < free or (lo and q < 0): continue
            r, f, k = walk(P, j, q, N, per, kind, st, tps); days = (p.index[k] - p.index[j]).days + 1; r -= f * (cst + (.03 * days if q > 0 and not lo else 0)); out.append((s, d.index[i], q, r, r / risk, f)); free = k + 1
    return pd.DataFrame(out, columns=["s", "t", "q", "r", "R", "f"])
if __name__ == "__main__":
    for X, n in ((OLD, "처음 8종목"), (NEW, "새 26종목")):
        use(X); print(f"\n== {n}: 전체 크기 대비 % (롱/숏) · R 평균 (롱/숏) · 이김 · 찬 크기")
        for xn, tps in EX.items():
            for en in ENT: t = run(X, en, tps); u = t.assign(r=t.R); a, b = ci(u); print(f"  {xn:<12} {en:<12} {t.r.mean():+.3f}% ({t.r[t.q>0].mean():+.2f}/{t.r[t.q<0].mean():+.2f}) · R {t.R.mean():+.3f} ({a:+.3f}~{b:+.3f}) ({t.R[t.q>0].mean():+.3f}/{t.R[t.q<0].mean():+.3f}) · 이김 {(t.r>0).mean()*100:.0f}% · 찬 크기 {t.f.mean()*100:.0f}% · {len(t)}번")
