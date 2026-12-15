# 일목 구름 지지 · 저항 채점 (2026-12-14). 규칙은 RULES.md (결과 보기 전에 씀)
# 입력: fetch.py가 받은 _data/ichimoku-cloud/*.json, 참고 4시간봉은 _data/ichimoku/*_4h.json (§9)
# 출력: 화면 + _data/ichimoku-cloud/result.txt
# 실행: python score.py
import json, math, os, random, zlib
from datetime import date, datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "_data", "ichimoku-cloud")
D4H = os.path.join(HERE, "..", "_data", "ichimoku")
END = "2026-12-13"
END_TS = int(datetime(2026, 12, 14, tzinfo=timezone.utc).timestamp())

COINS = ["BTC", "ETH", "BNB", "XRP", "ADA", "LTC", "LINK", "DOGE", "SOL", "TRX"]
STOCKS = ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "JPM", "XOM", "JNJ", "KO", "WMT",
          "INTC", "IBM", "GE", "C", "BA", "F", "005930.KS", "000660.KS"]
EXAMPLES = ["PLTR", "SNDK"]

K = 2.0  # 목표 · 손절 = ±K × ATR
FLAT = 10  # 평평한 B: B[i] = B[i − 1] = … = B[i − FLAT]
HOLD = 60  # 최대 봉 수
LOOK = 20  # 깊이를 재는 앞 봉 수
EDGES = [2, 4, 6]  # 깊이 칸 (ATR)
MIN_N = 30
GAP = 5.0  # 이김 %p
SPLIT = "2024-01-01"
KINDS = [("cs", "구름 지지 (위에서 닿음)", 1), ("cr", "구름 저항 (아래에서 닿음)", -1),
         ("bs", "평평한 B 지지", 1), ("br", "평평한 B 저항", -1)]

lines = []


def say(s=""):
    print(s)
    lines.append(s)


# ---------- 자료 ----------
def load(name):
    with open(os.path.join(DATA, name + ".json"), encoding="utf-8") as f:
        rows = json.load(f)
    return [tuple(r) for r in rows if r[0] <= END and not (r[2] == r[3] and r[5] == 0)]


def weekly(rows):
    out = []
    for d, o, h, l, c, v in rows:
        dt = date.fromisoformat(d)
        k = (dt - timedelta(days=dt.weekday())).isoformat()
        if out and out[-1][0] == k:
            _, o0, h0, l0, c0, v0 = out[-1]
            out[-1] = (k, o0, max(h0, h), min(l0, l), c, v0 + v)
        else:
            out.append((k, o, h, l, c, v))
    return out


def load4h(sym):
    with open(os.path.join(D4H, f"{sym}USDT_4h.json"), encoding="utf-8") as f:
        rows = json.load(f)
    out = []
    for t, o, h, l, c, v in rows:
        if t + 14400 > END_TS:
            continue
        out.append(((datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=t)).strftime("%Y-%m-%d %H"), o, h, l, c, v))
    return out


# ---------- 선 (앱과 같은 계산) ----------
def midline(H, L, n):
    out = [None] * len(H)
    for i in range(n - 1, len(H)):
        out[i] = (max(H[i - n + 1:i + 1]) + min(L[i - n + 1:i + 1])) / 2
    return out


def cloud(H, L):
    n = len(H)
    conv, base, sb = midline(H, L, 9), midline(H, L, 26), midline(H, L, 52)
    a = [(x + y) / 2 if x is not None and y is not None else None for x, y in zip(conv, base)]
    A, B = [None] * n, [None] * n
    for i in range(25, n):
        A[i], B[i] = a[i - 25], sb[i - 25]
    return A, B


def atr(H, L, C, n=14):
    tr = [H[0] - L[0]] + [max(H[i] - L[i], abs(H[i] - C[i - 1]), abs(L[i] - C[i - 1])) for i in range(1, len(H))]
    out = [None] * len(tr)
    if len(tr) < n:
        return out
    prev = sum(tr[:n]) / n
    out[n - 1] = prev
    for i in range(n, len(tr)):
        prev = prev + (tr[i] - prev) / n
        out[i] = prev
    return out


