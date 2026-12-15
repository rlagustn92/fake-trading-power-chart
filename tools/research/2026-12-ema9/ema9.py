# 5분봉 9 EMA 눌림목 단타 + 캔들 매수·매도 압력 채점 (실험기록 §7, 결과 보기 전에 정한 규칙)
# 돌리기: python tools/research/2026-12-ema9/ema9.py  → 화면 + _data/ema9/result.txt
#   봉: _data/cycle/BTCUSDT_5m.json (2026-12-cycle-set/fetch.py) · _data/shakeout/QQQ_5m.json (2026-12-shakeout/export_db.py)
#
# 규칙 (영상 그대로, 진행 중 봉 안 씀 — 봉이 끝난 뒤 종가로만 판단)
#   EMA9 = 종가 9 지수이평. 상승 추세 = EMA9가 3봉 전보다 높음 (머리 방향 위).
#   A  눌림 롱: 상승 추세 + 이번 봉이나 앞 봉 저가가 EMA9에 닿음 + 이번 봉 양봉 + 종가 > EMA9 → 그 종가에 진입.
#      청산(익절·손절 같음): 처음으로 종가 < EMA9인 봉의 종가. 숏은 전부 거꾸로.
#   B  돌파 롱: 앞 봉 종가 ≤ EMA9, 이번 봉 종가 > EMA9 → 진입. 청산 같음.
#   C  A + 압력 거르개: 진입 봉의 매수 압력 > 매도 압력 (거래량 × (종가−저가)/(고가−저가) 대 × (고가−종가)/(고가−저가)).
#      영상의 "양봉인데 매도 압승"·"음봉인데 매수 압승" 예시와 같은 계산. 바이낸스 체결 방향(델타)은 이 봉 파일에 없다.
#   D  C + 50 % 분할: 진입 뒤 처음 매도 압승 봉 종가에 절반 익절, 나머지는 A 청산.
#   한 번에 한 포지션 (청산 봉에서 바로 다음 진입 가능).
# 바탕 (같은 청산, 아무 데서나 들어감)
#   R  상승 추세 + 종가 > EMA9 인 모든 봉에서 롱 (겹쳐도 셈). 숏 거꾸로. → A가 R보다 나아야 "눌림목"이 뭔가 하는 것.
# 비용: BTC 왕복 0.10 % (테이커 0.05 % × 2), QQQ 왕복 0.02달러.
# QQQ는 정규장 봉만, 16:00 마지막 봉 종가에 강제 청산, 그날 처음 3봉은 진입 안 함.
# 합격: 비용 뺀 평균 > 0, 그리고 R보다 이김 +3 %p 이상 · 평균도 높음. 앞·뒤 절반 기간 모두.
import json
import sys
from collections import OrderedDict
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "_data"
BTC_FILE = sys.argv[1] if len(sys.argv) > 1 else DATA / "cycle" / "BTCUSDT_5m.json"
QQQ_FILE = sys.argv[2] if len(sys.argv) > 2 else DATA / "shakeout" / "QQQ_5m.json"
OUT = DATA / "ema9"
LOG = []


def say(s):
    print(s, flush=True)
    LOG.append(s)


def ema(xs, n=9):
    k = 2 / (n + 1)
    out, e = [], xs[0]
    for x in xs:
        e = x * k + e * (1 - k)
        out.append(e)
    return out


def pressure_buy_wins(o, h, l, c):
    if h == l:
        return None
    return (c - l) > (h - c)


