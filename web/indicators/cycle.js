// 🔁 순환매 세트 (0.61.0): 장세 (일봉 EMA50·200) · 구름 (EMA 7·20·60·100·200) · 과열 뒤 첫 반대색 봉 진입 · 3분할 순환매 연습. 순수 함수 (시험 있음)
// 규칙: docs/회의/2026-12-09_0204_순환매세트.md (그 메모가 정답). 사용 설명: docs/순환매세트_사용설명서.md
// 원칙: 끝난 봉만 쓰고 미래 봉을 안 본다. 주문은 내지 않는다. 돈 버는 신호가 아니라 연습판이다 (실험기록 §4: 수수료 빼면 대부분 마이너스)
// 그리기는 guides.js (cycleset), 🔎 검색은 core/scan.js (cycleState), 채점은 tools/research/2026-12-cycle-set/ — 셋 다 이 파일의 함수를 쓴다
import * as C from "./calc.js";

/** 기본값: 준비 (RSI 30·70 · 거래량 평소의 2배 · 24봉 3 ATR) · 진입 대기 6봉 · 큰 표시 · 3분할 (② −1 ATR · ③ −2 ATR · 손절 −3.5 ATR · 익절 평단 + 0.5 ATR · 100봉) */
export const CY_DEF = { rsiLo: 30, rsiHi: 70, vol: 2, r24: 3, wait: 6, bigRsiLo: 25, bigRsiHi: 80, bigVolL: 3, bigVolS: 2.5, bigR24: 5, bigLook: 100, add1: 1, add2: 2, sl: 3.5, tp: 0.5, hold: 100 };
/** 구름 EMA 길이 (차트 종가) */
export const CLOUD_LENS = [7, 20, 60, 100, 200];
/** 신호 이름 (화면 · 기록 이름표) */
export const CY_NAME = { prepL: "롱 준비", prepS: "숏 준비", inL: "롱 진입", inS: "숏 진입", pull: "눌림 롱", pop: "반등 숏" };
/** 계획선 · ⏩ · 📝이 있는 신호 (준비는 표시만) */
export const ENTRY_KINDS = ["inL", "inS", "pull", "pop"];
/** 장세 이름 (null = 모름: 일봉 200개 미만) */
export const REGIME_NAME = { bull: "강세", bear: "약세", turn: "전환" };
export const regimeName = (r) => REGIME_NAME[r] ?? "모름";
const DAY = 86400;
/** UTC 날짜 (그날 0시) — 24시간 종목의 일봉 시각과 같은 값 */
export const utcDay = (t) => Math.floor(t / DAY) * DAY;

/**
 * 평소 거래량 (순수): 지금 봉을 뺀 앞 20봉 거래량 평균 (v[i−20] … v[i−1]). i < 20이면 있는 만큼, i = 0이면 v[0].
 * 거래량이 없는 봉(v 없음)은 0으로 센다. @returns 봉마다 평균
 */
export function volMa20(bars) {
  const n = bars.length;
  const out = new Array(n).fill(null);
  const v = (i) => Number(bars[i].v) || 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (i === 0) out[0] = v(0);
    else out[i] = sum / Math.min(20, i);
    sum += v(i);
    if (i >= 20) sum -= v(i - 20);
  }
  return out;
}
/** 거래량이 있는 종목인가 (없으면 준비 · 진입 · 큰 표시를 안 센다) */
export const hasVolume = (bars) => bars.some((b) => Number(b.v) > 0);

/**
 * 구름 (순수): 차트 종가의 EMA 7·20·60·100·200 + 봉마다 배열.
 * 정배열 "up" = e7 > e20 > e60 > e100 > e200 (모두 엄격), 역배열 "down" = 반대 순서, 그 밖 "mixed", 선이 아직 없으면 null
 */
export function cloudSeries(bars) {
  const c = bars.map((b) => b.c);
  const [e7, e20, e60, e100, e200] = CLOUD_LENS.map((n) => C.ema(c, n));
  const order = bars.map((_, i) => {
    const a = [e7[i], e20[i], e60[i], e100[i], e200[i]];
    if (a.some((x) => x == null)) return null;
    let up = true;
    let dn = true;
    for (let k = 1; k < 5; k++) {
      if (!(a[k - 1] > a[k])) up = false;
      if (!(a[k - 1] < a[k])) dn = false;
    }
    return up ? "up" : dn ? "down" : "mixed";
  });
  return { e7, e20, e60, e100, e200, order };
}
export const CLOUD_NAME = { up: "정배열", down: "역배열", mixed: "꼬임" };

