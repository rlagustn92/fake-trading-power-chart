// 토스증권 (국내·미국 주식, 코스피·코스닥 현재가 1순위). 모든 호출은 Rust 관문 `toss_get`(조회 전용 5개 경로: 시세 3 + 종목 정보 2)으로만.
// 키·토큰은 같은 PC의 Market Board와 같이 쓴다 (src-tauri/src/toss.rs) → 서로 끊지 않는다.
// 다른 PC가 토큰을 가져가면 '대기' → Yahoo로 대신 보여준다.
import { invoke, inTauri, logInfo } from "../platform.js";
import { setSourceStatus } from "./status.js";

let key = { saved: false, hint: null, standby: false };

export async function keyStatus() {
  if (!inTauri) return key;
  try {
    key = (await invoke("toss_key_status", {})) ?? key;
  } catch {}
  return key;
}

export async function saveKey(clientId, clientSecret) {
  key = await invoke("toss_save_key", { clientId, clientSecret });
  return key;
}

/**
 * 이 PC에서 쓰기 (0.39.0): 대기 중일 때 사용자가 누르면 토큰을 새로 받아 가져온다.
 * 다른 PC가 꺼져 있어도 그 PC의 토큰이 살아 있으면 대기가 저절로 풀리지 않는다 → 버튼으로 푼다.
 * 다른 PC의 앱·Market Board는 대기(Yahoo)로 바뀐다.
 */
export async function take() {
  key = (await invoke("toss_take", {})) ?? key;
  logInfo("[toss] 이 PC에서 쓰기 → 토큰 새로 받음 (다른 PC는 대기로)");
  return key;
}

export const hasKey = () => !!key.saved;
export const isStandby = () => !!key.standby;
export const keyInfo = () => key;

async function call(path, query) {
  try {
    const text = await invoke("toss_get", { path, query: Object.entries(query).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]) });
    key.standby = false;
    setSourceStatus("Toss", true);
    return JSON.parse(text).result;
  } catch (e) {
    const msg = String(e?.message ?? e);
    if (msg.startsWith("standby")) {
      // 고장이 아니라 다른 PC(또는 다른 앱)가 토큰을 가져간 것 → 노란 '대기' (상태줄을 누르면 이 PC에서 쓰기)
      if (!key.standby) logInfo("[toss] 대기: 다른 PC나 앱이 토큰을 가져감 → 국내 시세는 Yahoo로");
      key.standby = true;
      setSourceStatus("Toss", "wait");
    } else setSourceStatus("Toss", false);
    throw new Error(msg);
  }
}

const INDEX = { "^KS11": "KOSPI", "^KQ11": "KOSDAQ" };
const code = (id) => id.replace(/\.(KS|KQ)$/, "").replace(/-/g, "."); // 005930.KS → 005930, BRK-B → BRK.B

/** 토스로 받을 수 있는 종목인지 (국내 주식·ETF, 코스피·코스닥 지수) */
export const tossable = (id) => /\.(KS|KQ)$/.test(id) || id in INDEX;

/** 현재가 → Map(id → {price, ts}) */
export async function prices(ids) {
  const out = new Map();
  const now = Date.now() / 1000;
  const stocks = ids.filter((id) => !(id in INDEX));
  const idx = ids.filter((id) => id in INDEX);
  if (stocks.length) {
    const byCode = new Map(stocks.map((id) => [code(id), id]));
    const codes = [...byCode.keys()];
    // 한 번에 200개까지 (토스 문서) — 🔎 조건 검색은 160개쯤을 한꺼번에 묻는다
    for (let k = 0; k < codes.length; k += 200) {
      for (const r of (await call("/api/v1/prices", { symbols: codes.slice(k, k + 200).join(",") })) ?? []) {
        const id = byCode.get(r.symbol);
        // ts = 받은 시각 (실시간 판단용), at = 토스가 적은 체결 시각 (🔎 조건 검색이 정규장 가격인지 가린다)
        if (id && +r.lastPrice > 0) out.set(id, { price: +r.lastPrice, ts: now, at: r.timestamp ? Date.parse(r.timestamp) / 1000 : null });
      }
    }
  }
  if (idx.length) {
    const byName = new Map(idx.map((id) => [INDEX[id], id]));
    for (const r of (await call("/api/v1/market-indicators/prices", { symbols: [...byName.keys()].join(",") })) ?? []) {
      const id = byName.get(r.symbol);
      if (id && +r.lastPrice > 0) out.set(id, { price: +r.lastPrice, ts: now });
    }
  }
  return out;
}

