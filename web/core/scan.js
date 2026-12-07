// 🔎 조건 검색: 종목 목록을 훑어서 조건에 걸린 종목만 보여 준다.
// 0.39.0: 관심종목 · 본장 일봉 · 종가 N일선 돌파·이탈.
// 0.40.0 (사용자 2026-12-03 "둘 다 만들어줘"): 시장 둘, 조건 넷.
// - 본장 주식: 관심·내 목록·코스피/코스닥 시총 30·미국 시총 30~100 (core/ranks.js). 일·주·월봉 = 저장된 정규장 일봉(Yahoo)을 묶는다.
//   장중이면 오늘 봉의 종가를 지금 가격(토스 실시간 → 네이버 순위 가격 → Yahoo spark)으로 고쳐서 본다. 정규장 밖 가격은 안 섞는다.
// - 24시간 선물·코인: 관심·내 목록·바이낸스 주식·원자재 선물/코인 선물 거래대금 30. 4시간·일·주·월봉, 안 끝난 봉도 지금 가격으로 넣는다.
//   바이낸스는 종목마다 최근 499봉(0.58.0 전 300봉)만 한 번 받는다 (저장 안 함). 다른 거래소 선물은 차트처럼 저장소에서.
// - 조건: 종가가 이평선 돌파·이탈, 골든·데드크로스 (짧은 이평이 긴 이평을 넘음). 계산은 순수 함수라 시험한다.
// 0.58.0 (사용자 2026-12-07 "오토박스 검색기 만들자"): 조건 📦 박스 = 차트 Auto Box와 같은 계산(scanBoxes, 지표 기본값)으로
//   이탈 확정 · 나감? · 가짜 이탈 뒤 복귀 · 박스 안(끝 근처)을 찾는다 (boxState). 24시간 쪽에 15분봉, 바이낸스는 499봉 (무게 2 = 300봉과 같음)
import * as C from "../indicators/calc.js";
import { scanBoxes, PRIOR_NAME } from "../indicators/box.js";
import { describe } from "./symbols.js";
import { loadSeries } from "./series.js";
import { groupDaily } from "./bars.js";
import { tradingSpan } from "./session.js";
import { localDay } from "./tz.js";
import { krxOf } from "./krw.js";
import { rankList, RANK_LISTS } from "./ranks.js";
import * as BN from "../sources/binance.js";
import * as Y from "../sources/yahoo.js";
import * as TS from "../sources/toss.js";

/** 찾을 수 있는 종목 종류 (본장 일봉이 있는 것) */
export const SCAN_KINDS = new Set(["us", "kr", "index"]);
export const scannable = (info) => SCAN_KINDS.has(info.kind);

/**
 * 24시간 주식 선물 → 본장 주식 id (순수). 관심종목이 거의 "NVDA 24h" 같은 선물이라, 본장 일봉으로 보려면 실제 주식으로 바꾼다.
 * - 국내 종목 선물 (바이낸스·OKX·하이퍼리퀴드): krw.js krxOf → 000660.KS
 * - 바이낸스 미국 주식 선물 (exchangeInfo underlyingType EQUITY): baseAsset → NVDA, BRKB → BRK-B
 * - 그 밖(OKX 미국 주식은 상장 전 종목도 섞여 있음, 하이퍼리퀴드 xyz는 지수·원자재가 섞여 있음, 코인)은 null
 * @param bn Binance symbols() 지도 (심볼 → {underlying, base})
 */
export function stockOf(id, bn) {
  const kr = krxOf(id);
  if (kr) return kr;
  if (!id.startsWith("bn:")) return null;
  const x = bn?.get(id.slice(3));
  if (x?.underlying !== "EQUITY" || !/^[A-Z]{1,6}$/.test(x.base ?? "")) return null;
  return /^BRK[AB]$/.test(x.base) ? `BRK-${x.base[3]}` : x.base;
}

/**
 * 관심종목 → 찾을 종목 목록 (순수). 같은 주식은 한 번만 (QQQ와 QQQ 24h → QQQ).
 * @returns {targets: [{id(본장 주식), from(관심종목 id, 선물이었으면)}], skipped: [관심종목 id]}
 */