/**
 * 장세 (순수): 일봉마다 그 일봉 종가 · EMA50 · EMA200으로.
 * 강세 = 종가 > EMA200 이고 EMA50 > EMA200 · 약세 = 종가 < EMA200 이고 EMA50 < EMA200 · 그 밖 = 전환 · EMA200이 아직 없으면(일봉 200개 미만) null(모름)
 */
export function regimeSeries(daily) {
  const c = daily.map((b) => b.c);
  const e50 = C.ema(c, 50);
  const e200 = C.ema(c, 200);
  return daily.map((b, j) => {
    if (e200[j] == null || e50[j] == null) return null;
    if (b.c > e200[j] && e50[j] > e200[j]) return "bull";
    if (b.c < e200[j] && e50[j] < e200[j]) return "bear";
    return "turn";
  });
}

/**
 * 차트 봉마다 쓸 일봉 번호 (순수): 그 봉의 날짜보다 앞의 마지막 일봉 = 전날까지 끝난 일봉 (오늘 아직 안 끝난 일봉은 안 쓴다, 리플레이도 같다).
 * key(t) = 봉 시각 → 일봉 시각과 비교할 날짜 값 (기본 UTC 날짜. 주식은 cell ctx.htfKeyOf("1D")). 일봉 차트는 key = 그대로 → 봉 i에 i−1 일봉.
 * @returns Int32Array (없으면 −1)
 */
export function dailyIdx(bars, daily, key = utcDay) {
  const out = new Int32Array(bars.length).fill(-1);
  let j = -1;
  for (let i = 0; i < bars.length; i++) {
    const k = key(bars[i].t);
    while (j + 1 < daily.length && daily[j + 1].t < k) j++;
    out[i] = j;
  }
  return out;
}
/** 시각 t에 쓸 일봉 장세 → {regime, j(쓴 일봉 번호, −1 = 없음), count(그때까지 일봉 수)} */
export function regimeAt(t, daily, regs, key = utcDay) {
  const k = key(t);
  let lo = 0;
  let hi = daily.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (daily[mid].t < k) lo = mid + 1;
    else hi = mid;
  }
  const j = lo - 1;
  return { regime: j >= 0 ? regs[j] ?? null : null, j, count: j + 1 };
}

/** 자동 표 (사용설명서 표): 신호 × 장세 → 켜짐 · 흐리게. 표에 없는 칸 (전환 · 모름, 숏 진입 전부) = 켜짐 */
export const CY_AUTO = {
  inL: { bull: "on", bear: "dim" },
  inS: { bull: "on", bear: "on" },
  pull: { bull: "on", bear: "dim" },
  pop: { bull: "dim", bear: "on" },
};
/**
 * 신호 상태 (순수): mode = "auto"(장세 따라) · "on"(늘 켜기) · "off"(끄기).
 * 진입 · 눌림 · 반등 → "on"(진하게 · 계획선 · ⏩ · 📝 · 딱지) · "dim"(흐리게만) · "off"(안 그림). 준비(prepL · prepS) → "show" · "off"
 */
export function stateOf(kind, regime, mode = "auto") {
  if (mode === "off") return "off";
  if (kind === "prepL" || kind === "prepS") return "show";
  if (mode === "on") return "on";
  return CY_AUTO[kind]?.[regime] ?? "on";
}

