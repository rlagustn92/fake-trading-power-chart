// 풋프린트 (0.48.0, 사용자 요청 2026-12-05: "풋프린트가 진짜 도움이 될 것 같아 … 껐다 켜고 눈에 보이는 봉만 받아오면 괜찮지 않을까?")
// 봉 하나를 가격 칸으로 나눠 칸마다 "시장가로 판 양 × 시장가로 산 양"을 보여 준다 (바이낸스 선물 체결 묶음 aggTrades).
// - 받는 양이 크다: 체결 묶음 1,000개에 요청 1번(무게 20). BTC 1분봉 하나가 2만~4만 개(요청 20~40번)일 때도 있다
//   → 화면에 보이는 봉만, 최근 봉부터, 1분에 정한 횟수까지만. 어림 요청 수가 정한 값보다 큰 봉은 "무거움" → 그 봉을 누르면 받는다.
// - 켜 둔 동안은 실시간 체결(웹소켓, 요청 무게 없음)로 지금 봉을 쌓는다. 받는 중에 들어온 체결은 모아 뒀다가 번호로 이어 붙인다
//   (체결 묶음 번호는 종목마다 1씩 늘어난다 → 겹침·빠짐을 번호로 안다).
// - 메모리에만 (종목·봉마다 300개까지), 차트 저장소와 따로.
import * as BN from "../sources/binance.js";
import { upColor, downColor, rgba } from "../core/colors.js";
import { qty, qtySigned } from "../ui/format.js";

const KEEP = 300; // 저장해 두는 봉 수 (종목·봉마다)
const BUF_MAX = 200000; // 받는 중에 모아 두는 실시간 체결 (넘으면 버리고 요청으로 따라잡는다)
export const MIN_SPACING = 50; // 봉 간격이 이보다 좁으면 안 그린다 (글자가 안 들어감)
const ROW_PX = 16; // 가격 칸 높이 목표 (px)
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

/** 지난 봉을 받는 데 드는 요청 어림: 봉의 체결 수 × (체결 묶음 ÷ 체결 비율) ÷ 1,000. 체결 수를 아직 모르면 null */
export const estRequests = (n, ratio) => (n > 0 ? Math.max(1, Math.ceil((n * ratio) / 1000)) : null);

