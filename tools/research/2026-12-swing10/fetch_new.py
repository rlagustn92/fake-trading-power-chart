"""확인 시험용 새 종목 받기 (키 없음).  python fetch_new.py"""
import json, os, time, urllib.request
from data import O
from concurrent.futures import ThreadPoolExecutor as TP
G = lambda u: json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=60))
COINS = ["BNB", "XRP", "DOGE", "ADA", "LINK", "LTC", "AVAX", "BCH"]
US = ["QQQ", "SPY", "TQQQ", "SOXX", "NVDA", "TSLA", "MU", "AMD", "AAPL", "COIN"]; KR = {"069500.KS": "KODEX 200", "005380.KS": "현대차", "035420.KS": "네이버", "035720.KS": "카카오", "051910.KS": "LG화학", "006400.KS": "삼성SDI", "042660.KS": "한화오션", "012450.KS": "한화에어로"}
END = 1797465600000
def coin(s):
    f = os.path.join(O, s + "_4h.json"); r = []; t = 1567296000000
    if os.path.exists(f): return s, "있음"
    while t < END:
        j = G(f"https://fapi.binance.com/fapi/v1/klines?symbol={s}USDT&interval=4h&startTime={t}&endTime={END-1}&limit=1500")
        if not j: break
        r += [[int(k[0]) // 1000] + [float(v) for v in k[1:6]] for k in j]; t = j[-1][0] + 1; time.sleep(.4)
        if len(j) < 1500: break
    json.dump(r, open(f, "w")); return s, len(r)
def yh(s):
    f = os.path.join(O, s + ".json")
    if os.path.exists(f): return s, "있음"
    j = G(f"https://query1.finance.yahoo.com/v8/finance/chart/{s}?interval=1d&period1=1104537600&period2=1797465600&events=div"); json.dump(j, open(f, "w")); return s, len(j["chart"]["result"][0]["timestamp"])
if __name__ == "__main__":
    for s in COINS: print(*coin(s))
    for s in US + list(KR): print(*yh(s)); time.sleep(.3)
