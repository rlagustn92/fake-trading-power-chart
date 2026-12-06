// 풋프린트 (0.48.0, 사용자 요청 2026-12-05: "풋프린트가 진짜 도움이 될 것 같아 … 껐다 켜고 눈에 보이는 봉만 받아오면 괜찮지 않을까?")
// 봉 하나를 가격 칸으로 나눠 칸마다 "시장가로 판 양 × 시장가로 산 양"을 보여 준다 (바이낸스 선물 체결 묶음 aggTrades).
// - 받는 양이 크다: 체결 묶음 1,000개에 요청 1번(무게 20). BTC 1분봉 하나가 2만~4만 개(요청 20~40번)일 때도 있다
//   → 화면에 보이는 봉만, 최근 봉부터, 1분에 정한 횟수까지만. 어림 요청 수가 정한 값보다 큰 봉은 "무거움" → 그 봉을 누르면 받는다.
// - 켜 둔 동안은 실시간 체결(웹소켓, 요청 무게 없음)로 지금 봉을 쌓는다. 받는 중에 들어온 체결은 모아 뒀다가 번호로 이어 붙인다
//   (체결 묶음 번호는 종목마다 1씩 늘어난다 → 겹침·빠짐을 번호로 안다).
// - 0.50.0 (사용자: "다시 업뎃하고 껐다 키니까 그냥 다시 받네?" → 1분 조각으로, 지우지 않고 계속 쌓기로):
//   다 끝난 봉은 PC(차트 저장소 market.db의 footprint 표)에 1분 조각으로 저장한다. 보이는 지난 봉은 먼저 PC에서 찾고,
//   그 봉의 1분 조각이 다 있으면 받지 않는다 → 다시 켜도, 봉 간격을 바꿔도(1분봉에서 받은 것을 5분 · 15분봉에서) 다시 안 받는다.
//   가격은 가격의 0.005% 이하 칸(10의 거듭제곱)으로 묶어 저장한다 (화면에서 가장 크게 확대한 칸보다 작다). 메모리에는 종목·봉마다 300개까지.
// - 0.51.0 (사용자: "자동으로 하니까 한 번에 받아져서 당황스러워 → 다 수동으로", "2일 지난 봉은 압축 파일까지"):
//   바이낸스에는 누른 봉만 묻는다. 확대했을 때 보이는 봉은 PC에 저장된 것만 꺼내 보인다 (요청 없음).
//   켜 둔 동안 새로 시작한 봉은 실시간 체결로 처음부터 쌓인다 (요청 없음).
//   바이낸스 체결 API는 최근 2일만 준다 → 그보다 지난 봉을 누르면 날짜별 체결 파일을 PC(Rust fparchive.rs)가 받아 하루치를 저장.
//   봉 하나가 실패해도(400 등) 그 봉만 "못 받음"으로 두고 다음 봉을 받는다 (전에는 15초 쉬고 같은 봉을 끝없이 다시 물었다).
import * as BN from "../sources/binance.js";
import { invoke } from "../platform.js";
import { upColor, downColor, rgba } from "../core/colors.js";
import { qty, qtySigned } from "../ui/format.js";

const KEEP = 300; // 저장해 두는 봉 수 (종목·봉마다)
const BUF_MAX = 200000; // 받는 중에 모아 두는 실시간 체결 (넘으면 버리고 요청으로 따라잡는다)
export const MIN_SPACING = 50; // 봉 간격이 이보다 좁으면 안 그린다 (글자가 안 들어감) → 그때는 누른 봉 하나만 크게
export const PICK_W = 190; // 멀리서 누른 봉을 크게 보여 주는 폭 (px)
const ROW_PX = 16; // 가격 칸 높이 목표 (px)
// 바이낸스 체결 API는 최근 2일 것만 준다 (2026-12-06 확인: code -4166 "Search window is restricted to recent 2 days only",
// 체결 번호로 물어도 같음) → 봉 시작이 이보다 지났으면 날짜별 체결 파일로 (30분 여유)
export const API_MS = 2 * 86400e3 - 30 * 60e3;
const stores = new Map(); // `${sym}|${tf}` → Store

/** 가격 칸 크기: raw 이상인 깔끔한 값 (1 · 2 · 2.5 · 5 × 10^k) */
export function niceStep(raw) {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5]) if (m * p >= raw * (1 - 1e-9)) return m * p;
  return 10 * p;
}

/**
 * 체결 가격표(Map 가격 → [매수, 매도]) → 칸(step)으로 묶기. mult = 바이낸스 가격 ÷ 차트 가격 (1000PEPE 등)
 * @returns {{rows: [{k, lo, b, s}], poc, buy, sell}} rows는 위(비싼 칸)에서 아래로, poc = 거래량이 가장 큰 칸 번호(rows 안)
 */
