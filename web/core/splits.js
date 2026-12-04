// 주식 분할 맞추기 (0.43.0, 사용자 요청 2026-12-04: SNDK 8:1 분할이 차트에 절벽으로 보였다)
// 계산은 순수 함수(시험 있음), 저장은 meta `종목|splits` 한 줄.
//
// - 본장 주식 분봉: 분할 기록은 Yahoo 일봉을 받을 때 같이 온다. 일봉을 한 번도 안 연 종목은 기록이 없어서
//   4시간봉이 분할 전 가격 그대로 보였다 → 이제 분봉을 열 때도 기록부터 받는다 (data.js splitCheck).
// - Yahoo 분봉(국내 주식 등)은 보정값으로 와서 받을 때 실제 가격으로 바꿔 저장한다. 그때 기록이 없었으면
//   보정값이 실제 가격 자리에 들어가 화면에서 한 번 더 나뉘었다 (알테오젠 1시간봉 8/5 이전) → staleDays로 찾아 고친다.
// - 24h 주식 선물(거래소 무기한선물): 거래소는 같은 계약에서 가격만 바꾸고 옛 봉을 그대로 둔다.
//   본장 주식의 분할 기록(날짜·비율)을 빌리고, 거래소에서 가격이 실제로 그 비율만큼 끊긴 시각 T를 찾아
//   T 전의 봉을 나눈다. 미국 날짜로 자르면 안 된다: SNDK는 바이낸스 11/20 02:00 UTC, 하이퍼리퀴드 01:00, OKX 03:00에 바꿨다 (거래소마다 다르다).
//   T가 봉 한가운데 있는 봉(4시간·일·주봉)은 잘게 쪼갠 봉(1시간, T가 든 시간은 1분)으로 다시 만든다.
import * as db from "./db.js";
import { TF_SEC, isLongTf, periodEnd, splitFactorAt } from "./bars.js";
import { DAY } from "./tz.js";

/**
 * 하이퍼리퀴드 HIP-3(hl:xyz:SNDK)·OKX 주식 선물(instCategory 3) → 미국 종목 id 후보 (0.43.1).
 * 이름만 보고 고른다: 원자재·지수·환율 이름(CL 원유 ↔ 콜게이트, GOLD)도 걸리므로 data.js가 종목 목록과 가격(samePrice)으로 한 번 더 거른다
 * ok = OKX 종목 정보 {cat, base}
 */
export function usTickerOf(id, ok = null) {
  let t = null;
  const m = /^hl:[a-z0-9]+:([A-Z]+)$/.exec(id);
  if (m) t = m[1];
  else if (id.startsWith("ok:")) {
    if (String(ok?.cat) !== "3") return null;
    t = ok.base;
  }
  if (!t || !/^[A-Z]{1,5}$/.test(t)) return null;
  return /^BRK[AB]$/.test(t) ? `BRK-${t[3]}` : t;
}

/**
 * 선물 가격과 주식 가격(둘 다 실제 거래가, 같은 때)이 같은 것으로 볼 만큼 가까운가 (±5%).
 * ±20%로는 모자랐다: 하이퍼리퀴드 CL(원유) 85 ↔ 콜게이트 CL 98 (16%)이 같은 것으로 잡혔다
 */
export const samePrice = (a, b) => a > 0 && b > 0 && Math.abs(Math.log(a / b)) < 0.05;

/** 분할로 볼 만큼 비율이 맞나 (로그 차이): 5% 무상증자는 ±1.6%, 2:1 넘는 분할은 ±20% */
export const cutTol = (r) => Math.min(0.2, Math.abs(Math.log(r)) / 3);

/** 봉이 끝나는 시각 (월봉·년봉은 달력대로) */
export const barEndOf = (tf, t) => (isLongTf(tf) ? periodEnd(tf, t) : t + TF_SEC[tf]);

/**
 * rows(오름차순)에서 가격이 r배 끊긴 곳: 앞 봉 종가 ÷ 이 봉 시가 (봉 사이) 또는 이 봉 시가 ÷ 종가 (봉 안).
 * → {t: 새 가격으로 시작한 봉, inside: 그 봉 안에서 바뀜 (더 잘게 다시 봐야 함), err} | null
 */
