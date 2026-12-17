"""EWY가 코스피200(KODEX 200)을 얼마나 · 얼마나 빨리 따라가나.  python follow.py"""
import json, os
import numpy as np, pandas as pd
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "k200")
def L(n):
    x = pd.DataFrame(json.load(open(os.path.join(D, n + ".json"))), columns=list("tohlcv")).drop_duplicates("t").set_index("t"); k = pd.to_datetime(x.index + 32400, unit="s"); x["d"] = k.strftime("%Y-%m-%d"); x["m"] = k.strftime("%H:%M"); return x
for tf, A, sec in (("5분", "k200", 300), ("1분", "k200_1m", 60)):
    a = L(A); e = L("ewy_5m" if sec == 300 else "ewy_1m"); a = a[a.d < "2026-12-17"]; j = a.join(e, rsuffix="_e", how="inner")
    ra = j.groupby("d").c.pct_change(fill_method=None); re = j.c_e / j.groupby("d").c_e.shift(1) - 1; ok = ra.notna() & re.notna() & (j.m > "09:05"); ra, re = ra[ok], re[ok]; d = j.d[ok]
    print(f"\n[{tf}봉] 겹친 봉 {ok.sum()}개 {d.nunique()}일, 같은 봉 상관 {ra.corr(re):.2f}, EWY 민감도 {np.polyfit(ra, re, 1)[0]:.2f}, 평균 |변화| KODEX200 {ra.abs().mean()*100:.3f}% EWY {re.abs().mean()*100:.3f}%")
    for k in range(-3, 4):
        s = re.groupby(d).shift(-k); print(f"   KODEX200 지금 봉 ↔ EWY {k:+d}봉: 상관 {ra.corr(s):+.3f}")
    v = j.v_e * j.c_e; print("   장중 EWY 한 봉 거래금액 중앙값 $%d, 거래 없는 봉 %.1f%%" % (v.median(), (j.v_e == 0).mean() * 100))
    if sec == 300:
        dd = j.groupby("d").agg(o=("o", "first"), c=("c", "last"), oe=("o_e", "first"), ce=("c_e", "last")); print("   하루(09:00~15:00) 방향이 같은 날 %.0f%%, 상관 %.2f" % (((dd.c > dd.o) == (dd.ce > dd.oe)).mean() * 100, (dd.c / dd.o).corr(dd.ce / dd.oe)))
        # 김치 환율 등으로 벌어진 틈이 닫히나: 당일 시작부터 누적 차이 → 다음 3봉
        gp = (j.c / j.groupby("d").o.transform("first") - 1) - (j.c_e / j.groupby("d").o_e.transform("first") - 1); gp = gp - gp.groupby(j.d).transform(lambda s: s.rolling(12, min_periods=6).mean())
        for h in (1, 3, 6):
            f = j.groupby("d").c_e.shift(-h) / j.groupby("d").o_e.shift(-1) - 1; q = gp.notna() & f.notna(); big = q & (gp.abs() > gp.abs().quantile(.9)); s = np.sign(gp[big]) * f[big] * 100
            print(f"   벌어짐 큰 10%: EWY가 {h*5}분 안에 KODEX 쪽으로 간 비율 {(s>0).mean()*100:.0f}%, 평균 {s.mean():+.3f}% (n{big.sum()}, 수수료 전)")
