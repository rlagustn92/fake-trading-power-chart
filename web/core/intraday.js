// 분봉·무기한선물 받기·이어 받기 (SPEC §2.3~2.5, §2.9)
// 저장하는 봉 (나머지 봉은 화면에서 이것들로 만든다):
//   미국 주식·ETF (Alpaca): 1m(최근 12개월), 5m(2016년부터) → 15m·1h·4h는 5m에서
//   Yahoo 분봉 (국내·지수·환율·선물): 1m(30일), 5m(60일), 1h(2년)를 받을 수 있는 만큼, 켤 때마다 이어서 쌓는다
//   무기한선물: 거래소 봉 7가지를 그대로
import * as db from "./db.js";
import * as A from "../sources/alpaca.js";
import * as Y from "../sources/yahoo.js";
import * as HL from "../sources/hyperliquid.js";
import * as BN from "../sources/binance.js";
import * as OK from "../sources/okx.js";
import * as KIS from "../sources/kis.js";
import { TF_SEC, splitList, splitFactorAt, filterSession, aggregate } from "./bars.js";
import { KR_RTH } from "./symbols.js";
import { DAY, parseYmd, localDay } from "./tz.js";
import { createLiveGate, fillHole } from "./holes.js";
import { staleDays } from "./splits.js";
import { logInfo } from "../platform.js";

/** 화면 봉 → 저장 봉 */
export const BASE_TF = {
  alpaca: { "1m": "1m", "3m": "1m", "5m": "5m", "15m": "5m", "30m": "5m", "1h": "5m", "4h": "5m" },
  yahoo: { "1m": "1m", "3m": "1m", "5m": "5m", "15m": "5m", "30m": "5m", "1h": "1h", "4h": "1h" }, // 30분봉 = 5분봉 6개, 3분봉 = 1분봉 3개 (따로 받지 않는다)
  // 한투 국내 주식 + 프리·애프터 포함 (0.57.0): 저장된 1시간봉은 정규장만 묶은 것이라 1시간 · 4시간봉은 5분봉에서 만든다
  kisExt: { "1m": "1m", "3m": "1m", "5m": "5m", "15m": "5m", "30m": "5m", "1h": "5m", "4h": "5m" },
};

/** ext = 프리·애프터 포함으로 보나 (한투 국내 주식만 저장 봉이 달라진다) */
export function baseTf(info, tf, ext = false) {
  if (info.kind === "perp") return tf;
  if (ext && KIS.kisFor(info)) return BASE_TF.kisExt[tf] ?? null;
  return BASE_TF[info.intraday]?.[tf] ?? null;
}

const now = () => Math.floor(Date.now() / 1000);
const alpacaSym = (id) => id.replace(/-/g, ".");

// ── Alpaca ──
const PARALLEL = 3; // 과거 채우기를 한 종목에 동시에 몇 덩어리씩 (알파카 한도는 Rust가 분당 150번으로 지킨다)

