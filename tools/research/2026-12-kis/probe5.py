# 한투 실시간 구독 한도 재기 (읽기 전용 시세). 키 · 접속키 출력 안 함.
# 70초 쉬고 (앞 시험 연결이 서버에서 정리되게) → 연결 1: 8종목을 1초 간격으로 구독 → 닫고 70초 → 연결 2: 8종목을 0.05초 간격
import sys, json, time, asyncio, re, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import kiscred as K
import websockets

hide = lambda s: re.sub(r"[0-9a-fA-F]{8}-[0-9a-fA-F-]{20,}", "(키 가림)", s)
CODES = ["005930", "000660", "035420", "005380", "051910", "006400", "035720", "068270"]

def approval():
    s, r, _ = K.http("POST", K.BASE + "/oauth2/Approval", {"grant_type": "client_credentials", "appkey": K.C["appkey"], "secretkey": K.C["appsecret"]})
    return r["approval_key"]

async def session(name, gap):
    key = approval()
    ok = fail = 0
    async with websockets.connect("ws://ops.koreainvestment.com:21000/tryitout", ping_interval=None, open_timeout=15) as ws:
        async def reader(until):
            nonlocal ok, fail
            while time.time() < until:
                try:
                    m = await asyncio.wait_for(ws.recv(), timeout=0.2)
                except asyncio.TimeoutError:
                    continue
                if m[:1] in "01":
                    continue
                j = json.loads(m); h = j.get("header", {}); b = j.get("body", {})
                if h.get("tr_id") == "PINGPONG":
                    await ws.send(m); continue
                good = b.get("rt_cd") == "0"
                ok += good; fail += not good
                print(f"   {name} {h.get('tr_id')} {h.get('tr_key')} {b.get('rt_cd')} {b.get('msg_cd')} {hide(str(b.get('msg1'))[:40])}")
        for code in CODES:
            await ws.send(json.dumps({"header": {"approval_key": key, "custtype": "P", "tr_type": "1", "content-type": "utf-8"}, "body": {"input": {"tr_id": "H0STCNT0", "tr_key": code}}}))
            await reader(time.time() + gap)
        await reader(time.time() + 3)
    print(f"  {name}: 성공 {ok} · 실패 {fail}")

async def main():
    print("70초 쉼"); await asyncio.sleep(70)
    await session("1초 간격", 1.0)
    print("70초 쉼"); await asyncio.sleep(70)
    await session("0.05초 간격", 0.05)
asyncio.run(main())
