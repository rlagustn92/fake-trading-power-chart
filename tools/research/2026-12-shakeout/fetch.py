# 개미 털기 지표 채점 (2026-12-13): 일봉 받기
# 야후 차트 — QQQ(1999~, 거래량 포함) · 나스닥100 지수 ^NDX(1985~, QQQ가 따라가는 지수) · 3개월 국채 ^IRX(정책금리 대용) · 10년 국채 ^TNX
# → tools/research/_data/shakeout/<이름>.json = [[날짜(YYYY-MM-DD), 시, 고, 저, 종, 거래량], ...]  (이미 받은 파일은 건너뜀)
# 실행: python fetch.py [--force]   (저장소의 tools/research/2026-12-shakeout/ 에서)
import json, os, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone, timedelta

EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)  # 윈도에서는 1970년 전 fromtimestamp가 안 됨

OUT = os.path.join(os.path.dirname(__file__), "..", "_data", "shakeout")
UA = "fake-trading-power-chart (research)"  # 이름을 밝힌다 (브라우저인 척하지 않는다)
YAHOO = {"QQQ": "QQQ", "NDX": "^NDX", "IRX": "^IRX", "TNX": "^TNX"}
START = int(datetime(1960, 1, 1, tzinfo=timezone.utc).timestamp())


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())


def yahoo(sym):
    p2 = int(time.time()) + 86400
    q = urllib.parse.quote(sym, safe="")
    err = None
    for host in ("https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"):
        try:
            j = get(f"{host}/v8/finance/chart/{q}?period1={START}&period2={p2}&interval=1d&events=history")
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
        v = (qd.get("volume") or [None] * len(r["timestamp"]))[i] or 0
        if None in (o, h, l, c):
            continue
        d = (EPOCH + timedelta(seconds=ts + off)).strftime("%Y-%m-%d")
        row = [d, o, h, l, c, v]
        if out and out[-1][0] == d:
            out[-1] = row
        else:
            out.append(row)
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, sym in YAHOO.items():
        path = os.path.join(OUT, f"{name}.json")
        if os.path.exists(path) and "--force" not in sys.argv:
            print(name, "있음")
            continue
        rows = yahoo(sym)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(rows, f)
        print(name, len(rows), rows[0][0], "~", rows[-1][0])
        time.sleep(1)


if __name__ == "__main__":
    main()
