"""간단판 2 비교: 시가 근처 종목의 V2(순수 PCR) · V3(콜 쏠림 − 풋 쏠림) → 그 뒤 선물 (비용 없음).  python quick_cmp2.py"""
import json, os, glob
import numpy as np, pandas as pd
from test2 import D, fut, side, mn, TS
rng = np.random.default_rng(7)
def load(j):
    parts = []
    for c, r in j["bars"].items():
        if r: x = pd.DataFrame(r, columns=["h", "o", "h_", "l", "c", "v"]); x["m"] = x.h.map(mn); x["w"] = x.c * x.v; x["buy"] = side(x) * x.w; x["s"] = c[0]; parts.append(x[["m", "s", "w", "buy"]])
    return pd.concat(parts)
def vals(x, T, W=15):
    w = x[(x.m >= T - W) & (x.m < T)].groupby("s")[["w", "buy"]].sum(); g = lambda s, k: w[k].get(s, 0.0); cb, pb, cw, pw = g("B", "buy"), g("C", "buy"), g("B", "w"), g("C", "w")
    v2 = (cb - pb) / (cb + pb) if cb + pb else np.nan; im = lambda b, t: 2 * b / t - 1 if t else 0.0; return v2, (im(cb, cw) - im(pb, pw)) / 2
if __name__ == "__main__":
    G = {d: g.set_index("m") for d, g in fut.groupby("d")}; rows = []
    for f in sorted(glob.glob(os.path.join(D, "opt_atm", "*.json"))):
        d = os.path.basename(f)[:8]; x = load(json.load(open(f))); g = G[d]
        for T in TS:
            if (g.index < T - 15).sum() < 1 or ((g.index >= T - 15) & (g.index < T)).sum() < 10: continue  # 수능 날 늦게 열림
            p = lambda m: g.c[g.index < m].iloc[-1]; r = [(g.c[g.index < T + h].iloc[-1] / p(T) - 1) * 100 for h in (5, 15, 30, 60)]; rows.append((d, T, *vals(x, T), (p(T) / p(T - 15) - 1) * 100, *r))
    A = pd.DataFrame(rows, columns=["d", "T", "V2", "V3", "now", 5, 15, 30, 60]); A.to_pickle(os.path.join(D, "cmp2.pkl"))
    def boot(t):
        g = t.groupby("d").r.agg(["sum", "count"]).to_numpy(); m = g[rng.integers(0, len(g), (2000, len(g)))].sum(1); return np.percentile(m[:, 0] / m[:, 1], [2.5, 97.5])
    for nm, a in (("본 자료 11/05 ~ 12/16", A[A.d >= "20261105"]), ("처음 보는 자료 10/14 ~ 11/04", A[A.d < "20261105"])):
        print(f"\n== {nm}: {a.d.nunique()}일 {len(a)}칸 | 같은 15분 선물과 상관 V2 {a.V2.corr(a.now):.2f} V3 {a.V3.corr(a.now):.2f} | ±0.95 넘게 붙은 칸 V2 {(a.V2.abs()>.95).mean()*100:.0f}% V3 {(a.V3.abs()>.95).mean()*100:.0f}%")
        for k in ("V2", "V3", "now"):
            q = a[k].abs().quantile(.6); s = np.sign(a[k]).where(a[k].abs() >= q, 0); out = f"  {dict(V2='순수 PCR(시가 근처)', V3='콜쏠림−풋쏠림', now='그냥 추세대로')[k]:<14} 세기 상위 40%"
            for h in (5, 15, 30, 60):
                t = pd.DataFrame({"d": a.d, "r": s * a[h]})[s != 0]; lo, hi = boot(t); out += f" | {h}분 {(t.r>0).mean()*100:.0f}% {t.r.mean():+.3f} ({lo:+.2f}~{hi:+.2f}) 상관 {a[k].corr(a[h]):+.3f}"
            print(out, "n", int((s != 0).sum()))
    r = pd.Series(json.load(open(os.path.join(D, "k200_1d.json")))).sort_index(); m = r.rolling(20).mean(); rg = (((r > m) & (m > m.shift(5))).astype(int) - ((r < m) & (m < m.shift(5))).astype(int)).shift(1); A["g"] = [rg.get(d) for d in A.d]
    print("\n장세별 날 수", A.groupby("d").g.first().value_counts().to_dict()); a = A[A.g == -1]
    for k in ("V2", "V3"):
        for nm, j in (("하락장 + 풋 쪽 → 숏", a[k] <= -a[k].abs().quantile(.6)), ("하락장 + 콜 쪽 → 숏", a[k] >= a[k].abs().quantile(.6)), ("하락장 아무 때나 숏", a[k].notna())):
            t = a[j]; print(f"  {k} {nm}: {t.d.nunique()}일 n{len(t)} " + " | ".join(f"{h}분 {(t[h]<0).mean()*100:.0f}% {-t[h].mean():+.3f} ({boot(pd.DataFrame({'d':t.d,'r':-t[h]}))[0]:+.2f}~{boot(pd.DataFrame({'d':t.d,'r':-t[h]}))[1]:+.2f})" for h in (15, 30, 60)))
