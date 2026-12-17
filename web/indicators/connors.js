// 코너스 신호 (2026-12-17, 사용자가 정한 이름): 일봉 큰 추세 쪽으로만, 이틀쯤 세게 되돌린 날 들어가 며칠 들고 가는 규칙. 계산만 (순수 함수), 그리기는 guides.js
// 바탕은 널리 알려진 "짧은 RSI 눌림" 규칙 (Larry Connors의 RSI 2). 신호 · 손절 · 익절 숫자는 채점하기 전에 정했고 바꾸지 않았다. ②③ 간격과 절반 익절은 미리 적어 둔 후보 가운데 채점을 보고 골랐다.
//   롱 = 끝난 일봉 종가 > 50일선 · 50일선이 5일 전보다 위 · RSI(2) < 10  /  숏 = 거울 (RSI 2 > 90)
//   진입 ① 다음 일봉 시가 · ② ①에서 1.5% 불리한 곳 · ③ 3% 불리한 곳 (같은 크기. "한 번에"면 ①에 전부)
//   손절 = ①에서 −5% (전부) · 익절 = ①에서 +10%에 절반, 남은 절반은 12일째 (쉬는 날 있는 종목은 거래일 8일째) 종가에
//   익절이 나가면 안 찬 칸은 취소. 한 봉에서 손절과 익절이 다 닿으면 손절로 센다. 판이 끝나기 전의 새 신호는 건너뛴다.
// 채점: docs/실험기록.md §16, tools/research/2026-12-swing10 (split3.py의 B · X3과 같은 셈 — tests.js에서 대조)
// 미래 봉을 안 본다: 날 i의 신호는 i까지로만 정하고, 판은 준 봉까지만 본다.
import * as C from "./calc.js";

export const CN_DEF = { ma: 50, slope: 5, rsi: 2, lo: 10, hi: 90, sl: 5, tp: 10, part: 0.5, steps: [0, 1.5, 3], days24: 12, daysStock: 8, fee: 0.1 };
export const CN_ONE = [0]; // 한 번에

/** 일봉마다 50일선 · RSI(2) · 신호 (1 롱 · −1 숏 · 0) · 추세 (1 · −1 · 0) */
export function series(bars, o = CN_DEF) {
  const ma = C.sma(bars.map((b) => b.c), o.ma);
  const rsi = C.rsi(bars, o.rsi);
  const trend = bars.map((b, i) => {
    const m = ma[i];
    const p = i >= o.slope ? ma[i - o.slope] : null;
    if (m == null || p == null) return 0;
    return b.c > m && m > p ? 1 : b.c < m && m < p ? -1 : 0;
  });
  const sig = trend.map((t, i) => (rsi[i] == null ? 0 : t > 0 && rsi[i] < o.lo ? 1 : t < 0 && rsi[i] > o.hi ? -1 : 0));
  return { ma, rsi, trend, sig };
}

/** 진입가 e에서 칸 가격 · 손절 · 절반 익절 · 평단이 다 찼을 때 (d = 1 롱 · −1 숏) */
export function levels(e, d, steps = CN_DEF.steps, o = CN_DEF) {
  const at = (pct) => e * (1 - (d * pct) / 100);
  return { P: steps.map(at), stop: at(o.sl), tp: at(-o.tp) };
}

/**
 * 판 하나: 날 i의 신호 → 날 i + 1 시가에 ①. bars = 지금까지의 일봉 (맨 끝은 만들어지는 중이어도 됨), closed = 끝난 일봉 수
 * → {i, j(① 날), d, e, est(아직 다음 날이 없어 종가로 어림), P, stop, tp, fills[{k, j, px}], exits[{j, w(찬 것 중 몫), px, why: "sl"|"tp"|"time"}],
 *    q(찬 크기 0~1), avg, left(남은 몫), end(끝난 날 · null = 진행 중), days(들고 있는 날 수), gross · net(전체 크기 대비 %, 끝난 몫만), }
 */
export function runTrade(bars, i, d, { steps = CN_DEF.steps, hold = CN_DEF.days24, closed = bars.length, o = CN_DEF } = {}) {
  const j = i + 1;
  const n = steps.length;
  const est = j >= bars.length;
  const e = est ? bars[i].c : bars[j].o;
  const L = levels(e, d, steps, o);
  const r = { i, j, d, e, est, ...L, hold, fills: [], exits: [], q: 0, avg: null, left: 1, end: null, days: 0, gross: 0, net: 0 };
  if (est) return r;
  const hit = (b, px) => (d > 0 ? b.l <= px : b.h >= px); // 불리한 쪽으로 닿음
  const won = (b) => (d > 0 ? b.h >= L.tp : b.l <= L.tp);
  let cost = 0;
  const fill = (k, day, px) => {
    r.fills.push({ k, j: day, px });
    cost += px / n;
    r.q += 1 / n;
  };
  const out = (day, px, w, why) => {
    r.exits.push({ j: day, px, w, why });
    r.left -= w;
  };
  fill(0, j, e);
  let next = 1;
  let took = false;
  const z = j + hold - 1; // 마지막 날
  for (let k = j; k <= z && k < bars.length; k++) {
    const b = bars[k];
    const gap = k > j;
    r.days = k - j + 1;
    if (gap && d * (b.o - L.stop) <= 0) {
      out(k, b.o, r.left, "sl");
      break;
    }
    const s = hit(b, L.stop);
    const t = !took && won(b);
    if (!took && (s || !t))
      while (next < n && hit(b, L.P[next])) {
        fill(next, k, gap ? (d > 0 ? Math.min(b.o, L.P[next]) : Math.max(b.o, L.P[next])) : L.P[next]);
        next++;
      }
    if (s) {
      out(k, L.stop, r.left, "sl");
      break;
    }
    if (t) {
      out(k, gap ? (d > 0 ? Math.max(b.o, L.tp) : Math.min(b.o, L.tp)) : L.tp, o.part, "tp");
      took = true;
    }
    if (k === z && k < closed) out(k, b.c, r.left, "time");
    if (r.left <= 1e-9) break;
  }
  r.avg = cost / r.q;
  r.took = took;
  if (r.left <= 1e-9) {
    r.left = 0;
    r.end = r.exits[r.exits.length - 1].j;
  }
  r.gross = d * r.exits.reduce((a, x) => a + x.w * (x.px / r.avg - 1), 0) * 100 * r.q;
  r.net = r.gross - o.fee * r.q * (1 - r.left);
  return r;
}

/** 판 모두 (겹치지 않게). sig = series().sig, closed = 끝난 일봉 수 (신호는 끝난 일봉에서만) */
export function findTrades(bars, sig, { sides = [1, -1], closed = bars.length, ...opt } = {}) {
  const out = [];
  let free = 0; // 이날부터 새 판을 시작할 수 있다
  for (let i = 0; i < closed && i < bars.length; i++) {
    if (!sig[i] || !sides.includes(sig[i]) || i + 1 < free) continue;
    const r = runTrade(bars, i, sig[i], { ...opt, closed });
    out.push(r);
    free = r.end == null ? Infinity : r.end + 1;
  }
  return out;
}

/** 끝난 판들의 성적 → {n, win, lose, mean(전체 크기 대비 %)} */
export function stats(list) {
  const a = list.filter((r) => r.end != null);
  const win = a.filter((r) => r.net > 0).length;
  return { n: a.length, win, lose: a.length - win, mean: a.length ? a.reduce((s, r) => s + r.net, 0) / a.length : 0 };
}
