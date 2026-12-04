// 워뇨띠 지표 (0.41.0): 순수 계산 (tests.js에서 시험). 그리기는 guides.js의 wonyotti.
// 2018–2021 BitMEX 공개 체결 기록(XBTUSD)에서 진입 직전 5분봉 모양을 아무 때나 고른 시점과 비교해 센 것을 규칙으로 옮겼다.
//  - 지난 1시간 최저(숏 = 최고)에서 진입 33% (아무 때나 10%) · 1시간 동안 평소의 2배 넘게 쏠린 뒤 28% (10%) · 24시간 범위 끝 20% 안 30% (15%)
//  - 첫 주문은 최종 물량의 약 1/6, 2~3분 안에 약 0.4% 불리한 가격에서 더 크게 추가, 평단 +0.3%쯤에서 정리
// 신호는 끝난 봉으로만 정하고 앞의 봉만 본다 (미래 봉 안 봄). 수수료·미끄러짐은 넣지 않는다.

export const W_DEF = { k: 2, edge: 20, gap: 0.4, tp: 0.3, sl: 1.5, hold: 2 };
export const W_STEPS = [1, 2, 3]; // 사다리 비율 1:2:3 → 첫 칸 = 전체의 1/6
const W_SUM = 6;
const H1 = 3600;
const D1 = 86400;
const WEEK = 7 * D1;
const REARM = 1800; // 같은 쪽 신호가 30분 안에 또 맞으면 같은 쏠림으로 보고 새 신호로 안 센다
const MIN_SAMPLES = 24; // '평소 1시간 움직임'을 재려면 1시간 변화가 최소 24개(하루) 있어야 한다
/**
 * 급변 기준 창 (시간): 켜 둔 창 중 하나라도 '평소의 k배'를 넘으면 ①이 맞는다 (② ③은 늘 필요).
 * 1시간은 차트 봉으로 잰다 (typicalMove). 4·24시간의 '평소'는 1시간봉으로 잰다: 1시간마다 잰 |창 변화|의 가운데 값,
 * 4시간 = 앞 7일 (24개 넘게), 24시간 = 앞 30일 (168개 넘게)
 */
export const W_WINS = { 1: { look: WEEK, minp: MIN_SAMPLES }, 4: { look: WEEK, minp: MIN_SAMPLES }, 24: { look: 30 * D1, minp: 168 } };
/** 따라 숏: 1시간 급락이 평소의 k배 넘게 · 거래량 평소의 vol배 넘게 · 1시간 ATR이 평소의 calm배 미만 · 1시간 바닥 → 손절 = 최근 1시간 고점, hold시간이면 정리 */
export const F_DEF = { k: 3, vol: 5, calm: 1.3, hold: 4 };

/** 시작 시각이 t 이하인 마지막 봉 번호 (없으면 −1) */
function atOrBefore(bars, t, hi = bars.length - 1) {
  let lo = 0;
  let r = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].t <= t) {
      r = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return r;
}

/**
 * 1시간 변화: 봉 i 종가 ÷ 1시간 전 봉 종가 − 1 (5분봉이면 12봉 전). 1시간 전 봉 = 시작이 (봉 i 시작 − 1시간) 이하인 마지막 봉.
 * 그 봉이 2시간보다 더 떨어져 있으면 (장이 닫혔던 시간·빈 곳) 잴 수 없어 null
 */
export function hourChanges(bars, n = bars.length) {
  return windowChanges(bars, n, H1);
}

/** w초 변화 (hourChanges를 넓힌 것): 봉 i 종가 ÷ 시작이 (봉 i 시작 − w) 이하인 마지막 봉 종가 − 1. 그 봉이 w + 1시간보다 더 떨어져 있으면 null */
export function windowChanges(bars, n = bars.length, w = H1) {
  const ch = new Array(n).fill(null);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t0 = bars[i].t - w;
    while (j + 1 < i && bars[j + 1].t <= t0) j++;
    if (j < i && bars[j].t <= t0 && bars[i].t - bars[j].t <= w + H1 && bars[j].c > 0) ch[i] = bars[i].c / bars[j].c - 1;
  }
  return ch;
}

