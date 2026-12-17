"""시가 범위 60분 돌파를 5차가 안 쓴 앞 기간(1시간봉)에서 확인.  python orb_old.py"""
import json, os
import numpy as np, pandas as pd
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "k200"); rng = np.random.default_rng(7)
x = pd.DataFrame(json.load(open(os.path.join(D, "k200_60m.json"))), columns=list("tohlcv")).drop_duplicates("t"); k = pd.to_datetime(x.t + 32400, unit="s"); x["d"] = k.dt.strftime("%Y%m%d"); x["m"] = k.dt.hour * 60 + k.dt.minute
def ci(v): m = rng.choice(v, (3000, len(v))).mean(1); return np.percentile(m, [2.5, 97.5])
out, al = [], []
for d, g in x.groupby("d"):
    g = g[(g.m >= 540) & (g.m < 930)].sort_values("m").reset_index(drop=True)
    if len(g) < 6 or g.m[0] != 540: continue
    hi, lo, e = g.h[0], g.l[0], g.c.iloc[-1]; al.append((d, (e / g.o[1] - 1) * 100)); s = 0
    for i in range(1, len(g) - 1):
        if not s and g.m[i] < 840 and (g.c[i] > hi or g.c[i] < lo): s = 1 if g.c[i] > hi else -1; p = g.o[i + 1]; r = s * (e / p - 1) * 100; continue
        if s and (g.c[i] < lo if s > 0 else g.c[i] > hi): r = s * (g.o[i + 1] / p - 1) * 100; break
    if s: out.append((d, s, r))
t = pd.DataFrame(out, columns=["d", "s", "r"]); a = pd.DataFrame(al, columns=["d", "r"])
for nm, f in (("앞 기간 (새 자료)", lambda q: q[q.d < "20260116"]), ("5차 기간 (비교)", lambda q: q[q.d >= "20260116"])):
    y, z = f(t), f(a); print(f"\n{nm} {z.d.min()} ~ {z.d.max()} {len(z)}일 · 10:00 → 끝 평균 {z.r.mean():+.3f}%")
    for n, q in (("롱 · 숏", y), ("롱", y[y.s > 0]), ("숏", y[y.s < 0])):
        l, u = ci(q.r.to_numpy()); print(f"  {n:<5} {len(q)}번 비용 전 {q.r.mean():+.3f} ({l:+.3f}~{u:+.3f}) | 0.04% 빼면 {q.r.mean()-.04:+.3f} 맞음 {(q.r>.04).mean()*100:.0f}% | 0.11% 빼면 {q.r.mean()-.11:+.3f} 맞음 {(q.r>.11).mean()*100:.0f}%")