/** 한 종목 저장 봉을 최신으로 (처음이면 정해진 날부터). progress(0~1)로 진행 상황 */
export async function ensureAlpaca(info, tf, cfg, progress = () => {}) {
  if (!A.hasKey()) return 0;
  const sym = info.id;
  const sec = TF_SEC[tf];
  let rng = await db.range(sym, tf);
  // 무료 플랜은 최근 15분 SIP를 못 받는다 → 16분 전 봉 경계까지만 (끝이 잘린 봉을 저장하지 않게)
  const end = Math.floor((now() - 16 * 60) / sec) * sec - 1;
  const first = tf === "1m" ? now() - (cfg.data.intraday_1m_months ?? 12) * 30.5 * DAY : parseYmd(cfg.data.intraday_5m_from ?? "2016-01-01");
  let n = 0;
  const fetchRange = async (start, stop, onPage = (t) => progress((t - start) / (stop - start))) => {
    let token = null;
    do {
      const page = await A.barsPage({ symbols: [alpacaSym(sym)], tf, start, end: stop, pageToken: token });
      const rows = page.bars.get(alpacaSym(sym)) ?? [];
      await db.putBars(sym, tf, rows);
      n += rows.length;
      token = page.next;
      if (rows.length) onPage(rows[rows.length - 1].t);
    } while (token);
  };
  if (!rng) {
    // 처음: 최근 5일을 먼저 → 차트가 바로 지금까지 보인다. 그 앞(과거)은 이어서 뒤에서 채운다
    await fetchRange(Math.max(first, end - 5 * DAY), end);
    rng = await db.range(sym, tf);
    if (!rng) return 0;
  } else if (rng.last + sec < end) {
    await fetchRange(rng.last + sec, end);
  }
  // 과거 채우기: 정한 시작일(1분봉 12개월 전, 5분봉 2016년)까지.
  // 최근 쪽부터 거꾸로 덩어리(1분봉 2달, 5분봉 1년)로 나눠 3개씩 함께 받는다 (한 줄로 받을 때보다 약 3배 빠름).
  // 메타 `${sym}|${tf}|from` = "여기부터 지금까지는 빈틈없이 받았음" → 중간에 꺼도 다음에 거기서 이어서
  const doneKey = `${sym}|${tf}|from`;
  const from = (await db.metaGet(doneKey)) ?? rng.first;
  if (from > first + DAY) {
    const before = n;
    const t0 = Date.now();
    const span = (tf === "1m" ? 61 : 365) * DAY;
    const chunks = [];
    for (let e = from; e > first; e -= span) chunks.push({ s: Math.max(first, e - span), e: e - 1, at: Math.max(first, e - span), ok: false });
    const total = from - first;
    let next = 0;
    let saved = from;
    let failed = false; // 한 덩어리가 실패하면 나머지도 멈춘다 (다음에 saved부터 이어서)
    const pct = () => progress(chunks.reduce((s, c) => s + (c.ok ? c.e - c.s : c.at - c.s), 0) / total);
    const worker = async () => {
      while (!failed && next < chunks.length) {
        const c = chunks[next++];
        try {
          await fetchRange(c.s, c.e, (t) => ((c.at = t), pct()));
        } catch (e) {
          failed = true;
          throw e;
        }
        c.ok = true;
        pct();
        // 최근 쪽부터 끊김 없이 다 받은 곳까지 표시
        let b = saved;
        for (const k of chunks) {
          if (!k.ok) break;
          b = k.s;
        }
        if (b < saved) await db.metaSet(doneKey, (saved = b));
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, chunks.length) }, worker));
    await db.metaSet(doneKey, first);
    logInfo(`[alpaca] ${sym} ${tf} 과거 ${n - before}봉 채움 · ${Math.round((Date.now() - t0) / 1000)}초`);
    await fillHoles(sym, tf, fetchRange);
  } else if (!(await db.metaGet(`${sym}|${tf}|holes`))) await fillHoles(sym, tf, fetchRange);
  return n;
}

/** 예전에 받다가 끊겨 생긴 구멍(평일 장이 있었을 텐데 5일 넘게 비어 있는 곳) 한 번 메우기 */
async function fillHoles(sym, tf, fetchRange) {
  const gaps = await db.gaps(sym, tf, 5 * DAY).catch(() => []);
  let added = 0;
  for (const [a, b] of gaps) {
    const before = (await db.range(sym, tf))?.count ?? 0;
    await fetchRange(a + 1, b - 1, () => {});
    added += ((await db.range(sym, tf))?.count ?? 0) - before;
  }
  if (gaps.length) logInfo(`[alpaca] ${sym} ${tf} 빈 곳 ${gaps.length}군데 확인 · ${added}봉 메움`);
  await db.metaSet(`${sym}|${tf}|holes`, 1);
}

/** 이미 받아 둔 여러 종목을 한 번에 이어 받기 (요청 수 절약). 반환: 새로 받은 종목 id 목록 */
export async function catchUpAlpacaMany(infos, tf) {
  if (!A.hasKey() || !infos.length) return [];
  const sec = TF_SEC[tf];
  const end = Math.floor((now() - 16 * 60) / sec) * sec - 1;
  const lasts = new Map();
  for (const info of infos) {
    const r = await db.range(info.id, tf);
    if (r && r.last + sec < end && r.last > end - 5 * DAY) lasts.set(alpacaSym(info.id), { id: info.id, last: r.last });
  }
  if (!lasts.size) return [];
  const start = Math.min(...[...lasts.values()].map((x) => x.last)) + sec;
  const changed = new Set();
  let token = null;
  do {
    const page = await A.barsPage({ symbols: [...lasts.keys()], tf, start, end, pageToken: token });
    for (const [s, rows] of page.bars) {
      const it = lasts.get(s);
      if (!it) continue;
      const fresh = rows.filter((k) => k.t > it.last);
      if (fresh.length) {
        await db.putBars(it.id, tf, fresh);
        changed.add(it.id);
      }
    }
    token = page.next;
  } while (token);
  return [...changed];
}