export function findCut(rows, r, { from = -Infinity, to = Infinity } = {}) {
  const want = Math.log(r);
  const tol = cutTol(r);
  let best = null;
  const take = (t, inside, a, b) => {
    if (!(a > 0 && b > 0)) return;
    const err = Math.abs(Math.log(a / b) - want);
    if (err < tol && (!best || err < best.err - 1e-12)) best = { t, inside, err };
  };
  for (let i = 0; i < rows.length; i++) {
    const b = rows[i];
    if (b.t < from || b.t > to) continue;
    if (i > 0) take(b.t, false, rows[i - 1].c, b.o);
    take(b.t, true, b.o, b.c);
  }
  return best;
}

/** 한 봉을 p배 (거래량은 1/p배: 주식 수가 늘었다) */
const scaled = (b, p) => ({ t: b.t, o: b.o * p, h: b.h * p, l: b.l * p, c: b.c * p, v: b.v / p });

/**
 * T가 봉 한가운데 든 봉을 잘게 쪼갠 봉으로 다시 만든다.
 * fine: T 앞뒤가 섞이지 않은 봉 [{t, o, h, l, c, v, d(길이 초)}] (1시간봉 + T가 든 시간은 1분봉)
 * starts: {봉 종류: 그 봉 시작 시각} → {봉 종류: {t, o, h, l, c, v, preV(T 앞 실제 거래량), upto(쓴 자료의 끝)}}
 */
export function buildFixes(fine, T, r, starts) {
  const out = {};
  for (const [tf, start] of Object.entries(starts)) {
    const end = barEndOf(tf, start);
    const part = fine.filter((b) => b.t >= start && b.t < end);
    if (!part.length) continue;
    let preV = 0;
    const adj = part.map((b) => {
      if (b.t >= T) return b;
      preV += b.v;
      return scaled(b, 1 / r);
    });
    const last = part[part.length - 1];
    out[tf] = {
      t: start,
      o: adj[0].o,
      h: Math.max(...adj.map((b) => b.h)),
      l: Math.min(...adj.map((b) => b.l)),
      c: adj[adj.length - 1].c,
      v: adj.reduce((s, b) => s + b.v, 0),
      preV,
      upto: last.t + (last.d ?? 60),
    };
  }
  return out;
}

/**
 * T가 들어 있는 봉 하나 (거래소가 준 섞인 봉) → 지금 기준 봉.
 * fix가 그 봉 끝까지 다 있으면 그대로, 그 뒤에 봉이 더 자랐으면 fix에 그 뒤 값(종가, 분할 뒤 쪽 고가·저가)을 잇는다.
 * fix가 없으면 시가만 옛 가격이라 나누고 고가·저가를 시가·종가 사이로 맞춘다 (월봉 조건 검색 등)
 */
export function mixedBar(b, r, fix, end) {
  const up = r > 1; // 분할 = 옛 가격이 더 높다 → 섞인 봉의 고가는 옛 가격, 저가·종가는 새 가격
  if (!fix || fix.t !== b.t) {
    const o = b.o / r;
    return up ? { t: b.t, o, h: Math.max(o, b.c), l: Math.min(o, b.l), c: b.c, v: b.v, k: 1 } : { t: b.t, o, h: Math.max(o, b.h), l: Math.min(o, b.c), c: b.c, v: b.v, k: 1 };
  }
  if (fix.upto >= end) return { t: b.t, o: fix.o, h: fix.h, l: fix.l, c: fix.c, v: fix.v, k: 1 };
  const v = b.v + fix.preV * (r - 1);
  return up ? { t: b.t, o: fix.o, h: Math.max(fix.h, b.c), l: Math.min(fix.l, b.l), c: b.c, v, k: 1 } : { t: b.t, o: fix.o, h: Math.max(fix.h, b.h), l: Math.min(fix.l, b.c), c: b.c, v, k: 1 };
}

/** 맞출 분할만 (끊긴 시각을 찾은 것) */
export const activeCuts = (list) => (list ?? []).filter((s) => s.T != null && s.r > 0 && s.r !== 1);

/** 봉 하나 맞추기 (실시간 봉에도 쓴다). 바뀐 게 없으면 같은 객체 */
export function adjustPerpRow(b, cuts, tf) {
  if (!cuts.length) return b;
  const end = barEndOf(tf, b.t);
  let p = 1;
  let mix = null;
  for (const s of cuts) {
    if (end <= s.T) p /= s.r;
    else if (b.t < s.T) mix = s;
  }
  if (!mix && p === 1) return b;
  let x = mix ? mixedBar(b, mix.r, mix.fixes?.[tf], end) : b;
  if (p !== 1) x = { ...scaled(x, p), k: (x.k ?? 1) * p };
  return x;
}

