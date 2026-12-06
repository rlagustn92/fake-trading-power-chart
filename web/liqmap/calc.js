// 🎯 청산 지도 계산 (0.55.0) — 순수 계산만 (시험: tests.js "청산 지도"). 연결·화면은 hub.js · hl.js · markets.js · view.js · panel.js
// 사용자 (2026-12-06): "어디서 찌르면 터지고, 어디까지 내리면 다시 반등하는지 보고 싶어". 고래 데이터(whales/)와는 따로 (사용자 요청)
//   앞으로 터질 자리 = 하이퍼리퀴드 실제 포지션의 청산가 (공개 데이터 · 그 거래소 몫만, BTC는 큰 거래소 미결제약정의 약 1/5)
//   지난 실제 청산 = 바이낸스 · OKX 전 종목 청산 (앱이 켜져 있던 동안 이 PC에 쌓은 것)
//   펀딩 · 미결제약정 = 바이낸스 · OKX · 바이빗 · 하이퍼리퀴드 공개 시세
// 짐작으로 청산가를 지어내는 지도(배율 비율을 가정하는 방식)는 넣지 않았다: 맞는지 확인할 방법이 없어서.

export const EX_NAME = { 1: "바이낸스", 2: "OKX" };
const num = (v) => (v == null || v === "" ? NaN : +v);

// ── 종목 이름 ──

const PREFIX = [
  ["1000000", 1e6],
  ["1000", 1e3],
  ["1M", 1e6],
];
/** 거래소 종목 이름 앞의 묶음 단위 떼기: 1000PEPE → {coin: PEPE, mult: 1000} (가격 = 코인 1개 가격 × mult) */
export function splitMult(s) {
  for (const [p, m] of PREFIX) if (s.startsWith(p) && /^[A-Z]/.test(s.slice(p.length))) return { coin: s.slice(p.length), mult: m };
  return { coin: s, mult: 1 };
}

/** 차트 종목 id → {coin, mult, ex, inst, dex} (코인 1개 가격 × mult = 차트 가격). 무기한 선물이 아니면 null */
export function coinOf(id) {
  if (typeof id !== "string") return null;
  let m;
  if ((m = /^bn:([A-Z0-9]+)USDT$/.exec(id))) return { ...splitMult(m[1]), ex: "binance", inst: id.slice(3), dex: "" };
  if ((m = /^ok:([A-Z0-9]+)-USDT-SWAP$/.exec(id))) return { ...splitMult(m[1]), ex: "okx", inst: id.slice(3), dex: "" };
  if ((m = /^hl:([a-z0-9]+):([A-Za-z0-9]+)$/.exec(id))) return { coin: m[2], mult: 1, ex: "hl", inst: id.slice(3), dex: m[1] };
  if ((m = /^hl:k([A-Z0-9]+)$/.exec(id))) return { coin: m[1], mult: 1000, ex: "hl", inst: id.slice(3), dex: "" };
  if ((m = /^hl:([A-Z0-9]+)$/.exec(id))) return { coin: m[1], mult: 1, ex: "hl", inst: id.slice(3), dex: "" };
  return null;
}

/** 하이퍼리퀴드에서 그 코인 이름: {name, mult} | null. names = 하이퍼리퀴드 종목 이름 목록 (주 거래소 + xyz:) */
export function hlNameFor(c, names) {
  if (!c) return null;
  const has = (x) => names.has(x);
  if (c.ex === "hl") return { name: c.inst, mult: c.mult };
  if (has(c.coin)) return { name: c.coin, mult: 1 };
  if (has(`k${c.coin}`)) return { name: `k${c.coin}`, mult: 1000 };
  if (has(`xyz:${c.coin}`)) return { name: `xyz:${c.coin}`, mult: 1 };
  return null;
}

/** 이름이 같아도 다른 것(원유 CL과 콜게이트 CL)을 거르기: 코인 1개 가격이 5% 안 */
export const samePx = (a, b, tol = 0.05) => a > 0 && b > 0 && Math.abs(Math.log(a / b)) < tol;

// ── 실제 청산 (거래소 소켓 글 → 기록 한 줄 {coin, t(밀리초), ex, side(1 = 롱 청산 · -1 = 숏 청산), px(코인 1개), usd}) ──