/**
 * 신호 찾기 (순수, 끝난 봉만 넘길 것 — upto까지). 모든 값은 i번 봉까지로만 정한다.
 * - 롱 준비: RSI14 < 30 · 거래량 평소의 2배 초과 · 24봉 쏠림 (c[i] − c[i−24]) ÷ ATR14 < −3 (숏 준비는 반대). 부등호는 모두 엄격
 * - 큰 롱 준비: 준비 + 저가가 최근 100봉(i 포함) 최저 · RSI < 25 · 거래량 ≥ 3배 · 쏠림 ≤ −5 (숏: 100봉 최고 · > 80 · ≥ 2.5배 · ≥ +5). i < 100이면 없음
 * - 롱 진입: 롱 준비 뒤 6봉 안의 첫 양봉 (준비 봉 자신은 아님, 준비 한 번에 한 번, 준비가 또 뜨면 마지막 준비부터). 숏은 첫 음봉
 * - 눌림 롱: 정배열 · 저가 ≤ EMA20 · 앞 봉 저가 > 앞 봉 EMA20 / 반등 숏: 역배열 · 고가 ≥ EMA20 · 앞 봉 고가 < 앞 봉 EMA20
 * 거래량이 없는 종목은 준비 · 진입 · 큰 표시가 없다. from = 내놓기 시작할 봉 (진입의 마지막 준비를 맞추려고 from − 7부터 돈다)
 * @param o {atr, rsi, vma(volMa20), cloud(cloudSeries, 눌림·반등), from, upto, opt}
 * @returns [{i, t, kind, side(+1 롱 · −1 숏), big, prep(진입의 준비 봉)}]
 */
export function findCycleSignals(bars, { atr = null, rsi = null, vma = null, cloud = null, from = 0, upto = bars.length - 1, opt = {} } = {}) {
  const o = { ...CY_DEF, ...opt };
  const n = Math.min(bars.length - 1, upto);
  const out = [];
  if (n < 1) return out;
  atr ??= C.atr(bars, 14);
  rsi ??= C.rsi(bars, 14);
  const vol = hasVolume(bars);
  if (vol) vma ??= volMa20(bars);
  const e20 = cloud?.e20;
  const ord = cloud?.order;
  let lastL = -Infinity;
  let usedL = -Infinity;
  let bigLastL = false;
  let lastS = -Infinity;
  let usedS = -Infinity;
  let bigLastS = false;
  const lowest = (i) => {
    const lo = bars[i].l;
    for (let k = i - o.bigLook + 1; k < i; k++) if (bars[k].l < lo) return false;
    return true;
  };
  const highest = (i) => {
    const hi = bars[i].h;
    for (let k = i - o.bigLook + 1; k < i; k++) if (bars[k].h > hi) return false;
    return true;
  };
  for (let i = Math.max(0, from - (o.wait + 1)); i <= n; i++) {
    const b = bars[i];
    const keep = i >= from;
    let pL = false;
    let pS = false;
    let bL = false;
    let bS = false;
    if (vol && i >= 24 && atr[i] > 0 && rsi[i] != null && vma[i] > 0) {
      const vx = (Number(b.v) || 0) / vma[i];
      const r24 = (b.c - bars[i - 24].c) / atr[i];
      pL = rsi[i] < o.rsiLo && vx > o.vol && r24 < -o.r24;
      pS = rsi[i] > o.rsiHi && vx > o.vol && r24 > o.r24;
      if (pL && i >= o.bigLook) bL = rsi[i] < o.bigRsiLo && vx >= o.bigVolL && r24 <= -o.bigR24 && lowest(i);
      if (pS && i >= o.bigLook) bS = rsi[i] > o.bigRsiHi && vx >= o.bigVolS && r24 >= o.bigR24 && highest(i);
    }
    if (pL) {
      lastL = i;
      bigLastL = bL;
      if (keep) out.push({ i, t: b.t, kind: "prepL", side: 1, big: bL });
    } else if (i - lastL <= o.wait && lastL > usedL && b.c > b.o) {
      usedL = lastL;
      if (keep) out.push({ i, t: b.t, kind: "inL", side: 1, big: bigLastL, prep: lastL });
    }
    if (pS) {
      lastS = i;
      bigLastS = bS;
      if (keep) out.push({ i, t: b.t, kind: "prepS", side: -1, big: bS });
    } else if (i - lastS <= o.wait && lastS > usedS && b.c < b.o) {
      usedS = lastS;
      if (keep) out.push({ i, t: b.t, kind: "inS", side: -1, big: bigLastS, prep: lastS });
    }
    if (keep && e20 && ord && i >= 1 && e20[i] != null && e20[i - 1] != null) {
      if (ord[i] === "up" && b.l <= e20[i] && bars[i - 1].l > e20[i - 1]) out.push({ i, t: b.t, kind: "pull", side: 1, big: false });
      if (ord[i] === "down" && b.h >= e20[i] && bars[i - 1].h < e20[i - 1]) out.push({ i, t: b.t, kind: "pop", side: -1, big: false });
    }
  }
  return out;
}

