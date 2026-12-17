"""T2를 실제로 걸면: 34종목 합, 익절 10 vs 익절 없음, 계좌 모양.  python money.py"""
import numpy as np, pandas as pd
import score as Z
from confirm import OLD, NEW, use, go, show, t2, ci
ALL = {**OLD, **NEW}
use(ALL)
for nm, kw in (("익절 10 · 손절 5", {}), ("익절 없음 · 손절 5", dict(tp=None))):
    B = Z.base(**kw); T = go(ALL, **kw); show(f"34종목 {nm}", T.copy(), B, False)
    for n, L in (("새 26", NEW), ("처음 8", OLD)):
        t = T[T.s.isin(L)]; b = B[B.s.isin(L)]
        print("   ", n, " · ".join(f"{'롱' if q>0 else '숏'} {t.r[t.q==q].mean():+.2f} (B {b.r[b.q==q].mean():+.2f}, {ci(t[t.q==q])[0]:+.2f}~{ci(t[t.q==q])[1]:+.2f})" for q in (1, -1)))
    if not kw: t = T; print("    한 번 결과 나눔: 크게 먹음(+8 넘음) {:.0f}% · 조금 먹음 {:.0f}% · 조금 잃음 {:.0f}% · 손절(−4 아래) {:.0f}%".format(*[(x.mean() * 100) for x in (t.r > 8, (t.r > 0) & (t.r <= 8), (t.r <= 0) & (t.r > -4), t.r <= -4)])); w = t[t.how == "익절"]; print(f"    익절까지 걸린 날 중간값 {w.days.median():.0f}일, 이틀 안 {(w.days<=2).mean()*100:.0f}% · 5일 안 {(w.days<=5).mean()*100:.0f}%")
print("\n== 계좌 (처음 8종목, 한 번에 계좌의 20%씩 = 손절 때 계좌 −1%, 동시에 최대 5개, 2020-10 ~ 2026-12, 나온 날 손익을 더함)")
T = go(OLD).assign(); T = T[T.t >= "2020-10-01"].copy(); T["out"] = T.t + pd.to_timedelta(T.days, unit="D"); T = T.sort_values("t"); keep = []; op = []
for i, r in enumerate(T.itertuples()):
    op = [x for x in op if x > r.t]
    if len(op) < 5: op.append(r.out); keep.append(i)
T = T.iloc[keep]; e = T.sort_values("out").set_index("out").r * .2; q = (1 + e / 100).cumprod(); y = e.groupby(e.index.year).sum(); ls = (T.sort_values("out").r <= 0).astype(int).to_numpy(); m = c = 0
for v in ls: c = c + 1 if v else 0; m = max(m, c)
yr = (T.t.max() - T.t.min()).days / 365; print(f"  {len(T)}번 (1년 {len(T)/yr:.0f}번) · 끝 {(q.iloc[-1]-1)*100:+.0f}% · 1년 {(q.iloc[-1]**(1/yr)-1)*100:+.1f}% · 가장 크게 깎인 때 {(q/q.cummax()-1).min()*100:.0f}% · 연속으로 진 횟수 {m}"); print("  해마다:", " ".join(f"{k} {v:+.0f}%" for k, v in y.items())); print("  종목당 1년 신호:", " · ".join(f"{s} {len(g)/yr:.0f}" for s, g in T.groupby("s")))
