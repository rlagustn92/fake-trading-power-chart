# 분위기 카드 사건 표 CSV → 앱 자료 web/mood/events.js (2026-12-09, 0.62.0)
# 실행: python to_app.py   (저장소의 tools/research/2026-12-mood-events/ 에서. 입력은 git에 있는 CSV라 _data/ 없이도 된다)
# 규칙 (회의 메모 docs/회의/2026-12-09_1623_분위기카드.md §5):
#   - 넣기가 "빼기 후보"인 자동 묶음은 넣지 않는다. 남은 ❓는 제목 뒤에 "(확인 필요)"를 붙인다
#   - 유가(BRENT) · 금(GOLD) · 엔화(USDJPY) · 달러 지수(DXY)는 야후가 장 시작일(전날 저녁)로 날짜를 찍는 때가 많아서
#     (받은 일봉의 요일: 일요일 291 · 금요일 165) 그 움직임 날짜를 하루 늦춘다. 앱은 날짜 D의 일을 D 다음 날부터 보여 주므로,
#     하루 이르게 적힌 날짜로는 아직 안 끝난 장의 움직임이 보일 수 있다. 늦추는 쪽은 하루 늦게 보일 뿐이다
#   - 손 사건(M)이 자동 묶음(E) 기간 안에 있으면 "in"에 그 묶음 번호를 적는다 → 카드에서 한 줄로 합친다 (같은 일을 두 번 안 보이게)
import csv, json, os, re, sys
from datetime import date, timedelta

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(__file__)
ROOT = os.path.join(HERE, "..", "..", "..")
SRC = os.path.join(ROOT, "docs", "회의", "2026-12-09_1623_분위기카드_사건.csv")
OUT = os.path.join(ROOT, "web", "mood", "events.js")
TABLE_END = "2026-12-08"  # 큰 날을 찾아본 마지막 날 (screen.py가 읽은 미국 일봉의 끝)
FUT = {"BRENT", "GOLD", "USDJPY", "DXY"}
NAME = {"SOXX": "반도체", "KRE": "지역은행", "BRENT": "유가", "GOLD": "금", "US10Y": "미 10년 금리", "DXY": "달러 지수", "USDJPY": "달러/엔", "KOSPI": "코스피"}
CONF = {"✅": 1, "🔍": 2, "❓": 3}

day = date.fromisoformat
iso = lambda d: d.isoformat()
plus = lambda s, n: iso(day(s) + timedelta(days=n))
minus = lambda s: s.replace("-", "−")


def moves(text, start):
    """'BTC -19.5%(01-16) · BTC 5일-22%(01-11)' → [{s, t, d(실제로 보여도 되는 날짜), raw}]"""
    out = []
    for part in [p.strip() for p in text.split(" · ") if p.strip()]:
        m = re.match(r"^(\w+) (.+)\((\d\d)-(\d\d)\)$", part)
        if not m:
            raise ValueError(f"움직임 모양이 다름: {part}")
        sym, body, mo, dd = m.group(1), m.group(2), int(m.group(3)), int(m.group(4))
        y = int(start[:4]) + (1 if mo < int(start[5:7]) else 0)  # 12월에 시작해 1월로 넘어간 묶음
        raw = f"{y}-{mo:02d}-{dd:02d}"
        if body.startswith("꼬리"):  # 꼬리12%/-6.0%
            t = f"꼬리 {body[2:].split('/')[0]}"
        elif body.startswith("5일"):
            t = f"5일 {minus(body[2:])}"
        else:
            t = minus(body)
        out.append({"s": NAME.get(sym, sym), "t": t, "d": plus(raw, 1) if sym in FUT else raw, "raw": raw, "sym": sym})
    return out


