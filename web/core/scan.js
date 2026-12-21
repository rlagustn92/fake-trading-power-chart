// 🔎 조건 검색: 종목 목록을 훑어서 조건에 걸린 종목만 보여 준다.
// 0.39.0: 관심종목 · 본장 일봉 · 종가 N일선 돌파·이탈.
// 0.40.0 (사용자 2026-12-03 "둘 다 만들어줘"): 시장 둘, 조건 넷.
// - 본장 주식: 관심·내 목록·코스피/코스닥 시총 30·미국 시총 30~100 (core/ranks.js). 일·주·월봉 = 저장된 정규장 일봉(Yahoo)을 묶는다.
//   장중이면 오늘 봉의 종가를 지금 가격(토스 실시간 → 네이버 순위 가격 → Yahoo spark)으로 고쳐서 본다. 정규장 밖 가격은 안 섞는다.
// - 24시간 선물·코인: 관심·내 목록·바이낸스 주식·원자재 선물/코인 선물 거래대금 30·60 (0.61.0: 목록마다 30위·60위 고르기). 4시간·일·주·월봉, 안 끝난 봉도 지금 가격으로 넣는다.
//   바이낸스는 종목마다 최근 499봉(0.58.0 전 300봉)만 한 번 받는다 (저장 안 함). 다른 거래소 선물은 차트처럼 저장소에서.
// - 조건: 종가가 이평선 돌파·이탈, 골든·데드크로스 (짧은 이평이 긴 이평을 넘음). 계산은 순수 함수라 시험한다.
// 0.58.0 (사용자 2026-12-07 "오토박스 검색기 만들자"): 조건 📦 박스 = 차트 Auto Box와 같은 계산(scanBoxes, 지표 기본값)으로
//   이탈 확정 · 나감? · 가짜 이탈 뒤 복귀 · 박스 안(끝 근처)을 찾는다 (boxState). 24시간 쪽에 15분봉, 바이낸스는 499봉 (무게 2 = 300봉과 같음)
// 0.59.0 (사용자 2026-12-07 "워뇨띠 롱숏 뜬 거 검색"): 조건 🎢 워뇨띠 = 차트 워뇨띠 지표와 같은 계산 (wonyState). 24시간 쪽만, 5·15분봉 여러 개 같이
// 0.60.0 (사용자 2026-12-08 "조합 검색"): 조건 🧩 조합 = 🧭 4시간 방향 · 📦 박스 자리(15분, 없으면 5분) · 📊 띠 봉 거래량 · ⚖ 델타 · 🛡 반대 힘 빼기.
//   판정은 core/combo.js (순수), 여기서는 봉을 받아 넘긴다 (comboOne). 4시간 꼭짓점·이평은 trend/calc.js를 찾을 때만 불러온다 (📈 창 폴더를 따로 두려고)
// 0.61.0 (회의 2026-12-09 순환매 세트): 조건 🔁 순환매 = 차트 순환매 세트 지표와 같은 계산 (cycleState). 24시간 쪽만, 5·15분·4시간봉 여러 개 같이
// 0.73.0 (사용자 2026-12-21, 긴 꼬리 캔들 · 주봉 도지): 조건 🕯 변곡 캔들 = 최근 최고·최저를 찍은 몸통 작은 봉 (turnState). 일봉·주봉만, 두 시장 다, 끝난 봉만
import * as C from "../indicators/calc.js";
import { scanBoxes, PRIOR_NAME, boxRR } from "../indicators/box.js";
import * as W from "../indicators/wonyotti.js";
import * as CY from "../indicators/cycle.js";
import { dirState, boxSpot, comboJudge, comboText, thinKindOf, thinTime, VOL_N, VOL_MIN } from "./combo.js";
import { resolveFlow } from "../flow/flow.js";
import { describe } from "./symbols.js";
import { loadSeries } from "./series.js";
import { groupDaily, TF_SEC } from "./bars.js";
import { tradingSpan } from "./session.js";
import { localDay, localSec, DAY } from "./tz.js";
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
  ["turn", "변곡 캔들 (최고 · 최저를 찍은 몸통 작은 봉)"],
  ["box", "박스 (차트 Auto Box와 같은 계산)"],
  ["wony", "워뇨띠 (차트 워뇨띠 지표와 같은 계산)"],
  ["combo", "조합 (4시간 방향 · 박스 자리 · 거래량 · 델타)"],
  ["cycle", "순환매 세트 신호 (준비 · 진입)"],
];
export const SCAN_LENS = [5, 10, 20, 60, 120, 200];
export const SCAN_FAST = [5, 10, 20, 60]; // 골크·데크 짧은 선
export const SCAN_SLOW = [20, 60, 120, 200]; // 골크·데크 긴 선
/** 시장마다 고를 수 있는 봉 */
// 24시간 5분봉 (0.60.0): 조합 검색이 15분에 박스가 없으면 5분 박스를 보니, 📦 박스 검색에서도 5분을 고를 수 있게 (다른 조건도 같은 줄)
export const SCAN_TFS = { stock: ["1D", "1W", "1M"], perp: ["5m", "15m", "4h", "1D", "1W", "1M"] };
export const TF_NAME = { "5m": "5분봉", "15m": "15분봉", "4h": "4시간봉", "1D": "일봉", "1W": "주봉", "1M": "월봉" };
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

