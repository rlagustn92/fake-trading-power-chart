"""책의 조합 채점 (실험기록 §19, 규칙은 RULES.md).  python nison.py [candle|kinds|renko|kagi|vol|book|firm|every|neck|kagi2|record|check] [wick2]"""
import contextlib, io, json, os, sys
import numpy as np, pandas as pd
import importlib.util as iu
H = os.path.dirname(os.path.abspath(__file__)); _s = iu.spec_from_file_location("lb_score", os.path.join(H, "score.py")); S = iu.module_from_spec(_s); _s.loader.exec_module(S)
tlb, renko, kagi, flip, side, both, atr = S.tlb, S.renko, S.kagi, S.flip, S.side, S.both, S.atr
sys.path[:] = [x for x in sys.path if os.path.abspath(x or ".") != H]  # confirm.py가 부르는 score는 2026-12-swing10의 것

WICK = 2 if "wick2" in sys.argv else 3  # 망치형 아래꼬리 ≥ 몸통 × (책 3, 1차 채점 2)
def candles(d):
    """→ {이름: 방향 시리즈} (눌린 자리 · 튀어 오른 자리까지 본 것)"""
    o, h, l, c = (d[k].to_numpy(float) for k in "ohlc"); n = len(c); A = np.roll(atr(d), 1); A[0] = np.nan; b = np.abs(c - o); avg = pd.Series(b).shift(1).rolling(10).mean().to_numpy()
    sh = lambda x, k=1: np.concatenate([np.full(k, np.nan), x[:-k]])
    lo5 = pd.Series(l).rolling(5).min().to_numpy(); hi5 = pd.Series(h).rolling(5).max().to_numpy(); out = {}
    def put(nm, up, dn, k):
        dip = pd.Series(l).rolling(k).min().to_numpy() <= lo5; top = pd.Series(h).rolling(k).max().to_numpy() >= hi5
        out[nm] = pd.Series((up & dip).astype(int) - (dn & top).astype(int), d.index)
    with np.errstate(invalid="ignore"):
        t = A * .1; R = h - l; up, dn = h - np.maximum(o, c), np.minimum(o, c) - l; big = R >= A * .7
        put("망치 · 유성", big & (dn >= WICK * b) & (up <= .15 * R), big & (up >= WICK * b) & (dn <= .15 * R), 1)
        o1, c1, b1, a1 = sh(o), sh(c), sh(b), sh(avg); m1 = (o1 + c1) / 2; W, K = c > o, c < o; W1, K1 = c1 > o1, c1 < o1
        put("장악", K1 & W & (o <= c1 + t) & (c >= o1) & (b > b1), W1 & K & (o >= c1 - t) & (c <= o1) & (b > b1), 2)
        L1 = b1 >= a1
        put("관통 · 흑운", K1 & L1 & W & (o <= c1 + t) & (c > m1) & (c < o1), W1 & L1 & K & (o >= c1 - t) & (c < m1) & (c > o1), 2)
        o2, c2, b2, a2 = sh(o, 2), sh(c, 2), sh(b, 2), sh(avg, 2); m2 = (o2 + c2) / 2; L2 = b2 >= a2; small = b1 <= .3 * b2
        put("샛별 · 석별", (c2 < o2) & L2 & small & W & (c > m2), (c2 > o2) & L2 & small & K & (c < m2), 3)
    return out
def any_c(d):
    v = list(candles(d).values()); u, n = (np.any([f(x) for x in v], axis=0) for f in (lambda x: x > 0, lambda x: x < 0)); return pd.Series(u.astype(int) - n.astype(int), d.index)  # 둘 다면 0