/** 끝나는 시각 목록(오름차순)에서 t 이하인 마지막 번호 (없으면 −1) */
function lastEndAtOrBefore(ends, t) {
  let lo = 0;
  let hi = ends.length - 1;
  let r = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (ends[m] <= t) {
      r = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return r;
}

/** 1시간봉 h1로 '평소 w시간 움직임' 재기 준비: 1시간봉마다 끝나는 시각과 |w시간 변화| (못 재면 null) */
export function hourlyMoves(h1, wHours) {
  const ch = windowChanges(h1, h1.length, wHours * H1);
  return { end: h1.map((b) => b.t + H1), v: ch.map((x) => (x == null ? null : Math.abs(x))) };
}

/** 시각 t(차트 봉이 끝난 때)까지 끝난 1시간봉 가운데 look초 안의 값들의 가운데 값 (minp개 미만이면 null) */
export function typicalAt(m, t, look, minp) {
  const vals = [];
  for (let k = lastEndAtOrBefore(m.end, t); k >= 0 && m.end[k] > t - look; k--) if (m.v[k] != null) vals.push(m.v[k]);
  return vals.length >= minp ? median(vals) : null;
}

const median = (a) => {
  const b = [...a].sort((x, y) => x - y);
  return b.length ? b[b.length >> 1] : null;
};

/** 평소 1시간 움직임: 봉 i 앞 7일 동안 1시간마다 잰 |1시간 변화|의 가운데 값 (하루치 미만이면 null) */
export function typicalMove(bars, ch, i) {
  const t = bars[i].t;
  const v = [];
  let prev = -1;
  for (let h = 0; h < 168; h++) {
    const m = h === 0 ? i : atOrBefore(bars, t - h * H1, i);
    if (m < 0 || bars[m].t < t - WEEK) break;
    if (m !== prev && ch[m] != null) v.push(Math.abs(ch[m])); // 장이 닫힌 시간엔 같은 봉이 여러 번 잡히니 한 번만
    prev = m;
  }
  return v.length >= MIN_SAMPLES ? median(v) : null;
}

/**
 * 급변 끝 신호. 봉 i가 끝났을 때 (롱 기준, 숏은 위아래 반대):
 *  ① 급변: 켜 둔 창(wins, 시간) 중 하나라도 최근 w시간 변화 ≤ −k × 평소 w시간 움직임 (W_WINS. 4·24시간은 1시간봉 h1이 있어야 잰다)
 *  ② 1시간 바닥: 봉 i 저가가 최근 1시간(봉 i 포함) 최저
 *  ③ 하루 바닥 쪽: 종가가 최근 24시간 범위의 아래 edge% 안 (24시간치 봉이 모자라면 안 냄)
 * 같은 쪽으로 30분 안에 또 맞으면 새 신호가 아니다 (쏠림이 이어지는 동안은 첫 봉만).
 * 추가 자리(add) = 이번에 맞은 가장 긴 창 안에 같은 쪽 앞 신호가 있다 (같은 쏠림이 이어지는 중의 다음 자리).
 * opt: {span(봉 초), k, edge(%), shorts, wins([1]), h1(1시간봉), upto(이 봉까지만), from(이 봉부터 낸다)}
 * → [{i, short, entry, ch(%), x(평소의 몇 배), hits:[{w, ch, x}] (맞은 창, 1시간이 있으면 맨 앞), add}]. ch·x = hits[0]
 */
export function findSpikes(bars, opt = {}) {
  const { span = 300, k = W_DEF.k, edge = W_DEF.edge, shorts = true, upto = bars.length - 1, from = 0, wins = [1], h1: hourBars = null } = opt;
  const n = Math.min(bars.length, upto + 1);
  if (n < 2) return [];
  const use1 = wins.includes(1);
  const ch = hourChanges(bars, n);
  const big = hourBars?.length ? wins.filter((w) => w !== 1 && W_WINS[w]).map((w) => ({ w, ch: windowChanges(bars, n, w * H1), m: hourlyMoves(hourBars, w), ...W_WINS[w] })) : [];
  const ef = edge / 100;
  // 30분 앞의 맞음까지 봐야 '이어지는 쏠림'을 알 수 있어서 from보다 조금 앞부터 센다 (추가 자리를 알려면 가장 긴 창만큼 더)
  const back = Math.max(REARM, ...big.map((g) => g.w * H1), use1 ? H1 : 0);
  const evalFrom = Math.max(0, atOrBefore(bars, (bars[Math.min(from, n - 1)]?.t ?? 0) - back - span, n - 1));
  // 1시간·24시간 창의 최저·최고 (시각 기준, 오른쪽 끝 = 봉 i)
  const q1lo = [];
  const q1hi = [];
  const q24lo = [];
  const q24hi = [];
  let s1 = 0;
  let s24 = 0;
  let h1 = 0;
  let h1b = 0;
  let h24 = 0;
  let h24b = 0;
  const push = (q, head, i, better) => {
    while (q.length > head && better(i, q[q.length - 1])) q.pop();
    q.push(i);
  };
  const lastHit = { 1: -Infinity, [-1]: -Infinity };
  const lastSig = { 1: -Infinity, [-1]: -Infinity };
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    const end = b.t + span;
    while (bars[s1].t < end - H1) s1++;
    while (bars[s24].t < end - D1) s24++;
    push(q1lo, h1, i, (a, c) => bars[a].l <= bars[c].l);
    push(q1hi, h1b, i, (a, c) => bars[a].h >= bars[c].h);
    push(q24lo, h24, i, (a, c) => bars[a].l <= bars[c].l);
    push(q24hi, h24b, i, (a, c) => bars[a].h >= bars[c].h);
    while (q1lo[h1] < s1) h1++;
    while (q1hi[h1b] < s1) h1b++;
    while (q24lo[h24] < s24) h24++;
    while (q24hi[h24b] < s24) h24b++;
    if (i < evalFrom) continue;
    if (bars[0].t > end - D1) continue; // 24시간치 봉이 아직 없다
    const lo1 = bars[q1lo[h1]].l;
    const hi1 = bars[q1hi[h1b]].h;
    const lo24 = bars[q24lo[h24]].l;
    const hi24 = bars[q24hi[h24b]].h;
    const rng = hi24 - lo24;
    if (!(rng > 0)) continue;
    const pos = (b.c - lo24) / rng;
    for (const d of shorts ? [1, -1] : [1]) {
      const atEdge = d > 0 ? b.l <= lo1 && pos <= ef : b.h >= hi1 && pos >= 1 - ef;
      if (!atEdge) continue;
      const hits = [];
      if (use1 && ch[i] != null && d * ch[i] < 0) {
        const typ = typicalMove(bars, ch, i);
        if (typ > 0 && -d * ch[i] >= k * typ) hits.push({ w: 1, ch: ch[i] * 100, x: Math.abs(ch[i]) / typ });
      }
      for (const g of big) {
        const c = g.ch[i];
        if (c == null || !(d * c < 0)) continue;
        const typ = typicalAt(g.m, end, g.look, g.minp);
        if (typ > 0 && -d * c >= k * typ) hits.push({ w: g.w, ch: c * 100, x: Math.abs(c) / typ });
      }
      if (!hits.length) continue;
      const fresh = b.t - lastHit[d] > REARM;
      lastHit[d] = b.t;
      if (!fresh) continue;
      const add = b.t - lastSig[d] < Math.max(...hits.map((h) => h.w)) * H1;
      lastSig[d] = b.t;
      if (i >= from) out.push({ i, short: d < 0, entry: b.c, ch: hits[0].ch, x: hits[0].x, hits, add });
    }
  }
  return out;
}