export function scanTargets(ids, bn) {
  const seen = new Set();
  const targets = [];
  const skipped = [];
  for (const id of ids) {
    const sid = scannable(describe(id)) ? id : stockOf(id, bn);
    if (!sid) skipped.push(id);
    else if (!seen.has(sid)) {
      seen.add(sid);
      targets.push({ id: sid, from: sid === id ? null : id });
    }
  }
  return { targets, skipped };
}

export const SCAN_CONDS = [
  ["ma_up", "종가가 이평선 위로 돌파"],
  ["ma_down", "종가가 이평선 아래로 이탈"],
  ["gc", "골든크로스 (짧은 선이 긴 선 위로)"],
  ["dc", "데드크로스 (짧은 선이 긴 선 아래로)"],
  ["box", "박스 (차트 Auto Box와 같은 계산)"],
];
export const SCAN_LENS = [5, 10, 20, 60, 120, 200];
export const SCAN_FAST = [5, 10, 20, 60]; // 골크·데크 짧은 선
export const SCAN_SLOW = [20, 60, 120, 200]; // 골크·데크 긴 선
/** 시장마다 고를 수 있는 봉 */
export const SCAN_TFS = { stock: ["1D", "1W", "1M"], perp: ["15m", "4h", "1D", "1W", "1M"] };
export const TF_NAME = { "15m": "15분봉", "4h": "4시간봉", "1D": "일봉", "1W": "주봉", "1M": "월봉" };
export const SCAN_WITHIN = [
  [1, "오늘 (마지막 봉)"],
  [3, "최근 3일 안"],
  [5, "최근 5일 안"],
  [10, "최근 10일 안"],
];

/**
 * 종가가 N일 SMA를 넘었는지 (순수).
 * 돌파 = 앞 봉 종가 ≤ 앞 봉 이평, 이 봉 종가 > 이 봉 이평 (이탈은 반대). 최근 within봉 안에서 가장 최근 것.
 * 걸림 = 그 안에 돌파가 있고 마지막 봉도 아직 그쪽에 있음 (다시 돌아갔으면 안 걸림, back에 표시).
 * @returns null(봉이 모자람) | {hit, ago(0 = 마지막 봉), t(돌파한 날), back(돌파했다가 다시 돌아감), ma, close, dist(%)}
 */
export function maCross(bars, { len = 20, dir = "up", within = 1 } = {}) {
  const n = bars.length;
  if (n < len + 1) return null;
  const c = bars.map((b) => b.c);
  const ma = C.sma(c, len);
  const above = (i) => c[i] > ma[i];
  const below = (i) => c[i] < ma[i];
  const crossed = (i) => (dir === "up" ? c[i - 1] <= ma[i - 1] && above(i) : c[i - 1] >= ma[i - 1] && below(i));
  let at = -1;
  for (let i = n - 1; i >= Math.max(len, n - within); i--) {
    if (crossed(i)) {
      at = i;
      break;
    }
  }
  const last = n - 1;
  const still = dir === "up" ? above(last) : below(last);
  return {
    hit: at >= 0 && still,
    ago: at >= 0 ? last - at : null,
    t: at >= 0 ? bars[at].t : null, // 돌파한 봉의 날짜
    back: at >= 0 && !still,
    ma: ma[last],
    close: c[last],
    dist: (c[last] / ma[last] - 1) * 100,
  };
}

/** 골든·데드크로스 (0.40.0, 순수): 짧은 SMA가 긴 SMA를 넘음. 반환은 maCross와 같은 모양 (dist = 두 선 간격 %) */
export function maPair(bars, { fast = 5, slow = 20, dir = "up", within = 1 } = {}) {
  const n = bars.length;
  if (n < slow + 1) return null;
  const c = bars.map((b) => b.c);
  const a = C.sma(c, fast);
  const b = C.sma(c, slow);
  const crossed = (i) => (dir === "up" ? a[i - 1] <= b[i - 1] && a[i] > b[i] : a[i - 1] >= b[i - 1] && a[i] < b[i]);
  let at = -1;
  for (let i = n - 1; i >= Math.max(slow, n - within); i--) {
    if (crossed(i)) {
      at = i;
      break;
    }
  }
  const last = n - 1;
  const still = dir === "up" ? a[last] > b[last] : a[last] < b[last];
  return { hit: at >= 0 && still, ago: at >= 0 ? last - at : null, t: at >= 0 ? bars[at].t : null, back: at >= 0 && !still, fast: a[last], slow: b[last], close: c[last], dist: (a[last] / b[last] - 1) * 100 };
}

