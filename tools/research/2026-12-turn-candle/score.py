"""최고·최저를 찍은 작은 몸통 봉(긴 꼬리 · 도지) 세 가지 세기 — 실험기록 §17
    python score.py [wick|body|count]   (자료 읽기는 ../2026-12-swing10의 data.py · fetch_new.py를 그대로 쓴다)
wick  긴 꼬리 캔들(유성형 · 망치형) 뒤에 방향이 맞나
body  몸통 크기별로 그 고점 · 저점이 진짜 변곡이 됐나 (다음 K봉 동안 안 넘음)
count 앱 검색 규칙이면 160종목 중 하루 평균 몇 개가 걸리나 (최근 봉 수 고르기)
규칙은 돌리기 전에 고정: 자리 = 최근 N봉 최고 / 최저 (일 20 · 주 10), 작은 몸통 = 봉 길이의 30% 이하,
긴 꼬리 = 꼬리 ≥ 몸통 × 2, 꼬리 ≥ 봉 길이 60%, 반대 꼬리 ≤ 15%, 봉 길이 ≥ ATR14. 비용은 안 뺐다."""
import json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "2026-12-swing10"))
sys.dont_write_bytecode = True
import numpy as np, pandas as pd, data
from fetch_new import COINS, US, KR


def coin(s):
    f = os.path.join(data.O, s + "_4h.json")
    if not os.path.exists(f): return data.coin(s)
    p = pd.DataFrame(json.load(open(f)), columns=list("tohlcv")); p.index = pd.to_datetime(p.t, unit="s"); p = p[list("ohlc")]
    return p[~p.index.duplicated()]

def day(p):
    g = p.groupby(p.index.normalize())
    return g.agg(o=("o", "first"), h=("h", "max"), l=("l", "min"), c=("c", "last"))[g.size() == 6]

def week(d): return d.resample("W-SUN").agg({"o": "first", "h": "max", "l": "min", "c": "last"}).dropna().iloc[:-1]

def load():
    X = {s: day(coin(s)) for s in ["BTC", "ETH", "SOL"] + list(COINS)}
    for s in list(data.SY): X[s] = data.yahoo(s)
    for s in list(US) + list(KR):
        n = KR.get(s, s); data.SY[n] = (s, 32400 if s.endswith(".KS") else -18000); d = data.yahoo(n); X[n] = d[d.index >= "2005"]
    return X

def parts(d):
    o, h, l, c = (d[k] for k in "ohlc"); rg = (h - l).where(h > l); pc = c.shift(1)
    atr = (np.maximum(h, pc) - np.minimum(l, pc)).rolling(14).mean()
    return (c - o).abs() / rg, (h - np.maximum(o, c)) / rg, (np.minimum(o, c) - l) / rg, (h - l) >= atr   # 몸통 · 윗꼬리 · 아랫꼬리 비율, 보통보다 긴 봉


def wick(X, N, HZ, name):
    rows = []
    for s, d in X.items():
        if len(d) < 60: continue
        b, u, w, big = parts(d); c = d.c; ok = np.arange(len(d)) >= max(N, 14)
        for side, near, far, loc, conf in ((-1, u, w, d.h >= d.h.rolling(N).max(), c.shift(-1) < d.l), (1, w, u, d.l <= d.l.rolling(N).min(), c.shift(-1) > d.h)):
            x = pd.DataFrame({"side": side, "shape": big & (near >= 2 * b) & (near >= .6) & (far <= .15), "loc": loc, "conf": conf, "t": d.index})
            for H in HZ:
                x[f"r{H}"] = side * (c.shift(-H) / c - 1) * 100
                x[f"k{H}"] = side * (c.shift(-H - 1) / c.shift(-1) - 1) * 100   # 확인봉 종가에 들어감
            rows.append(x[ok])
    A = pd.concat(rows, ignore_index=True); yrs = sum((d.index[-1] - d.index[0]).days / 365.25 for d in X.values()); rng = np.random.default_rng(1)
    def ci(y, col):   # 분기 묶음 부트스트랩
        v = y.dropna(subset=[col]).groupby(y.t.dt.to_period("Q"))[col].agg(["sum", "count"]).to_numpy(float); k = len(v)
        return np.percentile([(lambda z: z[:, 0].sum() / z[:, 1].sum())(v[rng.integers(0, k, k)]) for _ in range(1000)], [2.5, 97.5])
    f = lambda y, q: f"{(y[q].dropna() > 0).mean() * 100:.0f}% {y[q].mean():+.2f}"
    print(f"\n### {name} · 종목 {len(X)} · 종목-해 {yrs:.0f}")
    for side, nm in ((-1, "꼭대기 긴 윗꼬리 → 내림"), (1, "바닥 긴 아랫꼬리 → 오름")):
        a = A[A.side == side]; S = a[a["shape"] & a["loc"]]; L = a[~a["shape"] & a["loc"]]; K = S[S.conf]
        print(f"{nm}: {len(S)}번 (종목당 1년 {len(S) / yrs:.2f}번), 확인봉까지 {len(K)}번")
        for H in HZ:
            z = ci(S, f"r{H}"); w = ci(K, f"k{H}")
            print(f"  {H}봉 뒤: 캔들 {f(S, f'r{H}')} [{z[0]:+.2f} ~ {z[1]:+.2f}] | 같은 자리 다른 캔들 {f(L, f'r{H}')} | 아무 봉 {f(a, f'r{H}')} | 확인봉 뒤 {f(K, f'k{H}')} [{w[0]:+.2f} ~ {w[1]:+.2f}]")


