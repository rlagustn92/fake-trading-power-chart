"""3차 시험: 큰 추세(일봉) → 중간 틀(60분) → 단타 신호 (RULES.md 3차).  python test3.py"""
import json, os
import numpy as np, pandas as pd
import test2 as Z
from test2 import D, fut, table, norm, on, boot, px, L, E_, END
s = pd.Series(json.load(open(os.path.join(D, "k200_1d.json")))).sort_index()
def regime(n):
    m = s.rolling(n).mean(); up = (s > m) & (m > m.shift(5)); dn = (s < m) & (m < m.shift(5)); return (up.astype(int) - dn.astype(int)).shift(1)  # 전날 것만
def m60():
    h = fut.copy(); h["H"] = h.m // 60; b = h.groupby(["d", "H"]).c.last(); e = b.ewm(span=20, adjust=False).mean(); out = {}
    ks = list(b.index); ev = e.to_numpy(); pos = {k: i for i, k in enumerate(ks)}; first = {}
    for i, (d, H) in enumerate(ks): first.setdefault(d, i)
    for d, g in fut.groupby("d"):
        c = g.set_index("m").c
        for T in Z.TS:
            i = pos.get((d, T // 60 - 1)); i = i if i is not None else first[d] - 1  # 직전에 끝난 60분봉
            q = c[c.index < T]
            if i >= 20 and len(q): out[(d, T)] = np.sign(q.iloc[-1] - ev[i])
    o = pd.Series(out); o.index = pd.MultiIndex.from_tuples(o.index); return o
def trade(sig, prod, h):
    P = L if prod == "LEV" else E_; out = []
    for d, g in sig.groupby(level=0):
        busy = 0
        for (_, T), v in g.items():
            hh = h or END - T
            if T < busy or not v or not np.isfinite(v) or T + hh > END or (prod == "LEV" and v < 0): continue
            q = px(P, d, T, hh, prod)
            if q is None or None in q or not all(np.isfinite(q)): continue
            out.append((d, np.sign(v) * (q[1] / q[0] - 1) * 100)); busy = T + hh
    return pd.DataFrame(out, columns=["d", "r"])
if __name__ == "__main__":
    F = table(); N = {c[:2]: norm(F[c]) for c in F}; ix = N["S4"].index; M = m60().reindex(ix).fillna(0); B1, S4, S5 = N["B1"], N["S4"], N["S5"]; ds = ix.get_level_values(0)
    for rn in (20, 50):
        R = pd.Series(regime(rn).reindex(ds).to_numpy(), ix).fillna(0); dd = R.groupby(level=0).first()
        print(f"\n{'='*20} R{rn} 장세: 상승장 {int((dd>0).sum())}일 · 하락장 {int((dd<0).sum())}일 · 애매 {int((dd==0).sum())}일 " + "=" * 20)
        for g, gn, prods in ((1, "상승장 → 롱만", (("레버리지", "LEV", .04), ("EWY 지정가", "EWY", .04))), (-1, "하락장 → 숏만", (("EWY 지정가", "EWY", .04), ("EWY 시장가", "EWY", .11)))):
            j = R == g; days = sorted(dd[dd == g].index); G = {"G0 장세만": j, "G1 +60분": j & (M == g)}
            G["G2 +VWAP"] = G["G1 +60분"] & (S5 * g >= .4); G["G3 +체결"] = G["G1 +60분"] & (S4 * g >= .4); G["G4 +눌림"] = G["G1 +60분"] & (B1 * g <= -.4); G["G5 눌림 뒤 돌아섬"] = G["G1 +60분"] & (B1 * g <= -.4) & (S4 * g > 0)
            for pn, p, cost in prods:
                if p == "EWY": have = [d for d in days if d in E_]
                else: have = days
                cut = int(len(have) * .6); A = set(have[:cut]); B = set(have[cut:]); print(f"\n[{gn} · {pn} · 비용 {cost}%] 앞 {len(A)}일 ({have[0][2:]}~{have[cut-1][2:]}) / 뒤 {len(B)}일 ({have[cut][2:]}~{have[-1][2:]})")
                for n, k in G.items():
                    sg = k.astype(float) * g; line = f"  {n:<14}"
                    for h, hn in ((15, "15분"), (30, "30분"), (60, "60분"), (0, "15:15")):
                        t = trade(sg, p, h); t["r"] -= cost
                        for nm, S in (("앞", A), ("뒤", B)):
                            x = t[t.d.isin(S)]
                            if len(x) < 10: line += f"| {hn}{nm} {'-':^24}"; continue
                            lo, hi = boot(x); line += f"| {hn}{nm} {(x.r>0).mean()*100:3.0f}% {x.r.mean():+.3f} ({lo:+.2f}~{hi:+.2f}) n{len(x):<3}"
                    print(line)
