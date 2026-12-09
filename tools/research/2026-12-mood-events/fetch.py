# 분위기 카드 사건 모으기 (2026-12-09): 일봉 받기
# 바이낸스 현물 klines (BTC·ETH) + 야후 차트 (미국 지수·섹터·금리·달러·엔화·유가·금·VIX·코스피)
# → tools/research/_data/mood/<이름>.json = [[날짜(YYYY-MM-DD), 시, 고, 저, 종], ...]  (이미 받은 파일은 건너뜀)
# 실행: python fetch.py   (저장소의 tools/research/2026-12-mood-events/ 에서)
import json, os, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone, timedelta

OUT = os.path.join(os.path.dirname(__file__), "..", "_data", "mood")
START = datetime(2017, 9, 1, tzinfo=timezone.utc)  # 2018-01 전에 60일 이상 (평소 움직임 계산용)
UA = "fake-trading-power-chart (research)"  # 이름을 밝힌다 (브라우저인 척하지 않는다)

BINANCE = {"BTC": "BTCUSDT", "ETH": "ETHUSDT"}
YAHOO = {
    "QQQ": "QQQ", "SPY": "SPY", "SOXX": "SOXX", "KRE": "KRE",
    "BRENT": "BZ=F", "GOLD": "GC=F", "US10Y": "^TNX", "DXY": "DX-Y.NYB",
    "USDJPY": "JPY=X", "VIX": "^VIX", "KOSPI": "^KS11",
}


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode())


def binance(sym):
    out, t = [], int(START.timestamp() * 1000)
    while True:
        rows = get(f"https://api.binance.com/api/v3/klines?symbol={sym}&interval=1d&startTime={t}&limit=1000")
        if not rows:
            break
        for k in rows:
            d = datetime.fromtimestamp(k[0] / 1000, timezone.utc).strftime("%Y-%m-%d")
            out.append([d, float(k[1]), float(k[2]), float(k[3]), float(k[4])])
        t = rows[-1][0] + 86400000
        if len(rows) < 1000:
            break
        time.sleep(0.3)
    return out


def yahoo(sym):
    p1, p2 = int(START.timestamp()), int(time.time()) + 86400
    q = urllib.parse.quote(sym, safe="")
    for host in ("https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"):
        try:
            j = get(f"{host}/v8/finance/chart/{q}?period1={p1}&period2={p2}&interval=1d&events=history")
            break
        except Exception as e:  # 한쪽이 막히면 다른 쪽
            err = e
    else:
        raise err
    r = j["chart"]["result"][0]
    off = r["meta"].get("gmtoffset", 0)
    qd = r["indicators"]["quote"][0]
    out = []
    for i, ts in enumerate(r["timestamp"]):
        o, h, l, c = qd["open"][i], qd["high"][i], qd["low"][i], qd["close"][i]
        if None in (o, h, l, c):
            continue
        d = datetime.fromtimestamp(ts + off, timezone.utc).strftime("%Y-%m-%d")
        if out and out[-1][0] == d:
            out[-1] = [d, o, h, l, c]
        else:
            out.append([d, o, h, l, c])
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    jobs = [(n, binance, s) for n, s in BINANCE.items()] + [(n, yahoo, s) for n, s in YAHOO.items()]
    for name, fn, sym in jobs:
        path = os.path.join(OUT, f"{name}.json")
        if os.path.exists(path) and "--force" not in sys.argv:
            print(name, "있음")
            continue
        rows = fn(sym)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(rows, f)
        print(name, len(rows), rows[0][0], "~", rows[-1][0])
        time.sleep(0.5)


if __name__ == "__main__":
    main()
