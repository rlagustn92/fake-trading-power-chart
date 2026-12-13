# 단타 변곡점 채점 (2026-12-13) — 규칙은 RULES.md 채점 3 · 4 (결과 보기 전에 정함)
# 실행: python inflect.py   (export_db.py 다음) → 화면 + tools/research/_data/shakeout/inflect.txt
import collections, json, math, os

DATA = os.path.join(os.path.dirname(__file__), "..", "_data", "shakeout")
RTH0, RTH1 = 570, 960          # 09:30 ~ 16:00 (뉴욕 하루 중 분)
COST = 0.02                    # 왕복 비용 (달러)
MAIN = ("VAL", "POC", "VAH")
OUT = []


def say(*a):
    s = " ".join(str(x) for x in a)
    print(s)
    OUT.append(s)


def half(d):
    return 0 if d < "2021-01-01" else 1


# ───────── 봉 준비 ─────────
def load_sessions():
    rows = json.load(open(os.path.join(DATA, "QQQ_5m.json"), encoding="utf-8"))
    by = collections.OrderedDict()
    for t, d, m, o, h, l, c, v in rows:
        by.setdefault(d, []).append((m, o, h, l, c, v))
    ses = []
    for d, bars in by.items():
        rth = [b for b in bars if RTH0 <= b[0] < RTH1]
        if len(rth) < 30:
            continue
        b15 = collections.OrderedDict()
        for m, o, h, l, c, v in rth:
            k = (m - RTH0) // 15
            if k not in b15:
                b15[k] = [k * 15 + RTH0, o, h, l, c, v]
            else:
                x = b15[k]
                x[2], x[3], x[4], x[5] = max(x[2], h), min(x[3], l), c, x[5] + v
        ses.append(dict(d=d, all=bars, rth=rth, tf={"5m": rth, "15m": [tuple(x) for x in b15.values()]}))
    return ses


def profile(bars, ref):
    step = ref * 0.0005
    vol = collections.defaultdict(float)
    for b in bars:
        h, l, v = b[2], b[3], b[5]
        if v <= 0:
            continue
        a, z = math.floor(l / step), math.floor(h / step)
        share = v / (z - a + 1)
        for k in range(a, z + 1):
            vol[k] += share
    if not vol:
        return None
    poc = max(vol, key=vol.get)
    kmin, kmax, total = min(vol), max(vol), sum(vol.values())
    lo = hi = poc
    acc = vol[poc]
    while acc < 0.7 * total and not (lo <= kmin and hi >= kmax):
        up, dn = vol.get(hi + 1, 0.0), vol.get(lo - 1, 0.0)
        if hi < kmax and (up >= dn or lo <= kmin):
            hi += 1; acc += up
        else:
            lo -= 1; acc += dn
    return {"POC": (poc + 0.5) * step, "VAL": lo * step, "VAH": (hi + 1) * step}


def add_levels(ses):
    for k in range(5, len(ses)):
        p, cur = ses[k - 1], ses[k]
        ref = p["rth"][-1][4]
        L = {}
        r1 = profile(p["rth"], ref)
        if r1:
            L["rth1"] = r1
        L["ext"] = {"PDH": max(b[2] for b in p["rth"]), "PDL": min(b[3] for b in p["rth"])}
        r5 = profile([b for s in ses[k - 5:k] for b in s["rth"]], ref)
        if r5:
            L["rth5"] = r5
        win = [b for b in p["all"] if b[0] >= 240] + [b for b in cur["all"] if b[0] < RTH0]
        h23 = profile(win, ref)
        if h23:
            L["h23"] = h23
        cur["L"] = L


def add_atr(ses, tf):
    trs = collections.deque(maxlen=14)
    for s in ses:
        bars = s["tf"][tf]
        atr = []
        for j, b in enumerate(bars):
            atr.append(sum(trs) / 14 if len(trs) == 14 else None)
            h, l = b[2], b[3]
            tr = h - l if j == 0 else max(h - l, abs(h - bars[j - 1][4]), abs(l - bars[j - 1][4]))
            trs.append(tr)
        s.setdefault("atr", {})[tf] = atr


