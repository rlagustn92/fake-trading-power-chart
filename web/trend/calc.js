// 📈 큰 흐름 창 (0.54.0) 계산 — 화면과 무관한 순수 함수 (시험: tests.js "큰 흐름 창")
// - 이평: 사용자의 "코인 추세 브리핑" 규칙서와 같은 셈 (50·200 SMA, 10봉 전보다 오르면 ↑, ATR = 마지막 14개 TR 단순 평균, 120봉 고점·저점)
// - 고점·저점 흐름: 끝난 봉의 꼭짓점 (자동 박스와 같은 피벗) 마지막 두 개씩
// - 최근 큰 펌핑: 일봉 종가가 전날 종가보다 pct% 넘게 오른 날
// - 업비트: 공개 시세(market/all · ticker/all) → 원화 거래대금 순위 · 업비트가 붙인 경고 · 이 코인만의 김프
import { pivots } from "../indicators/calc.js";
import { scanBoxes } from "../indicators/box.js";

const KST = 9 * 3600;
const DAYS = ["일", "월", "화", "수", "목", "금", "토"];
/** 봉 시작 시각 → 한국 날짜 "12/05(토)" (코인 일봉은 09:00 KST 시작, 주식 일봉은 그 날짜 0시 → 둘 다 같은 날짜) */
export function dayLabel(t, year = false) {
  const d = new Date((t + KST) * 1000);
  const ymd = `${d.getUTCMonth() + 1}/${String(d.getUTCDate()).padStart(2, "0")}`;
  return `${year ? `${String(d.getUTCFullYear()).slice(2)}/` : ""}${ymd}(${DAYS[d.getUTCDay()]})`;
}

/** 이평 상태 한 봉 묶음. bars의 마지막은 만드는 중인 봉(= 지금 가격)이어도 된다 (규칙서 스크립트도 그렇게 셈) */
export function maState(bars) {
  const n = bars.length;
  if (!n) return null;
  const c = bars.map((b) => b.c);
  const i = n - 1;
  const price = c[i];
  // 앞에서부터 누적합 → 아무 자리의 SMA를 바로
  const cum = [0];
  for (const x of c) cum.push(cum[cum.length - 1] + x);
  const sma = (len, k) => (k >= len - 1 && k >= 0 ? (cum[k + 1] - cum[k + 1 - len]) / len : null);
  const m50 = sma(50, i);
  const m200 = sma(200, i);
  const dir = (a, b) => (a == null || b == null ? 0 : a > b ? 1 : a < b ? -1 : 0);
  const d50 = dir(m50, sma(50, i - 10));
  const d200 = dir(m200, sma(200, i - 10));
  let atr = null;
  if (n >= 15) {
    let s = 0;
    for (let k = n - 14; k < n; k++) s += Math.max(bars[k].h - bars[k].l, Math.abs(bars[k].h - c[k - 1]), Math.abs(bars[k].l - c[k - 1]));
    atr = s / 14;
  }
  // 마지막 골든·데드 크로스 (50선이 200선을 넘는 봉)
  let cross = null;
  for (let k = Math.max(200, i - 2000); k <= i; k++) {
    const p = sma(50, k - 1) - sma(200, k - 1);
    const q = sma(50, k) - sma(200, k);
    if (p <= 0 && q > 0) cross = { i: k, t: bars[k].t, gold: true, forming: k === i };
    else if (p >= 0 && q < 0) cross = { i: k, t: bars[k].t, gold: false, forming: k === i };
  }
  let hi = null;
  let lo = null;
  for (let k = Math.max(0, n - 120); k < n; k++) {
    if (!hi || bars[k].h > hi.p) hi = { p: bars[k].h, t: bars[k].t };
    if (!lo || bars[k].l < lo.p) lo = { p: bars[k].l, t: bars[k].t };
  }
  // 섀넌 단계처럼: 가격이 있는 선 모두 위 + 선이 모두 오름 = 롱 쪽, 모두 아래 + 모두 내림 = 숏 쪽, 그 밖 = 애매 (200선이 없으면 50선만)
  let stage = null;
  if (m50 != null) {
    const lines = m200 != null ? [[m50, d50], [m200, d200]] : [[m50, d50]];
    if (lines.every(([m, d]) => price > m && d > 0)) stage = "up";
    else if (lines.every(([m, d]) => price < m && d < 0)) stage = "down";
    else stage = "mixed";
  }
  return {
    n,
    price,
    m50,
    m200,
    d50,
    d200,
    order: m50 != null && m200 != null ? (m50 > m200 ? 1 : -1) : 0,
    above50: m50 != null ? price > m50 : null,
    above200: m200 != null ? price > m200 : null,
    atr,
    dist50: m50 != null && atr > 0 ? Math.abs(price - m50) / atr : null,
    cross,
    hi,
    lo,
    fromHi: hi ? price / hi.p - 1 : null,
    stage,
  };
}

