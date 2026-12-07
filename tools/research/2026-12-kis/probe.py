import asyncio, json, websockets, sys
async def main(url):
    try:
        async with websockets.connect(url, open_timeout=10, ping_interval=None) as ws:
            m = {"header": {"approval_key": "00000000-0000-0000-0000-000000000000", "custtype": "P", "tr_type": "1", "content-type": "utf-8"}, "body": {"input": {"tr_id": "H0STCNT0", "tr_key": "005930"}}}
            await ws.send(json.dumps(m))
            for _ in range(3):
                try:
                    r = await asyncio.wait_for(ws.recv(), 8)
                    print("RECV", r[:400])
                except Exception as e:
                    print("ERR", type(e).__name__, e); break
    except Exception as e:
        print("CONNECT ERR", type(e).__name__, e)
for u in sys.argv[1:]:
    print("==", u); asyncio.run(main(u))
