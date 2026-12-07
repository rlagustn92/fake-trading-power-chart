# 같은 한투 키로 실시간 연결 두 개 (= PC 두 대) 를 열면 어떻게 되나. 읽기 전용 체결 시세만. 키 · 접속키는 출력하지 않는다.
# A 연결 → 구독 → 8초 뒤 B 연결(B는 접속키를 따로 받음 = 다른 PC) → 구독 → 20초 지켜봄 → A 닫음 → B가 계속 받는지 15초 → 끝
import asyncio, json, sys, time, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import importlib.util

spec = importlib.util.spec_from_file_location("p2", pathlib.Path(__file__).parent / "probe2.py")
# probe2는 불러오면 토큰을 받는다 (같은 날이면 같은 토큰) — 여기서는 creds와 http만 쓴다
import probe2 as P
import websockets

WS = "ws://ops.koreainvestment.com:31000/tryitout" if P.C.get("demo") else "ws://ops.koreainvestment.com:21000/tryitout"
CODE = sys.argv[1] if len(sys.argv) > 1 else "005930"
T0 = time.time()
def ts(): return f"{time.time() - T0:5.1f}s"

def approval():
    st, r, _ = P.http("POST", P.BASE + "/oauth2/Approval", {"grant_type": "client_credentials", "appkey": P.C["appkey"], "secretkey": P.C["appsecret"]})
    if st != 200 or not isinstance(r, dict) or not r.get("approval_key"):
        sys.exit(f"approval failed {st}")
    return r["approval_key"]

def sub(key, code, kind="1"):
    return json.dumps({"header": {"approval_key": key, "custtype": "P", "tr_type": kind, "content-type": "utf-8"}, "body": {"input": {"tr_id": "H0UNCNT0", "tr_key": code}}})

stats = {}
async def run(name, key, stop):
    stats[name] = {"trades": 0, "sys": [], "closed": None}
    try:
        async with websockets.connect(WS, ping_interval=None, open_timeout=15) as ws:
            print(ts(), name, "연결됨")
            await ws.send(sub(key, CODE))
            while not stop.is_set():
                try:
                    m = await asyncio.wait_for(ws.recv(), timeout=0.5)
                except asyncio.TimeoutError:
                    continue
                if m[:1] in ("0", "1"):
                    stats[name]["trades"] += 1
                    continue
                try:
                    j = json.loads(m)
                except Exception:
                    print(ts(), name, "모르는 글", m[:60]); continue
                tr = j.get("header", {}).get("tr_id")
                if tr == "PINGPONG":
                    await ws.send(m); continue
                b = j.get("body", {})
                line = f"{tr} rt={b.get('rt_cd')} {b.get('msg_cd')} {str(b.get('msg1'))[:60]}"
                stats[name]["sys"].append((ts(), line))
                print(ts(), name, "알림:", line)
        stats[name]["closed"] = ts() + " 우리가 닫음"
    except websockets.ConnectionClosed as e:
        stats[name]["closed"] = f"{ts()} 서버가 끊음 code={e.code} reason={str(e.reason)[:60]}"
    except Exception as e:
        stats[name]["closed"] = f"{ts()} 오류 {type(e).__name__}: {str(e)[:80]}"
    print(ts(), name, "끝:", stats[name]["closed"])

async def main():
    ka = approval()
    kb = approval()
    print("접속키 두 번 받음 · 같은 값인가:", ka == kb)
    sa, sb = asyncio.Event(), asyncio.Event()
    ta = asyncio.create_task(run("A", ka, sa))
    await asyncio.sleep(8)
    na = stats["A"]["trades"]
    print(ts(), f"A 8초 동안 체결 {na}건 → B 연결 시작")
    tb = asyncio.create_task(run("B", kb, sb))
    await asyncio.sleep(20)
    print(ts(), f"20초 뒤: A 체결 누적 {stats['A']['trades']} (B 연결 뒤 {stats['A']['trades'] - na}), B 체결 {stats['B']['trades']}")
    sa.set(); await ta
    nb = stats["B"]["trades"]
    await asyncio.sleep(15)
    print(ts(), f"A 닫고 15초: B 체결 {stats['B']['trades'] - nb}건 더")
    sb.set(); await tb

asyncio.run(main())