/**
 * 고점·저점 흐름: 끝난 봉(마지막 봉 빼고)에서 꼭짓점(왼쪽 n봉보다 높고 오른쪽 n봉보다 높거나 같은 봉, 저점은 반대)을 찾아
 * 마지막 고점 둘 · 저점 둘을 견준다. 지금 가격이 마지막 고점 위면 "고점 높아짐", 마지막 저점 아래면 "저점 낮아짐"으로 본다 (확정 전에 깨진 것)
 * closed (0.60.0, 🔎 조합 검색 🧭): 지금 가격 대신 마지막 끝난 봉의 종가로 본다 (꼭짓점은 같음). 📈 창은 안 씀 (기본 false = 그대로)
 * @returns {{state: "up"|"down"|"mixed", highs: [{p,t}], lows: [{p,t}], brk: "up"|"down"|null, price} | null} (꼭짓점이 둘씩 없으면 null)
 */
export function swingState(bars, n = 2, { closed = false } = {}) {
  if (bars.length < 2 * n + 3) return null;
  const done = bars.slice(0, -1);
  const hs = pivots(done.map((b) => b.h), n, n).hi;
  const ls = pivots(done.map((b) => b.l), n, n).lo;
  if (hs.length < 2 || ls.length < 2) return null;
  const highs = hs.slice(-2).map((i) => ({ p: done[i].h, t: done[i].t }));
  const lows = ls.slice(-2).map((i) => ({ p: done[i].l, t: done[i].t }));
  const price = closed ? done[done.length - 1].c : bars[bars.length - 1].c;
  let hh = highs[1].p > highs[0].p;
  let hl = lows[1].p > lows[0].p;
  let brk = null;
  if (price > highs[1].p) [hh, brk] = [true, "up"];
  else if (price < lows[1].p) [hl, brk] = [false, "down"];
  return { state: hh && hl ? "up" : !hh && !hl ? "down" : "mixed", highs, lows, brk, price };
}

/** 두 시간봉의 판정을 하나로: 둘 다 같은 쪽 = 그쪽, 한쪽이 반대 = 엇갈림, 그 밖(애매·없음 섞임) = 애매 */
export function combine(a, b) {
  if (a === b && (a === "up" || a === "down")) return a;
  if ((a === "up" && b === "down") || (a === "down" && b === "up")) return "split";
  return "mixed";
}

/**
 * 최근 큰 펌핑: 일봉 종가 ÷ 전날 종가 − 1 ≥ pct% 인 날 (최근 days일, nowT 기준, 만드는 중인 날 포함). 최근 날짜부터
 * @returns [{t, pct, wick(그날 고가 ÷ 전날 종가 − 1, %)}]
 */
export function bigPumps(daily, { pct = 20, days = 30, nowT = Date.now() / 1000 } = {}) {
  const out = [];
  const from = nowT - days * 86400;
  for (let k = daily.length - 1; k >= 1; k--) {
    const b = daily[k];
    if (b.t < from) break;
    const prev = daily[k - 1].c;
    if (!(prev > 0)) continue;
    const g = (b.c / prev - 1) * 100;
    if (g >= pct) out.push({ t: b.t, pct: g, wick: (b.h / prev - 1) * 100 });
  }
  return out;
}

/**
 * 4시간봉 박스 한 줄 (자동 박스와 같은 규칙, 번갈아 터치 3)
 * @returns {{kind: "in"|"out"|"none", hi, lo, pos, up, ago, fakes}}
 *   in = 박스 안 (pos 0~1 = 아래 끝~위 끝에서 지금 가격 자리), out = 종가가 나가 확인 중 (up), none = 없음 (마지막 박스가 ago봉 전에 up쪽으로 이탈)
 */
export function boxState(bars, opt = {}) {
  if (bars.length < 40) return { kind: "none" };
  const r = scanBoxes(bars, { touch: 3, ...opt });
  const price = bars[bars.length - 1].c;
  const last = bars.length - 1;
  const b = r.cur;
  if (b) {
    const pos = (price - b.lo) / (b.hi - b.lo);
    return { kind: b.out ? "out" : "in", hi: b.hi, lo: b.lo, pos, up: b.out?.up ?? null, fakes: b.fakes.length, start: bars[b.start].t, bars: last - b.start + 1 };
  }
  const p = r.past[r.past.length - 1];
  return p ? { kind: "none", hi: p.hi, lo: p.lo, up: p.breakout.up, ago: last - p.breakout.i } : { kind: "none" };
}