// ── 📦 박스 (0.58.0) ──
/** 고를 수 있는 최소 폭(봉). 20 = 차트 Auto Box 기본값 */
export const BOX_MINS = [8, 12, 20];
/** 나감 · 이탈 확정 · 가짜 복귀를 몇 봉 안까지 볼지 */
export const BOX_WITHIN = [1, 3];
/** 차트 Auto Box 기본값과 같게 (indicators/index.js box_auto: 터치 3, 최대 높이 ATR 10배, 가짜 이탈 3봉, 꼭짓점 2, 찾는 구간 200봉) */
export const BOX_OPT = { n: 2, touch: 3, maxAtr: 10, back: 3, lookback: 200 };
/** 박스 높이가 이 % 미만이면 '수수료 큼' (실험기록 §1: 높이 1% 미만 박스는 돌파 매매 한 번에 수수료로 약 0.27R) */
export const BOX_NARROW = 1;

/**
 * 박스 상태 (0.58.0, 순수). 차트 Auto Box와 같은 scanBoxes → 마지막 봉(만드는 중)은 빼고 끝난 봉으로만 정한다.
 * 'n봉 전'은 마지막 끝난 봉에서 센다 (0 = 방금 끝난 봉).
 *  brk  = 진짜 이탈 확정 (끝난 봉 back+1개가 연달아 밖). 확정된 봉(breakout.i + back)부터 센다 — breakout.i(처음 나간 봉)로 세면 확정되는 순간 이미 back봉 전이라 안 걸린다
 *  out  = 나감? (종가가 밖에서 끝났고 아직 확정 전). 처음 나간 봉부터
 *  fake = 가짜 이탈 뒤 박스 안으로 돌아옴. 돌아온 봉부터
 *  in   = 박스 안. edge = 마지막 끝난 봉 종가가 위·아래 띠(차트 터치 띠와 같음) 안이면 "top"/"bottom"
 *  null = 박스 없음 (lastBrk = 마지막 확정 이탈)
 * hit = brk·out·fake가 within봉 안, 또는 in + 끝 근처. mid = 박스 안 가운데 (따로 접어 보여 준다)
 * now = 지금 가격(만드는 중인 봉 종가): nowPos(박스 안 위치, 0 = 아래 끝 · 1 = 위 끝), nowOut(1 위로 밖 · −1 아래로 밖 · 0 안)
 * t = 그 상태가 된 봉(확정 · 나감 · 돌아옴)의 시작 시각, outT = 처음 나간 봉의 시작 시각
 * @returns null(봉이 모자람) | {hit, mid, kind, up, ago, outAgo, t, outT, box, pos, edge, now, nowPos, nowOut, dist, narrow, lastBrk, close}
 */
