# 분위기 카드 사건 모으기 (2026-12-09): 큰 날 뽑기 → 붙은 날끼리 묶기
# 입력: fetch.py가 받은 _data/mood/*.json   출력: _data/mood/episodes.txt (사람이 읽는 목록) · episodes.json
# 기준 (사용자와 정한 값, 2026-12-09):
#   기본 4종목 = 고정 %: 하루 종가 변화 · 하루 고가~저가 폭(꼬리) · 5일 누적 (처음 넘은 날만)
#   추가 종목 = 평소(앞 60일 하루 변화의 표준편차)의 3배 이상 + 바닥값 (조용한 때 잔잔한 날이 걸리지 않게, 내가 정한 값)
#   붙은 날 묶기: 앞 사건의 마지막 날에서 3일 안이면 같은 묶음 (주말을 건너도 이어지게)
import json, os, statistics
from datetime import date

D = os.path.join(os.path.dirname(__file__), "..", "_data", "mood")
FROM = "2018-01-01"
CORE = {  # 하루 %, 꼬리 %, 5일 %
    "BTC": (8, 12, 20), "QQQ": (3, 4.5, 7), "SPY": (2.5, 3.5, 6), "SOXX": (5, 7, 12),
}
EXTRA = {  # 바닥값 (% · US10Y만 %p)
    "ETH": 10, "KRE": 4, "BRENT": 5, "GOLD": 2.5, "US10Y": 0.15, "DXY": 1, "USDJPY": 1.5, "VIX": 25, "KOSPI": 3,
}
GAP = 3


def load(n):
    with open(os.path.join(D, f"{n}.json"), encoding="utf-8") as f:
        return json.load(f)


def days(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


flags = []  # (날짜, 종목, 종류, 값)
for n, (dp, rp, fp) in CORE.items():
    rows = load(n)
    for i in range(5, len(rows)):
        d, o, h, l, c = rows[i]
        if d < FROM:
            continue
        pc = rows[i - 1][4]
        ch = (c / pc - 1) * 100
        rg = (h - l) / pc * 100
        f5 = (c / rows[i - 5][4] - 1) * 100
        f5p = (rows[i - 1][4] / rows[i - 6][4] - 1) * 100 if i >= 6 else 0
        if abs(ch) >= dp:
            flags.append((d, n, "d", ch))
        elif rg >= rp:
            flags.append((d, n, "r", ch, rg))
        if abs(f5) >= fp and not abs(f5p) >= fp:
            flags.append((d, n, "5", f5))

for n, floor in EXTRA.items():
    rows = load(n)
    pts = n == "US10Y"
    chs = []
    for i in range(1, len(rows)):
        d, c, pc = rows[i][0], rows[i][4], rows[i - 1][4]
        ch = (c - pc) if pts else (c / pc - 1) * 100
        if d >= FROM and len(chs) >= 60:
            sd = statistics.pstdev(chs[-60:])
            if abs(ch) >= max(3 * sd, floor):
                flags.append((d, n, "x", ch, abs(ch) / sd if sd else 0))
        chs.append(ch)

flags.sort()
eps = []
for fl in flags:
    if eps and days(eps[-1]["end"], fl[0]) <= GAP:
        e = eps[-1]
        e["end"] = max(e["end"], fl[0])
        e["flags"].append(fl)
    else:
        eps.append({"start": fl[0], "end": fl[0], "flags": [fl]})


def fmt(fl):
    d, n, k = fl[0], fl[1], fl[2]
    md = d[5:]
    if k == "d":
        return f"{n} {fl[3]:+.1f}%({md})"
    if k == "r":
        return f"{n} 꼬리{fl[4]:.0f}%/{fl[3]:+.1f}%({md})"
    if k == "5":
        return f"{n} 5일{fl[3]:+.0f}%({md})"
    unit = "%p" if n == "US10Y" else "%"
    return f"{n} {fl[3]:+.{2 if n == 'US10Y' else 1}f}{unit}({md})"


def strength(fl):
    n, k = fl[1], fl[2]
    if k == "x":
        return fl[4] / 3
    base = CORE[n][{"d": 0, "r": 1, "5": 2}[k]]
    v = fl[4] if k == "r" else abs(fl[3])
    return v / base


lines = []
for i, e in enumerate(eps, 1):
    best = {}
    for fl in e["flags"]:
        key = (fl[1], fl[2] == "5")
        if key not in best or strength(fl) > strength(best[key]):
            best[key] = fl
    order = ["BTC", "ETH", "QQQ", "SPY", "SOXX", "KRE", "VIX", "US10Y", "DXY", "USDJPY", "BRENT", "GOLD", "KOSPI"]
    parts = sorted(best.values(), key=lambda f: (order.index(f[1]), f[2] == "5"))
    span = e["start"] if e["start"] == e["end"] else f"{e['start']}~{e['end'][5:]}"
    lines.append(f"E{i:03d} {span} [{len(e['flags'])}] " + " · ".join(fmt(f) for f in parts))
    e["id"] = f"E{i:03d}"

with open(os.path.join(D, "episodes.txt"), "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")
with open(os.path.join(D, "episodes.json"), "w", encoding="utf-8") as f:
    json.dump(eps, f, ensure_ascii=False)

by_year = {}
for e in eps:
    by_year[e["start"][:4]] = by_year.get(e["start"][:4], 0) + 1
sys.stdout.reconfigure(encoding="utf-8"); print("큰 날", len(flags), "· 묶음", len(eps), "·", by_year)
