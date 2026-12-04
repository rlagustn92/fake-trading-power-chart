// 🐋 고래 데이터 (0.44.0) — 거래소 6곳의 공개 체결·청산 메시지를 한 모양으로 바꾸는 순수 계산만
// (연결은 worker.js, 화면은 panel.js, REST는 markets.js). 이 폴더(web/whales/)는 따로 떼어 둔 기능이다:
// 앱의 다른 코드는 이 폴더를 불러오지 않는다 (main.js가 🐋 버튼을 누를 때만 import). 폴더째 지워도 차트는 그대로.
//
// 한 모양:
//   체결 {side: 1 매수 | -1 매도 (테이커 방향), usd, px, t(ms)}
//   청산 {side: "L" 롱 포지션 청산 | "S" 숏 포지션 청산, usd, px, t(ms)}
// 2026-12-04 실제 메시지로 확인한 것 (tests.js에 그대로 넣어 둠):
//   바이낸스 aggTrade q=코인 수, m=true면 매수자가 메이커 → 테이커 매도 · forceOrder S=SELL이면 롱 청산 (청산 주문이 매도)
//   바이비트 publicTrade v=코인 수, S=테이커 · allLiquidation S=Buy면 롱 청산 (문서: "Buy update = long position liquidated")
//   OKX trades sz=계약 수 × ctVal(BTC 0.01, PEPE 1천만) · liquidation-orders는 SWAP 전 종목이 한 채널 → instId로 거른다, posSide long = 롱 청산
//   게이트 futures.trades size=계약 수(+매수 −매도) × quanto_multiplier(BTC 0.0001, SOXL 0.01)
//          public_liquidates size<0 = 롱 청산 (문서엔 부호 설명이 없어서 2분 동안 바이낸스·OKX와 같은 순간을 맞춰 봄: 14번 모두 일치)
//   비트겟 v3 publicTrade v=코인 수, S=테이커 · liquidation side=buy면 롱 청산, amount=달러(USDT), 1초에 롱·숏 가장 큰 것 하나씩만 옴
//   하이퍼리퀴드 trades sz=코인 수, side B=매수 A=매도 (청산 공개 채널 없음)

export const EXCHANGES = [
  { key: "binance", name: "바이낸스", tag: "BN", liq: true },
  { key: "bybit", name: "바이비트", tag: "BY", liq: true },
  { key: "okx", name: "OKX", tag: "OK", liq: true },
  { key: "gate", name: "게이트", tag: "GT", liq: true },
  { key: "bitget", name: "비트겟", tag: "BG", liq: true },
  { key: "hl", name: "하이퍼리퀴드", tag: "HL", liq: false },
];
export const EX_KEYS = EXCHANGES.map((e) => e.key);
export const exOf = (key) => EXCHANGES.find((e) => e.key === key);

// 거래소가 정한 간격보다 조금 짧게 핑 (바이비트 20초, OKX·비트겟 30초 안, 하이퍼리퀴드 60초 안)
const PING_MS = { bybit: 18000, okx: 25000, gate: 20000, bitget: 25000, hl: 30000 };

/**
 * 거래소 하나에 맺을 연결: {url, subs(nowSec) → 보낼 문자열들, ping() → 문자열|null, pingMs}
 * trades·liqs = 받을 것 (청산이 없는 거래소는 liqs를 무시). 받을 게 없으면 null
 */
