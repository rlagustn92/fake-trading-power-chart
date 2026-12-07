# 두 PC 실험 2: A가 먼저 접속키를 받아 연결 · 구독해 체결을 받는 중에, B(다른 PC)가 접속키를 새로 받아 연결 · 구독하면
# ① A는 계속 받나 / 끊기나 ② A가 종목을 하나 더 구독하면 되나 ③ A가 닫힌 뒤 같은 옛 접속키로 다시 붙으면 되나.
# 읽기 전용 체결 시세만. 키 · 접속키는 출력하지 않는다 (서버 글에 섞여 오는 키 모양 글자는 가린다).
import asyncio, json, re, sys, time, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import kiscred as K
import websockets

WS = "ws://ops.koreainvestment.com:31000/tryitout" if K.C.get("demo") else "ws://ops.koreainvestment.com:21000/tryitout"
CODE, CODE2 = "005930", "000660"
T0 = time.time()
ts = lambda: f"{time.time() - T0:5.1f}s"
hide = lambda s: re.sub(r"[0-9a-fA-F]{8}-[0-9a-fA-F-]{20,}", "(키 가림)", s)

def approval():
    st, r, _ = K.http("POST", K.BASE + "/oauth2/Approval", {"grant_type": "client_credentials", "appkey": K.C["appkey"], "secretkey": K.C["appsecret"]})
    if st != 200 or not isinstance(r, dict) or not r.get("approval_key"):
        sys.exit(f"approval failed {st}")
    return r["approval_key"]

def sub(key, code, kind="1"):
    return json.dumps({"header": {"approval_key": key, "custtype": "P", "tr_type": kind, "content-type": "utf-8"}, "body": {"input": {"tr_id": "H0UNCNT0", "tr_key": code}}})

stats = {}
async def run(name, key, stop, extra=None):
    st = stats[name] = {"trades": 0, "closed": None}
    try:
        async with websockets.connect(WS, ping_interval=None, open_timeout=15) as ws:
            print(ts(), name, "연결됨")
            await ws.send(sub(key, CODE))
            while not stop.is_set():
                if extra and extra.is_set():
                    extra.clear()
                    print(ts(), name, f"{CODE2} 하나 더 구독 보냄 (같은 옛 접속키)")
                    await ws.send(sub(key, CODE2))
                try:
                    m = await asyncio.wait_for(ws.recv(), timeout=0.3)
                except asyncio.TimeoutError:
                    continue
                if m[:1] in ("0", "1"):
                    st["trades"] += 1
                    continue
                try:
                    j = json.loads(m)
                except Exception:
                    print(ts(), name, "모르는 글", hide(m[:60])); continue
                tr = j.get("header", {}).get("tr_id")
                if tr == "PINGPONG":
                    await ws.send(m); print(ts(), name, "핑퐁"); continue
                b = j.get("body", {})
                print(ts(), name, "알림:", hide(f"{tr} {j.get('header', {}).get('tr_key', '')} rt={b.get('rt_cd')} {b.get('msg_cd')} {str(b.get('msg1'))[:70]}"))
        st["closed"] = ts() + " 우리가 닫음"
    except websockets.ConnectionClosed as e:
        st["closed"] = f"{ts()} 서버가 끊음 code={e.code} {hide(str(e.reason)[:60])}"
    except Exception as e:
        st["closed"] = f"{ts()} 오류 {type(e).__name__}: {hide(str(e)[:80])}"
    print(ts(), name, "끝:", st["closed"])

async def main():
    ka = approval()
    sa, more = asyncio.Event(), asyncio.Event()
    ta = asyncio.create_task(run("A", ka, sa, more))
    await asyncio.sleep(8)
    na = stats["A"]["trades"]
    print(ts(), f"A 8초 체결 {na}건 → 이제 B가 접속키를 새로 받음 (다른 PC가 켜진 것)")
    kb = approval()
    sb = asyncio.Event()
    tb = asyncio.create_task(run("B", kb, sb))
    await asyncio.sleep(15)
    print(ts(), f"B 뒤 15초: A 체결 +{stats['A']['trades'] - na}, B 체결 {stats['B']['trades']}")
    n2 = stats["A"]["trades"]
    more.set()
    await asyncio.sleep(8)
    print(ts(), f"A 추가 구독 뒤 8초: A 체결 +{stats['A']['trades'] - n2}")
    sa.set(); await ta
    # ③ 옛 접속키로 새로 연결
    sc = asyncio.Event()
    tc = asyncio.create_task(run("A2", ka, sc))
    await asyncio.sleep(6)
    sc.set(); await tc
    print(ts(), f"A2(옛 접속키로 새 연결) 체결 {stats['A2']['trades']}, B 체결 누적 {stats['B']['trades']}")
    sb.set(); await tb

asyncio.run(main())
