"""조합 산식 채점 + 롱/숏 따로 + 2년치 1시간봉 확인.  python combo.py"""
import json, os, urllib.request
import numpy as np, pandas as pd
import score as S
from score import a, F, R, TR, TE, ev, boot, COST, D
z = F.clip(-2, 2) / 2  # 항목마다 -1 ~ +1
nm = {c.split(" (")[0]: c for c in F}
C = {}
C["처음 제안 비율 (있는 항목만)"] = (z["추정 델타 (꼬리 위치)"] * 30 + z["VWAP 위·아래"] * 15 + z["ETF판 PCR (인버스÷레버리지)"] * 20) / 65
C["8개 똑같이"] = z.mean(axis=1, skipna=False)
C["자리만 (VWAP + 시가)"] = (z["VWAP 위·아래"] + z["당일 시가 위·아래"]) / 2
C["자리 + 이평"] = (z["VWAP 위·아래"] + z["당일 시가 위·아래"] + z["이평 9·20 정배열"]) / 3
pos = np.sign(z["VWAP 위·아래"]).where(np.sign(z["VWAP 위·아래"]) == np.sign(z["당일 시가 위·아래"]), 0)
C["자리 방향 + 눌림 (최근 3봉 반대)"] = pos.where(np.sign(F["추세대로 (최근 3봉)"]) == -pos, 0) * .9
C["자리 방향 + 델타 같은 쪽"] = pos.where(np.sign(F["추정 델타 (꼬리 위치)"]) == pos, 0) * .9
# 앞 구간에서만 배운 비율 (능선 회귀)
X = z.fillna(0).to_numpy(); y = R["30분"]; tr = a.d.isin(TR) & y.notna() & z.notna().all(axis=1)
w = np.linalg.solve(X[tr].T @ X[tr] + 50 * np.eye(X.shape[1]), X[tr].T @ y[tr].clip(-1.5, 1.5)); raw = pd.Series(X @ w, a.index)
C["앞 구간에서 배운 비율"] = (raw / raw[a.d.isin(TR)].abs().quantile(.95)).clip(-1, 1)
def line(n, s, hn, ds): 
    v = ev(s, R[hn], ds)
    return f"{v['hit']:4.1f}% ({v['lo']:2.0f}~{v['hi']:2.0f}) {v['pnl']-COST:+.3f}% n{v['n']:<4}" if v else "      -      "
if __name__ == "__main__":
    ALL = TR | TE
    for th in (0.0001, .4):
        print(f"\n== 점수 ±{int(th*100)} 이상일 때, 비용 뺀 한 번 평균"); 
        for n, s in C.items():
            s = s.where(s.abs() >= th, 0); print(f"{n:<24}", " | ".join(f"{hn}{sn} " + line(n, s, hn, ds) for hn in ("15분", "30분") for sn, ds in (("앞", TR), ("뒤", TE))))
    print("\n== 30분 뒤, 롱과 숏 따로 (전체 59일). 바탕: 무조건 롱", line("", pd.Series(1., a.index), "30분", ALL), "/ 무조건 숏", line("", pd.Series(-1., a.index), "30분", ALL))
    T = {"VWAP 위·아래 (셀 때)": F["VWAP 위·아래"].where(F["VWAP 위·아래"].abs() >= 1, 0), "당일 시가 (셀 때)": F["당일 시가 위·아래"].where(F["당일 시가 위·아래"].abs() >= 1, 0), **{k: v.where(v.abs() >= .4, 0) for k, v in C.items()}}
    for n, s in T.items(): print(f"{n:<24} 롱 {line('', s.clip(lower=0), '30분', ALL)} | 숏 {line('', s.clip(upper=0), '30분', ALL)}")
    print("\n배운 비율:", {k.split(' (')[0]: round(float(v), 3) for k, v in zip(F.columns, w)})
    # 2년치 1시간봉: 다른 장세에서도 '자리'가 맞나
    u = "https://query1.finance.yahoo.com/v8/finance/chart/069500.KS?interval=60m&range=730d"; p = os.path.join(D, "k200_60m.json")
    if not os.path.exists(p):
        r = json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=30))["chart"]["result"][0]; q = r["indicators"]["quote"][0]
        json.dump([x for x in map(list, zip(r["timestamp"], *[q[k] for k in ("open", "high", "low", "close", "volume")])) if None not in x], open(p, "w"))
    h = pd.DataFrame(json.load(open(p)), columns=list("tohlcv")); k = pd.to_datetime(h.t + 32400, unit="s"); h["d"] = k.dt.strftime("%Y-%m-%d"); h["H"] = k.dt.hour; h = h[h.d < "2026-12-17"]
    g = h.groupby("d"); tp = (h.h + h.l + h.c) / 3; h["vw"] = (tp * h.v).groupby(h.d).cumsum() / h.v.groupby(h.d).cumsum().replace(0, np.nan); h["op"] = g.o.transform("first")
    h["vol"] = (h.c / h.o - 1).abs().rolling(60, min_periods=20).mean(); nx = g.o.shift(-1); ret = (g.c.shift(-1) / nx - 1) * 100; rest = (g.c.transform("last") / nx - 1) * 100
    h["q"] = h.d.str[:4] + h.d.str[5:7].astype(int).map(lambda m: " 상반기" if m <= 6 else " 하반기")
    print(f"\n== 1시간봉 {h.d.nunique()}일 ({h.d.min()} ~ {h.d.max()}): 자리 방향 → 다음 1시간 / 장 끝까지")
    def e2(sig, ret, m):
        j = sig.ne(0) & sig.notna() & ret.notna() & ret.ne(0) & m; s = np.sign(sig[j]); x = (s * ret[j]); hi = boot((x > 0).astype(float), h.d[j]); return f"{(x>0).mean()*100:4.1f}% ({hi[0]*100:2.0f}~{hi[1]*100:2.0f}) {x.mean()-COST:+.3f}% n{j.sum()}" if j.sum() > 40 else "-"
    A = pd.Series(True, h.index); L = {"VWAP": (h.c / h.vw - 1) / h.vol, "시가": (h.c / h.op - 1) / h.vol}
    both = np.sign(L["VWAP"]).where(np.sign(L["VWAP"]) == np.sign(L["시가"]), 0); L["둘 다 같은 쪽"] = both; L["둘 다 + 셈"] = both.where(L["시가"].abs() >= 1, 0)
    for n, s in L.items():
        print(f"{n:<12} 다음 1시간 {e2(s, ret, A)} | 롱만 {e2(s.clip(lower=0), ret, A)} | 숏만 {e2(s.clip(upper=0), ret, A)} | 장 끝까지 {e2(s, rest, A)}")
    print("바탕 무조건 롱", e2(pd.Series(1., h.index), ret, A)); 
    for q in sorted(h.q.unique()): print(" ", q, "둘 다 같은 쪽:", e2(both, ret, h.q == q), "| 무조건 롱:", e2(pd.Series(1., h.index), ret, h.q == q))
