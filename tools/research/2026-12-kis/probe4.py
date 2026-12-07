# 넥스트레이드에 없는 종목을 H0NXCNT0로 구독하면 어떤 답이 오나 (읽기 전용 시세). 키 · 접속키 출력 안 함.
import sys, json, time, asyncio, re, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import kiscred as K
import websockets

s, r, _ = K.http("POST", K.BASE + "/oauth2/Approval", {"grant_type": "client_credentials", "appkey": K.C["appkey"], "secretkey": K.C["appsecret"]})
key = r["approval_key"]
hide = lambda s: re.sub(r"[0-9a-fA-F]{8}-[0-9a-fA-F-]{20,}", "(키 가림)", s)

async def main():
    async with websockets.connect("ws://ops.koreainvestment.com:21000/tryitout", ping_interval=None, open_timeout=15) as ws:
        for tr, code in (("H0NXCNT0", "037230"), ("H0NXCNT0", "900110"), ("H0STCNT0", "037230"), ("H0NXCNT0", "ZZZZZZ"), ("H0NXCNT0", "000660")):
            await ws.send(json.dumps({"header": {"approval_key": key, "custtype": "P", "tr_type": "1", "content-type": "utf-8"}, "body": {"input": {"tr_id": tr, "tr_key": code}}}))
            await asyncio.sleep(0.1)
        t0 = time.time(); cnt = {}
        while time.time() - t0 < 8:
            try:
                m = await asyncio.wait_for(ws.recv(), timeout=0.5)
            except asyncio.TimeoutError:
                continue
            if m[:1] in "01":
                p = m.split("|", 3); f = p[3].split("^")
                cnt[(p[1], f[0])] = cnt.get((p[1], f[0]), 0) + int(p[2]); continue
            j = json.loads(m); h = j.get("header", {}); b = j.get("body", {})
            if h.get("tr_id") == "PINGPONG":
                await ws.send(m); continue
            print(" ", h.get("tr_id"), h.get("tr_key"), b.get("rt_cd"), b.get("msg_cd"), hide(str(b.get("msg1"))[:60]))
        print("  체결", cnt)
asyncio.run(main())