export function boxState(bars, { minBars = 20, within = 3, ...rest } = {}) {
  if (bars.length < 40) return null;
  const opt = { ...BOX_OPT, ...rest, minBars };
  const { cur, past } = scanBoxes(bars, opt);
  const L = bars.length - 2;
  const now = bars[bars.length - 1].c;
  const back = opt.back;
  const boxOf = (b, endIdx) => {
    const ups = b.fakes.filter((f) => f.up).length;
    return { hi: b.hi, lo: b.lo, band: b.band, start: bars[b.start].t, width: endIdx - b.start + 1, height: ((b.hi - b.lo) / b.lo) * 100, prior: b.prior, priorName: PRIOR_NAME[b.prior], fakesUp: ups, fakesDn: b.fakes.length - ups };
  };
  const posOf = (b, p) => (p - b.lo) / (b.hi - b.lo);
  const outOf = (b, p) => (p > b.hi ? 1 : p < b.lo ? -1 : 0);
  const edgeDist = (b, up) => (now / (up ? b.hi : b.lo) - 1) * 100; // 끝에서 지금 가격까지 % (+ = 위)
  const res = { hit: false, mid: false, kind: null, up: null, ago: null, outAgo: null, t: null, outT: null, box: null, pos: null, edge: null, now, nowPos: null, nowOut: 0, dist: null, narrow: false, lastBrk: null, close: now };
  const fill = (b, endIdx) => {
    res.box = boxOf(b, endIdx);
    res.pos = posOf(b, bars[L].c);
    res.nowPos = posOf(b, now);
    res.nowOut = outOf(b, now);
    res.narrow = res.box.height < BOX_NARROW;
  };
  if (!cur) {
    const b = past[past.length - 1];
    if (!b) return res;
    const c = b.breakout.i + back; // 확정된 봉
    const ago = L - c;
    res.lastBrk = { up: b.breakout.up, ago, t: bars[c]?.t ?? null };
    if (ago >= within) return res;
    fill(b, b.breakout.i - 1);
    Object.assign(res, { hit: true, kind: "brk", up: b.breakout.up, ago, outAgo: L - b.breakout.i, t: bars[c].t, outT: bars[b.breakout.i].t, dist: edgeDist(b, b.breakout.up) });
    return res;
  }
  fill(cur, L);
  if (cur.out) {
    const up = cur.out.up;
    Object.assign(res, { hit: true, kind: "out", up, ago: L - cur.out.i, outAgo: L - cur.out.i, t: bars[cur.out.i].t, outT: bars[cur.out.i].t, dist: edgeDist(cur, up) });
    return res;
  }
  const f = cur.fakes[cur.fakes.length - 1];
  if (f && L - f.back < within) {
    Object.assign(res, { hit: true, kind: "fake", up: f.up, ago: L - f.back, outAgo: L - f.i, t: bars[f.back].t, outT: bars[f.i].t });
    return res;
  }
  const c = bars[L].c;
  res.kind = "in";
  res.edge = c >= cur.hi - cur.band ? "top" : c <= cur.lo + cur.band ? "bottom" : null;
  res.up = res.edge ? res.edge === "top" : null;
  res.hit = !!res.edge;
  res.mid = !res.edge;
  return res;
}

/** 조건 하나 계산: gc·dc → maPair, ma_up·ma_down → maCross, box → boxState */
export function scanCalc(bars, o) {
  if (o.cond === "box") return boxState(bars, { minBars: o.boxMin ?? 20, within: o.boxWithin ?? 3 });
  if (o.cond === "gc" || o.cond === "dc") return maPair(bars, { fast: o.fast, slow: o.slow, dir: o.cond === "dc" ? "down" : "up", within: o.within });
  return maCross(bars, { len: o.len, dir: o.cond === "ma_down" ? "down" : "up", within: o.within });
}

const UNIT = { "1D": "일", "1W": "주", "1M": "개월" };
const INTRA_NAME = { "15m": "15분", "4h": "4시간" };
/** "20일선" · "20주선" · "20개월선" · "20선(4시간)" · "20선(15분)" */
export const lenName = (n, tf) => (UNIT[tf] ? `${n}${UNIT[tf]}선` : `${n}선(${INTRA_NAME[tf] ?? tf})`);

const RANK_TAG = { kospi: "코스피", kosdaq: "코스닥", us: "미국", tradfi: "주식선물", coin: "코인" };
const LIST_ORDER = { stock: ["kospi", "kosdaq", "us"], perp: ["tradfi", "coin"] };
/**
 * 시장별 찾을 종목 (0.40.0, 순수). 본장(stock) = 주식·지수 (24h 주식 선물은 본장 주식으로), 24시간(perp) = 선물·코인 그대로.
 * 같은 종목은 한 번만, 어디서 왔는지 꼬리표 (관심 · 내 목록 · 코스피 3위 …).
 * @returns {targets: [{id, from, tags}], skipped}
 */
