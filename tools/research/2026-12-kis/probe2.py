# 한투 과거 분봉 세부 확인 (읽기 전용 시세만). 키·토큰은 출력·저장하지 않는다.
import ctypes, ctypes.wintypes as W, json, time, urllib.request, urllib.parse, urllib.error, sys

class CREDENTIAL(ctypes.Structure):
    _fields_ = [("Flags", W.DWORD), ("Type", W.DWORD), ("TargetName", W.LPWSTR), ("Comment", W.LPWSTR),
                ("LastWritten", W.FILETIME), ("CredentialBlobSize", W.DWORD), ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
                ("Persist", W.DWORD), ("AttributeCount", W.DWORD), ("Attributes", ctypes.c_void_p),
                ("TargetAlias", W.LPWSTR), ("UserName", W.LPWSTR)]
adv = ctypes.windll.advapi32
adv.CredEnumerateW.argtypes = [W.LPCWSTR, W.DWORD, ctypes.POINTER(W.DWORD), ctypes.POINTER(ctypes.POINTER(ctypes.POINTER(CREDENTIAL)))]

def creds():
    n = W.DWORD(); arr = ctypes.POINTER(ctypes.POINTER(CREDENTIAL))()
    if not adv.CredEnumerateW("kis.fake-trading-power-chart", 0, ctypes.byref(n), ctypes.byref(arr)):
        return None
    out = None
    for i in range(n.value):
        c = arr[i].contents
        blob = bytes(c.CredentialBlob[: c.CredentialBlobSize])
        for enc in ("utf-16-le", "utf-8"):
            try:
                out = json.loads(blob.decode(enc)); break
            except Exception:
                pass
    adv.CredFree(arr)
    return out

C = creds()
if not C:
    sys.exit("no key")
print("key lens", len(C.get("appkey", "")), len(C.get("appsecret", "")), "ascii", all(ch.isascii() and ch.isprintable() and not ch.isspace() for ch in C["appkey"] + C["appsecret"]), "demo", C.get("demo"))
BASE = "https://openapivts.koreainvestment.com:29443" if C.get("demo") else "https://openapi.koreainvestment.com:9443"

def http(method, url, body=None, headers=None):
    req = urllib.request.Request(url, data=(json.dumps(body).encode() if body is not None else None), method=method)
    req.add_header("content-type", "application/json; charset=utf-8")
    req.add_header("User-Agent", "fake-trading-power-chart-probe")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read().decode("utf-8")), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")[:300], {}

st, tok, _ = http("POST", BASE + "/oauth2/tokenP", {"grant_type": "client_credentials", "appkey": C["appkey"], "appsecret": C["appsecret"]})
if st != 200 or "access_token" not in tok:
    sys.exit(f"token failed {st} {tok if not isinstance(tok, dict) else tok.get('error_code')}")
AUTH = {"authorization": "Bearer " + tok["access_token"], "appkey": C["appkey"], "appsecret": C["appsecret"], "custtype": "P", "tr_cont": ""}
del tok

D = "/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice"
def q(mk, code, day, hh):
    time.sleep(1.0)
    st, r, h = http("GET", BASE + D + "?" + urllib.parse.urlencode({"FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": code, "FID_INPUT_HOUR_1": hh, "FID_INPUT_DATE_1": day, "FID_PW_DATA_INCU_YN": "Y", "FID_FAKE_TICK_INCU_YN": ""}), headers={**AUTH, "tr_id": "FHKST03010230"})
    if st != 200 or not isinstance(r, dict):
        print("HTTP", st, r); return [], {}, None
    if r.get("rt_cd") != "0":
        print("rt", r.get("rt_cd"), r.get("msg_cd"), r.get("msg1"))
    return r.get("output2") or [], r.get("output1") or {}, h.get("tr_cont")

def rows_between(rows, a, b):
    return [x for x in rows if a <= x.get("stck_cntg_hour", "") <= b]

def fmt(x):
    return f"{x['stck_bsop_date']} {x['stck_cntg_hour']} o{x['stck_oprc']} h{x['stck_hgpr']} l{x['stck_lwpr']} c{x['stck_prpr']} v{x['cntg_vol']}"

code = sys.argv[1] if len(sys.argv) > 1 else "000660"
mode = sys.argv[2] if len(sys.argv) > 2 else "close"
if mode == "close":
    for mk in ("J", "UN", "NX"):
        rows, o1, trc = q(mk, code, "20261204", "153500")
        print(f"\n== {mk} 20261204 153500 → {len(rows)} rows, first {rows[0]['stck_cntg_hour'] if rows else None} last {rows[-1]['stck_cntg_hour'] if rows else None}, tr_cont {trc}")
        for x in rows_between(rows, "151500", "154000"):
            print("  ", fmt(x))
if mode == "open":
    for mk in ("J", "UN"):
        rows, o1, trc = q(mk, code, "20261204", "091000")
        print(f"\n== {mk} 20261204 091000 → {len(rows)} rows, first {rows[0]['stck_bsop_date']} {rows[0]['stck_cntg_hour'] if rows else None} last {rows[-1]['stck_bsop_date']} {rows[-1]['stck_cntg_hour'] if rows else None}")
        for x in rows_between([r for r in rows if r['stck_bsop_date'] == '20261204'], "084000", "091000"):
            print("  ", fmt(x))
if mode == "today":
    now = time.strftime("%H%M%S")
    for hh in (now, "235959"):
        rows, o1, trc = q("UN", code, time.strftime("%Y%m%d"), hh)
        print(f"\n== UN today {hh} → {len(rows)} rows, first {rows[0]['stck_bsop_date'] if rows else None} {rows[0]['stck_cntg_hour'] if rows else None} last {rows[-1]['stck_bsop_date'] if rows else None} {rows[-1]['stck_cntg_hour'] if rows else None}")
        for x in rows[:4]:
            print("  ", fmt(x))
        print("   ...")
        today = [r for r in rows if r['stck_bsop_date'] == time.strftime('%Y%m%d')]
        print("   today rows", len(today), "span", today[-1]['stck_cntg_hour'] if today else None, "→", today[0]['stck_cntg_hour'] if today else None)
        for x in rows_between(today, "084500", "090200"):
            print("  ", fmt(x))
        print("   output1 keys:", sorted(o1.keys())[:30])
if mode == "after":
    # 애프터 끝·다음 날 경계, 시간외 단일가 줄이 있나
    for mk in ("UN", "J"):
        rows, o1, trc = q(mk, code, "20261204", "200000")
        d = [r for r in rows if r['stck_bsop_date'] == '20261204']
        print(f"\n== {mk} 20261204 200000 → {len(rows)} rows, day rows {len(d)}, span {d[-1]['stck_cntg_hour'] if d else None} → {d[0]['stck_cntg_hour'] if d else None}")
        for x in d[:3]:
            print("  ", fmt(x))
        hrs = sorted(set(x['stck_cntg_hour'][:2] for x in d))
        print("   hours present:", hrs)

if mode == "gap":
    for mk in ("UN", "NX"):
        rows, o1, trc = q(mk, code, "20261204", "155500")
        d = [r for r in rows if r['stck_bsop_date'] == '20261204']
        print(f"== {mk} 20261204 155500 → day rows {len(d)}")
        for x in rows_between(d, "152500", "155500"):
            print("  ", fmt(x))
