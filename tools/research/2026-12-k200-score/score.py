"""코스피200 단타 점수: 항목별 · 조합 채점 (KODEX 200 5분봉, 하루 안에서만)
   python score.py
- 신호는 봉이 끝난 값으로만 만들고, 다음 봉 시가에 들어가 h봉 뒤 종가에 나온다 (미래 봉 안 씀, 밤 안 넘김)
- 앞 60% 날짜 = 고르는 구간, 뒤 40% = 안 쓴 날짜. 오차는 날짜째로 다시 뽑아 잰다 (같은 날 봉끼리 닮아서)"""
import json, os
import numpy as np, pandas as pd
from math import erf
HERE = os.path.dirname(os.path.abspath(__file__)); D = os.path.join(HERE, "..", "_data", "k200")
rng = np.random.default_rng(7)
COST = 0.015  # 왕복 비용 % (선물 1틱 0.05pt ≈ 0.006% 미끄러짐 x2 + 수수료 어림)

def load(n):
    x = pd.DataFrame(json.load(open(os.path.join(D, n + ".json"))), columns=list("tohlcv"))
    k = pd.to_datetime(x.t + 32400, unit="s"); x["d"] = k.dt.strftime("%Y-%m-%d"); x["m"] = k.dt.strftime("%H:%M")
    return x.set_index("t")

a = load("k200"); lev = load("lev"); inv = load("inv")
days = a.groupby("d").size(); good = days[days >= 60].index; a = a[a.d.isin(good)].copy()
lev = lev.reindex(a.index); inv = inv.reindex(a.index)
g = a.groupby("d", sort=True)
a["i"] = g.cumcount()
r1 = a.c / a.o - 1
# 흔들림 크기: 지난 72봉 |봉 변화| 평균 (그 봉까지만)
a["vol"] = (a.c / a.c.shift(1) - 1).where(a.i > 0, r1).abs().rolling(72, min_periods=36).mean()
tp = (a.h + a.l + a.c) / 3
a["vwap"] = (tp * a.v).groupby(a.d).cumsum() / a.v.groupby(a.d).cumsum().replace(0, np.nan)
clv = ((2 * a.c - a.h - a.l) / (a.h - a.l).replace(0, np.nan)).fillna(0)
phi = np.vectorize(lambda z: 2 * (0.5 * (1 + erf(z / 2 ** 0.5))) - 1)
bvc = pd.Series(phi((r1 / (a.vol * 1.25)).fillna(0).clip(-5, 5)), a.index)
def rsum(s, n): return s.groupby(a.d).rolling(n, min_periods=n).sum().droplevel(0).reindex(a.index)
# 같은 시각의 지난 10일 평균 거래량 (그날 빼고)
relv = a.v / a.groupby("m").v.transform(lambda s: s.shift(1).rolling(10, min_periods=5).mean())
F = {}
F["추세대로 (최근 3봉)"] = (a.c / a.groupby("d").c.shift(3) - 1) / (a.vol * 3 ** 0.5)
F["VWAP 위·아래"] = (a.c / a.vwap - 1) / (a.vol * 5)
F["당일 시가 위·아래"] = (a.c / g.o.transform("first") - 1) / (a.vol * 5)
F["추정 델타 (꼬리 위치)"] = rsum(clv * a.v, 3) / rsum(a.v, 3) * 2
F["추정 델타 (변화 크기)"] = rsum(bvc * a.v, 3) / rsum(a.v, 3) * 2
F["거래량 터진 봉 방향"] = (np.sign(a.c - a.o) * (relv - 1).clip(lower=0))
pc = np.log((inv.v * inv.c + 1) / (lev.v * lev.c + 1))
F["ETF판 PCR (인버스÷레버리지)"] = -(rsum(pc, 2) / 2 - pc.groupby(a.d).transform(lambda s: s.expanding(6).mean())) * 2
e = lambda n: a.c.ewm(span=n, adjust=False).mean()
F["이평 9·20 정배열"] = (e(9) / e(20) - 1) / a.vol
F = pd.DataFrame(F).replace([np.inf, -np.inf], np.nan)

nxt = g.o.shift(-1)
H = {"5분": 1, "15분": 3, "30분": 6}
R = pd.DataFrame({k: (g.c.shift(-h) / nxt - 1) * 100 for k, h in H.items()})
D_ = np.array(sorted(a.d.unique())); cut = int(len(D_) * .6); TR, TE = set(D_[:cut]), set(D_[cut:])

def boot(x, dd, n=1000):
    """날짜째 다시 뽑아 평균의 95% 폭"""
    s = pd.DataFrame({"x": x, "d": dd}).groupby("d").x.agg(["sum", "count"]).to_numpy()
    ix = rng.integers(0, len(s), (n, len(s))); m = s[ix].sum(1); m = m[:, 0] / m[:, 1]
    return np.percentile(m, [2.5, 97.5])
def ev(sig, ret, dset):
    k = sig.ne(0) & sig.notna() & ret.notna() & a.d.isin(dset); s, r, dd = np.sign(sig[k]), ret[k], a.d[k]
    if len(r) < 40: return None
    mv = r.ne(0); hit = ((s * r) > 0)[mv]; lo, hi = boot(hit.astype(float), dd[mv]); p = s * r
    plo, phi_ = boot(p, dd)
    return dict(n=len(r), hit=hit.mean() * 100, lo=lo * 100, hi=hi * 100, pnl=p.mean(), plo=plo, phi=phi_, short=(r[mv] < 0).mean() * 100)
def show(name, sig, sets=(("앞", TR), ("뒤", TE))):
    out = f"{name:<26}"
    for hn in H:
        for sn, ds in sets:
            z = ev(sig, R[hn], ds)
            out += "|    -     " if z is None else f"| {hn}{sn} {z['hit']:4.1f}% ({z['lo']:2.0f}~{z['hi']:2.0f}) {z['pnl']:+.3f} n{z['n']}"
    print(out)
if __name__ == "__main__":
    print(f"{len(D_)}일 ({D_[0]} ~ {D_[-1]}), 앞 {cut}일 / 뒤 {len(D_)-cut}일. 칸 = 맞은 비율 (95% 폭) · 한 번 평균 % (비용 전) · 횟수. 왕복 비용 어림 {COST}%")
    show("무조건 숏", pd.Series(-1.0, a.index)); show("동전", pd.Series(rng.choice([-1., 1.], len(a)), a.index))
    print("-- 항목의 부호대로, 늘"); [show(c, F[c]) for c in F]
    print("-- 항목이 셀 때만 (|값| 1 이상)"); [show(c, F[c].where(F[c].abs() >= 1, 0)) for c in F]