export function binPrices(prices, step, mult = 1) {
  const m = new Map();
  for (const [p, bs] of prices) {
    const k = Math.floor(p / mult / step + 1e-9);
    const x = m.get(k);
    if (x) {
      x[0] += bs[0];
      x[1] += bs[1];
    } else m.set(k, [bs[0], bs[1]]);
  }
  const rows = [...m.entries()].map(([k, [b, s]]) => ({ k, lo: k * step, b, s })).sort((x, y) => y.k - x.k);
  let poc = -1;
  let best = -1;
  let buy = 0;
  let sell = 0;
  rows.forEach((r, i) => {
    buy += r.b;
    sell += r.s;
    if (r.b + r.s > best) {
      best = r.b + r.s;
      poc = i;
    }
  });
  return { rows, poc, buy, sell };
}

/**
 * 대각선 불균형 (풋프린트에서 흔히 쓰는 방법): 한 칸의 매수를 바로 아래 칸의 매도와, 한 칸의 매도를 바로 위 칸의 매수와 비교.
 * ratio배 이상이면 그쪽이 강함 (비교할 쪽이 0이면 세지 않는다). rows는 binPrices 결과 (위에서 아래로)
 */
export function imbalances(rows, ratio = 3) {
  const byK = new Map(rows.map((r) => [r.k, r]));
  return rows.map((r) => {
    const below = byK.get(r.k - 1);
    const above = byK.get(r.k + 1);
    return {
      buy: !!below && below.s > 0 && r.b >= ratio * below.s,
      sell: !!above && above.b > 0 && r.s >= ratio * above.b,
    };
  });
}

/** 저장할 때 가격을 묶는 칸 q = 10^qe: 가격의 0.005% 이하인 10의 거듭제곱 (BTC 4만 → 1, 0.93 → 0.00001) */
export const pieceQe = (p) => Math.floor(Math.log10(p * 0.00005));
const fmtQ = (x) => (x ? String(+x.toPrecision(9)) : "");

/**
 * 1분 조각 → 글자 (PC 저장용, 0.50.0): "체결 수|qe|k0|dk:매수:매도,…" (가격 칸 k = floor(가격 ÷ q), dk = k − k0, 0은 빈칸).
 * 체결이 없던 분은 "0|". prices = Map(가격 → [매수, 매도])
 */
export function encodePiece(n, prices) {
  if (!prices.size) return `${n}|`;
  const qe = pieceQe([...prices.keys()][0]);
  const q = 10 ** qe;
  const m = new Map();
  for (const [p, [b, s]] of prices) {
    const k = Math.floor(p / q + 1e-6);
    const x = m.get(k);
    if (x) {
      x[0] += b;
      x[1] += s;
    } else m.set(k, [b, s]);
  }
  const ks = [...m.keys()].sort((a, b) => a - b);
  return `${n}|${qe}|${ks[0]}|` + ks.map((k) => `${k - ks[0]}:${fmtQ(m.get(k)[0])}:${fmtQ(m.get(k)[1])}`).join(",");
}

/** 글자 → {n, prices: Map(칸 가운데 가격 → [매수, 매도])}. 못 읽으면 null */
export function decodePiece(d) {
  const f = String(d ?? "").split("|");
  const n = +f[0];
  if (f[0] === "" || !Number.isFinite(n)) return null;
  const prices = new Map();
  if (f.length < 4 || !f[3]) return { n, prices };
  const q = 10 ** +f[1];
  const k0 = +f[2];
  for (const row of f[3].split(",")) {
    const [dk, b, s] = row.split(":");
    prices.set((k0 + +dk + 0.5) * q, [+b || 0, +s || 0]);
  }
  return { n, prices };
}

/** 지난 봉을 받는 데 드는 요청 어림: 봉의 체결 수 × (체결 묶음 ÷ 체결 비율) ÷ 1,000. 체결 수를 아직 모르면 null */
export const estRequests = (n, ratio) => (n > 0 ? Math.max(1, Math.ceil((n * ratio) / 1000)) : null);

