"""삼선전환 · 렌코 · 카기 + 무엇과 같이 보면 나은가 (실험기록 §18).
자료 · 나가기 · 비용은 §16 (2026-12-swing10)과 같다: 34종목 일봉, 다음 시가 진입, 익절 10% · 손절 5% · 최대 12일(주식 거래일 8일).
차트 숫자는 돌리기 전에 정한 기본값: 삼선 3 · 렌코 ATR 14 한 칸(반대로는 두 칸) · 카기 4%.
python score.py [combo|near|way|vol|state|sym|check]   (부분마다 1분 안. check = 앱 시험이 견줄 숫자)"""
import contextlib, io, json, os, sys
H = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(H, "..", "2026-12-swing10"))
import numpy as np, pandas as pd

def tlb(d, n=3):
    """→ 방향, 짧은 신발(전환 직전 줄이 최근 3줄 평균의 절반 미만)이었나"""
    c = d.c.to_numpy(); L = []; out = np.zeros(len(c), int); shoe = np.zeros(len(c), bool); cur = 0
    for i, x in enumerate(c):
        if not L:
            if x != c[0]: L.append((min(c[0], x), max(c[0], x))); cur = 1 if x > c[0] else -1
        else:
            w = L[-n:]; hi, lo = max(b for _, b in w), min(a for a, _ in w); a, b = L[-1]; short = (b - a) < .5 * np.mean([q - p for p, q in w])
            if cur > 0 and x > b: L.append((b, x))
            elif cur > 0 and x < lo: L.append((x, a)); cur = -1; shoe[i] = short
            elif cur < 0 and x < a: L.append((x, a))
            elif cur < 0 and x > hi: L.append((b, x)); cur = 1; shoe[i] = short
        out[i] = cur
    return pd.Series(out, d.index), pd.Series(shoe, d.index)
def atr(d, n=14):
    """앱(calc.js)과 같은 ATR: 첫 값 = 앞 n봉 평균, 그 뒤 Wilder"""
    pc = d.c.shift(1); tr = pd.concat([d.h - d.l, (d.h - pc).abs(), (d.l - pc).abs()], axis=1).max(axis=1).to_numpy(); o = np.full(len(tr), np.nan)
    if len(tr) >= n:
        o[n - 1] = tr[:n].mean()
        for i in range(n, len(tr)): o[i] = o[i - 1] + (tr[i] - o[i - 1]) / n
    return o
def renko(d, pct=0):
    c = d.c.to_numpy(); a = None if pct else atr(d); out = np.zeros(len(c), int); last = None; cur = 0
    for i, x in enumerate(c):
        b = None if last is None else last * pct / 100 if pct else a[i - 1]
        if b:
            nd = 1 if x >= last else -1; n = int(np.floor(abs(x - last) / b + 1e-9))
            if n >= (2 if cur and nd != cur else 1): last += nd * b * n; cur = nd
        elif last is None and (pct or a[i] > 0): last = x
        out[i] = cur
    return pd.Series(out, d.index)
def kagi(d, rev=.04):
    c = d.c.to_numpy(); out = np.zeros(len(c), int); way = 0; ext = c[0]; sh = wa = None; s = 0
    for i, x in enumerate(c):
        if way >= 0 and x <= ext * (1 - rev): sh = ext; way = -1; ext = x
        elif way <= 0 and x >= ext * (1 + rev): wa = ext; way = 1; ext = x
        elif way and (x - ext) * way > 0: ext = x
        if way > 0 and sh is not None and ext > sh: s = 1
        if way < 0 and wa is not None and ext < wa: s = -1
        out[i] = s
    return pd.Series(out, d.index)
flip = lambda s: s.where((s != s.shift(1)) & (s.shift(1) != 0), 0).fillna(0).astype(int)
def side(d, n=20): m = d.c.rolling(n).mean(); return ((d.c > m) & (m > m.shift(5))).astype(int) - ((d.c < m) & (m < m.shift(5))).astype(int)
both = lambda *a: pd.Series(np.where(np.all([x.to_numpy() == a[0].to_numpy() for x in a[1:]], axis=0), a[0].to_numpy(), 0), a[0].index)
CH = {"삼선": lambda d: tlb(d)[0], "렌코": renko, "카기": kagi}