/**
 * 1시간봉 ATR(14, 참값 범위의 단순 평균) — 1시간봉마다. 앞 봉 종가가 없으면 고가 − 저가. → {end:[끝나는 시각], atr:[값 또는 null]}
 */
export function hourAtrs(h1) {
  const atr = new Array(h1.length).fill(null);
  const tr = h1.map((b, k) => {
    const pc = k ? h1[k - 1].c : null;
    return pc == null ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  });
  let sum = 0;
  for (let k = 0; k < h1.length; k++) {
    sum += tr[k];
    if (k >= 14) sum -= tr[k - 14];
    if (k >= 13) atr[k] = sum / 14;
  }
  return { end: h1.map((b) => b.t + H1), atr };
}

/** 시각 t까지 끝난 마지막 1시간봉 ATR ÷ 그 봉까지 30일 동안 1시간봉 ATR의 가운데 값 (360개 미만이면 null) */
export function atrRatioAt(a, t) {
  const e = lastEndAtOrBefore(a.end, t);
  if (e < 0 || !(a.atr[e] > 0)) return null;
  const vals = [];
  for (let k = e; k >= 0 && a.end[k] > a.end[e] - 30 * D1; k--) if (a.atr[k] != null) vals.push(a.atr[k]);
  const med = vals.length >= 360 ? median(vals) : null;
  return med > 0 ? a.atr[e] / med : null;
}

