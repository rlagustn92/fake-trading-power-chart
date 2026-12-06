// 자동 박스 (0.49.0) — 규칙으로 찾는 참고용, 사람 눈과 다를 수 있다
// 박스 = 위·아래 끝을 번갈아 여러 번 건드리며 옆으로 가는 구간.
// 끝난 봉을 앞에서부터 한 번 훑으며 그 봉까지의 봉으로만 정한다 (미래 봉 안 씀 → 그때 봤어도 똑같이 보였을 박스).
//
// [찾기] 박스가 없을 때, 봉 i마다:
//   1) 확정된 고점·저점(왼쪽 n봉보다 확실히, 오른쪽 n봉보다 높거나 같게 — 같은 값이 이어지면 왼쪽 것. 오른쪽 n봉이 생긴 것만)을 시작 후보로. 시작~i 모든 봉의 고가 최고 = 위 끝, 저가 최저 = 아래 끝
//   2) 위 끝에서 띠(높이의 20%, 적어도 ATR×0.3) 안의 고점 = 위 터치, 아래 끝 띠 안의 저점 = 아래 터치. 시작점도 터치여야
//   3) 터치를 시간순으로 놓고 같은 쪽이 이어지면 하나로 센다 → 번갈아 touch번(기본 4: 위·아래·위·아래) 이상
//   4) 높이 = ATR(14)의 1.5~maxAtr배, 폭(시작~i) minBars봉 이상. 여럿이면 번갈아 친 횟수가 많은 것, 같으면 긴 것
// [이어 가기] 찾은 뒤로는 위·아래 끝을 고정한다. 종가가 박스 안이면 이어지고(꼬리만 나간 건 그대로),
//   새로 확정된 고점·저점이 띠 안이면 터치를 더한다
// [이탈] 종가가 박스 밖으로 나간 뒤 back봉(기본 3) 안에 종가가 다시 들어오면 가짜 이탈 (박스는 이어짐).
//   back봉 내내 밖이면 진짜 이탈 → 박스 끝. 다음 박스는 이탈한 봉부터 찾는다
// [채점] (지난 박스, 지나고 나서 보는 것) 진짜 이탈 뒤 박스 폭만큼(적어도 20봉):
//   이탈한 쪽으로 박스 높이만큼 가면 "목표", 그 전에 종가가 박스 가운데를 넘어 되돌아오면 "실패".
//   가짜 이탈 뒤: 다시 그쪽으로 종가가 나가기 전에 반대쪽 띠에 닿으면 "반대 끝까지"
import { pivots, atr } from "./calc.js";

export const PRIOR_NAME = { up: "오른 뒤 박스", down: "내린 뒤 박스", flat: "박스" };

/** 꼭짓점 목록 [{i, side}] (side 1 = 고점, −1 = 저점), 봉 번호 순. 고가 · 저가의 피벗 (봉 끝에 같은 값이 붙는 코인 가격 단위에서도 잡히게) */
function swingsOf(bars, n) {
  const up = pivots(bars.map((b) => b.h), n, n).hi;
  const dn = pivots(bars.map((b) => b.l), n, n).lo;
  const sw = [...up.map((i) => ({ i, side: 1 })), ...dn.map((i) => ({ i, side: -1 }))];
  sw.sort((x, y) => x.i - y.i || y.side - x.side);
  return sw;
}

/** sw에서 봉 번호가 a 이상인 첫 자리 */
function lowerBound(sw, a) {
  let lo = 0;
  let hi = sw.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sw[m].i < a) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/**
 * 봉 i에서 끝나는 박스 찾기 (봉 i까지만 본다). 없으면 null
 * @returns {{start, hi, lo, band, touches: {i, side}[], runs, found}}
 */
