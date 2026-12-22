// 삼선전환 · 렌코 · 카기 (0.74.0, 2026-12-22): 시간이 아니라 종가가 얼마나 움직였나로 그리는 세 차트. 계산만 (순수 함수), 그리기는 linebreak_view.js
// 셋 다 끝난 봉의 종가만 쓴다 (꼬리 · 만들어지는 봉은 안 봄). 봉 i의 값은 봉 i까지로만 정한다 → 지난 그림이 나중에 바뀌지 않는다.
//   삼선전환: 새 고가(저가) 종가면 같은 색 줄 하나 더, 최근 3줄을 통째로 넘으면 반대 색 줄
//   렌코: 벽돌 크기만큼 갈 때마다 벽돌 하나, 반대 색은 두 칸 가야. 크기 = 앞 봉까지의 ATR 14 (또는 %)
//   카기: 되돌림 %만큼 돌아서면 선이 꺾이고, 앞 어깨(고점)를 넘으면 굵은 선 · 앞 허리(저점)를 깨면 가는 선
// 신호: 차트 방향이 바뀐 봉에서 20 이평도 같은 방향(종가가 이평 위 · 이평이 5봉 전보다 위)이면 롱 · 숏, 아니면 쉼
// 책의 조합 (0.75.0): 방향 = 차트, 들어가는 때 = 그 방향의 일봉 캔들 신호 (candles), 나가는 때 = 차트가 뒤집힐 때. 세 차트가 같은 틀이다
// 채점: docs/실험기록.md §18 · §19, tools/research/2026-12-linebreak (score.py · nison.py와 같은 셈 — tests.js에서 대조)
import * as C from "./calc.js";
import { TF_SEC, isDailyTf, isLongTf, periodEnd } from "../core/bars.js";
import { tzOffset } from "../core/tz.js";

const DAY = 86400;
export const LB_DEF = { lines: 3, ma: 20, slope: 5, atr: 14, kagi: 4 };
const MAX_BRICKS = 100; // 한 봉에 벽돌이 이보다 많으면 (분할 · 아주 작은 %) 큰 벽돌 하나로

/**
 * 삼선전환 (n = 뒤집는 데 필요한 줄 수). → { dir: 봉마다 1 · −1 · 0(아직), blocks: [{i, lo, hi, d}], turn: 봉마다 "이 값을 넘겨 끝나면 뒤집힘" }
 */
export function lineBreak(bars, n = LB_DEF.lines) {
  const dir = [];
  const turn = [];
  const blocks = [];
  let d = 0;
  const edge = () => {
    if (!d) return null;
    const w = blocks.slice(-n);
    return d > 0 ? Math.min(...w.map((b) => b.lo)) : Math.max(...w.map((b) => b.hi));
  };
  let lim = null; // 지금 뒤집히는 값
  for (let i = 0; i < bars.length; i++) {
    const x = bars[i].c;
    const L = blocks[blocks.length - 1];
    const add = (lo, hi, nd) => {
      blocks.push({ i, lo, hi, d: nd });
      d = nd;
      lim = edge();
    };
    if (!L) {
      const p = bars[0].c;
      if (x !== p) add(Math.min(p, x), Math.max(p, x), x > p ? 1 : -1);
    } else if (d > 0) {
      if (x > L.hi) add(L.hi, x, 1);
      else if (x < lim) add(x, L.lo, -1);
    } else if (x < L.lo) add(x, L.lo, -1);
    else if (x > lim) add(L.hi, x, 1);
    dir.push(d);
    turn.push(lim);
  }
  return { dir, blocks, turn };
}

