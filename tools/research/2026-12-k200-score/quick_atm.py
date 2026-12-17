"""간단판 2: 그날 시가 근처 콜 8 · 풋 8 1분봉 → opt_atm/<날짜>.json   python quick_atm.py 30"""
import json, os, sys, time, datetime as dt
import kisfo as Q
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "quick.py"), encoding="utf-8").read().split("t0 = time.time(); T =")[0]; exec(src)  # 같은 자료 · 함수 · N (날 수)
AD = os.path.join(OUT, "opt_atm"); os.makedirs(AD, exist_ok=True); FUT = json.load(open(os.path.join(OUT, "fut_1m.json"))); t0 = time.time(); T = dt.date.today().strftime("%Y%m%d")
def go(d, prev, fut):
    op = next(v[1] for v in fut if v[0] >= "090000"); atm = round(op / 5) * 5; pv = V.get(prev, {}); tot = {}
    for c, v in pv.items():
        if EXP.get(c[1:6], "0") >= d: tot[c[1:6]] = tot.get(c[1:6], 0) + v
    e = max(tot, key=tot.get); pick = [f"B{e}{k}" for k in range(atm - 5, atm + 31, 5)] + [f"C{e}{k}" for k in range(atm - 30, atm + 6, 5)]
    return {"open": op, "exp": e, "prev": {c: pv.get(c, 0) for c in pick}, "bars": dict(zip(pick, POOL.map(lambda c: bars("O", c, d), pick)))}
fb = bars("F", "A01703", T); r = go(T, DAYS[-1], fb); r["fut"] = fb; json.dump(r, open(os.path.join(OUT, "today.json"), "w")); print("오늘", r["open"], r["exp"], sum(map(len, r["bars"].values())), "줄", fb[-1][0], flush=True)
for d in DAYS[-N:][::-1]:
    f = os.path.join(AD, d + ".json")
    if os.path.exists(f): continue
    r = go(d, DAYS[DAYS.index(d) - 1], [[k[8:], *v] for k, v in sorted(FUT.items()) if k[:8] == d]); json.dump(r, open(f, "w")); print(d, r["open"], r["exp"], "빈 종목", sum(not x for x in r["bars"].values()), sum(map(len, r["bars"].values())), "줄", round(time.time() - t0), "초", flush=True)
