"""2차 시험 (RULES.md 그대로).  python test2.py [opt]   opt = 옵션 신호까지 (fetch_opt.py 뒤에)"""
import json, os, sys, glob
import numpy as np, pandas as pd
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "k200"); rng = np.random.default_rng(7)
def mn(h): return int(h[:2]) * 60 + int(h[2:4])
def load1(n):
    r = json.load(open(os.path.join(D, n + ".json"))); x = pd.DataFrame.from_dict(r, orient="index", columns=list("ohlcv")); x["d"] = x.index.str[:8]; x["m"] = [mn(k[8:]) for k in x.index]; return x
T0, T1, END = 9 * 60 + 15, 14 * 60 + 45, 15 * 60 + 15; TS = list(range(T0, T1 + 1, 5)); W = 15
fut = load1("fut_1m"); lev = load1("lev_kis_1m"); L = {d: g.set_index("m") for d, g in lev.groupby("d")}
e = pd.DataFrame(json.load(open(os.path.join(D, "ewy_5m.json"))), columns=list("tohlcv")).drop_duplicates("t"); k = pd.to_datetime(e.t + 32400, unit="s"); e["d"] = k.dt.strftime("%Y%m%d"); e["m"] = k.dt.hour * 60 + k.dt.minute; EXDIV = {"20261215"}  # EWY 배당락(1주 16.08달러): OKX가 멈췄다가 139 → 118. 숏으로 번 것이 아니라서 뺀다
E_ = {d: g.set_index("m") for d, g in e.groupby("d") if d not in EXDIV}
def side(x):
    """1분봉 → 산 비율 (오르면 1, 내리면 0, 그대로면 0.5). 하루 안에서만"""
    return (np.sign(x.c - x.c.shift(1).fillna(x.o)) + 1) / 2
def table():
    rows = []
    for d, g in fut.groupby("d"):
        if d not in L or len(g) < 300: continue
        g = g.sort_values("m").set_index("m"); b = side(g); cv = (g.c * g.v).cumsum() / g.v.cumsum(); g10 = None
        for T in TS:
            w = g[(g.index >= T - W) & (g.index < T)]
            if len(w) < 10: continue
            p0 = g.c[g.index < T - W]; p0 = p0.iloc[-1] if len(p0) else w.o.iloc[0]; last = w.c.iloc[-1]; q = w.v.sum()
            rows.append((d, T, last / p0 - 1, ((2 * b[w.index] - 1) * w.v).sum() / max(q, 1), last / cv[w.index[-1]] - 1))
    return pd.DataFrame(rows, columns=["d", "T", "B1 추세대로", "S4 선물 체결", "S5 VWAP"]).set_index(["d", "T"])
def opts():
    rows, ten = [], {}
    for f in sorted(glob.glob(os.path.join(D, "opt_1m", "*.json"))):
        d = os.path.basename(f)[:8]; j = json.load(open(f)); pv = j["prev"]; parts = []
        for s in "BC":
            for c in sorted([c for c in pv if c[0] == s], key=lambda c: -pv[c])[:8]:
                r = j["bars"].get(c) or []
                if not r: continue
                x = pd.DataFrame(r, columns=["h", "o", "h_", "l", "c", "v"]); x["m"] = x.h.map(mn); x["b"] = side(x); x["won"] = x.c * x.v; x["s"] = s; parts.append(x)
        if not parts: continue
        x = pd.concat(parts); x["buy"] = x.b * x.won
        def ratio(a, b, col):
            w = x[(x.m >= a) & (x.m < b)].groupby("s")[col].sum(); c_, p_ = w.get("B", 0), w.get("C", 0); return (c_ - p_) / (c_ + p_) if c_ + p_ > 0 else np.nan
        ten[d] = ratio(9 * 60, 9 * 60 + 10, "buy")
        for T in TS: rows.append((d, T, ratio(T - W, T, "buy"), ratio(T - W, T, "won")))
    return pd.DataFrame(rows, columns=["d", "T", "S1 순수 PCR", "S2 그냥 PCR"]).set_index(["d", "T"]), ten
def norm(s):
    """지난 10거래일 표준편차의 2배로 나눠 -1 ~ +1"""
    ds = sorted(s.index.get_level_values(0).unique()); out = []
    for i, d in enumerate(ds):
        if i < 10: continue
        p = s[s.index.get_level_values(0).isin(ds[i - 10:i])]; out.append((s.loc[[d]] / (2 * p.std())).clip(-1, 1))
    return pd.concat(out)
def resid(s, x):
    """S3: 지난 10일로 배운 선물 움직임 몫을 뺀다"""
    ds = sorted(s.index.get_level_values(0).unique()); out = []
    for i, d in enumerate(ds):
        if i < 10: continue
        j = s.index.get_level_values(0).isin(ds[i - 10:i]); a, b = s[j], x.reindex(s.index)[j]; ok = a.notna() & b.notna(); k, c = np.polyfit(b[ok], a[ok], 1); t = s.loc[[d]]; out.append(t - (k * x.reindex(t.index) + c))
    return pd.concat(out)
def px(P, d, T, h, prod):
    g = P.get(d)
    if g is None: return None
    if prod == "EWY": return (g.o.get(T), g.c.get(T + h - 5))
    a = g[(g.index >= T) & (g.index < T + h)]; return (a.o.iloc[0], a.c.iloc[-1]) if len(a) >= h * .7 else None
