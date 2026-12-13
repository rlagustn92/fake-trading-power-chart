# 거가중 순환매 2차 채점 (규칙: RULES.md "2차" — 결과 보기 전에 정함)
# 돌리기: python -X utf8 tools/research/2026-12-vwma-rotation/score2.py   (봉은 fetch.py로)
# 결과: 화면 + tools/research/_data/vwrot/result2.txt
import bisect
import math
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import score as S  # noqa: E402  (봉 읽기 · VWMA · 구름 · 장세는 1차와 같은 함수)

HALF = int(datetime(2024, 1, 1, tzinfo=timezone.utc).timestamp())
TPS = (("가 중간값", "p50"), ("나 상위20% 밖", "r1"), ("다 기준선", "zero"))


def thresholds2(g):
    """1차 칸 + 50 % (중간값)"""
    base = S.thresholds(g)
    out = [None] * len(g)
    win = []
    vals = []
    for i in range(len(g)):
        if i >= 1:
            x = g[i - 1]
            vals.append(x)
            if x is not None:
                bisect.insort(win, abs(x))
            if len(vals) > S.YEAR:
                y = vals[-S.YEAR - 1]
                if y is not None:
                    win.pop(bisect.bisect_left(win, abs(y)))
        if base[i] is None:
            continue
        m = len(win)
        out[i] = base[i] + (win[math.ceil(0.5 * m) - 1],)
    return out


def line(B, kind):
    n = B["n"]
    if kind == "vwma":
        g, _, _ = S.line_vwma(B)
        pv =S.sma([B["c"][i] * B["v"][i] for i in range(n)], 100)
        vv = S.sma(B["v"], 100)
        vw = [None if pv[i] is None or not vv[i] else pv[i] / vv[i] for i in range(n)]
        return dict(kind=kind, g=g, vw=vw)
    g, up, dn = S.line_cloud(B)
    h, l, c = B["h"], B["l"], B["c"]
    tr = [h[0] - l[0]] + [max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, n)]
    return dict(kind=kind, g=g, up=up, dn=dn, atr=S.rma(tr, 14))


def run2(B, L, start, d, th, tp, reserve=True, shift=0.0):
    """d = +1 롱 / −1 숏. 끝난 판 → dict, 안 끝남 → None"""
    o, h, l, c = B["o"], B["h"], B["l"], B["c"]
    R, TB, TX, P50 = th
    T = {"p50": P50, "r1": R[0], "zero": 0.0}[tp] + shift
    Rs = [r + shift for r in R]
    if L["kind"] == "vwma":
        a0 = L["vw"][start]
        lvl = lambda x: a0 * (1 - d * x / 100)
        tpp = lambda j: None if L["vw"][j - 1] is None else L["vw"][j - 1] * (1 - d * T / 100)
    else:
        a0 = L["up"][start] if d < 0 else L["dn"][start]
        atr0 = L["atr"][start]
        lvl = lambda x: a0 - d * x * atr0
        edge = L["up"] if d < 0 else L["dn"]
        tpp = lambda j: None if edge[j] is None or L["atr"][j - 1] is None else edge[j] - d * T * L["atr"][j - 1]
    P = [lvl(r) for r in Rs]
    PB, PX = lvl(TB + shift), lvl(TX + shift)

    st = dict(q=0, avg=0.0, real=0.0, fees=0.0)

    def buy(k, px, rate):
        st["avg"] = (st["avg"] * st["q"] + px * k) / (st["q"] + k)
        st["q"] += k
        st["fees"] += rate * px * k

    def sell(k, px, rate):
        st["real"] += d * (px - st["avg"]) * k
        st["fees"] += rate * px * k
        st["q"] -= k

    def adverse(j, p):  # 불리한 쪽 가격에 닿음 → 체결가
        if d < 0:
            return (o[j] if o[j] >= p else p) if h[j] >= p else None
        return (o[j] if o[j] <= p else p) if l[j] <= p else None

    def favor(j, p):  # 유리한 쪽 가격에 닿음 → 체결가
        if p is None:
            return None
        if d < 0:
            return (o[j] if o[j] <= p else p) if l[j] <= p else None
        return (o[j] if o[j] >= p else p) if h[j] >= p else None

    beyond = (lambda x, p: x >= p) if d < 0 else (lambda x, p: x <= p)
    filled = [False] * 5
    res_in = False
    add_bar = None
    ptrim = None
    adds = trims = 0
    worst = 0.0
    P1 = c[start]
    # 시작 봉: 1칸 + 종가에 이미 넘은 칸 · 대응은 종가에
    for k in range(5):
        if k == 0 or beyond(c[start], P[k]):
            buy(1, c[start], S.TAKER)
            filled[k] = True
    if reserve and beyond(c[start], PB):
        buy(5, c[start], S.TAKER); res_in = True; add_bar = start; adds += 1
        ptrim = st["avg"] + 0.2 * (c[start] - st["avg"])
    why = end = None
    for j in range(start + 1, B["n"]):
        added = False
        for k in range(5):
            if not filled[k]:
                px = adverse(j, P[k])
                if px is not None:
                    buy(1, px, S.MAKER); filled[k] = True; added = True
        if reserve and not res_in:
            px = adverse(j, PB)
            if px is not None:
                buy(5, px, S.MAKER); res_in = True; add_bar = j; adds += 1; added = True
                ptrim = st["avg"] + 0.2 * (px - st["avg"])
        ext = h[j] if d < 0 else l[j]
        worst = min(worst, st["real"] - st["fees"] + d * (ext - st["avg"]) * st["q"])
        px = adverse(j, PX)
        if px is not None:
            sell(st["q"], px, S.TAKER); why, end = "끝내기", j
            break
        if not added:
            if res_in and add_bar < j:
                px = favor(j, ptrim)
                if px is not None:
                    sell(5, px, S.MAKER); res_in = False; trims += 1
            px = favor(j, tpp(j))
            if px is not None:
                sell(st["q"], px, S.MAKER); why, end = "익절", j
                break
        if j - start >= S.HOLD:
            sell(st["q"], c[j], S.TAKER); why, end = "시간", j
            break
    if end is None:
        return None
    lim = 10 * P1
    return dict(start=start, end=end, d=d, why=why, t=B["t"][start], gross=st["real"] / lim * 100,
                net=(st["real"] - st["fees"]) / lim * 100, mae=worst / lim * 100, base=sum(filled), adds=adds, trims=trims,
                days=(end - start) / 6)