/** 종목·봉 하나의 풋프린트 (시험에서도 직접 만든다 → 실시간 연결 없이) */
export class FootprintStore {
  constructor(sym, tf, sec) {
    this.sym = sym;
    this.tf = tf;
    this.sec = sec;
    this.candles = new Map(); // 봉 시작 t → candle
    this.base = null; // 봉 시작 시각 눈금 (차트 봉 하나의 t)
    this.lastA = null; // 실시간으로 마지막에 본 체결 번호
    this.wsFrom = Infinity; // 이 시각(ms) 뒤 체결은 실시간으로 빠짐없이 받음 (끊기면 다시)
    this.ratio = 0.5; // 체결 묶음 ÷ 체결 (받아 본 봉으로 배운다)
    this.want = []; // [{t}] 누른 봉 (마지막에 누른 것부터). 바이낸스에는 이 봉들만 묻는다 (0.51.0)
    this.limit = { rate: 40 };
    this.archDone = new Set(); // 이번에 받아 PC에 넣은 날짜별 파일 (YYYY-MM-DD)
    this.spent = []; // 요청 시각 ms (1분 창)
    this.pending = []; // PC에 저장할 1분 조각 [[t, 글자]]
    this.saveTimer = 0;
    this.running = false;
    this.err = "";
    this.errAt = 0;
    this.subs = new Set();
    this.off = null;
    this.offTimer = 0;
    this.timer = 0;
    this.used = Date.now();
  }
  attach(fn) {
    this.subs.add(fn);
    this.used = Date.now();
    clearTimeout(this.offTimer);
    this.off ??= BN.subscribeAggTrade(this.sym, (tr) => this.live(tr));
  }
  detach(fn) {
    this.subs.delete(fn);
    this.used = Date.now();
    if (this.subs.size) return;
    this.offTimer = setTimeout(() => {
      if (this.subs.size) return;
      this.off?.();
      this.off = null;
      this.lastA = null;
      this.wsFrom = Infinity;
    }, 10e3);
    tidy();
  }
  candle(t) {
    let c = this.candles.get(t);
    if (!c) {
      // mins = 1분 조각 (PC 저장용), db = PC에서 찾기: null 아직 · checking 묻는 중 · hit 있음 · miss 없음 · skip 안 찾음
      c = { t, S: t * 1000, E: (t + this.sec) * 1000, prices: new Map(), mins: new Map(), from: null, cursor: t * 1000, done: false, caught: false, buf: [], count: 0, lastT: null, req: 0, ver: 0, force: false, n: 0, bin: null, db: null, fromDb: false, saved: false, fail: "", arch: null, old: false };
      this.candles.set(t, c);
      if (this.candles.size > KEEP) {
        const keep = new Set(this.want.map((w) => w.t));
        const old = [...this.candles.keys()].sort((a, b) => a - b);
        for (const k of old) {
          if (this.candles.size <= KEEP) break;
          if (!keep.has(k) && k !== t) this.candles.delete(k);
        }
      }
    }
    return c;
  }
  add(c, r) {
    const x = c.prices.get(r.p);
    const side = r.m ? 1 : 0; // m = 사는 쪽이 지정가 → 시장가로 판 체결 = 매도
    if (x) x[side] += r.q;
    else c.prices.set(r.p, side ? [0, r.q] : [r.q, 0]);
    c.count++;
    c.lastT = r.T;
    c.from = r.a + 1;
    c.ver++;
    // 1분 조각에도 (PC 저장용)
    const mt = Math.floor(r.T / 60000) * 60;
    let mm = c.mins.get(mt);
    if (!mm) c.mins.set(mt, (mm = { n: 0, p: new Map() }));
    mm.n++;
    const y = mm.p.get(r.p);
    if (y) y[side] += r.q;
    else mm.p.set(r.p, side ? [0, r.q] : [r.q, 0]);
  }
  /** 다 끝난 봉 → 1분 조각으로 PC에. 체결이 없던 분도 "0|"로 (다음에 빈 분을 다시 묻지 않게) */
  save(c) {
    if (!c.done || c.saved || c.fromDb || this.sec % 60) return;
    c.saved = true;
    for (let mt = c.t; mt < c.t + this.sec; mt += 60) {
      const mm = c.mins.get(mt);
      this.pending.push([mt, mm ? encodePiece(mm.n, mm.p) : "0|"]);
    }
    c.mins = new Map(); // 저장했으니 비움
    if (!this.saveTimer) this.saveTimer = setTimeout(() => this.flushSave(), 1500);
  }
  async flushSave() {
    this.saveTimer = 0;
    const rows = this.pending.splice(0);
    try {
      for (let i = 0; i < rows.length; i += 2000) await invoke("fp_put", { sym: this.sym, rows: rows.slice(i, i + 2000) });
    } catch (e) {
      console.warn("[footprint] PC에 저장 못 함", e);
    }
  }
  /** 보이는 봉 중 아직 안 찾아본 지난 봉 → PC에서 찾기 (지금 봉 · 받기 시작한 봉은 안 찾음) */
  checkDb(ts) {
    const now = Date.now();
    const list = [];
    for (const t of ts) {
      const c = this.candle(t);
      if (c.db != null) continue;
      if (this.sec % 60 || c.done || c.count || c.req || c.E > now - 2000) c.db = "skip";
      else {
        c.db = "checking";
        list.push(c);
      }
    }
    if (list.length) this.loadDb(list);
  }
  async loadDb(list) {
    list.sort((a, b) => a.t - b.t);
    const got = new Map();
    // 한 번에 1분 조각 2만 개까지 → 넓으면 나눠 묻기
    for (let i = 0; i < list.length; ) {
      let j = i;
      while (j + 1 < list.length && list[j + 1].t + this.sec - list[i].t <= 20000 * 60) j++;
      try {
        const rows = (await invoke("fp_get", { sym: this.sym, from: list[i].t, to: list[j].t + this.sec })) ?? [];
        for (const [t, d] of rows) got.set(t, d);
      } catch (e) {
        console.warn("[footprint] PC에서 못 읽음", e);
      }
      i = j + 1;
    }
    for (const c of list) {
      if (c.db !== "checking") continue;
      const pieces = [];
      for (let mt = c.t; mt < c.t + this.sec; mt += 60) {
        const x = got.has(mt) ? decodePiece(got.get(mt)) : null;
        if (!x) break;
        pieces.push(x);
      }
      if (pieces.length * 60 < this.sec || c.done || c.count || c.req) {
        c.db = "miss";
        continue;
      }
      c.db = "hit";
      for (const x of pieces) {
        c.count += x.n;
        for (const [p, bs] of x.prices) {
          const y = c.prices.get(p);
          if (y) {
            y[0] += bs[0];
            y[1] += bs[1];
          } else c.prices.set(p, [bs[0], bs[1]]);
        }
      }
      c.done = c.fromDb = true;
      c.buf = [];
      c.ver++;
    }
    this.ping();
    this.run();
  }
  /** 모아 둔 실시간 체결 중 이어지는 것 붙이기 */
  flush(c) {
    if (c.from == null || !c.buf.length) return;
    let i = 0;
    for (; i < c.buf.length && c.buf[i].a <= c.from; i++) if (c.buf[i].a === c.from) this.add(c, c.buf[i]);
    if (i) c.buf.splice(0, i);
  }
  /** 이 봉은 지금까지의 체결을 빠짐없이 가졌나 (지난 봉 = 끝까지, 지금 봉 = 마지막 실시간 체결까지) */
  upToDate(c) {
    if (c.done) return true;
    if (c.from == null || c.buf.length) return false;
    if (this.lastA != null) return c.from === this.lastA + 1;
    return c.caught;
  }
  live(tr) {
    if (this.lastA == null || tr.a !== this.lastA + 1) this.wsFrom = tr.T; // 처음 · 끊겼다 이어짐 → 이 뒤로만 실시간이 다 가진다
    this.lastA = tr.a;
    if (this.base == null) return;
    const t = this.base + Math.floor((tr.T / 1000 - this.base) / this.sec) * this.sec;
    const prev = this.candles.get(t - this.sec);
    if (prev && !prev.done && prev.from === tr.a && !prev.buf.length) {
      prev.done = true; // 앞 봉의 다음 체결이 이 봉 첫 체결 → 앞 봉 끝
      prev.ver++;
      this.save(prev);
    }
    if (!this.candles.has(t) && t + this.sec <= Date.now() / 1000 - this.sec) return; // 한참 지난 봉 (늦게 온 체결)
    const c = this.candle(t);
    if (c.done) return;
    if (c.from == null && c.S >= this.wsFrom) c.from = tr.a; // 이 봉은 시작부터 실시간으로 봤다
    if (c.from == null && !c.force) return; // 누르지 않은 봉: 모아 두지 않는다 (누르면 처음부터 요청으로)
    if (c.from != null && tr.a < c.from) return; // 이미 있음
    if (c.from === tr.a && !c.buf.length) this.add(c, tr);
    else {
      if (c.buf.length >= BUF_MAX) c.buf.length = 0;
      c.buf.push(tr);
      c.caught = false;
      this.flush(c);
      this.run();
    }
    this.ping();
  }
  /** 요청 하나로 봉 c를 이어 받는다 */
  async step(c) {
    let rows;
    let end = null; // 시간 창으로 물었으면 그 끝 (ms)
    if (c.from == null) {
      // 봉의 첫 체결 찾기: 시작 시각부터 1시간 창 (빈 창이면 다음 창)
      end = Math.min(c.E, c.cursor + 3600e3) - 1;
      rows = await BN.aggTrades(this.sym, { startMs: c.cursor, endMs: end });
      c.req++;
      if (!rows.length) {
        c.cursor = end + 1;
        if (c.cursor >= c.E) c.done = true; // 체결이 하나도 없던 봉
        else if (c.cursor > Date.now()) c.caught = true;
        c.ver++;
        return;
      }
      c.from = rows[0].a;
    } else {
      rows = await BN.aggTrades(this.sym, { fromId: c.from });
      c.req++;
    }
    for (const r of rows) {
      if (r.a < c.from) continue;
      if (r.T >= c.E) {
        c.done = true;
        break;
      }
      this.add(c, r);
      if (c.buf.length && c.from >= c.buf[0].a) break; // 모아 둔 실시간 체결에 닿음 → 나머지는 거기서
    }
    this.flush(c);
    if (!c.done && rows.length < 1000) {
      // 1,000개보다 적게 옴 = 그 창(또는 지금까지)의 체결을 다 받음. 창이 봉 끝까지였거나 번호로 받았으면 봉 끝까지 다 본 것
      const toEnd = end == null || end + 1 >= c.E;
      if (toEnd && c.E <= Date.now() - 2000) c.done = true; // 지난 봉: 끝 (체결이 1,000개 안 되는 봉도 여기서)
      else if (toEnd) c.caught = true; // 지금 봉: 지금까지 다 받음 → 실시간이 잇는다
      // 아니면 (4시간봉 등 첫 1시간 창만 봄) 다음엔 번호로 이어 받는다
    }
    if (c.done && c.n > 0) this.ratio = this.ratio * 0.7 + 0.3 * Math.min(1, c.count / c.n); // 묶음 비율 배우기
    c.ver++;
  }
  /** 받을 봉인가: 누른 봉만 (실패한 봉은 다시 누를 때까지 · PC에서 찾는 중이면 기다림) */
  needs(c) {
    if (!c.force || c.fail || c.db === "checking") return false;
    if (this.upToDate(c)) return false;
    if (c.caught && !c.buf.length) return false;
    return true;
  }
  /** 바이낸스 체결 API로 못 받는 봉인가 (최근 2일 밖) */
  isOld(c) {
    return c.old || c.S < Date.now() - API_MS;
  }
  /** 2일 지난 봉: 바이낸스 날짜별 체결 파일(UTC 하루)을 PC가 받아 하루치 1분 조각을 저장 → PC에서 채운다 */
  async fromArchive(c) {
    const days = [];
    for (let d = Math.floor(c.S / 86400e3); d <= Math.floor((c.E - 1) / 86400e3); d++) days.push(new Date(d * 86400e3).toISOString().slice(0, 10));
    if (days.length > 2) {
      c.fail = "주봉 · 월봉은 하루치 파일이 너무 많아 못 받아요";
      return;
    }
    for (const day of days) {
      if (this.archDone.has(day)) continue;
      c.arch = { day, mb: null };
      this.ping();
      const size = await invoke("fp_archive_size", { sym: this.sym, day });
      if (size == null) {
        c.arch = null;
        c.fail = `바이낸스에 ${day} 파일이 아직 없어요`;
        return;
      }
      c.arch = { day, mb: size / 1e6 };
      this.ping();
      try {
        await invoke("fp_archive", { sym: this.sym, day });
      } finally {
        c.arch = null;
      }
      this.archDone.add(day);
    }
    // 요청으로 받다 만 것은 버리고 PC에서 다시 채우기
    Object.assign(c, { prices: new Map(), mins: new Map(), from: null, cursor: c.S, done: false, caught: false, buf: [], count: 0, lastT: null, req: 0, bin: null, db: "checking", fromDb: false, saved: false });
    c.ver++;
    await this.loadDb([c]);
    if (!c.done) c.fail = "파일을 받았는데 PC에서 못 찾았어요";
  }
  /** 1분 요청 수 안에서 기다리기 */
  async gate() {
    for (;;) {
      const now = Date.now();
      while (this.spent.length && this.spent[0] < now - 60e3) this.spent.shift();
      if (this.spent.length < this.limit.rate) {
        this.spent.push(now);
        return;
      }
      await new Promise((r) => setTimeout(r, this.spent[0] + 60e3 - now + 50));
    }
  }
  async run() {
    if (this.running || Date.now() - this.errAt < 15e3) return;
    this.running = true;
    try {
      for (;;) {
        // 누른 봉만, 마지막에 누른 것부터
        const w = this.want.find((x) => this.needs(this.candle(x.t)));
        if (!w) break;
        const c = this.candle(w.t);
        if (!this.subs.size) break;
        try {
          if (this.isOld(c)) await this.fromArchive(c);
          else {
            await this.gate();
            await this.step(c);
            if (c.done) this.save(c);
          }
          this.err = "";
        } catch (e) {
          const msg = String(e?.message ?? e);
          // 바이낸스가 막음(418 · 429) · 인터넷 끊김 → 전체를 15초 쉼. 그 밖(400 등) = 이 봉만 "못 받음"으로 두고 다음 봉
          if (/HTTP (418|429)|fetch|network|sending request|connect|timed? ?out/i.test(msg)) throw e;
          if (/HTTP 400/.test(msg) && !c.old && c.S < Date.now() - 1.5 * 86400e3) c.old = true; // 2일 경계에 걸린 봉 → 파일로
          else c.fail = msg.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "실패";
        }
        this.ping();
      }
    } catch (e) {
      this.err = String(e?.message ?? e);
      this.errAt = Date.now();
      setTimeout(() => this.subs.size && this.run(), 15e3 + 100);
      this.ping();
    } finally {
      this.running = false;
    }
  }
  ping() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = 0;
      for (const fn of this.subs) {
        try {
          fn();
        } catch (e) {
          console.warn("[footprint] 알림 실패", e);
        }
      }
    }, 250);
  }
}

