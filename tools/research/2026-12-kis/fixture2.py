# 개발 서버 시험용 한투 1분봉 (0.57.1): tools/dev-data/kis/<code>.<J|NX>.json (git에 안 올라감, 시험 뒤 지움).
# 키 · 토큰은 출력 · 저장하지 않는다 (probe2가 Credential Manager에서 읽고 토큰을 메모리에만 둔다).
import sys, json, datetime, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import probe2 as P

out_dir = pathlib.Path(sys.argv[1])
code = sys.argv[2]
plan = {"J": int(sys.argv[3]), "NX": int(sys.argv[4])}

def unix(d, h):
    dt = datetime.datetime(int(d[:4]), int(d[4:6]), int(d[6:]), int(h[:2]), int(h[2:4]), int(h[4:]), tzinfo=datetime.timezone.utc)
    return int(dt.timestamp()) - 9 * 3600

f = lambda t: (datetime.datetime.fromtimestamp(t + 9 * 3600, datetime.timezone.utc)).strftime("%m-%d %H:%M")
out_dir.mkdir(parents=True, exist_ok=True)
for mk, pages in plan.items():
    n = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=9)
    d, h = n.strftime("%Y%m%d"), n.strftime("%H%M%S")
    got = {}
    for i in range(pages):
        rows, _, _ = P.q(mk, code, d, h)
        rows = [r for r in rows if float(r.get("stck_prpr") or 0) > 0]
        if not rows:
            break
        for r in rows:
            t = unix(r["stck_bsop_date"], r["stck_cntg_hour"])
            got[t] = {"t": t, "o": float(r["stck_oprc"]), "h": float(r["stck_hgpr"]), "l": float(r["stck_lwpr"]), "c": float(r["stck_prpr"]), "v": float(r["cntg_vol"])}
        last = min(rows, key=lambda r: r["stck_bsop_date"] + r["stck_cntg_hour"])
        t = unix(last["stck_bsop_date"], last["stck_cntg_hour"]) - 60
        k = datetime.datetime.fromtimestamp(t + 9 * 3600, datetime.timezone.utc)
        d, h = k.strftime("%Y%m%d"), k.strftime("%H%M%S")
    lst = sorted(got.values(), key=lambda x: x["t"])
    (out_dir / f"{code}.{mk}.json").write_text(json.dumps(lst), encoding="utf-8")
    print("fixture", code, mk, len(lst), f(lst[0]["t"]) if lst else "-", "~", f(lst[-1]["t"]) if lst else "-", flush=True)
