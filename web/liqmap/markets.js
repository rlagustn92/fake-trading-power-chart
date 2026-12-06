// 🎯 쏠림 줄 (0.55.0): 펀딩 · 미결제약정을 바이낸스 · OKX · 바이빗 · 하이퍼리퀴드 공개 시세에서 (창이 켜져 있을 때만)
// 지금 값은 1분마다, 지난 미결제약정(1 · 4 · 24시간 변화용)은 5분마다. 종목 찾기는 10분 기억.
// 이름이 같아도 다른 것(1000PEPE와 PEPE)은 코인 1개 가격이 5% 안일 때만 같은 것으로 본다.
import { httpFetch } from "../platform.js";
import { samePx } from "./calc.js";
import { hlMarkets } from "./hl.js";
import * as BN from "../sources/binance.js";

const n = (v) => (v == null || v === "" ? NaN : +v);
const timeout = (p, ms = 8000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("시간 초과")), ms))]);
/** GET → JSON. 없는 종목은 거래소가 400 · 404 → null */
async function get(url) {
  const res = await timeout(httpFetch(url));
  if (res.status === 400 || res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const PFX = [
  ["", 1],
  ["1000", 1e3],
  ["1000000", 1e6],
  ["1M", 1e6],
];
const memo = new Map(); // coin → {at, list: {ex: {sym, mult}}}
let fundingHours = { at: 0, map: new Map() }; // 바이낸스 정산 주기 (목록에 없으면 8시간)

async function bnHours() {
  if (Date.now() - fundingHours.at < 6 * 3600e3) return fundingHours.map;
  try {
    const j = await get("https://fapi.binance.com/fapi/v1/fundingInfo");
    const map = new Map((j ?? []).map((x) => [x.symbol, n(x.fundingIntervalHours)]));
    fundingHours = { at: Date.now(), map };
  } catch {
    /* 8시간으로 */
  }
  return fundingHours.map;
}

/** 거래소마다 같은 종목 찾기: coin = 코인 이름, px = 코인 1개 가격 (차트 가격 ÷ mult) */
async function resolve(coin, px, hlName) {
  const hit = memo.get(coin);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.list;
  const list = {};
  const tasks = [];
  // 바이낸스는 앱이 하루 한 번 받아 두는 종목 목록에 있는 이름만 물어본다 (없는 이름마다 400이 나지 않게). 목록을 못 받았으면 다 물어본다
  let bnHas = () => true;
  try {
    const m = await BN.symbols();
    if (m?.size) bnHas = (s) => m.has(s);
  } catch {
    /* 다 물어보기 */
  }
  for (const [p, mult] of PFX) {
    const sym = `${p}${coin}USDT`;
    if (bnHas(sym))
      tasks.push(
        get(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${sym}`)
          .then((j) => {
            if (j && samePx(n(j.markPrice) / mult, px) && !list.binance) list.binance = { sym, mult };
          })
          .catch(() => {})
      );
    if (p === "" || p === "1000")
      tasks.push(
        get(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${sym}`)
          .then((j) => {
            const x = j?.retCode === 0 ? j.result?.list?.[0] : null;
            if (x && samePx(n(x.lastPrice) / mult, px) && !list.bybit) list.bybit = { sym, mult };
          })
          .catch(() => {})
      );
  }
  tasks.push(
    get(`https://www.okx.com/api/v5/public/mark-price?instType=SWAP&instId=${coin}-USDT-SWAP`)
      .then((j) => {
        const x = j?.code === "0" ? j.data?.[0] : null;
        if (x && samePx(n(x.markPx), px)) list.okx = { sym: `${coin}-USDT-SWAP`, mult: 1 };
      })
      .catch(() => {})
  );
  await Promise.all(tasks);
  if (hlName) list.hl = { sym: hlName.name, mult: hlName.mult };
  memo.set(coin, { at: Date.now(), list });
  return list;
}

/**
 * 지금 펀딩 · 미결제약정 → {funding: {ex: {rate, hours, next}}, oi: {ex: 달러}, coins: {ex: 코인 수}, list}
 * hlName = {name, mult} (하이퍼리퀴드에 있으면)
 */
export async function snapshot(coin, px, hlName) {
  const list = await resolve(coin, px, hlName);
  const funding = {};
  const oi = {};
  const coins = {};
  const jobs = [];
  if (list.binance) {
    const { sym: s, mult } = list.binance;
    jobs.push(
      Promise.all([get(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${s}`), get(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${s}`), bnHours()]).then(([p, o, hours]) => {
        if (p) funding.binance = { rate: n(p.lastFundingRate), hours: hours.get(s) || 8, next: n(p.nextFundingTime) };
        if (p && o) {
          oi.binance = n(o.openInterest) * n(p.markPrice);
          coins.binance = n(o.openInterest) * mult;
        }
      })
    );
  }
  if (list.okx) {
    const s = list.okx.sym;
    jobs.push(
      Promise.all([get(`https://www.okx.com/api/v5/public/funding-rate?instId=${s}`), get(`https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${s}`)]).then(([f, o]) => {
        const x = f?.data?.[0];
        if (x) {
          const hours = (n(x.nextFundingTime) - n(x.fundingTime)) / 3600e3;
          funding.okx = { rate: n(x.fundingRate), hours: hours > 0 && hours <= 8 ? hours : 8, next: n(x.fundingTime) };
        }
        const y = o?.data?.[0];
        if (y && n(y.oiUsd) > 0) {
          oi.okx = n(y.oiUsd);
          coins.okx = n(y.oiCcy);
        }
      })
    );
  }
  if (list.bybit) {
    const { sym: s, mult } = list.bybit;
    jobs.push(
      get(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${s}`).then((j) => {
        const x = j?.result?.list?.[0];
        if (!x) return;
        const hours = n(x.fundingIntervalHour);
        funding.bybit = { rate: n(x.fundingRate), hours: hours > 0 ? hours : 8, next: n(x.nextFundingTime) };
        if (n(x.openInterestValue) > 0) {
          oi.bybit = n(x.openInterestValue);
          coins.bybit = n(x.openInterest) * mult;
        }
      })
    );
  }
  if (list.hl) {
    jobs.push(
      hlMarkets().then((m) => {
        const c = m.ctx.get(list.hl.sym);
        if (!c) return;
        funding.hl = { rate: c.funding, hours: 1, next: Math.ceil(Date.now() / 3600e3) * 3600e3 }; // 하이퍼리퀴드는 1시간마다 정산
        if (c.oi > 0 && c.mark > 0) {
          oi.hl = c.oi * c.mark;
          coins.hl = c.oi * list.hl.mult;
        }
      })
    );
  }
  await Promise.all(jobs.map((p) => p.catch(() => {})));
  return { funding, oi, coins, list };
}

/**
 * 지난 미결제약정 (코인 수, 가격 변화가 섞이지 않게) → {ex: [[t 밀리초, 코인 수], …]} (시간 순).
 * 하이퍼리퀴드는 지난 기록 주소가 없어서 빠진다 (변화 %는 지난 기록이 있는 거래소끼리만 더한다)
 */
export async function history(list) {
  const out = {};
  const jobs = [];
  const uniq = (rows) => [...new Map(rows.filter((x) => x[1] > 0).map((r) => [r[0], r])).values()].sort((a, b) => a[0] - b[0]);
  if (list.binance) {
    const mult = list.binance.mult;
    jobs.push(
      get(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${list.binance.sym}&period=5m&limit=289`).then((j) => {
        if (Array.isArray(j)) out.binance = uniq(j.map((x) => [n(x.timestamp), n(x.sumOpenInterest) * mult]));
      })
    );
  }
  if (list.okx) {
    const u = (p, l) => `https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-history?instId=${list.okx.sym}&period=${p}&limit=${l}`;
    jobs.push(
      Promise.all([get(u("5m", 100)), get(u("1H", 25))]).then(([a, b]) => {
        out.okx = uniq([...(a?.data ?? []), ...(b?.data ?? [])].map((x) => [n(x[0]), n(x[2])]));
      })
    );
  }
  if (list.bybit) {
    const u = (iv, l) => `https://api.bybit.com/v5/market/open-interest?category=linear&symbol=${list.bybit.sym}&intervalTime=${iv}&limit=${l}`;
    const mult = list.bybit.mult;
    jobs.push(
      Promise.all([get(u("5min", 200)), get(u("1h", 25))]).then(([a, b]) => {
        out.bybit = uniq([...(a?.result?.list ?? []), ...(b?.result?.list ?? [])].map((x) => [n(x.timestamp), n(x.openInterest) * mult]));
      })
    );
  }
  await Promise.all(jobs.map((p) => p.catch(() => {})));
  return out;
}
