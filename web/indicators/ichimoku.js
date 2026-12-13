// 일목균형표 (0.64.0): 다섯 선 + 양운 · 음운 + 매매 규칙. 순수 함수 (시험 있음)
// 규칙: docs/회의/2026-12-13_2351_일목균형표.md §1 · §4 (그 메모가 정답). 채점: tools/research/2026-12-ichimoku/ (RULES.md · score.mjs가 이 파일을 그대로 쓴다)
// 원칙: 끝난 봉만 보고 미래 봉을 안 본다 (봉 i의 상태 · 신호 · 정리는 봉 i까지만). 주문은 내지 않는다.
import * as C from "./calc.js";

/**
 * 기본값 (트레이딩뷰 기본 일목 + 메모 §4의 숫자). 결과를 보고 바꾸지 않는다.
 * flat = 붙음 (|전환 − 기준| < flat × ATR) · look = 후행스팬 자리에서 볼 봉 수 · thin/thick = 구름 두께 (÷ ATR, 표시만)
 * wick = 꼬리 ≥ 몸통 × wick · wickR = 꼬리 ≥ 봉 길이 × wickR · doji = 몸통 ≤ 봉 길이 × doji · fee = 테이커 (채점)
 */
export const ICHI_DEF = { conv: 9, base: 26, spanB: 52, disp: 26, atr: 14, flat: 0.1, look: 5, thin: 0.5, thick: 1.5, wick: 2, wickR: 0.5, doji: 0.1, fee: 0.0005 };

/** n봉 (최고 + 최저) ÷ 2 — 전환선 · 기준선 · 선행스팬 B 재료 (cloudboard.js mids와 같은 계산) */
export function midline(bars, n) {
  const out = new Array(bars.length).fill(null);
  for (let i = n - 1; i < bars.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = i - n + 1; k <= i; k++) {
      if (bars[k].h > hi) hi = bars[k].h;
      if (bars[k].l < lo) lo = bars[k].l;
    }
    out[i] = (hi + lo) / 2;
  }
  return out;
}

/**
 * 선 (순수): conv 전환 · base 기준 · a/b = 봉 i에서 계산한 선행스팬 A/B 재료 · ca/cb = 봉 i 자리에 그려지는 구름 (= 봉 i − sh에서 계산한 값)
 * sh = disp − 1 (26칸 앞 = 25봉 뒤 자리). fa/fb = 마지막 봉 뒤 sh칸의 미래 구름 (k번째 = a[n − sh + k]). 후행스팬은 종가를 봉 i − sh 자리에.
 */
export function ichiLines(bars, o = ICHI_DEF) {
  const n = bars.length;
  const conv = midline(bars, o.conv);
  const base = midline(bars, o.base);
  const sb = midline(bars, o.spanB);
  const a = conv.map((x, i) => (x != null && base[i] != null ? (x + base[i]) / 2 : null));
  const sh = o.disp - 1;
  const ca = new Array(n).fill(null);
  const cb = new Array(n).fill(null);
  for (let i = sh; i < n; i++) {
    ca[i] = a[i - sh];
    cb[i] = sb[i - sh];
  }
  const fa = [];
  const fb = [];
  for (let k = 0; k < sh; k++) {
    const j = n - sh + k;
    fa.push(j >= 0 ? a[j] : null);
    fb.push(j >= 0 ? sb[j] : null);
  }
  return { conv, base, a, b: sb, ca, cb, fa, fb, sh };
}

/**
 * 끝부분만 다시 (실시간 틱 · 봉 하나 늘었을 때): L은 봉 from 앞까지 맞는 값 (bars.length가 늘었으면 늘린다). 고친 L을 돌려준다.
 * 결과는 ichiLines(bars)와 같다 (시험)
 */
