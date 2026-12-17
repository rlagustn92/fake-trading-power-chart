"""확인 시험: 안 본 종목 26개에서 T2 (RULES.md 확인 시험).  python confirm.py"""
import json, os
import numpy as np, pandas as pd, datetime as dt
import data, score as Z
from fetch_new import COINS, US, KR
from score import rsi2, trades, ci, half
OLD = dict(Z.X)
def coin4(s):
    p = pd.DataFrame(json.load(open(os.path.join(data.O, s + "_4h.json"))), columns=list("tohlcv")); p.index = pd.to_datetime(p.t, unit="s"); p = p[list("ohlc")]; p = p[~p.index.duplicated()]
    g = p.groupby(p.index.normalize()); n = g.size(); d = g.agg(o=("o", "first"), h=("h", "max"), l=("l", "min"), c=("c", "last"))[n == 6]; return d, p, p.index.searchsorted(d.index + pd.Timedelta(days=1)), 6, 72
NEW = {s: coin4(s) for s in COINS}
for s in US + list(KR):
    n = KR.get(s, s); data.SY[n] = (s, 32400 if s.endswith(".KS") else -18000); d = data.yahoo(n); d = d[d.index >= "2005"]; r = d.c.pct_change().abs(); bad = r[r > .6]
    if len(bad) or (d <= 0).any().any(): print("값 확인 필요:", n, {str(i.date()): round(v * 100) for i, v in bad.items()}, (d <= 0).any(axis=1).sum())
    NEW[n] = (d, d, np.arange(1, len(d) + 1), 1, 8)
def use(X):
    Z.X = X; Z.PER.update({s: (4 if v[3] == 6 else 1) for s, v in X.items()}); Z.COST.update({s: data.COST.get(s, .10 if v[3] == 6 else .11) for s, v in X.items()}); Z.MID.clear(); Z.MID.update({s: v[0].index[len(v[0]) // 2] for s, v in X.items()})
def t2(d, ma=50, lo=10): c = d.c; m = c.rolling(ma).mean(); r = rsi2(c); return ((c > m) & (m > m.shift(5)) & (r < lo)).astype(int) - ((c < m) & (m < m.shift(5)) & (r > 100 - lo)).astype(int)
def go(X, f=t2, late=0, **kw): return pd.concat([trades(s, f(d), nx + late, d.index, p, N, **kw) for s, (d, p, nx, per, N) in X.items()])
def show(nm, t, B, det=True):
    bm = B.groupby(["s", "q"]).r.mean(); t["b"] = [bm[(s, q)] for s, q in zip(t.s, t.q)]; lo, hi = ci(t); a = half(t); print(f"\n [{nm}] {len(t)}번 평균 {t.r.mean():+.2f} ({lo:+.2f}~{hi:+.2f}) B {t.b.mean():+.2f} 앞 {t.r[a].mean():+.2f} 뒤 {t.r[~a].mean():+.2f} 이김 {(t.r>0).mean()*100:.0f}% 익절 {(t.how=='익절').mean()*100:.0f}% 손절 {(t.how=='손절').mean()*100:.0f}% 들고 있은 날 {t.days.mean():.1f}")
    for q, n in ((1, "롱"), (-1, "숏")): y = t[t.q == q]; l2, h2 = ci(y); a = half(y); print(f"    {n} {len(y)}번 이김 {(y.r>0).mean()*100:.0f}% 평균 {y.r.mean():+.2f} ({l2:+.2f}~{h2:+.2f}) B {y.b.mean():+.2f} 앞 {y.r[a].mean():+.2f} 뒤 {y.r[~a].mean():+.2f} 최근 2년 {y.r[y.t>='2024-12-16'].mean():+.2f}(n{(y.t>='2024-12-16').sum()})")
    if det: print("    종목(롱/숏): " + " · ".join(f"{s} {t.r[(t.s==s)&(t.q==1)].mean():+.2f}/{t.r[(t.s==s)&(t.q==-1)].mean():+.2f}" for s in t.s.unique()))
if __name__ == "__main__":
    use(NEW); B = Z.base(); T = go(NEW); print("== 새 종목 26개, T2 그대로"); show("모두", T.copy(), B)
    for nm, L in (("코인 8", COINS), ("미국 10", US), ("한국 8", list(KR.values()))): show(nm, T[T.s.isin(L)].copy(), B, False)
    print("\n== 검산 (한 번 평균, 롱/숏)")
    for X, xn in ((OLD, "처음 8종목"), (NEW, "새 26종목")):
        use(X); print(f" [{xn}] " + " | ".join(f"{n} {t.r[t.q>0].mean():+.2f}/{t.r[t.q<0].mean():+.2f}" for n, t in (("그대로", go(X)), ("하루 늦게", go(X, late=6 if False else 0) if False else pd.concat([trades(s, t2(d).shift(1, fill_value=0), nx, d.index, p, N) for s, (d, p, nx, per, N) in X.items()])), ("30일선", go(X, lambda d: t2(d, 30))), ("100일선", go(X, lambda d: t2(d, 100))), ("200일선", go(X, lambda d: t2(d, 200))), ("RSI 5", go(X, lambda d: t2(d, 50, 5))), ("RSI 20", go(X, lambda d: t2(d, 50, 20))), ("손절 7", go(X, sl=7)), ("손절 10", go(X, sl=10)), ("손절 3", go(X, sl=3)), ("익절 없음", go(X, tp=None)), ("2배(값 5·2.5)", go(X, tp=5, sl=2.5, lev=2)))))
    use({**OLD, **NEW}); A = go(Z.X); A["y"] = A.t.dt.year; print("\n== 해마다 (34종목, 한 번 평균 · 횟수)"); print(" " + " | ".join(f"{y} 롱 {g.r[g.q>0].mean():+.1f}({(g.q>0).sum()}) 숏 {g.r[g.q<0].mean():+.1f}({(g.q<0).sum()})" for y, g in A.groupby("y")))