def bricks(d, n=20):
    """렌코 색이 바뀐 날, 벽돌 끝 값의 EMA n이 같은 쪽일 때만"""
    c = d.c.to_numpy(); a = atr(d); last = None; cur = 0; e = None; k = 2 / (n + 1); out = np.zeros(len(c), int); cnt = 0
    for i, x in enumerate(c):
        b = None if last is None else a[i - 1]
        if b:
            nd = 1 if x >= last else -1; m = int(np.floor(abs(x - last) / b + 1e-9))
            if m >= (2 if cur and nd != cur else 1):
                for j in range(1 if cur and nd != cur else 0, m): z = last + nd * b * (j + 1); e = z if e is None else e + (z - e) * k; cnt += 1
                last += nd * b * m
                if cur and nd != cur and cnt >= n and (last - e) * nd > 0: out[i] = nd
                cur = nd
        elif last is None and a[i] > 0: last = x
    return pd.Series(out, d.index)

def kag(d, rev=.04):
    """→ 굵기, 넘은 어깨(허리) 수, 굵기가 바뀐 날 반대쪽 끝도 같이 높아졌나(낮아졌나)"""
    c = d.c.to_numpy(); way = 0; ext = c[0]; H, L = [], []; s = 0; o = []
    for x in c:
        if way >= 0 and x <= ext * (1 - rev): H.append(ext); way = -1; ext = x
        elif way <= 0 and x >= ext * (1 + rev): L.append(ext); way = 1; ext = x
        elif way and (x - ext) * way > 0: ext = x
        if way > 0 and H and ext > H[-1]: s = 1
        if way < 0 and L and ext < L[-1]: s = -1
        P = H if way > 0 else L; k = 0
        for p in reversed(P):
            if (ext - p) * way > 0: k += 1
            else: break
        Q = L if s > 0 else H; o.append((s, k * way, int(len(Q) > 1 and (Q[-1] - Q[-2]) * s > 0)))
    return pd.DataFrame(o, d.index, ["s", "k", "r"])
def level(d, n):
    """굵은(가는) 구간마다 처음으로 앞 어깨(허리) n개를 넘은 날"""
    g = kag(d); out = np.zeros(len(g), int); used = False; ps = 0
    for i, (s, k) in enumerate(zip(g.s, g.k)):
        if s != ps: used = ps == 0; ps = s
        if s and not used and k * s >= n: out[i] = s; used = True
    return pd.Series(out, d.index)
def higher(d): g = kag(d); return flip(g.s).where(g.r == 1, 0)

def lines(d, n=3):
    """삼선전환 줄 [(봉, 색, 길이)]"""
    c = d.c.to_numpy(); L = []; cur = 0; o = []
    for i, x in enumerate(c):
        q = 0
        if not L: q = int(np.sign(x - c[0])); lo, hi = sorted((c[0], x))
        else:
            w = L[-n:]; a, b = L[-1]
            if x > b and (cur > 0 or x > max(v for _, v in w)): q, lo, hi = 1, b, x
            elif x < a and (cur < 0 or x < min(v for v, _ in w)): q, lo, hi = -1, x, a
        if q: L.append((lo, hi)); cur = q; o.append((i, q, hi - lo))
    return o
def second(d, shoe=False):
    o = lines(d); out = np.zeros(len(d), int)
    for k in range(5, len(o)):
        (i, q, z), (_, q1, z1), (_, q2, z2) = o[k], o[k - 1], o[k - 2]
        if q == q1 == -q2 and (not shoe or (z2 < .5 * np.mean([v[2] for v in o[k - 5:k - 2]]) and z < .5 * z1)): out[i] = q
    return pd.Series(out, d.index)
def legs(d, rev):
    """카기 선 [(끝난 봉, 방향, 시작 값, 끝 값)], 봉마다 지금 선 (방향, 시작, 끝)"""
    c = d.c.to_numpy(); way = 0; ext = st = c[0]; L = []; now = []
    for i, x in enumerate(c):
        if way >= 0 and x <= ext * (1 - rev):
            if way: L.append((i, way, st, ext))
            st, ext, way = ext, x, -1
        elif way <= 0 and x >= ext * (1 + rev):
            if way: L.append((i, way, st, ext))
            st, ext, way = ext, x, 1
        elif way and (x - ext) * way > 0: ext = x
        now.append((len(L), way, st, ext))
    return L, now
