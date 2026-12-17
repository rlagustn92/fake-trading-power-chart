import kisfo as Q
Q.GAP = 0.08
def s(mk, c, d, h="154500", cls="60"):
    try: o, r = Q.minutes(mk, c, d, h, cls)
    except Exception as e: print(f"  {c} {d}: {e}"); return []
    f = lambda x: f"{x['stck_bsop_date']} {x['stck_cntg_hour']} 종{x['futs_prpr']} 량{x['cntg_vol']}"
    print(f"  {c} {d} cls{cls} {len(r)}줄", ("| " + f(r[0]) + " … " + f(r[-1])) if r else ""); return r
print("선물, 만기 달 깊이"); 
for c in ("A01606", "A01603", "101W12", "101W09", "101W06", "101W03", "101V12", "101V06", "101T12", "101S12", "101R12"): s("F", c, "20261216")
print("옵션 옛 코드 (콜 201 · 풋 301)")
for c in ("B01606A50", "C01606A50", "B01603800", "C01603800", "B01601600", "C01601600", "201WC580", "301WC580", "201W12580", "301WC570", "201W9450", "201W9450", "301V6370"): s("O", c, "20261216")
print("봉 길이")
for k in ("30", "300", "600", "3600"): s("F", "A01612", "20261201", "154500", k)
print("일봉")
def daily(mk, c, a, b):
    r = Q.get("inquire-daily-fuopchartprice", "FHKIF03020100", {"FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": c, "FID_INPUT_DATE_1": a, "FID_INPUT_DATE_2": b, "FID_PERIOD_DIV_CODE": "D"}); return [x for x in r.get("output2") or [] if x.get("stck_bsop_date")]
for mk, c in (("O", "C01612780"), ("O", "B01611A01"), ("O", "B01606A50"), ("F", "A01612")):
    x = daily(mk, c, "20250101", "20261216"); print(" ", c, len(x), x[0] if x else "", x[-1]["stck_bsop_date"] if x else "")
print("행사가별 하루 거래량: 12월물 2026-12-01 (선물 820)")
for side in "BC":
    out = []
    for k in range(700, 960, 5):
        x = [y for y in daily("O", f"{side}01612{k}", "20261201", "20261201")]; out.append((k, int(x[0]["acml_vol"]) if x else 0))
    print("  콜" if side == "B" else "  풋", out)
out = [(k, sum(int(y["acml_vol"]) for y in daily("O", f"C01612{k}", "20261201", "20261201"))) for k in (752, 757, 762, 767, 772, 777, 782, 787, 792, 797)]; print("  풋 2.5짜리", out)
print("호출", Q.calls, "간격", round(Q.GAP, 2))
