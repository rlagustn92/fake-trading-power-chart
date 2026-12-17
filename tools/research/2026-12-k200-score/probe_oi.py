"""미결제약정이 어느 조회에 나오는지 (필드 이름에 otst/stpl)"""
import kisfo as Q
Q.GAP = .3
oi = lambda d: {k: v for k, v in (d or {}).items() if "otst" in k or "stpl" in k}
def show(nm, r):
    print("==", nm, r.get("rt_cd"), r.get("msg1", "").strip()[:40])
    for k in ("output", "output1", "output2", "output3"):
        o = r.get(k)
        if isinstance(o, list): print("  ", k, len(o), "줄 | 첫 줄", oi(o[0]) if o else "", "| 끝 줄", oi(o[-1]) if o else "", "| 칸", list(o[0])[:40] if o and not oi(o[0]) else "")
        elif o: print("  ", k, oi(o) or list(o)[:40])
for mk, c in (("F", "A01703"), ("F", "A01612"), ("O", "B01701800")):
    show(f"현재가 {c}", Q.get("inquire-price", "FHMIF10000000", {"FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": c}))
show("일봉 A01612", Q.get("inquire-daily-fuopchartprice", "FHKIF03020100", {"FID_COND_MRKT_DIV_CODE": "F", "FID_INPUT_ISCD": "A01612", "FID_INPUT_DATE_1": "20261101", "FID_INPUT_DATE_2": "20261210", "FID_PERIOD_DIV_CODE": "D"}))
o, m = Q.minutes("F", "A01703", "20261216", "154500"); print("== 분봉", oi(o), oi(m[0]), list(m[0]))
show("기초자산 시세", Q.get("display-board-top", "FHPIF05030000", {"FID_COND_MRKT_DIV_CODE": "F", "FID_INPUT_ISCD": "A01703", "FID_COND_MRKT_DIV_CODE1": "", "FID_COND_SCR_DIV_CODE": "", "FID_MTRT_CNT": "", "FID_COND_MRKT_CLS_CODE": ""}, tries=2))
show("선물 전광판", Q.get("display-board-futures", "FHPIF05030200", {"FID_COND_MRKT_DIV_CODE": "F", "FID_COND_SCR_DIV_CODE": "20503", "FID_COND_MRKT_CLS_CODE": "MKI"}, tries=2))