/**
 * 따라 숏 신호 (급락에 올라타는 숏 — 받아 롱과 따로). 봉 i가 끝났을 때:
 *  1시간 변화 ≤ −k × 평소 1시간 움직임 · 거래량 평소의 vol배 이상 (volumeX) · 1시간 ATR이 평소(30일 가운데)의 calm배 미만 (조용하다가 터짐)
 *  · 봉 i 저가가 최근 1시간 최저. 진입 = 종가, 손절 = 최근 1시간(봉 i 포함) 최고가. 30분 다시 무장은 findSpikes와 같다.
 * ATR은 1시간봉 h1로 잰다 (없으면 신호 없음). opt: {span, h1, k, vol, calm, upto, from} → [{i, short: true, follow: true, entry, stop, ch(%), x, vx, ar}]
 */
export function findFollowShorts(bars, opt = {}) {
  const { span = 300, h1 = null, k = F_DEF.k, vol = F_DEF.vol, calm = F_DEF.calm, upto = bars.length - 1, from = 0 } = opt;
  const n = Math.min(bars.length, upto + 1);
  if (n < 2 || !h1?.length) return [];
  const ch = hourChanges(bars, n);
  const atr = hourAtrs(h1);
  const evalFrom = Math.max(0, atOrBefore(bars, (bars[Math.min(from, n - 1)]?.t ?? 0) - REARM - span, n - 1));
  const qlo = [];
  const qhi = [];
  let s1 = 0;
  let hl = 0;
  let hh = 0;
  let lastHit = -Infinity;
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    const end = b.t + span;
    while (bars[s1].t < end - H1) s1++;
    while (qlo.length > hl && bars[i].l <= bars[qlo[qlo.length - 1]].l) qlo.pop();
    qlo.push(i);
    while (qhi.length > hh && bars[i].h >= bars[qhi[qhi.length - 1]].h) qhi.pop();
    qhi.push(i);
    while (qlo[hl] < s1) hl++;
    while (qhi[hh] < s1) hh++;
    if (i < evalFrom || ch[i] == null || !(ch[i] < 0) || b.l > bars[qlo[hl]].l) continue;
    const typ = typicalMove(bars, ch, i);
    if (!(typ > 0) || -ch[i] < k * typ) continue;
    const vx = volumeX(bars, i);
    if (vx == null || vx < vol) continue;
    const ar = atrRatioAt(atr, end);
    if (ar == null || ar >= calm) continue;
    const fresh = b.t - lastHit > REARM;
    lastHit = b.t;
    if (fresh && i >= from) out.push({ i, short: true, follow: true, entry: b.c, stop: bars[qhi[hh]].h, ch: ch[i] * 100, x: -ch[i] / typ, vx, ar });
  }
  return out;
}

