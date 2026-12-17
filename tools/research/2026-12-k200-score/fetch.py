"""코스피200 단타 점수: 야후 5분봉 60일치 받기 (키 없음). 결과 _data/k200/*.json (git에 안 올라감)
   python fetch.py"""
import json, os, sys, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "_data", "k200"); os.makedirs(OUT, exist_ok=True)
# 선물 지난 5분봉은 한투 키가 있어야 한다 → 1차는 KODEX 200(선물 대신), 레버리지 · 인버스2X(콜 · 풋 대신)
SYMS = {"ks200": "%5EKS200", "k200": "069500.KS", "lev": "122630.KS", "inv": "252670.KS"}
for name, s in SYMS.items():
    u = f"https://query1.finance.yahoo.com/v8/finance/chart/{s}?interval=5m&range=60d"
    r = json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=30))["chart"]["result"][0]
    q = r["indicators"]["quote"][0]
    rows = [[t, o, h, l, c, v] for t, o, h, l, c, v in zip(r["timestamp"], q["open"], q["high"], q["low"], q["close"], q["volume"]) if None not in (o, h, l, c, v)]
    json.dump(rows, open(os.path.join(OUT, name + ".json"), "w")); print(name, len(rows))