export function plan(ex, inst, { trades = true, liqs = true } = {}) {
  const liq = liqs && exOf(ex)?.liq;
  if (!inst || (!trades && !liq)) return null;
  const J = (o) => JSON.stringify(o);
  switch (ex) {
    case "binance": {
      const s = inst.toLowerCase();
      // markPrice(3초마다)는 살아 있는지 보려고만: 바이낸스는 앱이 보내는 핑이 없어서, 조용한 종목(밤의 주식 선물)은 1분 넘게 아무것도 안 올 수 있다
      const streams = [trades && `${s}@aggTrade`, liq && `${s}@forceOrder`, `${s}@markPrice`].filter(Boolean).join("/");
      // 봉 연결(sources/binance.js)과 같은 /market 주소, 다른 연결. 핑은 서버가 보내고 브라우저가 알아서 답한다
      return { url: `wss://fstream.binance.com/market/stream?streams=${streams}`, subs: () => [], ping: null, pingMs: 0 };
    }
    case "bybit":
      return {
        url: "wss://stream.bybit.com/v5/public/linear",
        subs: () => [J({ op: "subscribe", args: [trades && `publicTrade.${inst}`, liq && `allLiquidation.${inst}`].filter(Boolean) })],
        ping: () => J({ op: "ping" }),
        pingMs: PING_MS.bybit,
      };
    case "okx":
      // 443 포트 (8443은 곧 닫는다는 OKX 공지, 2026-12-04 받은 메시지)
      return {
        url: "wss://ws.okx.com/ws/v5/public",
        subs: () => [J({ op: "subscribe", args: [trades && { channel: "trades", instId: inst }, liq && { channel: "liquidation-orders", instType: "SWAP" }].filter(Boolean) })],
        ping: () => "ping",
        pingMs: PING_MS.okx,
      };
    case "gate":
      return {
        url: "wss://fx-ws.gateio.ws/v4/ws/usdt",
        subs: (now) => [trades && J({ time: now, channel: "futures.trades", event: "subscribe", payload: [inst] }), liq && J({ time: now, channel: "futures.public_liquidates", event: "subscribe", payload: [inst] })].filter(Boolean),
        ping: () => J({ time: Math.floor(Date.now() / 1000), channel: "futures.ping" }),
        pingMs: PING_MS.gate,
      };
    case "bitget":
      return {
        url: "wss://ws.bitget.com/v3/ws/public",
        subs: () => [J({ op: "subscribe", args: [trades && { instType: "usdt-futures", topic: "publicTrade", symbol: inst }, liq && { instType: "usdt-futures", topic: "liquidation", symbol: inst }].filter(Boolean) })],
        ping: () => "ping",
        pingMs: PING_MS.bitget,
      };
    case "hl":
      if (!trades) return null;
      return {
        url: "wss://api.hyperliquid.xyz/ws",
        subs: () => [J({ method: "subscribe", subscription: { type: "trades", coin: inst } })],
        ping: () => J({ method: "ping" }),
        pingMs: PING_MS.hl,
      };
  }
  return null;
}

const num = (v) => {
  const x = +v;
  return Number.isFinite(x) ? x : NaN;
};
const ok = (r) => r.usd > 0 && r.px > 0 && r.t > 0;

/**
 * 메시지 한 줄 → {trades, liqs} | {err, fatal} | null(핑 답·구독 확인 등)
 * ctx = {inst, mult(계약 하나의 코인 수: OKX ctVal · 게이트 quanto_multiplier, 나머지 1)}
 * 모양이 이상한 메시지는 던지지 않고 null (worker가 세기만 한다)
 */
