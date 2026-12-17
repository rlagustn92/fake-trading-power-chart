"""5차 시험: 옛 고수 단타 기법 (RULES.md 5차).  python masters.py"""
import json, os
import numpy as np, pandas as pd
from test2 import load1, L, E_, rng
END = 15 * 60 + 15; K = {d: g.sort_values("m").set_index("m") for d, g in load1("k200_kis_1m").groupby("d")}
K = {d: g[(g.index >= 540) & (g.index <= 930)] for d, g in K.items()}; DS = [d for d in sorted(K) if len(K[d]) > 300 and K[d].index[0] < 545]  # 늦게 여는 날(수능 등) · 반쪽 날 뺌
DY = pd.DataFrame({d: dict(o=K[d].o.iloc[0], h=K[d].h.max(), l=K[d].l.min(), c=K[d].c.iloc[-1]) for d in DS}).T
def first(g, up, dn, a, stop_up, stop_dn, last=870):
    """a분부터 1분봉 종가가 up 위 / dn 아래로 처음 넘으면 들어가고 손절이나 END에 나옴 → (방향, 들어갈 분, 나올 분, 손절?)"""
    w = g.c[(g.index >= a) & (g.index < last)]; hit = w[(w > up) | (w < dn)]
    if not len(hit): return None
    t, s = hit.index[0], 1 if hit.iloc[0] > up else -1; z = g.c[(g.index > t) & (g.index < END)]; k = z[z <= stop_up] if s > 0 else z[z >= stop_dn]
    return (s, t + 1, k.index[0] + 1 if len(k) else END, bool(len(k)))
def A(i, d, k):
    g, p = K[d], DY.iloc[i - 1]; o = DY.o[d]; r = (p.h - p.l) * k; x = first(g, o + r, o - r, 540, o, o); return [x] if x else []
def B(i, d, n):
    g = K[d]; w = g[g.index < 540 + n]; hi, lo = w.h.max(), w.l.min(); x = first(g, hi, lo, 540 + n, lo, hi); return [x] if x else []
MV = pd.DataFrame({d: (K[d].c.reindex(range(540, 931)).ffill() / DY.o[d] - 1).abs() for d in DS})
def C(i, d, _):
    if i < 14: return []
    g = K[d]; c = g.c.reindex(range(540, END + 1)).ffill(); vw = ((g.c * g.v).cumsum() / g.v.cumsum()).reindex(c.index).ffill(); pc = DY.c.iloc[i - 1]; o = DY.o[d]; s = MV[DS[i - 14:i]].mean(axis=1); hi, lo = max(o, pc), min(o, pc); out = []; pos = 0
    for T in range(570, END, 30):
        q, U, D_ = c[T - 1], hi * (1 + s[T - 1]), lo * (1 - s[T - 1]); v = vw[T - 1]
        if pos > 0 and q < max(U, v) or pos < 0 and q > min(D_, v): out.append((pos, t0, T, True)); pos = 0
        if not pos and T <= 870:
            if q > U and q > v: pos, t0 = 1, T
            elif q < D_ and q < v: pos, t0 = -1, T
    if pos: out.append((pos, t0, END, False))
    return out
def Dd(i, d, _):
    g, p = K[d], DY.iloc[i - 1]; c = g.c[g.index < 870]; best = None
    for s in (1, -1):
        out = c[c < p.l] if s > 0 else c[c > p.h]
        if not len(out) or out.index[0] >= 869: continue
        back = c[(c.index > out.index[0]) & ((c > p.l) if s > 0 else (c < p.h))]
        if len(back) and (best is None or back.index[0] < best[1]): t = back.index[0]; best = (s, t, g.l[g.index <= t].min() if s > 0 else g.h[g.index <= t].max())
    if not best: return []
    s, t, st = best; z = g.c[(g.index > t) & (g.index < END)]; k = z[z < st] if s > 0 else z[z > st]; return [(s, t + 1, k.index[0] + 1 if len(k) else END, bool(len(k)))]