/**
 * 저장된 실제 거래가 → 지금 기준 가격 (24h 주식 선물). list = 저장된 분할 목록 [{T, r, fixes}].
 * 봉 끝 ≤ T: ÷r (거래량 ×r) · 봉 안에 T: 쪼갠 봉으로 · 그 뒤: 그대로. 고친 봉에는 k(곱한 값)를 단다 (범례 "실제 …")
 */
export function adjustPerp(rows, list, tf) {
  const cuts = activeCuts(list);
  if (!cuts.length || !rows.length) return rows;
  return rows.map((b) => adjustPerpRow(b, cuts, tf));
}

/** 화면 표시용 분할 목록 (분할 표시 마커): [{t: 그날(UTC), r, T}] */
export const planMarks = (list) => activeCuts(list).map((s) => ({ t: Math.floor(s.T / DAY) * DAY, r: s.r, T: s.T }));

const NICE = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 100];
/** 분할·병합처럼 딱 떨어지는 배수인가 (1.8배 넘고 ±4% 안) → 그 배수(병합이면 1/n) | null */
export function niceRatio(q) {
  if (!(q > 0)) return null;
  const big = q >= 1 ? q : 1 / q;
  if (big < 1.8) return null;
  for (const n of NICE) if (Math.abs(Math.log(big / n)) < 0.04) return q >= 1 ? n : 1 / n;
  return null;
}

/**
 * 맞추고 난 화면 봉에 아직 남은 분할 같은 끊김 (기록이 없거나 끊긴 시각을 못 찾은 것) → [{t, ratio}]
 * 앞 봉 종가 ÷ 이 봉 시가, 또는 이 봉 시가 ÷ 종가가 2·3·4·5·8·10배… (±4%)
 */
export function splitLikeJumps(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const b = rows[i];
    const q = (i > 0 && niceRatio(rows[i - 1].c / b.o)) || niceRatio(b.o / b.c);
    if (q) out.push({ t: b.t, ratio: q });
  }
  return out;
}

/**
 * Yahoo 분봉을 분할 기록 없이 받아서 보정값(실제 ÷ 분할 배수)이 실제 가격 자리에 저장된 날 → Map(날짜 값 → 곱할 배수)
 * - 그날 첫 봉 시가가 일봉 시가 ÷ 배수와 딱 맞고 (±2%: 첫 봉 시가 = 일봉 시가),
 * - 마지막 봉 종가도 실제 가격보다 ÷ 배수 쪽에 더 가까울 때 (한쪽만 맞으면 장중 움직임일 수 있다).
 *   종가는 딱 맞추지 않는다: 국내 주식 일봉 종가는 장 마감 동시호가라 마지막 1시간봉 종가와 2~3% 다른 날이 있다 (알테오젠 10일)
 * - 일봉이 없는 날은 앞뒤 날과 이어지는지로 본다: 앞날 종가 ÷ 이날 시가, 다음 날 시가 ÷ 이날 종가가 둘 다 1보다 배수에 가까우면
 *   (앞뒤 날 값은 고칠 날이면 고친 값으로 — 이미 고쳐 둔 날 사이에 남은 날도 찾는다)
 * rows = 분봉(오름차순), daily = Map(날짜 값 → {o, c}) 실제 가격, dayOf(t) = 그 봉의 현지 날짜 값
 */
export function staleDays(rows, daily, splits, dayOf) {
  const byDay = new Map();
  for (const k of rows) {
    const d = dayOf(k.t);
    const x = byDay.get(d);
    if (!x) byDay.set(d, { o: k.o, c: k.c });
    else x.c = k.c;
  }
  const out = new Map();
  const unknown = []; // 일봉이 없어 못 본 날
  for (const [d, x] of byDay) {
    const F = splitFactorAt(splits, d);
    if (F === 1) continue;
    const dd = daily.get(d);
    if (!(x.o > 0 && x.c > 0)) continue;
    if (!dd) {
      unknown.push(d);
      continue;
    }
    const lf = Math.abs(Math.log(F));
    const off = (a, b) => Math.abs(Math.log(a / b));
    if (off(dd.o / x.o, F) < Math.min(0.02, lf / 3) && off(dd.c / x.c, F) < lf / 2) out.set(d, F);
  }
  if (unknown.length) {
    const days = [...byDay.keys()];
    const closer = (q, F) => q > 0 && Math.abs(Math.log(q / F)) < Math.abs(Math.log(q)); // 1보다 F 쪽
    for (const d of unknown) {
      const i = days.indexOf(d);
      const p = days[i - 1];
      const n = days[i + 1];
      if (p == null || n == null) continue;
      const x = byDay.get(d);
      const F = splitFactorAt(splits, d);
      const prevClose = byDay.get(p).c * (out.get(p) ?? 1);
      const nextOpen = byDay.get(n).o * (out.get(n) ?? 1);
      if (closer(prevClose / x.o, F) && closer(nextOpen / x.c, F)) out.set(d, F);
    }
  }
  return out;
}