/** 바이낸스 전 종목 청산 (!forceOrder@arr). S = SELL이면 롱이 청산된 것 (청산 주문이 매도) */
export function parseBinanceLiq(raw) {
  let m;
  try {
    m = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  const list = Array.isArray(m?.data) ? m.data : [m?.data ?? m];
  const out = [];
  for (const d of list) {
    if (d?.e !== "forceOrder" || !d.o) continue;
    const o = d.o;
    const mm = /^([A-Z0-9]+)USDT$/.exec(String(o.s ?? ""));
    if (!mm) continue;
    const { coin, mult } = splitMult(mm[1]);
    const px = num(o.ap) > 0 ? num(o.ap) : num(o.p);
    const q = num(o.z) > 0 ? num(o.z) : num(o.q);
    if (!(px > 0 && q > 0)) continue;
    out.push({ coin, t: Math.round(num(o.T) || num(d.E)), ex: 1, side: o.S === "SELL" ? 1 : -1, px: px / mult, usd: px * q });
  }
  return out;
}

/** OKX 전 종목 청산 (liquidation-orders, SWAP). sz = 계약 수 × ctVal. posSide long (또는 net + 매도) = 롱 청산. ctv = Map(instId → ctVal) */
export function parseOkxLiq(raw, ctv) {
  if (raw === "pong") return [];
  let m;
  try {
    m = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  if (m?.arg?.channel !== "liquidation-orders") return [];
  const out = [];
  for (const d of m.data ?? []) {
    const mm = /^([A-Z0-9]+)-USDT-SWAP$/.exec(String(d.instId ?? ""));
    const cv = ctv?.get?.(d.instId);
    if (!mm || !(cv > 0)) continue;
    const { coin, mult } = splitMult(mm[1]);
    for (const x of d.details ?? []) {
      const px = num(x.bkPx);
      const sz = num(x.sz);
      if (!(px > 0 && sz > 0)) continue;
      const long = x.posSide === "long" || (x.posSide === "net" && x.side === "sell");
      out.push({ coin, t: Math.round(num(x.ts)), ex: 2, side: long ? 1 : -1, px: px / mult, usd: px * sz * cv });
    }
  }
  return out;
}

// ── 하이퍼리퀴드 ──

/** 체결 소켓 글 → [[주소, 달러]] (사는 쪽 · 파는 쪽 둘 다) */
export function hlTradeUsers(raw, name) {
  let m;
  try {
    m = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  if (m?.channel !== "trades") return [];
  const out = [];
  for (const x of m.data ?? []) {
    if (x.coin !== name || !Array.isArray(x.users)) continue;
    const usd = num(x.px) * num(x.sz);
    for (const u of x.users) if (typeof u === "string" && /^0x[0-9a-fA-F]{40}$/.test(u)) out.push([u.toLowerCase(), usd]);
  }
  return out;
}

/** clearinghouseState → 그 코인 포지션 {szi(+롱 · -숏), entry, liq(없으면 null = 담보가 넉넉해 청산 없음), lev, cross, usd} | null */
export function hlPosition(state, name) {
  for (const a of state?.assetPositions ?? []) {
    const p = a?.position;
    if (!p || p.coin !== name) continue;
    const szi = num(p.szi);
    if (!szi) return null;
    const liq = num(p.liquidationPx);
    return { szi, entry: num(p.entryPx), liq: liq > 0 ? liq : null, lev: num(p.leverage?.value), cross: p.leverage?.type === "cross", usd: Math.abs(num(p.positionValue)) || Math.abs(szi * num(p.entryPx)) };
  }
  return null;
}

/**
 * 다음에 물어볼 주소. book = Map(주소 → {seen: 체결 최대 달러, seenAt, at: 마지막으로 물어본 시각, pos})
 * 처음 보는 주소(큰 체결 먼저) → 포지션이 큰데 오래 안 본 것(금액 × 지난 분, 30초 지난 것만) 순.
 * 포지션이 없던 주소는 그 뒤에 다시 체결할 때만 (seenAt > at + 60초)
 */
export function pickNext(book, now, minUsd = 300) {
  let best = null;
  let score = 0;
  for (const [addr, r] of book) {
    let s = 0;
    const fresh = !r.at || (!r.pos && r.seenAt > r.at + 60e3);
    if (fresh) s = r.seen >= minUsd ? 1e12 + r.seen : r.seen;
    else if (r.pos && now - r.at >= 30e3) s = r.pos.usd * ((now - r.at) / 60e3);
    if (s > score) {
      score = s;
      best = addr;
    }
  }
  return best;
}

/** 본 몫: (본 롱 크기 + 본 숏 크기) ÷ (2 × 미결제약정). 하이퍼리퀴드 미결제약정은 한쪽 크기(코인 수) */
export const coverage = (longSz, shortSz, oi) => (oi > 0 ? Math.min(1, (longSz + shortSz) / (2 * oi)) : null);

// ── 가격 칸 ──

/**
 * 가격 칸마다 롱 청산 · 숏 청산 금액. items = [{px(차트 가격), usd, side}], price = 지금가, range = ±비율
 * → {lo, step, rows, long[], short[], max}
 */
export function ladder(items, price, { range = 0.1, rows = 40 } = {}) {
  const lo = price * (1 - range);
  const step = (price * 2 * range) / rows;
  const long = new Array(rows).fill(0);
  const short = new Array(rows).fill(0);
  if (!(price > 0)) return { lo, step, rows, long, short, max: 0 };
  for (const it of items) {
    if (!(it.usd > 0) || !(it.px >= lo) || !(it.px < lo + step * rows)) continue;
    const k = Math.min(rows - 1, Math.floor((it.px - lo) / step));
    (it.side > 0 ? long : short)[k] += it.usd;
  }
  return { lo, step, rows, long, short, max: Math.max(0, ...long, ...short) };
}

/** 앞으로 터질 자리: 하이퍼리퀴드 포지션 → 칸 항목 (롱은 지금가 아래 청산가만, 숏은 위만. 반대쪽이면 이미 지난 값이라 뺀다). f = 차트 가격 ÷ 하이퍼리퀴드 가격 */
export function futureItems(positions, price, f = 1) {
  const out = [];
  for (const p of positions) {
    if (!p?.liq) continue;
    const px = p.liq * f;
    const side = p.szi > 0 ? 1 : -1;
    if (side > 0 ? px >= price : px <= price) continue;
    out.push({ px, usd: Math.abs(p.szi) * p.liq, side });
  }
  return out;
}

/** 큰 덩어리: 아래(롱 청산) · 위(숏 청산) 각각 금액 큰 칸 n개 → [{px(칸 가운데), lo, hi, usd, pct(지금가 대비 %)}] */
export function clusters(L, price, n = 3) {
  const below = [];
  const above = [];
  for (let k = 0; k < L.rows; k++) {
    const lo = L.lo + k * L.step;
    const hi = lo + L.step;
    const mid = (lo + hi) / 2;
    if (hi <= price && L.long[k] > 0) below.push({ px: mid, lo, hi, usd: L.long[k], pct: (mid / price - 1) * 100 });
    if (lo >= price && L.short[k] > 0) above.push({ px: mid, lo, hi, usd: L.short[k], pct: (mid / price - 1) * 100 });
  }
  const top = (a) => a.sort((x, y) => y.usd - x.usd).slice(0, n);
  return { below: top(below), above: top(above) };
}

/**
 * 연료 끝: 지금가에서 멀어지며 더해 갈 때 그쪽 합의 share(90%)에 닿는 칸의 먼 끝 → 그 너머로는 쌓인 게 거의 없다 (보는 범위 안에서).
 * side 1 = 아래(롱 청산), -1 = 위(숏 청산). 합이 0이면 null
 */
export function fuelEnd(L, price, side, share = 0.9) {
  const arr = side > 0 ? L.long : L.short;
  const ks = [];
  for (let k = 0; k < L.rows; k++) {
    const lo = L.lo + k * L.step;
    if (side > 0 ? lo + L.step <= price : lo >= price) ks.push(k);
  }
  if (side > 0) ks.reverse(); // 아래쪽은 지금가에 가까운 칸부터
  const total = ks.reduce((s, k) => s + arr[k], 0);
  if (!(total > 0)) return null;
  let acc = 0;
  for (const k of ks) {
    acc += arr[k];
    if (acc >= total * share - 1e-9) return side > 0 ? L.lo + k * L.step : L.lo + (k + 1) * L.step;
  }
  return null;
}

/** 실제 청산 기록 → 봉마다 쪽마다 한 점 {i, side, px(달러 가중 평균), usd}. times = 차트 봉 시작(초, 오름차순), f = 차트 가격 ÷ 코인 1개 가격 */
export function perBar(recs, times, f = 1) {
  const out = new Map();
  if (!times.length) return [];
  for (const r of recs) {
    const s = r.t / 1000;
    if (s < times[0]) continue;
    let a = 0;
    let b = times.length - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (times[m] <= s) a = m;
      else b = m - 1;
    }
    const key = a * 2 + (r.side > 0 ? 1 : 0);
    const g = out.get(key) ?? { i: a, side: r.side > 0 ? 1 : -1, pxu: 0, usd: 0 };
    g.pxu += r.px * f * r.usd;
    g.usd += r.usd;
    out.set(key, g);
  }
  return [...out.values()].map((g) => ({ i: g.i, side: g.side, px: g.pxu / g.usd, usd: g.usd }));
}

/** 기록 합: 시각 from 이후 롱 청산 · 숏 청산 달러 */
export function sumSince(recs, from) {
  let long = 0;
  let short = 0;
  for (const r of recs) if (r.t >= from) (r.side > 0 ? (long += r.usd) : (short += r.usd));
  return { long, short };
}

// ── 펀딩 · 미결제약정 ──

/** 정산 주기가 다른 펀딩을 8시간 기준으로 (바이낸스 알트는 4시간 · 1시간 주기가 많다: 2026-12-06 4시간 465개, 1시간 6개) */
export const to8h = (rate, hours) => (Number.isFinite(rate) && hours > 0 ? (rate * 8) / hours : NaN);

/**
 * 8시간 기준 펀딩 → 쏠림 말. 기준은 제가 잡은 값이에요 (바이낸스 기본 +0.01%/8h를 보통으로):
 * +0.08% 이상 롱 아주 과열 · +0.03% 롱 과열 · +0.02% 초과 롱 쪽 · −0.05% 이하 숏 아주 과열 · −0.02% 숏 과열 · −0.01% 미만 숏 쪽 · 나머지 보통
 */
export function fundingKind(r8) {
  const p = r8 * 100;
  if (!Number.isFinite(p)) return null;
  if (p >= 0.08) return { k: "long3", text: "롱 아주 과열" };
  if (p >= 0.03) return { k: "long2", text: "롱 과열" };
  if (p > 0.02) return { k: "long1", text: "롱 쪽" };
  if (p <= -0.05) return { k: "short3", text: "숏 아주 과열" };
  if (p <= -0.02) return { k: "short2", text: "숏 과열" };
  if (p < -0.01) return { k: "short1", text: "숏 쪽" };
  return { k: "flat", text: "보통" };
}

/** 시계열 [[t 밀리초, 값]]에서 시각 at에 가장 가까운 값 (tol 밀리초보다 멀면 NaN) */
export function valueAt(series, at, tol) {
  let best = NaN;
  let d = Infinity;
  for (const [t, v] of series) {
    const x = Math.abs(t - at);
    if (x < d) {
      d = x;
      best = v;
    }
  }
  return d <= tol ? best : NaN;
}

/** 여러 거래소 미결제약정(달러) 합의 변화 %: 지금 값과 span 전 값이 둘 다 있는 거래소만 더한다 → {pct, n} */
export function oiChange(list, span, now) {
  let a = 0;
  let b = 0;
  let n = 0;
  for (const s of list) {
    if (!s?.length) continue;
    const last = s[s.length - 1];
    const then = valueAt(s, now - span, Math.max(10 * 60e3, span / 4));
    if (!(last[1] > 0) || !(then > 0) || now - last[0] > 30 * 60e3) continue;
    a += last[1];
    b += then;
    n++;
  }
  return { pct: b > 0 ? (a / b - 1) * 100 : NaN, n };
}

/** 가격 % 변화와 미결제약정 % 변화 → 한 줄 (사실 + 흔한 해석. 누가 샀는지는 모른다) */
export function oiRead(p, o) {
  if (!Number.isFinite(p) || !Number.isFinite(o)) return null;
  if (Math.abs(o) < 0.5) return "포지션 수는 거의 그대로";
  const up = o > 0;
  if (Math.abs(p) < 0.2) return up ? "가격은 그대로인데 포지션이 늘어요 (쌓이는 중)" : "가격은 그대로인데 포지션이 줄어요";
  if (p > 0) return up ? "오르면서 새 포지션이 늘어요" : "오르면서 포지션이 줄어요 (숏 정리 · 청산 쪽)";
  return up ? "내리면서 새 포지션이 늘어요" : "내리면서 포지션이 줄어요 (롱 정리 · 청산 쪽)";
}

// ── 보기 ──

/** 원화 → "13.5억" "8억" "1.5천만" "700만" */
export function wonText(w) {
  if (!(w > 0)) return "0";
  const r1 = (x) => String(Math.round(x * 10) / 10);
  if (w >= 1e12) return `${r1(w / 1e12)}조`;
  if (w >= 1e8) return `${w >= 1e10 ? Math.round(w / 1e8).toLocaleString("en-US") : r1(w / 1e8)}억`;
  if (w >= 1e7) return `${r1(w / 1e7)}천만`;
  return `${Math.max(1, Math.round(w / 1e4))}만`;
}

/** 남은 시간 "2:05:09" · "9:30" */
export function leftText(ms) {
  if (!(ms > 0)) return "곧";
  const s = Math.floor(ms / 1000);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return hh ? `${hh}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}