const toRows = (page) =>
  (page?.candles ?? [])
    .map((c) => ({ t: Date.parse(c.timestamp) / 1000, o: +c.openPrice, h: +c.highPrice, l: +c.lowPrice, c: +c.closePrice, v: +c.volume || 0 }))
    .filter((k) => k.t > 0 && k.c > 0)
    .sort((a, b) => a.t - b.t);

/** 최근 1분봉 (국내 주식·ETF) → 시간순 [{t,o,h,l,c,v}] */
export async function candles1m(id, count = 60) {
  return toRows(await call("/api/v1/candles", { symbol: code(id), interval: "1m", count }));
}

/**
 * 캔들 한 쪽: before(유닉스 초) 이전·같은 봉 count개 → {rows(시간순), next(다음 쪽 before 글자)}
 * 모의매매: 토스가 국내 1분봉을 얼마나 옛날까지 주는지 확인 (trade/history.js probeToss)
 */
export async function candlesPage(id, { interval = "1m", count = 200, before = null } = {}) {
  // 문서 예: before=2026-03-25T09:00:00+09:00 (한국 시각)
  const kst = before == null ? null : `${new Date((before + 9 * 3600) * 1000).toISOString().slice(0, 19)}+09:00`;
  // 수정주가가 아닌 실제 거래가로 (저장소는 실제 거래가, 분할은 화면에서 반영 — 야후 분봉과 같은 규칙)
  const page = await call("/api/v1/candles", { symbol: code(id), interval, count, before: kst, adjusted: "false" });
  return { rows: toRows(page), next: page?.nextBefore ?? null };
}

// ── 🔎 시총 순위 대신 계산 (0.40.0): 네이버 순위를 못 받을 때만 ──
// 토스는 시총 순위를 주지 않는다 → 보통주 목록 × 발행주식수 × 현재가로 계산 (core/ranks.js)

/** 시장 하나의 보통주 목록 (KOSPI·KOSDAQ·NYSE·NASDAQ) → [{symbol, name}]. 하루 한 번이면 된다 (토스 문서) */
export async function stocksAll(market) {
  const rows = await call("/api/v1/stocks/all", { market, securityType: "STOCK", commonShare: "true" });
  return (rows ?? []).map((r) => ({ symbol: r.symbol, name: r.name }));
}

/** 발행주식수 (200개씩) → Map(symbol → 주식 수) */
export async function sharesOf(symbols) {
  const out = new Map();
  for (let k = 0; k < symbols.length; k += 200) {
    for (const r of (await call("/api/v1/stocks", { symbols: symbols.slice(k, k + 200).join(",") })) ?? []) {
      if (+r.sharesOutstanding > 0) out.set(r.symbol, +r.sharesOutstanding);
    }
  }
  return out;
}

/** 토스 심볼 그대로 현재가 (200개씩) → Map(symbol → {price, at}) */
export async function pricesRaw(symbols) {
  const out = new Map();
  for (let k = 0; k < symbols.length; k += 200) {
    for (const r of (await call("/api/v1/prices", { symbols: symbols.slice(k, k + 200).join(",") })) ?? []) {
      if (+r.lastPrice > 0) out.set(r.symbol, { price: +r.lastPrice, at: r.timestamp ? Date.parse(r.timestamp) / 1000 : null });
    }
  }
  return out;
}
