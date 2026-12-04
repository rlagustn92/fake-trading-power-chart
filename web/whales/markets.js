// 🐋 고래 데이터: 거래소마다 "같은 종목"이 있는지 · 계약 크기 · 롱숏 비율 (REST, 화면 쪽에서 가끔만)
// 요청은 종목을 처음 볼 때 거래소마다 한두 번(10분 동안 다시 안 씀) + 롱숏 비율 5분에 한 번. 차트가 쓰는 연결과는 따로다.
import { httpFetch, postJson } from "../platform.js";
import { candidates, samePx, longShare, EX_KEYS } from "./parse.js";

const TTL = 10 * 60e3;
const memo = new Map(); // id → {at, value}

const timeout = (p, ms = 8000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("시간 초과")), ms))]);
const n = (v) => (Number.isFinite(+v) ? +v : NaN);

/** GET → JSON. 종목이 없으면 거래소가 400·404를 돌려주므로 그때는 null (429 같은 다른 오류는 던진다) */
async function getJson(url) {
  const res = await timeout(httpFetch(url));
  if (res.status === 400 || res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

let hlMids = { at: 0, main: null, xyz: null };
async function hlPrice(coin) {
  if (Date.now() - hlMids.at > 60e3) {
    const [main, xyz] = await Promise.all([
      timeout(postJson("https://api.hyperliquid.xyz/info", { type: "allMids" })).catch(() => null),
      timeout(postJson("https://api.hyperliquid.xyz/info", { type: "allMids", dex: "xyz" })).catch(() => null),
    ]);
    hlMids = { at: Date.now(), main, xyz };
  }
  return n((coin.includes(":") ? hlMids.xyz : hlMids.main)?.[coin]);
}

/** 거래소 하나: {inst, mult, px} | null(없음) — 없으면 거래소가 400·오류 코드를 돌려준다 (2026-12-04 확인) */
async function lookOne(ex, inst) {
  const q = encodeURIComponent(inst);
  switch (ex) {
    case "binance": {
      const j = await timeout(getJson(`https://fapi.binance.com/fapi/v1/ticker/price?symbol=${q}`));
      return n(j?.price) > 0 ? { inst, mult: 1, px: n(j.price) } : null;
    }
    case "bybit": {
      const j = await timeout(getJson(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${q}`));
      const x = j?.retCode === 0 ? j.result?.list?.[0] : null;
      return n(x?.lastPrice) > 0 ? { inst, mult: 1, px: n(x.lastPrice) } : null;
    }
    case "okx": {
      const [a, b] = await Promise.all([
        timeout(getJson(`https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${q}`)),
        timeout(getJson(`https://www.okx.com/api/v5/market/ticker?instId=${q}`)),
      ]);
      const ins = a?.code === "0" ? a.data?.[0] : null;
      const px = n(b?.data?.[0]?.last);
      return ins?.state === "live" && n(ins.ctVal) > 0 && px > 0 ? { inst, mult: n(ins.ctVal), px } : null;
    }
    case "gate": {
      const j = await timeout(getJson(`https://api.gateio.ws/api/v4/futures/usdt/contracts/${q}`));
      return j?.status === "trading" && !j.in_delisting && n(j.quanto_multiplier) > 0 && n(j.last_price) > 0 ? { inst, mult: n(j.quanto_multiplier), px: n(j.last_price) } : null;
    }
    case "bitget": {
      const j = await timeout(getJson(`https://api.bitget.com/api/v2/mix/market/ticker?symbol=${q}&productType=USDT-FUTURES`));
      const x = j?.code === "00000" ? j.data?.[0] : null;
      return n(x?.lastPr) > 0 ? { inst, mult: 1, px: n(x.lastPr) } : null;
    }
    case "hl": {
      const px = await hlPrice(inst);
      return px > 0 ? { inst, mult: 1, px } : null;
    }
  }
  return null;
}

/**
 * 차트 종목(baseOf 결과) → {base, list: {ex: {inst, mult, px}}, skip: {ex: 이유}}
 * 차트의 거래소 가격을 기준으로 다른 거래소 가격이 5% 안일 때만 같은 종목으로 본다
 */
export async function resolve(b) {
  const key = `${b.ex}:${b.inst}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const want = { ...candidates(b.base) };
  // 하이퍼리퀴드: 코인은 그 이름, 주식·원자재는 xyz: (차트가 하이퍼리퀴드면 그 종목 그대로)
  want.hl = b.ex === "hl" ? b.inst : b.base;
  want[b.ex] = b.inst;
  const got = {};
  const skip = {};
  await Promise.all(
    EX_KEYS.map(async (ex) => {
      try {
        let r = await lookOne(ex, want[ex]);
        if (!r && ex === "hl" && b.ex !== "hl") r = await lookOne("hl", `xyz:${b.base}`);
        if (r) got[ex] = r;
        else skip[ex] = "없음";
      } catch (e) {
        skip[ex] = "확인 못 함";
        console.warn(`[whales] ${ex} ${want[ex]} 확인 실패`, e?.message ?? e);
      }
    })
  );
  const ref = got[b.ex]?.px;
  const list = {};
  for (const [ex, r] of Object.entries(got)) {
    if (ex === b.ex || !ref || samePx(r.px, ref)) list[ex] = r;
    else skip[ex] = "가격이 달라 뺌";
  }
  const value = { base: b.base, list, skip, ref };
  // 확인을 못 한 거래소가 있으면 오래 기억하지 않는다 (1분 뒤 다시)
  memo.set(key, { at: Object.values(skip).includes("확인 못 함") ? Date.now() - TTL + 60e3 : Date.now(), value });
  return value;
}

/** 롱/숏 비율 (계정 수 기준, 5분봉 마지막 값) → {ex: 롱 비중 0~1}. 하이퍼리퀴드는 없음 */
export async function ratios(list) {
  const url = {
    binance: (i) => `https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${i}&period=5m&limit=1`,
    bybit: (i) => `https://api.bybit.com/v5/market/account-ratio?category=linear&symbol=${i}&period=5min&limit=1`,
    okx: (i) => `https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio-contract?instId=${i}&period=5m&limit=1`,
    bitget: (i) => `https://api.bitget.com/api/v2/mix/market/account-long-short?symbol=${i}&period=5m`,
    gate: (i) => `https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract=${i}&interval=5m&limit=1`,
  };
  const out = {};
  await Promise.all(
    Object.entries(list).map(async ([ex, r]) => {
      if (!url[ex]) return;
      try {
        const v = longShare(ex, await timeout(getJson(url[ex](encodeURIComponent(r.inst)))));
        if (v > 0 && v < 1) out[ex] = v;
      } catch {
        /* 그 거래소만 빈칸 */
      }
    })
  );
  return out;
}

/** 원달러 (Yahoo KRW=X 현재가, 30분 기억). 못 받으면 null → 화면은 마지막 값이나 달러로 */
let fx = { at: 0, v: null };
export async function usdKrw() {
  if (fx.v && Date.now() - fx.at < 30 * 60e3) return fx.v;
  try {
    const { spark } = await import("../sources/yahoo.js");
    const v = (await timeout(spark(["KRW=X"]), 10000)).get("KRW=X")?.price;
    if (v > 500 && v < 5000) fx = { at: Date.now(), v };
  } catch {
    /* 그대로 */
  }
  return fx.v;
}
