# 순환매 세트: 느슨한 준비 (B) · 느슨한 신호 = 추가 자리 (C) 채점 (실험기록 §12, 회의 메모 2026-12-15 순환매 느슨한 준비)
# 돌리기: python tools/research/2026-12-cycle-set/loose.py [check]
#   먼저 fetch.py로 _data/cycle/BTCUSDT_15m.json · BTCUSDT_1d.json을 받아 둔다. 이 스크립트는 그 뒤 꼬리 (~2026-12-15 01:30 UTC)와
#   1분봉 두 구간을 _data/cycle/loose/에 받는다 (이미 있으면 건너뜀, 약 2분). 결과는 화면 + _data/cycle/loose/result.txt
#   check = 이식 확인: 2026-12-09까지 자른 봉으로 실험기록 §4 표 1 (롱 진입 강세 +0.20 · 94 % · 278 …)과 같은지
#
# 앱의 web/indicators/cycle.js (findCycleSignals · cyclePlan · runCycle · cyclePlans)와 calc.js (ema · rma · rsi · atr)를 파이썬으로 그대로 옮겼다.
# Node가 없어 브라우저 대신 파이썬으로 돌린다. 2026-12-15에 check로 §4 표 1의 진입 6칸 (평균 · 이김 · 횟수)이 모두 같았다.
# 앱 규칙이 바뀌면 이 이식도 같이 고치고 check부터 다시 돌린다.
#
# 규칙
# - 지금 준비 (앱 기본): RSI14 < 30 · 거래량 > 앞 20봉 평균 × 2 · (c[i] − c[i−24]) / ATR14 < −3 (숏은 거꾸로, 부등호 엄격)
# - 느슨한 준비: RSI14 < 35 · 거래량 조건 없음 · 24봉 쏠림 < −4 (숏: > 65 · > +4)
# - 진입 = 준비 뒤 6봉 안 첫 반대색 봉 (앱과 같음). 큰 표시 · 눌림 · 반등은 안 셈
# - 매매 흉내 = 앱 연습판: ① 신호 봉 종가 · ② −1 ATR · ③ −2 ATR, 손절 ①에서 −3.5 ATR, 익절 평단 + 0.5 ATR, 100봉, 같은 종류는 겹쳐 세지 않음
# - C "신호 추가": ②③ 대신, 같은 쪽 느슨한 준비가 뜬 봉의 종가가 앞 칸보다 나쁠 때 그 종가에 추가 (최대 2번).
#   봉 안 순서: 손절 → 익절 (그 봉 시작 때 평단) → 시간 → 추가 (추가는 봉이 끝날 때라서)
# - C "추가 없음": ①만, 손절 · 익절 · 시간 같음
# - 아무 때나 = 900번째 봉부터 37봉마다 롱 · 숏 (1분봉은 300번째 봉부터)
# - 결과는 ATR 단위로 찬 칸마다 더함 (수수료 전). 수수료 뒤 = ① · 신호 추가 · 손절 · 시간은 테이커 0.05 %, ②③ · 익절은 메이커 0.02 %
# - 장세 = BTC 일봉 EMA50 · 200 전날 기준 (앱 regimeSeries)
# - 짝 비교: 같은 진입 (지금 규칙 진입, 겹침 무시)에서 신호 추가 − ATR 추가, 추가 없음 − ATR 추가의 평균 ± 2 × 표준오차
import json, math, sys, time, bisect, urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
SRC = Path(__file__).resolve().parent.parent / "_data" / "cycle"
OUT = SRC / "loose"
OUT.mkdir(parents=True, exist_ok=True)
LINES = []
def say(*a):
    s = " ".join(str(x) for x in a); print(s, flush=True); LINES.append(s)
def ts(d): return int(datetime.fromisoformat(d).replace(tzinfo=timezone.utc).timestamp())

# ---------- 봉 받기 (바이낸스 무기한선물 공개 klines, 읽기만) ----------
SPAN = {"1m": 60, "15m": 900, "1d": 86400}
def get(url):
    for _ in range(5):
        try:
            with urllib.request.urlopen(url, timeout=30) as r: return json.loads(r.read())
        except Exception as e:
            print("다시", e, flush=True); time.sleep(5)
    raise RuntimeError(url)
