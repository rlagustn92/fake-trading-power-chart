"""한투 선물 · 옵션 시세 조회 공통 (읽기 전용: 분봉 · 현재가 두 주소만). 키 · 토큰은 출력 · 저장하지 않는다."""
import os, sys, threading, time, urllib.parse
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "2026-12-kis"))
import kiscred as K
if not K.C: sys.exit("한투 키 없음")
BASE = "/uapi/domestic-futureoption/v1/quotations/"
_auth = None; _last = 0.0; GAP = 0.12; calls = 0; LOCK = threading.Lock()
def auth():
    global _auth
    if _auth is None:
        for i in range(3):  # 토큰은 1분에 한 번 (EGW00133) → 기다렸다 다시
            st, t, _ = K.http("POST", K.BASE + "/oauth2/tokenP", {"grant_type": "client_credentials", "appkey": K.C["appkey"], "appsecret": K.C["appsecret"]})
            if st == 200 or "EGW00133" not in str(t): break
            time.sleep(62)
        if st != 200 or not isinstance(t, dict) or "access_token" not in t: sys.exit(f"토큰 실패 HTTP {st}")
        _auth = {"authorization": "Bearer " + t["access_token"], "appkey": K.C["appkey"], "appsecret": K.C["appsecret"], "custtype": "P"}
    return _auth
def get(path, tr, p, tries=5):
    global _last, GAP, calls
    for i in range(tries):
        with LOCK:  # 여러 줄이 같이 불러도 시작 간격은 GAP 이상
            w = _last + GAP - time.time()
            if w > 0: time.sleep(w)
            _last = time.time(); calls += 1
        try: st, r, _ = K.http("GET", K.BASE + BASE + path + "?" + urllib.parse.urlencode(p), headers={**auth(), "tr_id": tr})
        except Exception as e: st, r = 0, type(e).__name__
        if st == 200 and isinstance(r, dict) and r.get("rt_cd") == "0": return r
        msg = (r.get("msg_cd", "") + " " + r.get("msg1", "")) if isinstance(r, dict) else str(r)
        if "EGW00201" in msg: GAP = min(GAP * 1.06, .2); time.sleep(.6); continue
        if st in (0, 500, 502, 503): time.sleep(1 + i); continue
        raise RuntimeError(f"HTTP {st} {msg[:160]}")
    raise RuntimeError("여러 번 실패 " + msg[:160])
def minutes(mk, code, day, hh, cls="60"):
    r = get("inquire-time-fuopchartprice", "FHKIF03020200", {"FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": code, "FID_HOUR_CLS_CODE": cls, "FID_PW_DATA_INCU_YN": "Y", "FID_FAKE_TICK_INCU_YN": "N", "FID_INPUT_DATE_1": day, "FID_INPUT_HOUR_1": hh})
    return r.get("output1") or {}, [x for x in (r.get("output2") or []) if x.get("stck_bsop_date")]
def price(mk, code):
    r = get("inquire-price", "FHMIF10000000", {"FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": code}); return r
