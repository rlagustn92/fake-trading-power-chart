// 🎯 청산 지도 창 (0.55.0) — 툴바 🎯를 처음 누를 때만 불러온다 (main.js toggleLiqmap). 🐋 고래 데이터와는 따로 (사용자 요청)
// 창: 쏠림(펀딩 · 미결제약정) · 앞으로 터질 자리(하이퍼리퀴드 실제 포지션) · 지난 실제 청산(바이낸스 · OKX, 이 PC 기록)
// 차트: 가격축 옆 칸(view.js) + 큰 덩어리 점선 · 가격축 딱지 + 실제 청산 점. 창을 닫으면 칸 · 점선도 사라지고 하이퍼리퀴드 요청도 멈춘다.
// 사라 · 팔아라가 아니라 지도다. 어디서 반등한다는 예측은 하지 않는다 (연료가 끝나는 자리와 지난 기록만).
import { h } from "../ui/dom.js";
import { num } from "../ui/format.js";
import * as hub from "./hub.js";
import { createHlTracker, hlMarkets } from "./hl.js";
import { snapshot, history } from "./markets.js";
import { LiqView, COL_W } from "./view.js";
import { coinOf, hlNameFor, samePx, ladder, futureItems, clusters, fuelEnd, perBar, sumSince, to8h, fundingKind, oiChange, oiRead, wonText, leftText } from "./calc.js";

const DEF = { record: true, draw: true, range: 0.1, pastHours: 24, keepDays: 30, pos: null };
const RANGES = [0.05, 0.1, 0.2, 0.3];
const PAST = [
  [1, "1시간"],
  [24, "1일"],
  [72, "3일"],
  [168, "7일"],
  [720, "30일"],
];
const KEEP = [7, 30, 90];
const EXN = { binance: "바이낸스", okx: "OKX", bybit: "바이빗", hl: "하이퍼리퀴드" };
const ROWS = 40;

let cssDone = false;
function loadCss() {
  if (cssDone) return;
  cssDone = true;
  document.head.append(h("link", { rel: "stylesheet", href: new URL("./liqmap.css", import.meta.url).href }));
}

// 원달러 (Yahoo KRW=X, 30분 기억). 못 받으면 1450 어림
let fx = { at: 0, v: null };
async function usdKrw() {
  if (fx.v && Date.now() - fx.at < 30 * 60e3) return fx.v;
  try {
    const { spark } = await import("../sources/yahoo.js");
    const v = (await spark(["KRW=X"])).get("KRW=X")?.price;
    if (v > 500 && v < 5000) fx = { at: Date.now(), v };
  } catch {
    /* 그대로 */
  }
  return fx.v;
}

const p2 = (n) => String(n).padStart(2, "0");
const md = (ms) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const pctText = (x, d = 1) => (Number.isFinite(x) ? `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}%` : "—");
const fpct = (r) => (Number.isFinite(r) ? `${r >= 0 ? "+" : "−"}${Math.abs(r * 100).toFixed(4)}%` : "—");

/**
 * @param env {grid, cfg, replayT() (리플레이 시각 초 또는 null), isLive(c), onState(열림)}
 */
