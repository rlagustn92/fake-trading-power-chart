"""개발용 서버: web/ 화면을 브라우저에서 앱과 똑같이 돌려 보기 위한 것 (EXE에는 들어가지 않는다).

- /__invoke/<명령>  : Rust 명령(저장소·설정 파일 등)을 흉내 낸다. 저장소는 tools/dev-data/market.db (앱 데이터와 따로)
- /__proxy?url=...  : 브라우저 CORS를 피해서 시세 주소를 대신 부른다 (앱의 허용 목록과 같은 주소만)
알파카는 개발 서버에서 쓰지 않는다(키를 파일·환경변수에 두지 않기 위해) → 분봉 미국 주식은 EXE에서 확인.

실행: python tools/devserver.py 5280
  (FAKE TRADING은 5280. 원본 POWER CHART AND BACKTEST는 5180 — 같은 주소를 쓰면 브라우저 저장이 섞인다)
"""
import datetime
import io
import json
import math
import os
import re
import sqlite3
import struct
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
GUIDE = ROOT / "docs" / "guide"  # 0.77.0 쉬운 설명서 (진짜 주소는 GitHub Pages, 여기서는 /guide/)
DATA = ROOT / "tools" / "dev-data"
DATA.mkdir(parents=True, exist_ok=True)
ALLOWED_HOSTS = {
    "query1.finance.yahoo.com",
    "query2.finance.yahoo.com",
    "fapi.binance.com",
    "m.stock.naver.com",
    "api.stock.naver.com",
    "www.okx.com",
    "api.hyperliquid.xyz",
    "api.bybit.com",  # 0.44.0 🐋 고래 데이터 (종목 확인 · 롱숏 비율)
    "api.bitget.com",
    "api.gateio.ws",
    "api.upbit.com",  # 0.54.0 큰 흐름 창 업비트 줄 (누를 때만 · 시세 조회만)
    "api.alternative.me",  # 0.62.0 🌡 분위기 카드 코인 공포·탐욕 (키 없음 · 하루 한 번)
    "cdn.cboe.com",
    "production.dataviz.cnn.io",
    "api.nasdaq.com",
    "nfs.faireconomy.media",
    "markets.newyorkfed.org",
    "www.federalreserve.gov",
    "www.clevelandfed.org",
}

SCHEMA = """
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS bars (sym TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL,
  o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, v REAL NOT NULL, PRIMARY KEY (sym, tf, t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS events (sym TEXT NOT NULL, kind TEXT NOT NULL, t INTEGER NOT NULL, a REAL NOT NULL, b REAL NOT NULL,
  PRIMARY KEY (sym, kind, t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS footprint (sym TEXT NOT NULL, t INTEGER NOT NULL, d TEXT NOT NULL, PRIMARY KEY (sym, t));
CREATE TABLE IF NOT EXISTS liqs (coin TEXT NOT NULL, t INTEGER NOT NULL, ex INTEGER NOT NULL, side INTEGER NOT NULL, px REAL NOT NULL, usd REAL NOT NULL,
  PRIMARY KEY (coin, t, ex, side, px)) WITHOUT ROWID;
"""
lock = threading.Lock()
conn = sqlite3.connect(DATA / "market.db", check_same_thread=False)
conn.executescript(SCHEMA)


def safe(name):
    ok = name and not name.startswith(".") and all(c.isalnum() or c in "_-." for c in name)
    if not ok:
        raise ValueError(f"잘못된 파일 이름: {name}")
    return DATA / name


def fmt_q(x):
    """수량 글자: 유효 숫자 9자리, 0은 빈칸 (footprint.js fmtQ)"""
    if not x:
        return ""
    v = float(f"{x:.9g}")
    return str(int(v)) if v.is_integer() and abs(v) < 1e15 else repr(v)