export function findBox(bars, i, { n = 2, lookback = 200, touch = 4, minBars = 20, maxAtr = 10, minStart = 0, sw = null, atrs = null } = {}) {
  if (i < 30 || i >= bars.length) return null;
  const a = atrs ?? atr(bars, 14);
  const A = a[i];
  if (!(A > 0)) return null;
  const S = sw ?? swingsOf(bars, n);
  const from = Math.max(minStart, i - lookback);
  const q0 = lowerBound(S, from);
  const q1 = lowerBound(S, i - n + 1); // 오른쪽 n봉이 생긴 꼭짓점만 (i − n까지)
  if (q1 - q0 < touch) return null;
  let hi = -Infinity;
  let lo = Infinity;
  let k = i + 1;
  let best = null;
  for (let q = q1 - 1; q >= q0; q--) {
    const s = S[q].i;
    while (k > s) {
      k--;
      if (bars[k].h > hi) hi = bars[k].h;
      if (bars[k].l < lo) lo = bars[k].l;
    }
    const H = hi - lo;
    if (H > maxAtr * A) break; // 더 앞으로 가면 더 높아지기만 한다
    if (H < 1.5 * A || i - s < minBars) continue;
    const band = Math.max(0.2 * H, 0.3 * A);
    const isTouch = (w) => (w.side > 0 ? bars[w.i].h >= hi - band : bars[w.i].l <= lo + band);
    if (!isTouch(S[q])) continue;
    const touches = [];
    let runs = 0;
    let prev = 0;
    for (let r = q; r < q1; r++) {
      const w = S[r];
      if (!isTouch(w)) continue;
      touches.push(w);
      if (w.side !== prev) {
        runs++;
        prev = w.side;
      }
    }
    if (runs < touch) continue;
    const score = runs * 1e6 + (i - s);
    if (!best || score > best.score) best = { score, start: s, hi, lo, band, touches, runs, found: i };
  }
  if (best) delete best.score;
  return best;
}

/** 박스로 오기 전 움직임: 시작 앞 (찾을 때의 박스 폭만큼, 적어도 20봉)에서 박스 높이의 절반보다 더 아래(위)에서 왔으면 up(down) */
export function priorOf(bars, b) {
  const H = b.hi - b.lo;
  const m = Math.max(20, b.found - b.start);
  const a = Math.max(0, b.start - m);
  if (b.start - a < 5) return "flat";
  let mn = Infinity;
  let mx = -Infinity;
  for (let k = a; k < b.start; k++) {
    if (bars[k].l < mn) mn = bars[k].l;
    if (bars[k].h > mx) mx = bars[k].h;
  }
  const up = b.lo - mn;
  const dn = mx - b.hi;
  if (up > 0.5 * H && up > dn) return "up";
  if (dn > 0.5 * H && dn > up) return "down";
  return "flat";
}

/**
 * 끝난 봉(마지막 봉 빼고)을 훑어 박스들을 찾는다. 최근 maxScan봉까지만 (기본 = 불러온 봉 전부, 0.52.0 사용자: "뒤로 보는 대로 다 계산해줘").
 * 6만 봉을 처음부터 훑어도 약 0.02초. 차트를 뒤로 넘겨 옛 봉이 더 불러와지면 첫 봉이 바뀌어 처음부터 다시 훑는다
 * prev(앞의 결과 state)를 넘기면 새 봉만 이어서 훑는다 (첫 봉·설정이 같고, 훑은 마지막 봉이 그대로일 때)
 * @returns {{cur, past: [], state}} cur = 지금 이어지는 박스 (없으면 null)
 *   박스: {start, hi, lo, band, touches, runs, found, prior, end(마지막 안쪽 봉), fakes: [{i, up, back}], out(나간 중: {i, up}), breakout: {i, up}}
 */
