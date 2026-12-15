# 일목 구름 지지 · 저항 채점 (2026-12-14): 일봉 받기 (규칙은 RULES.md)
# 바이낸스 현물 코인 10개 (상장부터) + 야후 주식 22개 · 글 예시 2개 (처음부터)
# → tools/research/_data/ichimoku-cloud/<이름>.json = [[날짜(YYYY-MM-DD), 시, 고, 저, 종, 거래량], ...]  (이미 받은 파일은 건너뜀)
# 실행: python fetch.py [--force]
import json, os, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone, timedelta

EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)  # 윈도에서는 1970년 전 fromtimestamp가 안 됨
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_data", "ichimoku-cloud")
UA = "fake-trading-power-chart (research)"  # 이름을 밝힌다 (브라우저인 척하지 않는다)

COINS = ["BTC", "ETH", "BNB", "XRP", "ADA", "LTC", "LINK", "DOGE", "SOL", "TRX"]
STOCKS = ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "JPM", "XOM", "JNJ", "KO", "WMT",
          "INTC", "IBM", "GE", "C", "BA", "F", "005930.KS", "000660.KS"]
EXAMPLES = ["PLTR", "SNDK"]


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())


def day(ts):
    return (EPOCH + timedelta(seconds=ts)).strftime("%Y-%m-%d")


def binance(base):
    sym = base + "USDT"
    t = int(datetime(2017, 1, 1, tzinfo=timezone.utc).timestamp() * 1000)
    out = []
    while True:
        rows = get(f"https://api.binance.com/api/v3/klines?symbol={sym}&interval=1d&startTime={t}&limit=1000")
        for k in rows:
            out.append([day(k[0] // 1000), float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5])])
        if len(rows) < 1000:
            break
        t = rows[-1][0] + 86400 * 1000
        time.sleep(0.3)
    return out


def yahoo(sym):
    p1 = int(datetime(1960, 1, 1, tzinfo=timezone.utc).timestamp())
    p2 = int(time.time()) + 86400
    q = urllib.parse.quote(sym, safe="")
    err = None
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
    vol = qd.get("volume") or [None] * len(r["timestamp"])
    out = []
    for i, ts in enumerate(r["timestamp"]):
        o, h, l, c = qd["open"][i], qd["high"][i], qd["low"][i], qd["close"][i]
        if None in (o, h, l, c) or h <= 0:
            continue
        row = [day(ts + off), o, h, l, c, vol[i] or 0]
        if out and out[-1][0] == row[0]:
            out[-1] = row
        else:
            out.append(row)
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    jobs = [(c, binance) for c in COINS] + [(s, yahoo) for s in STOCKS + EXAMPLES]
    for name, fn in jobs:
        path = os.path.join(OUT, f"{name}.json")
        if os.path.exists(path) and "--force" not in sys.argv:
            print(name, "있음")
            continue
        rows = fn(name)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(rows, f, separators=(",", ":"))
        print(name, len(rows), rows[0][0], "~", rows[-1][0])
        time.sleep(1)


if __name__ == "__main__":
    main()
