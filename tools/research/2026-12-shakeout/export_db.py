# 앱 저장소(market.db 복사본)에서 QQQ 5분봉을 꺼낸다 (2026-12-13 변곡점 채점용)
# 실행: python export_db.py <market.db 복사본>   → tools/research/_data/shakeout/QQQ_5m.json
#   = [[UTC 초(봉 시작), 뉴욕 날짜 "YYYY-MM-DD", 뉴욕 하루 중 분, 시, 고, 저, 종, 거래량], ...]
# 앱이 켜져 있을 수 있으니 원본이 아니라 복사본(market.db + -wal + -shm)을 준다. 읽기만 한다.
import json, os, sqlite3, sys
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")  # 서머타임은 시간대 규칙이 알아서 (3월 둘째 일요일 ~ 11월 첫째 일요일)
OUT = os.path.join(os.path.dirname(__file__), "..", "_data", "shakeout", "QQQ_5m.json")


def main(db):
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    out = []
    for t, o, h, l, c, v in con.execute("select t, o, h, l, c, v from bars where sym='QQQ' and tf='5m' order by t"):
        d = datetime.fromtimestamp(t, timezone.utc).astimezone(NY)
        out.append([t, d.strftime("%Y-%m-%d"), d.hour * 60 + d.minute, o, h, l, c, v or 0])
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f)
    print(len(out), "봉", out[0][1], "~", out[-1][1])


if __name__ == "__main__":
    main(sys.argv[1])