export function scanBoxes(bars, opt = {}, prev = null, maxScan = Infinity) {
  const { n = 2, back = 3, lookback = 200 } = opt;
  const last = bars.length - 2; // 마지막 봉은 아직 만드는 중
  const key = `${bars[0]?.t}|${n}|${back}|${lookback}|${opt.touch}|${opt.minBars}|${opt.maxAtr}`;
  const same = prev && prev.key === key && prev.done <= last && bars[prev.done]?.t === prev.doneT;
  const sw = swingsOf(bars, n);
  const atrs = atr(bars, 14);
  const isUp = new Set();
  const isDn = new Set();
  for (const w of sw) (w.side > 0 ? isUp : isDn).add(w.i);
  const o = { ...opt, n, lookback, sw, atrs };
  const i0 = Math.max(30, last - maxScan);
  const st = same ? prev : { key, done: i0 - 1, cur: null, past: [], minStart: Math.max(0, i0 - lookback) };
  for (let i = st.done + 1; i <= last; i++) {
    let cur = st.cur;
    if (!cur) {
      const f = findBox(bars, i, { ...o, minStart: st.minStart });
      if (f) st.cur = { ...f, prior: priorOf(bars, f), end: i, fakes: [], out: null, breakout: null, side: f.touches[f.touches.length - 1].side };
      continue;
    }
    // 새로 확정된 꼭짓점이 띠 안이면 터치
    const j = i - n;
    if (j > cur.touches[cur.touches.length - 1].i) {
      const add = (side) => {
        cur.touches.push({ i: j, side });
        if (side !== cur.side) {
          cur.runs++;
          cur.side = side;
        }
      };
      if (isUp.has(j) && bars[j].h >= cur.hi - cur.band) add(1);
      if (isDn.has(j) && bars[j].l <= cur.lo + cur.band) add(-1);
    }
    const c = bars[i].c;
    const inside = c <= cur.hi && c >= cur.lo;
    if (cur.out) {
      if (inside) {
        cur.fakes.push({ i: cur.out.i, up: cur.out.up, back: i });
        cur.out = null;
        cur.end = i;
      } else if (i - cur.out.i >= back) {
        cur.breakout = cur.out;
        cur.out = null;
        st.past.push(cur);
        st.minStart = cur.breakout.i;
        st.cur = null;
      }
      continue;
    }
    if (inside) cur.end = i;
    else cur.out = { i, up: c > cur.hi };
  }
  st.done = Math.max(st.done, last);
  st.doneT = bars[st.done]?.t;
  return { cur: st.cur, past: st.past, state: st };
}

/**
 * 지난 박스 채점 (이탈 뒤를 본다 = 지나고 나서 아는 것. 박스를 찾는 데는 안 씀)
 * @returns {{target: "hit"|"fail"|"none"|"open"|null, fakeOpp: number}} target null = 진짜 이탈 없음, open = 아직 기다리는 중
 */
export function gradeBox(b, bars) {
  const H = b.hi - b.lo;
  const mid = (b.hi + b.lo) / 2;
  const T = Math.max(20, b.end - b.start);
  const out = { target: null, fakeOpp: 0 };
  if (b.breakout) {
    const { i, up } = b.breakout;
    const goal = up ? b.hi + H : b.lo - H;
    let r = null;
    for (let k = i; k <= Math.min(bars.length - 1, i + T) && !r; k++) {
      if (up ? bars[k].h >= goal : bars[k].l <= goal) r = "hit";
      else if (up ? bars[k].c < mid : bars[k].c > mid) r = "fail";
    }
    out.target = r ?? (i + T > bars.length - 1 ? "open" : "none");
  }
  for (const f of b.fakes) {
    const end = Math.min(bars.length - 1, f.back + T);
    for (let k = f.back; k <= end; k++) {
      if (f.up ? bars[k].l <= b.lo + b.band : bars[k].h >= b.hi - b.band) {
        out.fakeOpp++;
        break;
      }
      if (f.up ? bars[k].c > b.hi : bars[k].c < b.lo) break;
    }
  }
  return out;
}