# ---------- 한 번 들어가 보기 ----------
def trade(O, H, L, C, i, P, d, dist):
    """(이김 True/False/None(60봉 정리), R) 또는 None (자료 끝까지 안 끝남)"""
    n = len(C)
    if d > 0:
        e = P if O[i] >= P else O[i]
    else:
        e = P if O[i] <= P else O[i]
    tgt, stp = e + d * dist, e - d * dist
    if (d > 0 and L[i] <= stp) or (d < 0 and H[i] >= stp):
        return (False, -1.0)
    for j in range(i + 1, i + HOLD + 1):
        if j >= n:
            return None
        o, h, l = O[j], H[j], L[j]
        if d > 0:
            if o <= stp:
                return (False, (o - e) / dist)
            if o >= tgt:
                return (True, (o - e) / dist)
            hs, ht = l <= stp, h >= tgt
        else:
            if o >= stp:
                return (False, (e - o) / dist)
            if o <= tgt:
                return (True, (e - o) / dist)
            hs, ht = h >= stp, l <= tgt
        if hs:
            return (False, -1.0)
        if ht:
            return (True, 1.0)
    j = i + HOLD
    return (None, d * (C[j] - e) / dist)


def binOf(x):
    for k, e in enumerate(EDGES):
        if x < e:
            return k
    return len(EDGES)


def scan(name, tf, bars, kind, d, k=K):
    """사건 · 비교 목록: (날짜, 깊이 칸, 이김, R)"""
    D = [b[0] for b in bars]
    O = [b[1] for b in bars]
    H = [b[2] for b in bars]
    L = [b[3] for b in bars]
    C = [b[4] for b in bars]
    A, B = cloud(H, L)
    at = atr(H, L, C)
    rng = random.Random(zlib.crc32(f"{name}|{tf}|{kind}|{k}".encode()))
    ev, ct = [], []
    for i in range(max(LOOK, FLAT + 1), len(C)):
        if A[i - 1] is None or B[i - FLAT] is None or at[i - 1] is None or not at[i - 1] > 0:
            continue
        if kind in ("cs", "cr"):
            f = max if kind == "cs" else min
            lv0, lv = f(A[i - 1], B[i - 1]), f(A[i], B[i])
        else:
            if any(B[i - m] != B[i] for m in range(1, FLAT + 1)):
                continue
            lv0, lv = B[i - 1], B[i]
        if d > 0:
            if not L[i - 1] > lv0:
                continue
            if L[i] <= lv:
                P, isev = lv, True
            elif L[i] < L[i - 1]:
                P, isev = rng.uniform(L[i], L[i - 1]), False
            else:
                continue
            depth = (max(H[i - LOOK:i]) - P) / at[i - 1]
        else:
            if not H[i - 1] < lv0:
                continue
            if H[i] >= lv:
                P, isev = lv, True
            elif H[i] > H[i - 1]:
                P, isev = rng.uniform(H[i - 1], H[i]), False
            else:
                continue
            depth = (P - min(L[i - LOOK:i])) / at[i - 1]
        r = trade(O, H, L, C, i, P, d, k * at[i - 1])
        if r is None:
            continue
        (ev if isev else ct).append((D[i], binOf(depth), r[0], r[1]))
    return ev, ct


# ---------- 묶어 보기 ----------
def stats(xs):
    res = [x for x in xs if x[2] is not None]
    win = 100 * sum(1 for x in res if x[2]) / len(res) if res else None
    R = sum(x[3] for x in xs) / len(xs) if xs else None
    return len(xs), win, R, len(res)


def matched(ev, ct):
    """비교를 사건의 깊이 칸 비율로 가중"""
    nb = len(EDGES) + 1
    cnt = [sum(1 for x in ev if x[1] == b) for b in range(nb)]
    w = r = tot = 0.0
    for b in range(nb):
        cb = [x for x in ct if x[1] == b]
        if not cnt[b] or not cb:
            continue
        _, wb, rb, _ = stats(cb)
        if wb is None:
            continue
        w += cnt[b] * wb
        r += cnt[b] * rb
        tot += cnt[b]
    return (w / tot, r / tot) if tot else (None, None)


def verdict(ev, ct):
    n, win, R, nres = stats(ev)
    cw, cr = matched(ev, ct)
    if n < MIN_N or win is None or cw is None:
        return "표본 적음", n, win, R, cw, cr, nres
    ok = win - cw >= GAP and R > 0 and R > cr
    return ("맞음" if ok else "아님"), n, win, R, cw, cr, nres


def f1(x, s="", nd=1):
    return "—" if x is None else f"{x:+.{nd}f}{s}" if s == "R" else f"{x:.{nd}f}{s}"


