// 삼선전환 · 렌코 · 카기 (0.74.0, 2026-12-22): 시간이 아니라 종가가 얼마나 움직였나로 그리는 세 차트. 계산만 (순수 함수), 그리기는 linebreak_view.js
// 셋 다 끝난 봉의 종가만 쓴다 (꼬리 · 만들어지는 봉은 안 봄). 봉 i의 값은 봉 i까지로만 정한다 → 지난 그림이 나중에 바뀌지 않는다.
//   삼선전환: 새 고가(저가) 종가면 같은 색 줄 하나 더, 최근 3줄을 통째로 넘으면 반대 색 줄
//   렌코: 벽돌 크기만큼 갈 때마다 벽돌 하나, 반대 색은 두 칸 가야. 크기 = 앞 봉까지의 ATR 14 (또는 %)
//   카기: 되돌림 %만큼 돌아서면 선이 꺾이고, 앞 어깨(고점)를 넘으면 굵은 선 · 앞 허리(저점)를 깨면 가는 선
// 신호: 차트 방향이 바뀐 봉에서 20 이평도 같은 방향(종가가 이평 위 · 이평이 5봉 전보다 위)이면 롱 · 숏, 아니면 쉼
// 채점: docs/실험기록.md §18, tools/research/2026-12-linebreak (score.py와 같은 셈 — tests.js에서 대조)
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
 * 카기. pct = 되돌림 %. → { dir: 1 굵은 선(양) · −1 가는 선(음) · 0 아직, turn, moves: [{i, a, b, s0, s1, cut}], level: 봉마다 선의 높이 }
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
  for (let i = 0; i < bars.length; i++) {
    const x = bars[i].c;
    const a = ext;
    if (way >= 0 && x <= ext * (1 - r)) {
      sh = ext;
      way = -1;
      ext = x;
    } else if (way <= 0 && x >= ext * (1 + r)) {
      wa = ext;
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
    turn.push(s > 0 ? (way > 0 ? Math.min(wa, ext * (1 - r)) : wa) : s < 0 ? (way < 0 ? Math.max(sh, ext * (1 + r)) : sh) : null);
  }
  return { dir, turn, moves, level };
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
