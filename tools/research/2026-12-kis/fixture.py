# 개발 서버 시험용 한투 1분봉 (tools/dev-data/kis/<code>.json, git에 안 올라감) + 남은 확인 두 가지.
# 키 · 토큰은 출력 · 저장하지 않는다 (probe2가 Credential Manager에서 읽고 토큰을 메모리에만 둔다).
import sys, json, datetime, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import probe2 as P

out_dir = pathlib.Path(sys.argv[1])
code = sys.argv[2] if len(sys.argv) > 2 else "005930"
pages = int(sys.argv[3]) if len(sys.argv) > 3 else 18

def unix(d, h):
    dt = datetime.datetime(int(d[:4]), int(d[4:6]), int(d[6:]), int(h[:2]), int(h[2:4]), int(h[4:]), tzinfo=datetime.timezone.utc)
    return int(dt.timestamp()) - 9 * 3600

def kst_now():
    n = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=9)
    return n.strftime("%Y%m%d"), n.strftime("%H%M%S")

# 1) 날짜 D 07:59:00을 물으면 D-1 애프터가 오나 (옛날 받기가 날을 넘어갈 때)
rows, _, _ = P.q("UN", code, "20261204", "075900")
print("cross D 07:59 ->", rows[0]["stck_bsop_date"], rows[0]["stck_cntg_hour"], "...", rows[-1]["stck_bsop_date"], rows[-1]["stck_cntg_hour"], len(rows)) if rows else print("cross: empty")
# 2) 1년보다 옛날을 물으면 어떤 답인가
for d in ("20251120", "20250601"):
    rows, o1, _ = P.q("UN", code, d, "150000")
    print("old", d, "->", len(rows), (rows[0]["stck_bsop_date"] + " " + rows[0]["stck_cntg_hour"]) if rows else "-")

# 3) 시험용 1분봉: 지금부터 거꾸로 pages번
d, h = kst_now()
got = {}
for i in range(pages):
    rows, _, _ = P.q("UN", code, d, h)
    rows = [r for r in rows if int(r.get("cntg_vol") or 0) >= 0 and float(r.get("stck_prpr") or 0) > 0]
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
out_dir.mkdir(parents=True, exist_ok=True)
(out_dir / f"{code}.json").write_text(json.dumps(lst), encoding="utf-8")
f = lambda t: (datetime.datetime.fromtimestamp(t + 9 * 3600, datetime.timezone.utc)).strftime("%m-%d %H:%M")
print("fixture", code, len(lst), f(lst[0]["t"]), "~", f(lst[-1]["t"]))