function tidy() {
  const idle = [...stores.entries()].filter(([, s]) => !s.subs.size).sort((a, b) => a[1].used - b[1].used);
  for (let i = 0; i < idle.length - 4; i++) {
    idle[i][1].off?.();
    stores.delete(idle[i][0]);
  }
}

/**
 * 지표 하나가 쓰는 손잡이: openFootprint(바이낸스 종목, 봉, 초, onChange)
 *   want(list): 보이는 봉 [{t}] → PC에 저장된 것만 꺼낸다 (바이낸스에는 안 묻는다) · grab(t): 누른 봉 → 받기 (0.51.0: 누른 봉만 받는다)
 *   candle(t): {prices, count, done, …} 또는 null · state(t): "ok" 다 있음 · "live" 지금 봉(실시간) · "loading" 받는 중 · "archive" 날짜별 파일 받는 중
 *     · "checking" PC에서 찾는 중 · "wait" 차례 기다림 · "fail" 못 받음 · "none" 안 누름
 */
export function openFootprint(sym, tf, sec, onChange) {
  const key = `${sym}|${tf}`;
  let s = stores.get(key);
  if (!s) stores.set(key, (s = new FootprintStore(sym, tf, sec)));
  const listen = () => onChange?.();
  s.attach(listen);
  return {
    store: s,
    setLimit(rate) {
      s.limit = { rate };
    },
    want(list, base) {
      if (base != null) s.base = base;
      for (const x of list) if (x.n) s.candle(x.t).n = x.n;
      s.checkDb(list.map((x) => x.t));
    },
    grab(t) {
      const c = s.candle(t);
      c.force = true;
      c.fail = ""; // 못 받은 봉도 다시 누르면 다시
      s.want = [{ t }, ...s.want.filter((w) => w.t !== t)];
      s.checkDb([t]);
      s.run();
    },
    candle: (t) => s.candles.get(t) ?? null,
    /** PC에 저장해 둔 것에서 채운 봉인가 */
    fromDb: (t) => !!s.candles.get(t)?.fromDb,
    est: (n) => estRequests(n, s.ratio),
    state(t) {
      const c = s.candles.get(t);
      if (c?.done) return "ok";
      if (c && s.upToDate(c)) return "live";
      if (c?.fail) return "fail";
      if (c?.arch) return "archive";
      if (c?.db === "checking") return "checking";
      if (c && (c.count || c.req)) return "loading";
      if (c?.force) return "wait";
      return "none";
    },
    /** 못 받은 까닭 · 받는 날짜별 파일 {day, mb} · 2일 지난 봉인가 */
    fail: (t) => s.candles.get(t)?.fail ?? "",
    arch: (t) => s.candles.get(t)?.arch ?? null,
    old: (t) => t * 1000 < Date.now() - API_MS,
    /** 받은 정도 0~1 (시간으로) */
    progress(t) {
      const c = s.candles.get(t);
      if (!c) return 0;
      if (c.done) return 1;
      const end = Math.min(c.E, Date.now());
      return c.lastT == null ? 0 : Math.max(0, Math.min(1, (c.lastT - c.S) / Math.max(1, end - c.S)));
    },
    get error() {
      return s.err;
    },
    get queued() {
      return s.running;
    },
    usedPerMin() {
      const now = Date.now();
      return s.spent.filter((x) => x >= now - 60e3).length;
    },
    dispose() {
      s.detach(listen);
    },
  };
}