def run(bars, day_end, cost_fn, label):
    # bars: list of (day, o, h, l, c); day_end[i] = True if bar i is the last bar of its session (forced exit)
    n = len(bars)
    C = [b[4] for b in bars]
    E = ema(C)
    first_ok = [True] * n
    if label == "QQQ":
        cnt = 0
        for i in range(n):
            cnt = 0 if i == 0 or bars[i][0] != bars[i - 1][0] else cnt + 1
            first_ok[i] = cnt >= 3

    def trend(i, side):
        return (E[i] > E[i - 3]) if side > 0 else (E[i] < E[i - 3])

    def above(i, side):
        return C[i] > E[i] if side > 0 else C[i] < E[i]

    def exit_from(i, side, partial=False):
        # returns (exit price avg, exit index)
        half_px = None
        j = i
        while True:
            if day_end[j] and j > i:
                px = C[j]
                break
            if j > i:
                o, h, l, c = bars[j][1:5]
                if partial and half_px is None:
                    bw = pressure_buy_wins(o, h, l, c)
                    if bw is not None and bw != (side > 0):
                        half_px = c
                if not above(j, side):
                    px = C[j]
                    break
            if day_end[j] and j == i:
                return None, i
            j += 1
            if j >= n:
                return None, i
        if partial and half_px is not None:
            px = (half_px + px) / 2
        return px, j

    def ret(side, entry, px):
        g = (px - entry) / entry * 100 * side
        return g, g - cost_fn(entry)

    def setup(i, side, kind):
        o, h, l, c = bars[i][1:5]
        if kind == "B":
            return above(i, side) and not above(i - 1, side)
        if not trend(i, side) or not above(i, side):
            return False
        bull = c > o if side > 0 else c < o
        if side > 0:
            touch = l <= E[i] or bars[i - 1][3] <= E[i - 1]
        else:
            touch = h >= E[i] or bars[i - 1][2] >= E[i - 1]
        if not (touch and bull):
            return False
        if kind in ("C", "D"):
            bw = pressure_buy_wins(o, h, l, c)
            if bw is None or bw != (side > 0):
                return False
        return True

    days = sorted(set(b[0] for b in bars))
    mid = days[len(days) // 2]
    res = OrderedDict()
    for kind in ("A", "B", "C", "D", "F"):
        for side in (1, -1):
            recs = []
            i = 10
            used = False  # F: 추세가 바뀐 뒤 첫 눌림만
            while i < n - 1:
                if trend(i, side) and not trend(i - 1, side):
                    used = False
                if first_ok[i] and not day_end[i] and setup(i, side, "A" if kind == "F" else kind) and not (kind == "F" and used):
                    used = True
                    px, j = exit_from(i, side, partial=(kind == "D"))
                    if px is None:
                        break
                    g, net = ret(side, C[i], px)
                    recs.append((bars[i][0], g, net, j - i))
                    for k in range(i + 1, j):
                        if trend(k, side) and not trend(k - 1, side):
                            used = False
                    i = j  # 청산 봉에서 다시 볼 수 있음
                    continue
                i += 1
            res[(kind, side)] = recs
        # 바탕 R
    for side in (1, -1):
        recs = []
        for i in range(10, n - 1):
            if first_ok[i] and not day_end[i] and trend(i, side) and above(i, side):
                px, j = exit_from(i, side)
                if px is None:
                    continue
                g, net = ret(side, C[i], px)
                recs.append((bars[i][0], g, net, j - i))
        res[("R", side)] = recs
    return res, days, mid


def summ(recs, ndays):
    if not recs:
        return dict(n=0)
    n = len(recs)
    return dict(
        n=n,
        per_day=n / ndays,
        win=sum(1 for r in recs if r[2] > 0) / n * 100,
        win_g=sum(1 for r in recs if r[1] > 0) / n * 100,
        g=sum(r[1] for r in recs) / n,
        net=sum(r[2] for r in recs) / n,
        tot=sum(r[2] for r in recs),
        hold=sum(r[3] for r in recs) / n,
    )


def report(label, res, days, mid):
    out = [f"\n===== {label}  {days[0]} ~ {days[-1]}  ({len(days)}일, 절반 기준 {mid}) ====="]
    names = {"A": "A 눌림", "B": "B 돌파", "C": "C 눌림+압력", "D": "D 눌림+압력+50%분할", "F": "F 추세 바뀐 뒤 첫 눌림만","R": "R 바탕(추세+이평 위 아무 봉)"}
    for key, recs in res.items():
        kind, side = key
        s = summ(recs, len(days))
        if not s["n"]:
            continue
        h1 = summ([r for r in recs if r[0] < mid], len(days) / 2)
        h2 = summ([r for r in recs if r[0] >= mid], len(days) / 2)
        out.append(
            f"{names[kind]:<26} {'롱' if side > 0 else '숏'}  {s['n']:>6}번 하루 {s['per_day']:.1f}번  "
            f"이김(비용 전) {s['win_g']:.1f}%  이김(비용 뒤) {s['win']:.1f}%  평균 {s['g']:+.3f}% → 비용 뒤 {s['net']:+.3f}%  "
            f"보유 {s['hold']:.1f}봉  | 앞 {h1.get('win', 0):.1f}% {h1.get('net', 0):+.3f}  뒤 {h2.get('win', 0):.1f}% {h2.get('net', 0):+.3f}"
            + (f"  합계 {s['tot']:+.1f}%" if kind != "R" else "")
        )
    return "\n".join(out)


def main():
    from datetime import datetime, timezone

    # BTC 24시간 (바이낸스 무기한 5분봉)
    raw = json.load(open(BTC_FILE))
    bars = [(datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d"), o, h, l, c) for t, o, h, l, c, v in raw]
    day_end = [False] * len(bars)
    day_end[-1] = True
    res, days, mid = run(bars, day_end, lambda px: 0.10, "BTC")
    say(report("BTC 5분 (24시간, 비용 왕복 0.10%)", res, days, mid))

    # QQQ 정규장
    raw = json.load(open(QQQ_FILE, encoding="utf-8"))
    bars = [(d, o, h, l, c) for t, d, m, o, h, l, c, v in raw if 570 <= m < 960]
    day_end = [i == len(bars) - 1 or bars[i + 1][0] != bars[i][0] for i in range(len(bars))]
    res, days, mid = run(bars, day_end, lambda px: 0.02 / px * 100, "QQQ")
    say(report("QQQ 5분 (정규장, 비용 왕복 0.02달러)", res, days, mid))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "result.txt").write_text("\n".join(LOG) + "\n", encoding="utf-8")


main()
