// 🔎 조건 검색 (0.39.0): 관심종목을 본장 일봉으로 훑어서 조건에 걸린 종목만 보여 준다.
// - 주식·지수만: 저장된 일봉(Yahoo)이 정규장 봉이라 시간외·24시간 가격이 안 섞인다. 코인·선물·환율은 뺀다.
// - 장중이면 오늘 봉의 종가를 지금 가격으로 고쳐서 본다 ("장중 · 지금 가격 기준"). 장 밖이면 저장된 봉 그대로 (확정).
// - 계산(maCross·withQuote)은 순수 함수라 시험한다. 조건은 나중에 더 붙인다 (SCAN_CONDS).
import * as C from "../indicators/calc.js";
import { describe } from "./symbols.js";
import { loadSeries } from "./series.js";
import { tradingSpan } from "./session.js";
import { localDay } from "./tz.js";
import { krxOf } from "./krw.js";
import * as BN from "../sources/binance.js";
import * as Y from "../sources/yahoo.js";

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
];
export const SCAN_LENS = [5, 10, 20, 60, 120, 200];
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

/** 조건 한 줄 설명: "종가가 20일선 위로 돌파 · 최근 3일 안" */
export function condText({ cond, len, within }) {
  const what = cond === "ma_down" ? `종가가 ${len}일선 아래로 이탈` : `종가가 ${len}일선 위로 돌파`;
  const when = within > 1 ? `최근 ${within}일 안` : "오늘(마지막 봉)";
  return `${what} · ${when}`;
}

/**
 * 관심종목 훑기. 일봉이 10분 넘게 묵었으면 먼저 이어 받는다 (data.ensure가 알아서 건너뜀).
 * @param ids   종목 id 목록 (관심종목)
 * @param o     {cond, len, within}
 * @param env   {data, onProgress(i, n, info)}
 * @returns {rows: [{id, from, info, r, live, err}], skipped: [관심종목 id]}
 */
export async function runScan(ids, o, { data, onProgress } = {}) {
  const bn = await BN.symbols().catch(() => new Map());
  const { targets: list, skipped } = scanTargets(ids, bn);
  const fromOf = new Map(list.map((x) => [x.id, x.from]));
  const targets = list.map((x) => describe(x.id));
  // 정규장 1분봉 마지막 값 (spark는 프리·애프터를 빼고 준다). Yahoo 일봉이 아직 안 낸 마지막 정규장을 채운다
  const spark = await Y.spark(targets.map((i) => i.yahoo).filter(Boolean)).catch(() => new Map());
  const now = Date.now() / 1000;
  const rows = [];
  let done = 0;
  const one = async (info) => {
    const from = fromOf.get(info.id);
    let err = null;
    try {
      await data.ensure(info, "1D");
    } catch (e) {
      err = String(e?.message ?? e); // 못 받아도 저장된 봉으로는 본다
    }
    try {
      const { bars } = await loadSeries(info, "1D", { basis: "split" });
      // 실시간 현재가(관심종목이면 토스·알파카·Yahoo)와 spark 중 정규장 안에서 나온 가장 새 값
      const q = [data.quote(info.id), spark.get(info.yahoo)].filter((x) => x?.price && x.ts && spanAt(info, x.ts)).sort((a, b) => b.ts - a.ts)[0];
      const lv = withQuote(bars, q, info.dayTz, q ? spanAt(info, q.ts) : null);
      // 장중 = 지금 정규장이 열려 있고 마지막 봉이 오늘 봉 (아직 안 끝남)
      const lastT = lv.bars.length ? lv.bars[lv.bars.length - 1].t : null;
      lv.live = !!tradingSpan(info, now) && lastT === localDay(info.dayTz, now);
      // 일봉이 하나도 없으면(받기 실패) 봉 모자람이 아니라 못 읽음으로
      if (!bars.length) throw new Error(err ?? "일봉이 없어요");
      rows.push({ id: info.id, from, info, r: maCross(lv.bars, { len: o.len, dir: o.cond === "ma_down" ? "down" : "up", within: o.within }), live: lv.live, err });
    } catch (e) {
      rows.push({ id: info.id, from, info, r: null, live: false, err: String(e?.message ?? e) });
    }
    onProgress?.(++done, targets.length, info);
  };
  // 3개씩 (Yahoo를 한꺼번에 두드리지 않게)
  for (let i = 0; i < targets.length; i += 3) await Promise.all(targets.slice(i, i + 3).map(one));
  const order = new Map(targets.map((x, i) => [x.id, i]));
  rows.sort((a, b) => order.get(a.id) - order.get(b.id));
  return { rows, skipped };
}