def episodes2(B, L, thr, reg, tp, reserve=True):
    g = L["g"]
    out, open_ = [], []
    i = 1
    while i < B["n"]:
        th = thr[i]
        if th is None or g[i] is None or g[i - 1] is None:
            i += 1
            continue
        R1 = th[0][0]
        d = None
        if reg[i] == "약세" and g[i] >= R1 and g[i - 1] < R1:
            d = -1
        elif reg[i] == "강세" and -g[i] >= R1 and -g[i - 1] < R1:
            d = +1
        if d is None:
            i += 1
            continue
        r = run2(B, L, i, d, th, tp, reserve)
        if r is None:
            open_.append(dict(start=i, d=d))
            break
        r["th"] = th
        out.append(r)
        i = r["end"] + 1
    return out, open_


def randoms2(B, L, thr, reg, tp):
    g = L["g"]
    out = []
    first = next((i for i in range(B["n"]) if thr[i] is not None), None)
    for i in range(first, B["n"], S.EVERY):
        if thr[i] is None or g[i] is None:
            continue
        if reg[i] == "강세" and g[i] < 0:
            d = +1
        elif reg[i] == "약세" and g[i] > 0:
            d = -1
        else:
            continue
        r = run2(B, L, i, d, thr[i], tp, shift=abs(g[i]) - thr[i][0][0])
        if r is not None:
            out.append(r)
    return out


def selftest():
    # 숏, 앵커 VWMA 100,000 고정, 칸 2·2.5·3·3.5·4 %, 대응 6 %, 끝내기 8 %, 중간값 1 %
    B = dict(t=[0] * 5, o=[102000, 102000, 104000, 106000, 104900], h=[102000, 104100, 106200, 106100, 105000],
             l=[102000, 101900, 103900, 104700, 100900], c=[102000, 104000, 106000, 104900, 101000], v=[1] * 5, n=5)
    L = dict(kind="vwma", g=None, vw=[100000.0] * 5)
    th = ([2, 2.5, 3, 3.5, 4], 6, 8, 1)
    r = run2(B, L, 0, -1, th, "p50")
    # 평단 103,000 → 106,000에 5개 → 새 평단 104,500 · 빼기 104,800 (−1,500) → 익절 101,000 (+17,500) = +16,000
    assert r["why"] == "익절" and r["trims"] == 1 and abs(r["gross"] - 16000 / 1020000 * 100) < 1e-9, r
    B2 = dict(B, o=B["o"][:4] + [105000], h=B["h"][:4] + [108500], l=B["l"][:4] + [104900], c=B["c"][:4] + [108400])
    r = run2(B2, L, 0, -1, th, "p50")
    # 빼기 −1,500 → 106,000에 다시 5개 (평단 105,250) → 끝내기 108,000 (−27,500) = −29,000
    assert r["why"] == "끝내기" and r["adds"] == 2 and abs(r["gross"] + 29000 / 1020000 * 100) < 1e-9, r
    print("계산 확인 OK (앵커 고정 사다리 · 빼기 · 다시 넣기 · 끝내기 · 이격 익절)")


