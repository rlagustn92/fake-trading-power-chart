# 한투 응답 모양 확인 (읽기 전용 시세). 키 · 토큰 · 접속키는 출력하지 않는다.
# 1) J(KRX) 1분봉에 정규장 밖 시각이 있나 (어느 시각들)  2) NX(넥스트레이드) 정규장 안 행  3) 넥스트레이드에 없는 종목에 NX를 물으면
# 4) 실시간 H0STCNT0(KRX) + H0NXCNT0(NXT) 같이 구독: 되나, 체결 글 모양(필드 수 · 앞 몇 개)
import sys, json, time, datetime, urllib.parse, asyncio, re, pathlib, collections
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import kiscred as K
import websockets

st, tok, _ = K.http("POST", K.BASE + "/oauth2/tokenP", {"grant_type": "client_credentials", "appkey": K.C["appkey"], "appsecret": K.C["appsecret"]})
if st != 200 or "access_token" not in tok:
    sys.exit(f"token failed {st}")
AUTH = {"authorization": "Bearer " + tok["access_token"], "appkey": K.C["appkey"], "appsecret": K.C["appsecret"], "custtype": "P", "tr_cont": ""}
del tok
D = "/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice"

def q(mk, code, day, hh):
    time.sleep(1.05)
    s, r, _ = K.http("GET", K.BASE + D + "?" + urllib.parse.urlencode({"FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": code, "FID_INPUT_HOUR_1": hh, "FID_INPUT_DATE_1": day, "FID_PW_DATA_INCU_YN": "Y", "FID_FAKE_TICK_INCU_YN": ""}), headers={**AUTH, "tr_id": "FHKST03010230"})
    if s != 200 or not isinstance(r, dict):
        return s, None, []
    return s, (r.get("rt_cd"), r.get("msg_cd"), r.get("msg1")), r.get("output2") or []

def span(rows):
    return f"{rows[-1]['stck_bsop_date']} {rows[-1]['stck_cntg_hour']} ~ {rows[0]['stck_bsop_date']} {rows[0]['stck_cntg_hour']}" if rows else "-"

# 1) J 시각 분포: 12/04 19:59부터 거꾸로 600행
print("== 1) J 005930 정규장 밖 행")
d, h, allr = "20261204", "195900", []
for _ in range(6):
    s, rt, rows = q("J", "005930", d, h)
    if not rows: break
    allr += rows
    o = rows[-1]; k = datetime.datetime.strptime(o["stck_bsop_date"] + o["stck_cntg_hour"], "%Y%m%d%H%M%S") - datetime.timedelta(minutes=1)
    d, h = k.strftime("%Y%m%d"), k.strftime("%H%M%S")
byhour = collections.Counter()
for r in allr:
    hm = r["stck_cntg_hour"][:4]
    if not ("0900" <= hm < "1540"):
        byhour[r["stck_bsop_date"][4:] + " " + hm[:2] + "시"] += 1
print("  받은 행", len(allr), span(allr))
print("  정규장 밖:", dict(sorted(byhour.items())))
ex = [r for r in allr if not ("0900" <= r["stck_cntg_hour"][:4] < "1540")][:3]
for r in ex: print("   예", r["stck_bsop_date"], r["stck_cntg_hour"], r["stck_prpr"], "vol", r["cntg_vol"])

# 2) NX 정규장 안
print("== 2) NX 005930 12/04 15:19 부터")
s, rt, rows = q("NX", "005930", "20261204", "151900")
print("  ", rt, len(rows), span(rows))
print("== 2b) NX 12/04 08:59 (프리 + 전날 애프터)")
s, rt, rows = q("NX", "005930", "20261204", "085900")
print("  ", rt, len(rows), span(rows))
print("== 2c) J 12/04 09:19 (정규장 첫 20분 + 그 앞)")
s, rt, rows = q("J", "005930", "20261204", "091900")
print("  ", rt, len(rows), span(rows), "| 08시대 행", sum(1 for r in rows if r["stck_bsop_date"] == "20261204" and r["stck_cntg_hour"] < "090000"))

# 3) 넥스트레이드에 없는 종목 (코스닥 소형주 몇 개) 에 NX
print("== 3) 작은 종목에 NX")
for code in ("900110", "037230", "001840", "005930"):
    s, rt, rows = q("NX", code, "20261204", "195900")
    s2, rt2, rows2 = q("J", code, "20261204", "153000")
    print("  ", code, "NX:", s, rt, len(rows), span(rows), "| J:", rt2 and rt2[0], len(rows2))

# 4) 실시간 두 가지 같이
print("== 4) 실시간 H0STCNT0 + H0NXCNT0 (005930, 12초)")
def approval():
    s, r, _ = K.http("POST", K.BASE + "/oauth2/Approval", {"grant_type": "client_credentials", "appkey": K.C["appkey"], "secretkey": K.C["appsecret"]})
    return r["approval_key"]
hide = lambda s: re.sub(r"[0-9a-fA-F]{8}-[0-9a-fA-F-]{20,}", "(키 가림)", s)
async def ws_test():
    key = approval()
    WS = "ws://ops.koreainvestment.com:21000/tryitout"
    cnt = collections.Counter(); sample = {}
    async with websockets.connect(WS, ping_interval=None, open_timeout=15) as ws:
        for tr in ("H0STCNT0", "H0NXCNT0"):
            await ws.send(json.dumps({"header": {"approval_key": key, "custtype": "P", "tr_type": "1", "content-type": "utf-8"}, "body": {"input": {"tr_id": tr, "tr_key": "005930"}}}))
        t0 = time.time()
        while time.time() - t0 < 12:
            try:
                m = await asyncio.wait_for(ws.recv(), timeout=0.5)
            except asyncio.TimeoutError:
                continue
            if m[:1] in "01":
                p = m.split("|", 3)
                cnt[p[1]] += int(p[2])
                f = p[3].split("^")
                sample.setdefault(p[1], (len(f), f[:3], f[21], f[33:35]))
            else:
                j = json.loads(m); b = j.get("body", {})
                if j.get("header", {}).get("tr_id") == "PINGPONG":
                    await ws.send(m); continue
                print("   알림", j.get("header", {}).get("tr_id"), b.get("rt_cd"), b.get("msg_cd"), hide(str(b.get("msg1"))[:50]))
    print("   체결 건수", dict(cnt))
    for k, v in sample.items(): print("   ", k, "필드", v[0], "앞", v[1], "CCLD_DVSN", v[2], "33~34", v[3])
asyncio.run(ws_test())