# ───────── 결과 계산 ─────────
def resolve(bars, start, entry, atr, side):
    tgt, stp = entry + side * atr, entry - side * atr
    for j in range(start, len(bars)):
        o, h, l = bars[j][1], bars[j][2], bars[j][3]
        if side > 0:
            if o <= stp: return "L", o - entry
            if o >= tgt: return "W", o - entry
            if l <= stp: return "L", stp - entry
            if h >= tgt: return "W", tgt - entry
        else:
            if o >= stp: return "L", entry - o
            if o <= tgt: return "W", entry - o
            if h >= stp: return "L", entry - stp
            if l <= tgt: return "W", entry - tgt
    return "T", side * (bars[-1][4] - entry)


def baseline(ses, tf):
    """같은 시각 비교: [half][side][slot] = [이김, 짐, 마감, R합, 수]"""
    B = {h: {s: collections.defaultdict(lambda: [0, 0, 0, 0.0, 0]) for s in (1, -1)} for h in (0, 1)}
    for s in ses:
        if "L" not in s:
            continue
        bars, atr, hf = s["tf"][tf], s["atr"][tf], half(s["d"])
        for i in range(1, len(bars)):
            a = atr[i]
            if not a:
                continue
            for side in (1, -1):
                kind, pnl = resolve(bars, i + 1, bars[i][4], a, side)
                x = B[hf][side][i]
                x[0 if kind == "W" else 1 if kind == "L" else 2] += 1
                x[3] += (pnl - COST) / a
                x[4] += 1
    return B


def events(ses, tf):
    """[(set, level, side, entry)] → [(R, kind, slot, half)] 와 E2 뚫림 수"""
    E = collections.defaultdict(list)
    brk = collections.Counter()
    for s in ses:
        if "L" not in s:
            continue
        bars, atr, hf = s["tf"][tf], s["atr"][tf], half(s["d"])
        for set_, lv in s["L"].items():
            for name, L in lv.items():
                for side in (1, -1):
                    i = next((j for j in range(1, len(bars)) if
                              ((bars[j - 1][4] > L and bars[j][3] <= L) if side > 0 else
                               (bars[j - 1][4] < L and bars[j][2] >= L))), None)
                    if i is None or not atr[i]:
                        continue
                    a = atr[i]
                    # E1 지정가
                    o, h, l = bars[i][1], bars[i][2], bars[i][3]
                    fill = min(o, L) if side > 0 else max(o, L)
                    if (side > 0 and l <= fill - a) or (side < 0 and h >= fill + a):
                        kind, pnl = "L", -a
                    else:
                        kind, pnl = resolve(bars, i + 1, fill, a, side)
                    E[(set_, name, side, "E1")].append(((pnl - COST) / a, kind, i, hf))
                    # E2 되튐 확인
                    k = next((j for j in range(i, min(i + 4, len(bars))) if
                              (bars[j][4] > L if side > 0 else bars[j][4] < L)), None)
                    if k is None:
                        brk[(set_, name, side)] += 1
                        continue
                    kind, pnl = resolve(bars, k + 1, bars[k][4], a, side)
                    E[(set_, name, side, "E2")].append(((pnl - COST) / a, kind, k, hf))
    return E, brk


def summ(recs, B, halves=(0, 1)):
    recs = [r for r in recs if r[3] in halves]
    if not recs:
        return None
    w = sum(1 for r in recs if r[1] == "W")
    lo = sum(1 for r in recs if r[1] == "L")
    tmo = len(recs) - w - lo
    bw, br = [], []
    for R, kind, slot, hf in recs:
        x = B[hf][SIDE][slot]
        if x[0] + x[1]:
            bw.append(x[0] / (x[0] + x[1]))
        if x[4]:
            br.append(x[3] / x[4])
    return dict(n=len(recs), win=w / (w + lo) if w + lo else 0, tmo=tmo / len(recs), R=sum(r[0] for r in recs) / len(recs),
                bwin=sum(bw) / len(bw) if bw else 0, bR=sum(br) / len(br) if br else 0)