/**
 * 3분할 계획 (순수): 신호 봉 i, A = ATR14[i], e0 = 종가, d = +1(롱) · −1(숏).
 * ① e0 · ② e0 − d·1·A · ③ e0 − d·2·A (같은 크기) · 손절 e0 − d·3.5·A (전부) · 익절 = 찬 칸 평단 + d·0.5·A · 100봉이면 그 봉 종가에 정리
 * @returns null(ATR 없음) | {i, d, A, e0, adds: [②, ③], stop, tp0(①만 찼을 때 익절), tpDist}
 */
export function cyclePlan(bars, sig, atr, opt = {}) {
  const o = { ...CY_DEF, ...opt };
  const A = atr[sig.i];
  if (!(A > 0)) return null;
  const d = sig.side > 0 ? 1 : -1;
  const e0 = bars[sig.i].c;
  return { i: sig.i, d, A, e0, adds: [e0 - d * o.add1 * A, e0 - d * o.add2 * A], stop: e0 - d * o.sl * A, tp0: e0 + d * o.tp * A, tpDist: o.tp * A, hold: o.hold };
}

/**
 * 계획 따라가기 (순수, 채점과 똑같은 순서). 봉마다: 봉 시작 때 평단으로 익절선 → 다음 칸에 닿으면 채움(여러 칸 가능) → 손절 → (칸을 안 채운 봉만) 익절.
 * 같은 봉에 손절 · 익절이 다 닿으면 손절. hold봉이 지나면 그 봉 종가. upto = 볼 마지막 봉 (끝난 봉) — 그때까지 안 끝났으면 진행 중.
 * 결과는 ATR 단위로 찬 칸마다 더한다 (수수료 빼기 전).
 * @returns {res(끝난 것만), fills(가격), at(채운 봉), end(끝난 봉 | null), why: "tp"|"sl"|"time"|null, avg, tp(지금 익절선), stage(찬 칸 수)}
 */
export function runCycle(bars, plan, upto = bars.length - 1) {
  const { i, d, A, e0, adds, stop, tpDist, hold } = plan;
  const fills = [e0];
  const at = [i];
  const avgOf = () => fills.reduce((s, x) => s + x, 0) / fills.length;
  const sum = (px) => fills.reduce((s, f) => s + (d * (px - f)) / A, 0);
  const last = Math.min(upto, i + hold, bars.length - 1);
  for (let j = i + 1; j <= last; j++) {
    const b = bars[j];
    const tgt0 = avgOf() + d * tpDist;
    let added = false;
    while (fills.length < 3) {
      const p = adds[fills.length - 1];
      if (d > 0 ? b.l <= p : b.h >= p) {
        fills.push(p);
        at.push(j);
        added = true;
      } else break;
    }
    if (d > 0 ? b.l <= stop : b.h >= stop) return { res: sum(stop), fills, at, end: j, why: "sl", avg: avgOf(), tp: tgt0, stage: fills.length };
    if (!added && (d > 0 ? b.h >= tgt0 : b.l <= tgt0)) return { res: sum(tgt0), fills, at, end: j, why: "tp", avg: avgOf(), tp: tgt0, stage: fills.length };
    if (j === i + hold) return { res: sum(b.c), fills, at, end: j, why: "time", avg: avgOf(), tp: tgt0, stage: fills.length };
  }
  const avg = avgOf();
  return { res: null, fills, at, end: null, why: null, avg, tp: avg + d * tpDist, stage: fills.length };
}

/**
 * 신호들의 계획 (순수): 같은 종류 신호는 앞 계획이 끝난 봉까지 새로 세지 않는다 (busy — 진행 중이면 그 뒤 같은 종류는 모두 쉼).
 * 넘긴 신호만 본다 (차트 = 켜짐 신호, 채점 = 모든 신호). → [{sig, plan, run}] (ATR이 없는 신호는 뺀다)
 */
export function cyclePlans(bars, sigs, atr, { upto = bars.length - 1, opt = {} } = {}) {
  const out = [];
  const busy = {}; // kind → 끝난 봉 (진행 중 = Infinity)
  for (const s of sigs) {
    if (s.i <= (busy[s.kind] ?? -Infinity)) continue;
    const plan = cyclePlan(bars, s, atr, opt);
    if (!plan) continue;
    const run = runCycle(bars, plan, upto);
    busy[s.kind] = run.end ?? Infinity;
    out.push({ sig: s, plan, run });
  }
  return out;
}