def pull(tf, t, end):
    rows = []
    while t < end:
        got = get(f"https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval={tf}&startTime={t * 1000}&limit=1500")
        time.sleep(0.6)
        if not got: break
        for k in got:
            s = k[0] // 1000
            if s + SPAN[tf] <= end: rows.append([s, float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5])])
        t = got[-1][0] // 1000 + SPAN[tf]
        if len(got) < 1500: break
    return rows
def ensure():
    for tf, end in (("15m", ts("2026-12-15T01:30")), ("1d", ts("2026-12-15T00:00"))):
        f = OUT / f"BTC_{tf}.json"
        if f.exists(): continue
        old = json.loads((SRC / f"BTCUSDT_{tf}.json").read_text())
        f.write_text(json.dumps(old + pull(tf, old[-1][0] + SPAN[tf], end), separators=(",", ":")))
    for name, a, b in (("bull", "2026-10-02T00:00", "2026-11-05T00:00"), ("bear", "2026-11-12T00:00", "2026-12-15T01:44")):
        f = OUT / f"BTC_1m_{name}.json"
        if not f.exists(): f.write_text(json.dumps(pull("1m", ts(a), ts(b)), separators=(",", ":")))
def load(p): return [dict(t=r[0], o=r[1], h=r[2], l=r[3], c=r[4], v=r[5]) for r in json.loads(Path(p).read_text())]

# ---------- calc.js ----------
def ema(src, n, a=None):
    a = a or 2 / (n + 1); out = [None] * len(src); prev = None; s = 0; cnt = 0
    for i, x in enumerate(src):
        if x is None: continue
        if prev is None:
            s += x; cnt += 1
            if cnt == n: prev = s / n; out[i] = prev
            continue
        prev = a * x + (1 - a) * prev; out[i] = prev
    return out
rma = lambda s, n: ema(s, n, 1 / n)
def rsi(b, n=14):
    up = [None]; dn = [None]
    for i in range(1, len(b)):
        ch = b[i]['c'] - b[i - 1]['c']; up.append(max(ch, 0)); dn.append(max(-ch, 0))
    ru = rma(up, n); rd = rma(dn, n)
    return [None if (u is None or d is None) else (100 if d == 0 else (0 if u == 0 else 100 - 100 / (1 + u / d))) for u, d in zip(ru, rd)]
def atr(b, n=14):
    tr = [b[0]['h'] - b[0]['l']] + [max(x['h'] - x['l'], abs(x['h'] - b[i]['c']), abs(x['l'] - b[i]['c'])) for i, x in enumerate(b[1:])]
    return rma(tr, n)
def vma20(b):
    out = [None] * len(b); s = 0
    for i in range(len(b)):
        out[i] = b[0]['v'] if i == 0 else s / min(20, i)
        s += b[i]['v']
        if i >= 20: s -= b[i - 20]['v']
    return out