export function ichiLinesTail(bars, L, from, o = ICHI_DEF) {
  const n = bars.length;
  const sh = L.sh;
  const mid = (i, len) => {
    if (i < len - 1) return null;
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = i - len + 1; k <= i; k++) {
      if (bars[k].h > hi) hi = bars[k].h;
      if (bars[k].l < lo) lo = bars[k].l;
    }
    return (hi + lo) / 2;
  };
  for (const k of ["conv", "base", "a", "b", "ca", "cb"]) while (L[k].length < n) L[k].push(null);
  for (let i = Math.max(0, from); i < n; i++) {
    L.conv[i] = mid(i, o.conv);
    L.base[i] = mid(i, o.base);
    L.b[i] = mid(i, o.spanB);
    L.a[i] = L.conv[i] != null && L.base[i] != null ? (L.conv[i] + L.base[i]) / 2 : null;
    L.ca[i] = i >= sh ? L.a[i - sh] : null;
    L.cb[i] = i >= sh ? L.b[i - sh] : null;
  }
  for (let k = 0; k < sh; k++) {
    const j = n - sh + k;
    L.fa[k] = j >= 0 ? L.a[j] : null;
    L.fb[k] = j >= 0 ? L.b[j] : null;
  }
  return L;
}

/**
 * 봉 i의 상태 (순수, 봉 i까지만): null = 값이 모자람
 * tk: "up" 호전 · "down" 역전 · "flat" 붙음 / pos: "above" · "in" · "below" (봉 i 자리 구름) / color: "yang" (A ≥ B) · "yin"
 * thick: "thin" · "mid" · "thick" / lag (중장기): "up" 위로 열림 · "down" 아래로 열림 · "wall" 벽 / lagC (단타): "up" · "down" · "wall" (그 자리 캔들 위 · 아래)
 * narrow: 종가가 두 선 사이이고 두 선 간격이 3봉 연속 줄어듦 (쉼, 표시만)
 */
export function stateAt(bars, L, atr, i, o = ICHI_DEF) {
  const j = i - L.sh;
  if (i < 0 || j < 0 || i >= bars.length) return null;
  const conv = L.conv[i];
  const base = L.base[i];
  const A = L.ca[i];
  const B = L.cb[i];
  const Aj = L.ca[j];
  const Bj = L.cb[j];
  const at = atr[i];
  if (conv == null || base == null || A == null || B == null || Aj == null || Bj == null || !(at > 0)) return null;
  const c = bars[i].c;
  const gap = conv - base;
  const tk = Math.abs(gap) < o.flat * at ? "flat" : gap > 0 ? "up" : "down";
  const pos = c > Math.max(A, B) ? "above" : c < Math.min(A, B) ? "below" : "in";
  const tw = Math.abs(A - B) / at;
  let hi = -Infinity;
  let lo = Infinity;
  for (let k = j; k < j + o.look && k <= i; k++) {
    if (bars[k].h > hi) hi = bars[k].h;
    if (bars[k].l < lo) lo = bars[k].l;
  }
  const lag = c > hi && c > Math.max(Aj, Bj) ? "up" : c < lo && c < Math.min(Aj, Bj) ? "down" : "wall";
  const lagC = c > bars[j].h ? "up" : c < bars[j].l ? "down" : "wall";
  let narrow = c > Math.min(conv, base) && c < Math.max(conv, base);
  for (let k = 0; narrow && k < 3; k++) {
    const g0 = L.conv[i - k] != null && L.base[i - k] != null ? Math.abs(L.conv[i - k] - L.base[i - k]) : null;
    const g1 = L.conv[i - k - 1] != null && L.base[i - k - 1] != null ? Math.abs(L.conv[i - k - 1] - L.base[i - k - 1]) : null;
    if (g0 == null || g1 == null || !(g0 < g1)) narrow = false;
  }
  return { i, c, conv, base, A, B, atr: at, tk, pos, color: A >= B ? "yang" : "yin", thick: tw < o.thin ? "thin" : tw > o.thick ? "thick" : "mid", tw, lag, lagC, narrow };
}

/** 모든 봉의 상태 (순수) */
export function states(bars, L, atr, o = ICHI_DEF, from = 0) {
  const out = new Array(bars.length).fill(null);
  for (let i = Math.max(0, from); i < bars.length; i++) out[i] = stateAt(bars, L, atr, i, o);
  return out;
}