def price(prod, d, t):
    if prod == "LEV": g = L.get(d); x = g[(g.index >= t) & (g.index < t + 5)] if g is not None else []; return x.o.iloc[0] if len(x) else np.nan
    g = E_.get(d); return g.o.get(-(-t // 5) * 5, np.nan) if g is not None else np.nan
def run(fn, par):
    out = []
    for i, d in enumerate(DS):
        if i < 21: continue
        for s, a, b, st in fn(i, d, par): out.append((d, s, a, b, st))
    return pd.DataFrame(out, columns=["d", "s", "a", "b", "st"])
def fill(t, prod, cost):
    t = t[t.s > 0] if prod == "LEV" else t; p = [(price(prod, d, a), price(prod, d, b)) for d, a, b in zip(t.d, t.a, t.b)]; t = t.assign(r=[s * (y / x - 1) * 100 - cost for s, (x, y) in zip(t.s, p)], e=[-(-a // 5) * 5 for a in t.a]); return t.dropna(subset=["r"])
def ci(t): g = t.groupby("d").r.agg(["sum", "count"]).to_numpy(); m = g[rng.integers(0, len(g), (3000, len(g)))].sum(1); return np.percentile(m[:, 0] / m[:, 1], [2.5, 97.5])
def line(n, t, cut):
    if len(t) < 12: return f"  {n:<26} 횟수 부족 ({len(t)})"
    a, b = t[t.d < cut], t[t.d >= cut]; lo, hi = ci(t); w, l = t.r[t.r > 0], t.r[t.r <= 0]
    return f"  {n:<26} n{len(t):<4} 맞음 {len(w)/len(t)*100:3.0f}%  딸 때 {w.mean():+.2f} 잃을 때 {l.mean():+.2f}  평균 {t.r.mean():+.3f} ({lo:+.2f}~{hi:+.2f})  앞 {a.r.mean():+.3f}(n{len(a)}) 뒤 {b.r.mean():+.3f}(n{len(b)})  롱 {t.r[t.s>0].mean():+.3f}(n{(t.s>0).sum()}) 숏 {t.r[t.s<0].mean():+.3f}(n{(t.s<0).sum()})"
EMA = DY.c.ewm(span=10, adjust=False).mean(); TREND = np.sign(DY.c - EMA).shift(1); RG = (DY.h - DY.l) / DY.o; NARROW = (RG < RG.rolling(20).median()).shift(1)
S = {"A 변동성 돌파 0.5": (A, .5), "A 0.3": (A, .3), "A 0.7": (A, .7), "B 시가 범위 30분": (B, 30), "B 15분": (B, 15), "B 60분": (B, 60), "C 소음 구간 돌파": (C, 0), "D 실패한 돌파": (Dd, 0)}
if __name__ == "__main__":
    T = {k: run(*v) for k, v in S.items()}; every = [d for d in DS[21:]]
    for s, n in ((1, "무조건 롱"), (-1, "무조건 숏")): T[n] = pd.DataFrame([(d, s, 570, END, False) for d in every], columns=["d", "s", "a", "b", "st"])
    print(f"{len(every)}일 {every[0]} ~ {every[-1]}")
    for pn, p, cost in (("레버리지 롱만 · 0.04%", "LEV", .04), ("EWY 시장가 · 0.11%", "EWY", .11), ("EWY 지정가 · 0.04%", "EWY", .04)):
        F = {k: fill(t, p, cost) for k, t in T.items()}; have = sorted(F["무조건 숏" if p == "EWY" else "무조건 롱"].d.unique()); cut = have[int(len(have) * .6)]
        print(f"\n===== {pn} · {len(have)}일 (뒤 구간은 {cut}부터) =====")
        for fn, f in (("전체", lambda t: t), ("슈워츠 10일선 쪽만", lambda t: t[t.s == t.d.map(TREND)]), ("전날 폭이 좁은 날만", lambda t: t[t.d.map(NARROW) == True])):
            print(f" [{fn}]")
            for k, t in F.items(): print(line(k, f(t), cut))
