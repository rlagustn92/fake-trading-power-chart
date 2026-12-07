# 한투 키 읽기 (Credential Manager) + 간단 http. 키는 출력하지 않는다.
import ctypes, ctypes.wintypes as W, json, urllib.request, urllib.error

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
BASE = "https://openapivts.koreainvestment.com:29443" if C and C.get("demo") else "https://openapi.koreainvestment.com:9443"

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
