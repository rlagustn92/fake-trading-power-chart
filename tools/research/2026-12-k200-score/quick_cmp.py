"""간단판 비교: 5분봉이 끝날 때마다 최근 15분 순수 PCR → 그 뒤 선물이 어디로 갔나 (비용 없음).  python quick_cmp.py"""
import json, os, glob
import numpy as np, pandas as pd
import test2 as Z
from test2 import D, fut, table, opts, norm, resid, TS
rng = np.random.default_rng(7)
F = table(); O, ten = opts(); days = sorted(O.index.get_level_values(0).unique()); x = F["B1 추세대로"].reindex(O.index)
G = {d: g.set_index("m") for d, g in fut.groupby("d")}
def fwd(h):
    r = {}
    for d in days:
        g = G[d]
        for T in TS:
            a = g[(g.index >= T) & (g.index < T + h)]
            if len(a) >= h * .7 and T + h <= 945 - 30 + 15: r[(d, T)] = (a.c.iloc[-1] / a.o.iloc[0] - 1) * 100
    return pd.Series(r)
R = {h: fwd(h).reindex(O.index) for h in (5, 15, 30, 60)}
S = {"순수 PCR": O["S1 순수 PCR"], "그냥 PCR": O["S2 그냥 PCR"], "선물 최근 15분": x * 100, "VWAP": F["S5 VWAP"].reindex(O.index) * 100, "선물 체결": F["S4 선물 체결"].reindex(O.index)}
print(len(days), "일", days[0], "~", days[-1], "| 칸", len(O)); print("같은 15분의 선물 움직임과 상관:", {k: round(v.corr(x), 2) for k, v in S.items()})
print("다음 움직임과 상관:"); [print("  ", k, {h: round(v.corr(R[h]), 3) for h in R}) for k, v in S.items()]
def boot(v):
    g = v.groupby(level=0).agg(["sum", "count"]).to_numpy(); i = rng.integers(0, len(g), (2000, len(g))); m = g[i].sum(1); return np.percentile(m[:, 0] / m[:, 1], [2.5, 97.5])
print("\n순수 PCR 세기별 (값 −1 풋만 ~ +1 콜만) → 그 뒤 선물 평균 % · 오른 비율")
q = S["순수 PCR"]; B = [(-1.01, -.4, "풋 많이"), (-.4, -.15, "풋 조금"), (-.15, .15, "비슷"), (.15, .4, "콜 조금"), (.4, 1.01, "콜 많이")]
for lo, hi, nm in B:
    j = (q > lo) & (q <= hi); print(f"  {nm:<5} {int(j.sum()):>5}칸 " + " | ".join(f"{h}분 {R[h][j].mean():+.3f} 오름 {(R[h][j].dropna() > 0).mean()*100:.0f}%" for h in R))
print("  전체       ", " | ".join(f"{h}분 {R[h].mean():+.3f} 오름 {(R[h].dropna() > 0).mean()*100:.0f}%" for h in R))
print("\n강할 때만 그 방향으로 (지난 10일 기준 ±0.4, RULES.md와 같은 잣대) → 맞은 비율 · 평균 % (95% 폭)")
N = {k: norm(v) for k, v in S.items()}; N["PCR−선물 몫"] = norm(resid(S["순수 PCR"], x)); ix = N["순수 PCR"].index
reg = pd.Series(json.load(open(os.path.join(D, "k200_1d.json")))).sort_index(); m20 = reg.rolling(20).mean(); up = (reg > m20) & (m20 > m20.shift(5)); dn = (reg < m20) & (m20 < m20.shift(5)); rg = (up.astype(int) - dn.astype(int)).shift(1)
print("장세:", {k: int(v) for k, v in pd.Series({d: rg.get(d) for d in sorted(set(ix.get_level_values(0)))}).value_counts().items()}, "(1 상승 · -1 하락 · 0 애매)")
DN = pd.Series([rg.get(d) == -1 for d in ix.get_level_values(0)], ix)
def line(nm, s):
    out = f"  {nm:<18}"
    for h in R:
        v = (np.sign(s) * R[h].reindex(s.index))[s != 0].dropna()
        out += f"| {h}분 {(v>0).mean()*100:3.0f}% {v.mean():+.3f} ({boot(v)[0]:+.2f}~{boot(v)[1]:+.2f}) n{len(v)} " if len(v) > 20 else "| 부족 "
    print(out)
on = lambda s: s.where(s.abs() >= .4, 0).reindex(ix).fillna(0)
for k in N: line(k, on(N[k]))
print(" 하락장인 날만, 숏만"); line("아무 때나 숏", DN * -1.0)
for k in N: s = on(N[k]); line(k + " 숏쪽", s.where(DN & (s < 0), 0)); 
for k in ("순수 PCR",): s = on(N[k]); line("반대(콜 많을 때 숏)", (-s).where(DN & (s > 0), 0))