def st(rs):
    if not rs:
        return None
    xs = sorted(r["net"] for r in rs)
    return dict(n=len(xs), mean=sum(xs) / len(xs), win=sum(x > 0 for x in xs) / len(xs) * 100, worst=xs[0],
                mae=min(r["mae"] for r in rs))


f = lambda x: "—" if x is None else f"{x:+.2f}"


def main():
    selftest()
    out = []
    res = {}
    for sym in ("BTCUSDT", "ETHUSDT", "SOLUSDT"):
        B = S.load(sym)
        reg = S.regimes(B)
        for lname, kind in (("VWMA 100", "vwma"), ("구름", "cloud")):
            L = line(B, kind)
            thr = thresholds2(L["g"])
            for tname, tp in TPS:
                eps, open_ = episodes2(B, L, thr, reg, tp)
                rnd = randoms2(B, L, thr, reg, tp)
                eb = [x for x in (run2(B, L, r["start"], r["d"], r["th"], tp, reserve=False) for r in eps) if x]
                s, sa, sb = st(eps), st(rnd), st(eb)
                res[(sym, kind, tp)] = (s, sa, eps)
                head = f"{sym} · {lname} · 익절 {tname}"
                if not s:
                    out.append(f"\n{head}: 판 없음"); continue
                why = {w: sum(r["why"] == w for r in eps) for w in ("익절", "끝내기", "시간")}
                h1 = st([r for r in eps if r["t"] < HALF]); h2 = st([r for r in eps if r["t"] >= HALF])
                lo = st([r for r in eps if r["d"] > 0]); sh = st([r for r in eps if r["d"] < 0])
                out.append(f"\n{head}: {s['n']}판{' (표본 적음)' if s['n'] < 30 else ''} · 평균 {f(s['mean'])}% · 이김 {s['win']:.0f}% · 가장 나쁜 판 {f(s['worst'])}% · 가장 크게 물림 {f(s['mae'])}%"
                           + (" · 진행 중 판 있음" if open_ else ""))
                out.append(f"    아무 때나 {sa['n'] if sa else 0}판 평균 {f(sa and sa['mean'])}% → 차이 {f(sa and s['mean'] - sa['mean'])}%p · 대응 없이 {f(sb and sb['mean'])}% (대응 효과 {f(sb and s['mean'] - sb['mean'])}%p, 가장 나쁜 판 {f(sb and sb['worst'])}%)")
                out.append(f"    롱(강세) {lo['n'] if lo else 0}판 {f(lo and lo['mean'])}% · 숏(약세) {sh['n'] if sh else 0}판 {f(sh and sh['mean'])}% · 2024 전 {h1['n'] if h1 else 0}판 {f(h1 and h1['mean'])}% · 2024~ {h2['n'] if h2 else 0}판 {f(h2 and h2['mean'])}% · 끝: 익절 {why['익절']} · 끝내기 {why['끝내기']} · 시간 {why['시간']}")
    out.append("\n== 판정 (BTC · ETH 둘 다: 수수료 뺀 평균 > 0 이고 아무 때나보다 높음)")
    for lname, kind in (("VWMA 100", "vwma"), ("구름", "cloud")):
        for tname, tp in TPS:
            ok = True
            halves = True
            for sym in ("BTCUSDT", "ETHUSDT"):
                s, sa, eps = res[(sym, kind, tp)]
                if not s or s["mean"] <= 0 or (sa and s["mean"] <= sa["mean"]):
                    ok = False
                for part in ([r for r in eps if r["t"] < HALF], [r for r in eps if r["t"] >= HALF]):
                    p = st(part)
                    if not p or p["mean"] <= 0:
                        halves = False
            out.append(f"  {lname} · 익절 {tname}: {'합격' if ok else '불합격'} · 두 기간 모두 플러스: {'예' if halves else '아니오'}")
    text = "\n".join(out)
    print(text)
    (S.DATA / "result2.txt").write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