export function buildTargets(market, { watch = [], mine = [], ranks = {} }, bn) {
  const out = new Map();
  const skipped = [];
  const add = (id, from, tag) => {
    const x = out.get(id);
    if (!x) out.set(id, { id, from, tags: [tag] });
    else if (!x.tags.includes(tag)) x.tags.push(tag);
  };
  const conv = (id) => (market === "perp" ? (describe(id).kind === "perp" ? id : null) : scannable(describe(id)) ? id : stockOf(id, bn));
  for (const [list, tag] of [[watch, "관심"], [mine, "내 목록"]]) {
    for (const id of list) {
      const sid = conv(id);
      if (!sid) skipped.includes(id) || skipped.push(id);
      else add(sid, sid === id ? null : id, tag);
    }
  }
  for (const key of LIST_ORDER[market] ?? []) (ranks[key] ?? []).forEach((r, i) => add(r.id, null, `${RANK_TAG[key]} ${i + 1}위`));
  return { targets: [...out.values()], skipped };
}

/**
 * 정규장 가격으로 그날 봉을 고치거나 새로 붙인다 (순수, cell.js withLiveDaily와 같은 규칙).
 * span = q.ts가 든 정규장 {open, close} (session.js tradingSpan(info, q.ts), 장 밖이면 null), q = {price, ts}.
 * 정규장 안에서 나온 가격만 쓴다: 프리·애프터·넥스트레이드 가격이 본장 봉에 섞이지 않게.
 * 쓰는 곳: 장중 현재가, 그리고 Yahoo 일봉이 아직 안 낸 지난 정규장 마지막 가격 (미국장이 끝난 뒤 한국 아침에 Yahoo 일봉은 하루 늦다)
 * @returns {bars, live} live = 마지막 봉을 고쳤거나 붙였음
 */
export function withQuote(bars, q, dayTz, span) {
  // 마감 시각 정각(미국 16:00:00, 국내 15:30:00)에 찍힌 값은 종가 → 정규장에 넣는다
  if (!span || !q?.price || !q.ts || q.ts < span.open || q.ts > span.close || !bars.length) return { bars, live: false };
  const day = localDay(dayTz, q.ts);
  const last = bars[bars.length - 1];
  const p = q.price;
  if (day < last.t) return { bars, live: false };
  if (day === last.t) return { bars: [...bars.slice(0, -1), { ...last, c: p, h: Math.max(last.h, p), l: Math.min(last.l, p) }], live: true };
  if (day - last.t > 10 * 86400) return { bars, live: false };
  return { bars: [...bars, { t: day, o: p, h: p, l: p, c: p, v: 0 }], live: true };
}

/** t가 든 정규장. 마감 정각(Yahoo spark가 종가를 16:00:00에 찍는다)도 그 장으로 본다 */
const spanAt = (info, t) => tradingSpan(info, t) ?? tradingSpan(info, t - 1);

/** "오늘 (마지막 봉)" · "이번 주" · "지금 봉" · "최근 3일 안" · "최근 3주 안" · "최근 3봉 안" */
export function withinText(w, tf = "1D", market = "stock") {
  const unit = { "1D": "일", "1W": "주", "1M": "달" }[tf] ?? "봉";
  if (w <= 1) return market === "perp" ? "지금 봉" : tf === "1D" ? "오늘 (마지막 봉)" : unit === "주" ? "이번 주" : "이번 달";
  return `최근 ${w}${market === "perp" && tf === "1D" ? "봉" : unit} 안`;
}

/** 박스 '언제': "방금 끝난 봉" · "최근 3봉 안" (박스는 끝난 봉으로만 정한다) */
export const boxWithinText = (w) => (w <= 1 ? "방금 끝난 봉" : `최근 ${w}봉 안`);

