"""며칠 들고 10% 먹기 (RULES.md).  python score.py"""
import numpy as np, pandas as pd
from data import load, coin, COST
rng = np.random.default_rng(7); X = load(); LONG_ONLY = {"KODEX 레버리지"}; PER = {s: (4 if s in ("BTC", "ETH", "SOL") else 1) for s in X}
def walk(p, j, s, tp, sl, N):
    """p(배열 o h l c) j번 봉 시가에 들어감 → (수익 %, 나온 봉, 어떻게). 한 봉에 둘 다면 손절"""
    o, h, l, c = p; e = o[j]; T = e * (1 + s * tp / 100) if tp else None; S = e * (1 - s * sl / 100); m = min(j + N, len(o)); w = m - 1
    for k in range(j, m):
        if s * (o[k] - S) <= 0 and k > j: return s * (o[k] / e - 1) * 100, k, "손절"
        if T and s * (o[k] - T) >= 0 and k > j: return s * (o[k] / e - 1) * 100, k, "익절"
        if (l[k] <= S if s > 0 else h[k] >= S): return -sl, k, "손절"
        if T and (h[k] >= T if s > 0 else l[k] <= T): return tp, k, "익절"
    return s * (c[w] / e - 1) * 100, w, "시간"
def rsi2(c): d = c.diff(); u = d.clip(lower=0).ewm(alpha=.5, adjust=False).mean(); v = (-d.clip(upper=0)).ewm(alpha=.5, adjust=False).mean(); return 100 - 100 / (1 + u / v.replace(0, 1e-12))
def atr(d, n=14): pc = d.c.shift(1); return pd.concat([d.h - d.l, (d.h - pc).abs(), (d.l - pc).abs()], axis=1).max(axis=1).ewm(alpha=1 / n, adjust=False).mean()
def ichi(d):
    f = lambda n: (d.h.rolling(n).max() + d.l.rolling(n).min()) / 2; t, k = f(9), f(26); a, b = ((t + k) / 2).shift(25), f(52).shift(25); up = (t > k) & (d.c > pd.concat([a, b], axis=1).max(axis=1)) & (d.c > d.c.shift(25)); dn = (t < k) & (d.c < pd.concat([a, b], axis=1).min(axis=1)) & (d.c < d.c.shift(25)); ok = b.notna()
    return ((up & ~up.shift(1, fill_value=False)).astype(int) - (dn & ~dn.shift(1, fill_value=False)).astype(int)).where(ok, 0)
def sig(d):
    c = d.c; m50, m25, m20 = c.rolling(50).mean(), c.rolling(25).mean(), c.rolling(20).mean(); r, a = rsi2(c), atr(d); z = (c - m25) / a; b = lambda u, v: (u.astype(int) - v.astype(int))
    return {"T1 20일 돌파": b(c > c.shift(1).rolling(20).max(), c < c.shift(1).rolling(20).min()), "T2 추세+눌림": b((c > m50) & (m50 > m50.shift(5)) & (r < 10), (c < m50) & (m50 < m50.shift(5)) & (r > 90)), "T3 너무 벌어짐": b(z < -3, z > 3), "T4 일목 일봉": ichi(d), "T5 장세대로": b((c > m20) & (m20 > m20.shift(5)), (c < m20) & (m20 < m20.shift(5)))}
def trades(s, sg, nx, idx, p, N, tp=10, sl=5, lev=1, every=False):
    P = tuple(p[k].to_numpy() for k in "ohlc"); out = []; free = 0; per = PER[s]
    for i in np.flatnonzero(sg.to_numpy()):
        j = nx[i]; q = int(sg.iloc[i])
        if j >= len(P[0]) or (not every and j < free) or (s in LONG_ONLY and q < 0): continue
        r, k, how = walk(P, j, q, tp, sl, N); days = (p.index[k] - p.index[j]).days + 1; out.append((s, idx[i], q, (r - COST[s] - (.03 * days if q > 0 and s not in LONG_ONLY else 0)) * lev, days, how)); free = k + 1
    return pd.DataFrame(out, columns=["s", "t", "q", "r", "days", "how"])