def fmt(name, s, extra=""):
    if not s:
        return f"  {name:<10} 0개"
    return (f"  {name:<10} {s['n']:>6}번 · 이김 {s['win'] * 100:4.1f}% (비교 {s['bwin'] * 100:4.1f}%) · "
            f"평균 {s['R']:+.3f}R (비교 {s['bR']:+.3f}R) · 마감 정리 {s['tmo'] * 100:3.0f}%{extra}")


def passes(s):
    return s and s["win"] >= s["bwin"] + 0.05 and s["R"] > 0 and s["R"] > s["bR"]


SIDE = 1


def main():
    global SIDE
    ses = load_sessions()
    add_levels(ses)
    say(f"QQQ 정규장 {len(ses)}일 ({ses[0]['d']} ~ {ses[-1]['d']}), 선은 6번째 날부터")
    verdict, c4 = [], {}
    for tf in ("15m", "5m"):
        add_atr(ses, tf)
        B = baseline(ses, tf)
        E, brk = events(ses, tf)
        for side, sname in ((1, "롱 (지지에서 되튐)"), (-1, "숏 (저항에서 꺾임)")):
            SIDE = side
            for ent, ename in (("E1", "지정가"), ("E2", "되튐 확인")):
                say(f"\n■ {tf} · {sname} · {ename}")
                for set_, names, label in (("rth1", MAIN, "전날 정규장"), ("ext", ("PDL", "PDH"), "전날 고저"),
                                           ("rth5", MAIN, "5일 정규장"), ("h23", MAIN, "23시간")):
                    for nm in names:
                        recs = E[(set_, nm, side, ent)]
                        extra = f" · 뚫림 {brk[(set_, nm, side)]}" if ent == "E2" else ""
                        say(fmt(f"{label[:5]} {nm}", summ(recs, B), extra))
                pool = [r for nm in MAIN for r in E[("rth1", nm, side, ent)]]
                s_all, s0, s1 = summ(pool, B), summ(pool, B, (0,)), summ(pool, B, (1,))
                say("  ── 전날 정규장 선 3개 합침")
                say(fmt("전체", s_all)); say(fmt("2016~20", s0)); say(fmt("2021~26", s1))
                ok = passes(s_all) and passes(s0) and passes(s1)
                verdict.append((tf, sname, ename, ok))
                if ent == "E2":
                    p23 = [r for nm in MAIN for r in E[("h23", nm, side, ent)]]
                    c4[(tf, side)] = (s_all, summ(p23, B))
    say("\n━━ 채점 3 판정 (같은 시각보다 이김 +5%p, 평균 R > 0 이고 비교보다 큼, 두 기간 모두) ━━")
    for tf, sn, en, ok in verdict:
        say(f"  {tf} · {sn} · {en}: {'합격' if ok else '불합격'}")
    say("\n━━ 채점 4: 정규장 매물대 vs 23시간 매물대 (되튐 확인, 선 3개 합침) ━━")
    rth_better = h23_better = 0
    for (tf, side), (a, b) in c4.items():
        say(f"  {tf} {'롱' if side > 0 else '숏'}: 정규장 이김 {a['win'] * 100:.1f}% · {a['R']:+.3f}R ({a['n']}번) / "
            f"23시간 이김 {b['win'] * 100:.1f}% · {b['R']:+.3f}R ({b['n']}번)")
        if a["win"] >= b["win"] + 0.03 and a["R"] > b["R"]:
            rth_better += 1
        if b["win"] >= a["win"] + 0.03 and b["R"] > a["R"]:
            h23_better += 1
    say("  → " + ("정규장이 낫다" if rth_better >= 3 else "23시간이 낫다" if h23_better >= 3 else "차이 없음")
        + f" (정규장 우위 {rth_better}/4 · 23시간 우위 {h23_better}/4)")
    with open(os.path.join(DATA, "inflect.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(OUT) + "\n")


if __name__ == "__main__":
    main()