/** 조건 한 줄 설명: "일봉 · 종가가 20일선 위로 돌파 · 최근 3일 안", "4시간봉 · 골든크로스 5·20선(4시간) · 지금 봉", "15분봉 · 📦 박스 (최소 폭 20봉) · 최근 3봉 안" */
export function condText(o) {
  const tf = o.tf ?? "1D";
  if (o.cond === "box") return `${TF_NAME[tf]} · 📦 박스 (최소 폭 ${o.boxMin ?? 20}봉) · ${boxWithinText(o.boxWithin ?? 3)}`;
  const pair = `${o.fast}·${lenName(o.slow, tf)}`;
  const what = {
    ma_up: `종가가 ${lenName(o.len, tf)} 위로 돌파`,
    ma_down: `종가가 ${lenName(o.len, tf)} 아래로 이탈`,
    gc: `골든크로스 ${pair}`,
    dc: `데드크로스 ${pair}`,
  }[o.cond];
  return `${TF_NAME[tf]} · ${what} · ${withinText(o.within, tf, o.market)}`;
}

/** 시장의 순위 목록을 받는다 (여러 개 같이). @returns {ranks: {key: rows}, info: [{key, n, src, at, errs, err}]} */
async function loadRanks(market, lists, usN) {
  const ranks = {};
  const info = [];
  const keys = lists.filter((k) => RANK_LISTS[k]?.market === market);
  await Promise.all(
    keys.map(async (key) => {
      const n = key === "us" ? usN : 30;
      try {
        const r = await rankList(key, n);
        ranks[key] = r.rows;
        info.push({ key, n, src: r.src, at: r.at, errs: r.errs });
      } catch (e) {
        info.push({ key, n, err: String(e?.message ?? e) });
      }
    })
  );
  info.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
  return { ranks, info };
}

/** 몇 개씩 같이 돌리기 */
async function inBatches(list, size, fn) {
  for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(fn));
}

/**
 * 훑기.
 * @param o   {market: "stock"|"perp", tf, cond, len, fast, slow, within, lists: ["watch","mine","kospi",…], usN}
 * @param env {data, watch(관심종목 id), mine(내 목록 id), onProgress(i, n, text)}
 * @returns {rows: [{id, from, tags, name, info, r, live, err}], skipped, ranks: 순위 목록 받은 결과}
 */