/** 최근 20분 IEX 1분봉 (화면 표시용, 저장하지 않음) → Map(id → rows) */
export async function alpacaTail(ids) {
  if (!A.hasKey() || !ids.length) return new Map();
  const page = await A.barsPage({ symbols: ids.map(alpacaSym), tf: "1m", start: now() - 20 * 60, feed: "iex" });
  const out = new Map();
  for (const id of ids) out.set(id, page.bars.get(alpacaSym(id)) ?? []);
  return out;
}

// ── Yahoo 분봉 ──
// Yahoo가 주는 범위 (2026-10-23 확인): 1분 약 30일(한 번에 7일까지), 5분 60일, 1시간 730일.
// 요청 범위 밖의 "지금 봉" 하나를 덧붙여 주므로 범위 안만 쓴다.
const Y_TF = { "1m": ["1m", 7, 29], "5m": ["5m", 59, 59], "1h": ["60m", 729, 729] }; // [interval, 한 번에 받는 날, 거슬러 갈 수 있는 날]

/** Yahoo 분봉은 분할 반영 값 → 저장소에는 실제 거래가로 (일봉과 같은 규칙, SPEC §2.4) */
async function rawConverter(info) {
  if (!info.splits) return (rows) => rows;
  const splits = splitList(await db.getEvents(info.id));
  if (!splits.length) return (rows) => rows;
  return (rows) =>
    rows.map((k) => {
      const f = splitFactorAt(splits, localDay(info.dayTz, k.t));
      return f === 1 ? k : { t: k.t, o: k.o * f, h: k.h * f, l: k.l * f, c: k.c * f, v: k.v / f };
    });
}

/** before가 있으면 (0.57.0 한투 국내 주식): 받을 수 있는 가장 앞부터 before 전까지만 (한투 1분봉이 있는 곳은 건드리지 않는다) */
export async function ensureYahooIntraday(info, tf, { before = null } = {}) {
  const [interval, chunkDays, maxBack] = Y_TF[tf];
  const sym = info.id;
  const rng = before == null ? await db.range(sym, tf) : null;
  const t = before ?? now();
  // 처음이면 받을 수 있는 가장 앞부터, 아니면 마지막 저장 봉 조금 앞부터. 너무 오래 꺼 뒀으면 받을 수 있는 만큼만(빈 구간은 비워 둔다)
  const from = Math.max(rng ? rng.last - 2 * TF_SEC[tf] : 0, now() - maxBack * DAY);
  const toRaw = await rawConverter(info);
  let total = 0;
  for (let s = from; s < t; s += chunkDays * DAY) {
    const e = Math.min(before ?? t + 60, s + chunkDays * DAY);
    let r;
    try {
      r = await Y.intraday(info.yahoo, interval, { from: s, to: e });
    } catch (err) {
      console.warn("[yahoo] 분봉", sym, tf, err.message);
      continue;
    }
    const rows = toRaw(Y.rows(r).filter((k) => k.t >= s && k.t < e));
    await db.putBars(sym, tf, rows);
    total += rows.length;
  }
  if (!rng && total) logInfo(`[yahoo] ${sym} ${tf} 처음 ${total}봉 저장`);
  return total;
}