def fake(n=3000, seed=7):
    """tests.js의 가짜 봉과 같은 것"""
    x = seed; o = []; p = 100.0
    def u():
        nonlocal x; x = (x * 48271) % 2147483647; return x / 2147483647
    for i in range(n):
        a = p * (1 + (u() - .5) * .01); c = a * (1 + (u() - .5) * .08 + (.004 if (i // 200) % 2 == 0 else -.004)); h = max(a, c) * (1 + u() * .02); l = min(a, c) * (1 - u() * .02); o.append((a, h, l, c)); p = c
    return pd.DataFrame(o, columns=list("ohlc"))
def check():
    d = fake(); m = side(d)
    for k, s in (("삼선 3", tlb(d)[0]), ("삼선 2", tlb(d, 2)[0]), ("렌코 ATR", renko(d)), ("렌코 2%", renko(d, 2)), ("카기 4%", kagi(d)), ("카기 10%", kagi(d, .1))):
        f = flip(s); i = np.flatnonzero(f.to_numpy()); ok = both(f, m); print(k, [len(i), int((ok != 0).sum()), int((ok > 0).sum()), int(i.sum()), int(s.sum())], i[:4].tolist())

if __name__ == "__main__":
    part = sys.argv[1] if len(sys.argv) > 1 else "combo"
    if part == "check": check(); sys.exit()
    with contextlib.redirect_stdout(io.StringIO()): import confirm as K, score as _  # noqa
    import data; Z = K.Z; X = {**K.OLD, **K.NEW}; K.use(X); B = Z.base(); bm = B.groupby(["s", "q"]).r.mean(); trades, ci, half, rsi2 = K.trades, K.ci, K.half, K.rsi2
    def line(k, t):
        lo, hi = ci(t); a = half(t); L, S = t[t.q > 0], t[t.q < 0]; b = np.mean([bm[(s, q)] for s, q in zip(t.s, t.q)])
        print(f"{k:<20} {len(t):>5}번 {t.r.mean():+.2f} ({lo:+.2f} ~ {hi:+.2f}) 아무 날 {b:+.2f} · 앞 {t.r[a].mean():+.2f} 뒤 {t.r[~a].mean():+.2f} · 이김 {(t.r>0).mean()*100:.0f}% · 롱 {len(L)}번 {L.r.mean():+.2f} 숏 {len(S)}번 {S.r.mean():+.2f}")
    go = lambda f, late=0, XX=X, **kw: pd.concat([trades(s, f(s, d).shift(late, fill_value=0), nx, d.index, p, N, **kw) for s, (d, p, nx, per, N) in XX.items()])
    sig = lambda g=CH["삼선"], n=20: (lambda s, d: both(flip(g(d)), side(d, n)))
    if part == "combo":
        for k, g in CH.items(): line(f"{k} 전환날", go(lambda s, d: flip(g(d)))); line(f"{k} + 20일선", go(sig(g))); line(f"{k} + 20일선 반대", go(lambda s, d: flip(g(d)).where(side(d) == -flip(g(d)), 0)))
        line("삼선 짧은 신발 뒤", go(lambda s, d: flip(tlb(d)[0]).where(tlb(d)[1], 0)))
        pull = lambda d: (rsi2(d.c) < 10).astype(int) - (rsi2(d.c) > 90).astype(int)
        line("눌림 + 50일선 (§16)", go(lambda s, d: both(pull(d), side(d, 50))))
        for k, g in CH.items(): line(f"눌림 + {k} 방향", go(lambda s, d: both(pull(d), g(d))))
        for nm, XX in (("처음 8종목", K.OLD), ("새 26종목", K.NEW)):
            for k, g in CH.items(): line(f"[{nm}] {k} + 20일선", go(sig(g), XX=XX))
    elif part == "near":
        for m in (10, 15, 20, 30, 50, 60, 100): line(f"삼선 + {m}일선", go(sig(n=m)))
        for n in (2, 3, 4, 5): line(f"{n}선 + 20일선", go(sig(lambda d, n=n: tlb(d, n)[0])))
        line("20일선만", go(lambda s, d: side(d)))
    elif part == "way":
        for k, kw in (("하루 늦게", dict(late=1)), ("손절 3", dict(sl=3)), ("손절 7", dict(sl=7)), ("손절 10", dict(sl=10)), ("익절 없음", dict(tp=None))): line(k, go(sig(), **kw))
    elif part == "state":
        for k, g in CH.items():
            def ent(s, d, g=g): b = both(g(d), side(d)); return b.where(b != b.shift(1), 0).fillna(0).astype(int)
            line(f"{k} 상태가 바뀐 날", go(ent)); line(f"{k} 20일선이 늦게 따라옴", go(lambda s, d: ent(s, d).where(both(flip(g(d)), side(d)) == 0, 0)))
    elif part == "vol":
        def vol(s, d):
            if s in data.SY:
                r = json.load(open(os.path.join(data.O, data.SY[s][0] + ".json")))["chart"]["result"][0]; v = pd.Series(r["indicators"]["quote"][0]["volume"], pd.to_datetime([data.dt.datetime.fromtimestamp(t + data.SY[s][1], data.dt.UTC).strftime("%Y-%m-%d") for t in r["timestamp"]])).dropna()
            else:
                f = os.path.join(data.D, "vwrot", s + "USDT_4h.json") if s in K.OLD else os.path.join(data.O, s + "_4h.json"); p = pd.DataFrame(json.load(open(f)), columns=list("tohlcv")); v = p.v.astype(float).groupby(pd.to_datetime(p.t, unit="s").dt.normalize()).sum()
            v = v[~v.index.duplicated()].reindex(d.index); return v / v.shift(1).rolling(20).mean()
        V = {s: vol(s, v[0]) for s, v in X.items()}; f = sig()
        for k, ok in (("거래량 1.5배 이상", lambda v: v >= 1.5), ("거래량 평소 이상", lambda v: v >= 1), ("거래량 평소 아래", lambda v: v < 1)): line(k, go(lambda s, d: f(s, d).where(ok(V[s]), 0)))
    elif part == "sym":
        t = go(sig()); g = t.groupby("s").r.agg(["mean", "count"]); print("플러스 종목", (g["mean"] > 0).sum(), "/", len(g), "·", " · ".join(f"{s} {a:+.1f}({int(b)})" for s, (a, b) in g.iterrows()))
        for nm, L in (("코인", K.COINS + ["BTC", "ETH", "SOL"]), ("미국", K.US + ["SOXL", "EWY"]), ("한국", list(K.KR.values()) + ["KODEX 레버리지", "SK하이닉스", "삼성전자"])): line(nm, t[t.s.isin(L)])