export async function runScan(o, { data, watch = [], mine = [], onProgress } = {}) {
  const market = o.market === "perp" ? "perp" : "stock";
  const tf = SCAN_TFS[market].includes(o.tf) ? o.tf : SCAN_TFS[market][0];
  const use = new Set(o.lists ?? ["watch"]);
  const bn = await BN.symbols().catch(() => new Map());
  onProgress?.(0, 0, "순위 목록 받는 중…");
  const { ranks, info: rankInfo } = await loadRanks(market, [...use], o.usN ?? 100);
  const { targets, skipped } = buildTargets(market, { watch: use.has("watch") ? watch : [], mine: use.has("mine") ? mine : [], ranks }, bn);
  // 순위 목록의 이름 (미국 종목 한글 이름 등)
  const names = new Map();
  for (const rows of Object.values(ranks)) for (const r of rows) if (r.name && !names.has(r.id)) names.set(r.id, r.name);
  const quotes = market === "stock" ? await stockQuotes(targets, ranks, rankInfo, onProgress) : new Map();
  const now = Date.now() / 1000;
  const rows = [];
  let done = 0;
  const one = async (t) => {
    const info = describe(t.id);
    const row = { id: t.id, from: t.from, tags: t.tags, name: names.get(t.id) ?? null, info, r: null, live: false, err: null };
    try {
      if (market === "stock") {
        try {
          await data.ensure(info, "1D");
        } catch (e) {
          row.err = String(e?.message ?? e); // 못 받아도 저장된 봉으로는 본다
        }
        const { bars } = await loadSeries(info, "1D", { basis: "split" });
        if (!bars.length) throw new Error(row.err ?? "일봉이 없어요");
        const dq = data.quote(info.id);
        // 실시간 현재가(관심종목) · 토스 · 네이버 · spark 중 정규장 안에서 나온 가장 새 값
        const q = [dq && { price: dq.price, ts: dq.at ?? dq.ts }, ...(quotes.get(info.id) ?? [])].filter((x) => x?.price > 0 && x.ts && spanAt(info, x.ts)).sort((a, b) => b.ts - a.ts)[0];
        const lv = withQuote(bars, q, info.dayTz, q ? spanAt(info, q.ts) : null);
        const lastT = lv.bars.length ? lv.bars[lv.bars.length - 1].t : null;
        // 장중 = 지금 정규장이 열려 있고 마지막 일봉이 오늘 봉 (아직 안 끝남)
        row.live = !!tradingSpan(info, now) && lastT === localDay(info.dayTz, now);
        row.r = scanCalc(groupDaily(lv.bars, tf), o);
        row.err = null;
      } else {
        let bars;
        // 바이낸스는 거래소 봉을 바로 받는다 → 차트처럼 주식 분할을 맞춘다 (0.43.0: 안 맞추면 SNDK 8:1 절벽이 가짜 이탈·돌파로 잡혔다)
        // 499봉 (0.58.0, 300 → 499): 무게가 같고(100~499개 = 2) 박스 찾기가 차트(4,000봉)와 더 잘 맞는다 (0.52.0: 시작점 영향은 99%가 509봉 안)
        if (info.id.startsWith("bn:")) bars = await data.adjustPerpBars(info, tf, await BN.klines(info.id.slice(3), tf, { limit: 499 }));
        else {
          await data.ensure(info, tf).catch(() => {});
          bars = (await loadSeries(info, tf)).bars;
        }
        if (!bars.length) throw new Error("봉이 없어요");
        row.live = true; // 24시간 시장: 마지막 봉은 아직 안 끝난 지금 봉
        row.r = scanCalc(bars, o);
      }
    } catch (e) {
      row.err = String(e?.message ?? e);
    }
    rows.push(row);
    onProgress?.(++done, targets.length, `${done}/${targets.length} 확인 중`);
  };
  // 본장: Yahoo를 한꺼번에 두드리지 않게 3개씩. 24시간: 바이낸스 한도 안에서 4개씩
  await inBatches(targets, market === "stock" ? 3 : 4, one);
  const order = new Map(targets.map((x, i) => [x.id, i]));
  rows.sort((a, b) => order.get(a.id) - order.get(b.id));
  return { rows, skipped, ranks: rankInfo, market, tf };
}

/**
 * 본장 오늘 가격 후보 (id → [{price, ts(체결 시각)}]): 토스 실시간 → 네이버 순위 가격 → Yahoo spark (앞 둘이 없는 종목만).
 * 저장된 순위 목록(src saved)의 가격은 그날 것이 아닐 수 있어서 안 쓴다.
 */
async function stockQuotes(targets, ranks, rankInfo, onProgress) {
  const out = new Map();
  const add = (id, q) => {
    if (!(q?.price > 0 && q.ts)) return;
    if (!out.has(id)) out.set(id, []);
    out.get(id).push(q);
  };
  for (const ri of rankInfo) if (ri.src && ri.src !== "saved") for (const r of ranks[ri.key] ?? []) add(r.id, { price: r.price, ts: r.at });
  const infos = targets.map((t) => describe(t.id));
  if (TS.hasKey() && !TS.isStandby()) {
    onProgress?.(0, 0, "토스 실시간 가격 받는 중…");
    try {
      const m = await TS.prices(infos.filter((i) => TS.tossable(i.id) || i.kind === "us").map((i) => i.id));
      for (const [id, q] of m) add(id, { price: q.price, ts: q.at ?? q.ts });
    } catch (e) {
      console.warn("[scan] 토스 가격", e?.message ?? e);
    }
  }
  const rest = infos.filter((i) => i.yahoo && !out.has(i.id));
  if (rest.length) {
    // 정규장 1분봉 마지막 값 (spark는 프리·애프터를 빼고 준다). Yahoo 일봉이 아직 안 낸 마지막 정규장을 채운다
    const spark = await Y.spark(rest.map((i) => i.yahoo)).catch(() => new Map());
    for (const i of rest) add(i.id, spark.get(i.yahoo));
  }
  return out;
}
