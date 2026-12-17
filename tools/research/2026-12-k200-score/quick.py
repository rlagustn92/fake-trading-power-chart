"""간단판: 최근 N일 + 오늘의 콜 8 · 풋 8 (전날 거래량 상위) 1분봉만 받기.  python quick.py 30
   지난 날 → opt_1m/<날짜>.json (fetch_opt.py와 같은 모양, 나중에 이어 받으면 건너뜀), 오늘 → today.json"""
import datetime as dt, json, os, re, sys, time
from concurrent.futures import ThreadPoolExecutor
import kisfo as Q
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "k200"); MD = os.path.join(OUT, "opt_1m"); os.makedirs(MD, exist_ok=True)
Q.GAP = .1; Q.auth(); POOL = ThreadPoolExecutor(10); TOP = 8; N = int(sys.argv[1]) if len(sys.argv) > 1 else 30
DB = json.load(open(os.path.join(OUT, "opt_daily.json"))); DAYS = sorted({k[:8] for k in json.load(open(os.path.join(OUT, "fut_1m.json")))})
EXP = {"01612": "20261210", "01701": "20270114", "01611": "20261112", "01610": "20261008"}
for a, b in re.findall(r"위클리 (\S+) 마지막 날 (\d+)", open(os.path.join(OUT, "fetch_opt.txt"), encoding="utf-8").read()): EXP[a + "W"] = b if b < DAYS[-1] else "29991231"
EXP["AFCAW"] = "20261214"
V = {}
for c, r in DB.items():
    for d, cl, v in r: V.setdefault(d, {})[c] = v
def bars(mk, c, d):
    rows = {}; h = "154500"
    while True:
        m = Q.minutes(mk, c, d, h)[1]; t = [x for x in m if x["stck_bsop_date"] == d]
        for x in t: rows[x["stck_cntg_hour"]] = [float(x["futs_oprc"]), float(x["futs_hgpr"]), float(x["futs_lwpr"]), float(x["futs_prpr"]), int(x["cntg_vol"])]
        if len(t) < len(m) or len(m) < 102 or not t: break
        h = (dt.datetime.strptime(min(x["stck_cntg_hour"] for x in t), "%H%M%S") - dt.timedelta(minutes=1)).strftime("%H%M%S")
    return [[k, *rows[k]] for k in sorted(rows)]
def day(d, prev):
    pv = V.get(prev, {}); pick = []
    for s in "BC": pick += [c for c, v in sorted(((c, v) for c, v in pv.items() if c[0] == s and v > 0 and EXP.get(c[1:6], "0") >= d), key=lambda x: -x[1])[:TOP]]
    return {"prev": {c: pv[c] for c in pick}, "bars": dict(zip(pick, POOL.map(lambda c: bars("O", c, d), pick)))}
t0 = time.time(); T = dt.date.today().strftime("%Y%m%d")
if T > DAYS[-1]:
    r = day(T, DAYS[-1]); r["fut"] = bars("F", "A01703", T); json.dump(r, open(os.path.join(OUT, "today.json"), "w")); print("오늘", T, list(r["prev"].items()), "선물", len(r["fut"]), "줄 ~", r["fut"][-1][:1], flush=True)
for d in DAYS[-N:][::-1]:
    f = os.path.join(MD, d + ".json")
    if os.path.exists(f): continue
    r = day(d, DAYS[DAYS.index(d) - 1]); json.dump(r, open(f, "w")); print(d, len(r["prev"]), "종목", sum(map(len, r["bars"].values())), "줄", Q.calls, round(time.time() - t0), "초", flush=True)
