# 구독 해제가 자리를 비우나 · KRX(H0STCNT0) · 넥스트레이드(H0NXCNT0)를 섞어도 한도 3인가 (읽기 전용 시세). 키 · 접속키 출력 안 함.
import sys, json, time, asyncio, re, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import kiscred as K
import websockets

hide = lambda s: re.sub(r"[0-9a-fA-F]{8}-[0-9a-fA-F-]{20,}", "(키 가림)", s)
def approval():
    s, r, _ = K.http("POST", K.BASE + "/oauth2/Approval", {"grant_type": "client_credentials", "appkey": K.C["appkey"], "secretkey": K.C["appsecret"]})
    return r["approval_key"]

async def send(ws, key, tr_type, tr, code, label):
    await ws.send(json.dumps({"header": {"approval_key": key, "custtype": "P", "tr_type": tr_type, "content-type": "utf-8"}, "body": {"input": {"tr_id": tr, "tr_key": code}}}))
    t0 = time.time()
    while time.time() - t0 < 2:
        try:
            m = await asyncio.wait_for(ws.recv(), timeout=0.3)
        except asyncio.TimeoutError:
            continue
        if m[:1] in "01":
            continue
        j = json.loads(m); h = j.get("header", {}); b = j.get("body", {})
        if h.get("tr_id") == "PINGPONG":
            await ws.send(m); continue
        print(f"   {label}: {h.get('tr_id')} {h.get('tr_key')} {b.get('rt_cd')} {b.get('msg_cd')} {hide(str(b.get('msg1'))[:40])}", flush=True)

async def main():
    k = approval()
    async with websockets.connect("ws://ops.koreainvestment.com:21000/tryitout", ping_interval=None, open_timeout=15) as ws:
        await send(ws, k, "1", "H0STCNT0", "005930", "1 KRX 삼성")
        await send(ws, k, "1", "H0STCNT0", "000660", "2 KRX 하이닉스")
        await send(ws, k, "1", "H0NXCNT0", "005380", "3 NXT 현대차")
        await send(ws, k, "1", "H0NXCNT0", "051910", "4 NXT LG화학 (넘침?)")
        await send(ws, k, "2", "H0STCNT0", "005930", "5 KRX 삼성 해제")
        await send(ws, k, "1", "H0NXCNT0", "005930", "6 NXT 삼성 (자리 비었나?)")
        await send(ws, k, "1", "H0NXCNT0", "051910", "7 NXT LG화학 (다시 넘침?)")
asyncio.run(main())
