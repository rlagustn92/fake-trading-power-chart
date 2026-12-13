# 거가중 순환매 채점 (규칙: RULES.md — 결과 보기 전에 정함)
# 돌리기: python tools/research/2026-12-vwma-rotation/fetch.py  →  python tools/research/2026-12-vwma-rotation/score.py
# 결과: 화면 + tools/research/_data/vwrot/result.txt
import bisect
import json
import math
from datetime import datetime, timezone
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "_data" / "vwrot"
YEAR = 2190          # 4시간봉 1년
HOLD = 180           # 30일
EVERY = 37           # (A) 아무 때나 간격
TAKER, MAKER = 0.0005, 0.0002
Q1, Q5, QB = 0.80, 0.95, 0.99


# ── 계산 재료 ──
def sma(x, n):
    out = [None] * len(x)
    s = 0.0
    for i, v in enumerate(x):
        s += v
        if i >= n:
            s -= x[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out


def rma(x, n):  # Wilder, 첫 값 = SMA (앱 calc.js와 같음)
    out = [None] * len(x)
    prev = None
    for i in range(len(x)):
        if i < n - 1:
            continue
        if prev is None:
            prev = sum(x[i - n + 1:i + 1]) / n
        else:
            prev = (prev * (n - 1) + x[i]) / n
        out[i] = prev
    return out


def ema(x, n):  # 첫 값 = SMA
    out = [None] * len(x)
    a = 2 / (n + 1)
    prev = None
    for i in range(len(x)):
        if i < n - 1:
            continue
        prev = sum(x[i - n + 1:i + 1]) / n if prev is None else a * x[i] + (1 - a) * prev
        out[i] = prev
    return out


def mids(h, l, n):
    out = [None] * len(h)
    for i in range(n - 1, len(h)):
        out[i] = (max(h[i - n + 1:i + 1]) + min(l[i - n + 1:i + 1])) / 2
    return out


def load(sym):
    rows = json.loads((DATA / f"{sym}_4h.json").read_text())
    t, o, h, l, c, v = (list(x) for x in zip(*rows))
    return dict(t=[int(x) for x in t], o=o, h=h, l=l, c=c, v=v, n=len(t))


def line_vwma(B):
    n = B["n"]
    pv = sma([B["c"][i] * B["v"][i] for i in range(n)], 100)
    vv = sma(B["v"], 100)
    vw = [None if pv[i] is None or not vv[i] else pv[i] / vv[i] for i in range(n)]
    g = [None if vw[i] is None else (B["c"][i] - vw[i]) / vw[i] * 100 for i in range(n)]
    # 목표: 봉 j가 열리기 전에 아는 VWMA[j−1]
    tgt = [None] + vw[:-1]
    return g, tgt, tgt


def line_cloud(B):
    n = B["n"]
    h, l, c = B["h"], B["l"], B["c"]
    conv, base, sb = mids(h, l, 9), mids(h, l, 26), mids(h, l, 52)
    a = [None] * n
    b = [None] * n
    for i in range(25, n):
        j = i - 25
        if conv[j] is not None and base[j] is not None:
            a[i] = (conv[j] + base[j]) / 2
        b[i] = sb[j]
    tr = [h[0] - l[0]] + [max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, n)]
    atr = rma(tr, 14)
    g = [None] * n
    up = [None] * n  # 숏 목표 = 구름 윗끝
    dn = [None] * n  # 롱 목표 = 구름 아랫끝
    for i in range(n):
        if a[i] is None or b[i] is None:
            continue
        top, bot = max(a[i], b[i]), min(a[i], b[i])
        up[i], dn[i] = top, bot
        if atr[i] is None or atr[i] <= 0:
            continue
        g[i] = (c[i] - top) / atr[i] if c[i] > top else -(bot - c[i]) / atr[i] if c[i] < bot else 0.0
    return g, up, dn


