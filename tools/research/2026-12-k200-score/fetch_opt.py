"""옵션(월물 · 위클리 목 · 월) 일봉으로 전날 거래량 상위를 고르고, 그 종목의 그날 1분봉 받기 (한투). 끊겨도 이어 받는다.
   → _data/k200/opt_daily.json {코드: [[날짜, 종가, 거래량]…]}, opt_1m/<날짜>.json {코드: [[시각, 시, 고, 저, 종, 량]…]}   python fetch_opt.py"""
import json, os, datetime as dt, time
from concurrent.futures import ThreadPoolExecutor
import kisfo as Q
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "k200"); MD = os.path.join(OUT, "opt_1m"); os.makedirs(MD, exist_ok=True)
Q.GAP = .095; Q.auth(); POOL = ThreadPoolExecutor(10); A, Z = "20260709", "20261216"; TOP = 8
fut = json.load(open(os.path.join(OUT, "fut_1m.json"))); rng = {}
for k, v in fut.items():
    d = k[:8]; lo, hi = rng.get(d, (9e9, 0)); rng[d] = (min(lo, v[2]), max(hi, v[1]))
DAYS = [d for d in sorted(rng) if A <= d <= Z]
def daily(c):
    r = Q.get("inquire-daily-fuopchartprice", "FHKIF03020100", {"FID_COND_MRKT_DIV_CODE": "O", "FID_INPUT_ISCD": c, "FID_INPUT_DATE_1": "20260701", "FID_INPUT_DATE_2": Z, "FID_PERIOD_DIV_CODE": "D"})
    return [[x["stck_bsop_date"], float(x["futs_prpr"]), int(x["acml_vol"])] for x in r.get("output2") or [] if x.get("stck_bsop_date")]
p = os.path.join(OUT, "opt_daily.json"); DB = json.load(open(p)) if os.path.exists(p) else {}
def dd(c):
    if c not in DB: DB[c] = daily(c)
    return DB[c]
def save(): json.dump(DB, open(p, "w"))
LET = "ABCDEFGHJKLMNPQRSTUVWXYZ"
# 1) 위클리 주차 코드: 뒤에서 앞으로
def weeks(pre, a, b):
    out = []; i = LET.index(a) * 24 + LET.index(b); miss = 0
    while i >= 0 and miss < 6:
        w = LET[i // 24] + LET[i % 24]; i -= 1; last = None
        for k in ("850", "800", "900", "750", "950", "A01", "A20", "A40", "A05", "A60", "A80"):
            x = dd(f"B{pre}{w}W{k}")
            if x: last = max(y[0] for y in x); break
        if not last: miss += 1; continue
        miss = 0; out.append((pre + w + "W", last)); print("위클리", pre + w, "마지막 날", last, flush=True)
        if last < A: break
    return out
def cand(lo, hi):
    """지수가 움직인 범위 ±12%의 행사가 코드. 1000 위는 순번이라 A01부터 훑는다"""
    c = [str(k) for k in range(int(lo * .88) // 5 * 5, min(int(hi * 1.12), 999) + 1, 5)]
    return c, hi * 1.12 >= 1000
t0 = time.time(); W = weeks("09", "F", "P") + weeks("AF", "C", "B"); save()
M = [("01608", "20260813"), ("01609", "20260910"), ("01610", "20261008"), ("01611", "20261112"), ("01612", "20261210"), ("01701", "20270114")]
print("만기", len(M) + len(W), "개,", round(time.time() - t0), "초, 호출", Q.calls, flush=True)
EXP = {}
for pre, last in M + W:
    EXP[pre] = last; span = 35 if pre.startswith("01") else 9
    a = (dt.datetime.strptime(last, "%Y%m%d") - dt.timedelta(days=span)).strftime("%Y%m%d"); ds = [d for d in DAYS if a <= d <= last] or DAYS[-3:]
    num, big = cand(min(rng[d][0] for d in ds), max(rng[d][1] for d in ds)); n = 0
    n += sum(map(bool, POOL.map(dd, [s + pre + k for k in num for s in "BC"])))
    if big:
        ks = [f"{L}{j:02d}" for L in "ABC" for j in range(1, 100)]
        for b in range(0, len(ks), 25):  # 25개씩, 한 묶음이 통째로 없으면 끝
            r = list(POOL.map(dd, ["B" + pre + k for k in ks[b:b + 25]])); hit = [k for k, x in zip(ks[b:b + 25], r) if x]
            if not hit: break
            n += len(hit) + sum(map(bool, POOL.map(dd, ["C" + pre + k for k in hit])))
    save(); print(f"{pre} ~{last}: 종목 {n}, 호출 {Q.calls}, {round(time.time()-t0)}초, 간격 {Q.GAP:.2f}", flush=True)
# 2) 날마다 전날 거래량 상위 콜 8 · 풋 8 → 1분봉
V = {}
for c, r in DB.items():
    for d, cl, v in r: V.setdefault(d, {})[c] = v
for i, d in enumerate(DAYS[1:], 1):
    f = os.path.join(MD, d + ".json")
    if os.path.exists(f): continue
    pv = V.get(DAYS[i - 1], {}); pick = []
    for s in "BC": pick += [c for c, v in sorted(((c, v) for c, v in pv.items() if c[0] == s and v > 0 and EXP.get(c[1:6], "0") >= d), key=lambda x: -x[1])[:TOP]]
    def one(c):
        rows = {}; h = "154500"
        while True:
            m = Q.minutes("O", c, d, h)[1]; t = [x for x in m if x["stck_bsop_date"] == d]
            for x in t: rows[x["stck_cntg_hour"]] = [float(x["futs_oprc"]), float(x["futs_hgpr"]), float(x["futs_lwpr"]), float(x["futs_prpr"]), int(x["cntg_vol"])]
            if len(t) < len(m) or len(m) < 102 or not t: break
            h = (dt.datetime.strptime(min(x["stck_cntg_hour"] for x in t), "%H%M%S") - dt.timedelta(minutes=1)).strftime("%H%M%S")
        return [[k, *rows[k]] for k in sorted(rows)]
    res = dict(zip(pick, POOL.map(one, pick)))
    json.dump({"prev": {c: pv[c] for c in pick}, "bars": res}, open(f, "w"))
    if i % 10 == 0 or i == 1: print(d, "종목", len(pick), "줄", sum(map(len, res.values())), "호출", Q.calls, round(time.time() - t0), "초", flush=True)
print("끝. 호출", Q.calls, round(time.time() - t0), "초")
