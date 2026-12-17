import kisfo as Q
print("모의 키" if Q.K.C.get("demo") else "실전 키")
def s(mk, c, d, h="154500", cls="60"):
    try: o, r = Q.minutes(mk, c, d, h, cls)
    except Exception as e: print(f"{c} {d}: {e}"); return
    f = lambda x: f"{x['stck_bsop_date']} {x['stck_cntg_hour']} 종{x['futs_prpr']} 량{x['cntg_vol']}"
    print(f"{c} {d} {h} [{o.get('hts_kor_isnm')}] {len(r)}줄", ("| " + f(r[0]) + " … " + f(r[-1])) if r else "")
for c in ("A01703", "A01612", "A01609", "101W12", "101000"): s("F", c, "20261216")
for d in ("20261209", "20261201", "20261102", "20261001", "20260901", "20260601", "20260102"): s("F", "A01612", d)
for c in ("B01701800", "C01701800", "B01612780", "C01612780", "B01611800", "C01611800"):
    for d in ("20261216", "20261209", "20261110"): s("O", c, d)
print("호출", Q.calls, "간격", round(Q.GAP, 2))