export function createLiqmap(env) {
  loadCss();
  const { grid, cfg } = env;
  const W = (cfg.liqmap = { ...DEF, ...(cfg.liqmap ?? {}) });
  const save = () => cfg.save?.();

  let visible = false;
  let showSet = false;
  let cell = null;
  let id = null;
  let c = null; // coinOf
  let hlName = null; // {name, mult} 하이퍼리퀴드 이름
  let hlState = ""; // "" 아직 · checking · yes · no
  let mk = null; // 펀딩 · 미결제약정 지금 값 {funding, oi, coins, list, at}
  let hist = null; // {ex: [[t, 코인]]}
  let histAt = 0;
  let mkAt = 0;
  let mkBusy = false;
  let recs = []; // 지난 실제 청산 (이 코인, 보는 기간)
  let recsKey = "";
  let recsAt = 0;
  let recsBusy = false;
  let view = null; // LiqView (붙어 있는 칸의 main에)
  let viewCell = null;
  let lastT = null;
  let gen = 0;
  let calc = null;
  const tracker = createHlTracker(() => {});
  let unLive = null;

  // ── 뼈대 ──
  const title = h("b.lq-title");
  const gear = h("button.lq-icon", { onclick: () => ((showSet = !showSet), paint()), "data-tip-text": "설정 (차트에 그리기 · 범위 · 지난 기록 기간 · 기록 계속)" }, "⚙");
  const close = h("button.lq-icon", { onclick: () => toggle(false), "data-tip-text": "닫기 (툴바 🎯로 다시 열어요) · 닫으면 차트의 칸 · 점선도 사라져요" }, "✕");
  const top = h("div.lq-top", { "data-tip-text": "끌어서 옮기기 · 두 번 누르면 원래 자리 (오른쪽 위)" }, title, h("span.grow"), gear, close);
  const body = h("div.lq-body");
  const root = h("div.lq-panel", { hidden: true }, top, body);
  for (const ev of ["pointerdown", "mousedown", "wheel", "dblclick", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());

  function toggle(force) {
    visible = typeof force === "boolean" ? force : !visible;
    env.onState?.(visible);
    root.hidden = !visible;
    if (visible) {
      unLive ??= hub.on("liqs", onLive);
      tick();
    } else {
      unLive?.();
      unLive = null;
      tracker.set(null);
      detachView();
    }
    paint();
  }

  // 실시간으로 들어오는 청산: 같은 코인이면 지난 기록에 붙인다 (리플레이 중에는 안 붙임: 미래라서)
  function onLive(rows) {
    if (!c || lastT != null) return;
    let n = 0;
    for (const r of rows) if (r.coin === c.coin) recs.push({ t: r.t, ex: r.ex, side: r.side, px: r.px, usd: r.usd }), n++;
    if (n) calc = null;
  }

  // ── 따라가기 (0.5초마다) ──
  function tick() {
    if (!visible) return;
    const cc = grid.current ?? null;
    if (cc !== cell) {
      cell = cc;
      attach();
    }
    const nid = cc?.cc?.symbol ? cc.info.id : null;
    const T = env.replayT?.() ?? null;
    if (nid !== id) {
      id = nid;
      gen++;
      c = coinOf(nid);
      hlName = null;
      hlState = "";
      mk = null;
      hist = null;
      mkAt = histAt = 0;
      recs = [];
      recsKey = "";
      calc = null;
      tracker.set(null);
    }
    if (T !== lastT) {
      lastT = T;
      recsKey = "";
      calc = null;
    }
    place();
    syncView();
    if (c) {
      if (lastT == null) {
        findHl();
        if (hlName) tracker.set(hlName.name); // 리플레이가 끝나면 다시
        loadMarkets();
      } else tracker.set(null);
      loadRecs();
    }
  }
  setInterval(() => {
    try {
      tick();
    } catch (e) {
      console.warn("[liqmap]", e);
    }
  }, 500);
  setInterval(() => {
    if (!visible) return;
    calc = null;
    paint();
  }, 1000);

  // 하이퍼리퀴드에 이 코인이 있나 (가격 5% 안)
  async function findHl() {
    if (hlState) return;
    hlState = "checking";
    const g = gen;
    try {
      const m = await hlMarkets();
      if (g !== gen) return;
      const nm = hlNameFor(c, m.set);
      const px = lastPrice();
      const mark = nm ? m.ctx.get(nm.name)?.mark : null;
      if (nm && px > 0 && mark > 0 && samePx((mark / nm.mult) * c.mult, px)) {
        hlName = nm;
        hlState = "yes";
        tracker.set(nm.name);
      } else {
        hlName = null;
        hlState = px > 0 ? "no" : ""; // 봉이 아직 없으면 다음에 다시
        tracker.set(null);
      }
    } catch {
      if (g === gen) hlState = "";
    }
    calc = null;
  }

  async function loadMarkets() {
    const now = Date.now();
    if (mkBusy || now - mkAt < 60e3) return;
    const px = lastPrice();
    if (!(px > 0)) return;
    mkBusy = true;
    const g = gen;
    try {
      const s = await snapshot(c.coin, px / c.mult, hlName);
      if (g !== gen) return;
      mk = { ...s, at: Date.now() };
      mkAt = Date.now();
      if (now - histAt > 5 * 60e3) {
        histAt = Date.now();
        const hs = await history(s.list);
        if (g === gen) hist = hs;
      }
      // 하이퍼리퀴드는 지난 기록 주소가 없어서, 창이 켜진 동안 1분마다 모은다
      if (s.coins.hl > 0) {
        hist ??= {};
        const a = (hist.hlLocal ??= []);
        a.push([Date.now(), s.coins.hl]);
        if (a.length > 1500) a.splice(0, a.length - 1500);
      }
    } catch (e) {
      console.warn("[liqmap] 펀딩 · 미결제약정 실패", e?.message ?? e);
      mkAt = Date.now() - 45e3; // 15초 뒤 다시
    } finally {
      mkBusy = false;
      calc = null;
    }
  }

  async function loadRecs() {
    const end = lastT != null ? lastT * 1000 : Date.now();
    const from = end - W.pastHours * 3600e3;
    const key = `${c.coin}|${W.pastHours}|${lastT ?? "live"}`;
    if (recsBusy || (key === recsKey && Date.now() - recsAt < 60e3)) return;
    recsBusy = true;
    const g = gen;
    try {
      const rows = await hub.records(c.coin, from, end + 1);
      if (g !== gen) return;
      recs = rows;
      recsKey = key;
      recsAt = Date.now();
    } catch (e) {
      console.warn("[liqmap] 청산 기록 읽기 실패", e?.message ?? e);
      recsAt = Date.now() - 50e3;
    } finally {
      recsBusy = false;
      calc = null;
    }
  }

  const lastPrice = () => {
    const b = cell?.bars;
    return b?.length ? b[b.length - 1].c : null;
  };

  // ── 계산 ──
  function compute() {
    if (calc) return calc;
    const price = lastPrice();
    if (!c || !(price > 0)) return (calc = { price });
    const live = lastT == null;
    const out = { price, live };
    const rows = ROWS;
    // 앞으로: 하이퍼리퀴드
    if (live && hlName) {
      const f = c.mult / hlName.mult;
      const items = futureItems(tracker.positions(), price, f);
      out.future = ladder(items, price, { range: W.range, rows });
      out.cl = clusters(out.future, price, 3);
      out.fuelDn = fuelEnd(out.future, price, 1);
      out.fuelUp = fuelEnd(out.future, price, -1);
      out.st = tracker.stats();
    }
    // 지난 실제 청산
    const end = live ? Date.now() : lastT * 1000;
    const shown = recs.filter((r) => r.t <= end);
    out.past = ladder(
      shown.map((r) => ({ px: r.px * c.mult, usd: r.usd, side: r.side })),
      price,
      { range: W.range, rows }
    );
    out.pcl = clusters(out.past, price, 1);
    out.h1 = sumSince(shown, end - 3600e3);
    out.all = sumSince(shown, end - W.pastHours * 3600e3);
    out.first = shown.length ? shown[0].t : null;
    const bars = cell?.bars ?? [];
    const dots = perBar(shown, bars.map((b) => b.t), c.mult).sort((a, b) => b.usd - a.usd).slice(0, 400);
    out.dots = dots;
    out.maxDot = dots.length ? dots[0].usd : 0;
    // 쏠림
    if (live && mk) {
      const fs = Object.entries(mk.funding).map(([ex, f]) => ({ ex, r8: to8h(f.rate, f.hours), ...f })).filter((x) => Number.isFinite(x.r8));
      out.funding = fs;
      out.fAvg = fs.length ? fs.reduce((s, x) => s + x.r8, 0) / fs.length : NaN;
      const nexts = fs.filter((x) => x.ex !== "hl" && x.next > Date.now()).map((x) => x.next);
      out.next = nexts.length ? Math.min(...nexts) : null;
      out.oiUsd = Object.values(mk.oi).reduce((s, v) => s + (v > 0 ? v : 0), 0);
      out.oiN = Object.keys(mk.oi).length;
      const series = [];
      for (const ex of ["binance", "okx", "bybit"]) {
        const s = hist?.[ex];
        if (!s?.length) continue;
        series.push(mk.coins[ex] > 0 ? [...s, [mk.at, mk.coins[ex]]] : s);
      }
      if (hist?.hlLocal?.length) series.push(hist.hlLocal);
      const now = mk.at;
      out.oi1 = oiChange(series, 3600e3, now);
      out.oi4 = oiChange(series, 4 * 3600e3, now);
      out.oi24 = oiChange(series, 24 * 3600e3, now);
      const pAt = (span) => {
        const t = now / 1000 - span;
        for (let i = bars.length - 1; i >= 0; i--) if (bars[i].t <= t) return (price / bars[i].c - 1) * 100;
        return NaN;
      };
      out.p1 = pAt(3600);
      out.p24 = pAt(86400);
      out.read1 = oiRead(out.p1, out.oi1.pct);
      out.read24 = oiRead(out.p24, out.oi24.pct);
    }
    return (calc = out);
  }

  // ── 차트 그림 ──
  function detachView() {
    if (view && viewCell) {
      try {
        viewCell.main?.detachPrimitive(view);
      } catch {
        /* 이미 없음 */
      }
    }
    view = null;
    viewCell = null;
  }
  function syncView() {
    const want = visible && W.draw && c && cell?.main;
    if (!want || viewCell !== cell) detachView();
    if (!want) return;
    if (!view) {
      view = new LiqView();
      viewCell = cell;
      try {
        cell.main.attachPrimitive(view);
      } catch (e) {
        console.warn("[liqmap] 차트에 못 붙임", e);
        view = null;
        viewCell = null;
      }
    }
  }
  let viewSig = "";
  function drawView(x, won) {
    if (!view) return;
    const lines = [];
    const fuel = [];
    const src = x.future?.max > 0 ? "f" : "p";
    if (src === "f") {
      for (const k of x.cl.above.slice(0, 2)) lines.push({ px: k.px, side: -1, text: `숏 청산 ${won(k.usd)} 쌓임` });
      for (const k of x.cl.below.slice(0, 2)) lines.push({ px: k.px, side: 1, text: `롱 청산 ${won(k.usd)} 쌓임` });
      if (x.fuelDn != null) fuel.push({ px: x.fuelDn, side: 1, text: "↓ 이 아래로 연료 끝" });
      if (x.fuelUp != null) fuel.push({ px: x.fuelUp, side: -1, text: "↑ 이 위로 연료 끝" });
    } else if (x.past?.max > 0) {
      for (const k of x.pcl.above) lines.push({ px: k.px, side: -1, text: `지난 숏 청산 ${won(k.usd)}` });
      for (const k of x.pcl.below) lines.push({ px: k.px, side: 1, text: `지난 롱 청산 ${won(k.usd)}` });
    }
    const pastName = PAST.find(([hh]) => hh === W.pastHours)?.[1] ?? "";
    const d = { future: x.future ?? null, past: x.past ?? null, lines, fuel, dots: x.dots ?? [], maxDot: x.maxDot, head: { fut: x.future ? "앞으로" : "", past: `지난 ${pastName}` } };
    const sig = JSON.stringify([d.lines, d.fuel, x.future?.max, x.future?.long?.join(), x.future?.short?.join(), x.past?.max, x.past?.long?.join(), x.past?.short?.join(), d.dots.length, x.maxDot, x.dots?.[0]?.i, cell?.bars?.length]);
    if (sig === viewSig) return;
    viewSig = sig;
    view.set(d);
  }

  // ── 자리 (칸 오른쪽 위가 기본: 청산 지도 칸 왼쪽, 끌면 기억) ──
  function attach() {
    const b = cell?.root?.querySelector?.(".cell-body");
    if (b && root.parentNode !== b) b.append(root);
  }
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  let dragging = false;
  function place() {
    if (!cell || !root.parentNode || dragging) return;
    const box = root.parentNode;
    if (W.pos) {
      root.style.left = `${clamp(W.pos.l, 0, Math.max(0, box.clientWidth - root.offsetWidth))}px`;
      root.style.top = `${clamp(W.pos.t, 0, Math.max(0, box.clientHeight - 40))}px`;
      root.style.right = "auto";
    } else {
      let right = 70;
      try {
        right = Math.round(cell.chart.priceScale("right").width() || 60) + (W.draw ? COL_W : 0) + 12;
      } catch {}
      root.style.left = "auto";
      root.style.right = `${right}px`;
      root.style.top = "44px";
    }
  }
  top.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button") || !root.parentNode) return;
    e.preventDefault();
    try {
      top.setPointerCapture(e.pointerId);
    } catch {}
    dragging = true;
    root.classList.add("moving");
    const box = root.parentNode;
    const [l0, t0, x0, y0] = [root.offsetLeft, root.offsetTop, e.clientX, e.clientY];
    const move = (ev) => {
      W.pos = { l: Math.round(clamp(l0 + ev.clientX - x0, 0, Math.max(0, box.clientWidth - root.offsetWidth))), t: Math.round(clamp(t0 + ev.clientY - y0, 0, Math.max(0, box.clientHeight - 40))) };
      root.style.left = `${W.pos.l}px`;
      root.style.top = `${W.pos.t}px`;
      root.style.right = "auto";
    };
    const up = () => {
      top.removeEventListener("pointermove", move);
      top.removeEventListener("pointerup", up);
      top.removeEventListener("pointercancel", up);
      dragging = false;
      root.classList.remove("moving");
      save();
    };
    top.addEventListener("pointermove", move);
    top.addEventListener("pointerup", up);
    top.addEventListener("pointercancel", up);
  });
  top.addEventListener("dblclick", (e) => {
    if (e.target.closest("button")) return;
    W.pos = null;
    save();
    place();
  });

  // ── 창 그리기 ──
  function paint() {
    if (!visible) return;
    usdKrw();
    const rate = fx.v ?? 1450;
    const won = (usd) => `${wonText(usd * rate)}${fx.v ? "" : "(어림)"}`;
    title.textContent = `🎯 ${cell?.info?.label ?? ""} 청산 지도`;
    if (!c) {
      detachView();
      body.replaceChildren(h("div.lq-dim", "코인 무기한 선물 차트에서만 보여요 (바이낸스 · OKX · 하이퍼리퀴드 종목)"), showSet ? settings() : null);
      return;
    }
    const x = compute();
    const fmt = (v) => (v == null ? "—" : num(v, cell?.decimals ?? 2));
    drawView(x, won);
    const rows = [];
    if (!x.live) rows.push(h("div.lq-note", `⏪ 리플레이 ${md(lastT * 1000)} 기준 · 그때까지 이 PC에 쌓인 실제 청산만 (펀딩 · 하이퍼리퀴드 포지션은 지금 것이라 숨겨요)`));

    // 쏠림
    if (x.live) {
      const sec = [h("div.lq-h", "쏠림")];
      if (!mk) sec.push(h("div.lq-dim", "펀딩 · 미결제약정 읽는 중…"));
      else {
        const k = fundingKind(x.fAvg);
        sec.push(
          h(
            "div.lq-line",
            { "data-tip-text": "펀딩 = 롱과 숏 중 많은 쪽이 상대에게 내는 돈 (+면 롱이 냄 = 롱이 많음)\n거래소마다 정산 주기가 달라서(1 · 4 · 8시간) 8시간 기준으로 바꿨어요\n보통 = +0.01% 근처 · 과열 기준(+0.03%, −0.02%)은 제가 잡은 값이에요\n쏠림이 크다고 바로 뒤집히진 않아요 (며칠 가기도 해요)" },
            h("b", "펀딩 "),
            k ? h(`span.lq-k.${k.k}`, k.text) : "",
            h("span.lq-dim", " 8시간 기준 "),
            ...x.funding.map((f) => h("span.lq-ex", { "data-tip-text": `${EXN[f.ex]} ${fpct(f.rate)} / ${f.hours}시간마다` }, `${EXN[f.ex]} ${fpct(f.r8)}`))
          )
        );
        if (x.next) sec.push(h("div.lq-dim", `다음 정산 ${leftText(x.next - Date.now())} 뒤`));
        const ch = (o, name) => h(`span.${o.pct > 0 ? "up" : o.pct < 0 ? "down" : "flat"}`, { "data-tip-text": `지난 기록이 있는 ${o.n}곳 합 (코인 수 기준, 가격 변화는 빠져요)` }, ` ${name} ${pctText(o.pct)}`);
        sec.push(h("div.lq-line", { "data-tip-text": "미결제약정 = 아직 열려 있는 선물 포지션 크기 (롱 = 숏이라 한쪽만 셈)\n늘면 새 돈이 들어오는 중, 줄면 정리 · 청산 중" }, h("b", "미결제약정 "), `${won(x.oiUsd)} (${x.oiN}곳)`, ch(x.oi1, "1시간"), ch(x.oi4, "4시간"), ch(x.oi24, "24시간")));
        if (x.read1) sec.push(h("div.lq-read", { "data-tip-text": `1시간 가격 ${pctText(x.p1)} · 미결제약정 ${pctText(x.oi1.pct)}\n누가 샀는지는 몰라요 — 흔한 해석이에요` }, `→ 1시간: ${x.read1}`));
        if (x.read24) sec.push(h("div.lq-read", { "data-tip-text": `24시간 가격 ${pctText(x.p24)} · 미결제약정 ${pctText(x.oi24.pct)}` }, `→ 24시간: ${x.read24}`));
      }
      rows.push(h("div.lq-sec", ...sec));
    }

    // 앞으로 터질 자리
    if (x.live) {
      const sec = [h("div.lq-h", { "data-tip-text": "하이퍼리퀴드는 누가 얼마에 몇 배로 들어갔는지 공개해요 (바이낸스 · OKX는 공개하지 않아요)\n체결에 나온 주소의 포지션을 하나씩 물어봐서 청산가를 가격 칸에 쌓아요\n켜 둘수록 많이 모여요 (다음에 켤 때 이어서)" }, "앞으로 터질 자리 · 하이퍼리퀴드 실제 포지션")];
      if (hlState !== "yes" && hlState !== "no") sec.push(h("div.lq-dim", "하이퍼리퀴드 확인 중…"));
      else if (!hlName || !x.cl) sec.push(h("div.lq-dim", `하이퍼리퀴드에 ${c.coin}이(가) 없어서 못 봐요 (바이낸스 · OKX는 포지션을 공개하지 않아요). 아래 지난 실제 청산만 보여요`));
      else {
        const s = x.st;
        const row = (k, side) => h(`div.lq-row.${side > 0 ? "down" : "up"}`, `${side > 0 ? "▼" : "▲"} ${fmt(k.px)} ${side > 0 ? "아래" : "위"} · ${side > 0 ? "롱" : "숏"} 청산 ${won(k.usd)} (${pctText(k.pct)})`);
        const above = [...x.cl.above].sort((a, b) => b.px - a.px);
        const below = [...x.cl.below].sort((a, b) => b.px - a.px);
        if (!above.length && !below.length) sec.push(h("div.lq-dim", `±${Math.round(W.range * 100)}% 안에 아직 모인 청산가가 없어요 (모으는 중)`));
        if (x.fuelUp != null) sec.push(h("div.lq-fuel", { "data-tip-text": "보는 범위 안에서, 지금가에서 멀어지며 더할 때 위쪽 합의 90%에 닿는 곳\n그 너머로는 쌓인 숏 청산이 거의 없어요 (연쇄로 밀어 올릴 연료가 끝)" }, `↑ ${fmt(x.fuelUp)} 위로 연료 끝 (${pctText((x.fuelUp / x.price - 1) * 100)})`));
        for (const k of above) sec.push(row(k, -1));
        sec.push(h("div.lq-now", `지금 ${fmt(x.price)}`));
        for (const k of below) sec.push(row(k, 1));
        if (x.fuelDn != null) sec.push(h("div.lq-fuel", { "data-tip-text": "보는 범위 안에서, 지금가에서 멀어지며 더할 때 아래쪽 합의 90%에 닿는 곳\n그 아래로는 쌓인 롱 청산이 거의 없어요 (연쇄로 밀어 내릴 연료가 끝)\n반등 자리라는 뜻은 아니에요" }, `↓ ${fmt(x.fuelDn)} 아래로 연료 끝 (${pctText((x.fuelDn / x.price - 1) * 100)})`));
        sec.push(
          h(
            "div.lq-dim",
            { "data-tip-text": "본 몫 = 확인한 포지션 크기 ÷ 하이퍼리퀴드 미결제약정\n청산 없음 = 담보가 넉넉해서 청산가가 없는 포지션 (지도에 안 들어가요)\n하이퍼리퀴드 요청은 1분 한도의 30%쯤만 써요" },
            `하이퍼리퀴드 미결제약정의 ${s.cover != null ? Math.round(s.cover * 100) : "—"}% 봤어요 · 포지션 ${s.withPos.toLocaleString()}개 (청산 없음 ${s.noLiq}) · 확인 대기 ${s.queue.toLocaleString()}${s.err ? ` · ⚠ ${s.err}` : ""}`
          )
        );
      }
      rows.push(h("div.lq-sec", ...sec));
    }

    // 지난 실제 청산
    {
      const pastName = PAST.find(([hh]) => hh === W.pastHours)?.[1] ?? `${W.pastHours}시간`;
      const sec = [h("div.lq-h", { "data-tip-text": "바이낸스 · OKX 전 종목 실제 청산을 이 PC에 쌓은 것 (앱이 켜져 있던 동안만)\n바이낸스는 1초에 종목마다 1건만 보내 줘서 큰 폭락 때는 실제보다 적게 잡혀요\n차트 점 = 그 봉에서 터진 청산 (크기 = 금액)" }, `지난 실제 청산 · 바이낸스 · OKX · ${pastName}`)];
      const rec = hub.wants().rec;
      if (!recs.length) sec.push(h("div.lq-dim", rec ? "아직 이 PC에 쌓인 기록이 없어요 (앱이 켜져 있는 동안 쌓여요)" : "기록이 꺼져 있어요 (⚙에서 켜요)"));
      else {
        sec.push(h("div.lq-line", h("span.lq-dim", "1시간 "), h("span.down", `롱 ${won(x.h1.long)}`), " · ", h("span.up", `숏 ${won(x.h1.short)}`), h("span.lq-dim", `  ${pastName} `), h("span.down", `롱 ${won(x.all.long)}`), " · ", h("span.up", `숏 ${won(x.all.short)}`)));
        const big = [...(x.pcl.below ?? []), ...(x.pcl.above ?? [])].sort((a, b) => b.usd - a.usd)[0];
        if (big) sec.push(h("div.lq-line", h("span.lq-dim", "가장 많이 터진 곳 "), `${fmt(big.px)} (${big.px < x.price ? "롱" : "숏"} ${won(big.usd)})`));
        sec.push(h("div.lq-dim", `보는 기간 첫 기록 ${md(x.first)} · ${rec ? `기록 켜짐 · ${W.keepDays}일 보관` : "기록 꺼짐"}`));
      }
      rows.push(h("div.lq-sec", ...sec));
    }
    rows.push(h("div.lq-foot", "지도예요, 사라 · 팔아라가 아니에요. 연료 끝 = 그 너머로 쌓인 청산이 거의 없는 곳 (반등 자리라는 뜻은 아님)"));
    if (showSet) rows.push(settings());
    body.replaceChildren(...rows);
  }

  function settings() {
    const chips = (label, list, get, set, name = (v) => v) =>
      h(
        "div.lq-chips",
        h("span.lq-dim", label),
        ...list.map((v) =>
          h(
            `button.lq-chip${get() === v ? ".on" : ""}`,
            {
              onclick: () => {
                set(v);
                save();
                calc = null;
                viewSig = "";
                recsKey = "";
                syncView();
                paint();
              },
            },
            name(v)
          )
        )
      );
    return h(
      "div.lq-set",
      chips("차트에 그리기", [true, false], () => W.draw, (v) => (W.draw = v), (v) => (v ? "켬" : "끔")),
      chips("보는 범위 ±", RANGES, () => W.range, (v) => (W.range = v), (v) => `${Math.round(v * 100)}%`),
      chips(
        "지난 기록",
        PAST.map(([hh]) => hh),
        () => W.pastHours,
        (v) => (W.pastHours = v),
        (v) => PAST.find(([hh]) => hh === v)[1]
      ),
      chips(
        "기록 계속",
        [true, false],
        () => W.record,
        (v) => {
          W.record = v;
          hub.set({ rec: v, keepDays: W.keepDays });
        },
        (v) => (v ? "켬" : "끔")
      ),
      chips(
        "보관",
        KEEP,
        () => W.keepDays,
        (v) => {
          W.keepDays = v;
          hub.set({ keepDays: v });
        },
        (v) => `${v}일`
      ),
      h("div.lq-dim", "기록 계속 = 앱이 켜져 있는 동안 바이낸스 · OKX 전 종목 청산을 이 PC에 쌓아요 (연결 2개, 차트와 따로). 보관이 지난 기록은 지워요")
    );
  }

  return { toggle: () => toggle() };
}
