"""코스피200 선물 근월물의 가격 · 거래량 · 미결제약정을 장중 15초마다 저장 (한투 시세 조회만, 주문 · 계좌 없음).
   → _data/k200/live/oi_<날짜>.csv (시각, 종목, 가격, 누적 거래량, 미결제약정, 전날보다 증감)   python record_oi.py
   08:45 전에 켜면 기다렸다 시작, 15:45에 스스로 끝난다. 두 번 켜면 나중 것이 바로 끝난다. 끄기: Ctrl+C"""
import csv, datetime as dt, os, socket, sys, time
STEP, OPEN, CLOSE = 15, dt.time(8, 45), dt.time(15, 45, 30)
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "k200", "live"); os.makedirs(OUT, exist_ok=True)
def say(*a): print(dt.datetime.now().strftime("%H:%M:%S"), *a, flush=True)
def front(d):
    """근월물 코드: 3 · 6 · 9 · 12월 둘째 목요일이 만기 (만기일까지 그 종목)"""
    y = d.year
    while True:
        for m in (3, 6, 9, 12):
            f = dt.date(y, m, 1); e = f + dt.timedelta(days=(3 - f.weekday()) % 7 + 7)
            if e >= d: return f"A01{y % 10}{m:02d}"
        y += 1
if __name__ == "__main__":
    now = dt.datetime.now()
    if now.weekday() > 4: sys.exit("주말")
    if now.time() >= CLOSE: sys.exit("오늘 장 끝남")
    lock = socket.socket()  # 같은 PC에서 하나만
    try: lock.bind(("127.0.0.1", 47613))
    except OSError: sys.exit("이미 켜져 있음")
    import kisfo as Q
    while dt.datetime.now().time() < OPEN: time.sleep(5)
    code = front(now.date()); path = os.path.join(OUT, now.strftime("oi_%Y%m%d.csv")); fresh = not os.path.exists(path); n = bad = 0; last_vol = None; moved = time.time()
    with open(path, "a", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        if fresh: w.writerow(["time", "code", "price", "volume", "oi", "oi_chg"])
        say("시작", code)
        while dt.datetime.now().time() < CLOSE:
            t0 = time.time()
            try:
                o = Q.price("F", code).get("output1") or {}; v = int(float(o["acml_vol"]))
                w.writerow([dt.datetime.now().strftime("%H:%M:%S"), code, o["futs_prpr"], v, o["hts_otst_stpl_qty"], o["otst_stpl_qty_icdc"]]); f.flush(); n += 1; bad = 0
                if v != last_vol: last_vol = v; moved = time.time()
                if n % 120 == 1: say(n, "줄", o["futs_prpr"], v, o["hts_otst_stpl_qty"])
            except (Exception, SystemExit) as e:  # 끊겨도 다음 차례에 다시. 토큰이 만료됐으면 새로
                bad += 1; say("실패", bad, str(e)[:120])
                if bad % 5 == 0: Q._auth = None; time.sleep(60)
            if time.time() - moved > 1800 and dt.datetime.now().time() < dt.time(15, 30): say("30분 동안 거래 없음 → 쉬는 날로 보고 끝"); break
            time.sleep(max(0, STEP - (time.time() - t0)))
    say("끝", n, "줄")