/** 방식: "mid" 중장기 (1시간봉 이상) · "short" 단타 (1시간봉 미만). auto면 봉 길이(초)로 */
export const modeOf = (mode, span) => (mode === "mid" || mode === "short" ? mode : span >= 3600 ? "mid" : "short");

/** 신호 조건 (상태 하나): 중장기 = 호전 + 구름 위 + 후행스팬 위로 열림 (숏 거울), 단타 = 호전 + 후행스팬이 그 자리 캔들 위 (숏 거울) */
export function condOf(st, d, mode) {
  if (!st) return false;
  const tk = d > 0 ? "up" : "down";
  if (mode === "mid") return st.tk === tk && st.pos === (d > 0 ? "above" : "below") && st.lag === tk;
  return st.tk === tk && st.lagC === tk;
}
/** 비교 (B) 그냥 추세대로: 중장기 = 구름 위(아래)만, 단타 = 호전(역전)만 */
export function trendCondOf(st, d, mode) {
  if (!st) return false;
  if (mode === "mid") return st.pos === (d > 0 ? "above" : "below");
  return st.tk === (d > 0 ? "up" : "down");
}

/**
 * 신호 찾기 (순수): 봉 i에서 조건이 모두 맞고 봉 i − 1에서는 하나라도 아님 (상태 없음도 아님). 신호마다 한 판 (겹쳐도 됨)
 * @param sts states() 결과 · cond = condOf (비교 B는 trendCondOf) · sides = [1, −1] 중 고른 것
 * @returns [{i, d, mode}]
 */
export function findSignals(sts, { mode, sides = [1, -1], from = 1, upto = sts.length - 1, cond = condOf } = {}) {
  const out = [];
  for (let i = Math.max(1, from); i <= upto && i < sts.length; i++) {
    for (const d of sides) if (cond(sts[i], d, mode) && !cond(sts[i - 1], d, mode)) out.push({ i, d, mode });
  }
  return out;
}

/** 경고 캔들 (롱 정리용, 숏은 거울): 윗꼬리 · 도지 · 장악형 음봉 → 이름 또는 null */
export function warnCandle(bars, j, d, o = ICHI_DEF) {
  const b = bars[j];
  const body = Math.abs(b.c - b.o);
  const range = b.h - b.l;
  const upW = b.h - Math.max(b.o, b.c);
  const loW = Math.min(b.o, b.c) - b.l;
  const w = d > 0 ? upW : loW;
  if (w >= o.wick * body && w >= o.wickR * range) return d > 0 ? "윗꼬리" : "아랫꼬리";
  if (body <= o.doji * range) return "도지";
  const p = bars[j - 1];
  if (p) {
    if (d > 0 && b.c < b.o && p.c > p.o && b.o >= p.c && b.c <= p.o) return "장악형 음봉";
    if (d < 0 && b.c > b.o && p.c < p.o && b.o <= p.c && b.c >= p.o) return "장악형 양봉";
  }
  return null;
}

/**
 * 한 판 진행 (순수): 봉 i 종가 진입, 봉 i + 1부터 종가로 정리. upto까지 안 끝나면 end = null (진행 중)
 * 중장기: 경고 캔들 1/3 (한 번) · 전환선 넘어 마감 1/3 (한 번) · 기준선 넘어 마감 = 남은 것 전부. 한 봉에 여럿이면 몫을 모두 그 종가에
 * 단타: 전환선 넘어 마감 = 전부. "넘어 마감" = 롱은 종가 < 선, 숏은 종가 > 선
 * @returns {i, d, mode, e(진입가), exits:[{j, w, px, why}], left(남은 몫), end, gross, net (%), stop(지금 손절선: 중장기 기준선 · 단타 전환선)}
 */