def middle(d, rev=.04):
    """긴 선의 가운데를 지킨 되돌림 뒤 앞 끝을 넘은 날"""
    L, now = legs(d, rev); out = np.zeros(len(d), int); used = -1
    for i, (k, w, st, e) in enumerate(now):
        if k < 8 or k == used: continue
        _, _, a, b = L[k - 2]; z = np.mean([abs(v[3] - v[2]) / v[2] for v in L[k - 8:k - 2]])
        if abs(b - a) / a >= 1.5 * z and (st - (a + b) / 2) * w > 0 and (e - b) * w > 0: out[i] = w; used = k
    return pd.Series(out, d.index)
def window(d, rev=.04):
    """쌍창: 허리 → 그보다 낮은 어깨 → 그 어깨보다 높은 허리가 생긴 날 (거울 포함)"""
    L, now = legs(d, rev); out = np.zeros(len(d), int)
    for k in range(6, len(L)):
        i, w, a, b = L[k]  # 방금 끝난 선 k의 끝 b = 새 허리(w=-1) · 어깨(w=1)
        mid, was = L[k - 3][3], L[k - 6][3]  # 바닥: 옛 허리(k-6) … 그 아래 어깨(k-3) · 허리 · 넘은 어깨(k-1) · 새 허리(k)
        if (was - mid) * w < 0 and (b - mid) * w < 0: out[i] = -w
    return pd.Series(out, d.index)
def hold(s, d, ent, D, cost, long_only, stop=None, contra=None, every=False):
    """다음 시가 진입 → 차트 방향 D가 뒤집히면(또는 종가가 stop을 깨거나 반대 캔들) 다음 시가에 나감"""
    o, c, D, e = d.o.to_numpy(), d.c.to_numpy(), D.to_numpy(), ent.to_numpy(); out = []; free = 0; n = len(c)
    for i in np.flatnonzero(e):
        q = e[i]
        if i + 1 >= n or (not every and i < free) or (long_only and q < 0): continue
        j = i + 1
        while j < n - 1 and D[j] == q and not (stop is not None and (c[j] - stop[i]) * q < 0) and not (contra is not None and contra[j] == -q): j += 1
        if j >= n - 1: continue
        r = (o[j + 1] / o[i + 1] - 1) * 100 * q; days = (d.index[j + 1] - d.index[i + 1]).days; out.append((s, d.index[i], q, r - cost - (.03 * days if q > 0 and not long_only else 0), days)); free = j
    return pd.DataFrame(out, columns=["s", "t", "q", "r", "days"])

def check():
    d = S.fake(); C = candles(d); a = any_c(d); print("캔들 모양 (오름 수 · 내림 수 · 자리 합)", {k: [int((v > 0).sum()), int((v < 0).sum()), int(np.flatnonzero(v.to_numpy()).sum())] for k, v in C.items()}, "합친 것", [int((a > 0).sum()), int((a < 0).sum()), int(np.flatnonzero(a.to_numpy()).sum())])
    g = kag(d); print("카기 단 수 합 · 2단 이상 봉 수", int(g.k.sum()), int((g.k.abs() >= 2).sum()))

