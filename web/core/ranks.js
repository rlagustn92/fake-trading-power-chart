// 🔎 조건 검색 대상 순위 (0.40.0): 코스피·코스닥 시총 30위, 미국 시총 30~100위, 바이낸스 주식·원자재 선물·코인 선물 거래대금 30·60위.
// - 시총: 네이버 (한 번에 순위·현재가) → 막히면 토스로 계산 (보통주 × 발행주식수 × 현재가) → 그것도 안 되면 마지막에 받아 둔 목록.
//   (사용자 2026-12-03: "네이버를 기본으로 하고 막히면 토스로 계산")
// - 거래대금: 바이낸스 24시간 거래대금 (키 없음, 한 번에 전부).
// - 해석(parse*·capRank·bnRank)은 순수 함수라 시험한다.
import { getJson, loadFile, saveFile } from "../platform.js";
import * as TS from "../sources/toss.js";
import * as BN from "../sources/binance.js";

/** 목록 종류: label = 화면 이름, tag = 결과 줄의 꼬리표, market = 어느 시장 쪽 목록인지 */
export const RANK_LISTS = {
  kospi: { label: "코스피 시총", tag: "코스피", market: "stock" },
  kosdaq: { label: "코스닥 시총", tag: "코스닥", market: "stock" },
  us: { label: "미국 시총", tag: "미국", market: "stock" },
  tradfi: { label: "주식·원자재 선물 거래대금", tag: "주식선물", market: "perp" },
  coin: { label: "코인 선물 거래대금", tag: "코인", market: "perp" },
};

const NAVER_KR = (market, size) => `https://m.stock.naver.com/api/stocks/marketValue/${market}?page=1&pageSize=${size}`;
const NAVER_US = (exchange, size) => `https://api.stock.naver.com/stock/exchange/${exchange}/marketValue?page=1&pageSize=${size}`;
const num = (s) => +String(s ?? "").replace(/,/g, "") || 0;
const tsOf = (s) => (s ? Date.parse(s) / 1000 : null);

/**
 * 네이버 국장 시총 순위 → 보통주만 (순수). ETF(stockEndType etf)와 우선주(종목코드 끝자리가 0이 아님: 005935 삼성전자우)는 뺀다.
 * marketValue는 억 원 단위 문자열 ("11,680,865") → 원.
 * @returns [{id, name, cap(원), price, at(체결 시각)}]
 */
export function parseNaverKr(json, market, n) {
  const suf = market === "KOSDAQ" ? "KQ" : "KS";
  return (json?.stocks ?? [])
    .filter((x) => x.stockEndType === "stock" && /0$/.test(x.itemCode ?? ""))
    .slice(0, n)
    .map((x) => ({ id: `${x.itemCode}.${suf}`, name: x.stockName, cap: num(x.marketValue) * 1e8, price: num(x.closePrice), at: tsOf(x.localTradedAt) }));
}

/** 한국 회사 ADR: 국장 쪽(000660 등)과 겹친다 → 미국 목록에서 뺀다 */
const KR_ADR = new Set(["SKHY", "KB", "SHG", "PKX", "KEP", "LPL", "WF"]);

/**
 * 네이버 미국 시총 순위 (나스닥·뉴욕 두 거래소 응답) → 합쳐서 시총 순 (순수).
 * 같은 회사의 다른 주식(알파벳 A·C, 버크셔 A·B)은 시총 큰 쪽 하나만. 한국 회사 ADR은 뺀다. "BRK B" → "BRK-B" (Yahoo 표기).
 * @returns [{id, name, cap(달러), price(정규장 마지막 값), at}]
 */
export function parseNaverUs(jsons, n) {
  const all = jsons.flatMap((j) => j?.stocks ?? []).filter((x) => x.stockEndType === "stock" && x.symbolCode && !KR_ADR.has(x.symbolCode));
  all.sort((a, b) => num(b.marketValueRaw) - num(a.marketValueRaw));
  const seen = new Set();
  const out = [];
  for (const x of all) {
    const co = String(x.stockNameEng || x.stockName || x.symbolCode)
      .replace(/\s+Class\s+[A-Z]\b.*$/i, "")
      .trim()
      .toLowerCase();
    if (seen.has(co)) continue;
    seen.add(co);
    out.push({ id: String(x.symbolCode).trim().replace(/[ .]/g, "-"), name: x.stockName, cap: num(x.marketValueRaw), price: num(x.closePriceRaw), at: tsOf(x.localTradedAt) });
    if (out.length >= n) break;
  }
  return out;
}

/**
 * 토스로 계산한 시총 순위 (순수): 보통주 목록 × 발행주식수 × 현재가. 값이 하나라도 없는 종목은 뺀다.
 * @param list   [{symbol, name}] (토스 stocks/all)
 * @param shares Map(symbol → 주식 수)
 * @param prices Map(symbol → {price, at})
 * @param idOf   토스 심볼 → 앱 id (005930 → 005930.KS, BRK.B → BRK-B)
 */