// ── 한투 국내 분봉 (0.57.0 · 0.57.1) ──
// 사용자 결정 (2026-12-07): 국내 주식 분봉은 한투 1분봉으로 → 프리(08:00) · 애프터(~20:00)까지.
// 0.57.1 (사용자: "정규장은 KRX"): 두 줄로 받아 시각으로 나눠 합친다 (kisMarketAt).
//   정규장 09:00~15:30 (KR_RTH) = KRX(J) 1분봉 → 야후 · 토스 차트와 같은 봉
//     (12/1~12/4 삼성전자 · 하이닉스 대조: 5분 · 1시간봉 거래량 1.000배, 가격은 야후 자료가 빈 15시 봉 말고 같음)
//   프리 08:00~08:49 · 애프터 15:40~19:59 = 넥스트레이드(NX) 1분봉. 넥스트레이드에 없는 종목은 NX가 빈 목록으로 답한다 (오류 아님).
//   0.57.0은 통합(UN) 한 줄이었다 → 정규장 봉에 넥스트레이드 체결이 섞여 거래량 1.4~1.5배, 5분봉 종가 약 30%가 조금씩 달랐다.
//   J는 16:00~19:59에도 1분마다 행을 주고, NX는 정규장에도 행을 준다 → 시각에 맞는 쪽 행만 쓴다.
// 저장: 1m = 위 두 줄 합친 것, 5m = 그 1분봉을 묶은 것 (프리·애프터 포함),
//       1h = 정규장(KR_RTH)만 묶은 것 = 예전 야후 1시간봉과 같은 뜻 → 그 앞 2년치 야후 1시간봉과 그대로 이어진다.
// 메타 `종목|kis` = {from, to, end?, v}: from ~ to는 두 줄 다 빈틈없이 받음 (to = 마지막으로 받은 1분, 아직 자라는 중일 수 있어 다음에 다시 받는다),
// end = 한투에 그보다 옛날이 없다 (약 1년), v = KIS_V (v가 없으면 0.57.0 통합 범위 → 다시 받는다).
export const KIS_FIRST_DAYS = 10; // 처음 여는 종목: 최근 10일 (거래일 약 7일 = 요청 약 50번, 1초에 한 번. 첫 쪽은 바로 보인다)
const KIS_MAX_GAP = 30 * DAY; // 이보다 오래 꺼 뒀으면 최근 10일만 받고 그 사이는 비워 둔다 (📥로 채운다)
export const KIS_DEPTH_DAYS = 365; // 한투가 주는 가장 옛날 (약 1년: 2026-12-07에 2025-12-01까지 나옴)
const KIS_PAGE = 120; // 한 번에 오는 1분봉 수
export const KIS_V = 2; // 0.57.1: 정규장 KRX + 프리·애프터 넥스트레이드
// 줄마다 건너뛸 때 닿는 끝 1분: KRX는 15:39 (종가 동시호가 봉은 보통 15:30이지만 늦어지기도 한다: 2026-11-30 삼성전자 15:32),
// 넥스트레이드는 08:59 (프리는 08:49 봉까지지만 넉넉히). 그 사이 1분은 원래 비어 있어 요청이 늘지 않는다
const J_LAST = 15 * 3600 + 39 * 60;
const NX_PRE_LAST = 8 * 3600 + 59 * 60;

/** 이 1분(시작 t)은 어느 시장 1분봉을 쓰나: 정규장(KR_RTH, 09:00 ~ 15:40 전)은 KRX "J", 그 밖은 넥스트레이드 "NX" */
export function kisMarketAt(t) {
  const s = (((t + 9 * 3600) % DAY) + DAY) % DAY;
  return s >= KR_RTH[0] && s < KR_RTH[1] ? "J" : "NX";
}

/**
 * 한 쪽(가장 옛날 1분 oldest)을 받은 뒤 그 줄이 다음에 물을 시각. 안 쓰는 시간대는 건너뛰어 요청을 아낀다:
 * KRX(J)는 15:39 뒤 → 그날 15:39, 09:00 전 → 전날 15:39 · 넥스트레이드(NX)는 09:00 ~ 15:40 전 → 그날 08:59
 */
export function kisNextAt(market, oldest) {
  const x = oldest - 60;
  const day = Math.floor((x + 9 * 3600) / DAY) * DAY - 9 * 3600; // 그날 0시 (한국)
  const s = x - day;
  if (market === "J") {
    if (s > J_LAST) return day + J_LAST;
    if (s < KR_RTH[0]) return day - DAY + J_LAST;
    return x;
  }
  if (s >= KR_RTH[0] && s < KR_RTH[1]) return day + NX_PRE_LAST;
  return x;
}

/** [a, b] (유닉스 초) 안에 그 시장 시간의 1분이 있나 (주말은 따지지 않는다: 물어보면 빈 답일 뿐) */
export function kisMarketBetween(market, a, b) {
  if (b < a) return false;
  if (b - a >= DAY || kisMarketAt(a) === market) return true;
  const open = market === "J" ? KR_RTH[0] : KR_RTH[1]; // 그 시장 시간이 시작하는 시각 (J 09:00 · NX 15:40)
  const day = Math.floor((a + 9 * 3600) / DAY) * DAY - 9 * 3600;
  return [day + open, day + DAY + open].some((x) => x > a && x <= b);
}

/** 1분봉 → 5분봉(전부) · 1시간봉(정규장만). 한국 시각 정시 = UTC 정시라 9시 기준으로 묶으면 정시마다 끊긴다 */
export function kisDerive(rows) {
  return {
    m5: aggregate(rows, 300, "Asia/Seoul", KR_RTH[0]),
    h1: aggregate(filterSession(rows, "Asia/Seoul", KR_RTH), 3600, "Asia/Seoul", KR_RTH[0]),
  };
}