// ── 🕯 변곡 캔들 (0.73.0) ──
/** 볼 수 있는 봉 (사용자: 일봉 · 주봉만) */
export const TURN_TFS = ["1D", "1W"];
/** n = 최고·최저를 보는 봉 수, within = 최근 몇 봉 안. 둘 다 160종목에 30개쯤 걸리게 고른 값 (실험기록 §17) */
export const TURN_DEF = { "1D": { n: 20, within: 5 }, "1W": { n: 10, within: 3 } };
/** 몸통이 봉 전체 길이의 이 비율 이하면 '작은 몸통' */
export const TURN_BODY = 0.3;

/**
 * 변곡 캔들 (순수): 최근 n봉의 최고가(최저가)를 찍었는데 몸통이 작은 봉. 긴 꼬리 하나짜리도 도지도 이 한 줄에 걸린다.
 * - 끝난 봉만 모양을 본다: bars[0..closed). 그 뒤 봉(만드는 중)은 꼬리 끝이 깨졌는지와 지금 가격에만 쓴다.
 * - 꼬리 끝 = 꼭대기는 고가, 바닥은 저가. 뒤 봉이 그 가격을 넘어서면 깨진 것 → 안 걸림 (broken에 남긴다)
 * - 한 종목에 여럿이면 그쪽 꼬리(tail = 꼬리 ÷ 봉 길이)가 가장 긴 것, 같으면 최근 것
 * @returns null(봉이 모자람) | {hit, close, side: "top"|"bottom", ago(0 = 마지막 끝난 봉), t, tip, tail, body, bar, dist(지금 가격에서 꼬리 끝까지 %), broken}
 */
export function turnState(bars, { n = 20, within = 5, closed = bars.length } = {}) {
  if (closed < n) return null;
  const close = bars[bars.length - 1].c;
  let best = null;
  let broken = null;
  for (let i = closed - 1; i >= Math.max(n - 1, closed - within); i--) {
    const b = bars[i];
    const range = b.h - b.l;
    const body = Math.abs(b.c - b.o) / range;
    if (!(range > 0) || body > TURN_BODY) continue;
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - n + 1; j < i; j++) {
      if (bars[j].h > hi) hi = bars[j].h;
      if (bars[j].l < lo) lo = bars[j].l;
    }
    const after = bars.slice(i + 1);
    for (const side of ["top", "bottom"]) {
      const top = side === "top";
      if (top ? b.h < hi : b.l > lo) continue;
      const tip = top ? b.h : b.l;
      const x = { side, ago: closed - 1 - i, t: b.t, tip, tail: (top ? b.h - Math.max(b.o, b.c) : Math.min(b.o, b.c) - b.l) / range, body, bar: { o: b.o, h: b.h, l: b.l, c: b.c }, dist: (tip / close - 1) * 100 };
      if (after.some((k) => (top ? k.h > tip : k.l < tip))) {
        if (!broken || x.tail > broken.tail) broken = x;
      } else if (!best || x.tail > best.tail) best = x;
    }
  }
  return { hit: !!best, close, ...best, broken };
}

/**
 * 끝난 봉 수 (순수). 본장: lastDay = 봉이 다 만들어진 마지막 날 (날짜 값) → 일봉은 그날까지, 주봉은 금요일까지 끝난 주만.
 * 24시간: 봉 끝 시각이 now를 지난 것만.
 */
export function closedCount(bars, tf, { lastDay = null, now = null } = {}) {
  const done = lastDay != null ? (b) => b.t + (tf === "1W" ? 4 * DAY : 0) <= lastDay : (b) => b.t + TF_SEC[tf] <= now;
  let k = bars.length;
  while (k > 0 && !done(bars[k - 1])) k--;
  return k;
}

/**
 * 본장 일봉이 다 만들어진 마지막 날 (순수): 오늘 정규장이 끝나고 20분이 지났으면 오늘, 아니면 어제 (Yahoo가 조금 늦는다).
 * est = 시세로 붙인 봉의 날 (withQuote가 새로 붙인 봉은 종가뿐이라 고가·저가가 없다) → 그 전날까지만
 */
