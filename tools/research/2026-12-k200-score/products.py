"""실제 매매할 상품으로 채점: OKX EWY(롱 · 숏) · KODEX 레버리지(롱만).  python products.py
- 신호 = KODEX 200 5분봉 (score.py · combo.py). 한 번에 하나만 들고, 다음 봉 시가에 들어가 h봉 뒤 종가에 나온다. 15:00 전에 다 끝낸다.
- 비용(왕복 %): EWY 시장가 0.05%x2 + 호가 0.01 = 0.11, EWY 지정가 0.02%x2 = 0.04 (다 체결된다고 칠 때), 레버리지 수수료 0.015%x2 + 1틱 0.01 = 0.04"""
import json, os
import numpy as np, pandas as pd
import score as S, combo as K
from score import a, F, TR, TE, boot, D, lev
P = {"EWY": pd.DataFrame(json.load(open(os.path.join(D, "ewy_5m.json"))), columns=list("tohlcv")).drop_duplicates("t").set_index("t").reindex(a.index), "LEV": lev}
P["EWY"].loc[(a.d.astype(str).str.replace("-", "") == "20261215").to_numpy()] = np.nan  # EWY 배당락(1주 16.08달러)으로 뚝 떨어진 날 뺌
CT = {"EWY 시장가": ("EWY", .11, 0), "EWY 지정가": ("EWY", .04, 0), "레버리지(롱만)": ("LEV", .04, 1)}
day = a.d.to_numpy(); n = len(a); last = a.groupby("d").cumcount(ascending=False).to_numpy()
def trades(sig, prod, h, long_only):
    o, c = P[prod].o.to_numpy(), P[prod].c.to_numpy(); s = np.sign(sig.fillna(0).to_numpy()); out = []; i = 0
    while i < n - 1:
        if s[i] and not (long_only and s[i] < 0) and last[i] >= (h if h else 2):
            j = i + h if h else i + last[i]
            if day[j] == day[i] and np.isfinite(o[i + 1]) and np.isfinite(c[j]): out.append((day[i], s[i] * (c[j] / o[i + 1] - 1) * 100)); i = j; continue
        i += 1
    return pd.DataFrame(out, columns=["d", "r"])
def cell(t, cost, ds):
    t = t[t.d.isin(ds)]
    if len(t) < 20: return f"{'-':^34}"
    r = t.r - cost; lo, hi = boot(r.to_numpy(), t.d.to_numpy()); return f"{(r>0).mean()*100:3.0f}% {r.mean():+.3f} ({lo:+.2f}~{hi:+.2f}) n{len(r):<4}"
if __name__ == "__main__":
    print("== 손해 안 보려면 몇 % 맞아야 하나 (평균 움직임과 비용으로)")
    for nm, (p, cost, _) in CT.items():
        row = []
        for h in (1, 3, 6, 12):
            q = P[p]; f = (q.c.groupby(a.d).shift(-h) / q.o.groupby(a.d).shift(-1) - 1).abs().mean() * 100; row.append(f"{h*5}분 {50 + cost / f * 50:.0f}% (평균 {f:.2f}%)")
        print(f"  {nm:<10}", " | ".join(row))
    z = {k: v for k, v in K.C.items()}; SG = {"무조건 롱": pd.Series(1., a.index), "무조건 숏": pd.Series(-1., a.index), "추세대로 (셀 때)": F.iloc[:, 0].where(F.iloc[:, 0].abs() >= 1, 0), "VWAP (셀 때)": F["VWAP 위·아래"].where(F["VWAP 위·아래"].abs() >= 1, 0), "당일 시가 (셀 때)": F["당일 시가 위·아래"].where(F["당일 시가 위·아래"].abs() >= 1, 0), **{k + " ±40": v.where(v.abs() >= .4, 0) for k, v in z.items()}}
    # EWY가 KODEX 200에서 벌어진 틈 (지난 1시간 평균 대비) → EWY를 KODEX 쪽으로
    e = P["EWY"]; gp = (a.c / a.groupby("d").o.transform("first") - 1) - (e.c / e.o.groupby(a.d).transform("first") - 1); gp = (gp - gp.groupby(a.d).transform(lambda s: s.rolling(12, min_periods=6).mean())) * 100
    for th in (.15, .25): SG[f"EWY 틈 {th}% 이상"] = gp.where(gp.abs() >= th, 0)
    for h, hn in ((3, "15분"), (6, "30분"), (12, "1시간"), (0, "장 끝까지")):
        print(f"\n== {hn} 들고 나오기. 칸 = 번 비율 · 한 번 평균 % (비용 뺌, 95% 폭) · 횟수"); print(" " * 30 + "".join(f"| {c+' '+s:<33}" for c in CT for s in ("앞", "뒤")))
        for nm, sg in SG.items():
            if h == 0 and nm.startswith("EWY"): continue
            print(f"{nm:<28}", "".join("| " + cell(trades(sg, p, h, lo), cost, ds) for c, (p, cost, lo) in CT.items() for ds in (TR, TE)))