/**
 * 시작 시각이 [a, b)인 5분 · 1시간 묶음만 1분봉으로 다시 만들어 저장 (0.57.1).
 * a 앞에서 시작하는 묶음은 아직 앞부분을 못 받았을 수 있어 건드리지 않는다 → 반쪽 묶음이 저장된 봉(야후 · 전에 만든 것)을 덮지 않는다.
 * (0.57.0은 받다 멈춘 자리 · 1년 끝에서 묶음 하나를 반쪽으로 덮을 수 있었다)
 */
export async function deriveKis(id, a, b) {
  const rows = await db.getBars(id, "1m", { after: Math.floor(a / 3600) * 3600, before: Math.ceil(b / 3600) * 3600, limit: 200000 });
  const { m5, h1 } = kisDerive(rows);
  const inside = (k) => k.t >= a && k.t < b;
  await db.putBars(id, "5m", m5.filter(inside));
  await db.putBars(id, "1h", h1.filter(inside));
}

/** 범위 메타 고치기 (이어 받기와 📥 옛날 받기가 같이 돌 수 있어서 쓰기 직전에 다시 읽어 합친다). fresh = 새로 (합치지 않음) */
async function saveKisCov(id, patch) {
  const cur = patch.fresh ? {} : (await db.metaGet(`${id}|kis`)) ?? {};
  const next = { ...cur, ...patch, v: KIS_V };
  if (cur.from != null && patch.from != null && patch.keepFrom) next.from = Math.min(cur.from, patch.from);
  delete next.keepFrom;
  delete next.fresh;
  if (!next.end) delete next.end;
  await db.metaSet(`${id}|kis`, next);
  return next;
}

/**
 * 한투 1분봉 두 줄(KRX · 넥스트레이드)을 at부터 거꾸로 stopAt까지 (0.57.1).
 * 물을 시각이 더 최근인 줄을 먼저 → 두 줄이 같이 내려간다. 쪽마다 1분봉을 저장하고,
 * 두 줄 다 받은 곳(cover = 두 줄 끝 중 늦은 쪽)이 내려온 만큼만 5분 · 1시간봉을 다시 만든다 (deriveKis).
 * 그 사이에 자기 시장 1분이 없는 줄은 묻지 않는다 (장중 이어 받기에 넥스트레이드 요청을 아낀다).
 * lastResort(e, lane) → true면 그 오류를 "그 줄은 더 옛날이 없음"으로 본다.
 * 반환 {n, pages, cover, newest, end}: cover ~ at은 두 줄 다 받음 · end = KRX 줄이 한투 끝(약 1년)에 닿음. 오류에는 e.cover를 붙여 던진다
 */
export async function walkKis(id, code, { at, stopAt, urgent = false, stop = () => false, onPage = () => {}, lastResort = null, maxPages = Infinity }) {
  const lanes = ["J", "NX"].map((m) => ({ m, at, oldest: at + 60, done: !kisMarketBetween(m, stopAt, at) }));
  for (const l of lanes) if (l.done) l.oldest = -Infinity;
  let cover = at + 60;
  let n = 0;
  let pages = 0;
  let newest = null;
  let end = false;
  while (pages < maxPages && !stop()) {
    const floor = Math.max(stopAt, lanes[0].done ? lanes[0].oldest : -Infinity); // KRX가 끝났으면 넥스트레이드도 거기까지만
    const open = lanes.filter((l) => !l.done && l.oldest > floor);
    if (!open.length) break;
    const l = open.reduce((x, y) => (y.at > x.at ? y : x));
    let rows;
    try {
      rows = (await KIS.minutesAt(code, l.at, { market: l.m, urgent })).filter((k) => k.t <= l.at);
    } catch (e) {
      if (!lastResort?.(e, l)) throw Object.assign(e instanceof Error ? e : new Error(String(e)), { cover });
      rows = [];
    }
    pages++;
    const keep = rows.filter((k) => kisMarketAt(k.t) === l.m);
    if (keep.length) {
      await db.putBars(id, "1m", keep);
      n += keep.length;
      newest = Math.max(newest ?? 0, keep[keep.length - 1].t);
    }
    if (rows.length < KIS_PAGE) {
      // 더 옛날이 없음: 넥스트레이드 줄 = 그 앞은 넥스트레이드 1분봉이 없음 (안 올라간 종목 · 생기기 전), KRX 줄 = 한투 끝 (약 1년)
      l.done = true;
      if (l.m === "NX") l.oldest = -Infinity;
      else {
        if (rows.length) l.oldest = rows[0].t;
        end = true;
      }
    } else {
      l.oldest = rows[0].t;
      l.at = kisNextAt(l.m, rows[0].t);
    }
    const c = Math.max(lanes[0].oldest, lanes[1].oldest);
    if (c < cover) {
      await deriveKis(id, c, cover);
      cover = c;
    }
    await onPage({ oldest: cover, pages });
  }
  return { n, pages, cover, newest, end };
}