export function lastFullDay(info, now, est = null) {
  const today = localDay(info.dayTz, now);
  const day = localSec(info.tz, now) >= (info.rth?.[1] ?? 16 * 3600) + 1200 ? today : today - DAY;
  return est != null ? Math.min(day, est - DAY) : day;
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
  // closeL = 마지막 끝난 봉 종가 (0.60.0 조합 검색: 가짜 복귀 뒤에도 띠 자리를 본다)
  const res = { hit: false, mid: false, kind: null, up: null, ago: null, outAgo: null, t: null, outT: null, box: null, pos: null, edge: null, now, nowPos: null, nowOut: 0, dist: null, narrow: false, lastBrk: null, close: now, closeL: bars[L].c };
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

// ── 🎢 워뇨띠 (0.59.0) ──
// 지표(guides.js wonyotti)와 같은 계산·같은 기본값 (W_DEF, F_DEF): findSpikes · findFollowShorts · runLadder · runFollow.
// 지표가 1·3·5·15분봉에서만 그리니 봉은 5·15분. 1·4시간 움직임은 '급변 기준'(지표의 w1·w4·w24)으로 고른다:
// 1시간·4시간봉 차트에는 워뇨띠 화살표가 안 나와서, 거기서 찾으면 눌러 열었을 때 아무것도 안 보인다.
/** 고를 수 있는 봉 */
export const WONY_TFS = ["5m", "15m"];
/** 급변 기준 창 (시간) = 지표의 급변 기준 1·4·24시간 */
export const WONY_WINS = [1, 4, 24];
/** 몇 봉 안까지 (끝난 봉 기준, 1 = 방금 끝난 봉) */
export const WONY_WITHIN = [1, 3, 5];
/**
 * 받는 봉 수 (바이낸스). 차트와 같은 신호가 나오려면 신호 봉 앞 7일('평소 움직임') + 24시간 창 + 30분(다시 무장)이 있어야 한다 → 약 8.1일.
 * 5분봉 2,499개 = 8.7일 (1,000 + 1,000 + 499, 무게 5 + 5 + 2) · 15분봉 1,000개 = 10.4일 (무게 5)
 * 1시간봉 1,000개 = 41일 (무게 5): 4·24시간 '평소'(앞 7·30일)와 따라 숏 ATR(30일 가운데 값)
 */
export const WONY_BARS = { "5m": 2499, "15m": 1000, "1h": 1000 };
/** 지표가 1시간봉을 며칠치 바라는지 (guides.js needDays와 같음, 따라 숏은 늘 켬) */
const wonyNeedDays = (wins) => (wins.includes(24) ? 31 : 16);

/**
 * 워뇨띠 신호 (0.59.0, 순수). 지표처럼 끝난 봉으로만 찾는다: 마지막 봉은 now에 끝났으면 끝난 봉, 아니면 만드는 중.
 * 'n봉 전' = 마지막 끝난 봉에서 센다 (0 = 방금 끝난 봉). within봉 안의 신호를 모두 낸다: 받아 롱(long) · 역숏(short) · 따라 숏(follow).
 * 신호마다 진행 (지표와 같음): 사다리 1:2:3 (따라 숏은 1칸) → 진행 중 · 익절 · 손절 · 시간 정리. 진행은 만드는 봉까지 본다 (지표와 같음)
 * 앞 신호는 봉 전체에서 찾는다 (30분 다시 무장 · '추가'가 지표와 같게)
 * @param bars 5·15분봉 (마지막 = 만드는 중일 수 있음), opt {span(봉 초), wins([1,4,24] 중), within, h1(1시간봉, 없으면 4·24시간·따라 숏 못 잼), now(초)}
 * @returns null(봉이 하루치 미만) | {hit, sigs:[{kind, i, t, ago, short, entry, hits, add, vx, stop, tp, stage, left, end, endAgo, nowPct, withFollow}], last, check, close, h1Short}
 */
export function wonyState(bars, { span = 300, wins = [1], within = 5, h1 = null, now = Date.now() / 1000 } = {}) {
  const n = bars.length;
  if (n < 2) return null;
  const ck = bars[n - 1].t + span <= now ? n - 1 : n - 2;
  if (bars[ck].t + span - bars[0].t < 86400) return null; // 24시간치가 없으면 '하루 범위'를 못 잰다
  const ws = wins.filter((w) => WONY_WINS.includes(w));
  const o = { ...W.W_DEF, span, wins: ws.length ? ws : [1], shorts: true };
  const sigs = W.findSpikes(bars, { ...o, h1, upto: ck });
  const fsigs = W.findFollowShorts(bars, { span, h1, upto: ck });
  const close = bars[n - 1].c;
  const lo = ck - within + 1;
  const fBars = new Set(fsigs.map((s) => s.i));
  const one = (s, kind) => {
    const follow = kind === "follow";
    const run = follow ? W.runFollow(bars, s, { span }, n - 1, ck) : W.runLadder(bars, s, o, n - 1, ck);
    const e = run.end;
    return {
      kind,
      i: s.i,
      t: bars[s.i].t,
      ago: ck - s.i,
      short: kind !== "long",
      entry: s.entry,
      hits: follow ? [{ w: 1, ch: s.ch, x: s.x }] : s.hits,
      add: !!s.add,
      vx: follow ? s.vx : W.volumeX(bars, s.i),
      stop: follow ? s.stop : run.plan.stop,
      tp: follow ? null : run.tp,
      stage: follow ? 1 : run.stage,
      // 남은 시간은 차트 범례와 같게: 사다리 = 지금 시각부터, 따라 숏 = 만드는 봉 끝부터 (runFollow.left)
      left: e ? 0 : follow ? run.left : Math.max(0, bars[s.i].t + span + o.hold * 3600 - now),
      end: e ? { kind: e.kind, full: e.full } : null,
      endAgo: e ? ck - e.k : null, // −1 = 지금 만드는 봉에서 손절·익절에 닿음
      nowPct: (close / s.entry - 1) * 100,
      withFollow: kind === "long" && fBars.has(s.i), // 같은 봉에 따라 숏도 (차트 화살표의 '막 터진 급락')
    };
  };
  const ORDER = { long: 0, short: 1, follow: 2 };
  const all = [...sigs.map((s) => [s, s.short ? "short" : "long"]), ...fsigs.map((s) => [s, "follow"])];
  const inWin = all.filter(([s]) => s.i >= lo).map(([s, k]) => one(s, k));
  inWin.sort((a, b) => b.i - a.i || ORDER[a.kind] - ORDER[b.kind]);
  const before = all.filter(([s]) => s.i < lo).sort((a, b) => b[0].i - a[0].i)[0];
  const days = h1?.length > 1 ? (h1[h1.length - 1].t - h1[0].t) / 86400 : 0;
  return {
    hit: inWin.length > 0,
    sigs: inWin,
    last: before ? { kind: before[1], ago: ck - before[0].i, t: bars[before[0].i].t } : null,
    check: W.spikeCheck(bars, ck, { span, edge: W.W_DEF.edge, wins: o.wins, h1 }),
    close,
    h1Short: days < wonyNeedDays(o.wins),
  };
}

/**
 * 봉 여러 개 결과 합치기 (순수): {tf: wonyState 결과} → {hit, sigs(봉 tf를 붙여 새 신호 먼저 = 신호 봉이 끝난 시각 순), byTf, best(안 걸렸을 때 가장 가까운 봉)}
 * best = 평소의 몇 배(check.x)가 가장 큰 봉
 */
export function wonyMerge(byTf) {
  const sigs = [];
  let best = null;
  for (const [tf, r] of Object.entries(byTf)) {
    if (!r) continue;
    for (const s of r.sigs) sigs.push({ ...s, tf, endT: s.t + (TF_SEC[tf] ?? 300) });
    if (r.check?.x != null && (!best || r.check.x > best.check.x)) best = { tf, check: r.check, last: r.last };
  }
  sigs.sort((a, b) => b.endT - a.endT || (TF_SEC[b.tf] ?? 0) - (TF_SEC[a.tf] ?? 0));
  return { hit: sigs.length > 0, sigs, byTf, best };
}

// ── 🔁 순환매 (0.61.0) ──
// 차트 순환매 세트 지표(guides.js cycleset)와 같은 계산 (cycle.js cycleSignalsFor · cyclePlan · runCycle · regimeSeries).
// 본장 주식은 안 넣는다 (15분봉 자료가 없고, 채점도 코인 15분봉으로만 했다)
/** 고를 수 있는 봉 */
export const CYC_TFS = ["5m", "15m", "4h"];
/** 고를 수 있는 신호 (큰 표시는 준비에 들어 있다) */
export const CYC_KINDS = ["inL", "inS", "prepL", "prepS"];
/** 몇 봉 안까지 (끝난 봉 기준, 1 = 방금 끝난 봉) */
export const CYC_WITHIN = [1, 3, 5];
/** 장세 거르기: 전체 · 강세 · 약세 · 전환 (전환에는 모름도 넣는다 — 자동 표의 '전환·모름' 칸) */
export const CYC_REGIMES = ["all", "bull", "bear", "turn"];
/** 받는 봉 수: 고른 봉 499개 · 일봉 499개 (EMA200, 무게 2) */
export const CYC_BARS = 499;
/** 장세가 고른 것과 맞나 */
export const regimeOk = (want, regime) => !want || want === "all" || (want === "turn" ? regime === "turn" || regime == null : regime === want);

/**
 * 순환매 세트 신호 (0.61.0, 순수). 차트처럼 끝난 봉으로만 찾는다: 마지막 봉은 t + span <= now면 끝난 봉, 아니면 만드는 중 (ck = 마지막 끝난 봉).
 * ck − i < within이고 고른 kinds인 신호만 낸다. 진입 신호는 계획을 ck까지 돌려 상태를 붙인다 (진행 중 찬 칸 · 평단 · 익절 · 손절 / ○ / ✕ / ⏱).
 * 준비는 계획이 없다 (그 뒤 진입이 떴나 · 진입을 몇 봉 더 기다리나만).
 * regime = ck 봉 시각의 전날까지 일봉 장세. want와 다르면 hit = false, out = true (장세가 달라 뺀 것)
 * @param bars 5·15분·4시간봉 (마지막 = 만드는 중일 수 있음), daily = 일봉, opt {span(봉 초), kinds, within, want(장세), now(초)}
 * @returns null(봉 100개 미만) | {hit, out, sigs:[{kind, i, t, ago, side, big, e0, stop, adds, stage, avg, tp, why, endAgo, nowPct, avgPct, entered, left}], regime, dcount, last, close, ck}
 */
export function cycleState(bars, daily, { span = 900, kinds = ["inL", "inS"], within = 3, want = "all", now = Date.now() / 1000 } = {}) {
  const n = bars.length;
  if (n < 100) return null;
  const ck = bars[n - 1].t + span <= now ? n - 1 : n - 2;
  const { atr, sigs } = CY.cycleSignalsFor(bars, { upto: ck });
  const regs = daily?.length ? CY.regimeSeries(daily) : [];
  const ra = CY.regimeAt(bars[ck].t, daily ?? [], regs);
  const close = bars[n - 1].c;
  const wait = CY.CY_DEF.wait;
  const one = (s) => {
    const e0 = bars[s.i].c;
    const o = { kind: s.kind, i: s.i, t: s.t, ago: ck - s.i, side: s.side, big: !!s.big, e0, nowPct: (close / e0 - 1) * 100 };
    if (CY.ENTRY_KINDS.includes(s.kind)) {
      const plan = CY.cyclePlan(bars, s, atr);
      if (!plan) return o;
      const run = CY.runCycle(bars, plan, ck);
      return { ...o, stop: plan.stop, adds: plan.adds, stage: run.stage, avg: run.avg, tp: run.tp, why: run.why, res: run.res, endAgo: run.end != null ? ck - run.end : null, avgPct: (close / run.avg - 1) * 100 };
    }
    // 준비: 그 뒤 진입이 떴나 (준비 봉 번호로 이어진 진입), 아니면 몇 봉 더 기다리나
    const ent = sigs.find((x) => x.prep === s.i && x.kind === (s.side > 0 ? "inL" : "inS"));
    return { ...o, entered: ent ? ck - ent.i : null, left: ent ? 0 : Math.max(0, wait - (ck - s.i)) };
  };
  const picked = sigs.filter((s) => kinds.includes(s.kind));
  const inWin = picked.filter((s) => ck - s.i < within).map(one);
  inWin.sort((a, b) => b.i - a.i || CYC_KINDS.indexOf(a.kind) - CYC_KINDS.indexOf(b.kind));
  const before = picked.filter((s) => ck - s.i >= within).pop();
  const ok = regimeOk(want, ra.regime);
  return {
    hit: inWin.length > 0 && ok,
    out: inWin.length > 0 && !ok,
    sigs: inWin,
    regime: ra.regime,
    dcount: ra.count,
    last: before ? { kind: before.kind, ago: ck - before.i, big: !!before.big } : null,
    close,
    ck,
  };
}

/** 봉 여러 개 결과 합치기 (순수): {tf: cycleState} → {hit, out, sigs(봉 tf를 붙여 신호 봉이 끝난 시각 순), regime, dcount, last(가장 가까운 지난 신호), byTf} */
export function cycleMerge(byTf) {
  const sigs = [];
  let regime;
  let dcount = 0;
  let last = null;
  let out = false;
  for (const [tf, r] of Object.entries(byTf)) {
    if (!r) continue;
    if (regime === undefined) regime = r.regime;
    dcount = Math.max(dcount, r.dcount ?? 0);
    if (r.out) out = true;
    if (r.hit || r.out) for (const s of r.sigs) sigs.push({ ...s, tf, endT: s.t + (TF_SEC[tf] ?? 900) });
    // 가장 가까운 지난 신호: 봉 길이가 달라서 봉 수 × 봉 길이(초)로 비교
    if (r.last && (!last || (TF_SEC[tf] ?? 900) * r.last.ago < (TF_SEC[last.tf] ?? 900) * last.ago)) last = { ...r.last, tf };
  }
  sigs.sort((a, b) => b.endT - a.endT || (TF_SEC[b.tf] ?? 0) - (TF_SEC[a.tf] ?? 0));
  return { hit: sigs.length > 0 && !out, out: sigs.length > 0 && out, sigs, regime: regime ?? null, dcount, last, byTf };
}

/** 조건 하나 계산: gc·dc → maPair, ma_up·ma_down → maCross, box → boxState */
export function scanCalc(bars, o) {
  if (o.cond === "box") return boxState(bars, { minBars: o.boxMin ?? 20, within: o.boxWithin ?? 3 });
  if (o.cond === "gc" || o.cond === "dc") return maPair(bars, { fast: o.fast, slow: o.slow, dir: o.cond === "dc" ? "down" : "up", within: o.within });
  return maCross(bars, { len: o.len, dir: o.cond === "ma_down" ? "down" : "up", within: o.within });
}

const UNIT = { "1D": "일", "1W": "주", "1M": "개월" };
const INTRA_NAME = { "5m": "5분", "15m": "15분", "4h": "4시간" };
/** "20일선" · "20주선" · "20개월선" · "20선(4시간)" · "20선(15분)" · "20선(5분)" */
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

/** 워뇨띠 '언제': "방금 끝난 봉" · "최근 5봉 안" */
export const wonyWithinText = boxWithinText;
const WONY_TF_NAME = { "5m": "5분", "15m": "15분" };
/** "5·15분봉" · "5분봉" */
export const wonyTfText = (tfs) => `${tfs.map((x) => WONY_TF_NAME[x] ?? x).join("·").replace(/분·/g, "·")}봉`;

const CYC_TF_NAME = { "5m": "5분", "15m": "15분", "4h": "4시간" };
export const CYC_REGIME_TEXT = { all: "", bull: "강세만", bear: "약세만", turn: "전환만" };
/** "15분봉 · 🔁 순환매 롱 진입·숏 진입 · 최근 3봉 안 · 강세만" */
export function cycText(o) {
  const tfs = CYC_TFS.filter((x) => (o.cycTfs ?? ["15m"]).includes(x));
  const kinds = CYC_KINDS.filter((x) => (o.cycKinds ?? ["inL", "inS"]).includes(x));
  const tfT = `${tfs.map((x) => CYC_TF_NAME[x]).join("·")}봉`;
  const reg = CYC_REGIME_TEXT[o.cycRegime ?? "all"];
  return [tfT, `🔁 순환매 ${kinds.map((k) => CY.CY_NAME[k]).join("·")}`, boxWithinText(o.cycWithin ?? 3), reg].filter(Boolean).join(" · ");
}

/** 조건 한 줄 설명: "일봉 · 종가가 20일선 위로 돌파 · 최근 3일 안", "4시간봉 · 골든크로스 5·20선(4시간) · 지금 봉", "15분봉 · 📦 박스 (최소 폭 20봉) · 최근 3봉 안", "5·15분봉 · 🎢 워뇨띠 (급변 기준 1·4시간) · 최근 5봉 안" */
export function condText(o) {
  if (o.cond === "combo") return `🧩 조합 · ${o.combo ? comboText(o.combo) : ""}`;
  if (o.cond === "cycle") return cycText(o);
  if (o.cond === "wony") return `${wonyTfText(o.wonyTfs ?? ["5m"])} · 🎢 워뇨띠 (급변 기준 ${(o.wonyWins ?? [1]).join("·")}시간) · ${wonyWithinText(o.wonyWithin ?? 5)}`;
  const tf = o.tf ?? "1D";
  if (o.cond === "turn") return `${TF_NAME[tf]} · 🕯️ 변곡 캔들 · 최근 ${TURN_DEF[tf].within}봉 안`;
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

/** 24시간 순위 목록에서 고를 수 있는 개수 (0.61.0, 사용자 "코인 선물 탑 60까지") */
export const RANK_NS = [30, 60];
/**
 * 목록 하나에서 몇 위까지 볼지 (0.61.0, 순수): 미국 = usN, 주식·원자재 선물 = tradN, 코인 선물 = coinN (30 또는 60, 그 밖 값은 30), 코스피·코스닥 = 30
 */
export function rankN(key, { usN = 100, tradN = 30, coinN = 30 } = {}) {
  const pick = (x) => (RANK_NS.includes(x) ? x : 30);
  if (key === "us") return usN ?? 100;
  if (key === "tradfi") return pick(tradN);
  if (key === "coin") return pick(coinN);
  return 30;
}

/** 시장의 순위 목록을 받는다 (여러 개 같이). @returns {ranks: {key: rows}, info: [{key, n, got(받은 줄 수), src, at, errs, err}]} */
async function loadRanks(market, lists, ns) {
  const ranks = {};
  const info = [];
  const keys = lists.filter((k) => RANK_LISTS[k]?.market === market);
  await Promise.all(
    keys.map(async (key) => {
      const n = rankN(key, ns);
      try {
        const r = await rankList(key, n);
        ranks[key] = r.rows;
        info.push({ key, n, got: r.rows.length, src: r.src, at: r.at, errs: r.errs });
      } catch (e) {
        info.push({ key, n, err: String(e?.message ?? e) });
      }
    })
  );
  info.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
  return { ranks, info };
}

// 워뇨띠·조합용 바이낸스 봉 (0.59.0): 처음엔 필요한 만큼(1,000봉씩) 받고, 1시간 안에 다시 찾으면 끝 99봉만 받아 잇는다 (무게 12 → 1).
// 분할 맞추기 전 값을 두고, 쓸 때마다 맞춘다 (두 번 나누지 않게).
// 0.60.0: 늘 시장가 매수량(tb)까지 받는다 (조합 ⚖ 델타, 무게 같음). 저장된 봉이 이번에 필요한 수보다 짧으면(워뇨띠 5분 2,499 → 조합 3,100) 다시 받는다
const bnCache = new Map(); // `${symbol}|${tf}` → {rows, at, all(상장 첫 봉까지 받음)}
async function bnBars(symbol, tf, need) {
  const key = `${symbol}|${tf}`;
  const span = TF_SEC[tf];
  const now = Date.now() / 1000;
  for (const [k, v] of bnCache) if (now - v.at > 3600) bnCache.delete(k);
  const c = bnCache.get(key);
  let rows;
  let all = false;
  let keep = need;
  if (c && c.rows.length && now - c.rows[c.rows.length - 1].t < 90 * span && (c.rows.length >= need || c.all)) {
    const tail = await BN.klines(symbol, tf, { limit: 99, bulk: true, flow: true });
    rows = tail.length ? [...c.rows.filter((r) => r.t < tail[0].t), ...tail] : c.rows;
    all = c.all;
    keep = Math.max(need, c.rows.length);
  } else {
    rows = [];
    for (;;) {
      const lim = Math.min(1000, need - rows.length);
      const page = await BN.klines(symbol, tf, { limit: lim, bulk: true, flow: true, endSec: rows.length ? rows[0].t - 1 : null });
      rows = [...page, ...rows];
      if (page.length < lim) all = true; // 상장 첫 봉까지 왔다
      if (page.length < lim || rows.length >= need) break;
    }
  }
  if (rows.length > keep) rows = rows.slice(rows.length - keep);
  bnCache.set(key, { rows, at: now, all });
  return rows;
}

/** 몇 개씩 같이 돌리기 */
async function inBatches(list, size, fn) {
  for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(fn));
}

/**
 * 훑기.
 * @param o   {market: "stock"|"perp", tf, cond, len, fast, slow, within, lists: ["watch","mine","kospi",…], usN, tradN, coinN}
 * @param env {data, watch(관심종목 id), mine(내 목록 id), onProgress(i, n, text)}
 * @returns {rows: [{id, from, tags, name, info, r, live, err}], skipped, ranks: 순위 목록 받은 결과}
 */
export async function runScan(o, { data, watch = [], mine = [], onProgress } = {}) {
  const wony = o.cond === "wony"; // 🎢 워뇨띠는 24시간 쪽만 (분봉)
  const combo = o.cond === "combo"; // 🧩 조합도 24시간 쪽만 (본장은 4시간·15분 자료가 없다)
  const cyc = o.cond === "cycle"; // 🔁 순환매도 24시간 쪽만 (0.61.0)
  const T = combo ? await import("../trend/calc.js") : null;
  const market = wony || combo || cyc || o.market === "perp" ? "perp" : "stock";
  const turn = o.cond === "turn"; // 🕯 변곡 캔들은 일봉 · 주봉만 (0.73.0)
  const tf = (turn ? TURN_TFS : SCAN_TFS[market]).includes(o.tf) ? o.tf : (turn ? TURN_TFS : SCAN_TFS[market])[0];
  const wTfs = WONY_TFS.filter((x) => (o.wonyTfs ?? ["5m"]).includes(x));
  const wWins = WONY_WINS.filter((x) => (o.wonyWins ?? [1]).includes(x));
  const cTfs = CYC_TFS.filter((x) => (o.cycTfs ?? ["15m"]).includes(x));
  const cKinds = CYC_KINDS.filter((x) => (o.cycKinds ?? ["inL", "inS"]).includes(x));
  const use = new Set(o.lists ?? ["watch"]);
  const bn = await BN.symbols().catch(() => new Map());
  onProgress?.(0, 0, "순위 목록 받는 중…");
  const { ranks, info: rankInfo } = await loadRanks(market, [...use], { usN: o.usN ?? 100, tradN: o.tradN, coinN: o.coinN });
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
        const grouped = groupDaily(lv.bars, tf);
        if (turn) {
          // 시세로 새로 붙인 봉은 종가뿐 → 꼬리를 못 재니 그 전 봉까지만 모양을 본다 (Yahoo는 미국장이 끝나고 몇 시간 뒤에야 그날 봉을 준다)
          const est = lv.bars.length > bars.length ? lastT : null;
          const full = lastFullDay(info, now);
          row.late = est != null && est <= full;
          row.r = turnState(grouped, { ...TURN_DEF[tf], closed: closedCount(grouped, tf, { lastDay: lastFullDay(info, now, est) }) });
        } else row.r = scanCalc(grouped, o);
        row.err = null;
      } else if (wony) {
        row.live = true;
        row.r = await wonyOne(info, data, { tfs: wTfs.length ? wTfs : ["5m"], wins: wWins.length ? wWins : [1], within: o.wonyWithin ?? 5 }, row);
      } else if (combo) {
        row.live = true;
        row.r = await comboOne(info, data, o, T);
      } else if (cyc) {
        row.live = true;
        row.r = await cycOne(info, data, { tfs: cTfs.length ? cTfs : ["15m"], kinds: cKinds.length ? cKinds : ["inL", "inS"], within: o.cycWithin ?? 3, want: o.cycRegime ?? "all" }, row);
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
        row.r = turn ? turnState(bars, { ...TURN_DEF[tf], closed: closedCount(bars, tf, { now }) }) : scanCalc(bars, o);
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
  return { rows, skipped, ranks: rankInfo, market, tf, tfs: wony ? wTfs : cyc ? cTfs : null };
}

// ── 🧩 조합 (0.60.0) ──
/**
 * 받는 봉 수. 4시간 499개 (83일, 무게 2): 꼭짓점 · 50·200 이평(📈 창과 같은 단계).
 * 15·5분은 '같은 시각 평균'이 앞 날을 최대 14일(평일 10개)까지 보니 그만큼 + 박스 찾는 구간:
 *  코인(모든 날) 15분 1,100개 = 11.5일 · 5분 3,100개 = 10.8일 / 주식·원자재 선물(평일끼리) 15분 1,500개 = 15.6일 · 5분 4,200개 = 14.6일
 * 5분봉은 15분에 지금 박스가 없는 종목만 받는다
 */
export const COMBO_BARS = { "4h": 499, "15m": { coin: 1100, tradfi: 1500 }, "5m": { coin: 3100, tradfi: 4200 } };

/** ⚖ 띠 봉의 매수 비중: 바이낸스는 봉의 시장가 매수량(tb ÷ 거래량), 다른 거래소는 바이낸스 같은 종목(가격 5% 안)의 같은 봉 → {share, src} | null(델타 없음) */
async function deltaOf(info, bar, tf) {
  if (info.id.startsWith("bn:")) return bar.tb != null && bar.v > 0 ? { share: bar.tb / bar.v, src: "바이낸스" } : null;
  const span = TF_SEC[tf];
  const f = await resolveFlow(info, { t: bar.t, sec: span, c: bar.c }).catch(() => null);
  if (!f?.sym) return null;
  const rows = await BN.klines(f.sym, tf, { endSec: bar.t + span - 1, limit: 2, flow: true }).catch(() => []);
  const x = rows.find((r) => r.t === bar.t);
  return x && x.v > 0 ? { share: x.tb / x.v, src: `바이낸스 ${f.sym}` } : null;
}

/**
 * 🧩 조합 한 종목: 4시간봉 → 🧭 (끝난 봉) · 이평 단계 (📈 창과 같음) → 15분 박스 (없으면 5분) → 띠 봉(마지막 끝난 봉)의 같은 시각 거래량 · 매수 비중 → comboJudge.
 * "모두"인데 🧭가 안 맞으면 15·5분은 안 받는다 (빨리 끝내려고)
 * @returns {hit, judge, dir, sw, ma, tf, st(boxState), spot, bar, vol, delta, thin, rr, atr, close, tradfi, weekend, no5(5분도 박스 없음), skip}
 */
async function comboOne(info, data, o, T) {
  const c = o.combo;
  const tradfi = await data.tradfiPerp(info).catch(() => false);
  const kind = tradfi ? "tradfi" : "coin";
  const r = { hit: false, judge: null, dir: null, sw: null, ma: null, tf: null, st: null, spot: null, bar: null, vol: null, delta: null, thin: false, rr: null, atr: null, close: null, tradfi, weekend: null, no5: false, skip: null };
  const b4 = await perpBars(info, data, "4h", COMBO_BARS["4h"]);
  if (b4.length) {
    r.sw = T.swingState(b4, 2, { closed: true });
    r.dir = dirState(r.sw);
    r.ma = T.maState(b4)?.stage ?? null;
    r.close = b4[b4.length - 1].c;
  }
  const low = c.box.on || c.vol.on || c.delta.on || c.counter.on;
  if (c.join !== "any" && c.dir.on && !(r.dir && c.dir.want.includes(r.dir))) r.skip = "dir";
  else if (low) {
    const opt = { minBars: c.box.minBars ?? 20, within: 3 };
    let tf = "15m";
    let bars = await perpBars(info, data, "15m", COMBO_BARS["15m"][kind]);
    let st = boxState(bars, opt);
    let spot = boxSpot(st);
    if (!spot.has) {
      const b5 = await perpBars(info, data, "5m", COMBO_BARS["5m"][kind]);
      const s5 = boxState(b5, opt);
      const p5 = boxSpot(s5);
      if (p5.has) [tf, bars, st, spot] = ["5m", b5, s5, p5];
      else r.no5 = true;
    }
    if (bars.length < 3) throw new Error("봉이 모자라요");
    const L = bars.length - 2; // 띠 봉 = 마지막 끝난 봉 (boxState가 띠를 정한 봉)
    const bar = bars[L];
    r.tf = tf;
    r.st = st;
    r.spot = spot;
    r.bar = { t: bar.t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v };
    r.close = bars[bars.length - 1].c;
    // 📊 같은 시각 평균: 주식·원자재 선물은 평일 봉끼리 (주말 거래가 있으면 조용한 주말이 평균을 끌어내리고, 없으면 원래 주말 봉이 없다)
    r.weekend = tradfi ? C.weekendTraded(bars) : null;
    r.vol = C.sameTimeAt(bars, L, { n: VOL_N, min: VOL_MIN, weekdayOnly: tradfi });
    r.delta = await deltaOf(info, bar, tf);
    const stock = tradfi ? await data.linkedStock?.(info).catch(() => null) : null;
    r.thin = thinTime(thinKindOf(info.id, stock), bar.t);
    if (st?.box) {
      r.atr = C.atr(bars, 14)[L] ?? null;
      r.rr = boxRR(st.box, bar.c, r.atr, { stopAtr: 0.2, r: o.fees });
    }
  }
  r.judge = comboJudge({ dir: r.dir, box: r.spot, vol: r.vol, delta: r.delta, bar: r.bar }, c);
  r.hit = r.judge.hit && !r.judge.counter?.out;
  return r;
}

/** 24시간 종목의 봉: 바이낸스는 받아서(bnBars, 분할 맞춤), 다른 거래소는 차트처럼 저장소에서 */
async function perpBars(info, data, tf, need) {
  if (info.id.startsWith("bn:")) return data.adjustPerpBars(info, tf, await bnBars(info.id.slice(3), tf, need));
  await data.ensure(info, tf).catch(() => {});
  return (await loadSeries(info, tf)).bars;
}

/**
 * 🔁 순환매 한 종목 (0.61.0): 일봉 499개(장세 EMA200) 한 번 + 고른 봉마다 499개 → cycleState → cycleMerge.
 * 일봉을 못 받으면 장세는 모름 (row.warn). 바이낸스는 bnBars (워뇨띠·조합과 같은 캐시 · 분할 맞춤), 다른 거래소는 차트처럼 저장소에서
 */
async function cycOne(info, data, { tfs, kinds, within, want }, row) {
  let daily = [];
  try {
    daily = await perpBars(info, data, "1D", CYC_BARS);
  } catch (e) {
    row.warn = `일봉 못 받음 (${String(e?.message ?? e)}) · 장세는 모름`;
  }
  const byTf = {};
  for (const tf of tfs) {
    const bars = await perpBars(info, data, tf, CYC_BARS);
    byTf[tf] = bars.length ? cycleState(bars, daily, { span: TF_SEC[tf], kinds, within, want, now: Date.now() / 1000 }) : null;
  }
  if (!Object.values(byTf).some(Boolean)) throw new Error("봉이 모자라요 (100개 넘게 필요)");
  return cycleMerge(byTf);
}

/** 🎢 워뇨띠 한 종목: 1시간봉(4·24시간 '평소' · 따라 숏 ATR) 한 번 + 고른 봉마다 wonyState → wonyMerge. 1시간봉을 못 받으면 1시간 기준만 (row.warn) */
async function wonyOne(info, data, { tfs, wins, within }, row) {
  let h1 = null;
  try {
    h1 = await perpBars(info, data, "1h", WONY_BARS["1h"]);
  } catch (e) {
    row.warn = `1시간봉 못 받음 (${String(e?.message ?? e)}) · 4·24시간 기준과 따라 숏은 빠져요`;
  }
  const byTf = {};
  for (const tf of tfs) {
    const bars = await perpBars(info, data, tf, WONY_BARS[tf]);
    byTf[tf] = bars.length ? wonyState(bars, { span: TF_SEC[tf], wins, within, h1, now: Date.now() / 1000 }) : null;
  }
  if (!Object.values(byTf).some(Boolean)) throw new Error("봉이 모자라요 (하루치 넘게 필요)");
  return wonyMerge(byTf);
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