/** 렌코. pct > 0이면 벽돌 = 마지막 벽돌 끝 값의 pct%, 0이면 앞 봉까지의 ATR 14. → { dir, blocks, turn, size: 봉마다 다음 벽돌 크기 } */
export function renko(bars, pct = 0, len = LB_DEF.atr) {
  const atr = pct > 0 ? null : C.atr(bars, len);
  const dir = [];
  const turn = [];
  const size = [];
  const blocks = [];
  let last = null; // 마지막 벽돌 끝 값
  let d = 0;
  const brick = (i) => (pct > 0 ? (last * pct) / 100 : atr[i]);
  for (let i = 0; i < bars.length; i++) {
    const x = bars[i].c;
    const b = last == null ? null : brick(i - 1);
    if (b > 0) {
      const nd = x >= last ? 1 : -1;
      const n = Math.floor(Math.abs(x - last) / b + 1e-9);
      if (n >= (d && nd !== d ? 2 : 1)) {
        const skip = d && nd !== d ? 1 : 0; // 반대 색은 한 칸 비우고 (앞 벽돌 옆에서) 시작
        const many = n - skip > MAX_BRICKS;
        for (let k = skip; k < n; k++) {
          const a = last + nd * b * k;
          const z = last + nd * b * (many ? n : k + 1);
          blocks.push({ i, lo: Math.min(a, z), hi: Math.max(a, z), d: nd });
          if (many) break;
        }
        last += nd * b * n;
        d = nd;
      }
    } else if (last == null && (pct > 0 || atr[i] > 0)) last = x;
    const s = last == null ? null : brick(i);
    dir.push(d);
    size.push(s);
    turn.push(d && s > 0 ? last - d * 2 * s : null);
  }
  return { dir, blocks, turn, size };
}

/**
 * 카기. pct = 되돌림 %. → { dir: 1 굵은 선(양) · −1 가는 선(음) · 0 아직, turn, moves: [{i, a, b, s0, s1, cut}], level: 봉마다 선의 높이, step: 넘은 어깨(+) · 깬 허리(−) 수, tide: 어깨 · 허리가 같이 높아짐 1 · 낮아짐 −1 }
 * move = 봉 i에서 선이 a → b로 움직임. 그 사이 cut 값에서 굵기가 s0 → s1로 바뀜 (안 바뀌면 cut = null)
 */
export function kagi(bars, pct = LB_DEF.kagi) {
  const r = pct / 100;
  const dir = [];
  const turn = [];
  const level = [];
  const moves = [];
  let way = 0; // 선이 가는 쪽
  let ext = bars[0]?.c ?? null; // 지금 선의 끝
  let sh = null; // 앞 어깨 (고점)
  let wa = null; // 앞 허리 (저점)
  let s = 0;
  const S = []; // 어깨들 · 허리들 (뒤가 최근)
  const W = [];
  const step = []; // 봉마다 지금 선이 넘은 앞 어깨 수 (내려가는 선은 깬 허리 수, −)
  const tide = []; // 봉마다 어깨 · 허리가 둘 다 높아지는 중 1 · 둘 다 낮아지는 중 −1
  for (let i = 0; i < bars.length; i++) {
    const x = bars[i].c;
    const a = ext;
    if (way >= 0 && x <= ext * (1 - r)) {
      sh = ext;
      S.push(sh);
      way = -1;
      ext = x;
    } else if (way <= 0 && x >= ext * (1 + r)) {
      wa = ext;
      W.push(wa);
      way = 1;
      ext = x;
    } else if (way && (x - ext) * way > 0) ext = x;
    if (ext !== a) {
      const s0 = s;
      let cut = null;
      if (way > 0 && s !== 1 && sh != null && ext > sh) {
        s = 1;
        cut = Math.max(a, sh);
      } else if (way < 0 && s !== -1 && wa != null && ext < wa) {
        s = -1;
        cut = Math.min(a, wa);
      }
      moves.push({ i, a, b: ext, s0, s1: s, cut });
    }
    dir.push(s);
    level.push(ext);
    let k = 0;
    const L = way > 0 ? S : W;
    while (k < L.length && (ext - L[L.length - 1 - k]) * way > 0) k++;
    step.push(k * way || 0);
    const g = (l) => (l.length > 1 ? Math.sign(l[l.length - 1] - l[l.length - 2]) : 0);
    tide.push(g(S) === g(W) ? g(S) : 0);
    turn.push(s > 0 ? (way > 0 ? Math.min(wa, ext * (1 - r)) : wa) : s < 0 ? (way < 0 ? Math.max(sh, ext * (1 + r)) : sh) : null);
  }
  return { dir, turn, moves, level, step, tide };
}

