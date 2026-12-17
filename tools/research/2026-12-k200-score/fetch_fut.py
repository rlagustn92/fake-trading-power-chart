"""선물 근월물 1분봉 1년 + KODEX 레버리지 · KODEX 200 1분봉 (한투) → _data/k200/fut_1m.json · lev_kis_1m.json · k200_kis_1m.json"""
import json, os, sys, datetime as dt
import kisfo as Q
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "k200"); Q.GAP = .09
END = "20261216"
def back(fetch, start, end, hh, key):
    out = {}; d, h = end, hh
    while True:
        r = fetch(d, h)
        if not r: break
        new = 0
        for x in r:
            k = x["stck_bsop_date"] + x["stck_cntg_hour"]
            if k not in out: out[k] = [float(x[key + s]) for s in ("oprc", "hgpr", "lwpr", "prpr")] + [float(x["cntg_vol"])]; new += 1
        o = min(x["stck_bsop_date"] + x["stck_cntg_hour"] for x in r)
        if o[:8] < start or not new: break
        t = dt.datetime.strptime(o, "%Y%m%d%H%M%S") - dt.timedelta(minutes=1); d, h = t.strftime("%Y%m%d"), t.strftime("%H%M%S")
    return out
if __name__ == "__main__":
    allr = {}
    for code, a, b in (("101W12", "20251201", "20251211"), ("A01603", "20251212", "20260312"), ("A01606", "20260313", "20260611"), ("A01609", "20260612", "20260910"), ("A01612", "20260911", "20261210"), ("A01703", "20261211", END)):
        r = back(lambda d, h: Q.minutes("F", code, d, h)[1], a, b, "154500", "futs_"); r = {k: v for k, v in r.items() if a <= k[:8] <= b}; allr.update(r); print(code, len(r), "줄", len({k[:8] for k in r}), "일", flush=True)
    json.dump(dict(sorted(allr.items())), open(os.path.join(OUT, "fut_1m.json"), "w"))
    def stk(code):
        def f(d, h):
            Q.BASE = "/uapi/domestic-stock/v1/quotations/"
            r = Q.get("inquire-time-dailychartprice", "FHKST03010230", {"FID_COND_MRKT_DIV_CODE": "J", "FID_INPUT_ISCD": code, "FID_INPUT_HOUR_1": h, "FID_INPUT_DATE_1": d, "FID_PW_DATA_INCU_YN": "Y", "FID_FAKE_TICK_INCU_YN": ""}); return [x for x in r.get("output2") or [] if x.get("stck_bsop_date")]
        return f
    for n, c in (("lev", "122630"), ("k200", "069500")):
        r = {k: v for k, v in back(stk(c), "20251212", END, "153000", "stck_").items() if "090000" <= k[8:] <= "153000"}; json.dump(dict(sorted(r.items())), open(os.path.join(OUT, n + "_kis_1m.json"), "w")); print(n, len(r), "줄", len({k[:8] for k in r}), "일", min(r), max(r), flush=True)
    print("호출", Q.calls, "간격", round(Q.GAP, 2))