// ── 업비트 ──
export const UPBIT_FLAGS = {
  PRICE_FLUCTUATIONS: "가격 급등락",
  TRADING_VOLUME_SOARING: "거래량 급증",
  DEPOSIT_AMOUNT_SOARING: "입금량 급증",
  GLOBAL_PRICE_DIFFERENCES: "해외 가격 차이",
  CONCENTRATION_OF_SMALL_ACCOUNTS: "소수 계정 집중",
};
/** "상위 알트"에서 빼는 것 (비트·이더·리플 + 스테이블코인, 제가 정한 목록) */
export const MAJORS = new Set(["BTC", "ETH", "XRP", "USDT", "USDC", "USDS", "USDE", "USD1", "DAI", "FDUSD", "TUSD", "PYUSD"]);
/** 같은 코인인지 볼 때 김프 허용 (±30%, 펌핑 때 김프가 크게 벌어져서 넉넉히 — 제가 정한 값) */
export const SAME_TOL = 0.3;

/**
 * 업비트 공개 시세 → 원화 마켓 표 (거래대금 큰 순, rank 1부터)
 * @param markets  /v1/market/all?is_details=true
 * @param tickers  /v1/ticker/all?quote_currencies=KRW
 * @returns {{rows: [{base, name, value, chg, price, flags: string[], warn, rank}], usdt, bases: Set}}
 */
export function upbitTable(markets, tickers) {
  const info = new Map();
  for (const m of Array.isArray(markets) ? markets : []) if (typeof m?.market === "string" && m.market.startsWith("KRW-")) info.set(m.market, m);
  const rows = [];
  let usdt = null;
  for (const t of Array.isArray(tickers) ? tickers : []) {
    const mk = info.get(t?.market);
    if (!mk) continue;
    const base = t.market.slice(4);
    if (base === "USDT") usdt = +t.trade_price || null;
    const ev = mk.market_event ?? {};
    const flags = Object.entries(ev.caution ?? {})
      .filter(([, v]) => v)
      .map(([k]) => UPBIT_FLAGS[k] ?? k);
    rows.push({ base, name: mk.korean_name ?? base, value: +t.acc_trade_price_24h || 0, chg: (+t.signed_change_rate || 0) * 100, price: +t.trade_price || 0, flags, warn: !!ev.warning });
  }
  rows.sort((a, b) => b.value - a.value);
  rows.forEach((r, k) => (r.rank = k + 1));
  return { rows, usdt, bases: new Set(rows.map((r) => r.base)) };
}

/**
 * 차트 종목 id → 업비트에서 찾을 이름 뿌리 + 가격 배수 (bn:1000PEPEUSDT → PEPE, 1000). 코인 선물이 아니면 null
 */
export function upbitBase(id) {
  let m;
  let base = null;
  if ((m = /^bn:([A-Z0-9]+)USDT$/.exec(id ?? ""))) base = m[1];
  else if ((m = /^ok:([A-Z0-9]+)-USDT-SWAP$/.exec(id ?? ""))) base = m[1];
  else if ((m = /^hl:([A-Za-z0-9]+)$/.exec(id ?? ""))) base = m[1];
  if (!base) return null;
  if ((m = /^(1000000|1000|1M)([A-Z0-9]+)$/.exec(base))) return { base: m[2], mult: m[1] === "1000" ? 1000 : 1e6 };
  if ((m = /^k([A-Z0-9]+)$/.exec(base))) return { base: m[1], mult: 1000 };
  return { base, mult: 1 };
}

/**
 * 이 코인의 업비트 상태. usdPrice = 차트 가격 ÷ 배수 (코인 하나 값, 달러)
 * 김프 = 업비트 원화 ÷ (차트 가격 × 업비트 테더 원화) − 1 → 환율 차이를 빼고 이 코인만의 웃돈
 * @returns {{listed: false} | {listed: true, rank, value, chg, flags, warn, name, kimp, same}}
 *   same = 김프가 ±30% 안 (이름만 같은 다른 코인이면 false)
 */
export function upbitFor(table, base, usdPrice) {
  const r = table?.rows?.find((x) => x.base === base);
  if (!r) return { listed: false };
  const kimp = table.usdt > 0 && usdPrice > 0 && r.price > 0 ? r.price / (usdPrice * table.usdt) - 1 : null;
  return { listed: true, rank: r.rank, value: r.value, chg: r.chg, flags: r.flags, warn: r.warn, name: r.name, kimp, same: kimp == null ? null : Math.abs(kimp) <= SAME_TOL };
}

/** 상위 알트: 메이저·스테이블을 뺀 거래대금 상위 n개 (순위는 전체 순위 그대로) */
export function topAlts(table, n = 10) {
  return (table?.rows ?? []).filter((r) => !MAJORS.has(r.base)).slice(0, n);
}

/** 원화 금액 짧게: 906억 · 1.2조 · 3,400만 */
export function wonShort(v) {
  if (!(v > 0)) return "0";
  if (v >= 1e12) return `${(v / 1e12).toFixed(v >= 1e13 ? 0 : 1)}조`;
  if (v >= 1e8) return `${Math.round(v / 1e8).toLocaleString("en-US")}억`;
  if (v >= 1e4) return `${Math.round(v / 1e4).toLocaleString("en-US")}만`;
  return Math.round(v).toLocaleString("en-US");
}
