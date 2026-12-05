// 종목 찾기 (SPEC §2.8, §3.9): 티커·한글 이름·초성·브랜드 발음, 비율 차트(SOXL/AMD), 직접 입력.
// 차트 위에서 그냥 글자를 치면 바로 열린다. Enter = 맨 위 결과, ↑↓로 고르기.
// 위쪽 탭으로 종류를 나눠 볼 수 있다: 미국 주식 · 미국 ETF · 국내 주식 · 국내 ETF · 지수·환율·공포 · Binance · OKX · Hyperliquid
import { h } from "./dom.js";
import { makeQuery, indexOf } from "./search.js";
import { getStockList, marketOf } from "../core/stocklist.js";
import { describe, normalizeInput, preferLive, OKX_KO, coinName } from "../core/symbols.js";
import * as Y from "../sources/yahoo.js";
import * as BN from "../sources/binance.js";
import * as HL from "../sources/hyperliquid.js";
import * as OK from "../sources/okx.js";
import { compact } from "./format.js";

const KIND = { us: "미국", kr: "국내", index: "지수", yield: "금리", fx: "환율", future: "선물", perp: "24시간 선물", sentiment: "심리 지표", ratio: "비율" };

const PERP_SRC = { binance: "Binance", hyperliquid: "Hyperliquid", okx: "OKX" };
const PERP_TABS = new Set(["bn", "ok", "hl"]);
const COIN_MAX = 15; // 전체 탭에 덧붙이는 코인 무기한선물 수 (BTC를 치면 거래소 셋 + BTCDOM 등)
// 거래소 탭 첫 화면 (0.53.0, 사용자 2026-12-06: "거래소 탭을 누르면 거래량 높은 100위부터, USDT 선물 중 코인 · 트레이드파이 두 가지로")
const TOP_N = 100;
const VOL_MS = 3 * 60e3; // 거래대금은 3분 동안 다시 안 묻는다 (탭을 오가도 요청 없음)
const SIDES = [
  ["coin", "코인 거래대금 100위"],
  ["tradfi", "TradFi (주식·원자재) 100위"],
];
const TOP_SRC = { bn: "Binance USDT", ok: "OKX USDT", hl: "Hyperliquid USDC" };
const volMemo = {}; // 탭(bn · ok · hl) → {map: Map(id → 달러 거래대금), ts, err, wait}
let side = "coin"; // 마지막에 본 쪽 (창을 다시 열어도 그대로)
const TAB_OF = { binance: "bn", okx: "ok", hyperliquid: "hl" };
const TF_KEYS = ["1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M", "1Y"];
const TF_LABEL = { "1m": "1분", "5m": "5분", "15m": "15분", "30m": "30분", "1h": "1시간", "4h": "4시간", "1D": "일", "1W": "주", "1M": "월", "1Y": "년" };

const CATS = [
  ["all", "전체"],
  ["us_stock", "미국 주식"],
  ["us_etf", "미국 ETF"],
  ["kr_stock", "국내 주식"],
  ["kr_etf", "국내 ETF"],
  ["index", "지수·환율·공포"],
  ["bn", "Binance 24시간"],
  ["ok", "OKX 24시간"],
  ["hl", "Hyperliquid 24시간"],
];

// 탭만 누르고 아무것도 안 쳤을 때 보여 줄 종목
const SUGGEST = {
  us_stock: ["NVDA", "AAPL", "MSFT", "TSLA", "AMD", "AMZN", "GOOGL", "META", "AVGO", "NFLX", "PLTR", "MU", "TSM", "COIN", "MSTR"],
  us_etf: ["QQQ", "QLD", "TQQQ", "SQQQ", "SPY", "VOO", "SSO", "UPRO", "SOXX", "SMH", "SOXL", "SOXS", "SCHD", "JEPI", "TLT", "TMF", "GLD", "IWM", "DIA"],
  kr_stock: ["005930.KS", "000660.KS", "373220.KS", "207940.KS", "005380.KS", "000270.KS", "068270.KS", "035420.KS", "035720.KS", "005490.KS", "051910.KS", "006400.KS", "105560.KS", "012330.KS", "247540.KQ", "086520.KQ"],
  kr_etf: ["069500.KS", "122630.KS", "252670.KS", "233740.KQ", "133690.KS", "360750.KS", "379800.KS", "381180.KS"],
};