export function capRank(list, shares, prices, n, idOf) {
  return list
    .map((s) => {
      const q = prices.get(s.symbol);
      const sh = shares.get(s.symbol);
      return q?.price > 0 && sh > 0 ? { id: idOf(s.symbol), name: s.name, cap: q.price * sh, price: q.price, at: q.at ?? null } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.cap - a.cap)
    .slice(0, n);
}

/**
 * 바이낸스 24시간 거래대금 순위 (순수).
 * - tradfi: TradFi 무기한선물 (미국 주식·ETF, 금·은·유가, 국내·홍콩 주식). 상장 전(PREMARKET)은 뺀다.
 * - coin: USDT 코인 무기한선물. USDC 짝(BTCUSDC)과 지수(BTCDOM)는 빼고, 상장 30일이 안 된 것도 뺀다 (봉이 짧아 긴 이평선을 못 그리고 순위가 매일 바뀐다).
 * @param symbols BN.symbols() 지도, vols Map(symbol → 거래대금), now 유닉스 초
 */
export function bnRank(symbols, vols, kind, n, now) {
  const ok = ([sym, x]) =>
    kind === "tradfi"
      ? x.type === "TRADIFI_PERPETUAL" && x.underlying !== "PREMARKET"
      : x.type === "PERPETUAL" && x.underlying === "COIN" && (x.quote ?? (sym.endsWith("USDT") ? "USDT" : "")) === "USDT" && !(x.since && now - x.since < 30 * 86400);
  return [...symbols]
    .filter(ok)
    .map(([sym, x]) => ({ id: `bn:${sym}`, name: x.base, vol: vols.get(sym) ?? 0 }))
    .filter((r) => r.vol > 0)
    .sort((a, b) => b.vol - a.vol)
    .slice(0, n);
}

// ── 받기 ──

async function naverRank(key, n) {
  if (key === "us") {
    // 거래소마다 n위까지면 합친 n위가 다 들어온다 (+ 빼는 종목 몫). 네이버는 한 번에 100개까지 (120은 HTTP 400)
    const size = Math.min(n + 20, 100);
    const [a, b] = await Promise.all([getJson(NAVER_US("NASDAQ", size)), getJson(NAVER_US("NYSE", size))]);
    return parseNaverUs([a, b], n);
  }
  const market = key === "kosdaq" ? "KOSDAQ" : "KOSPI";
  return parseNaverKr(await getJson(NAVER_KR(market, Math.min(n + 20, 100))), market, n);
}

const TOSS_MARKETS = { kospi: ["KOSPI"], kosdaq: ["KOSDAQ"], us: ["NYSE", "NASDAQ"] };
const localDate = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** 한 번에 하나씩 (코스피·코스닥·미국 목록을 같이 받을 때 같은 파일을 서로 덮어쓰지 않게) */
function serial() {
  let tail = Promise.resolve();
  return (fn) => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };
}
const inTurn = serial();

/** 토스 보통주 목록·발행주식수 (하루 한 번 받아 파일에 둔다: 미국은 5천 종목이라 처음엔 10초쯤) */
const tossUniverse = (markets) => inTurn(() => loadUniverse(markets));
async function loadUniverse(markets) {
  const today = localDate();
  const old = await loadFile("scan_toss_caps.json");
  const box = old?.date === today ? old : { date: today, markets: {} };
  let changed = false;
  for (const m of markets) {
    if (box.markets[m]) continue;
    const list = await TS.stocksAll(m);
    const shares = await TS.sharesOf(list.map((x) => x.symbol));
    box.markets[m] = { list, shares: [...shares] };
    changed = true;
  }
  if (changed) saveFile("scan_toss_caps.json", box);
  return markets.flatMap((m) => box.markets[m].list.map((x) => ({ ...x, shares: new Map(box.markets[m].shares).get(x.symbol) })));
}

async function tossRank(key, n) {
  if (!TS.hasKey()) throw new Error("토스 키가 없어요");
  if (TS.isStandby()) throw new Error("토스 대기 중 (다른 PC가 쓰는 중)");
  const list = await tossUniverse(TOSS_MARKETS[key]);
  const shares = new Map(list.map((x) => [x.symbol, x.shares]));
  const prices = await TS.pricesRaw(list.map((x) => x.symbol));
  const suf = key === "kosdaq" ? ".KQ" : ".KS";
  return capRank(list, shares, prices, n, (s) => (key === "us" ? s.replace(/\./g, "-") : `${s}${suf}`));
}

async function binanceRank(key, n) {
  const [symbols, vols] = await Promise.all([BN.symbols(), BN.volumes24h()]);
  return bnRank(symbols, vols, key, n, Date.now() / 1000);
}

const SRC_NAME = { naver: "네이버", toss: "토스 계산", binance: "바이낸스", saved: "저장된 목록" };
export const srcName = (src) => SRC_NAME[src] ?? src;

/**
 * 순위 목록 하나: 네이버 → 토스 계산 → 마지막에 받아 둔 목록 (바이낸스 목록은 바이낸스 → 저장된 목록).
 * @returns {rows, src, at(받은 시각), errs[]}
 */
export async function rankList(key, n) {
  const tries = key === "tradfi" || key === "coin" ? [["binance", () => binanceRank(key, n)]] : [["naver", () => naverRank(key, n)], ["toss", () => tossRank(key, n)]];
  const errs = [];
  for (const [src, fn] of tries) {
    try {
      const rows = await fn();
      if (rows.length >= Math.min(n, 10)) {
        const at = Date.now() / 1000;
        inTurn(async () => {
          const box = (await loadFile("scan_ranks.json")) ?? {};
          box[key] = { src, at, rows };
          await saveFile("scan_ranks.json", box);
        });
        return { rows, src, at, errs };
      }
      errs.push(`${srcName(src)}: 목록이 비었어요`);
    } catch (e) {
      errs.push(`${srcName(src)}: ${String(e?.message ?? e)}`);
    }
  }
  const old = (await loadFile("scan_ranks.json"))?.[key];
  if (old?.rows?.length) return { rows: old.rows.slice(0, n), src: "saved", at: old.at, errs };
  throw new Error(errs.join(" · ") || "목록을 못 받았어요");
}