/**
 * 따라 숏 진행 (1칸, 사다리 없음): 신호 다음 봉부터 손절선(최근 1시간 고점) 닿음이면 손절 → hold시간이 다 됐으면 그 봉 종가로 정리 (끝난 봉만).
 * → {stop, left(남은 초), end: null | {k, kind:"sl"|"time", price, ret(%), full(= ret, 1칸이 전부)}}. 수수료는 넣지 않는다
 */
export function runFollow(bars, sig, opt = {}, upto = bars.length - 1, closed = upto) {
  const { span = 300, hold = F_DEF.hold } = opt;
  const endT = bars[sig.i].t + span + hold * H1;
  for (let j = sig.i + 1; j <= upto && j < bars.length; j++) {
    const b = bars[j];
    const fin = (kind, price) => {
      const ret = (1 - price / sig.entry) * 100;
      return { stop: sig.stop, left: 0, end: { k: j, kind, price, ret, full: ret } };
    };
    if (b.h >= sig.stop) return fin("sl", sig.stop);
    if (j <= closed && b.t + span >= endT) return fin("time", b.c);
  }
  const j = Math.min(upto, bars.length - 1);
  return { stop: sig.stop, left: Math.max(0, endT - ((bars[j]?.t ?? bars[sig.i].t) + span)), end: null };
}

/**
 * 지금(i번 봉이 끝났을 때) 신호 조건이 얼마나 찼나 — 범례의 '기다리는 중' 글자용.
 * 켜 둔 창(wins)마다 변화와 평소의 몇 배를 잰다 (4·24시간은 1시간봉 h1로). 쪽은 평소 대비 가장 크게 움직인 창이 내렸으면 롱, 올랐으면 숏.
 * → null | {short, w, ch(%), typ(%), x(평소의 몇 배) — 그 창 값, wins:[{w, ch, typ, x}], edge1(1시간 끝), pos(24시간 범위 안 위치 0~1), edge24}
 */
export function spikeCheck(bars, i, opt = {}) {
  const { span = 300, edge = W_DEF.edge, wins = [1], h1 = null } = opt;
  if (!bars[i]) return null;
  const t = bars[i].t;
  const s = Math.max(0, atOrBefore(bars, t - WEEK - 2 * H1, i));
  const sub = bars.slice(s, i + 1);
  const at = sub.length - 1;
  const end = t + span;
  const ws = [];
  const pct = (c, typ) => ({ ch: c == null ? null : c * 100, typ: typ == null ? null : typ * 100, x: c != null && typ > 0 ? Math.abs(c) / typ : null });
  if (wins.includes(1)) {
    const ch = hourChanges(sub);
    if (ch[at] != null) ws.push({ w: 1, ...pct(ch[at], typicalMove(sub, ch, at)) });
  }
  for (const w of wins) {
    if (w === 1 || !W_WINS[w]) continue;
    const c = windowChanges(sub, sub.length, w * H1)[at];
    ws.push({ w, ...pct(c, h1?.length ? typicalAt(hourlyMoves(h1, w), end, W_WINS[w].look, W_WINS[w].minp) : null) });
  }
  const best = ws.filter((x) => x.ch != null).sort((a, b) => (b.x ?? -1) - (a.x ?? -1))[0];
  if (!best) return null;
  const short = best.ch > 0;
  let lo1 = Infinity;
  let hi1 = -Infinity;
  let lo24 = Infinity;
  let hi24 = -Infinity;
  for (let k = sub.length - 1; k >= 0 && sub[k].t >= end - D1; k--) {
    const b = sub[k];
    if (b.t >= end - H1) {
      lo1 = Math.min(lo1, b.l);
      hi1 = Math.max(hi1, b.h);
    }
    lo24 = Math.min(lo24, b.l);
    hi24 = Math.max(hi24, b.h);
  }
  const b = bars[i];
  const pos = hi24 > lo24 ? (b.c - lo24) / (hi24 - lo24) : 0.5;
  return {
    short,
    w: best.w,
    ch: best.ch,
    typ: best.typ,
    x: best.x,
    wins: ws,
    edge1: short ? b.h >= hi1 : b.l <= lo1,
    pos,
    edge24: short ? pos >= 1 - edge / 100 : pos <= edge / 100,
  };
}

