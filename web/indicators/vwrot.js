// 거가중 순환매 (0.63.0): 4시간봉 VWMA 100에서 가격이 그 종목의 지난 1년 중 드물게 멀리 벌어지면 VWMA 쪽으로 돌아오는 데 거는 사다리. 순수 함수 (시험 있음)
// 규칙: docs/회의/2026-12-13_2318_거가중순환매.md (그 메모가 정답). 채점: tools/research/2026-12-vwma-rotation/ (RULES.md · score2.py · score3.py)
//   이 파일의 판 진행(runRound)은 score2.py run2를 줄 단위로 옮긴 것 → 같은 봉이면 판마다 시작 · 끝 · 성적이 똑같다 (match.html로 확인)
// 원칙: 끝난 4시간봉만 쓰고 미래 봉을 안 본다. 주문은 내지 않는다. 칸 · 대응 · 끝내기는 판이 시작될 때 가격으로 박고(앵커), 익절만 VWMA를 따른다
import * as C from "./calc.js";

/**
 * 기본값. start = 사다리 시작 자리 (1년 |이격| 분위수, 0.8 = 상위 20 %), q5 = 5칸 끝 (상위 5 %), qb = 대응 (상위 1 %), 끝내기 = qb + (qb − q5)
 * base 5개 + res 5개 = 한도 10개 · trim = 빼기 가격 비율 · hold = 시간 정리 (4시간봉 180개 = 30일) · year = 1년 (시간, 초)
 * 수수료 = 종가 체결(1칸 · 끝내기 · 시간) taker, 가격 체결(2~5칸 · 대응 · 빼기 · 익절) maker — 채점과 같다
 */
export const VR_DEF = { len: 100, start: 0.8, q5: 0.95, qb: 0.99, base: 5, res: 5, trim: 0.2, hold: 180, year: 365 * 86400, taker: 0.0005, maker: 0.0002 };
/** 시작 자리 설정 (상위 40 · 30 · 20 %) */
export const VR_STARTS = [0.6, 0.7, 0.8];
/** 순위 선 (상위 40 · 30 · 20 · 5 · 1 %) — 계산은 이 다섯 분위수만 한다 */
export const VR_QS = [0.6, 0.7, 0.8, 0.95, 0.99];
export const topPct = (q) => Math.round((1 - q) * 100); // 0.8 → 20
/** 판 종류 이름 */
export const VR_KIND = { trend: "추세", counter: "역추세", turn: "전환" };
const H4 = 14400;

/**
 * VWMA와 이격 (순수): vw = C.vwma (종가 × 거래량 합 ÷ 거래량 합), g = (종가 − VWMA) ÷ VWMA × 100 (%). 채점 line_vwma와 같은 식 · 같은 순서
 * @returns {vw, g} (봉마다, 없으면 null)
 */
export function gapSeries(bars, len = VR_DEF.len) {
  const vw = C.vwma(bars, len);
  const g = bars.map((b, i) => (vw[i] == null ? null : ((b.c - vw[i]) / vw[i]) * 100));
  return { vw, g };
}