/**
 * 박스 손익비 (0.54.0, 사용자 "손익비 표시넣구"): 계산만 보여 주는 것 (매매 신호 아님).
 * 가격이 박스 가운데 아래(같음 포함)면 롱, 위면 숏. 손절 = 박스 끝 너머 ATR × stopAtr (0.2 = 제가 정한 값, 설정),
 * 1차 목표 = 박스 가운데, 2차 = 반대쪽 띠 안쪽 선.
 *  band = 띠 안쪽 선에 지정가로 (들어갈 때 지정가 수수료) · now = 지금 가격에 시장가 (미끄러짐 + 시장가 수수료, 박스 안이고 1차 목표 전일 때만)
 * 나갈 때: 목표 = 지정가 수수료, 손절 = 시장가 (미끄러짐 + 시장가 수수료) — 💰 엔진(rrRead)과 같은 셈.
 * r = {taker, maker, slip} 비율 (engine.rules 모양)
 * @returns {{side, stop, t1, t2, band: Leg, now: Leg|null}} Leg = {entry, rr1, rr2, need1, need2, cost, riskPct} · 계산이 안 되면 null
 *   rr = 가격만으로 (목표 − 진입) ÷ (진입 − 손절) · need = 수수료까지 넣은 본전 승률 · cost = 손절 때 잃는 돈 중 수수료·미끄러짐 몫
 */
export function boxRR(b, price, A, { stopAtr = 0.2, r = { taker: 0.0009, maker: 0.0003, slip: 0.0001 } } = {}) {
  if (!b || !(b.hi > b.lo) || !(price > 0)) return null;
  const mid = (b.hi + b.lo) / 2;
  const side = price <= mid ? 1 : -1;
  const pad = (A > 0 ? A : 0) * stopAtr;
  const stop = side > 0 ? b.lo - pad : b.hi + pad;
  const t1 = mid;
  const t2 = side > 0 ? b.hi - b.band : b.lo + b.band;
  const leg = (entry, market) => {
    const e = market ? entry * (1 + side * r.slip) : entry;
    const risk = side * (e - stop);
    if (!(risk > 0)) return null;
    const fin = e * (market ? r.taker : r.maker);
    const sx = stop * (1 - side * r.slip);
    const loss = side * (e - sx) + fin + sx * r.taker;
    const win = (t) => side * (t - e) - fin - t * r.maker;
    const need = (t) => (win(t) > 0 ? loss / (win(t) + loss) : 1);
    const rr = (t) => Math.max(0, side * (t - e)) / risk;
    return { entry: e, rr1: rr(t1), rr2: rr(t2), need1: need(t1), need2: need(t2), cost: Math.min(1, Math.max(0, (loss - risk) / loss)), riskPct: (risk / e) * 100 };
  };
  const band = leg(side > 0 ? b.lo + b.band : b.hi - b.band, false);
  if (!band) return null;
  const inside = price <= b.hi && price >= b.lo && side * (t1 - price) > 0;
  return { side, stop, t1, t2, band, now: inside ? leg(price, true) : null };
}

/** 박스 안 매물대: 박스 봉들의 저가·고가를 박스 안으로 잘라 rows칸에 나눠 담기 → calc.volumeProfile 모양 {lo, hi, step, vol, buy, poc} */
export function boxProfile(bars, b, endIdx, rows = 12) {
  const H = b.hi - b.lo;
  if (!(H > 0)) return null;
  const step = H / rows;
  const vol = new Array(rows).fill(0);
  const buy = new Array(rows).fill(0);
  const cellOf = (p) => Math.max(0, Math.min(rows - 1, Math.floor((p - b.lo) / step)));
  for (let i = b.start; i <= Math.min(endIdx, bars.length - 1); i++) {
    const x = bars[i];
    if (!(x.v > 0)) continue;
    const l = Math.min(Math.max(x.l, b.lo), b.hi);
    const h = Math.max(Math.min(x.h, b.hi), b.lo);
    const ka = cellOf(l);
    const kz = cellOf(h);
    const span = h - l;
    const up = x.c >= x.o;
    for (let k = ka; k <= kz; k++) {
      const part = ka === kz || !(span > 0) ? 1 : Math.max(0, Math.min(h, b.lo + (k + 1) * step) - Math.max(l, b.lo + k * step)) / span;
      vol[k] += x.v * part;
      if (up) buy[k] += x.v * part;
    }
  }
  let poc = 0;
  for (let k = 1; k < rows; k++) if (vol[k] > vol[poc]) poc = k;
  if (!(vol[poc] > 0)) return null;
  return { lo: b.lo, hi: b.hi, step, vol, buy, poc };
}