# ---------- cycle.js ----------
def regime_fn(daily):
    c = [d['c'] for d in daily]; e50 = ema(c, 50); e200 = ema(c, 200); regs = []
    for j, d in enumerate(daily):
        if e200[j] is None or e50[j] is None: regs.append(None)
        elif d['c'] > e200[j] and e50[j] > e200[j]: regs.append("bull")
        elif d['c'] < e200[j] and e50[j] < e200[j]: regs.append("bear")
        else: regs.append("turn")
    tt = [d['t'] for d in daily]
    def at(t):
        j = bisect.bisect_left(tt, t // 86400 * 86400) - 1
        return (regs[j] if j >= 0 else None) or "none"
    return at

CUR = dict(lo=30, hi=70, vol=2, r24=3)
LOOSE = dict(lo=35, hi=65, vol=None, r24=4)
def signals(b, A, R, V, rule, wait=6):
    out = []; lastL = lastS = usedL = usedS = -10 ** 9
    pL_ = [False] * len(b); pS_ = [False] * len(b)
    for i, x in enumerate(b):
        pL = pS = False
        if i >= 24 and A[i] and A[i] > 0 and R[i] is not None:
            r24 = (x['c'] - b[i - 24]['c']) / A[i]
            vok = True if rule['vol'] is None else bool(V[i] and V[i] > 0 and x['v'] / V[i] > rule['vol'])
            pL = R[i] < rule['lo'] and vok and r24 < -rule['r24']
            pS = R[i] > rule['hi'] and vok and r24 > rule['r24']
        pL_[i] = pL; pS_[i] = pS
        if pL: lastL = i; out.append((i, "prepL", 1))
        elif i - lastL <= wait and lastL > usedL and x['c'] > x['o']: usedL = lastL; out.append((i, "inL", 1))
        if pS: lastS = i; out.append((i, "prepS", -1))
        elif i - lastS <= wait and lastS > usedS and x['c'] < x['o']: usedS = lastS; out.append((i, "inS", -1))
    return out, pL_, pS_

TAKER, MAKER = 0.0005, 0.0002
def end(fills, fee_in, px, why, d, A, j):
    res = sum(d * (px - f) / A for f in fills)
    fee = sum(r * f for r, f in zip(fee_in, fills)) / A + (MAKER if why == "tp" else TAKER) * px * len(fills) / A
    return dict(res=res, net=res - fee, why=why, n=len(fills), end=j)
def hit(x, d, p): return (x['l'] <= p) if d > 0 else (x['h'] >= p)
def gain(x, d, p): return (x['h'] >= p) if d > 0 else (x['l'] <= p)
def run_atr(b, i, d, A, hold=100):
    """runCycle 그대로: 봉마다 추가 → 손절 → (추가 없던 봉만) 익절 → 시간"""
    e0 = b[i]['c']; adds = [e0 - d * A, e0 - d * 2 * A]; stop = e0 - d * 3.5 * A
    fills = [e0]; fee_in = [TAKER]
    for j in range(i + 1, min(i + hold, len(b) - 1) + 1):
        x = b[j]; tgt = sum(fills) / len(fills) + d * 0.5 * A; added = False
        while len(fills) < 3 and hit(x, d, adds[len(fills) - 1]): fills.append(adds[len(fills) - 1]); fee_in.append(MAKER); added = True
        if hit(x, d, stop): return end(fills, fee_in, stop, "sl", d, A, j)
        if not added and gain(x, d, tgt): return end(fills, fee_in, tgt, "tp", d, A, j)
        if j == i + hold: return end(fills, fee_in, x['c'], "time", d, A, j)
    return None
def run_sig(b, i, d, A, addset, hold=100):
    e0 = b[i]['c']; stop = e0 - d * 3.5 * A
    fills = [e0]; fee_in = [TAKER]
    for j in range(i + 1, min(i + hold, len(b) - 1) + 1):
        x = b[j]; tgt = sum(fills) / len(fills) + d * 0.5 * A
        if hit(x, d, stop): return end(fills, fee_in, stop, "sl", d, A, j)
        if gain(x, d, tgt): return end(fills, fee_in, tgt, "tp", d, A, j)
        if j == i + hold: return end(fills, fee_in, x['c'], "time", d, A, j)
        if len(fills) < 3 and addset[j] and d * (x['c'] - fills[-1]) < 0: fills.append(x['c']); fee_in.append(TAKER)
    return None
def run_none(b, i, d, A, hold=100):
    e0 = b[i]['c']; stop = e0 - d * 3.5 * A; tgt = e0 + d * 0.5 * A
    for j in range(i + 1, min(i + hold, len(b) - 1) + 1):
        x = b[j]
        if hit(x, d, stop): return end([e0], [TAKER], stop, "sl", d, A, j)
        if gain(x, d, tgt): return end([e0], [TAKER], tgt, "tp", d, A, j)
        if j == i + hold: return end([e0], [TAKER], x['c'], "time", d, A, j)
    return None
def first1(b, i, side, A, H=20):
    e = b[i]['c']
    for j in range(i + 1, min(i + H, len(b) - 1) + 1):
        hu = b[j]['h'] >= e + A; hd = b[j]['l'] <= e - A
        if hu and hd: return 0
        if hu: return side
        if hd: return -side
    return 0
def plans(b, sigs, A, kinds, runner):
    """cyclePlans: 같은 종류는 앞 계획이 끝난 봉까지 새로 안 셈"""
    busy = {}; out = []
    for (i, kind, side) in sigs:
        if kind not in kinds or i <= busy.get(kind, -1) or not (A[i] and A[i] > 0): continue
        r = runner(i, side)
        busy[kind] = r['end'] if r else 10 ** 12
        if r: out.append((r, i, side))
    return out

# ---------- 채점 ----------
NAMES = ("아무 때나", "B 지금 진입", "B 느슨 진입", "B 느슨 준비에 바로", "C 아무 때나+추가없음", "C 아무 때나+신호추가",
         "C 지금 진입+추가없음", "C 지금 진입+신호추가", "C 느슨 진입+신호추가")
def score(b, daily, t_from, tail=102, rand_from=900):
    A = atr(b); R = rsi(b); V = vma20(b); reg = regime_fn(daily); last = len(b) - 1 - tail
    ok = lambda i: b[i]['t'] >= t_from and i <= last
    sc, _, _ = signals(b, A, R, V, CUR)
    sl, pL, pS = signals(b, A, R, V, LOOSE)
    add = lambda s: pL if s > 0 else pS
    R_atr = lambda i, s: run_atr(b, i, s, A[i]); R_sig = lambda i, s: run_sig(b, i, s, A[i], add(s)); R_none = lambda i, s: run_none(b, i, s, A[i])
    g = {}
    def put(name, items):
        for (r, i, s) in items:
            if ok(i): g.setdefault((name, reg(b[i]['t']), s), []).append(r)
    put("B 지금 진입", plans(b, sc, A, {"inL", "inS"}, R_atr))
    put("B 느슨 진입", plans(b, sl, A, {"inL", "inS"}, R_atr))
    put("B 느슨 준비에 바로", plans(b, sl, A, {"prepL", "prepS"}, R_atr))
    put("C 지금 진입+추가없음", plans(b, sc, A, {"inL", "inS"}, R_none))
    put("C 지금 진입+신호추가", plans(b, sc, A, {"inL", "inS"}, R_sig))
    put("C 느슨 진입+신호추가", plans(b, sl, A, {"inL", "inS"}, R_sig))
    for i in range(rand_from, last + 1, 37):
        if ok(i) and A[i]:
            for s in (1, -1):
                for nm, fn in (("아무 때나", R_atr), ("C 아무 때나+신호추가", R_sig), ("C 아무 때나+추가없음", R_none)):
                    r = fn(i, s)
                    if r: g.setdefault((nm, reg(b[i]['t']), s), []).append(r)
    h = {}
    def hput(name, sigs, kinds):
        for (i, kind, s) in sigs:
            if kind in kinds and ok(i) and A[i]:
                v = first1(b, i, s, A[i])
                if v: h.setdefault((name, reg(b[i]['t']), s), []).append(v > 0)
    hput("B 지금 진입", sc, {"inL", "inS"}); hput("B 느슨 진입", sl, {"inL", "inS"}); hput("B 느슨 준비에 바로", sl, {"prepL", "prepS"})
    for i in range(rand_from, last + 1, 4):
        if ok(i) and A[i]:
            for s in (1, -1):
                v = first1(b, i, s, A[i])
                if v: h.setdefault(("아무 때나", reg(b[i]['t']), s), []).append(v > 0)
    days = (b[last]['t'] - t_from) / 86400
    cnt = {}
    for nm, sg in (("지금", sc), ("느슨", sl)):
        for (i, kind, s) in sg:
            if ok(i): cnt[(nm, kind)] = cnt.get((nm, kind), 0) + 1
    # 짝 비교 + B 표준오차
    pair = {}
    for (i, kind, s) in sc:
        if kind in ("inL", "inS") and ok(i) and A[i]:
            ra, rs, rn = R_atr(i, s), R_sig(i, s), R_none(i, s)
            if ra and rs and rn: pair.setdefault((reg(b[i]['t']), s), []).append((ra['res'], rs['res'], rn['res']))
    return g, h, cnt, days, pair

def stats(rs):
    n = len(rs)
    if not n: return None
    return dict(n=n, avg=sum(r['res'] for r in rs) / n, net=sum(r['net'] for r in rs) / n, win=100 * sum(r['res'] > 0 for r in rs) / n,
                sl=sum(r['why'] == "sl" for r in rs), fills=sum(r['n'] for r in rs) / n, unit=sum(r['res'] for r in rs) / sum(r['n'] for r in rs))
def ms(xs):
    n = len(xs); m = sum(xs) / n
    return m, (math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1)) / math.sqrt(n) if n > 1 else 0), n
