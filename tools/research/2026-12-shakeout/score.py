# 개미 털기 지표 채점 (2026-12-13) — 규칙은 RULES.md (결과 보기 전에 정함)
# 실행: python score.py   (fetch.py 다음, 저장소의 tools/research/2026-12-shakeout/ 에서)
# 결과: 화면 + tools/research/_data/shakeout/result.txt
import json, os, statistics as st
from datetime import date, timedelta

DATA = os.path.join(os.path.dirname(__file__), "..", "_data", "shakeout")
OUT_LINES = []
NBER = [("1990-07-01", "1991-03-31"), ("2001-03-01", "2001-11-30"), ("2007-12-01", "2009-06-30"), ("2020-02-01", "2020-04-30")]
WMA = (50, 100, 150, 200)


def say(*a):
    s = " ".join(str(x) for x in a)
    print(s)
    OUT_LINES.append(s)


def load(name):
    with open(os.path.join(DATA, name + ".json"), encoding="utf-8") as f:
        return json.load(f)


def weeks_of(rows):
    """월요일 시작 주: [{key, i0, i1, close, low, high}], 일봉 i → 주 번호"""
    wk, idx = [], []
    for i, r in enumerate(rows):
        d = date.fromisoformat(r[0])
        key = (d - timedelta(days=d.weekday())).isoformat()
        if not wk or wk[-1]["key"] != key:
            wk.append({"key": key, "i0": i, "i1": i, "close": r[4], "low": r[3], "high": r[2]})
        else:
            w = wk[-1]
            w["i1"], w["close"], w["low"], w["high"] = i, r[4], min(w["low"], r[3]), max(w["high"], r[2])
        idx.append(len(wk) - 1)
    return wk, idx