/** 성적 (순수): 끝난 계획만 (진행 중은 뺀다) → {n, avg(ATR), win(%), big(−3 ATR 아래로 크게 잃은 수)} */
export function cycleStats(runs) {
  const done = runs.filter((r) => r && r.end != null && r.res != null);
  const n = done.length;
  const sum = done.reduce((s, r) => s + r.res, 0);
  return { n, avg: n ? sum / n : null, win: n ? (done.filter((r) => r.res > 0).length / n) * 100 : null, big: done.filter((r) => r.res < -3).length };
}

/** 계단 배수 (단위 u의 배수, 중심에서 위아래) */
export const STAIR_STEPS = [5, 8, 13, 21, 34];
/**
 * 계단 목표선 (순수, 우리가 정한 규칙): 매일 UTC 00:00 (한국 09:00) T에 새로 잡는다.
 * 중심 = [T − 24시간, T) 차트 봉 고가 · 저가의 가운데, 단위 u = T까지 끝난 마지막 1시간봉의 ATR14 ÷ 5, 선 = 중심 ± u × {5, 8, 13, 21, 34}.
 * 그날 첫 봉부터 다음 날 첫 봉 전까지 (마지막 날은 오른쪽 끝까지). h1 = 1시간봉 (1시간봉 차트는 자기 봉), 없으면 [].
 * @returns [{T, from(봉 번호), to(봉 번호 | null), center, u, lines: [{k(±배수), price}]}]
 */
export function stairLevels(bars, h1) {
  if (!h1?.length || bars.length < 2) return [];
  const atr1 = C.atr(h1, 14);
  const out = [];
  let j = -1; // T까지 끝난 마지막 1시간봉
  let a = 0; // 앞 24시간 창의 첫 봉
  for (let i = 1; i < bars.length; i++) {
    const T = utcDay(bars[i].t);
    if (T === utcDay(bars[i - 1].t)) continue;
    // 새 날의 첫 봉 i
    while (a < i && bars[a].t < T - DAY) a++;
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = a; k < i; k++) {
      if (bars[k].t >= T) break;
      hi = Math.max(hi, bars[k].h);
      lo = Math.min(lo, bars[k].l);
    }
    while (j + 1 < h1.length && h1[j + 1].t + 3600 <= T) j++;
    const A = j >= 0 ? atr1[j] : null;
    if (out.length && out[out.length - 1].to == null) out[out.length - 1].to = i;
    if (!(hi >= lo) || !(A > 0)) continue;
    const center = (hi + lo) / 2;
    const u = A / 5;
    const lines = [];
    for (const s of STAIR_STEPS) lines.push({ k: s, price: center + s * u }, { k: -s, price: center - s * u });
    out.push({ T, from: i, to: null, center, u, lines });
  }
  return out;
}

/**
 * 찍은 캔들 목표선 (순수): u = 고가 − 저가. 양봉(종가 ≥ 시가)은 아래로 고가 − u · 2u · 3u · 4.625u (마지막 칸만 1.625배),
 * 음봉은 위로 저가 + u · 2u · 3u · 4.625u. u = 0이면 null
 * @returns null | {dir: "down"|"up", u, levels: [4개]}
 */
export const PICK_STEPS = [1, 2, 3, 4.625];
export function pickLevels(bar) {
  if (!bar) return null;
  const u = bar.h - bar.l;
  if (!(u > 0)) return null;
  const down = bar.c >= bar.o;
  return { dir: down ? "down" : "up", u, levels: PICK_STEPS.map((k) => (down ? bar.h - k * u : bar.l + k * u)) };
}

/**
 * 차트 · 검색이 같이 쓰는 신호 계산 한 벌: ATR · RSI · 평소 거래량 · 구름 + 신호 (끝난 봉 upto까지)
 * @returns {atr, rsi, cloud, sigs}
 */
export function cycleSignalsFor(bars, { upto = bars.length - 1, from = 0, opt = {} } = {}) {
  const atr = C.atr(bars, 14);
  const rsi = C.rsi(bars, 14);
  const cloud = cloudSeries(bars);
  const sigs = findCycleSignals(bars, { atr, rsi, cloud, from, upto, opt });
  return { atr, rsi, cloud, sigs };
}
