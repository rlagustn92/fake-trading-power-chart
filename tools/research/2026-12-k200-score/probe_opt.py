import kisfo as Q, urllib.parse, collections
Q.GAP = 0.08
def daily(mk, c, a, b):
    r = Q.get("inquire-daily-fuopchartprice", "FHKIF03020100", {"FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": c, "FID_INPUT_DATE_1": a, "FID_INPUT_DATE_2": b, "FID_PERIOD_DIV_CODE": "D"}); return [x for x in r.get("output2") or [] if x.get("stck_bsop_date")]
print("== 오늘 투자자 합계 (콜/풋 전체 거래량)")
B0 = Q.BASE
for nm, a, b in (("월물 콜", "K2I", "OC01"), ("월물 풋", "K2I", "OP01"), ("위클리월 콜", "WKM", "OC05"), ("위클리월 풋", "WKM", "OP05"), ("위클리목 콜", "WKI", "OC04"), ("위클리목 풋", "WKI", "OP04"), ("선물", "K2I", "F001")):
    Q.BASE = "/uapi/domestic-stock/v1/quotations/"
    try:
        r = Q.get("inquire-investor-time-by-market", "FHPTJ04030000", {"FID_INPUT_ISCD": a, "FID_INPUT_ISCD_2": b}); o = r.get("output"); o = o[0] if isinstance(o, list) else o
        f = lambda k: int(float(o.get(k) or 0)); tot = lambda w: sum(f(p + w) for p in ("frgn_", "prsn_", "orgn_", "etc_corp_"))
        print(f"  {nm}: 판 것 {tot('seln_vol')} 산 것 {tot('shnu_vol')} | 외국인 순 {f('frgn_ntby_qty')} 개인 순 {f('prsn_ntby_qty')} 기관 순 {f('orgn_ntby_qty')} | 대금(산 것) {tot('shnu_tr_pbmn')}")
    except Exception as e: print("  ", nm, e)
Q.BASE = B0
print("== 전광판으로 코드 이름 보기")
for cls in ("", "WKM", "WKI"):
    for m in ("202701", "202612", "2612W3", "261203"):
        try:
            r = Q.get("display-board-callput", "FHPIF05030100", {"FID_COND_MRKT_DIV_CODE": "O", "FID_COND_SCR_DIV_CODE": "20503", "FID_MRKT_CLS_CODE": "CO", "FID_MTRT_CNT": m, "FID_MRKT_CLS_CODE1": "PO", "FID_COND_MRKT_CLS_CODE": cls}, tries=2)
            x = r.get("output1") or []; print(f"  cls={cls or '-'} 만기={m}: {len(x)}줄", [(y["optn_shrn_iscd"], y["acpr"], y["acml_vol"]) for y in (x[:2] + x[-2:])])
        except Exception as e: print("  ", cls, m, e)
try:
    r = Q.get("display-board-option-list", "FHPIO056104C0", {"FID_COND_SCR_DIV_CODE": "509", "FID_COND_MRKT_DIV_CODE": "", "FID_COND_MRKT_CLS_CODE": ""}, tries=2); print("  월물 목록", r.get("output"))
except Exception as e: print("  목록", e)
print("== 만기별 옵션 분봉이 남아 있나")
for exp, ks in (("01601", (560, 580, 600, 620)), ("01603", (780, 800, 820, 850)), ("01605", (950, "A01")), ("01606", ("A01", "A02", "A41")), ("01607", ("A01", "A21", "A41")), ("01608", (950, "A01", "A21")), ("01609", ("A01", "A21", "A41")), ("01610", ("A01", "A21", "A41")), ("01611", (900, 950, "A01"))):
    for k in ks:
        d = daily("O", f"B{exp}{k}", "20251201", "20261216"); v = [(x["stck_bsop_date"], int(x["acml_vol"])) for x in d if int(x["acml_vol"]) > 0]
        o, m = Q.minutes("O", f"B{exp}{k}", "20261216", "154500"); print(f"  B{exp}{k}: 일봉 {len(d)} 거래있는날 {len(v)} {v[-1][0] if v else ''}~{v[0][0] if v else ''} 최대 {max([y for _, y in v], default=0)} | 분봉 {len(m)}줄 {m[0]['stck_bsop_date'] if m else ''}")
print("호출", Q.calls, "간격", round(Q.GAP, 2))