if __name__ == "__main__":
    part = sys.argv[1] if len(sys.argv) > 1 else "candle"
    if part == "check": check(); sys.exit()
    with contextlib.redirect_stdout(io.StringIO()): import confirm as K  # noqa
    import data; Z = K.Z; X = {**K.OLD, **K.NEW}; K.use(X); trades, ci, half = K.trades, K.ci, K.half
    def line(k, f):
        t = pd.concat([trades(s, f(s, d), nx, d.index, p, N) for s, (d, p, nx, per, N) in X.items()]); lo, hi = ci(t); a = half(t); q = t.s.isin(list(K.OLD)); L, H = t[t.q > 0], t[t.q < 0]
        print(f"{k:<22} {len(t):>5}번 {t.r.mean():+.2f} ({lo:+.2f} ~ {hi:+.2f}) · 처음8 {t.r[q].mean():+.2f} 새26 {t.r[~q].mean():+.2f} · 앞 {t.r[a].mean():+.2f} 뒤 {t.r[~a].mean():+.2f} · 이김 {(t.r>0).mean()*100:.0f}% · 롱 {len(L)}번 {L.r.mean():+.2f} 숏 {len(H)}번 {H.r.mean():+.2f}", flush=True)
    C = {s: any_c(v[0]) for s, v in X.items()} if part in ("candle", "kinds") else None; T = lambda d: tlb(d)[0]
    if part == "candle":
        line("캔들만", lambda s, d: C[s]); line("캔들 + 삼선", lambda s, d: both(C[s], T(d))); line("캔들 + 삼선 반대", lambda s, d: both(C[s], -T(d)))
        line("캔들 + 20일선", lambda s, d: both(C[s], side(d))); line("캔들 + 삼선 + 20일선", lambda s, d: both(C[s], T(d), side(d))); line("캔들 + 삼선 + 60일선", lambda s, d: both(C[s], T(d), side(d, 60)))
        line("캔들 + 렌코", lambda s, d: both(C[s], renko(d))); line("캔들 + 카기", lambda s, d: both(C[s], kagi(d)))
    elif part == "kinds":
        for k in ("망치 · 유성", "장악", "관통 · 흑운", "샛별 · 석별"): line(k + " + 삼선", lambda s, d: both(candles(d)[k], T(d)))
    elif part == "renko":
        line("색 + 20일선 (기준)", lambda s, d: both(flip(renko(d)), side(d))); line("벽돌 EMA 20", lambda s, d: bricks(d, 20)); line("벽돌 EMA 10", lambda s, d: bricks(d, 10)); line("벽돌 EMA 20 + 20일선", lambda s, d: both(bricks(d, 20), side(d)))
    elif part == "kagi":
        line("굵기 + 20일선 (기준)", lambda s, d: both(flip(kagi(d)), side(d)))
        for n in (1, 2, 3): line(f"{n}단 돌파", lambda s, d: level(d, n)); line(f"{n}단 돌파 + 20일선", lambda s, d: both(level(d, n), side(d)))
        line("허리도 높아짐", lambda s, d: higher(d)); line("허리도 높아짐 + 20일선", lambda s, d: both(higher(d), side(d)))
    elif part == "neck":
        line("뒤집힌 날", lambda s, d: flip(T(d))); line("두 번째 줄", lambda s, d: second(d)); line("두 번째 줄 + 20일선", lambda s, d: both(second(d), side(d))); line("구두 · 양복 · 목", lambda s, d: second(d, True)); line("구두 · 양복 · 목 + 20일선", lambda s, d: both(second(d, True), side(d)))
    elif part == "kagi2":
        for r in (.03, .04, .05): line(f"굵기 {r*100:.0f}%", lambda s, d: flip(kagi(d, r))); line(f"굵기 {r*100:.0f}% + 20일선", lambda s, d: both(flip(kagi(d, r)), side(d)))
        for r in (.03, .04): line(f"가운데 지킴 {r*100:.0f}%", lambda s, d: middle(d, r)); line(f"쌍창 {r*100:.0f}%", lambda s, d: window(d, r))
    elif part == "record":
        for nm, a, b in (("3 ~ 7줄째", 3, 7), ("8 ~ 10줄째", 8, 10), ("11줄째부터", 11, 99)):
            v = []
            for s, (d, *_ ) in X.items():
                k = 0; pq = 0; c = d.c.to_numpy()
                for i, q, _z in lines(d):
                    k = k + 1 if q == pq else 1; pq = q
                    if a <= k <= b and i + 10 < len(c): v.append(((c[i + 10] / c[i] - 1) * 100 * q, q, (c[i + 10] / c[i] - 1) * 100))
            v = np.array(v); print(f"{nm:<10} {len(v)}번 · 10일 뒤 같은 쪽으로 {(v[:,0] > 0).mean()*100:.0f}% · 상승 줄 뒤 {v[v[:,1]>0,2].mean():+.2f}% · 하락 줄 뒤 {v[v[:,1]<0,2].mean():+.2f}%")
        a = np.concatenate([(d.c.shift(-10) / d.c - 1).dropna().to_numpy() * 100 for d, *_ in X.values()]); print(f"아무 날 {a.mean():+.2f}%")
    elif part == "book":
        CC = {s: candles(v[0]) for s, v in X.items()}; A = {s: any_c(v[0]) for s, v in X.items()}
        def show(k, f):
            t = pd.concat([f(s, v[0]) for s, v in X.items()]); lo, hi = ci(t); q = t.s.isin(list(K.OLD)); a = half(t); L, H = t[t.q > 0], t[t.q < 0]
            print(f"{k:<24} {len(t):>5}번 {t.r.mean():+.2f} ({lo:+.2f} ~ {hi:+.2f}) · 처음8 {t.r[q].mean():+.2f} 새26 {t.r[~q].mean():+.2f} · 앞 {t.r[a].mean():+.2f} 뒤 {t.r[~a].mean():+.2f} · 이김 {(t.r>0).mean()*100:.0f}% · 롱 {len(L)}번 {L.r.mean():+.2f} 숏 {len(H)}번 {H.r.mean():+.2f} · {t.days.mean():.0f}일", flush=True)
        def ext(d): lo, hi = d.l.rolling(3).min().to_numpy(), d.h.rolling(3).max().to_numpy(); return lo, hi
        for nm, g in (("삼선", T), ("렌코", renko), ("카기", kagi)):
            G = {s: g(v[0]) for s, v in X.items()}; h = lambda s, d, e, **k: hold(s, d, e, G[s], Z.COST[s], s in Z.LONG_ONLY, **k)
            st = {s: np.where(A[s] > 0, *ext(v[0])) for s, v in X.items()}
            show(f"{nm}: 뒤집힐 때마다", lambda s, d: h(s, d, flip(G[s]))); show(f"{nm}: 같은 방향 아무 날", lambda s, d: h(s, d, G[s], every=True))
            show(f"{nm} + 캔들 ㉮", lambda s, d: h(s, d, both(A[s], G[s]))); show(f"{nm} + 캔들 ㉯", lambda s, d: h(s, d, both(A[s], G[s]), stop=st[s])); show(f"{nm} + 캔들 ㉰", lambda s, d: h(s, d, both(A[s], G[s]), stop=st[s], contra=A[s].to_numpy()))
            show(f"{nm} + 캔들 + 20일선 ㉮", lambda s, d: h(s, d, both(A[s], G[s], side(d)))); show(f"{nm} 뒤집힘 + 20일선 ㉮", lambda s, d: h(s, d, both(flip(G[s]), side(d))))
    elif part == "firm":
        CC = {s: candles(v[0]) for s, v in X.items()}; A = {s: any_c(v[0]) for s, v in X.items()}
        for nm, g in (("삼선", T), ("렌코", renko), ("카기", kagi)):
            G = {s: g(v[0]) for s, v in X.items()}; go = lambda f, late=0: pd.concat([hold(s, v[0], f(s, v[0]).shift(late, fill_value=0), G[s], Z.COST[s], s in Z.LONG_ONLY) for s, v in X.items()])
            two = lambda s, d: both(flip(G[s]), side(d)) + both(A[s], G[s]).where(both(flip(G[s]), side(d)) == 0, 0)
            for k, t in ((nm + " 캔들", go(lambda s, d: both(A[s], G[s]))), (nm + " 캔들 하루 늦게", go(lambda s, d: both(A[s], G[s]), 1)), (nm + " 바뀜+20일선 또는 캔들", go(two))):
                lo, hi = ci(t); w, l = t.r[t.r > 0], t.r[t.r <= 0]; g1 = t.groupby("s").r.mean(); top = t.r.sort_values().iloc[:-max(1, len(t) // 100)]
                sec = " ".join(f"{n} {t.r[t.s.isin(L)].mean():+.2f}" for n, L in (("코인", K.COINS + ["BTC", "ETH", "SOL"]), ("미국", K.US + ["SOXL", "EWY"]), ("한국", list(K.KR.values()) + ["KODEX 레버리지", "SK하이닉스", "삼성전자"])))
                print(f"{k:<20} {len(t)}번 {t.r.mean():+.2f} ({lo:+.2f} ~ {hi:+.2f}) 가운데값 {t.r.median():+.2f} · 이김 {len(w)/len(t)*100:.0f}% 평균 {w.mean():+.1f} / 짐 {l.mean():+.1f} 가장 나쁜 1% {t.r.quantile(.01):.0f} · 가장 좋은 1% 빼면 {top.mean():+.2f} · 롱 {t.r[t.q>0].mean():+.2f} 숏 {t.r[t.q<0].mean():+.2f} · 플러스 종목 {(g1>0).sum()}/{len(g1)} · {sec}", flush=True)
            print("  모양별: " + " · ".join(f"{n} {len(t)}번 {t.r.mean():+.2f}" for n, t in ((n, go(lambda s, d: both(CC[s][n], G[s]))) for n in CC["BTC"])))
    elif part == "every":  # 앱처럼 추세 방향 캔들이 나올 때마다 (겹쳐도 셈)
        A = {s: any_c(v[0]) for s, v in X.items()}
        for nm, g in (("삼선", T), ("렌코", renko), ("카기", kagi)):
            G = {s: g(v[0]) for s, v in X.items()}
            for k, f in (("캔들마다", lambda s, d: both(A[s], G[s])), ("바뀜 + 20일선", lambda s, d: both(flip(G[s]), side(d))), ("둘 다", lambda s, d: both(A[s], G[s]).where(both(A[s], G[s]) != 0, both(flip(G[s]), side(d))))):
                t = pd.concat([hold(s, v[0], f(s, v[0]), G[s], Z.COST[s], s in Z.LONG_ONLY, every=True) for s, v in X.items()]); lo, hi = ci(t); g1 = t.groupby("s").r.mean(); q = t.s.isin(list(K.OLD))
                sec = " ".join(f"{n} {t.r[t.s.isin(L)].mean():+.2f}" for n, L in (("코인", K.COINS + ["BTC", "ETH", "SOL"]), ("미국", K.US + ["SOXL", "EWY"]), ("한국", list(K.KR.values()) + ["KODEX 레버리지", "SK하이닉스", "삼성전자"])))
                print(f"{nm} {k:<12} {len(t)}번 {t.r.mean():+.2f} ({lo:+.2f} ~ {hi:+.2f}) 처음8 {t.r[q].mean():+.2f} 새26 {t.r[~q].mean():+.2f} · 이김 {(t.r>0).mean()*100:.0f}% · 롱 {t.r[t.q>0].mean():+.2f} 숏 {t.r[t.q<0].mean():+.2f} · 플러스 종목 {(g1>0).sum()}/{len(g1)} · {sec} · {t.days.mean():.0f}일", flush=True)
    elif part == "vol":
        def vol(s, d):
            if s in data.SY:
                r = json.load(open(os.path.join(data.O, data.SY[s][0] + ".json")))["chart"]["result"][0]; v = pd.Series(r["indicators"]["quote"][0]["volume"], pd.to_datetime([data.dt.datetime.fromtimestamp(t + data.SY[s][1], data.dt.UTC).strftime("%Y-%m-%d") for t in r["timestamp"]])).dropna()
            else:
                f = os.path.join(data.D, "vwrot", s + "USDT_4h.json") if s in K.OLD else os.path.join(data.O, s + "_4h.json"); p = pd.DataFrame(json.load(open(f)), columns=list("tohlcv")); v = p.v.astype(float).groupby(pd.to_datetime(p.t, unit="s").dt.normalize()).sum()
            v = v[~v.index.duplicated()].reindex(d.index); return v / v.shift(1).rolling(20).mean()
        V = {s: vol(s, v[0]) for s, v in X.items()}
        for nm, g in (("굵기", lambda d: flip(kagi(d))), ("굵기 + 20일선", lambda d: both(flip(kagi(d)), side(d))), ("2단", lambda d: level(d, 2))):
            for k, ok in (("1.5배↑", lambda v: v >= 1.5), ("평소↑", lambda v: v >= 1), ("평소↓", lambda v: v < 1)): line(f"{nm} · 거래량 {k}", lambda s, d: g(d).where(ok(V[s]), 0))