def sma(vals, n):
    out, s = [None] * len(vals), 0.0
    for i, v in enumerate(vals):
        s += v
        if i >= n:
            s -= vals[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out


def zigzag(closes, th):
    """종가 지그재그: [(i, 'H'|'L')], 마지막 진행 중 방향과 극값"""
    piv, trend, ext = [(0, "L")], "up", 0
    for i, c in enumerate(closes):
        if trend == "up":
            if c > closes[ext]:
                ext = i
            elif c <= closes[ext] * (1 - th):
                piv.append((ext, "H")); trend, ext = "down", i
        else:
            if c < closes[ext]:
                ext = i
            elif c >= closes[ext] * (1 + th):
                piv.append((ext, "L")); trend, ext = "up", i
    return piv, trend, ext


def value_at(series, d):
    """series = [(날짜, 값)] 정렬, d 이전 마지막 값"""
    lo, hi, ans = 0, len(series) - 1, None
    while lo <= hi:
        m = (lo + hi) // 2
        if series[m][0] <= d:
            ans, lo = series[m][1], m + 1
        else:
            hi = m - 1
    return ans


def minus_days(d, n):
    return (date.fromisoformat(d) - timedelta(days=n)).isoformat()


def pct(x, digits=0):
    return "—" if x is None else f"{x * 100:+.{digits}f}%"


# ───────────────────────── 채점 1 ─────────────────────────
def test1():
    nd = load("NDX")
    irx = [(r[0], r[4]) for r in load("IRX")]
    tnx = [(r[0], r[4]) for r in load("TNX")]
    closes = [r[4] for r in nd]
    wk, widx = weeks_of(nd)
    wc = [w["close"] for w in wk]
    mas = {n: sma(wc, n) for n in WMA}
    piv, trend, ext = zigzag(closes, 0.20)
    piv7, trend7, ext7 = zigzag(closes, 0.07)
    lows7 = [i for i, t in piv7 if t == "L"] + ([ext7] if trend7 == "down" else [])

    bears = []
    for (a, ta), (b, tb) in zip(piv, piv[1:]):
        if ta == "H" and tb == "L":
            bears.append((a, b, False))
    if trend == "down":
        bears.append((piv[-1][0], ext, True))

    say("━━ 채점 1: 나스닥100 하락장(20 % 이상) 바닥과 주봉선 ━━")
    say("바닥 % = 바닥 주 최저가가 그 주 주봉선보다 몇 % 아래(−)/위(+)인지. 선이 없던 때는 —")
    rows = []
    for a, b, live in bears:
        da, db = nd[a][0], nd[b][0]
        wa, wb = widx[a], widx[b]
        low = wk[wb]["low"]
        dist = {n: (low / mas[n][wb] - 1 if mas[n][wb] else None) for n in WMA}
        have = {n: d for n, d in dist.items() if d is not None}
        near = min(have, key=lambda n: abs(have[n])) if have else None
        broken = [n for n in WMA if any(mas[n][w] and wk[w]["close"] < mas[n][w] for w in range(wa, wb + 1))]
        first100 = next((w for w in range(wa, wb + 1) if mas[100][w] and wk[w]["close"] < mas[100][w]), None)
        more = fwd26 = fwd52 = None
        if first100 is not None:
            more = closes[b] / wk[first100]["close"] - 1
            if first100 + 26 < len(wk):
                fwd26 = wk[first100 + 26]["close"] / wk[first100]["close"] - 1
            if first100 + 52 < len(wk):
                fwd52 = wk[first100 + 52]["close"] / wk[first100]["close"] - 1
        lo_i, hi_i = max(0, b - 189), min(len(nd) - 1, b + 126)
        n_bottom = sum(1 for i in lows7 if lo_i <= i <= hi_i and closes[i] <= closes[b] * 1.06)
        ir_pre = value_at(irx, da) - value_at(irx, minus_days(da, 365))
        ir_dn = value_at(irx, db) - value_at(irx, da)
        tn_pre = value_at(tnx, da) - value_at(tnx, minus_days(da, 365))
        tn_dn = value_at(tnx, db) - value_at(tnx, da)
        rec = any(not (db < s or da > e) for s, e in NBER)
        rows.append(dict(da=da, db=db, live=live, drop=closes[b] / closes[a] - 1, wks=wb - wa, dist=dist, near=near,
                         broken=broken, first100=wk[first100]["key"] if first100 is not None else None, more=more,
                         fwd26=fwd26, fwd52=fwd52, nb=n_bottom, ir=value_at(irx, da), ir_pre=ir_pre, ir_dn=ir_dn,
                         tn_pre=tn_pre, tn_dn=tn_dn, rec=rec))
    for r in rows:
        tag = " (진행 중, 바닥 미정)" if r["live"] else ""
        say(f"\n▶ {r['da']} → {r['db']}{tag}  낙폭 {pct(r['drop'])} · {r['wks']}주")
        say("  바닥 위치: " + " · ".join(f"{n}주 {pct(r['dist'][n])}" for n in WMA) + f"  → 가장 가까운 선 {r['near']}주")
        say(f"  주봉 종가로 뚫은 선: {', '.join(str(n) for n in r['broken']) or '없음'}")
        if r["first100"]:
            say(f"  100주선 첫 종가 이탈 주 {r['first100']} → 바닥까지 더 {pct(r['more'])} · 그 주에 샀으면 26주 뒤 {pct(r['fwd26'])}, 52주 뒤 {pct(r['fwd52'])}")
        else:
            say("  100주선 종가 이탈 없음")
        say(f"  바닥 횟수(최저 종가 6 % 안 저점): {r['nb']}")
        say(f"  금리: 3개월 국채 고점 때 {r['ir']:.2f}% (그 전 1년 {r['ir_pre']:+.2f}%p, 하락 중 {r['ir_dn']:+.2f}%p) · "
            f"10년 국채 전 1년 {r['tn_pre']:+.2f}%p, 하락 중 {r['tn_dn']:+.2f}%p · 경기침체 {'겹침' if r['rec'] else '없음'}")

    # 지금
    i = len(nd) - 1
    w = widx[i]
    prev = w - 1  # 지난주까지 끝난 주의 선 (이번 주는 진행 중)
    ath_i = max(range(len(closes)), key=lambda k: closes[k])
    say(f"\n▶ 지금 {nd[i][0]}  종가 {closes[i]:,.0f} · 최고 종가 {nd[ath_i][0]} {closes[ath_i]:,.0f}에서 {pct(closes[i] / closes[ath_i] - 1, 1)}")
    say("  지난주 주봉선 대비: " + " · ".join(f"{n}주 {mas[n][prev]:,.0f} ({pct(closes[i] / mas[n][prev] - 1, 1)})" for n in WMA))
    last_low = max((k for k in lows7 if k <= i), default=None)
    say(f"  지그재그 20 % 방향: {'하락 중' if trend == 'down' else '상승 쪽'} · 마지막 7 % 저점 {nd[last_low][0]} {closes[last_low]:,.0f}")
    qq = load("QQQ")
    say(f"  (QQQ {qq[-1][0]} 종가 {qq[-1][4]:.2f})")
    return rows


# ───────────────────────── 채점 2 ─────────────────────────
def levels(rows):
    closes = [r[4] for r in rows]
    n = len(rows)
    out = {}
    d200 = [None] * n
    s = 0.0
    for i in range(n):
        if i >= 200:
            d200[i] = s / 200
        s += closes[i]
        if i >= 200:
            s -= closes[i - 200]
    out["일봉200"] = d200
    wk, widx = weeks_of(rows)
    wc = [w["close"] for w in wk]
    for m in WMA:
        ma = sma(wc, m)
        out[f"주봉{m}"] = [ma[widx[i] - 1] if widx[i] >= 1 else None for i in range(n)]
    return out


def events(rows, L, side):
    """side +1 롱(개미 털기) / -1 숏(상단 휩쏘)"""
    n = len(rows)
    c = [r[4] for r in rows]
    hi = [r[2] for r in rows]
    lo = [r[3] for r in rows]
    v = [r[5] for r in rows]
    ev, real, pending, last_b = [], 0, 0, -10 ** 9
    above = (lambda k: c[k] > L[k]) if side > 0 else (lambda k: c[k] < L[k])
    for b in range(25, n):
        if any(L[j] is None for j in range(b - 5, b + 1)):
            continue
        if not all(above(j) for j in range(b - 5, b)):
            continue
        if b - last_b < 10:
            continue
        if side > 0:
            brk = lo[b] < L[b] * 0.99 or c[b] < L[b]
        else:
            brk = hi[b] > L[b] * 1.01 or c[b] > L[b]
        if not brk:
            continue
        last_b = b
        r = None
        for k in range(b, min(b + 4, n)):
            if L[k] is None:
                break
            if above(k):
                r = k
                break
        if r is None:
            if b + 3 < n:
                real += 1
            else:
                pending += 1
            continue
        if r + 10 >= n:
            pending += 1
            continue
        e = c[r]
        r5, r10 = side * (c[r + 5] / e - 1), side * (c[r + 10] / e - 1)
        if side > 0:
            ext = min(lo[b:r + 1]); stop = any(lo[k] < ext for k in range(r + 1, r + 11))
        else:
            ext = max(hi[b:r + 1]); stop = any(hi[k] > ext for k in range(r + 1, r + 11))
        avg = sum(v[b - 20:b]) / 20
        ev.append(dict(d=rows[r][0], r5=r5, r10=r10, stop=stop, vol=avg > 0 and v[r] >= avg))
    return ev, real, pending


def base(rows, L, side, kind):
    c = [r[4] for r in rows]
    out = []
    for i in range(len(rows) - 10):
        if L[i] is None:
            continue
        x = c[i] / L[i]
        if kind == "B1" and not (x > 1 if side > 0 else x < 1):
            continue
        if kind == "B2" and not ((1 < x <= 1.03) if side > 0 else (0.97 <= x < 1)):
            continue
        out.append(dict(r5=side * (c[i + 5] / c[i] - 1), r10=side * (c[i + 10] / c[i] - 1)))
    return out


def summ(xs):
    if not xs:
        return dict(n=0)
    w5 = sum(1 for x in xs if x["r5"] > 0) / len(xs)
    w10 = sum(1 for x in xs if x["r10"] > 0) / len(xs)
    return dict(n=len(xs), w5=w5, m5=st.mean(x["r5"] for x in xs), w10=w10, m10=st.mean(x["r10"] for x in xs),
                md10=st.median(x["r10"] for x in xs))


def line(name, s, extra=""):
    if not s["n"]:
        return f"  {name:<14} 0개"
    return (f"  {name:<14} {s['n']:>5}개 · 5일 이김 {s['w5'] * 100:4.0f}% 평균 {s['m5'] * 100:+5.2f}% · "
            f"10일 이김 {s['w10'] * 100:4.0f}% 평균 {s['m10'] * 100:+5.2f}% (중간 {s['md10'] * 100:+5.2f}%){extra}")


def test2():
    say("\n━━ 채점 2: 개미 털기 롱 · 상단 휩쏘 숏 (복귀 날 종가 진입) ━━")
    verdict = {}
    for asset, start in (("QQQ", None), ("NDX", None)):
        rows = load(asset)
        Ls = levels(rows)
        for side, sname in ((1, "개미 털기 롱"), (-1, "상단 휩쏘 숏")):
            say(f"\n■ {asset} {rows[0][0][:4]}~ · {sname}")
            pool_e, pool_b0, pool_b1, pool_b2 = [], [], [], []
            for lname, L in Ls.items():
                ev, real, pend = events(rows, L, side)
                b0, b1, b2 = base(rows, L, side, "B0"), base(rows, L, side, "B1"), base(rows, L, side, "B2")
                pool_e += ev; pool_b0 += b0; pool_b1 += b1; pool_b2 += b2
                s = summ(ev)
                stop = (f" · 털린 {'저점' if side > 0 else '고점'} 깨짐 {sum(e['stop'] for e in ev) / len(ev) * 100:.0f}%" if ev else "")
                say(line(lname, s, stop) + f" · 복귀 못함(진짜 이탈) {real}개")
                if asset == "QQQ":
                    sv = summ([e for e in ev if e["vol"]])
                    say(line("  └거래량판", sv))
            se, s0, s1, s2 = summ(pool_e), summ(pool_b0), summ(pool_b1), summ(pool_b2)
            say("  ── 선 5개 합침")
            say(line("신호", se))
            if asset == "QQQ":
                say(line("신호(거래량판)", summ([e for e in pool_e if e["vol"]])))
            say(line("B0 아무 날", s0))
            say(line("B1 선 " + ("위" if side > 0 else "아래"), s1))
            say(line("B2 선 바로 " + ("위" if side > 0 else "아래"), s2))
            ok = se["n"] and se["w10"] >= s2["w10"] + 0.05 and se["m10"] > s2["m10"]
            verdict.setdefault(sname, []).append(bool(ok))
            say(f"  → B2보다 10일 이김 {(se['w10'] - s2['w10']) * 100:+.1f}%p, 평균 {(se['m10'] - s2['m10']) * 100:+.2f}%p")
            if side > 0:
                say("  최근 신호: " + ", ".join(sorted(e["d"] for e in pool_e)[-8:]))
    say("\n━━ 판정 (QQQ · 나스닥100 둘 다 B2보다 10일 이김 +5%p 이상 + 평균도 높아야 합격) ━━")
    for k, v in verdict.items():
        say(f"  {k}: {'합격' if all(v) else '불합격'} (QQQ {'○' if v[0] else '✕'} · 나스닥100 {'○' if v[1] else '✕'})")


def test1_merged(rows1):
    """결과 본 뒤 더함 (규칙 밖): 20 % 지그재그가 한 하락장을 반등마다 자른 것을 묶어 본다.
    다음 토막의 바닥이 더 낮으면 같은 하락장으로 묶는다 (고점은 첫 토막, 바닥은 마지막 토막)."""
    nd = load("NDX")
    closes = [r[4] for r in nd]
    irx = [(r[0], r[4]) for r in load("IRX")]
    tnx = [(r[0], r[4]) for r in load("TNX")]
    piv7, trend7, ext7 = zigzag(closes, 0.07)
    lows7 = [i for i, t in piv7 if t == "L"] + ([ext7] if trend7 == "down" else [])
    di = {r[0]: i for i, r in enumerate(nd)}
    groups = []
    for r in rows1:
        if groups and closes[di[r["db"]]] < closes[di[groups[-1][-1]["db"]]] and closes[di[r["da"]]] < closes[di[groups[-1][0]["da"]]]:
            groups[-1].append(r)
        else:
            groups.append([r])
    say("\n━━ (결과 본 뒤 더함) 큰 하락장으로 묶어 보기 — 바닥이 계속 낮아진 토막은 한 하락장 ━━")
    for g in groups:
        a, z = g[0], g[-1]
        b = di[z["db"]]
        lo_i, hi_i = max(0, b - 189), min(len(nd) - 1, b + 126)
        bots = [nd[i][0] for i in lows7 if lo_i <= i <= hi_i and closes[i] <= closes[b] * 1.06]
        say(f"▶ {a['da']} → {z['db']}  낙폭 {pct(closes[b] / closes[di[a['da']]] - 1)} · 토막 {len(g)}개 · "
            f"바닥 위치 " + " · ".join(f"{n}주 {pct(z['dist'][n])}" for n in WMA) + f" · 가까운 선 {z['near']}주")
        say(f"   바닥으로 센 날: {', '.join(bots)}")
    last = nd[-1][0]
    say(f"\n지금 금리 ({last}): 3개월 국채 {value_at(irx, last):.2f}% (1년 전보다 {value_at(irx, last) - value_at(irx, minus_days(last, 365)):+.2f}%p) · "
        f"10년 국채 {value_at(tnx, last):.2f}% (1년 전보다 {value_at(tnx, last) - value_at(tnx, minus_days(last, 365)):+.2f}%p)")
    hi = max(range(len(closes)), key=lambda k: closes[k])
    say(f"최고 종가 날({nd[hi][0]}) 기준 1년 변화: 3개월 {value_at(irx, nd[hi][0]) - value_at(irx, minus_days(nd[hi][0], 365)):+.2f}%p · "
        f"10년 {value_at(tnx, nd[hi][0]) - value_at(tnx, minus_days(nd[hi][0], 365)):+.2f}%p · 고점 뒤 지금까지: 3개월 "
        f"{value_at(irx, last) - value_at(irx, nd[hi][0]):+.2f}%p · 10년 {value_at(tnx, last) - value_at(tnx, nd[hi][0]):+.2f}%p")


if __name__ == "__main__":
    test1_merged(test1())
    test2()
    with open(os.path.join(DATA, "result.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(OUT_LINES) + "\n")