rows = list(csv.reader(open(SRC, encoding="utf-8-sig")))
head, rows = rows[0], rows[1:]
assert head[:8] == ["구분", "번호", "시작", "끝", "종류", "사건", "확인", "넣기"], head
ev, dropped = [], 0
for g, rid, a, b, kind, title, conf, keep, mv in rows:
    if keep != "넣기":
        dropped += 1
        continue
    x = {"id": rid, "a": a, "b": b, "k": kind, "t": title, "c": CONF[conf]}
    if conf == "❓" and "확인 필요" not in title:
        x["t"] = f"{title} (확인 필요)"
    if g == "자동":
        ms = moves(mv, a)
        own = {m["raw"] for m in ms if m["sym"] not in FUT}
        hasf = any(m["sym"] in FUT for m in ms)
        # 시작 · 끝이 유가 · 금 · 엔화 · 달러 날짜에서 왔을 수 있으면 하루 늦춘다 (보이는 시각이 늦어질 뿐 미래는 안 보인다)
        if hasf and a not in own:
            x["a"] = plus(a, 1)
        x["b"] = max([b if (not hasf or b in own) else plus(b, 1)] + [m["d"] for m in ms])
        x["mv"] = [{"s": m["s"], "t": m["t"], "d": m["d"]} for m in sorted(ms, key=lambda m: m["d"])]
    elif g == "배경":
        x["band"] = 1
    ev.append(x)

# 같은 일을 담은 손 사건 → 자동 묶음 (묶음 제목이 그 일을 이미 말하는 것만, 사람이 읽고 정함 2026-12-09).
# 기간만 겹치고 다른 일인 것(M002 · E067 금 급락, M028 · E186 엔 약세, M066 · E165 실적)은 합치지 않는다
MERGE = {"M026": "E175", "M030": "E192", "M031": "E194", "M032": "E194", "M033": "E202", "M034": "E206",
         "M035": "E206", "M037": "E212", "M038": "E213", "M039": "E214", "M047": "E135"}
autos = {x["id"]: x for x in ev if x["id"][0] == "E"}
merged, near = [], []
for x in ev:
    if x["id"][0] != "M":
        continue
    host = [e for e in autos.values() if day(e["a"]) - timedelta(days=1) <= day(x["a"]) <= day(e["b"]) + timedelta(days=1)]
    if x["id"] in MERGE:
        e = autos[MERGE[x["id"]]]
        assert e in host, f'{x["id"]}가 {e["id"]} 기간 밖'
        x["in"] = e["id"]
        merged.append(f'{x["id"]} → {e["id"]}')
    elif host:
        near.append(f'{x["id"]} ~ {host[0]["id"]}')
autos = list(autos.values())

js = [
    "// 🌡 분위기 카드 사건 표 (자동으로 만든 파일 — 손으로 고치지 말고 CSV를 고친 뒤 다시 만든다)",
    "// 원본: docs/회의/2026-12-09_1623_분위기카드_사건.csv · 만드는 법: tools/research/2026-12-mood-events/to_app.py",
    "// id E = 큰 날 묶음 (a~b, mv = 종목별 큰 움직임과 날짜) · M = 손으로 넣은 사건 (in = 같은 일을 담은 E) · B = 몇 달짜리 배경 (band)",
    "// c: 1 알고 있는 것 · 2 검색으로 확인 · 3 원인 확인 필요. 날짜는 보여도 되는 날짜 기준 (유가 · 금 · 엔화 · 달러는 하루 늦춤)",
    f'export const TABLE_END = "{TABLE_END}";',
    "export const EVENTS = [",
]
for x in ev:
    js.append("  " + json.dumps(x, ensure_ascii=False, separators=(",", ":")) + ",")
js.append("];")
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    f.write("\n".join(js) + "\n")

cnt = {}
for x in ev:
    cnt[x["id"][0]] = cnt.get(x["id"][0], 0) + 1
print("넣음", cnt, "· 뺌(빼기 후보)", dropped, "· ❓ 남김", sum(1 for x in ev if x["c"] == 3))
print("합친 손 사건", merged)
print("기간은 겹치지만 따로 두는 것 (새로 생기면 MERGE에 넣을지 볼 것)", near)
print("하루 늦춘 묶음", [x["id"] for x in autos if any(m["s"] in ("유가", "금", "달러/엔", "달러 지수") for m in x["mv"])][:40])
