import kisfo as Q
Q.GAP = 0.08
for cls in ("WKM", "WKI"):
    for m in ("261003", "261101", "261102", "261103", "261104", "261105", "261201", "261202", "261203", "261204", "261205", "270101", "270102"):
        r = Q.get("display-board-callput", "FHPIF05030100", {"FID_COND_MRKT_DIV_CODE": "O", "FID_COND_SCR_DIV_CODE": "20503", "FID_MRKT_CLS_CODE": "CO", "FID_MTRT_CNT": m, "FID_MRKT_CLS_CODE1": "PO", "FID_COND_MRKT_CLS_CODE": cls}, tries=2)
        x = r.get("output1") or []; y = r.get("output2") or []
        if x: print(cls, m, len(x), x[0]["optn_shrn_iscd"], x[0]["acpr"], x[-1]["optn_shrn_iscd"], x[-1]["acpr"], "| 풋", y[0]["optn_shrn_iscd"], "| 콜 거래량 합", sum(int(z["acml_vol"]) for z in x), "풋", sum(int(z["acml_vol"]) for z in y))
def mins(c, d="20261217"):
    o, m = Q.minutes("O", c, d, "154500"); print("  ", c, o.get("hts_kor_isnm"), len(m), (m[0]["stck_bsop_date"], m[0]["stck_cntg_hour"], m[-1]["stck_bsop_date"], m[-1]["stck_cntg_hour"]) if m else ""); return m
print("이번 주 목요일 위클리 분봉"); [mins(c) for c in ("B09FPW800", "C09FPW780", "BAFCBW800", "CAFCBW780")]
print("지난 주 코드 짐작"); 
for c in ("B09FNW850", "B09FOW850", "B09FPV850", "B09FMW850", "B09FLW900", "BAFCAW850", "BAFBBW850", "BAFCCW850", "B09EPW850", "B09FPW850"): mins(c)
print(Q.calls)