export function parse(ex, raw, ctx) {
  if (raw === "pong") return null;
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  const mult = ctx?.mult > 0 ? ctx.mult : 1;
  const trades = [];
  const liqs = [];
  switch (ex) {
    case "binance": {
      const d = m.data;
      if (d?.e === "aggTrade") trades.push({ side: d.m ? -1 : 1, px: num(d.p), usd: num(d.p) * num(d.q), t: num(d.T) });
      else if (d?.e === "forceOrder" && d.o && (!ctx?.inst || d.o.s === ctx.inst)) {
        const o = d.o;
        const px = num(o.ap) > 0 ? num(o.ap) : num(o.p);
        liqs.push({ side: o.S === "SELL" ? "L" : "S", px, usd: px * (num(o.z) > 0 ? num(o.z) : num(o.q)), t: num(o.T) });
      }
      break;
    }
    case "bybit": {
      if (m.success === false) return { err: String(m.ret_msg || "구독 실패"), fatal: true };
      const topic = String(m.topic ?? "");
      if (topic.startsWith("publicTrade.")) for (const x of m.data ?? []) trades.push({ side: x.S === "Buy" ? 1 : -1, px: num(x.p), usd: num(x.p) * num(x.v), t: num(x.T) });
      else if (topic.startsWith("allLiquidation.")) for (const x of m.data ?? []) liqs.push({ side: x.S === "Buy" ? "L" : "S", px: num(x.p), usd: num(x.p) * num(x.v), t: num(x.T) });
      break;
    }
    case "okx": {
      if (m.event === "error") return { err: String(m.msg || "구독 실패"), fatal: true };
      const ch = m.arg?.channel;
      if (ch === "trades") for (const x of m.data ?? []) trades.push({ side: x.side === "buy" ? 1 : -1, px: num(x.px), usd: num(x.px) * num(x.sz) * mult, t: num(x.ts) });
      else if (ch === "liquidation-orders")
        for (const d of m.data ?? []) {
          if (ctx?.inst && d.instId !== ctx.inst) continue;
          for (const x of d.details ?? []) {
            const long = x.posSide === "long" || (x.posSide === "net" && x.side === "sell");
            liqs.push({ side: long ? "L" : "S", px: num(x.bkPx), usd: num(x.bkPx) * num(x.sz) * mult, t: num(x.ts) });
          }
        }
      break;
    }
    case "gate": {
      if (m.error) return { err: String(m.error.message ?? m.error.msg ?? JSON.stringify(m.error)), fatal: m.event === "subscribe" };
      if (m.event !== "update" || !Array.isArray(m.result)) break;
      if (m.channel === "futures.trades")
        for (const x of m.result) {
          const sz = num(x.size);
          trades.push({ side: sz > 0 ? 1 : -1, px: num(x.price), usd: num(x.price) * Math.abs(sz) * mult, t: num(x.create_time_ms) || num(x.create_time) * 1000 });
        }
      else if (m.channel === "futures.public_liquidates")
        for (const x of m.result) {
          if (ctx?.inst && x.contract && x.contract !== ctx.inst) continue;
          const sz = num(x.size);
          liqs.push({ side: sz < 0 ? "L" : "S", px: num(x.price), usd: num(x.price) * Math.abs(sz) * mult, t: num(x.time) });
        }
      break;
    }
    case "bitget": {
      if (m.event === "error") return { err: String(m.msg || "구독 실패"), fatal: true };
      if (m.action !== "update") break; // snapshot(구독 직후 지난 기록)은 건너뛴다
      const topic = m.arg?.topic;
      if (topic === "publicTrade") for (const x of m.data ?? []) trades.push({ side: x.S === "buy" ? 1 : -1, px: num(x.p), usd: num(x.p) * num(x.v), t: num(x.T) });
      else if (topic === "liquidation")
        for (const x of m.data ?? []) {
          if (ctx?.inst && x.symbol && x.symbol !== ctx.inst) continue;
          liqs.push({ side: x.side === "buy" ? "L" : "S", px: num(x.price), usd: num(x.amount), t: num(x.ts) });
        }
      break;
    }
    case "hl": {
      if (m.channel === "error") return { err: String(m.data ?? "오류"), fatal: true };
      if (m.channel === "trades") for (const x of m.data ?? []) trades.push({ side: x.side === "B" ? 1 : -1, px: num(x.px), usd: num(x.px) * num(x.sz), t: num(x.time) });
      break;
    }
    default:
      return null;
  }
  if (!trades.length && !liqs.length) return null;
  return { trades: trades.filter(ok), liqs: liqs.filter(ok) };
}

/**
 * 잘게 나뉜 체결 합치기: 같은 순간(ms)·같은 방향 체결 = 주문 하나.
 * 바이비트·게이트·비트겟·하이퍼리퀴드는 큰 주문을 메이커마다 나눠 보내고, 바이낸스·OKX도 가격대가 다르면 나눠 보낸다.
 * → [지금 묶음, 끝난 묶음 | null]. 묶음 {side, t, usd, pxu(가격×금액 합 → 평균가)}
 */