def archive_pieces(data, day0):
    """바이낸스 날짜별 체결 zip → 그날 1분 조각 [(t, 글자)] 1,440개 + 체결 수 (fparchive.rs day_pieces와 같음)"""
    z = zipfile.ZipFile(io.BytesIO(data))
    mins = {}
    trades = 0
    with z.open(z.infolist()[0]) as f:
        for raw in io.TextIOWrapper(f, encoding="utf-8"):
            p = raw.rstrip().split(",")
            if len(p) < 7 or not p[0][:1].isdigit():
                continue
            try:
                price, q, t = float(p[1]), float(p[2]), int(p[5])
            except ValueError:
                continue
            if t > 10**14:
                t //= 1000
            mt = t // 60000 * 60
            if mt < day0 or mt >= day0 + 86400 or price <= 0:
                continue
            m = mins.get(mt)
            if m is None:
                qe = math.floor(math.log10(price * 0.00005))
                m = mins[mt] = [0, qe, 10.0**qe, {}]
            k = math.floor(price / m[2] + 1e-6)
            c = m[3].setdefault(k, [0.0, 0.0])
            c[1 if p[6].strip().lower() == "true" else 0] += q
            m[0] += 1
            trades += 1
    rows = []
    for i in range(1440):
        mt = day0 + i * 60
        m = mins.get(mt)
        if not m:
            rows.append((mt, "0|"))
            continue
        ks = sorted(m[3])
        body = ",".join(f"{k - ks[0]}:{fmt_q(m[3][k][0])}:{fmt_q(m[3][k][1])}" for k in ks)
        rows.append((mt, f"{m[0]}|{m[1]}|{ks[0]}|{body}"))
    return rows, trades


def need_int(a, key, name, kind="i64"):
    """Rust 명령의 정수 칸(i64·u32)은 소수가 오면 명령 자체를 거절한다 → 개발 서버도 같은 말로 거절한다.
    0.38.1: 여기서는 소수 시각을 받아 줘서, EXE에서만 📡 실시간 판이 1초마다 실패하던 것을 못 봤다"""
    v = a.get(key)
    if v is None or (isinstance(v, int) and not isinstance(v, bool)):
        return v
    raise RuntimeError(f"invalid args `{key}` for command `{name}`: invalid type: floating point `{v}`, expected {kind}")