def trade(sig, prod, h, long_only):
    P = L if prod == "LEV" else E_; out = []
    for d, g in sig.groupby(level=0):
        busy = 0
        for (_, T), s in g.items():
            if T < busy or not np.isfinite(s) or s == 0 or (long_only and s < 0) or T + h > END: continue
            q = px(P, d, T, h, prod)
            if q is None or None in q or not all(np.isfinite(q)): continue
            out.append((d, np.sign(s) * (q[1] / q[0] - 1) * 100)); busy = T + h
    return pd.DataFrame(out, columns=["d", "r"])
def boot(t, n=2000):
    g = t.groupby("d").r.agg(["sum", "count"]).to_numpy(); i = rng.integers(0, len(g), (n, len(g))); m = g[i].sum(1); return np.percentile(m[:, 0] / m[:, 1], [2.5, 97.5])
CT = {"레버리지(롱)": ("LEV", .04, 1), "EWY 지정가": ("EWY", .04, 0), "EWY 시장가": ("EWY", .11, 0)}
def report(SG, days, hs=(15, 30, 60)):
    cut = int(len(days) * .6); A, B = set(days[:cut]), set(days[cut:]); res = {}
    print(f"{len(days)}일 {days[0]} ~ {days[-1]} (앞 {cut} / 뒤 {len(days)-cut}). 칸 = 번 비율 · 비용 뺀 한 번 평균 % (95% 폭) 횟수")
    for c, (p, cost, lo) in CT.items():
        print(f"\n[{c}] 왕복 비용 {cost}%")
        for n, s in SG.items():
            line = f"  {n:<16}"
            for h in hs:
                t = trade(s, p, h, lo); 
                for nm, ds in (("앞", A), ("뒤", B)):
                    x = t[t.d.isin(ds)].copy(); x["r"] -= cost
                    if len(x) < 15: line += f"| {h}{nm} {'-':^32}"; continue
                    l, u = boot(x); res[c, n, h, nm] = (x.r.mean(), l, u, len(x)); line += f"| {h}{nm} {(x.r>0).mean()*100:3.0f}% {x.r.mean():+.3f} ({l:+.2f}~{u:+.2f}) n{len(x):<4}"
            print(line)
    print("\n판정 (주 시험 30분)")
    for c in CT:
        base = max((res.get((c, b, 30, "뒤"), (-9,))[0] for b in SG if b[0] == "B"), default=-9)
        for n in SG:
            if n[0] == "B": continue
            a, b = res.get((c, n, 30, "앞")), res.get((c, n, 30, "뒤"))
            if not a or not b: print(f"  {c} {n}: 횟수 부족"); continue
            nb = all(res.get((c, n, h, "뒤"), (-1,))[0] > 0 for h in (15, 60)); ok = a[0] > 0 and b[0] > 0
            print(f"  {c} {n}: {'합격' if ok and b[1] > 0 and nb and b[0] > base else '보류' if ok else '탈락'}")
    return res
on = lambda s, t=.4: s.where(s.abs() >= t, 0)
if __name__ == "__main__":
    F = table(); N = {c: norm(F[c]) for c in F}; N0 = N["S4 선물 체결"]
    SG = {"B1 추세대로": on(N["B1 추세대로"]), "B2 무조건 롱": N0 * 0 + 1, "B3 무조건 숏": N0 * 0 - 1, "S4 선물 체결": on(N["S4 선물 체결"]), "S5 VWAP": on(N["S5 VWAP"])}
    if len(sys.argv) > 1:
        O, ten = opts(); ds0 = sorted(O.index.get_level_values(0).unique()); x = F["B1 추세대로"].reindex(O.index)
        N["S1"] = norm(O["S1 순수 PCR"]); N["S2"] = norm(O["S2 그냥 PCR"]); N["S3"] = norm(resid(O["S1 순수 PCR"], x)); ix = N["S1"].index
        SG = {k: v.reindex(ix) for k, v in SG.items()}; SG.update({"S1 순수 PCR": on(N["S1"]), "S2 그냥 PCR": on(N["S2"]), "S3 PCR−선물": on(N["S3"])})
        SG["S6 점수"] = on((N["S4 선물 체결"].reindex(ix) * 30 + N["S5 VWAP"].reindex(ix) * 15 + N["S1"] * 20) / 65)
        both = pd.concat([F, O], axis=1).dropna(); print("상관:\n", both.corr().round(2).to_string())
    days = sorted(next(iter(SG.values())).index.get_level_values(0).unique()); report(SG, days)
    if len(sys.argv) > 1:
        print("\nS7 첫 10분 → 09:15 ~ 15:15"); s = pd.Series({(d, T0): np.sign(v) for d, v in ten.items()}); s.index = pd.MultiIndex.from_tuples(s.index)
        for c, (p, cost, lo) in CT.items():
            t = trade(s, p, END - T0, lo); t["r"] -= cost; cut = int(len(ten) * .6); A = set(sorted(ten)[:cut])
            for nm, x in (("앞", t[t.d.isin(A)]), ("뒤", t[~t.d.isin(A)])):
                if len(x) > 8: l, u = boot(x); print(f"  {c} {nm} {(x.r>0).mean()*100:.0f}% {x.r.mean():+.3f}% ({l:+.2f}~{u:+.2f}) n{len(x)}")