export function runTrade(bars, L, i, d, mode, { upto = bars.length - 1, o = ICHI_DEF } = {}) {
  const e = bars[i].c;
  const exits = [];
  let left = 1;
  let candle = false;
  let conv = false;
  let end = null;
  const last = Math.min(upto, bars.length - 1);
  const past = (c, line) => line != null && (d > 0 ? c < line : c > line);
  for (let j = i + 1; j <= last && left > 1e-9; j++) {
    const c = bars[j].c;
    if (mode === "short") {
      if (past(c, L.conv[j])) {
        exits.push({ j, w: left, px: c, why: "전환선" });
        left = 0;
      }
    } else {
      let w = 0;
      const why = [];
      if (past(c, L.base[j])) {
        w = left;
        why.push("기준선");
      } else {
        const wc = !candle ? warnCandle(bars, j, d, o) : null;
        if (wc) {
          candle = true;
          w += 1 / 3;
          why.push(wc);
        }
        if (!conv && past(c, L.conv[j])) {
          conv = true;
          w += 1 / 3;
          why.push("전환선");
        }
        w = Math.min(w, left);
      }
      if (w > 0) {
        exits.push({ j, w, px: c, why: why.join(" · ") });
        left -= w;
      }
    }
    if (left <= 1e-9) {
      left = 0;
      end = j;
    }
  }
  let gross = 0;
  let fees = o.fee;
  for (const x of exits) {
    gross += x.w * d * ((x.px - e) / e);
    fees += o.fee * x.w * (x.px / e);
  }
  const stopLine = mode === "short" ? L.conv : L.base;
  return { i, d, mode, e, exits, left, end, gross: gross * 100, net: (gross - fees) * 100, stop: stopLine[Math.min(last, bars.length - 1)] ?? null, candle, conv };
}

/** 성적 (순수): 끝난 판만 → {n, mean(net %), win(%), worst, sum} */
export function tradeStats(runs) {
  const done = runs.filter((r) => r.end != null);
  const n = done.length;
  if (!n) return { n: 0, mean: null, win: null, worst: null, sum: 0 };
  const xs = done.map((r) => r.net);
  const sum = xs.reduce((s, x) => s + x, 0);
  return { n, mean: sum / n, win: (xs.filter((x) => x > 0).length / n) * 100, worst: Math.min(...xs), sum };
}

/**
 * N파 목표 (표시만, 규칙에 안 넣음): 피벗 2/2 (C.pivots, 봉 i까지 확정된 것만). 롱 = 직전 저점 → 고점 폭을 이번 저점에 더한 가격 (저 → 고 → 저 순서).
 * 숏 = 직전 고점 → 저점 폭을 이번 고점에서 뺀 가격 (고 → 저 → 고). 없으면 null
 */
export function nWave(bars, i, d, piv = null) {
  const P = piv ?? { hi: C.pivots(bars.map((b) => b.h), 2, 2).hi, lo: C.pivots(bars.map((b) => b.l), 2, 2).lo };
  const ok = (p) => p + 2 <= i;
  const hs = P.hi.filter(ok);
  const ls = P.lo.filter(ok);
  if (d > 0) {
    const l2 = ls[ls.length - 1];
    if (l2 == null) return null;
    const h1 = [...hs].reverse().find((p) => p < l2);
    if (h1 == null) return null;
    const l1 = [...ls].reverse().find((p) => p < h1);
    if (l1 == null) return null;
    return { target: bars[l2].l + (bars[h1].h - bars[l1].l), from: l2, pts: [l1, h1, l2] };
  }
  const h2 = hs[hs.length - 1];
  if (h2 == null) return null;
  const l1 = [...ls].reverse().find((p) => p < h2);
  if (l1 == null) return null;
  const h1 = [...hs].reverse().find((p) => p < l1);
  if (h1 == null) return null;
  return { target: bars[h2].h - (bars[h1].h - bars[l1].l), from: h2, pts: [h1, l1, h2] };
}

/** 한 번에 (순수): 선 · ATR · 상태 */
export function ichiAll(bars, o = ICHI_DEF) {
  const L = ichiLines(bars, o);
  const atr = C.atr(bars, o.atr);
  return { L, atr, sts: states(bars, L, atr, o) };
}