/**
 * 거래량 평소의 몇 배 (0.42.0, 딱지에 보여 주기만 — 신호 조건이 아니다):
 * 봉 i까지 1시간 거래량 ÷ 봉 i 앞 7일 동안 1시간마다 잰 1시간 거래량의 가운데 값.
 * 1시간 거래량 = 시작이 (그 봉 시작 − 1시간)보다 뒤인 봉들의 합 (5분봉이면 12봉). 2시간 넘게 빈 곳을 건너는 1시간은 안 센다.
 * 공개 기록에서 워뇨띠 진입의 약 31%가 평소의 2배 넘는 1시간이었다 (아무 때나 15%). 하지만 2배 넘는 신호만 골라도
 * 사다리 성적은 같았다 (바이낸스 BTC 선물 5분봉 2024-10~2026-12: 남긴 것 −0.026% · 뺀 것 −0.025%, 수수료 뺀 뒤) → 규칙에는 안 넣는다.
 * 거래량이 없는 종목·하루치 미만이면 null
 */
export function volumeX(bars, i) {
  if (!bars[i]) return null;
  const t = bars[i].t;
  const s = Math.max(0, atOrBefore(bars, t - WEEK - H1, i));
  const cum = new Float64Array(i - s + 2); // cum[k − s + 1] = s번 ~ k번 봉 거래량 합
  for (let k = s; k <= i; k++) {
    const v = bars[k].v;
    if (!Number.isFinite(v) || v < 0) return null;
    cum[k - s + 1] = cum[k - s] + v;
  }
  /** 봉 m에서 끝나는 1시간 거래량 (그 앞 1시간이 저장 범위 밖이거나 2시간 넘게 비었으면 null) */
  const hourVol = (m) => {
    const a = atOrBefore(bars, bars[m].t - H1, m);
    if (a < s || bars[m].t - bars[a].t > 2 * H1) return null;
    return cum[m - s + 1] - cum[a - s + 1];
  };
  const now = hourVol(i);
  if (now == null) return null;
  const v = [];
  let prev = -1;
  for (let h = 0; h < 168; h++) {
    const m = h === 0 ? i : atOrBefore(bars, t - h * H1, i);
    if (m < 0 || bars[m].t < t - WEEK) break;
    if (m !== prev) {
      const x = hourVol(m);
      if (x != null) v.push(x);
    }
    prev = m;
  }
  const med = v.length >= MIN_SAMPLES ? median(v) : null;
  return med > 0 ? now / med : null;
}

/**
 * 사다리 계획: ① 신호 봉 종가 · ② gap% 불리한 곳 · ③ 2×gap% 불리한 곳, 비율 1:2:3.
 * 손절 = ① 가격에서 sl% · 익절 = 지금까지 찬 칸의 평단 + tp% (칸이 찰수록 익절선이 내려온다 — 롱 기준).
 * 손절보다 너머에 있는 칸은 쓰지 않는다 (ok: false). → {d, steps:[{n, w, price, ok}], stop, tpAt:[칸 1·2·3까지 찼을 때 익절가]}
 */
export function ladderPlan(sig, opt = {}) {
  const { gap = W_DEF.gap, tp = W_DEF.tp, sl = W_DEF.sl } = opt;
  const d = sig.short ? -1 : 1;
  const e = sig.entry;
  const stop = e * (1 - (d * sl) / 100);
  const steps = W_STEPS.map((w, k) => {
    const price = e * (1 - (d * k * gap) / 100);
    return { n: k + 1, w, price, ok: k === 0 || d * (price - stop) > 0 };
  });
  const tpAt = [];
  let q = 0;
  let v = 0;
  for (const s of steps) {
    if (s.ok) {
      q += s.w;
      v += s.w * s.price;
    }
    tpAt.push((v / q) * (1 + (d * tp) / 100));
  }
  return { d, steps, stop, tpAt };
}