/**
 * 한투 1분봉 이어 받기: 지금부터 거꾸로, 저장된 끝(to)에 닿을 때까지 (처음이거나 30일 넘게 꺼 뒀으면 최근 10일).
 * onPage({oldest, pages, first}) = 한 쪽 저장할 때마다. 반환 {n: 받은 1분봉 수, pages, wide: 끝부분보다 앞까지 고쳤나}
 */
export async function ensureKis(info, { onPage = () => {} } = {}) {
  const code = KIS.codeOf(info);
  if (!code) return { n: 0, pages: 0, wide: false };
  let cov = await db.metaGet(`${info.id}|kis`);
  const t = now();
  // 0.57.0(통합 UN)으로 받은 범위는 다시 받는다 (같은 1분 · 묶음은 덮어쓴다). 그 범위가 10일보다 길면 30일까지
  const old = cov && cov.v !== KIS_V ? cov : null;
  if (old) cov = null;
  const cont = cov?.to != null && cov.to >= t - KIS_MAX_GAP;
  const stopAt = cont ? cov.to : Math.max(t - KIS_MAX_GAP, Math.min(t - KIS_FIRST_DAYS * DAY, old?.from ?? Infinity));
  const r = await walkKis(info.id, code, { at: t, stopAt, urgent: true, maxPages: 800, onPage: (p) => onPage({ ...p, first: !cont }) });
  if (r.newest == null) return { n: 0, pages: r.pages, wide: false };
  // 저장된 끝까지 닿았으면 원래 범위에 이어 붙이고, 아니면 이번에 받은 곳부터 새로
  const joined = cont && r.cover <= cov.to;
  await saveKisCov(info.id, joined ? { from: r.cover, to: Math.max(r.newest, cov.to), keepFrom: true } : { from: r.cover, to: r.newest, end: r.end, fresh: true });
  return { n: r.n, pages: r.pages, wide: r.pages > 2 || !joined };
}

/**
 * 📥 한투 옛날 1분봉: 지금 있는 범위(from) 앞을 days일 전까지 (최대 약 1년). 뒷줄로 1초에 한 번씩이라 1년이면 30~40분.
 * onProgress(0~1, 글자), stop() → 멈춤 (다음에 이어서). 반환: 받은 1분봉 수
 */
export async function backfillKis(info, { days = KIS_DEPTH_DAYS, onProgress = () => {}, stop = () => false } = {}) {
  const code = KIS.codeOf(info);
  if (!code) return 0;
  let cov = await db.metaGet(`${info.id}|kis`);
  if (!cov?.from || cov.v !== KIS_V) {
    await ensureKis(info);
    cov = await db.metaGet(`${info.id}|kis`);
    if (!cov?.from) return 0;
  }
  const t = now();
  const target = t - Math.min(days, KIS_DEPTH_DAYS) * DAY;
  if (cov.end || cov.from <= target) return onProgress(1, "다 받았어요"), 0;
  const day = (x) => new Date((x + 9 * 3600) * 1000).toISOString().slice(0, 10);
  let r;
  try {
    r = await walkKis(info.id, code, {
      at: cov.from - 60,
      stopAt: target,
      stop,
      // 1년보다 옛날을 물으면 한투가 오류로 답할 수도 있다 → 그 줄은 끝으로 본다 (인터넷 · 한도 문제는 그대로 던진다)
      lastResort: (e, l) => t - l.at > (KIS_DEPTH_DAYS - 20) * DAY && !/EGW00201|EGW00133|요청 실패|no_key/.test(String(e?.message ?? e)),
      onPage: async ({ oldest, pages }) => {
        if (pages % 10 === 0) await saveKisCov(info.id, { from: oldest, keepFrom: true });
        onProgress(Math.min(0.99, (t - oldest) / (t - target)), `${day(oldest)}까지`);
      },
    });
  } catch (e) {
    if (e?.cover != null && e.cover < cov.from) await saveKisCov(info.id, { from: e.cover, keepFrom: true });
    throw e;
  }
  await saveKisCov(info.id, { from: r.cover, keepFrom: true, ...(r.end ? { end: true } : {}) });
  onProgress(1, stop() ? "멈췄어요 (다시 누르면 이어서 받아요)" : r.end ? "한투에 있는 만큼 다 받았어요 (약 1년)" : "다 받았어요");
  if (r.n) logInfo(`[kis] ${info.id} 옛날 1분봉 ${r.n}개 (${r.pages}번) · ${day(r.cover)}부터`);
  return r.n;
}