def body(X, N, K, name):
    R = []
    for s, d in X.items():
        if len(d) < 60: continue
        b, u, w, big = parts(d); h, l = d.h, d.l
        fh = h[::-1].rolling(K).max()[::-1].shift(-1); fl = l[::-1].rolling(K).min()[::-1].shift(-1)
        for side in (-1, 1):
            ext = (h >= h.rolling(N).max()) if side < 0 else (l <= l.rolling(N).min()); piv = (fh <= h) if side < 0 else (fl >= l)
            R.append(pd.DataFrame({"side": side, "b": b, "near": u if side < 0 else w, "far": w if side < 0 else u, "ext": ext, "piv": piv, "has": fh.notna()}).iloc[N + 4:])
    A = pd.concat(R, ignore_index=True); A = A[A.has]
    G = {"도지 (≤ 10%)": A.b <= .1, "작은 몸통 (≤ 30%)": A.b <= .3, "  긴 꼬리형 (자리 쪽 꼬리 ≥ 60%)": (A.b <= .3) & (A.near >= .6), "  양꼬리형 (둘 다 ≥ 25%)": (A.b <= .3) & (A.near >= .25) & (A.far >= .25), "보통 · 큰 몸통 (> 30%)": A.b > .3}
    print(f"\n### {name} (변곡 = 그 고점 · 저점을 다음 {K}봉 동안 안 넘음)")
    for side, sn in ((-1, "꼭대기"), (1, "바닥")):
        a = A.side == side; P = A[a & A.ext & A.piv]
        print(f"[{sn}] 진짜 변곡 봉 {len(P)}개 중 작은 몸통 {(P.b <= .3).mean() * 100:.0f}% | 모든 봉 중 {(A[a].b <= .3).mean() * 100:.0f}%")
        for g, m in G.items(): y = A[a & A.ext & m]; print(f"   {g:<28} {len(y):>5}번 · 변곡 {y.piv.mean() * 100:.0f}%")


def count(X, N, WS, back, name):
    print(f"\n### {name}")
    for lab, tail in (("작은 몸통 전부", 0), ("긴 꼬리(60%)만", .6)):
        for W in WS:
            a = []; q = []
            for d in X.values():
                b, u, w, _ = (np.asarray(x) for x in parts(d)); h = d.h.to_numpy(); l = d.l.to_numpy()
                T = (b <= .3) & (u >= tail) & (h >= d.h.rolling(N).max().to_numpy()); B = (b <= .3) & (w >= tail) & (l <= d.l.rolling(N).min().to_numpy())
                for e in range(max(N + W, len(d) - back), len(d)):
                    r = range(e - W + 1, e + 1); a.append(any(T[i] or B[i] for i in r))
                    q.append(any((T[i] and (i == e or h[i + 1:e + 1].max() <= h[i])) or (B[i] and (i == e or l[i + 1:e + 1].min() >= l[i])) for i in r))
            print(f"  {lab} · 최근 {W}봉: {np.mean(a) * 160:.0f}개 · 꼬리 끝 안 깨진 것만 {np.mean(q) * 160:.0f}개 / 160종목")


if __name__ == "__main__":
    todo = sys.argv[1:] or ["wick", "body", "count"]; X = load(); W = {s: week(d) for s, d in X.items()}
    if "wick" in todo: wick(X, 20, (5, 10), "일봉"); wick(W, 10, (2, 4), "주봉")
    if "body" in todo: body(W, 10, 8, "주봉"); body(X, 20, 10, "일봉")
    if "count" in todo: count(X, 20, (1, 3, 5, 10), 250, "일봉 (최근 1년)"); count(W, 10, (1, 2, 3, 5), 52, "주봉 (최근 1년)")
