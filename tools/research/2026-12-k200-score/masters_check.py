"""5차 검산 (결과를 본 뒤에 추가): 이익이 기법 덕인지, 장중에 내리던 시기 덕인지.  python masters_check.py"""
import numpy as np, pandas as pd
from masters import *
T = {k: run(*v) for k, v in S.items()}; days = [d for d in DS[21:] if np.isfinite(price("EWY", d, 570)) and np.isfinite(price("EWY", d, END))]
a = pd.DataFrame({"EWY": {d: (price("EWY", d, END) / price("EWY", d, 570) - 1) * 100 for d in days}, "K200": {d: (K[d].c[K[d].index < END].iloc[-1] / K[d].o[K[d].index >= 570].iloc[0] - 1) * 100 for d in days}})
print(f"1) 09:30 → 15:15 움직임: {len(a)}일 상관 {a.corr().iloc[0,1]:.2f} · 하루 평균 EWY {a.EWY.mean():+.3f}% KODEX200 {a.K200.mean():+.3f}% · 합 {a.EWY.sum():+.0f}% / {a.K200.sum():+.0f}%")
print("   달마다 EWY 평균:", " ".join(f"{m[4:]}월 {v:+.2f}" for m, v in a.EWY.groupby(a.index.str[:6]).mean().items()))
o = pd.Series({d: price("EWY", d, 540) for d in days}); e = pd.Series({d: price("EWY", d, END) for d in days}); print(f"   EWY 09:00 값 {o.iloc[0]:.1f} → 마지막 15:15 {e.iloc[-1]:.1f}")
PX = pd.DataFrame({d: [price("EWY", d, t) for t in range(540, END + 5, 5)] for d in days}, index=range(540, END + 5, 5)); R5 = lambda t: min(-(-t // 5) * 5, END)
print("\n2) EWY 시장가(0.11%). '남의 날' = 같은 방향 · 같은 시각을 다른 날에 했을 때 평균 (3000번). 기법 몫 = 실제 − 남의 날")
for k, t in T.items():
    t = fill(t, "EWY", .11); t = t[t.d.isin(days)]
    for nm, x in (("전체", t), ("롱", t[t.s > 0]), ("숏", t[t.s < 0])):
        s = x.s.to_numpy(); A_, B_ = PX.loc[[R5(v) for v in x.a]].to_numpy(), PX.loc[[R5(v) for v in x.b]].to_numpy(); M = s[:, None] * (B_ / A_ - 1) * 100 - .11; n = len(x); J = rng.integers(0, M.shape[1], (3000, n)); nul = np.nanmean(M[np.arange(n), J], axis=1)
        top = x.r.sort_values(ascending=False); print(f"  {k:<16}{nm:<3} n{n:<4} 실제 {x.r.mean():+.3f} 남의 날 {nul.mean():+.3f} 기법 몫 {x.r.mean()-nul.mean():+.3f} 우연히 이만큼 나올 확률 {(nul >= x.r.mean()).mean()*100:4.1f}% | 가장 잘 된 3번 빼면 {top.iloc[3:].mean():+.3f} 5번 빼면 {top.iloc[5:].mean():+.3f} | 가장 큰 세 번 {', '.join(f'{x.d[i][4:]} {x.r[i]:+.1f}' for i in top.index[:3])}")
print("\n3) 숏 돌파를 달마다 (EWY 시장가, 합 %)")
for k in ("A 변동성 돌파 0.5", "B 시가 범위 30분", "C 소음 구간 돌파"):
    t = fill(T[k], "EWY", .11); t = t[t.s < 0]; g = t.groupby(t.d.str[:6]).r; print(f"  {k:<16}", " ".join(f"{m[4:]}월 {v:+.1f}({n})" for (m, v), n in zip(g.sum().items(), g.size())))
print("\n4) 롱 · 숏 다 친 하루 손익을 이어 붙이면 (EWY 시장가, 배율 1배)")
for k in ("A 변동성 돌파 0.5", "B 시가 범위 30분", "C 소음 구간 돌파"):
    t = fill(T[k], "EWY", .11); q = (1 + t.r / 100).cumprod(); dd = (q / q.cummax() - 1).min() * 100; st = (t.r <= 0).astype(int); run_ = st.groupby((st == 0).cumsum()).sum().max(); print(f"  {k:<16} {len(t)}번 합 {t.r.sum():+.0f}% · 가장 크게 깎인 때 {dd:.0f}% · 연속으로 진 횟수 {run_}")