/**
 * 한투로 처음 보는 국내 주식: 한투 범위(from) 앞을 야후로 한 번 채운다 (1시간봉 2년 · 5분봉 60일 · 1분봉 30일, 정규장만).
 * 전에는 야후가 이걸 늘 이어 받았다 → 한투로 바꿔도 1시간 · 4시간봉이 2년치 그대로 보이게. 종목 · 봉마다 한 번 (meta `종목|봉|yseed`)
 */
export async function seedYahooBeforeKis(info) {
  const cov = await db.metaGet(`${info.id}|kis`);
  if (!cov?.from) return 0;
  let n = 0;
  for (const tf of ["1h", "5m", "1m"]) {
    const k = `${info.id}|${tf}|yseed`;
    if (await db.metaGet(k)) continue;
    n += await ensureYahooIntraday(info, tf, { before: cov.from }).catch(() => 0);
    await db.metaSet(k, 1);
  }
  if (n) logInfo(`[kis] ${info.id} 한투 범위 앞을 야후로 ${n}봉 채움 (정규장)`);
  return n;
}

// ── 무기한선물 ──
export async function ensurePerp(info, tf) {
  const sym = info.id;
  const rng = await db.range(sym, tf);
  let n = 0;
  if (info.daily === "hyperliquid") {
    const rows = await HL.candles(info.symbol, tf, rng ? rng.last : 0);
    await db.putBars(sym, tf, rows);
    n = rows.length;
  } else {
    // 바이낸스와 OKX는 같은 모양(klines)으로 받는다 (OKX는 sources/okx.js가 100개씩 나눠 받아 1500개로 묶는다)
    const X = info.daily === "okx" ? OK : BN;
    if (!rng) {
      // 처음: 최근 1500개 + 앞으로 두 번 더(일·주·4시간봉은 상장 이후 전부일 때가 많다).
      // OKX는 1500개가 요청 15번이라 처음에는 1500개만 (더 옛날은 차트를 뒤로 밀면 받는다)
      let rows = await X.klines(info.symbol, tf);
      await db.putBars(sym, tf, rows);
      n += rows.length;
      for (let i = 0; i < (X === OK ? 0 : 2) && rows.length === 1500; i++) {
        rows = await X.klines(info.symbol, tf, { endSec: rows[0].t - 1 });
        await db.putBars(sym, tf, rows);
        n += rows.length;
      }
    } else {
      let start = rng.last;
      for (let i = 0; i < 20; i++) {
        const rows = await X.klines(info.symbol, tf, { startSec: start });
        await db.putBars(sym, tf, rows);
        n += rows.length;
        if (rows.length < 1500) break;
        start = rows[rows.length - 1].t;
      }
    }
  }
  return n;
}

/**
 * 실시간 봉 구독 (무기한선물) → 해제 함수. 받은 봉은 저장소에도 쌓는다(5초에 한 번).
 * catchUp이 있으면 (0.31.0) 저장소를 실시간 봉까지 이어 받은 뒤에만 쓴다 (holes.js createLiveGate).
 * 전에는 알림이 켜 둔 실시간 구독이 지금 봉을 먼저 써서, 앱을 꺼 둔 동안이 빈 곳으로 남았다 (2026-11-25 SOXL 5분봉 21시간).
 */