/** 주봉 시작 시각 (weekOff = 거래소 주봉이 시작하는 요일, 1970-01-01 목요일부터 초: 월요일 = 4일) */
export const weekStartOf = (t, weekOff = 4 * DAY) => t - ((((t - weekOff) % (7 * DAY)) + 7 * DAY) % (7 * DAY));

/** 거래소에서 받는 봉 종류 중 T가 한가운데 드는 것 → {봉 종류: 그 봉 시작} */
export function mixedStarts(T, tfs, weekOff) {
  const out = {};
  for (const tf of tfs) {
    if (isLongTf(tf)) continue;
    const start = tf === "1W" ? weekStartOf(T, weekOff) : Math.floor(T / TF_SEC[tf]) * TF_SEC[tf];
    if (start !== T) out[tf] = start;
  }
  return out;
}

/**
 * 분할 하나의 끊긴 시각 찾기 (거래소에 묻는다). page(tf, from, to) = 그 사이 거래소 봉.
 * s = {t: 분할일(본장 날짜 값), r} → {day, r, T, fixes, at} · 끊긴 곳을 못 찾으면 T: null, why: "none"
 * 앞뒤 이틀(+사흘)에서 1시간봉으로 찾고, 한 시간 안에서 바뀌었으면 그 시간을 1분봉으로 다시 본다.
 * 쪼갠 봉은 T가 든 주(주봉) 전체가 필요해서 1시간봉을 앞뒤 열흘쯤 한 번에 받는다
 */
export async function locateCut(page, s, { now, tfs, weekOff = 4 * DAY }) {
  const base = { day: s.t, r: s.r, at: now };
  const from = s.t - 9 * DAY;
  const to = Math.min(now, s.t + 10 * DAY);
  const h1 = (await page("1h", from, to)).filter((b) => b.t >= from && b.t < to).sort((a, b) => a.t - b.t);
  const hit = findCut(h1, s.r, { from: s.t - 2 * DAY, to: s.t + 3 * DAY });
  if (!hit) return { ...base, T: null, why: "none" };
  let T = hit.t;
  let fine = h1.map((b) => ({ ...b, d: 3600 }));
  if (hit.inside) {
    const m1 = (await page("1m", hit.t, hit.t + 3600)).filter((b) => b.t >= hit.t && b.t < hit.t + 3600).sort((a, b) => a.t - b.t);
    const m = m1.length ? findCut(m1, s.r) : null;
    if (m) {
      T = m.t;
      fine = [...fine.filter((b) => b.t !== hit.t), ...m1.map((b) => ({ ...b, d: 60 }))].sort((a, b) => a.t - b.t);
    }
  }
  return { ...base, T, fixes: buildFixes(fine, T, s.r, mixedStarts(T, tfs, weekOff)) };
}

/**
 * 다시 찾아야 하나 (지난번에 찾고 30분 넘게 지났을 때만):
 * 못 찾은 것은 분할일 뒤 사흘까지 (거래소가 아직 안 바꿨을 수 있다),
 * 쪼갠 봉은 만들 때 그 봉이 아직 자라던 중이었으면 (끝나고 한 시간 안에 만든 것도 — 거래소가 늦게 줄 수 있다).
 * 봉이 다 끝난 뒤에 만든 것은 끝에 빈 시간이 있어도 다시 안 찾는다 (거래가 없던 시간)
 */
export function needsRedo(e, nowSec) {
  if (!(nowSec - e.at > 1800)) return false;
  if (e.T == null) return e.why === "none" && e.at < e.day + 3 * DAY;
  return Object.entries(e.fixes ?? {}).some(([tf, f]) => f.upto < barEndOf(tf, f.t) && e.at < barEndOf(tf, f.t) + 3600);
}

// ── 저장 (meta `종목|splits` = {v, stock, list, checked}) ──
const plans = new Map(); // 종목 → 저장된 것 (읽을 때마다 저장소에 묻지 않게)
export async function planOf(id) {
  if (!plans.has(id)) plans.set(id, (await db.metaGet(`${id}|splits`).catch(() => null)) ?? null);
  return plans.get(id);
}
export async function savePlan(id, plan) {
  plans.set(id, plan);
  await db.metaSet(`${id}|splits`, plan);
}