/** 이 종목은 어느 탭에 들어가나 */
function catOf(it) {
  const d = describe(it.id);
  if (d.kind === "perp") return TAB_OF[d.daily] ?? "hl";
  if (["index", "yield", "fx", "future", "sentiment"].includes(d.kind)) return "index";
  const etf = /ETF|ETN/i.test(it.type ?? "");
  if (d.kind === "kr") return etf ? "kr_etf" : "kr_stock";
  if (d.kind === "us") return etf ? "us_etf" : "us_stock";
  return "other";
}

// 무기한선물 전체 목록 (Binance·Hyperliquid, 처음 한 번 받아 둔다)
let perpCatalog = null;
let perpLoading = null; // 받는 중이면 같은 약속을 나눠 쓴다 (창을 열 때 미리 받기 + 검색이 겹쳐도 한 번만)
function perps(names = new Map()) {
  if (perpCatalog) return Promise.resolve(perpCatalog);
  perpLoading ??= loadPerps(names).finally(() => (perpLoading = null));
  return perpLoading;
}
async function loadPerps(names) {
  const [bn, xyz, main, ok] = await Promise.all([BN.symbols().catch(() => new Map()), HL.listAll("xyz"), HL.listAll(""), OK.symbols().catch(() => new Map())]);
  // Binance 선물 종류 (exchangeInfo underlyingType) → 한글, 보여 줄 순서
  const KIND_KO = { EQUITY: "미국 주식·ETF", KR_EQUITY: "한국 주식", HK_EQUITY: "홍콩 주식", CN_EQUITY: "중국 주식", COMMODITY: "원자재", FX: "환율", INDEX: "지수", PREMARKET: "상장 전 (프리마켓)" };
  const ORDER = ["EQUITY", "KR_EQUITY", "HK_EQUITY", "CN_EQUITY", "COMMODITY", "FX", "INDEX", "PREMARKET"];
  const rank = (u) => (ORDER.includes(u) ? ORDER.indexOf(u) : ORDER.length);
  const out = [];
  // side = 거래대금 순위에서 어느 쪽 (coin · tradfi, USDT가 아닌 바이낸스 짝은 null = 순위에 안 넣음)
  const add = (id, base, kind, side = null) => {
    // NVDA → 엔비디아, SAMSUNGUSDT → 삼성전자 (설정의 무기한선물 짝). 코인은 코인 이름표만 (0.46.0: 티커가 같은 미국 주식 이름이 붙었다)
    const ko = names.get(id) ?? (kind === "코인" ? coinName(base) : describe(base).sub);
    const desc = `${ko && ko !== base ? `${ko} · ` : ""}${kind}`;
    out.push({ id, desc, type: "perp", idx: indexOf(`${base} ${desc}`, id, "perp 24시간 무기한", base), coin: kind === "코인", base, side });
  };
  const trad = [...bn].filter(([, x]) => x.type === "TRADIFI_PERPETUAL" || x.underlying === "INDEX").sort((a, b) => rank(a[1].underlying) - rank(b[1].underlying) || a[1].base.localeCompare(b[1].base));
  // 지수(BTCDOM 같은 코인 지수)는 순위에서 코인 쪽
  for (const [sym, x] of trad) add(`bn:${sym}`, x.base, KIND_KO[x.underlying] ?? "기타", sym.endsWith("USDT") ? (x.type === "TRADIFI_PERPETUAL" ? "tradfi" : "coin") : null);
  for (const [sym, x] of bn) if (x.type !== "TRADIFI_PERPETUAL" && x.underlying !== "INDEX" && sym.endsWith("USDT")) add(`bn:${sym}`, x.base, "코인", "coin");
  // OKX (0.25.0): 주식 선물 → 원자재 → 코인 순. instCategory 3 = 주식, 4 = 원자재, 1 = 코인. 한국 종목은 한글 이름(OKX_KO)으로도 찾게
  const OK_KIND = { 3: "주식·ETF", 4: "원자재", 1: "코인" };
  const okRank = (c) => ({ 3: 0, 4: 1, 1: 2 })[c] ?? 3;
  const okList = [...ok].sort((a, b) => okRank(a[1].cat) - okRank(b[1].cat) || a[1].base.localeCompare(b[1].base));
  for (const [inst, x] of okList) {
    const id = `ok:${inst}`;
    if (OKX_KO[x.base] && !names.has(id)) names.set(id, OKX_KO[x.base].replace(/ \(OKX 무기한선물\)$/, ""));
    add(id, x.base, OK_KIND[x.cat] ?? "기타", x.cat === "1" ? "coin" : "tradfi");
  }
  for (const coin of xyz.sort()) add(`hl:${coin}`, coin.replace(/^xyz:/, ""), "주식·지수·원자재", "tradfi");
  for (const coin of main) if (/^[A-Z0-9]+$/.test(coin)) add(`hl:${coin}`, coin, "코인", "coin");
  if (out.length) perpCatalog = out;
  return out;
}