export function subscribePerp(info, tf, cb, { catchUp = null } = {}) {
  let timer = 0;
  const g = createLiveGate({ sec: TF_SEC[tf] ?? 60, catchUp, write: (rows) => db.putBars(info.id, tf, rows).catch(() => {}) });
  const flush = () => {
    timer = 0;
    if (!g.flush()) timer = setTimeout(flush, 5000); // 아직 이어 받는 중 → 조금 뒤에
  };
  const onRow = (row) => {
    g.row(row);
    if (!timer) timer = setTimeout(flush, 5000);
    cb(row);
  };
  const off = info.daily === "hyperliquid" ? HL.subscribeCandles(info.symbol, tf, onRow) : info.daily === "okx" ? OK.subscribeCandles(info.symbol, tf, onRow) : BN.subscribeCandles(info.symbol, tf, onRow);
  return () => {
    off();
    clearTimeout(timer);
    g.flush(); // 이어 받기가 아직이면 쓰지 않는다 (다음에 이어 받기가 가져온다)
  };
}

/** 무기한선물 거래소 봉 [from, to) 한 번에 (0.43.0 분할 시각 찾기용, 몇백 봉 이하) */
export function perpPage(info) {
  if (info.daily === "hyperliquid") return (tf, from, to) => HL.candles(info.symbol, tf, from, to - 1);
  const X = info.daily === "okx" ? OK : BN;
  return (tf, from, to) => X.klines(info.symbol, tf, { startSec: from, endSec: to - 1, limit: Math.min(1500, Math.max(10, Math.ceil((to - from) / TF_SEC[tf]) + 2)) });
}

/**
 * Yahoo 분봉 고치기 (0.43.0): 분할 기록이 없을 때 받은 분봉은 보정값(실제 ÷ 분할 배수)이 실제 가격 자리에 저장됐다.
 * 화면이 한 번 더 나눠서 그 구간이 낮게 보였다 (알테오젠 1시간봉 8/5 이전이 23% 낮게).
 * 그날 첫 시가·마지막 종가가 일봉(실제 가격) ÷ 배수에 맞는 날만 배수를 곱해 다시 저장한다 (고친 날은 다시 맞지 않아서 두 번 고치지 않는다)
 */
export async function repairYahooSplits(info, tf) {
  const splits = splitList(await db.getEvents(info.id));
  const rng = await db.range(info.id, tf);
  if (!splits.length || !rng) return 0;
  const dayOf = (t) => localDay(info.dayTz, t);
  const last = splits.filter((s) => s.t > dayOf(rng.first)).pop();
  if (!last) return 0;
  const rows = await db.getBars(info.id, tf, { before: last.t + DAY, limit: 200000 });
  const daily = new Map((await db.getBars(info.id, "1D", { after: dayOf(rng.first) - DAY, before: last.t + DAY, limit: 200000 })).map((k) => [k.t, k]));
  const days = staleDays(rows, daily, splits, dayOf);
  if (!days.size) return 0;
  const fixed = rows.filter((k) => days.has(dayOf(k.t))).map((k) => {
    const f = days.get(dayOf(k.t));
    return { t: k.t, o: k.o * f, h: k.h * f, l: k.l * f, c: k.c * f, v: k.v / f };
  });
  await db.putBars(info.id, tf, fixed);
  logInfo(`[yahoo] ${info.id} ${tf} 분할 전 봉 ${days.size}일 ${fixed.length}개를 실제 가격으로 고침`);
  return fixed.length;
}

/**
 * 무기한선물 빈 곳 메우기 (0.31.0): holes = [[앞 봉 t, 뒤 봉 t], ...]. 거래소에서 그 사이만 다시 받아 저장한다.
 * → {added, empty: 거래소에도 봉이 없는 곳 [[a, b], ...]}
 */
export async function fillPerpHoles(info, tf, holes) {
  const sec = TF_SEC[tf];
  const X = info.daily === "okx" ? OK : BN;
  const page =
    info.daily === "hyperliquid"
      ? (s, e) => HL.candles(info.symbol, tf, s, e + 1)
      : (s, e) => X.klines(info.symbol, tf, { startSec: s, endSec: e, limit: 1500 });
  // 가까운 빈 곳은 한 번에 (1,000봉 안이면 요청 한 번). 거래가 드문 종목은 빈 분이 수백 군데일 수 있다 → 최근 것부터 30묶음까지만, 나머지는 다음에
  const groups = [];
  for (const [a, b] of holes) {
    const g = groups[groups.length - 1];
    if (g && b - g[0] <= 1000 * sec) g[1] = b;
    else groups.push([a, b]);
  }
  const before = (await db.range(info.id, tf))?.count ?? 0;
  const empty = [];
  for (const g of groups.slice(-30)) empty.push(...(await fillHole(g, sec, page, (rows) => db.putBars(info.id, tf, rows))).empty);
  return { added: ((await db.range(info.id, tf))?.count ?? 0) - before, empty };
}
