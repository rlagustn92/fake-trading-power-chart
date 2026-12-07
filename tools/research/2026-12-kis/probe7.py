# 실시간 구독 3개 한도가 연결마다인지, 키 전체인지 (읽기 전용 시세). 키 · 접속키 출력 안 함.
# 70초 쉬고 → 연결 A에 3종목 → 연결 B(접속키 따로)에 다른 3종목 → B가 되나
import sys, json, time, asyncio, re, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import kiscred as K
import websockets

hide = lambda s: re.sub(r"[0-9a-fA-F]{8}-[0-9a-fA-F-]{20,}", "(키 가림)", s)
def approval():
    s, r, _ = K.http("POST", K.BASE + "/oauth2/Approval", {"grant_type": "client_credentials", "appkey": K.C["appkey"], "secretkey": K.C["appsecret"]})
    return r["approval_key"]

async def sub_all(ws, key, name, codes):
    for c in codes:
        await ws.send(json.dumps({"header": {"approval_key": key, "custtype": "P", "tr_type": "1", "content-type": "utf-8"}, "body": {"input": {"tr_id": "H0STCNT0", "tr_key": c}}}))
        await asyncio.sleep(0.3)
    t0 = time.time()
    while time.time() - t0 < 3:
        try:
            m = await asyncio.wait_for(ws.recv(), timeout=0.3)
        except asyncio.TimeoutError:
            continue
        if m[:1] in "01":
            continue
        j = json.loads(m); h = j.get("header", {}); b = j.get("body", {})
        if h.get("tr_id") == "PINGPONG":
            await ws.send(m); continue
        print(f"   {name} {h.get('tr_key')} {b.get('rt_cd')} {b.get('msg_cd')} {hide(str(b.get('msg1'))[:40])}")

async def main():
    print("70초 쉼"); await asyncio.sleep(70)
    ka = approval()
    async with websockets.connect("ws://ops.koreainvestment.com:21000/tryitout", ping_interval=None, open_timeout=15) as a:
        await sub_all(a, ka, "A", ["005930", "000660"])
        kb = approval()
        try:
            async with websockets.connect("ws://ops.koreainvestment.com:21000/tryitout", ping_interval=None, open_timeout=15) as b:
                await sub_all(b, kb, "B", ["005380", "051910"])
        except Exception as e:
            print("   B 끊김:", type(e).__name__, str(e)[:80])
        await sub_all(a, ka, "A(다시 확인)", [])
asyncio.run(main())