/** 카기 되돌림 자동 값: 일봉 이상 4%, 작은 봉은 봉 길이의 제곱근만큼 좁게 (4시간 1.6 · 1시간 0.8 · 15분 0.4 · 5분 0.2 · 1분 0.1) */
export function kagiAuto(tf) {
  if (isDailyTf(tf)) return LB_DEF.kagi;
  return Math.max(0.1, Math.round(LB_DEF.kagi * Math.sqrt(TF_SEC[tf] / DAY) * 10) / 10);
}

/** 이평과 그 방향: 종가가 위 + 이평이 slope봉 전보다 위 = 1, 거꾸로 = −1, 그 밖 0 */
export function maSide(bars, len = LB_DEF.ma, slope = LB_DEF.slope) {
  const ma = C.sma(bars.map((b) => b.c), len);
  const side = bars.map((b, i) => {
    const m = ma[i];
    const p = i >= slope ? ma[i - slope] : null;
    if (m == null || p == null) return 0;
    return b.c > m && m > p ? 1 : b.c < m && m < p ? -1 : 0;
  });
  return { ma, side };
}

/**
 * 일봉 캔들 신호 (0.75.0): 눌린 자리의 오름 모양 · 튀어 오른 자리의 내림 모양. → 봉마다 {d: 1 · −1, name} 또는 null (둘 다면 null)
 * 자리 = 모양을 이루는 봉의 최저가(최고가)가 최근 5봉의 최저가(최고가). t = 앞 봉 ATR 14의 10% (24시간 시장은 시가 = 앞 종가라 갭 대신 이만큼 봐준다)
 */
export function candles(bars) {
  const A = C.atr(bars, LB_DEF.atr);
  const body = bars.map((b) => Math.abs(b.c - b.o));
  const avg = (i) => { // 앞 10봉 몸통 평균 (i는 안 넣음)
    if (i < 10) return null;
    let v = 0;
    for (let k = i - 10; k < i; k++) v += body[k];
    return v / 10;
  };
  const ext = (i, n, key, f) => {
    let v = bars[i][key];
    for (let k = i - 1; k > i - n; k--) v = f(v, bars[k][key]);
    return v;
  };
  return bars.map((b, i) => {
    if (i < 4) return null;
    const a = A[i - 1];
    const t = a == null ? null : a * 0.1;
    const z = body[i];
    const R = b.h - b.l;
    const [p, pp] = [bars[i - 1], bars[i - 2]];
    const [pb, ppb] = [body[i - 1], body[i - 2]];
    const long1 = avg(i - 1) != null && pb >= avg(i - 1);
    const long2 = i > 11 && ppb >= avg(i - 2);
    const hit = [];
    for (const d of [1, -1]) {
      // d = 1: 오름 모양. −1은 위아래를 뒤집은 것
      const at = (n) => (d > 0 ? ext(i, n, "l", Math.min) <= ext(i, 5, "l", Math.min) : ext(i, n, "h", Math.max) >= ext(i, 5, "h", Math.max));
      const w = d > 0 ? Math.min(b.o, b.c) - b.l : b.h - Math.max(b.o, b.c); // 긴 꼬리 쪽
      const u = d > 0 ? b.h - Math.max(b.o, b.c) : Math.min(b.o, b.c) - b.l;
      const up = (x) => (x.c - x.o) * d > 0;
      const dn = (x) => (x.c - x.o) * d < 0;
      const near = t != null && (b.o - p.c) * d <= t; // 앞 종가 근처나 그 너머에서 시작
      const past = (v) => (b.c - v) * d > 0;
      if (dn(pp) && long2 && pb <= 0.3 * ppb && up(b) && past((pp.o + pp.c) / 2) && at(3)) hit.push([d, d > 0 ? "샛별형" : "석별형"]);
      else if (dn(p) && up(b) && near && (b.c - p.o) * d >= 0 && z > pb && at(2)) hit.push([d, d > 0 ? "상승 장악형" : "하락 장악형"]);
      else if (dn(p) && long1 && up(b) && near && past((p.o + p.c) / 2) && (b.c - p.o) * d < 0 && at(2)) hit.push([d, d > 0 ? "관통형" : "흑운형"]);
      else if (a != null && R >= a * 0.7 && w >= 3 * z && u <= 0.15 * R && at(1)) hit.push([d, d > 0 ? "망치형" : "유성형"]);
    }
    return hit.length === 1 ? { d: hit[0][0], name: hit[0][1] } : null;
  });
}