def report(title, g, h, cnt, days, pair, regs):
    say(f"\n######## {title} ({days:.0f}일)")
    say("신호 수 (하루당): " + " · ".join(f"{k[0]} {k[1]} {v} ({v / max(days, 1):.1f})" for k, v in sorted(cnt.items())))
    for rg in regs:
        for s in (1, -1):
            base = stats(g.get(("아무 때나", rg, s), []))
            if not base: continue
            say(f"\n== {rg} {'롱' if s > 0 else '숏'}")
            for nm in NAMES:
                st = stats(g.get((nm, rg, s), []))
                if not st: say(f"  {nm:22s} 없음"); continue
                d = "" if nm == "아무 때나" else f" · 차이 {st['avg'] - base['avg']:+.2f}"
                hh = h.get((nm, rg, s)); hs = f" | 1ATR 맞힘 {100 * sum(hh) / len(hh):.0f}% ({len(hh)})" if hh else ""
                say(f"  {nm:22s} {st['n']}번 · 평균 {st['avg']:+.2f}{d} · 수수료뒤 {st['net']:+.2f} · 이김 {st['win']:.0f}% · 손절 {st['sl']} · 칸 {st['fills']:.1f} · 칸당 {st['unit']:+.2f}{hs}")
            v = pair.get((rg, s))
            if v:
                m1, e1, n = ms([x[1] - x[0] for x in v]); m2, e2, _ = ms([x[2] - x[0] for x in v])
                rr = [r['res'] for r in g.get(("아무 때나", rg, s), [])]
                def bd(nm):
                    xs = [r['res'] for r in g.get((nm, rg, s), [])]
                    if len(xs) < 2 or len(rr) < 2: return "—"
                    ma, ea, na = ms(xs); mr, er, _ = ms(rr); return f"{ma - mr:+.2f} ± {2 * math.sqrt(ea ** 2 + er ** 2):.2f}"
                say(f"  짝 ({n}): 신호추가−ATR추가 {m1:+.2f} ± {2 * e1:.2f} · 추가없음−ATR추가 {m2:+.2f} ± {2 * e2:.2f} | 아무 때나 대비 지금 진입 {bd('B 지금 진입')} · 느슨 진입 {bd('B 느슨 진입')}")