export function addFill(group, f) {
  if (group && group.side === f.side && group.t === f.t) {
    group.usd += f.usd;
    group.pxu += f.px * f.usd;
    return [group, null];
  }
  return [{ side: f.side, t: f.t, usd: f.usd, pxu: f.px * f.usd }, group];
}
export const groupRow = (g) => ({ side: g.side, t: g.t, usd: g.usd, px: g.pxu / g.usd });

// ── 종목 맞추기 ──

/** 차트 종목 id → 이름 뿌리. "bn:BTCUSDT"·"ok:BTC-USDT-SWAP"·"hl:BTC" → BTC, "hl:xyz:SOXL" → SOXL. 지원 안 하면 null */
export function baseOf(id) {
  if (typeof id !== "string") return null;
  let m;
  if ((m = /^bn:([A-Z0-9]+)USDT$/.exec(id))) return { base: m[1], ex: "binance", inst: id.slice(3) };
  if ((m = /^ok:([A-Z0-9]+)-USDT-SWAP$/.exec(id))) return { base: m[1], ex: "okx", inst: id.slice(3) };
  if ((m = /^hl:(?:([a-z0-9]+):)?([A-Za-z0-9]+)$/.exec(id))) return { base: m[2], ex: "hl", inst: id.slice(3), dex: m[1] ?? "" };
  return null;
}

/** 이름 뿌리 → 거래소마다 찾아볼 종목 이름 (있는지는 markets.js가 REST로 확인) */
export function candidates(base) {
  return { binance: `${base}USDT`, bybit: `${base}USDT`, okx: `${base}-USDT-SWAP`, gate: `${base}_USDT`, bitget: `${base}USDT` };
}

/** 같은 것인지: 가격이 5% 안 (이름만 같은 다른 것 — 1000PEPE와 PEPE, 원유 CL과 콜게이트 — 을 거른다) */
export const samePx = (a, b, tol = 0.05) => a > 0 && b > 0 && Math.abs(Math.log(a / b)) < tol;

// ── 롱/숏 비율 (REST 응답 → 롱 계정 비중 0~1) ──
export function longShare(ex, j) {
  const r2l = (r) => (r > 0 ? r / (1 + r) : NaN);
  try {
    switch (ex) {
      case "binance":
        return num(j?.[j.length - 1]?.longAccount);
      case "bybit":
        return num(j?.result?.list?.[0]?.buyRatio);
      case "okx":
        return r2l(num(j?.data?.[0]?.[1]));
      case "bitget": {
        const list = (j?.data ?? []).slice().sort((a, b) => num(a.ts) - num(b.ts));
        return num(list[list.length - 1]?.longAccountRatio);
      }
      case "gate":
        return r2l(num(j?.[j.length - 1]?.lsr_account));
    }
  } catch {
    /* 모양이 다르면 없음 */
  }
  return NaN;
}

// ── 보기 ──

/** 원화 금액 → "13.5억" "8억" "1.5천만" "700만" "80만" (짧게) */
export function wonText(w) {
  if (!(w > 0)) return "—";
  const r1 = (x) => String(Math.round(x * 10) / 10);
  if (w >= 1e8) return `${w >= 1e10 ? Math.round(w / 1e8).toLocaleString("en-US") : r1(w / 1e8)}억`;
  if (w >= 1e7) return `${r1(w / 1e7)}천만`;
  return `${Math.max(1, Math.round(w / 1e4))}만`;
}

/** 가격 보기: 1000 넘으면 소수 없이 쉼표, 작으면 유효숫자 5자리쯤 */
export function pxText(p) {
  if (!(p > 0)) return "—";
  if (p >= 1000) return Math.round(p).toLocaleString("en-US");
  if (p >= 1) return String(+p.toFixed(2));
  return String(+p.toPrecision(4));
}