def regimes(B):
    """봉 i → 전날 끝난 일봉의 장세 (강세 / 약세 / 전환 / None)"""
    days = {}
    for i in range(B["n"]):
        days.setdefault(B["t"][i] // 86400, []).append(i)
    keys = sorted(days)
    close = [B["c"][days[k][-1]] for k in keys]
    e50, e200 = ema(close, 50), ema(close, 200)
    reg = {}
    for x, k in enumerate(keys):
        if e200[x] is None:
            continue
        cl = close[x]
        reg[k] = "강세" if cl > e200[x] and e50[x] > e200[x] else "약세" if cl < e200[x] and e50[x] < e200[x] else "전환"
    return [reg.get(B["t"][i] // 86400 - 1) for i in range(B["n"])]


def thresholds(g):
    """봉 i의 칸: 봉 i−2190 … i−1의 |g| 분위수 → (R1..R5, TB, TX) 또는 None"""
    n = len(g)
    out = [None] * n
    win = []
    vals = []  # 최근 |g| 차례 (None 제외 안 함: 하나라도 None이면 칸 없음)
    for i in range(n):
        if i >= 1:
            x = g[i - 1]
            vals.append(x)
            if x is not None:
                bisect.insort(win, abs(x))
            if len(vals) > YEAR:
                y = vals[-YEAR - 1]
                if y is not None:
                    win.pop(bisect.bisect_left(win, abs(y)))
        if len(vals) < YEAR or len(win) < YEAR:
            continue
        m = len(win)
        q = lambda p: win[math.ceil(p * m) - 1]
        t1, t5, tb = q(Q1), q(Q5), q(QB)
        if not (t1 < t5 < tb):
            continue
        R = [t1 + (t5 - t1) * k / 4 for k in range(5)]
        out[i] = (R, tb, tb + (tb - t5))
    return out


# ── 한 판 ──
def run(B, g, tgt, start, d, R, TB, TX, reserve=True):
    """d = +1 롱 / −1 숏. s = 벌어진 정도(+). 끝난 판 → dict, 안 끝남 → None"""
    o, h, l, c = B["o"], B["h"], B["l"], B["c"]
    q = 0
    avg = 0.0
    real = 0.0
    fees = 0.0
    filled = [False] * 5
    res_in = False
    add_bar = None
    last_add = None
    ptrim = None
    adds = trims = 0
    worst = 0.0
    P1 = c[start]

    def buy(k, px, rate):
        nonlocal q, avg, fees
        avg = (avg * q + px * k) / (q + k)
        q += k
        fees += rate * px * k

    def sell(k, px, rate):
        nonlocal q, real, fees
        real += d * (px - avg) * k
        fees += rate * px * k
        q -= k

    def hit(j, lvl):  # 숏은 아래로, 롱은 위로 닿음 → 체결가 (시가가 넘어서 열리면 시가)
        if lvl is None:
            return None
        if d < 0:
            return (o[j] if o[j] <= lvl else lvl) if l[j] <= lvl else None
        return (o[j] if o[j] >= lvl else lvl) if h[j] >= lvl else None

    why = None
    end = None
    for j in range(start, B["n"]):
        s = None if g[j] is None else -d * g[j]
        if j > start:
            adverse = h[j] if d < 0 else l[j]
            if q:
                worst = min(worst, real - fees + d * (adverse - avg) * q)
            if s is not None and s >= TX:
                sell(q, c[j], TAKER); why, end = "끝내기", j
                break
            if res_in and add_bar < j:
                px = hit(j, ptrim)
                if px is not None:
                    sell(5, px, MAKER); res_in = False; trims += 1
            px = hit(j, tgt[j])
            if px is not None:
                sell(q, px, MAKER); why, end = "기준선", j
                break
            if j - start >= HOLD:
                sell(q, c[j], TAKER); why, end = "시간", j
                break
        if s is None:
            continue
        for k in range(5):
            if not filled[k] and s >= R[k]:
                buy(1, c[j], TAKER); filled[k] = True
        if reserve and not res_in and s >= TB and (last_add is None or (c[j] > last_add if d < 0 else c[j] < last_add)):
            buy(5, c[j], TAKER); res_in = True; add_bar = j; last_add = c[j]; adds += 1
            ptrim = avg + 0.2 * (c[j] - avg)
    if end is None:
        return None
    lim = 10 * P1
    return dict(start=start, end=end, d=d, why=why, gross=real / lim * 100, net=(real - fees) / lim * 100,
                mae=worst / lim * 100, base=sum(filled), adds=adds, trims=trims, days=(end - start) / 6)


def episodes(B, g, tgt_s, tgt_l, thr, reserve=True):
    out = []
    open_ = []
    i = 1
    while i < B["n"]:
        th = thr[i]
        if th is None or g[i] is None or g[i - 1] is None:
            i += 1
            continue
        R, TB, TX = th
        d = None
        if g[i] >= R[0] and g[i - 1] < R[0]:
            d = -1
        elif -g[i] >= R[0] and -g[i - 1] < R[0]:
            d = +1
        if d is None:
            i += 1
            continue
        r = run(B, g, tgt_s if d < 0 else tgt_l, i, d, R, TB, TX, reserve)
        if r is None:
            open_.append(dict(start=i, d=d, th=th))
            break
        r["th"] = th
        out.append(r)
        i = r["end"] + 1
    return out, open_


def randoms(B, g, tgt_s, tgt_l, thr):
    out = []
    first = next((i for i in range(B["n"]) if thr[i] is not None), None)
    if first is None:
        return out
    for i in range(first, B["n"], EVERY):
        if thr[i] is None or g[i] is None or g[i] == 0:
            continue
        R, TB, TX = thr[i]
        d = -1 if g[i] > 0 else +1
        s0 = abs(g[i])
        sh = s0 - R[0]
        r = run(B, g, tgt_s if d < 0 else tgt_l, i, d, [x + sh for x in R], TB + sh, TX + sh)
        if r is not None:
            out.append(r)
    return out


# ── 손으로 푼 예시로 계산 확인 (숏 5개 평단 100,000 → 102,000에 5개 → 빼기 101,200 = 확정 −1,000) ──
def selftest():
    B = dict(t=[0, 1, 2], o=[100000, 102000, 101500], h=[100000, 102000, 101600], l=[100000, 102000, 101200], c=[100000, 102000, 101300], v=[1, 1, 1], n=3)
    # 기본 5칸을 한 봉에 다 채우려고 칸을 모두 0으로 (s ≥ 0), 대응 TB = 1, 끝내기는 아주 멀리
    g = [0.0, 2.0, 1.3]
    tgt = [None, None, None]
    r = run(B, g, tgt, 0, -1, [0, 0, 0, 0, 0], 1.0, 99)
    assert r is None  # 기준선에 안 닿아서 안 끝남
    # 직접 계산: 평단 101,000, 빼기 101,200 → 5 × (−200) = −1,000
    avg = (100000 * 5 + 102000 * 5) / 10
    ptrim = avg + 0.2 * (102000 - avg)
    assert abs(avg - 101000) < 1e-6 and abs(ptrim - 101200) < 1e-6
    tgt2 = [None, None, 100500]  # 3번째 봉에서 기준선 닿음 (저가 101,200 > 100,500 이라 안 닿음 → 저가 낮춤)
    B["l"][2] = 100400
    r = run(B, g, tgt2, 0, -1, [0, 0, 0, 0, 0], 1.0, 99)
    # 빼기 5개 101,200 (−1,000) + 남은 5개 100,500 (평단 101,000 대비 +2,500) = +1,500 → 한도 10 × 100,000 대비 +0.15 %
    assert r["trims"] == 1 and abs(r["gross"] - 0.15) < 1e-9, r
    print("계산 확인 OK (예시: 새 평단 101,000 · 빼기 101,200 · 확정 −1,000)")


# ── 보고 ──
def fmt(x):
    return "—" if x is None else f"{x:+.2f}"


def stat(rs, key="net"):
    if not rs:
        return dict(n=0)
    xs = [r[key] for r in rs]
    xs_sorted = sorted(xs)
    return dict(n=len(xs), mean=sum(xs) / len(xs), med=xs_sorted[len(xs) // 2], win=sum(x > 0 for x in xs) / len(xs) * 100,
                worst=min(xs), mae=min(r["mae"] for r in rs))


def line_report(name, B, reg, eps, eps_b, rnd, out):
    yrs = (B["t"][-1] - B["t"][eps[0]["start"]]) / 86400 / 365 if eps else 1
    for side, d in (("롱+숏", None), ("롱", 1), ("숏", -1)):
        f = [r for r in eps if d is None or r["d"] == d]
        fb = [r for r in eps_b if d is None or r["d"] == d]
        fr = [r for r in rnd if d is None or r["d"] == d]
        s, sg, sb, sr = stat(f), stat(f, "gross"), stat(fb), stat(fr)
        if not s["n"]:
            out.append(f"  {side}: 판 없음")
            continue
        why = {w: sum(r["why"] == w for r in f) for w in ("기준선", "끝내기", "시간")}
        small = " (표본 적음)" if s["n"] < 30 else ""
        out.append(f"  {side}: {s['n']}판{small} (1년 {s['n'] / yrs:.1f}) · 평균 수수료 전 {fmt(sg['mean'])}% → 후 {fmt(s['mean'])}% · 중간 {fmt(s['med'])}% · 이김 {s['win']:.0f}% · 가장 나쁜 판 {fmt(s['worst'])}% · 가장 크게 물림 {fmt(s['mae'])}%")
        out.append(f"      끝: 기준선 {why['기준선']} · 끝내기 {why['끝내기']} · 시간 {why['시간']} · 대응 넣은 판 {sum(r['adds'] > 0 for r in f)} · 평균 {sum(r['days'] for r in f) / len(f):.1f}일")
        out.append(f"      (B) 대응 없이: 평균 {fmt(sb['mean'])}% · 가장 나쁜 판 {fmt(sb['worst'])}% · 가장 크게 물림 {fmt(sb['mae'])}%   → 대응 효과 {fmt(s['mean'] - sb['mean'])}%p")
        out.append(f"      (A) 아무 때나 {sr.get('n', 0)}판: 평균 {fmt(sr.get('mean'))}% · 이김 {sr.get('win', 0):.0f}% · 가장 나쁜 판 {fmt(sr.get('worst'))}%   → 차이 {fmt(s['mean'] - sr['mean']) if sr.get('n') else '—'}%p")
        if d is not None:
            parts = []
            for rg in ("강세", "약세", "전환"):
                a = [r for r in f if reg[r["start"]] == rg]
                b = [r for r in fr if reg[r["start"]] == rg]
                if a:
                    sa, sbb = stat(a), stat(b)
                    parts.append(f"{rg} {sa['n']}판 {fmt(sa['mean'])}% (아무 때나 {fmt(sbb.get('mean'))}%)")
            out.append("      장세별: " + " · ".join(parts))
    return {k: stat([r for r in eps if k is None or r["d"] == k]) for k in (None, 1, -1)}, {k: stat([r for r in rnd if k is None or r["d"] == k]) for k in (None, 1, -1)}, {k: stat([r for r in eps_b if k is None or r["d"] == k]) for k in (None, 1, -1)}


def main():
    selftest()
    out = []
    verdict = {}
    for sym in ("BTCUSDT", "ETHUSDT", "SOLUSDT"):
        B = load(sym)
        reg = regimes(B)
        for name, fn in (("VWMA 100", line_vwma), ("구름", line_cloud)):
            g, ts, tl = fn(B)
            thr = thresholds(g)
            eps, open_ = episodes(B, g, ts, tl, thr)
            eps_b = []
            for r in eps:
                R, TB, TX = r["th"]
                rb = run(B, g, ts if r["d"] < 0 else tl, r["start"], r["d"], R, TB, TX, reserve=False)
                if rb is not None:
                    eps_b.append(rb)
            rnd = randoms(B, g, ts, tl, thr)
            first = next(i for i in range(B["n"]) if thr[i] is not None)
            day = lambda i: datetime.fromtimestamp(B["t"][i], timezone.utc).strftime("%Y-%m-%d")
            unit = "%" if name == "VWMA 100" else " ATR"
            R, TB, TX = thr[-1]
            out.append(f"\n== {sym} · {name} · 신호 {day(first)} ~ {day(B['n'] - 1)}")
            out.append(f"  지금 칸: 1칸 {R[0]:.2f}{unit} · 5칸 {R[4]:.2f}{unit} · 대응 {TB:.2f}{unit} · 끝내기 {TX:.2f}{unit} · 지금 이격 {g[-1]:+.2f}{unit}"
                       + (f" · 진행 중 판: {'롱' if open_[0]['d'] > 0 else '숏'} ({day(open_[0]['start'])} 시작)" if open_ else ""))
            verdict[(sym, name)] = line_report(name, B, reg, eps, eps_b, rnd, out)
    out.append("\n== 판정 (BTC · ETH, RULES.md)")
    for name in ("VWMA 100", "구름"):
        for k, side in ((None, "롱+숏"), (1, "롱"), (-1, "숏")):
            ok = True
            help_ = True
            for sym in ("BTCUSDT", "ETHUSDT"):
                s, r, b = (x[k] for x in verdict[(sym, name)])
                if not s["n"] or s["mean"] <= 0 or (r["n"] and s["mean"] <= r["mean"]):
                    ok = False
                if not s["n"] or not b["n"] or s["mean"] <= b["mean"]:
                    help_ = False
            out.append(f"  {name} {side}: {'합격' if ok else '불합격'} · 대응이 도움: {'예' if help_ else '아니오'}")
    text = "\n".join(out)
    print(text)
    (DATA / "result.txt").write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