/**
 * 사다리 손익비 (0.42.0): 칸이 n개 찼을 때 (익절 − 평단) ÷ (평단 − 손절)과 본전 승률 1 ÷ (1 + 손익비). 수수료 빼기 전.
 * 기본값이면 1칸 0.2 (본전 승률 83%) · 3칸 0.31 (76%) — 아주 자주 이겨야 남는 구조. → [{n, rr, need}] (쓰는 칸만)
 */
export function ladderRR(opt = {}) {
  const plan = ladderPlan({ entry: 100 }, opt);
  const out = [];
  let q = 0;
  let v = 0;
  plan.steps.forEach((s, k) => {
    if (!s.ok) return;
    q += s.w;
    v += s.w * s.price;
    const avg = v / q;
    const rr = (plan.d * (plan.tpAt[k] - avg)) / (plan.d * (avg - plan.stop));
    out.push({ n: s.n, rr, need: 1 / (1 + rr) });
  });
  return out;
}

/**
 * 사다리를 신호 다음 봉부터 upto번 봉까지 따라가 본다 (미래 봉 안 봄). 한 봉 안의 순서는 모르니 보수적으로:
 *  칸 채우기 → 손절선 닿음이면 손절 → (이 봉에서 새 칸이 안 찼을 때만) 익절선 닿음이면 익절 → 시간이 다 됐으면 그 봉 종가로 정리.
 * 시간 = 신호 봉이 끝나고 hold시간. 시간 정리는 끝난 봉(closed번까지)에서만.
 * → {plan, stage(찬 칸 수), avg, tp(지금 익절가), fills:[칸이 찬 봉], left(남은 초, 끝났으면 0), end: null | {k, kind:"tp"|"sl"|"time", price, ret(평단 대비 %), full(계획 물량 전체 대비 %)}}
 */
export function runLadder(bars, sig, opt = {}, upto = bars.length - 1, closed = upto) {
  const { span = 300, hold = W_DEF.hold } = opt;
  const plan = ladderPlan(sig, opt);
  const { d, steps, stop } = plan;
  const endT = bars[sig.i].t + span + hold * H1;
  let st = 1;
  let q = steps[0].w;
  let v = steps[0].w * steps[0].price;
  const fills = [sig.i];
  const state = (j, end = null) => {
    const avg = v / q;
    const left = end ? 0 : Math.max(0, endT - ((bars[j]?.t ?? bars[sig.i].t) + span));
    return { plan, stage: st, avg, tp: plan.tpAt[st - 1], fills, left, end };
  };
  for (let j = sig.i + 1; j <= upto && j < bars.length; j++) {
    const b = bars[j];
    let added = false;
    while (st < steps.length && steps[st].ok && (d > 0 ? b.l <= steps[st].price : b.h >= steps[st].price)) {
      q += steps[st].w;
      v += steps[st].w * steps[st].price;
      fills.push(j);
      st++;
      added = true;
    }
    const avg = v / q;
    const fin = (kind, price) => state(j, { k: j, kind, price, ret: d * (price / avg - 1) * 100, full: (d * (price / avg - 1) * 100 * q) / W_SUM });
    if (d > 0 ? b.l <= stop : b.h >= stop) return fin("sl", stop);
    const tpP = plan.tpAt[st - 1];
    if (!added && (d > 0 ? b.h >= tpP : b.l <= tpP)) return fin("tp", tpP);
    if (j <= closed && b.t + span >= endT) return fin("time", b.c);
  }
  return state(Math.min(upto, bars.length - 1));
}

/** i번 봉까지 끝난 계획들의 성적: 이김(계획 전체 기준 +)·짐 개수와 평균 % (계획 물량 전체 기준) */
export function ladderStats(runs, i) {
  let w = 0;
  let l = 0;
  let sum = 0;
  for (const r of runs) {
    if (!r?.end || r.end.k > i) continue;
    r.end.full > 0 ? w++ : l++;
    sum += r.end.full;
  }
  return { w, l, n: w + l, avg: w + l ? sum / (w + l) : null };
}