/** 거래소 탭 첫 화면 (0.53.0, 순수): side(coin · tradfi) 종목을 24시간 거래대금 큰 순으로 n위까지 → [{...종목, vol, rank}] */
export function topPerps(list, vols, side, n = TOP_N) {
  return list
    .filter((x) => x.side === side && vols.get(x.id) > 0)
    .map((x) => ({ ...x, vol: vols.get(x.id) }))
    .sort((a, b) => b.vol - a.vol)
    .slice(0, n)
    .map((x, k) => ({ ...x, rank: k + 1 }));
}

/** 탭(bn · ok · hl)의 24시간 거래대금 받기 → volMemo[탭].map (id → 달러). 받는 중이면 같은 약속을 나눠 쓴다 */
function loadVols(tab) {
  const m = (volMemo[tab] ??= {});
  m.wait ??= (async () => {
    const pre = (p, map) => new Map([...map].map(([k, v]) => [`${p}:${k}`, v]));
    if (tab === "bn") return pre("bn", await BN.volumes24h());
    if (tab === "ok") return pre("ok", await OK.volumes24h());
    const [a, b] = await Promise.all([HL.volumes24h(""), HL.volumes24h("xyz")]);
    return pre("hl", new Map([...a, ...b]));
  })()
    .then((map) => {
      if (!map.size) throw new Error("거래대금이 비었어요");
      Object.assign(m, { map, ts: Date.now(), err: 0 });
    })
    .catch((e) => {
      m.err = Date.now();
      console.warn("[picker] 거래대금 못 받음", tab, e);
      throw e;
    })
    .finally(() => (m.wait = null));
  return m.wait;
}