def ci(t, n=2000):
    b = (t.t.astype("int64") // (30 * 86400 * 10 ** 9)) if str(t.t.dtype).endswith("ns]") else (t.t.astype("datetime64[ns]").astype("int64") // (30 * 86400 * 10 ** 9)); g = t.groupby(b).r.agg(["sum", "count"]).to_numpy(); m = g[rng.integers(0, len(g), (n, len(g)))].sum(1); return np.percentile(m[:, 0] / m[:, 1], [2.5, 97.5])
MID = {s: v[0].index[len(v[0]) // 2] for s, v in X.items()}; half = lambda t: t.t < t.s.map(MID)
def allsig():
    S = {}
    for s, (d, p, nx, per, N) in X.items():
        for k, g in sig(d).items(): S.setdefault(k, []).append((s, g, nx, d.index, p, N))
        if per > 1: g = ichi(p); S.setdefault("T4h 일목 4시간(코인)", []).append((s, g, np.arange(1, len(p) + 1), p.index, p, N))
    return S
def base(tp=10, sl=5, lev=1, half_n=1):
    o = []
    for s, (d, p, nx, per, N) in X.items():
        for q in (1, -1): o.append(trades(s, pd.Series(q, d.index), nx, d.index, p, N, tp, sl, lev, True))
    return pd.concat(o)
if __name__ == "__main__":
    print("== 1부: 아무 날 다음 시가에 들어갔을 때 12일(주식 거래일 8일) 안에 닿는 비율 (위 / 아래)")
    for s, (d, p, nx, per, N) in X.items():
        o, h, l = (p[k].to_numpy() for k in "ohl"); line = f"  {s:<9}"
        for nm, a in (("전체", 0), ("최근 2년", d.index.searchsorted(pd.Timestamp("2024-12-16")))):
            J = [j for j in nx[a:] if j + N <= len(o)]; U = np.array([h[j:j + N].max() / o[j] - 1 for j in J]) * 100; L = np.array([1 - l[j:j + N].min() / o[j] for j in J]) * 100; line += f"| {nm} {len(J)}일: " + " · ".join(f"{x}% {(U>=x).mean()*100:.0f}/{(L>=x).mean()*100:.0f}" for x in (5, 10, 20)) + " "
        print(line)
    S = allsig(); B = base(); Bm = B.groupby(["s", "q"]).r.mean(); bh = {(a, *k): v for a, g in ((True, B[half(B)]), (False, B[~half(B)])) for k, v in g.groupby(["s", "q"]).r.mean().items()}
    print("\n== 비교 B: 아무 날에나 (익절 10 · 손절 5 · 12일, 비용 뺀 한 번 평균 %)"); print("  " + " | ".join(f"{s} 롱 {Bm.get((s,1),np.nan):+.2f} 숏 {Bm.get((s,-1),np.nan):+.2f}" for s in X))
    print("\n== 2부: 방법 (익절 10 · 손절 5 · 최대 12일). B = 같은 종목 · 방향을 아무 날에나")
    for k, L in S.items():
        t = pd.concat([trades(*a) for a in L]); t["b"] = [bh[(h, s, q)] for h, s, q in zip(half(t), t.s, t.q)]; a, z = t[half(t)], t[~half(t)]; lo, hi = ci(t); ps = t.groupby("s").r.mean(); n6 = (ps > 0).sum()
        ok = a.r.mean() > 0 and z.r.mean() > 0 and a.r.mean() > a.b.mean() and z.r.mean() > z.b.mean() and n6 >= np.ceil(len(ps) * .75); v = "합격" if ok and lo > 0 else "보류" if ok else "탈락"
        print(f"\n {k}  [{v}]  {len(t)}번 평균 {t.r.mean():+.2f} ({lo:+.2f}~{hi:+.2f}) 앞 {a.r.mean():+.2f}(B {a.b.mean():+.2f}) 뒤 {z.r.mean():+.2f}(B {z.b.mean():+.2f}) · 익절 {(t.how=='익절').mean()*100:.0f}% 손절 {(t.how=='손절').mean()*100:.0f}% 시간 {(t.how=='시간').mean()*100:.0f}% · 들고 있은 날 {t.days.mean():.1f}")
        for q, n in ((1, "롱"), (-1, "숏")): y = t[t.q == q]; l2, h2 = ci(y); print(f"    {n} {len(y)}번 이김 {(y.r>0).mean()*100:.0f}% 평균 {y.r.mean():+.2f} ({l2:+.2f}~{h2:+.2f}) B {y.b.mean():+.2f} 앞 {y.r[half(y)].mean():+.2f} 뒤 {y.r[~half(y)].mean():+.2f} 최근 2년 {y.r[y.t>='2024-12-16'].mean():+.2f}(n{(y.t>='2024-12-16').sum()})")
        print("    종목(롱/숏): " + " · ".join(f"{s} {t.r[(t.s==s)&(t.q==1)].mean():+.2f}/{t.r[(t.s==s)&(t.q==-1)].mean():+.2f}" for s in ps.index))
    print("\n== 옆 숫자: 방법별 한 번 평균 (롱/숏) [B 롱/숏]"); 
    for nm, kw in (("손절 3", dict(sl=3)), ("손절 5 (주)", {}), ("손절 7", dict(sl=7)), ("손절 10", dict(sl=10)), ("익절 없음 · 손절 5", dict(tp=None)), ("익절 20 · 손절 5", dict(tp=20)), ("2배: 값 5 · 2.5", dict(tp=5, sl=2.5, lev=2))):
        b = base(**kw); print(f"  {nm:<16} B {b.r[b.q>0].mean():+.2f}/{b.r[b.q<0].mean():+.2f} | " + " | ".join(f"{k[:3].strip()} {t.r[t.q>0].mean():+.2f}/{t.r[t.q<0].mean():+.2f}" for k, t in ((k, pd.concat([trades(*a, **kw) for a in L])) for k, L in S.items())))
