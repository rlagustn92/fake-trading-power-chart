# 한투 과거 분봉 조회 시험 (읽기 전용 시세만). 키·토큰은 화면·파일 어디에도 출력하거나 저장하지 않는다.
# 키는 이 PC의 Windows 자격 증명 관리자(앱이 저장한 fake-trading-power-chart / kis)에서 읽는다.
import ctypes, ctypes.wintypes as W, json, time, urllib.request, urllib.parse, urllib.error, sys

class CREDENTIAL(ctypes.Structure):
    _fields_ = [("Flags", W.DWORD), ("Type", W.DWORD), ("TargetName", W.LPWSTR), ("Comment", W.LPWSTR),
                ("LastWritten", W.FILETIME), ("CredentialBlobSize", W.DWORD), ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
                ("Persist", W.DWORD), ("AttributeCount", W.DWORD), ("Attributes", ctypes.c_void_p),
                ("TargetAlias", W.LPWSTR), ("UserName", W.LPWSTR)]

adv = ctypes.windll.advapi32
adv.CredEnumerateW.argtypes = [W.LPCWSTR, W.DWORD, ctypes.POINTER(W.DWORD), ctypes.POINTER(ctypes.POINTER(ctypes.POINTER(CREDENTIAL)))]

def find_creds():
    n = W.DWORD()
    arr = ctypes.POINTER(ctypes.POINTER(CREDENTIAL))()
    # 거르는 글자는 끝에만 *를 쓸 수 있어서 전부 받은 뒤 이름으로 고른다
    if not adv.CredEnumerateW("kis.fake-trading-power-chart", 0, ctypes.byref(n), ctypes.byref(arr)):
        return []
    out = []
    for i in range(n.value):
        c = arr[i].contents
        blob = bytes(c.CredentialBlob[: c.CredentialBlobSize])
        out.append((c.TargetName, c.UserName, blob))
    adv.CredFree(arr)
    return out

creds = None
for target, user, blob in find_creds():
    if user != "kis" and not str(target).startswith("kis."):
        continue
    for enc in ("utf-16-le", "utf-8"):
        try:
            creds = json.loads(blob.decode(enc))
            break
        except Exception:
            pass
    print("credential found:", target, "| decoded:", creds is not None)
    if creds:
        break
if not creds:
    sys.exit("한투 키를 못 찾음")

demo = bool(creds.get("demo"))
BASE = "https://openapivts.koreainvestment.com:29443" if demo else "https://openapi.koreainvestment.com:9443"
UA = "fake-trading-power-chart-probe"
print("key kind:", "모의" if demo else "실전")

def http(method, url, body=None, headers=None):
    req = urllib.request.Request(url, data=(json.dumps(body).encode() if body is not None else None), method=method)
    req.add_header("content-type", "application/json; charset=utf-8")
    req.add_header("User-Agent", UA)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")[:300]

st, tok = http("POST", BASE + "/oauth2/tokenP", {"grant_type": "client_credentials", "appkey": creds["appkey"], "appsecret": creds["appsecret"]})
if st != 200 or not isinstance(tok, dict) or "access_token" not in tok:
    sys.exit(f"token failed: {st} {tok if not isinstance(tok, dict) else {k: v for k, v in tok.items() if k != 'access_token'}}")
print("token ok | fields:", sorted(tok.keys()), "| expires:", tok.get("access_token_token_expired"), "| expires_in:", tok.get("expires_in"))
AUTH = {"authorization": "Bearer " + tok["access_token"], "appkey": creds["appkey"], "appsecret": creds["appsecret"], "custtype": "P", "tr_cont": ""}
del tok

def q(path, tr, params):
    time.sleep(0.4)
    url = BASE + path + "?" + urllib.parse.urlencode(params)
    return http("GET", url, headers={**AUTH, "tr_id": tr})

def show(label, st, r):
    if st != 200 or not isinstance(r, dict):
        print(f"\n[{label}] HTTP {st}: {r}")
        return []
    rows = r.get("output2") or []
    print(f"\n[{label}] rt_cd {r.get('rt_cd')} {r.get('msg_cd')} {r.get('msg1')} | rows {len(rows)} | tr_cont {r.get('tr_cont', '')}")
    if rows:
        print("  fields:", sorted(rows[0].keys()))
        for x in (rows[0], rows[-1]):
            print("  ", {k: x.get(k) for k in ("stck_bsop_date", "stck_cntg_hour", "stck_oprc", "stck_hgpr", "stck_lwpr", "stck_prpr", "cntg_vol", "acml_tr_pbmn")})
        hours = sorted(set(x.get("stck_cntg_hour", "")[:4] for x in rows))
        print("  minutes span:", hours[0] if hours else None, "→", hours[-1] if hours else None)
    return rows

D = "/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice"
code = sys.argv[1] if len(sys.argv) > 1 else "000660"
day = sys.argv[2] if len(sys.argv) > 2 else "20261204"
for mk in ("J", "NX", "UN"):
    for hh in ("200000", "160000", "090000"):
        show(f"{code} {day} {hh} {mk}", *q(D, "FHKST03010230", {"FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": code, "FID_INPUT_HOUR_1": hh, "FID_INPUT_DATE_1": day, "FID_PW_DATA_INCU_YN": "Y", "FID_FAKE_TICK_INCU_YN": ""}))
# 얼마나 옛날까지
for d0 in ("20260604", "20251210", "20251201"):
    show(f"{code} {d0} 153000 UN (how far back)", *q(D, "FHKST03010230", {"FID_COND_MRKT_DIV_CODE": "UN", "FID_INPUT_ISCD": code, "FID_INPUT_HOUR_1": "153000", "FID_INPUT_DATE_1": d0, "FID_PW_DATA_INCU_YN": "Y", "FID_FAKE_TICK_INCU_YN": ""}))
# 오늘 프리마켓 (당일 분봉)
T = "/uapi/domestic-stock/v1/quotations/inquire-time-itemchartprice"
for mk in ("NX", "UN"):
    show(f"{code} today 085000 {mk} (today minute)", *q(T, "FHKST03010200", {"FID_ETC_CLS_CODE": "", "FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": code, "FID_INPUT_HOUR_1": "085000", "FID_PW_DATA_INCU_YN": "Y"}))
