# 한투 1분봉(UN 통합 · J KRX)을 앱 규칙대로 5분 · 1시간으로 묶어, 사용자 저장소(복사본)의 야후 5분 · 1시간봉과 같은 시각끼리 비교.
# 읽기 전용 시세만. 키 · 토큰은 출력하지 않는다.
import sys, json, time, datetime, sqlite3, statistics, urllib.parse, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import kiscred as K

DB = sys.argv[1]
CODES = {"005930": "005930.KS", "000660": "000660.KS"}
DAYS = ["20261201", "20261202", "20261203", "20261204"]
st, tok, _ = K.http("POST", K.BASE + "/oauth2/tokenP", {"grant_type": "client_credentials", "appkey": K.C["appkey"], "appsecret": K.C["appsecret"]})
if st != 200 or "access_token" not in tok:
    sys.exit(f"token failed {st}")
AUTH = {"authorization": "Bearer " + tok["access_token"], "appkey": K.C["appkey"], "appsecret": K.C["appsecret"], "custtype": "P", "tr_cont": ""}
del tok
D = "/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice"

def unix(d, h):
    return int(datetime.datetime(int(d[:4]), int(d[4:6]), int(d[6:]), int(h[:2]), int(h[2:4]), int(h[4:]), tzinfo=datetime.timezone.utc).timestamp()) - 9 * 3600

def q(mk, code, day, hh):
    for _ in range(4):
        time.sleep(1.05)
        s, r, _ = K.http("GET", K.BASE + D + "?" + urllib.parse.urlencode({"FID_COND_MRKT_DIV_CODE": mk, "FID_INPUT_ISCD": code, "FID_INPUT_HOUR_1": hh, "FID_INPUT_DATE_1": day, "FID_PW_DATA_INCU_YN": "Y", "FID_FAKE_TICK_INCU_YN": ""}), headers={**AUTH, "tr_id": "FHKST03010230"})
        if s == 200 and isinstance(r, dict) and r.get("rt_cd") == "0":
            return r.get("output2") or []
        time.sleep(2)
    sys.exit(f"query failed {s}")

def minutes(mk, code, start_day, end_day, end_hour):
    lo = unix(start_day, "000000")
    d, h = end_day, end_hour
    got = {}
    while True:
        rows = [r for r in q(mk, code, d, h) if float(r.get("stck_prpr") or 0) > 0]
        if not rows:
            break
        for r in rows:
            t = unix(r["stck_bsop_date"], r["stck_cntg_hour"])
            if t >= lo:
                got[t] = (float(r["stck_oprc"]), float(r["stck_hgpr"]), float(r["stck_lwpr"]), float(r["stck_prpr"]), float(r["cntg_vol"]))
        oldest = min(unix(r["stck_bsop_date"], r["stck_cntg_hour"]) for r in rows)
        if oldest <= lo:
            break
        k = datetime.datetime.fromtimestamp(oldest - 60 + 9 * 3600, datetime.timezone.utc)
        d, h = k.strftime("%Y%m%d"), k.strftime("%H%M%S")
    return got

def agg(m, span, keep=lambda tod: True):
    out = {}
    for t in sorted(m):
        tod = (t + 9 * 3600) % 86400
        if not keep(tod):
            continue
        b = t - (t + 9 * 3600) % span  # 한국 시각 기준 정각 묶음 (5분 · 1시간은 09:00 기준과 같다)
        o, h, l, c, v = m[t]
        if b not in out:
            out[b] = [o, h, l, c, v]
        else:
            x = out[b]; x[1] = max(x[1], h); x[2] = min(x[2], l); x[3] = c; x[4] += v
    return out

RTH = lambda tod: 9 * 3600 <= tod < 15 * 3600 + 40 * 60
db = sqlite3.connect(DB)
lo, hi = unix(DAYS[0], "000000"), unix(DAYS[-1], "235959")
f = lambda t: datetime.datetime.fromtimestamp(t + 9 * 3600, datetime.timezone.utc).strftime("%m-%d %H:%M")

def cmp(name, mine, yh):
    keys = sorted(set(mine) & set(yh))
    only_m = sorted(set(mine) - set(yh)); only_y = sorted(set(yh) - set(mine))
    eq = {k: 0 for k in "OHLC"}; worst = {k: (0, None) for k in "OHLC"}; vr = []
    for t in keys:
        a, b = mine[t], yh[t]
        for i, k in enumerate("OHLC"):
            if abs(a[i] - b[i]) < 1e-9:
                eq[k] += 1
            else:
                d = abs(a[i] - b[i]) / b[i] * 100
                if d > worst[k][0]:
                    worst[k] = (d, f(t))
        if b[4] > 0:
            vr.append(a[4] / b[4])
    n = len(keys)
    print(f"  {name}: 같은 시각 {n}개 · 한투에만 {len(only_m)} · 야후에만 {len(only_y)}")
    print("     같은 값 " + " ".join(f"{k} {eq[k]}/{n}" for k in "OHLC") + " · 가장 큰 차이 " + " ".join(f"{k} {worst[k][0]:.2f}%({worst[k][1]})" for k in "OHLC" if worst[k][1]))
    if vr:
        print(f"     거래량 한투÷야후 중앙 {statistics.median(vr):.3f} (최소 {min(vr):.2f} · 최대 {max(vr):.2f})")
    if only_y[:3]: print("     야후에만:", [f(t) for t in only_y[:6]])
    if only_m[:3]: print("     한투에만:", [f(t) for t in only_m[:6]])

for code, sym in CODES.items():
    un = minutes("UN", code, DAYS[0], DAYS[-1], "200000")
    j = minutes("J", code, DAYS[0], DAYS[-1], "153100")
    ts = sorted(un)
    starts = [x for x in ts if (x + 9 * 3600) % 60]
    print(f"\n{sym}: 한투 UN 1분 {len(un)}개 · J 1분 {len(j)}개 · 분 단위 아닌 시각 {len(starts)}")
    for tf, span in (("5m", 300), ("1h", 3600)):
        rows = db.execute("select t,o,h,l,c,v from bars where sym=? and tf=? and t>=? and t<=?", (sym, tf, lo, hi)).fetchall()
        yh = {r[0]: r[1:] for r in rows}
        odd = [r[0] for r in rows if (r[0] + 9 * 3600) % span]
        print(f" {tf} 야후 저장 {len(yh)}개 (묶음 시각이 안 맞는 봉 {len(odd)}{': ' + ', '.join(f(t) for t in odd[:4]) if odd else ''})")
        keep = RTH if tf == "1h" else RTH
        cmp("UN(통합) 정규장", agg(un, span, keep), yh)
        cmp("J(KRX)  정규장", agg(j, span, keep), yh)
    # 프리 · 애프터 (UN에만): 날마다 개수
    for d in DAYS:
        a = unix(d, "000000")
        pre = sum(1 for t in un if a <= t < a + 86400 and (t - a) < 9 * 3600)
        aft = sum(1 for t in un if a <= t < a + 86400 and (t - a) >= 15 * 3600 + 40 * 60)
        print(f"   {d} 프리 1분 {pre}개 · 애프터 1분 {aft}개")