export function createPicker(root, { onPick, onAdd, isWatched, onTf = null, perpOf = () => null, perpNames = () => new Map() }) {
  const input = h("input.search", { placeholder: "티커·이름·초성 (예: TQQQ, 삼성전자, ㅅㅅㅈㅈ, 코덱스 레버, SOXL/AMD)", autocomplete: "off", spellcheck: false });
  const tabs = h("div.pick-tabs");
  const list = h("div.pick-list");
  const hint = h("p.hint", "Enter: 맨 위 종목 · ↑↓: 고르기 · ＋: 관심종목에 넣기 · Esc: 닫기");
  const panel = h("div.panel.picker", h("div.pick-head", h("h2", "종목 찾기"), h("button", { onclick: () => close() }, "닫기")), input, tabs, hint, list);
  root.replaceChildren(panel);
  root.addEventListener("pointerdown", (e) => e.target === root && close());

  let items = [];
  let cursor = 0;
  let yahooTimer = 0;
  let seq = 0;
  let cat = "all";
  let volNote = null; // 거래소 탭 첫 화면: loading(받는 중) · stale(전에 받은 것) · fail(못 받음, 이름순)

  function paintTabs() {
    tabs.replaceChildren(...CATS.map(([k, label]) => h(`button${k === cat ? ".on" : ""}`, { onclick: () => ((cat = k), paintTabs(), search(), input.focus()) }, label)));
  }

  function row(it, i) {
    const d = describe(it.id);
    const watched = isWatched(it.id);
    if (it.perpFor) return perpRow(it, i, watched);
    if (it.tf) return h(`div.pick-row.pick-tf${i === cursor ? ".cur" : ""}`, { onclick: () => choose(it), onpointermove: (e) => hoverRow(e, i) }, h("div.pick-main", h("span.pick-label", `⏱ ${TF_LABEL[it.tf]}봉으로 바꾸기`), h("span.pick-sub", "Enter · 종목을 찾으려면 이어서 치세요 (예: 247540)")));
    const src = d.kind === "perp" ? PERP_SRC[d.daily] : null;
    const sub = [it.vol ? `24시간 거래대금 $${compact(it.vol)}` : null, it.direct ? "직접 입력" : null, it.code && it.code !== d.label && !it.code.startsWith("^") ? it.code : null, it.market && !it.builtin && KIND[d.kind] !== it.market ? it.market : null, src, KIND[d.kind], it.type && !["us", "kr", "index", "fx", "perp", "sentiment", "future", "yield"].includes(it.type) ? it.type : null]
      .filter(Boolean)
      .join(" · ");
    const title = d.kind === "kr" ? it.name ?? d.label : `${d.label}${it.desc || d.sub || (it.name && it.name !== d.label) ? `  ${it.desc ?? d.sub ?? it.name}` : ""}`;
    return h(
      `div.pick-row${i === cursor ? ".cur" : ""}`,
      { onclick: () => choose(it), onpointermove: (e) => hoverRow(e, i), "data-tip-text": it.id.startsWith("^") ? `지수예요 (Yahoo 코드 ${it.id})\n지수는 사고팔 수 없고, 시장 전체의 흐름을 보는 숫자예요` : src ? `${src} 무기한선물: 24시간, 실시간으로 움직여요` : "" },
      h("div.pick-main", h("span.pick-label", it.rank ? `${it.rank}. ${title}` : title), h("span.pick-sub", sub)),
      addBtn(it, watched)
    );
  }

  function addBtn(it, watched) {
    return h(
      "button.pick-add",
      {
        disabled: watched,
        onclick: (e) => {
          e.stopPropagation();
          onAdd(it.id);
          render();
        },
        "data-tip-text": watched ? "이미 관심종목에 있어요" : "관심종목에 넣기",
      },
      watched ? "✓" : "＋"
    );
  }

  /** 주식 바로 아래 "↳ 24시간 실시간" 줄 */
  function perpRow(it, i, watched) {
    const base = describe(it.perpFor);
    const src = PERP_SRC[it.src] ?? it.src;
    return h(
      `div.pick-row.pick-perp${i === cursor ? ".cur" : ""}`,
      {
        onclick: () => choose(it),
        onpointermove: (e) => hoverRow(e, i),
        "data-tip-text": `${src} 무기한선물 (24시간, 실시간으로 움직여요)\n주식이 아니라 같은 값을 따라가는 상품이라 값이 조금 다를 수 있어요${it.usd ? "\n가격은 달러예요" : ""}`,
      },
      h("div.pick-main", h("span.pick-label", `↳ ${base.label} 24시간 실시간`), h("span.pick-sub", `${src} 무기한선물${it.usd ? " · 달러 가격" : ""}`)),
      addBtn(it, watched)
    );
  }

  /** 앞쪽 결과 중 무기한선물이 있는 주식 밑에 선택지를 끼워 넣는다 */
  function withPerps(list) {
    const out = [];
    list.forEach((it, k) => {
      out.push(it);
      if (k >= 8 || it.perpFor) return;
      const m = perpOf(it.id);
      if (!m || m.via || (m.mult ?? 1) !== 1 || !PERP_SRC[m.source]) return;
      const id = `${TAB_OF[m.source] ?? "hl"}:${m.symbol}`;
      if (!list.some((x) => x.id === id)) out.push({ id, perpFor: it.id, src: m.source, usd: m.fx === "KRW" });
    });
    return out;
  }

  function render() {
    const perpTab = PERP_TABS.has(cat);
    const top = perpTab && !input.value.trim(); // 거래소 탭 첫 화면 = 거래대금 순위 (0.53.0)
    const head = [];
    if (top) {
      head.push(h("div.pick-tabs.pick-side", ...SIDES.map(([k, label]) => h(`button${k === side ? ".on" : ""}`, { onclick: () => ((side = k), search(), input.focus()) }, label))));
      const what = side === "coin" ? "코인" : "TradFi";
      const note =
        volNote === "fail"
          ? "거래대금을 못 받아서 이름순으로 다 보여요 · 조금 뒤 탭을 다시 눌러 주세요"
          : items.length
            ? `${TOP_SRC[cat]} 무기한선물 · ${what} 24시간 거래대금 ${items.length}위까지${volNote === "loading" ? " (새로 받는 중)" : volNote === "stale" ? " (조금 전 것)" : ""} · ←→ 코인/TradFi · 이름을 치면 탭 전체에서 찾아요`
            : "";
      if (note) head.push(h("p.hint", note));
    } else if (perpTab && items.length) head.push(h("p.hint", `${items.length}개 · 위에서 이름을 치면 바로 찾아요`));
    list.replaceChildren(...head, ...items.slice(0, perpTab ? 1200 : 60).map(row));
    if (!items.length) list.append(h("p.hint", input.value.trim() ? "이 탭에는 찾는 종목이 없어요 · '전체' 탭도 봐 주세요" : top ? "24시간 거래대금 받는 중…" : "받는 중…"));
    list.querySelector(".cur")?.scrollIntoView({ block: "nearest" });
  }

  /**
   * 마우스를 진짜로 움직였을 때만 그 줄을 고른다 (0.16.0). 전에는 pointerenter라서, 마우스가 목록 위에 가만히 있으면
   * 글자를 칠 때마다 바뀐 목록의 "마우스 아래 줄"이 골라져 Enter가 엉뚱한 종목을 열었다 (QQQ 치고 Enter → QQQB).
   * 창을 연 뒤 처음 본 위치는 기억만 하고, 위치가 달라진 다음부터 고른다 (목록이 바뀔 때 브라우저가 보내는 가짜 움직임은 위치가 같다)
   */
  let lastPt = null;
  function hoverRow(e, i) {
    const moved = !!lastPt && (e.screenX !== lastPt[0] || e.screenY !== lastPt[1]);
    lastPt = [e.screenX, e.screenY];
    if (moved) setCursor(i);
  }

  function setCursor(i) {
    if (i === cursor) return;
    cursor = i;
    list.querySelectorAll(".pick-row").forEach((el, k) => el.classList.toggle("cur", k === cursor));
  }

  async function search() {
    const text = input.value.trim();
    const my = ++seq;
    const perpTab = PERP_TABS.has(cat);
    const stocks = perpTab ? await perps(perpNames()) : await getStockList();
    if (my !== seq) return;
    const out = []; // 목록에서 찾은 것
    const extra = []; // 직접 입력 줄 + Yahoo에서 더 찾은 것 (맨 아래)
    let coins = []; // 전체 탭: 코인 무기한선물 (0.34.1)
    volNote = null;
    const seen = new Set();
    const inTab = (it) => cat === "all" || it.perpFor || catOf(it) === cat;
    const push = (it, to = out) => {
      if (!it?.id || seen.has(it.id) || !inTab(it)) return;
      seen.add(it.id);
      to.push(it);
    };
    const q = text ? makeQuery(text) : null;
    if (q) {
      const hits = stocks.filter((s) => q.test(s.idx) && inTab(s)).sort((a, b) => q.score(a.idx) - q.score(b.idx));
      // 티커를 정확히 쳤으면 그게 맨 위
      const direct = normalizeInput(text, marketOf);
      const exact = hits.find((s) => s.id === direct);
      if (exact) push(exact);
      for (const s of hits.slice(0, perpTab ? 1200 : 30)) push(s);
      if (!perpTab && direct && /^[A-Z0-9^=.\-:/]+$/i.test(text.replace(/\s/g, "")) && !seen.has(direct)) push({ id: direct, direct: true }, extra);
    } else if (perpTab) {
      // 0.53.0: 거래소 탭 첫 화면 = 코인 · TradFi 24시간 거래대금 1~100위. 이름을 치면 예전처럼 탭 전체에서 찾는다
      const mine = stocks.filter(inTab);
      const m = volMemo[cat];
      if (m?.map) for (const s of topPerps(mine, m.map, side)) push(s);
      if (!(m?.map && Date.now() - m.ts < VOL_MS)) {
        if (m?.err && Date.now() - m.err < 30e3) {
          // 방금 못 받았으면 다시 조르지 않는다. 전에 받은 것도 없으면 예전처럼 전부 (이름순)
          volNote = m.map ? "stale" : "fail";
          if (!m.map) for (const s of mine) push(s);
        } else {
          volNote = "loading";
          const again = () => my === seq && search();
          loadVols(cat).then(again, again);
        }
      }
    } else if (SUGGEST[cat]) {
      const byId = new Map(stocks.map((s) => [s.id, s]));
      for (const id of SUGGEST[cat]) push(byId.get(id) ?? { id });
    } else {
      // 전체·지수 탭: 앱이 기본으로 아는 것 (지수·심리 지표·24시간·자주 보는 ETF)을 종류별로
      const order = ["index", "us_etf", "us_stock", "bn", "ok", "hl", "other"];
      const list = stocks.filter((x) => x.builtin || x.desc).sort((a, b) => order.indexOf(catOf(a)) - order.indexOf(catOf(b)));
      for (const s of list) push(s);
    }
    // 숫자 하나(1~9, 0)만 쳤으면 맨 위에 "그 봉으로 바꾸기" (Alt+1~9, Alt+0과 같음. 9 = 월봉, 0 = 년봉)
    const tfRow = onTf && cat === "all" && /^[0-9]$/.test(text) ? [{ id: `tf:${text}`, tf: TF_KEYS[text === "0" ? 9 : +text - 1] }] : [];
    // 전체 탭에서 글자를 쳤으면 코인 무기한선물도 찾는다 (사용자 2026-11-30: 바이낸스·OKX 코인이 전체 탭에서 안 나왔다).
    // 주식·지수 결과(+ 바로 밑 24시간 짝) 다음, 직접 입력·Yahoo 결과 앞. 주식·원자재 선물은 지금처럼 짝 줄로만 (주식 검색이 길어지지 않게)
    const pickCoins = (list) => list.filter((x) => x.coin && !seen.has(x.id) && q.test(x.idx)).sort((a, b) => q.score(a.idx) - q.score(b.idx)).slice(0, COIN_MAX);
    // 이름이 똑같은 코인(BTC를 치면 OKX BTC·Hyperliquid BTC)은 맨 위 "똑같은 이름" 줄들 바로 밑으로 (BTCS·BTCW 같은 ETF 30줄 뒤로 밀리지 않게)
    const T = text.toUpperCase();
    const bare = (s) => String(s ?? "").toUpperCase().replace(/ 24H$/, "").replace(/ \(OKX\)$/, "").replace(/^1000/, "");
    const same = (it) => bare(describe(it.id).label) === T || bare(it.code) === T;
    const compose = () => {
      if (perpTab) return out;
      const head = withPerps(out);
      const have = new Set(head.map((x) => x.id));
      const mid = coins.filter((x) => !have.has(x.id));
      for (const x of mid) have.add(x.id);
      let k = 0;
      while (k < head.length && (head[k].perpFor || same(head[k]))) k++;
      const top = mid.filter((x) => bare(x.base) === T);
      const low = mid.filter((x) => bare(x.base) !== T);
      return [...tfRow, ...head.slice(0, k), ...top, ...head.slice(k), ...low, ...withPerps(extra).filter((x) => !have.has(x.id))];
    };
    const wantCoins = cat === "all" && !!q;
    if (wantCoins && perpCatalog) coins = pickCoins(perpCatalog);
    items = compose();
    cursor = 0;
    render();
    // 목록을 아직 못 받았으면 (앱을 켜고 처음 찾을 때) 받는 대로 덧붙인다
    if (wantCoins && !perpCatalog)
      perps(perpNames())
        .then((list) => {
          if (my !== seq) return;
          coins = pickCoins(list);
          items = compose();
          render();
        })
        .catch(() => {});
    // 영어 이름은 Yahoo에도 물어본다 (목록에 없는 종목)
    clearTimeout(yahooTimer);
    if (!perpTab && text.length >= 2 && /[a-z]/i.test(text)) {
      yahooTimer = setTimeout(async () => {
        try {
          const ys = await Y.search(text);
          if (my !== seq) return;
          for (const y of ys) {
            const id = preferLive(y.symbol);
            push(id === y.symbol ? { id, name: y.name, code: y.symbol, market: y.exchange, type: y.type } : { id }, extra);
          }
          items = compose();
          render();
        } catch {}
      }, 350);
    }
  }

  function choose(it) {
    if (!it) return;
    close();
    if (it.tf) return onTf?.(it.tf);
    onPick(it.id);
  }

  input.addEventListener("input", search);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor(Math.min(items.length - 1, cursor + 1));
      list.querySelector(".cur")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor(Math.max(0, cursor - 1));
      list.querySelector(".cur")?.scrollIntoView({ block: "nearest" });
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && PERP_TABS.has(cat) && !input.value) {
      // 거래소 탭 첫 화면: ←→로 코인 / TradFi
      e.preventDefault();
      side = side === "coin" ? "tradfi" : "coin";
      search();
    } else if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      choose(items[cursor]);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  });

  function open(text = "") {
    root.hidden = false;
    lastPt = null; // 열 때 마우스가 목록 위에 있어도 저절로 고르지 않게
    cat = "all";
    paintTabs();
    input.value = text;
    input.focus();
    search();
    perps(perpNames()).catch(() => {}); // 전체 탭 코인 검색용 목록을 미리 (하루 한 번 받아 둔 파일이라 보통 바로)
  }

  function close() {
    root.hidden = true;
    clearTimeout(yahooTimer);
    input.blur(); // 숨은 입력칸이 포커스를 쥐고 있으면 다음 글자가 차트로 안 간다
  }

  return {
    open,
    close,
    get isOpen() {
      return !root.hidden;
    },
  };
}