// 정렬된 배열에 넣고 빼기 (Python bisect와 같은 자리)
function lowerIdx(a, x) {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function upperIdx(a, x) {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
/** 분위수 q = 정렬[ceil(q × m) − 1] (채점과 같다) */
export const quantile = (sorted, q) => sorted[Math.ceil(q * sorted.length) - 1];
/** x가 정렬된 1년 |이격| 중 상위 몇 %인가 = x보다 큰 값의 몫 × 100 (0 = 1년 중 가장 멂) */
export const upperPct = (sorted, x) => (sorted.length ? ((sorted.length - upperIdx(sorted, x)) / sorted.length) * 100 : null);

/** 짧은 기록 (0.65.0): 1년이 안 찬 종목은 이격 값이 이만큼 모이면 있는 것만으로 순위를 낸다 (4시간봉 100개 = 코인 약 17일) */
export const VR_MIN = 100;

/**
 * 1년 칸 (순수, 앞 봉만): 봉 i의 창 = 시각이 [t_i − 1년, t_i)인 봉들의 |g| (위 · 아래 합쳐서). 봉 수가 아니라 시간이라
 * 코인(24시간)은 4시간봉 2,190개 = 채점과 같고, 주식 정규장(하루 2개)은 약 500개다.
 * 창이 꽉 찬 때만 = g가 있는 첫 봉이 t_i − 1년보다 앞이거나 같고, 창 안에 빈 g가 없을 때. 그 밖 null (1년 안 된 종목은 칸 없음)
 * min > 0 (0.65.0, 기록이 상장 무렵부터일 때만 지표가 준다): 창이 아직 1년이 안 차도 g가 있는 첫 봉부터 i 앞까지 값이 min개 이상이면
 *   그것만으로 칸을 낸다 ({short: true}). 1년이 차는 봉부터는 위와 똑같다. min = 0(기본)이면 0.63.0과 한 글자도 안 다르다
 * @returns 봉마다 null | {0.6, 0.7, 0.8, 0.95, 0.99 → 분위수(%), m(창 봉 수), short(짧은 기록일 때만 true)}
 */
export function yearRanks(bars, g, { year = VR_DEF.year, qs = VR_QS, min = 0 } = {}) {
  const n = bars.length;
  const out = new Array(n).fill(null);
  const win = [];
  let lo = 0; // 창의 가장 옛 봉
  let nulls = 0;
  let first = -1; // g가 있는 첫 봉
  for (let i = 0; i < n; i++) {
    if (i >= 1) {
      const x = g[i - 1];
      if (x == null) nulls++;
      else win.splice(upperIdx(win, Math.abs(x)), 0, Math.abs(x));
    }
    const from = bars[i].t - year;
    while (lo < i && bars[lo].t < from) {
      const y = g[lo];
      if (y == null) nulls--;
      else win.splice(lowerIdx(win, Math.abs(y)), 1);
      lo++;
    }
    if (first < 0 && g[i] != null) first = i;
    if (first < 0 || first >= i || !win.length) continue;
    const full = bars[first].t <= from;
    // 짧은 창 = [첫 g 봉, i): 창 앞쪽의 빈 g(VWMA가 아직 없던 봉, 모두 첫 g 봉 앞)는 빈 곳으로 치지 않는다
    if ((full ? nulls : nulls - Math.max(0, first - lo)) > 0) continue;
    if (!full && !(min > 0 && win.length >= min)) continue;
    const r = { m: win.length };
    for (const q of qs) r[q] = quantile(win, q);
    if (!full) r.short = true;
    out[i] = r;
  }
  return out;
}

/** 봉 j의 창(시각 [t_j − 1년, t_j))을 정렬해서 돌려준다 — 지금 이격이 1년 중 몇 %인지 잴 때 (마우스로 짚은 봉 하나만이라 그때그때) */
export function yearWindow(bars, g, j, year = VR_DEF.year) {
  const out = [];
  if (j < 0 || j > bars.length) return out;
  const tj = j < bars.length ? bars[j].t : bars[bars.length - 1].t + H4;
  for (let k = j - 1; k >= 0 && bars[k].t >= tj - year; k--) if (g[k] != null) out.push(Math.abs(g[k]));
  return out.sort((a, b) => a - b);
}

/**
 * 봉 i의 사다리 (순수): s = 시작 분위수 값, Rk = s + (T5 − s)(k − 1)/4 (k = 1…5), TB = 99 %, TX = TB + (TB − T5).
 * T5 < TB가 아니거나 s ≥ T5면 null (그 봉에서는 시작 안 함 — 채점 score4 make_th와 같다. s = 80 %면 score thresholds와 같다)
 */
export function ladderAt(rk, start = VR_DEF.start) {
  if (!rk) return null;
  const s = rk[start];
  const t5 = rk[0.95];
  const tb = rk[0.99];
  if (s == null || !(t5 < tb) || !(s < t5)) return null;
  return { s, R: [0, 1, 2, 3, 4].map((k) => s + ((t5 - s) * k) / 4), TB: tb, TX: tb + (tb - t5), T5: t5 };
}

/** 판 종류: 강세 + 롱 · 약세 + 숏 = 추세, 강세 + 숏 · 약세 + 롱 = 역추세, 전환 · 모름 = 전환 */
export function kindOf(regime, d) {
  if (regime === "bull") return d > 0 ? "trend" : "counter";
  if (regime === "bear") return d < 0 ? "trend" : "counter";
  return "turn";
}

/**
 * 판 하나 진행 (순수, score2.py run2를 그대로 옮김). d = +1 롱 · −1 숏. vw = 봉마다 VWMA, start = 시작 봉, L = ladderAt 결과.
 * rule = {reserve(대응 넣기), pull(끝내기를 대응 자리로 당김 = 역추세 · 전환의 조심 규칙)}.
 * - 앵커 a0 = VWMA[start]. 벌어짐 x의 가격 = a0 × (1 − d·x/100). 칸 · 대응 · 끝내기 가격은 판 동안 고정. 익절 = 봉 j에서 VWMA[j − 1]
 * - 시작 봉: 종가에 1칸 + 종가가 이미 넘은 칸 (+ 대응 자리도 넘었으면 대응 5개)
 * - 봉 j마다: 불리한 쪽(안 찬 칸 → 대응, 닿으면 그 가격 · 시가가 넘어서 열리면 시가) → 끝내기 → (이 봉에 체결이 없을 때만) 빼기 → 익절 → 시간(hold봉)
 * - 빼기 가격 = 대응 뒤 새 평단 + trim × (대응가 − 새 평단). 대응이 앞 봉에 들어갔을 때만 뺀다. 빼고 나서 다시 닿으면 같은 가격에 다시 넣는다
 * upto = 볼 마지막 봉 (끝난 4시간봉) — 그때까지 안 끝났으면 진행 중 (end = null)
 * 성적은 한도(10개 × 첫 진입가) 대비 % (수수료 전 gross · 후 net), mae = 가장 크게 물렸을 때 (봉 고가 · 저가 기준)
 * @returns {start, d, a0, P(5칸 가격), PB, PX, fills:[{j, k(0~4 칸 · 5 대응), px}], trims:[{j, px}], end, endPx, why("tp"|"exit"|"time"|null),
 *           q(남은 수량), avg, real(확정 손익, 수수료 전), fees, filled(5칸), resIn, ptrim, adds, base, gross, net, mae}
 */
export function runRound(bars, vw, start, d, L, rule = {}, { upto = bars.length - 1, opt = {} } = {}) {
  const o = { ...VR_DEF, ...opt };
  const reserve = rule.reserve ?? true;
  const pull = rule.pull ?? false;
  const a0 = vw[start];
  const lvl = (x) => a0 * (1 - (d * x) / 100);
  const P = L.R.map(lvl);
  const PB = lvl(L.TB);
  const PX = lvl(pull ? L.TB : L.TX);
  const st = { q: 0, avg: 0, real: 0, fees: 0 };
  const buy = (k, px, rate) => {
    st.avg = (st.avg * st.q + px * k) / (st.q + k);
    st.q += k;
    st.fees += rate * px * k;
  };
  const sell = (k, px, rate) => {
    st.real += d * (px - st.avg) * k;
    st.fees += rate * px * k;
    st.q -= k;
  };
  const b = (j) => bars[j];
  // 불리한 쪽 가격에 닿음 → 체결가 (시가가 이미 넘어서 열리면 시가)
  const adverse = (j, p) => (d < 0 ? (b(j).h >= p ? (b(j).o >= p ? b(j).o : p) : null) : b(j).l <= p ? (b(j).o <= p ? b(j).o : p) : null);
  const favor = (j, p) => (p == null ? null : d < 0 ? (b(j).l <= p ? (b(j).o <= p ? b(j).o : p) : null) : b(j).h >= p ? (b(j).o >= p ? b(j).o : p) : null);
  const beyond = (x, p) => (d < 0 ? x >= p : x <= p);
  const filled = [false, false, false, false, false];
  const fills = [];
  const trims = [];
  let resIn = false;
  let addBar = null;
  let ptrim = null;
  let adds = 0;
  let worst = 0;
  const c0 = b(start).c;
  for (let k = 0; k < 5; k++) {
    if (k === 0 || beyond(c0, P[k])) {
      buy(1, c0, o.taker);
      filled[k] = true;
      fills.push({ j: start, k, px: c0 });
    }
  }
  if (reserve && beyond(c0, PB)) {
    buy(o.res, c0, o.taker);
    resIn = true;
    addBar = start;
    adds++;
    ptrim = st.avg + o.trim * (c0 - st.avg);
    fills.push({ j: start, k: 5, px: c0 });
  }
  let why = null;
  let end = null;
  let endPx = null;
  const last = Math.min(upto, bars.length - 1);
  for (let j = start + 1; j <= last; j++) {
    let added = false;
    for (let k = 0; k < 5; k++) {
      if (filled[k]) continue;
      const px = adverse(j, P[k]);
      if (px != null) {
        buy(1, px, o.maker);
        filled[k] = true;
        added = true;
        fills.push({ j, k, px });
      }
    }
    if (reserve && !resIn) {
      const px = adverse(j, PB);
      if (px != null) {
        buy(o.res, px, o.maker);
        resIn = true;
        addBar = j;
        adds++;
        added = true;
        ptrim = st.avg + o.trim * (px - st.avg);
        fills.push({ j, k: 5, px });
      }
    }
    const ext = d < 0 ? b(j).h : b(j).l;
    worst = Math.min(worst, st.real - st.fees + d * (ext - st.avg) * st.q);
    let px = adverse(j, PX);
    if (px != null) {
      sell(st.q, px, o.taker);
      [why, end, endPx] = ["exit", j, px];
      break;
    }
    if (!added) {
      if (resIn && addBar < j) {
        px = favor(j, ptrim);
        if (px != null) {
          sell(o.res, px, o.maker);
          resIn = false;
          trims.push({ j, px });
        }
      }
      px = favor(j, vw[j - 1]);
      if (px != null) {
        sell(st.q, px, o.maker);
        [why, end, endPx] = ["tp", j, px];
        break;
      }
    }
    if (j - start >= o.hold) {
      sell(st.q, b(j).c, o.taker);
      [why, end, endPx] = ["time", j, b(j).c];
      break;
    }
  }
  const lim = (o.base + o.res) * c0;
  return {
    start, d, a0, P, PB, PX, fills, trims, end, endPx, why,
    q: st.q, avg: st.avg, real: st.real, fees: st.fees, filled, resIn, ptrim, adds, base: filled.filter(Boolean).length,
    gross: (st.real / lim) * 100, net: ((st.real - st.fees) / lim) * 100, mae: (worst / lim) * 100,
  };
}

/**
 * 판 찾기 (순수, score2 episodes2 · score3 episodes3과 같다). 한 번에 한 판 (롱 · 숏 합쳐서), 판이 끝난 다음 봉부터 다시 찾는다.
 * 판 시작 = 봉 i에서 g[i]가 시작 자리 s를 넘어서고 g[i − 1]은 s 안 (위로 = 숏, 아래로 = 롱, 그 봉의 칸으로).
 * counter = false: 추세 방향 판만 (강세 + 롱 · 약세 + 숏, 대응 넣음 · 끝내기 TX) = 2차 · true: 역추세 · 전환 판도 조심 규칙(대응 없이 · 끝내기 = 대응 자리) = 3차 C3.
 * regs = 봉마다 장세 ("bull" | "bear" | "turn" | null). upto = 끝난 마지막 봉. 마지막 판이 upto까지 안 끝났으면 진행 중으로 넣고 멈춘다.
 * @returns [{i(시작 봉), d, kind, L, run(runRound 결과)}]
 */
export function findRounds(bars, { vw, g, ranks, regs, start = VR_DEF.start, counter = true, reserve = true, from = 1, upto = bars.length - 1, opt = {} }) {
  const out = [];
  const n = Math.min(upto, bars.length - 1);
  let i = Math.max(1, from);
  while (i <= n) {
    const L = ladderAt(ranks[i], start);
    if (!L || g[i] == null || g[i - 1] == null) {
      i++;
      continue;
    }
    const s = L.s;
    const d = g[i] >= s && g[i - 1] < s ? -1 : -g[i] >= s && -g[i - 1] < s ? 1 : 0;
    if (!d) {
      i++;
      continue;
    }
    const kind = kindOf(regs[i], d);
    if (kind !== "trend" && !counter) {
      i++;
      continue;
    }
    const rule = kind === "trend" ? { reserve, pull: false } : { reserve: false, pull: true };
    const run = runRound(bars, vw, i, d, L, rule, { upto: n, opt });
    out.push({ i, d, kind, L, rule, run, upto: n });
    if (run.end == null) break;
    i = run.end + 1;
  }
  return out;
}

/** 성적 (순수): 끝난 판만 → {n, mean(net %), win(%), worst, mae, sum} */
export function roundStats(rounds) {
  const done = rounds.filter((r) => r.run.end != null);
  const n = done.length;
  if (!n) return { n: 0, mean: null, win: null, worst: null, mae: null, sum: 0 };
  const xs = done.map((r) => r.run.net);
  const sum = xs.reduce((s, x) => s + x, 0);
  return { n, mean: sum / n, win: (xs.filter((x) => x > 0).length / n) * 100, worst: Math.min(...xs), mae: Math.min(...done.map((r) => r.run.mae)), sum };
}

/** 진짜 본절 = 평단 − 방향 × 확정 손익 ÷ 남은 수량 (수수료 빼기 전). 남은 수량이 없으면 null */
export const trueBreakeven = (run) => (run.q > 0 ? run.avg - (run.d * run.real) / run.q : null);

/**
 * 판 진행을 봉 k까지만 다시 본다 (순수): 마우스로 옛 봉을 짚었을 때 그때의 칸 · 평단 · 확정 손익 (미래 안 봄)
 */
export function roundAt(bars, vw, r, k, opt = {}) {
  if (k >= r.upto || (r.run.end != null && r.run.end <= k)) return r.run;
  return runRound(bars, vw, r.i, r.d, r.L, r.rule, { upto: k, opt });
}

/**
 * 장세 (순수): 4시간봉마다 전날까지 끝난 일봉의 장세 (cycle.js regimeSeries + dailyIdx 결과를 받아 이름표로)
 * @param regs regimeSeries(daily) · idx = dailyIdx(bars4h, daily, key)
 */
export const regimeOfBars = (regs, idx) => Array.from(idx, (j) => (j >= 0 ? (regs[j] ?? null) : null));

/**
 * 차트 봉 → 4시간봉 번호 (순수): H = 4시간봉 (시작 시각 순), key = 차트 봉 시각 → 4시간봉과 비교할 값 (분봉은 그대로).
 * 봉 i의 번호 = H[j].t ≤ key(t_i)인 마지막 j (없으면 −1). lastOf[j] = 그 4시간봉에 든 마지막 차트 봉 (없으면 −1)
 */
export function bucketMap(chart, H, key = (x) => x) {
  const idx = new Int32Array(chart.length).fill(-1);
  const lastOf = new Int32Array(H.length).fill(-1);
  const firstOf = new Int32Array(H.length).fill(-1);
  let j = -1;
  for (let i = 0; i < chart.length; i++) {
    const k = key(chart[i].t);
    while (j + 1 < H.length && H[j + 1].t <= k) j++;
    idx[i] = j;
    if (j >= 0) {
      if (firstOf[j] < 0) firstOf[j] = i;
      lastOf[j] = i;
    }
  }
  return { idx, lastOf, firstOf };
}
/**
 * 4시간봉 값을 차트 봉에 (순수, 미래 안 봄): 끝난 4시간봉 j의 값은 그 4시간봉에 든 마지막 차트 봉부터 보인다.
 * 그 전(같은 4시간봉의 앞 차트 봉 · 지금 만들어지는 4시간봉)은 바로 앞 끝난 4시간봉 값 = 그때 익절 자리 VWMA[j − 1]. ck = 끝난 마지막 4시간봉
 */
export function stepValues(map, vals, ck) {
  const out = new Array(map.idx.length).fill(null);
  for (let i = 0; i < out.length; i++) {
    const j = map.idx[i];
    if (j < 0) continue;
    const jj = j <= ck && map.lastOf[j] === i ? j : Math.min(j, ck + 1) - 1;
    out[i] = jj >= 0 ? (vals[jj] ?? null) : null;
  }
  return out;
}