/**
 * 신호 자리 → [{i, d, kind}] 봉 순서. kind: "flip"(방향이 바뀜, ok = 20 이평도 같은 방향) · "candle"(추세 방향의 캔들, name).
 * 한 봉에 둘이면 바뀐 것 하나로 (이평이 다르면 캔들이 이긴다)
 */
export function events(dir, side, cdl = null) {
  const out = flips(dir, side).map((e) => ({ ...e, kind: "flip" }));
  if (!cdl) return out;
  const at = new Map(out.map((e) => [e.i, e]));
  cdl.forEach((c, i) => {
    if (!c || !dir[i] || c.d !== dir[i]) return;
    const e = at.get(i);
    if (e) Object.assign(e, { name: c.name, ok: true });
    else out.push({ i, d: c.d, ok: true, kind: "candle", name: c.name });
  });
  return out.sort((a, b) => a.i - b.i);
}

/** 거래량이 앞 20봉 평균의 몇 배인가 (거래량이 없는 종목 · 20봉 전은 null) */
export function volTimes(bars, i, n = 20) {
  if (i < n) return null;
  let v = 0;
  for (let k = i - n; k < i; k++) v += bars[k].v ?? 0;
  return v > 0 && bars[i].v > 0 ? (bars[i].v * n) / v : null;
}

/** 방향이 바뀐 봉들 → [{i, d, ok(20 이평도 같은 방향 = 롱 · 숏, 아니면 쉼)}] (처음 정해진 방향은 바뀐 것으로 안 센다) */
export function flips(dir, side) {
  const out = [];
  for (let i = 1; i < dir.length; i++) if (dir[i] !== dir[i - 1] && dir[i - 1]) out.push({ i, d: dir[i], ok: side[i] === dir[i] });
  return out;
}

/** 봉 k까지 본 판정 → {kind: long · short · rest, d, side, n(이 방향 몇 봉째), fresh(막 바뀐 봉)} */
export function verdict(dir, side, k) {
  const d = dir[k] ?? 0;
  let a = k;
  while (a > 0 && dir[a - 1] === d) a--;
  const same = d !== 0 && side[k] === d;
  return { kind: same ? (d > 0 ? "long" : "short") : "rest", d, side: side[k] ?? 0, n: k - a + 1, fresh: a === k && k > 0 && !!dir[k - 1] };
}

/**
 * 끝난 봉 수. now = 지금(리플레이면 그 시각, 초). 주식 일봉은 정규장이 끝나면 (실시간은 시세가 늦어서 20분 뒤), 주봉은 금요일 장이 끝나면,
 * 24시간 종목은 봉이 다 지나면.
 */
export function closedBars(bars, tf, info, now, live = true) {
  let k = bars.length;
  if (now == null) return k;
  const local = now + tzOffset(info?.dayTz ?? info?.tz ?? "UTC", now);
  const shut = info?.rth ? info.rth[1] + (live ? 1200 : 0) : DAY;
  const done = (t) => {
    if (!isDailyTf(tf)) return t + TF_SEC[tf] <= now;
    if (isLongTf(tf)) return periodEnd(tf, t) <= local;
    return t + (tf === "1W" ? (info?.rth ? 4 : 6) * DAY : 0) + shut <= local;
  };
  while (k > 0 && !done(bars[k - 1].t)) k--;
  return k;
}