/** 봉 하나의 칸 묶음 (칸 크기·받은 양이 같으면 다시 안 묶는다) */
function binned(c, step, mult) {
  if (!c.bin || c.bin.step !== step || c.bin.ver !== c.ver || c.bin.mult !== mult) c.bin = { step, ver: c.ver, mult, ...binPrices(c.prices, step, mult) };
  return c.bin;
}

/**
 * 그리는 것 (가격 창 맨 위). get() → {bars, fp, mult, hidden(bar), ratio, show} 또는 null
 * 봉 간격이 MIN_SPACING보다 좁으면 안 그린다 (범례가 "확대하면 보여요"). 그때는 누른 봉(pick) 하나만 PICK_W 폭으로
 */
export class FootprintView {
  constructor(get) {
    this.get = get;
    this.zoomOk = false;
    this.step = null;
    this.pick = null; // 멀리서 누른 봉 t (0.50.0)
    this.pickRect = null; // 그 칸 자리 (다시 누르면 닫기)
    // "normal" = 봉 바로 위, 이평선 · VWMA · VWAP 같은 지표 선보다는 아래 (0.49.0, 사용자: 지금 봉이 이평선에 닿았나 봐야 하는데 칸이 선을 가렸다)
    // → 선이 칸 위로 지나가고, 칸(체결이 있던 가격)이 선에 걸쳐 있으면 그 봉이 선 가격에서 거래된 것
    this._views = [{ zOrder: () => "normal", renderer: () => ({ draw: (t) => this.draw(t) }) }];
  }
  attached({ chart, series, requestUpdate }) {
    this.chart = chart;
    this.series = series;
    this.req = requestUpdate;
  }
  detached() {
    this.chart = this.series = this.req = null;
  }
  updateAllViews() {}
  paneViews() {
    return this._views;
  }
  update() {
    this.req?.();
  }
  /** 화면에서 ROW_PX가 되는 칸 크기 */
  stepFor(price) {
    const y1 = this.series.priceToCoordinate(price);
    const y2 = this.series.priceToCoordinate(price * 1.01);
    if (y1 == null || y2 == null || Math.abs(y2 - y1) < 1e-6) return null;
    return niceStep(((price * 0.01) / Math.abs(y2 - y1)) * ROW_PX);
  }
  draw(target) {
    this.pickRect = null;
    const g = this.get();
    if (!g || !this.chart || !g.bars.length) return;
    const ts = this.chart.timeScale();
    const bs = ts.options().barSpacing ?? 6;
    this.zoomOk = bs >= MIN_SPACING;
    if (!this.zoomOk) return this.drawPick(target, g, ts);
    const r = ts.getVisibleLogicalRange();
    if (!r) return;
    const i0 = Math.max(0, Math.floor(r.from));
    const i1 = Math.min(g.bars.length - 1, Math.ceil(r.to));
    const step = this.stepFor(g.bars[i1].c);
    this.step = step;
    if (!step) return;
    const W = Math.min(bs * 0.92, 220);
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      for (let i = i0; i <= i1; i++) {
        const b = g.bars[i];
        if (g.hidden(b)) continue;
        const x = ts.logicalToCoordinate(i);
        if (x != null) this.drawOne(ctx, g, b, x, W, step);
      }
    });
  }
  /**
   * 멀리서(봉 간격이 좁을 때) 누른 봉 하나만 PICK_W 폭으로 크게 (0.50.0, 사용자: "멀리서 볼 때 캔들 누르면 풋프린트 볼 수 있게").
   * 칸은 그 봉 가운데에 → 이평선 · VWMA 선이 칸 위로 지나가는 자리가 그 봉 자리의 선 가격. 화면 끝이면 안으로 밀고, 그때는 누른 봉에 테두리
   */
  drawPick(target, g, ts) {
    if (this.pick == null) return;
    const i = g.bars.findIndex((b) => b.t === this.pick);
    const b = g.bars[i];
    if (!b || g.hidden(b)) return;
    const x0 = ts.logicalToCoordinate(i);
    const step = this.stepFor(b.c);
    this.step = step;
    if (x0 == null || !step) return;
    const W = PICK_W;
    const x = Math.max(W / 2 + 2, Math.min(ts.width() - W / 2 - 2, x0));
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      const R = this.drawOne(ctx, g, b, x, W, step, true);
      if (!R) return;
      ctx.strokeStyle = "#ffb020";
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(R.left) + 0.5, Math.round(R.top) + 0.5, Math.round(R.right - R.left) - 1, Math.round(R.bottom - R.top) - 1);
      label(ctx, "다시 누르면 닫기", x, R.top - 9, "#ffb020", W);
      if (Math.abs(x - x0) > 1) {
        const yH = this.series.priceToCoordinate(b.h);
        const yL = this.series.priceToCoordinate(b.l);
        if (yH != null && yL != null) {
          const w = Math.max(6, (ts.options().barSpacing ?? 6) * 0.9);
          ctx.strokeRect(Math.round(x0 - w / 2) + 0.5, Math.round(Math.min(yH, yL) - 3) + 0.5, Math.round(w), Math.round(Math.abs(yL - yH) + 6));
        }
      }
      this.pickRect = { left: R.left, top: R.top - 18, right: R.right, bottom: R.bottom + 30 };
    });
  }
  /** y가 봉 b 위아래 끝에서 12px 안인가 (멀리서 누르기: 좁은 봉도 누르기 쉽게) */
  onCandle(b, y) {
    const yH = this.series?.priceToCoordinate(b.h);
    const yL = this.series?.priceToCoordinate(b.l);
    return yH != null && yL != null && y >= Math.min(yH, yL) - 12 && y <= Math.max(yH, yL) + 12;
  }
  /** (x, y)가 크게 연 칸 안인가 */
  inPick(x, y) {
    const R = this.pickRect;
    return !!R && x >= R.left && x <= R.right && y >= R.top && y <= R.bottom;
  }
  /** 봉 하나 (x = 가운데, W = 폭) → 그린 바탕 {left, top, right, bottom} (칸이 아직 없으면 상태 글자 자리) */
  drawOne(ctx, g, b, x, W, step, picked = false) {
    const up = upColor();
    const dn = downColor();
    const yOf = (p) => this.series.priceToCoordinate(p);
    const left = x - W / 2;
    const c = g.fp.candle(b.t);
    const st = g.fp.state(b.t, g.n(b.t));
    const yHi = yOf(b.h);
    const yLo = yOf(b.l);
    if (yHi == null || yLo == null) return null;
    if (!c || !c.count) {
      // 아직 없음: 누르지 않은 봉은 아무것도 안 그림 (0.51.0). 누른 봉은 위에 상태 글자만 (봉 폭에 맞는 가장 긴 글자 → 옆 봉 글자와 겹치지 않게)
      if (st === "none") return null;
      const a = g.fp.arch(b.t);
      const mb = a?.mb != null ? `${a.mb >= 10 ? Math.round(a.mb) : a.mb.toFixed(1)}MB ` : "";
      const texts =
        st === "checking" ? ["PC에서 찾는 중", "PC"]
        : st === "archive" ? [`2일 지난 봉 · 하루치 파일 ${mb}받는 중…`, `하루치 파일 ${mb}받는 중`, `파일 ${mb}받는 중`, "파일"]
        : st === "fail" ? [`못 받음: ${g.fp.fail(b.t)}`, "못 받음 · 다시 누르기", "못 받음", "✕"]
        : st === "loading" ? ["받는 중…", "받는 중"]
        : ["차례 기다림", "차례"];
      const R = { left, top: yHi - 17, right: left + W, bottom: yHi + 4 };
      if (picked) {
        ctx.fillStyle = "rgba(11,13,16,0.86)";
        ctx.fillRect(R.left, R.top, W, R.bottom - R.top);
      }
      label(ctx, texts, x, yHi - 6, "#a0a6ae", W);
      return R;
    }
    const B = binned(c, step, g.mult);
    if (!B.rows.length) return null;
    const top = yOf((B.rows[0].k + 1) * step);
    const bot = yOf(B.rows[B.rows.length - 1].k * step);
    if (top == null || bot == null) return null;
    // 바탕: 봉을 덮는 어두운 칸 + 왼쪽에 얇은 봉
    const bgTop = Math.min(top, yHi) - 1;
    const bgBot = Math.max(bot, yLo) + 1;
    ctx.fillStyle = "rgba(11,13,16,0.86)";
    ctx.fillRect(left, bgTop, W, bgBot - bgTop);
    const yo = yOf(b.o);
    const yc = yOf(b.c);
    const col = b.c >= b.o ? up : dn;
    ctx.fillStyle = col;
    ctx.fillRect(left + 3, Math.min(yHi, yLo), 1, Math.abs(yLo - yHi));
    if (yo != null && yc != null) ctx.fillRect(left + 2, Math.min(yo, yc), 3, Math.max(1, Math.abs(yc - yo)));
    const cellL = left + 8;
    const cellW = W - 9;
    const mid = cellL + cellW / 2;
    let maxD = 0;
    for (const row of B.rows) maxD = Math.max(maxD, Math.abs(row.b - row.s));
    const imb = g.imbalance ? imbalances(B.rows, g.ratio) : null;
    B.rows.forEach((row, k) => {
      const y1 = yOf((row.k + 1) * step);
      const y2 = yOf(row.k * step);
      if (y1 == null || y2 == null) return;
      const h = Math.abs(y2 - y1);
      const yt = Math.min(y1, y2);
      const d = row.b - row.s;
      ctx.fillStyle = rgba(d >= 0 ? up : dn, 0.1 + (maxD > 0 ? (0.5 * Math.abs(d)) / maxD : 0));
      ctx.fillRect(cellL, yt + 0.5, cellW, Math.max(1, h - 1));
      if (k === B.poc) {
        ctx.strokeStyle = "#ffb020";
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(cellL) + 0.5, Math.round(yt) + 0.5, Math.round(cellW) - 1, Math.max(1, Math.round(h) - 1));
      }
      if (h < 10) return;
      const fs = Math.min(11, Math.floor(h - 3));
      ctx.textBaseline = "middle";
      const ym = yt + h / 2;
      if (g.show === "delta" || cellW < 84) {
        ctx.font = `${fs}px "Segoe UI", sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = d >= 0 ? up : dn;
        ctx.fillText(qtySigned(d), mid, ym);
        return;
      }
      const ib = imb?.[k];
      ctx.font = `${ib?.sell ? "bold " : ""}${fs}px "Segoe UI", sans-serif`;
      ctx.textAlign = "right";
      ctx.fillStyle = ib?.sell ? dn : "#d5d9de";
      ctx.fillText(qty(row.s), mid - 5, ym);
      ctx.font = `${fs}px "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.fillStyle = "#6b7280";
      ctx.fillText("×", mid, ym);
      ctx.font = `${ib?.buy ? "bold " : ""}${fs}px "Segoe UI", sans-serif`;
      ctx.textAlign = "left";
      ctx.fillStyle = ib?.buy ? up : "#d5d9de";
      ctx.fillText(qty(row.b), mid + 5, ym);
    });
    // 아래: 델타 · 거래량 (받는 중이면 몇 %)
    const D = B.buy - B.sell;
    const yb = Math.max(bot, yLo) + 12;
    const pct = `${Math.round(g.fp.progress(b.t) * 100)}%`;
    const V = `V ${qty(B.buy + B.sell)}`;
    const vs =
      st === "loading" ? [`${V} · 받는 중 ${pct}`, `${V} · ${pct}`, pct]
      : st === "fail" ? [`${V} · 못 받음 (다시 누르기)`, `${V} · 못 받음`, V]
      : st === "part" ? [`${V} · 일부만 ${pct} (앱 켜 둔 동안만)`, `${V} · 일부만 ${pct}`, `일부 ${pct}`] // 국내 주식 (한투, 0.56.0)
      : [V];
    label(ctx, `Δ ${qtySigned(D)}`, x, yb, D >= 0 ? up : dn, W);
    label(ctx, vs, x, yb + 13, "#a0a6ae", W);
    return { left, top: bgTop, right: left + W, bottom: bgBot };
  }
}

/** 글자 하나 또는 [긴 것 → 짧은 것] 중 maxW 안에 들어가는 첫 글자 */
function label(ctx, text, x, y, color, maxW) {
  ctx.font = '11px "Segoe UI", "Malgun Gothic", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const list = Array.isArray(text) ? text : [text];
  const t = list.find((s) => ctx.measureText(s).width <= maxW) ?? list[list.length - 1];
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(11,13,16,0.9)";
  ctx.strokeText(t, x, y, maxW);
  ctx.fillStyle = color;
  ctx.fillText(t, x, y, maxW);
}