class Store {
  constructor(sym, tf, sec) {
    this.sym = sym;
    this.tf = tf;
    this.sec = sec;
    this.candles = new Map(); // 봉 시작 t → candle
    this.base = null; // 봉 시작 시각 눈금 (차트 봉 하나의 t)
    this.lastA = null; // 실시간으로 마지막에 본 체결 번호
    this.wsFrom = Infinity; // 이 시각(ms) 뒤 체결은 실시간으로 빠짐없이 받음 (끊기면 다시)
    this.ratio = 0.5; // 체결 묶음 ÷ 체결 (받아 본 봉으로 배운다)
    this.want = []; // [{t, est}] 최근 봉부터 (보이는 봉)
    this.active = new Set(); // 받기로 한 봉 t (가벼운 보이는 봉 · 누른 봉) → 이 봉의 실시간 체결만 모아 둔다
    this.limit = { rate: 40, auto: 30 };
    this.spent = []; // 요청 시각 ms (1분 창)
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
      c = { t, S: t * 1000, E: (t + this.sec) * 1000, prices: new Map(), from: null, cursor: t * 1000, done: false, caught: false, buf: [], count: 0, lastT: null, req: 0, ver: 0, force: false, n: 0, bin: null };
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
    }
    if (!this.candles.has(t) && t + this.sec <= Date.now() / 1000 - this.sec) return; // 한참 지난 봉 (늦게 온 체결)
    const c = this.candle(t);
    if (c.done) return;
    if (c.from == null && c.S >= this.wsFrom) c.from = tr.a; // 이 봉은 시작부터 실시간으로 봤다
    if (c.from == null && !c.force && !this.active.has(t)) return; // 안 받기로 한 봉: 모아 두지 않는다 (누르면 처음부터 요청으로)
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
  needs(c, est) {
    if (this.upToDate(c)) return false;
    if (c.caught && !c.buf.length) return false;
    return c.force || c.from != null || (est != null && est <= this.limit.auto);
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
        // 누른 봉이 먼저, 그다음 보이는 봉을 최근 것부터
        const ok = (x) => this.needs(this.candle(x.t), x.est);
        const w = this.want.find((x) => this.candles.get(x.t)?.force && ok(x)) ?? this.want.find(ok);
        if (!w) break;
        const c = this.candle(w.t);
        await this.gate();
        if (!this.subs.size) break;
        await this.step(c);
        this.err = "";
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
 *   want(list): 보이는 봉 [{t, n(체결 수)}] 최근 봉부터 → 가벼운 봉부터 받는다 · grab(t): 그 봉은 무거워도 받기
 *   candle(t): {prices, count, done, …} 또는 null · state(t, n): "ok" 다 있음 · "live" 지금 봉(실시간) · "loading" 받는 중 · "heavy" 눌러야 받음 · "wait" 차례 기다림
 */
export function openFootprint(sym, tf, sec, onChange) {
  const key = `${sym}|${tf}`;
  let s = stores.get(key);
  if (!s) stores.set(key, (s = new Store(sym, tf, sec)));
  const listen = () => onChange?.();
  s.attach(listen);
  return {
    store: s,
    setLimit(rate, auto) {
      s.limit = { rate, auto };
    },
    want(list, base) {
      if (base != null) s.base = base;
      s.want = list.map((x) => ({ t: x.t, est: estRequests(x.n, s.ratio) }));
      s.active = new Set(s.want.filter((w) => w.est != null && w.est <= s.limit.auto).map((w) => w.t));
      for (const x of list) if (x.n) s.candle(x.t).n = x.n;
      s.run();
    },
    grab(t) {
      const c = s.candle(t);
      c.force = true;
      if (!s.want.some((w) => w.t === t)) s.want.unshift({ t, est: 0 });
      s.run();
    },
    candle: (t) => s.candles.get(t) ?? null,
    est: (n) => estRequests(n, s.ratio),
    state(t, n) {
      const c = s.candles.get(t);
      if (c?.done) return "ok";
      if (c && s.upToDate(c)) return "live";
      if (c && (c.count || c.req)) return "loading";
      const est = estRequests(n, s.ratio);
      if (c?.force || est == null || est <= s.limit.auto) return "wait";
      return "heavy";
    },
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
 * 봉 간격이 MIN_SPACING보다 좁으면 안 그린다 (범례가 "확대하면 보여요")
 */
export class FootprintView {
  constructor(get) {
    this.get = get;
    this.zoomOk = false;
    this.step = null;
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
    const g = this.get();
    if (!g || !this.chart || !g.bars.length) return;
    const ts = this.chart.timeScale();
    const bs = ts.options().barSpacing ?? 6;
    this.zoomOk = bs >= MIN_SPACING;
    if (!this.zoomOk) return;
    const r = ts.getVisibleLogicalRange();
    if (!r) return;
    const i0 = Math.max(0, Math.floor(r.from));
    const i1 = Math.min(g.bars.length - 1, Math.ceil(r.to));
    const step = this.stepFor(g.bars[i1].c);
    this.step = step;
    if (!step) return;
    const up = upColor();
    const dn = downColor();
    const yOf = (p) => this.series.priceToCoordinate(p);
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      for (let i = i0; i <= i1; i++) {
        const b = g.bars[i];
        if (g.hidden(b)) continue;
        const x = ts.logicalToCoordinate(i);
        if (x == null) continue;
        const W = Math.min(bs * 0.92, 220);
        const left = x - W / 2;
        const c = g.fp.candle(b.t);
        const st = g.fp.state(b.t, g.n(b.t));
        const yHi = yOf(b.h);
        const yLo = yOf(b.l);
        if (yHi == null || yLo == null) continue;
        if (!c || !c.count) {
          // 아직 없음: 봉 위에 상태 글자만 (봉 폭에 맞는 가장 긴 글자 → 옆 봉 글자와 겹치지 않게)
          const est = g.fp.est(g.n(b.t));
          const texts = st === "heavy" ? [`무거움 · 누르면 받기 (요청 약 ${est}번)`, "무거움 · 누르면 받기", `무거움 ${est}번`, "무거움"] : st === "loading" ? ["받는 중…", "받는 중"] : ["차례 기다림", "차례"];
          label(ctx, texts, x, yHi - 6, "#a0a6ae", W);
          continue;
        }
        const B = binned(c, step, g.mult);
        if (!B.rows.length) continue;
        const top = yOf((B.rows[0].k + 1) * step);
        const bot = yOf(B.rows[B.rows.length - 1].k * step);
        if (top == null || bot == null) continue;
        // 바탕: 봉을 덮는 어두운 칸 + 왼쪽에 얇은 봉
        ctx.fillStyle = "rgba(11,13,16,0.86)";
        ctx.fillRect(left, Math.min(top, yHi) - 1, W, Math.max(bot, yLo) - Math.min(top, yHi) + 2);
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
        const vs = st === "loading" ? [`${V} · 받는 중 ${pct}`, `${V} · ${pct}`, pct] : st === "heavy" ? [`${V} · 누르면 마저`, `${V} · 누르기`, V] : [V];
        label(ctx, `Δ ${qtySigned(D)}`, x, yb, D >= 0 ? up : dn, W);
        label(ctx, vs, x, yb + 13, "#a0a6ae", W);
      }
    });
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