def row(label, ev, ct):
    v, n, win, R, cw, cr, nres = verdict(ev, ct)
    _, uw, ur, _ = stats(ct)
    pm = 1.96 * math.sqrt(win * (100 - win) / nres) if win is not None and nres else None
    say(f"  {label:<6} {n:>5}번 · 이김 {f1(win, '%')} (±{f1(pm)}) · R {f1(R, 'R', 3)}"
        f"  | 비교(깊이 맞춤) {f1(cw, '%')} · {f1(cr, 'R', 3)}  | 비교(그냥) {f1(uw, '%')} · {f1(ur, 'R', 3)} ({len(ct)}개)  → {v}")
    return v


def gather(names, tf, kind, d, k=K, src=None):
    ev, ct = [], []
    for nm in names:
        bars = src(nm) if src else load(nm)
        if tf == "1W":
            bars = weekly(bars)
        e, c = scan(nm, tf, bars, kind, d, k)
        ev += e
        ct += c
    return ev, ct


def main():
    say("일목 구름 지지 · 저항 채점 (규칙: RULES.md, 2026-12-14)")
    say(f"들어가기 = 선에 지정가, 목표 · 손절 ±{K:g} ATR, 최대 {HOLD}봉. 이김 = 목표가 먼저. R = 평균 (손익 ÷ 거리).")
    say("판정 = 코인 · 주식 둘 다 [이김이 깊이 맞춘 비교보다 5 %p 이상] · [R > 0, 비교보다 큼], 한 묶음 30번 미만은 표본 적음")
    final = {}
    for tf in ("1D", "1W"):
        for kind, label, d in KINDS:
            say()
            say(f"[{ '일봉' if tf == '1D' else '주봉'} · {label}]")
            vs = []
            for gname, names in (("코인", COINS), ("주식", STOCKS)):
                ev, ct = gather(names, tf, kind, d)
                vs.append(row(gname, ev, ct))
                a = [x for x in ev if x[0] < SPLIT]
                b = [x for x in ev if x[0] >= SPLIT]
                ca = [x for x in ct if x[0] < SPLIT]
                cb = [x for x in ct if x[0] >= SPLIT]
                for lab, e2, c2 in (("~2023", a, ca), ("2024~", b, cb)):
                    n2, w2, r2, _ = stats(e2)
                    m2 = matched(e2, c2)
                    say(f"      {lab}: {n2}번 · 이김 {f1(w2, '%')} · R {f1(r2, 'R', 3)}  (비교 {f1(m2[0], '%')} · {f1(m2[1], 'R', 3)})")
            if "표본 적음" in vs:
                fv = "표본 적음"
            else:
                fv = "합격" if all(v == "맞음" for v in vs) else "불합격"
            final[(tf, kind)] = fv
            say(f"  ⇒ {fv}")

    say()
    say("== 판정 모음 ==")
    for (tf, kind), v in final.items():
        say(f"  {'일봉' if tf == '1D' else '주봉'} · {dict((k, l) for k, l, _ in KINDS)[kind]}: {v}")

    say()
    say("== 참고 (판정 안 함) ==")
    say(f"[±1 ATR]")
    for tf in ("1D", "1W"):
        for kind, label, d in KINDS:
            for gname, names in (("코인", COINS), ("주식", STOCKS)):
                ev, ct = gather(names, tf, kind, d, k=1.0)
                row(f"{tf} {kind} {gname}", ev, ct)
    say()
    say("[4시간봉 BTC · ETH · SOL 무기한선물, ±2 ATR]")
    for kind, label, d in KINDS:
        ev, ct = gather(["BTC", "ETH", "SOL"], "4h", kind, d, src=load4h)
        row(f"4h {kind}", ev, ct)
    say()
    say("[글 예시 PLTR · SNDK — 사건 하나씩, 일봉 · 주봉]")
    for nm in EXAMPLES:
        for tf in ("1D", "1W"):
            bars = load(nm) if tf == "1D" else weekly(load(nm))
            for kind, label, d in KINDS:
                ev, ct = scan(nm, tf, bars, kind, d)
                if not ev:
                    continue
                n, win, R, _ = stats(ev)
                marks = " ".join(f"{x[0]}{'○' if x[2] else '✕' if x[2] is False else '·'}" for x in ev)
                say(f"  {nm} {tf} {kind}: {n}번 · 이김 {f1(win, '%')} · R {f1(R, 'R', 3)}  {marks}")

    with open(os.path.join(DATA, "result.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