if __name__ == "__main__":
    ensure()
    daily = load(OUT / "BTC_1d.json")
    b15 = load(OUT / "BTC_15m.json")
    if "check" in sys.argv[1:]:
        g, *_ = score(b15[:82578], daily[:1803], ts("2024-09-10T00:00"))
        for rg in ("bull", "bear", "turn"):
            for s in (1, -1):
                st = stats(g.get(("B 지금 진입", rg, s), []))
                say("확인", rg, "롱 진입" if s > 0 else "숏 진입", st and f"{st['avg']:+.2f} · {st['win']:.0f}% · {st['n']}")
        say("§4 표 1: 강세 롱 +0.20 · 94% · 278 / 숏 +0.01 · 91% · 290, 약세 롱 −0.24 · 88% · 238 / 숏 −0.09 · 91% · 217, 전환 롱 +0.04 · 93% · 71 / 숏 −0.08 · 91% · 53")
        sys.exit()
    reg = regime_fn(daily)
    say("일봉 종가: " + " · ".join(f"{datetime.fromtimestamp(d['t'], timezone.utc):%m-%d} {d['c']:.0f}" for d in daily if d['t'] in (ts("2026-10-02T00:00"), ts("2026-11-04T00:00"), ts("2026-11-12T00:00"), ts("2026-12-14T00:00"))))
    report("15분봉 2024-09-10 ~ 2026-12-15 장세별", *score(b15, daily, ts("2024-09-10T00:00")), ("bull", "bear", "turn"))
    report("15분봉 이번 약세 2026-11-18 ~", *score(b15, daily, ts("2026-11-18T00:00")), ("bear",))
    for nm in ("bull", "bear"):
        m = load(OUT / f"BTC_1m_{nm}.json")
        report(f"1분봉 {nm} {datetime.fromtimestamp(m[0]['t'], timezone.utc):%m-%d} ~ {datetime.fromtimestamp(m[-1]['t'], timezone.utc):%m-%d}", *score(m, daily, m[300]['t'], rand_from=300), ("bull", "bear", "turn"))
    (OUT / "result.txt").write_text("\n".join(LINES), encoding="utf-8")