def cmd(name, a, raw=None, headers=None):
    """명령 실행 → (값, 바이너리 여부)"""
    if name == "append_log":
        (DATA / "logs").mkdir(exist_ok=True)
        with open(DATA / "logs" / "app.log", "a", encoding="utf-8") as f:
            f.write(a["line"] + "\n")
        print(a["line"][:200])
        return None, False
    if name == "load_json":
        p = safe(a["name"])
        return (p.read_text(encoding="utf-8") if p.exists() else None), False
    if name == "save_json":
        safe(a["name"]).write_text(a["data"], encoding="utf-8")
        return None, False
    if name == "load_market_board_stocklist":
        p = Path(os.environ.get("APPDATA", "")) / "market-board" / "stocks_all.json"
        return (p.read_text(encoding="utf-8") if p.exists() else None), False
    if name in ("set_fullscreen", "set_zoom", "open_folder"):
        return None, False
    if name == "save_export":
        n = a["name"]
        safe(n).write_bytes(a["text"].encode("utf-8-sig"))
        return str(DATA / n), False
    if name == "save_capture":
        n = headers.get("name", "chart.png")
        safe(n).write_bytes(raw)
        return str(DATA / n), False
    if name == "upbit_get":
        # 0.55.0: src-tauri/src/upbit.rs와 같은 일. 주소 두 개만 (Origin 머리글 없이)
        url = {"markets": "https://api.upbit.com/v1/market/all?is_details=true", "tickers": "https://api.upbit.com/v1/ticker/all?quote_currencies=KRW"}.get(a.get("kind"))
        if not url:
            raise RuntimeError(f"업비트에서 받을 수 없는 것: {a.get('kind')}")
        req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "fake-trading-power-chart (devserver)"})
        try:
            return urllib.request.urlopen(req, timeout=20).read().decode("utf-8"), False
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"HTTP {e.code} {url}")
    if name in ("fp_archive_size", "fp_archive"):
        # 풋프린트 2일 지난 봉 (0.51.0): src-tauri/src/fparchive.rs와 같은 일 (바이낸스 날짜별 체결 zip → 1분 조각 1,440개)
        sym, day = a["sym"], a["day"]
        if not re.fullmatch(r"[A-Z0-9]{1,30}", sym or "") or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day or ""):
            raise RuntimeError(f"종목 · 날짜가 이상해요: {sym} {day}")
        url = f"https://data.binance.vision/data/futures/um/daily/aggTrades/{sym}/{sym}-aggTrades-{day}.zip"
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, method="HEAD" if name == "fp_archive_size" else "GET"), timeout=900)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                if name == "fp_archive_size":
                    return None, False
                raise RuntimeError(f"바이낸스에 {day} 파일이 아직 없어요")
            raise RuntimeError(f"바이낸스 파일 받기 실패: HTTP {e.code}")
        if name == "fp_archive_size":
            return int(r.headers.get("Content-Length") or 0), False
        data = r.read()
        day0 = int(datetime.datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc).timestamp())
        rows, trades = archive_pieces(data, day0)
        with lock:
            conn.executemany("INSERT OR REPLACE INTO footprint VALUES (?,?,?)", [(sym, t, d) for t, d in rows])
            conn.commit()
        return [len(rows), trades, len(data)], False
    if name.startswith("alpaca_"):
        if name == "alpaca_key_status":
            return {"saved": False, "hint": None}, False
        raise RuntimeError("no_key: 개발 서버에서는 알파카를 쓰지 않아요")
    # 한투 실시간 체결 (0.56.0): 키 · 웹소켓은 EXE(Rust kis.rs)에서만. 개발 서버는 "키 없음"으로 흉내
    # 한투 1분봉 (0.57.0 · 0.57.1): tools/dev-data/kis/<종목코드>.<J|NX>.json ([{t,o,h,l,c,v}...], 시간순)이 있으면 "키 있음"으로 그 봉을 준다 (시험용)
    # J = KRX, NX = 넥스트레이드. 진짜 한투처럼 그 시각까지 최신 120개 (시장에 맞지 않는 시각 행도 그대로 있다 → 앱이 시각으로 고른다)
    if name.startswith("kis_"):
        kis_dir = DATA / "kis"
        if name == "kis_key_status":
            fake = kis_dir.is_dir() and any(kis_dir.glob("*.json"))
            return {"saved": fake, "hint": "개발용" if fake else None, "demo": False}, False
        if name == "kis_minutes":
            code, date, hour, market = a.get("code"), a.get("date"), a.get("hour"), a.get("market")
            for k, v in (("code", code), ("date", date), ("hour", hour), ("market", market)):
                if not isinstance(v, str):
                    raise RuntimeError(f"invalid args `{k}` for command `kis_minutes`: invalid type, expected a string")
            ok = len(code) == 6 and all(c.isdigit() or ("A" <= c <= "Z") for c in code) and len(date) == 8 and date.isdigit() and len(hour) == 6 and hour.isdigit()
            try:
                cut = datetime.datetime(int(date[:4]), int(date[4:6]), int(date[6:]), int(hour[:2]), int(hour[2:4]), min(59, int(hour[4:])), tzinfo=datetime.timezone.utc).timestamp() - 9 * 3600 if ok else None
            except ValueError:
                cut = None
            if cut is None:
                raise RuntimeError("종목코드 · 날짜 · 시각 형식이 올바르지 않아요")
            if market not in ("J", "NX"):
                raise RuntimeError("시장은 J(KRX) · NX(넥스트레이드)만 돼요")
            f = kis_dir / f"{code}.{market}.json"
            if not f.exists():
                if not (kis_dir.is_dir() and any(kis_dir.glob("*.json"))):
                    raise RuntimeError("no_key")
                return [], False  # 키는 있는데 이 종목 봉이 없음 (한투가 빈 목록을 줄 때처럼)
            rows = [r for r in json.loads(f.read_text(encoding="utf-8")) if r["t"] <= cut]
            return rows[-120:], False
        if name in ("kis_stream_set", "kis_delete_key"):
            codes = a.get("codes", [])
            if not isinstance(codes, list) or not all(isinstance(c, str) for c in codes):
                raise RuntimeError("invalid args `codes` for command `kis_stream_set`")
            return None, False
        if name == "kis_save_key":
            if not isinstance(a.get("demo"), bool):
                raise RuntimeError("invalid args `demo` for command `kis_save_key`: expected a boolean")
            raise RuntimeError("개발 서버에서는 한투 키를 넣을 수 없어요 (EXE에서 넣어 주세요)")
    with lock:
        if name == "db_put":
            rows = [(a["sym"], a["tf"], int(r[0]), r[1], r[2], r[3], r[4], r[5]) for r in a["rows"]]
            conn.executemany("INSERT OR REPLACE INTO bars VALUES (?,?,?,?,?,?,?,?)", rows)
            conn.commit()
            return len(rows), False
        if name == "db_get":
            for k in ("before", "after"):
                need_int(a, k, name)
            need_int(a, "limit", name, "u32")
            before = a.get("before")
            before = 2**62 if before is None else before
            limit = a.get("limit") or 5000
            if a.get("after") is not None:
                cur = conn.execute("SELECT t,o,h,l,c,v FROM bars WHERE sym=? AND tf=? AND t>=? AND t<? ORDER BY t ASC LIMIT ?", (a["sym"], a["tf"], a["after"], before, limit))
                rows = cur.fetchall()
            else:
                cur = conn.execute("SELECT t,o,h,l,c,v FROM bars WHERE sym=? AND tf=? AND t<? ORDER BY t DESC LIMIT ?", (a["sym"], a["tf"], before, limit))
                rows = cur.fetchall()[::-1]
            flat = [float(x) for r in rows for x in r]
            return struct.pack(f"<{len(flat)}d", *flat), True
        if name == "db_range":
            r = conn.execute("SELECT MIN(t), MAX(t), COUNT(*) FROM bars WHERE sym=? AND tf=?", (a["sym"], a["tf"])).fetchone()
            return ({"first": r[0], "last": r[1], "count": r[2]} if r[2] else None), False
        if name == "db_coverage":
            rows = conn.execute("SELECT sym, tf, MIN(t), MAX(t), COUNT(*) FROM bars GROUP BY sym, tf ORDER BY sym, tf").fetchall()
            return [{"sym": r[0], "tf": r[1], "first": r[2], "last": r[3], "count": r[4]} for r in rows], False
        if name == "db_put_events":
            for r in a["rows"]:
                need_int({"t": r[1]}, "t", name)
            conn.executemany("INSERT OR REPLACE INTO events VALUES (?,?,?,?,?)", [(a["sym"], r[0], r[1], r[2], r[3]) for r in a["rows"]])
            conn.commit()
            return len(a["rows"]), False
        if name == "db_get_events":
            return [list(r) for r in conn.execute("SELECT kind, t, a, b FROM events WHERE sym=? ORDER BY t", (a["sym"],))], False
        if name == "db_delete":
            if a.get("tf"):
                conn.execute("DELETE FROM bars WHERE sym=? AND tf=?", (a["sym"], a["tf"]))
            else:
                for t in ("bars", "events", "footprint"):
                    conn.execute(f"DELETE FROM {t} WHERE sym=?", (a["sym"],))
                conn.execute("DELETE FROM meta WHERE k LIKE ?", (a["sym"] + "|%",))
            conn.commit()
            return None, False
        if name == "db_meta_get":
            r = conn.execute("SELECT v FROM meta WHERE k=?", (a["k"],)).fetchone()
            return (r[0] if r else None), False
        if name == "db_meta_set":
            if a.get("v") is None:
                conn.execute("DELETE FROM meta WHERE k=?", (a["k"],))
            else:
                conn.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (a["k"], a["v"]))
            conn.commit()
            return None, False
        if name == "fp_put":
            for r in a["rows"]:
                need_int({"t": r[0]}, "t", name)
            conn.executemany("INSERT OR REPLACE INTO footprint VALUES (?,?,?)", [(a["sym"], r[0], r[1]) for r in a["rows"]])
            conn.commit()
            return len(a["rows"]), False
        if name == "fp_get":
            need_int(a, "from", name)
            need_int(a, "to", name)
            rows = conn.execute("SELECT t, d FROM footprint WHERE sym=? AND t>=? AND t<? ORDER BY t LIMIT 20000", (a["sym"], a["from"], a["to"])).fetchall()
            return [list(r) for r in rows], False
        if name == "liq_put":
            # 0.55.0 🎯 청산 지도: src-tauri/src/db.rs liq_put과 같은 일 (시각 · 거래소 · 쪽은 정수만)
            for r in a["rows"]:
                need_int({"t": r[1]}, "t", name)
                need_int({"ex": r[2]}, "ex", name)
                need_int({"side": r[3]}, "side", name)
            conn.executemany(
                "INSERT INTO liqs VALUES (?,?,?,?,?,?) ON CONFLICT (coin, t, ex, side, px) DO UPDATE SET usd = MAX(usd, excluded.usd)",
                [tuple(r) for r in a["rows"]],
            )
            conn.commit()
            return len(a["rows"]), False
        if name == "liq_get":
            need_int(a, "from", name)
            need_int(a, "to", name)
            rows = conn.execute("SELECT t, ex, side, px, usd FROM liqs WHERE coin=? AND t>=? AND t<? ORDER BY t LIMIT 100000", (a["coin"], a["from"], a["to"])).fetchall()
            return [list(r) for r in rows], False
        if name == "liq_prune":
            need_int(a, "before", name)
            n = conn.execute("DELETE FROM liqs WHERE t < ?", (a["before"],)).rowcount
            conn.commit()
            return n, False
        if name == "db_size":
            return sum(p.stat().st_size for p in DATA.glob("market.db*")), False
        if name == "db_vacuum":
            conn.execute("VACUUM")
            return None, False
        if name == "db_gaps":
            need_int(a, "minGap", name)
            rows = conn.execute(
                "SELECT t, nt FROM (SELECT t, LEAD(t) OVER (ORDER BY t) AS nt FROM bars WHERE sym=? AND tf=?) WHERE nt - t > ? LIMIT 500",
                (a["sym"], a["tf"], a["minGap"]),
            ).fetchall()
            return [list(r) for r in rows], False
    if name == "update_check":
        # 🆕 새 버전 받기 흉내 (0.15.0): GitHub에 진짜로 물어본다 (Rust update.rs와 같은 저장소·같은 모양). 지금 버전은 tauri.conf.json
        current = json.loads((ROOT / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))["version"]
        req = urllib.request.Request("https://api.github.com/repos/rlagustn92/fake-trading-power-chart/releases/latest",
                                     headers={"Accept": "application/vnd.github+json", "User-Agent": f"fake-trading-power-chart/{current} (devserver)"})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                j = json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None, False
            raise
        asset = next((x for x in j.get("assets", []) if x.get("name") == "FAKE-TRADING-POWER-CHART.exe"), None)
        if not asset:
            return None, False
        version = j["tag_name"].lstrip("v")
        num = lambda v: tuple(int(x) for x in v.split("."))
        return {"version": version, "notes": (j.get("body") or "")[:4000], "size": asset["size"], "digest": asset.get("digest"),
                "current": current, "newer": num(version) > num(current)}, False
    if name in ("update_install", "update_restart"):
        raise RuntimeError("개발 서버에서는 안 돼요 (EXE에서만)")
    if name == "backup_list":
        return [], False
    if name in ("backup_create", "backup_restore", "quit_app"):
        raise RuntimeError("개발 서버에서는 안 돼요 (EXE에서만)")
    raise RuntimeError(f"모르는 명령: {name}")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(WEB), **k)

    def log_message(self, fmt, *args):
        pass

    def translate_path(self, path):
        """/guide/… 는 docs/guide/ 폴더에서 (0.77.0 📖 쉬운 설명서). 파일 이름 하나만, 폴더 밖으로는 못 나간다"""
        p = urllib.parse.urlparse(path).path
        if p.startswith("/guide/"):
            m = re.fullmatch(r"/guide/([a-z0-9_]+\.(?:html|css|js))?", p)
            return str(GUIDE / ((m.group(1) or "index.html") if m else "__none__"))
        return super().translate_path(path)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b""
        if self.path.startswith("/__invoke/"):
            name = self.path[len("/__invoke/"):]
            try:
                binary_in = "octet-stream" in (self.headers.get("content-type") or "")
                args = {} if binary_in or not raw else json.loads(raw)
                val, binary = cmd(name, args, raw if binary_in else None, {k.lower(): v for k, v in self.headers.items()})
                if binary:
                    self.send(200, val, "application/octet-stream")
                else:
                    self.send(200, b"" if val is None else json.dumps(val).encode(), "application/json")
            except Exception as e:  # noqa: BLE001
                self.send(500, str(e).encode(), "text/plain; charset=utf-8")
            return
        if self.path.startswith("/__proxy"):
            return self.proxy(raw)
        self.send(404, b"", "text/plain")

    def do_GET(self):
        if self.path.startswith("/__proxy"):
            return self.proxy(None)
        return super().do_GET()

    def proxy(self, body):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        url = q.get("url", [""])[0]
        host = urllib.parse.urlparse(url).hostname
        if host not in ALLOWED_HOSTS:
            return self.send(403, f"허용되지 않은 주소: {host}".encode(), "text/plain; charset=utf-8")
        headers = json.loads(self.headers.get("x-proxy-headers") or "{}")
        if body is not None and "Content-Type" not in headers:
            headers["Content-Type"] = "application/json"
        # OKX(Cloudflare)는 파이썬 기본 이름(Python-urllib)만 막는다 (error 1010, 2026-11-23 확인) → 이 앱 이름을 그대로 밝힌다.
        # 브라우저인 척하는 것이 아니다 (EXE는 Tauri http 플러그인이라 원래 막히지 않음, 깃허브 요청과 같은 방식)
        if host == "www.okx.com" and "User-Agent" not in headers:
            headers["User-Agent"] = "fake-trading-power-chart (devserver)"
        req = urllib.request.Request(url, data=body if body else None, headers=headers, method="POST" if body else "GET")
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                self.send(r.status, r.read(), r.headers.get("Content-Type") or "application/octet-stream")
        except urllib.error.HTTPError as e:
            self.send(e.code, e.read(), e.headers.get("Content-Type") or "text/plain")
        except Exception as e:  # noqa: BLE001
            self.send(502, str(e).encode(), "text/plain; charset=utf-8")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5280
    print(f"http://127.0.0.1:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
