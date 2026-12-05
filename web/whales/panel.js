// 🐋 고래 데이터 패널 (0.44.0, 사용자 요청 2026-12-04: 큰 체결 · 청산 · 롱숏 비율을 종목마다, 거래소 6곳 모아서)
// - 선택한 칸의 종목을 거래소 6곳(바이낸스·바이비트·OKX·게이트·비트겟·하이퍼리퀴드)에서 모아 본다. 바이낸스·OKX·하이퍼리퀴드 선물 차트만
// - 툴바 🐋 버튼은 늘 있고, 패널 안 "전체" 스위치를 켜야 받기 시작 (앱을 켤 때마다 꺼진 채로). 섹션마다 스위치 → 끄면 그 연결도 끊는다
// - 연결은 작업 칸(worker.js)에서만. 이 파일은 걸러진 고래를 그리기만 (0.25초 묶음, 목록 200줄, 창을 내리면 안 그림)
// - 차트 크기를 바꾸지 않게 칸 위에 떠 있다 (가격 눈금 왼쪽). 리플레이·백테스트 중에는 쉰다
import { h } from "../ui/dom.js";
import { toast } from "../ui/dialog.js";
import { EXCHANGES, exOf, baseOf, wonText, pxText } from "./parse.js";
import { resolve, ratios, usdKrw } from "./markets.js";

const TRADE_CHIPS = [1e7, 3e7, 5e7, 1e8, 3e8, 5e8, 1e9, 5e9];
const LIQ_CHIPS = [1e6, 5e6, 1e7, 5e7, 1e8, 3e8];
const LIST_MAX = 200;
const MIN_H = 160; // 높이를 줄여도 이만큼은 (제목 · 한두 줄 · 거래소 딱지)
const FX_FALLBACK = 1450; // 환율을 못 받았을 때만 (화면에 그렇다고 적는다)
const DEF = {
  sec: { ratio: true, trades: true, liqs: true },
  ex: Object.fromEntries(EXCHANGES.map((e) => [e.key, true])),
  minTrade: {}, // 이름 뿌리(BTC·SOXL)마다 원화
  minLiq: {},
  sound: { on: false, vol: 0.5, trade: 3e8, liq: 5e7 },
  ratioOpen: false,
  pos: null, // 옮긴 자리 {r: 칸 오른쪽 끝에서, t: 위에서} px · null = 가격 눈금 왼쪽 (기본)
  h: null, // 정한 높이 px · null = 칸 아래까지
};
const STATE_TEXT = { on: "받는 중", wait: "연결 중", connecting: "연결 중", retry: "끊겨서 다시 연결 기다리는 중", rest: "잠깐 쉬는 중 (5분에 연결을 너무 많이 해서)", bad: "거래소가 구독을 거절", off: "꺼짐" };
const SKIP_TEXT = { 없음: "이 거래소엔 이 종목이 없어요", "가격이 달라 뺌": "이름은 같은데 가격이 달라서 다른 것으로 봤어요", "확인 못 함": "확인하지 못했어요 (잠시 뒤 다시)" };

let cssDone = false;
function loadCss() {
  if (cssDone) return;
  cssDone = true;
  document.head.append(h("link", { rel: "stylesheet", href: new URL("./whales.css", import.meta.url).href }));
}

const p2 = (n) => String(n).padStart(2, "0");
const hhmmss = (t) => {
  const d = new Date(t);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
};

export function createWhales({ grid, cfg, isLive, onState }) {
  loadCss();
  const saved = cfg.whales ?? {};
  const W = (cfg.whales = { ...structuredClone(DEF), ...saved, sec: { ...DEF.sec, ...saved.sec }, ex: { ...DEF.ex, ...saved.ex }, sound: { ...DEF.sound, ...saved.sound } });
  const save = () => cfg.save?.();

  let visible = false;
  let on = false; // 전체 스위치 (저장 안 함: 켤 때마다 꺼짐)
  let cell = null;
  let id = null;
  let B = null; // baseOf 결과
  let mk = null; // resolve 결과 {base, list, skip}
  let gen = 0; // 종목이 바뀔 때마다 +1 (늦게 온 옛 종목 결과 버리기)
  let fx = null;
  let lastLive = null;
  const rows = { trades: [], liqs: [] };
  const fresh = { trades: [], liqs: [] };
  let rebuild = { trades: true, liqs: true };
  let rat = null;
  let ratTimer = 0;
  let ratBusy = false;
  let ratAt = 0; // 마지막으로 받은 때 (같은 종목이면 5분 안에 다시 안 받는다)
  let ratGen = -1;
  let limitTimer = 0;
  let status = {};
  let worker = null;
  let lastBeat = 0;
  let starts = [];
  let restarts = [];
  let note = "";
  let idTimer = 0;
  let paintTimer = 0;

  // ── 화면 뼈대 ──
  const masterBtn = h("button.wh-pill", { onclick: () => setOn(!on) });
  const title = h("b.wh-title");
  const foldBtn = h("button.wh-icon", { onclick: () => toggle(false), "data-tip-text": "패널 접기 (받는 것은 그대로, 끄려면 전체 스위치)" }, "—");
  const msg = h("div.wh-msg", { hidden: true });
  const fxEl = h("span.wh-fx");
  const exBar = h("div.wh-exbar");

  function section(key, name, tip) {
    const sw = h("button.wh-pill.small", { onclick: () => setSec(key, !W.sec[key]) });
    const sum = h("span.wh-sum");
    const gear = key === "ratio" ? null : h("button.wh-icon", { onclick: () => ((setBox.hidden = !setBox.hidden), paintSettings(key)), "data-tip-text": "기준 금액 · 소리" }, "⚙");
    const snd = key === "ratio" ? null : h("button.wh-icon.snd", { onclick: () => toggleSound(), "data-tip-text": "🔊 소리 켜기·끄기 (기준 금액은 ⚙)" }, "🔊");
    const head = h("div.wh-sechead", h("span.wh-secname", { "data-tip-text": tip }, name), sum, gear, snd, sw);
    const setBox = h("div.wh-settings", { hidden: true });
    const body = h("div.wh-secbody");
    const el = h("section.wh-sec", { className: `wh-sec ${key}` }, head, setBox, body);
    return { el, sw, sum, body, setBox, snd };
  }
  const S = {
    ratio: section("ratio", "롱/숏 비율", "거래소마다 롱 계정과 숏 계정의 비중 (계정 수 기준, 5분마다)\n돈의 크기가 아니라 사람 수라서, 한쪽으로 쏠렸는지 보는 참고용이에요"),
    trades: section("trades", "고래 체결", "한 번에 크게 체결된 거래 (같은 순간·같은 방향으로 잘게 나뉜 체결은 합쳐서)\n매수·매도는 시장가로 먼저 들어온 쪽이에요\n고래 = 큰 주문일 뿐, 한 사람이라는 보장은 없어요"),
    liqs: section("liqs", "고래 청산", "거래소가 강제로 정리한 포지션\n바이낸스·비트겟은 1초에 한두 건만 보내 줘서 일부가 빠져요 · 하이퍼리퀴드는 청산 자료가 없어요"),
  };
  S.ratio.body.addEventListener("click", () => {
    W.ratioOpen = !W.ratioOpen;
    save();
    paintRatio();
  });

  // 제목 줄 = 끌어서 옮기는 손잡이, 아래 막대 = 높이 손잡이 (0.45.1 사용자: "고래데이터 창 움직이지 못하지?")
  const topBar = h("div.wh-top", { "data-tip-text": "끌어서 옮기기 · 두 번 누르면 원래 자리 (가격 눈금 왼쪽)" }, title, h("span.grow"), h("span.wh-mlabel", "전체"), masterBtn, foldBtn);
  const grip = h("div.wh-grip", { "data-tip-text": "끌어서 높이 바꾸기 · 두 번 누르면 처음 높이" });
  const root = h(
    "div.wh-panel",
    { hidden: true },
    topBar,
    msg,
    S.ratio.el,
    S.trades.el,
    S.liqs.el,
    h("div.wh-foot", exBar, fxEl),
    grip
  );
  const tab = h("button.wh-tab", { hidden: true, onclick: () => toggle(true), "data-tip-text": "🐋 고래 데이터 패널 펼치기 (지금 받는 중)" }, "🐋");
  // 패널 위의 마우스·휠이 아래 차트로 가지 않게 (목록 스크롤은 그대로)
  for (const ev of ["pointerdown", "mousedown", "wheel", "dblclick", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());

  // ── 상태 ──
  function toggle(force) {
    visible = typeof force === "boolean" ? force : !visible;
    tick();
    paint();
  }

  async function setOn(v) {
    if (v && !supported()) return;
    on = v;
    note = "";
    restarts = [];
    if (on) {
      ensureAudio();
      fx = (await usdKrw()) ?? fx;
    }
    onState?.(on);
    sync();
    paint();
  }

  function setSec(key, v) {
    W.sec[key] = v;
    save();
    if (!v && key !== "ratio") {
      rows[key] = [];
      fresh[key] = [];
      rebuild[key] = true;
    }
    sync();
    paint();
  }

  const supported = () => !!(cell?.info?.kind === "perp" && B);
  const minTrade = () => W.minTrade[B?.base] ?? 1e8;
  const minLiq = () => W.minLiq[B?.base] ?? 5e6;
  const fxv = () => fx ?? FX_FALLBACK;

  /** 지금 받아야 하는 것만 돌린다 (안 받을 땐 작업 칸 자체를 없앤다) */
  function sync() {
    const live = !!cell && isLive(cell);
    const anyWs = W.sec.trades || W.sec.liqs;
    const want = on && live && supported() && mk && Object.keys(mk.list).length && anyWs;
    if (!want) stopWorker();
    else if (!worker) startWorker();
    else sendSet();
    ratioLoop();
  }

  // ── 작업 칸 ──
  function startWorker() {
    const now = Date.now();
    starts = starts.filter((t) => now - t < 300e3);
    if (starts.length >= 6) {
      note = "잠깐 쉬는 중이에요 (5분 안에 너무 자주 켰어요) · 곧 다시 켜져요";
      if (!limitTimer)
        limitTimer = setTimeout(() => {
          limitTimer = 0;
          note = "";
          sync();
          paint();
        }, starts[0] + 300e3 - now + 500);
      paint();
      return;
    }
    starts.push(now);
    try {
      worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    } catch (e) {
      console.warn("[whales] 작업 칸을 만들지 못함", e?.message ?? e);
      note = "고래 데이터 작업 칸을 만들지 못했어요";
      worker = null;
      paint();
      return;
    }
    lastBeat = now;
    worker.onmessage = (e) => onWorker(e.data);
    worker.onerror = (e) => {
      console.warn("[whales] 작업 칸 오류", e?.message ?? e);
      restart("오류");
    };
  }
  function stopWorker() {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    status = {};
  }
  function restart(why) {
    stopWorker();
    const now = Date.now();
    restarts = restarts.filter((t) => now - t < 300e3);
    if (restarts.length >= 3) {
      on = false;
      onState?.(false);
      note = `고래 데이터가 멈췄어요 (${why}) · 전체 스위치를 다시 켜 보세요`;
      console.warn("[whales] 5분에 3번 넘게 다시 시작해서 멈춤", why);
      paint();
      return;
    }
    restarts.push(now);
    sync();
  }
  function sendSet() {
    if (!worker || !mk) return;
    const markets = Object.fromEntries(Object.entries(mk.list).map(([ex, r]) => [ex, { inst: r.inst, mult: r.mult }]));
    worker.postMessage({ type: "set", markets, sec: { trades: !!W.sec.trades, liqs: !!W.sec.liqs }, exOn: { ...W.ex }, min: { trade: minTrade() / fxv(), liq: minLiq() / fxv() } });
  }
  function onWorker(m) {
    if (!m || !worker) return;
    lastBeat = Date.now();
    if (m.type === "ready") sendSet();
    else if (m.type === "status") {
      status = m.st ?? {};
      paintEx();
    } else if (m.type === "rows") {
      worker.postMessage({ type: "ack" });
      take("trades", m.trades);
      take("liqs", m.liqs);
      schedulePaint();
    }
  }
  function take(kind, list) {
    if (!list?.length || !W.sec[kind]) return;
    const now = Date.now();
    for (const r of list.sort((a, b) => a.t - b.t)) {
      rows[kind].unshift(r);
      fresh[kind].push(r);
      const won = r.usd * fxv();
      if (now - r.t < 5000 && won >= (kind === "trades" ? Math.max(W.sound.trade, minTrade()) : Math.max(W.sound.liq, minLiq()))) beep(kind, r.side);
    }
    if (rows[kind].length > LIST_MAX) rows[kind].length = LIST_MAX;
    if (fresh[kind].length > LIST_MAX) {
      fresh[kind] = []; // 안 보는 동안 쌓인 것: 보일 때 목록을 통째로 다시 그린다
      rebuild[kind] = true;
    }
  }

  // 10초 동안 작업 칸 소식이 없으면 새로 (2초마다 상태를 보내게 돼 있다)
  setInterval(() => {
    if (worker && Date.now() - lastBeat > 10e3) restart("10초 동안 소식 없음");
  }, 2000);

  // ── 종목 따라가기 (0.5초마다 선택 칸·종목·리플레이 여부만 본다) ──
  function tick() {
    if (!visible && !on) return;
    const c = grid.current ?? null;
    if (c !== cell) {
      cell = c;
      attach();
    }
    const nid = c?.cc?.symbol ?? null;
    if (nid !== id) {
      id = nid;
      symbolChanged();
    }
    place();
    const live = !!c && isLive(c);
    if (live !== lastLive) {
      lastLive = live;
      sync();
      paint();
    }
  }
  setInterval(tick, 500);

  function symbolChanged() {
    gen++;
    mk = null;
    rat = null;
    rows.trades = [];
    rows.liqs = [];
    rebuild = { trades: true, liqs: true };
    B = cell?.info?.kind === "perp" ? baseOf(id) : null;
    if (worker) worker.postMessage({ type: "set", markets: {} }); // 옛 종목 연결은 바로 닫는다
    clearTimeout(idTimer);
    if (!B) stopWorker(); // 전체 스위치는 그대로 (지원되는 종목으로 돌아오면 다시 받는다)
    paint();
    if (!B) return;
    const my = gen;
    // 종목을 빠르게 넘길 때 거래소에 연결을 몰아서 하지 않게 0.8초 머물면 그때
    idTimer = setTimeout(async () => {
      const r = await resolve(B).catch((e) => (console.warn("[whales] 종목 확인 실패", e?.message ?? e), null));
      if (my !== gen) return;
      mk = r;
      sync();
      paint();
    }, 800);
  }

  // ── 롱/숏 비율 (REST, 5분마다) ──
  async function ratioLoop() {
    clearTimeout(ratTimer);
    ratTimer = 0;
    if (!(on && W.sec.ratio && mk && cell && isLive(cell)) || ratBusy) return;
    const wait = ratGen === gen ? ratAt + 5 * 60e3 - Date.now() : 0;
    if (wait > 0) {
      ratTimer = setTimeout(ratioLoop, wait);
      return;
    }
    ratBusy = true;
    const my = gen;
    try {
      const r = await ratios(mk.list);
      if (my === gen) {
        rat = r;
        ratAt = Date.now();
        ratGen = my;
      }
    } catch (e) {
      console.warn("[whales] 롱숏 비율 실패", e?.message ?? e);
    } finally {
      ratBusy = false;
    }
    paintRatio();
    if (my === gen) ratTimer = setTimeout(ratioLoop, 5 * 60e3);
    else ratioLoop();
  }

  // ── 소리 (파일 없이 짧은 삑) ──
  let actx = null;
  let lastSound = 0;
  function ensureAudio() {
    if (!W.sound.on || actx) return;
    try {
      actx = new AudioContext();
    } catch {
      actx = null;
    }
  }
  function toggleSound() {
    W.sound.on = !W.sound.on;
    save();
    ensureAudio();
    if (W.sound.on) beep("trades", 1);
    paint();
  }
  function beep(kind, side) {
    if (!W.sound.on || !actx || !(W.sound.vol > 0)) return;
    const now = performance.now();
    if (now - lastSound < 250) return; // 쏟아질 때 연달아 울리지 않게
    lastSound = now;
    try {
      const f = kind === "trades" ? (side === 1 ? 880 : 587) : side === "S" ? 784 : 392;
      const t0 = actx.currentTime;
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.001, W.sound.vol * 0.35), t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + (kind === "liqs" ? 0.3 : 0.15));
      o.connect(g).connect(actx.destination);
      o.start(t0);
      o.stop(t0 + 0.32);
    } catch {
      /* 소리는 안 나도 그만 */
    }
  }

  // ── 자리 ──
  function attach() {
    const body = cell?.root?.querySelector?.(".cell-body");
    if (body && root.parentNode !== body) {
      body.append(root, tab);
      lastPlace = "";
    }
  }
  let lastPlace = "";
  let dragging = false;
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  function place(force) {
    if (!cell || root.parentNode == null || (dragging && !force)) return;
    let right = 64;
    let bottom = 32;
    let top = 6;
    const box = root.parentNode;
    const bw = box.clientWidth;
    const bh = box.clientHeight;
    const w0 = root.offsetWidth || 312;
    try {
      bottom = Math.round(cell.chart.timeScale().height() || 26) + 6;
    } catch {
      /* 기본값 */
    }
    if (W.pos) {
      // 사용자가 옮긴 자리 (칸이 작아져도 칸 안에 남게)
      right = clamp(W.pos.r, 0, Math.max(0, bw - w0));
      top = clamp(W.pos.t, 0, Math.max(0, bh - 40));
    } else {
      try {
        right = Math.round(cell.chart.priceScale("right").width() || 56) + 8;
      } catch {
        /* 기본값 */
      }
      // 지표 표가 열려 있으면: 밑에 자리가 넉넉하면 밑으로, 모자라면 표 왼쪽 옆으로
      const ind = box.querySelector(":scope > .ind-panel");
      if (ind && !ind.hidden && ind.offsetHeight) {
        const below = bh - (ind.offsetTop + ind.offsetHeight + 6) - bottom;
        if (below >= 300 || ind.offsetLeft < 330) top = ind.offsetTop + ind.offsetHeight + 6;
        else right = bw - ind.offsetLeft + 6;
      }
    }
    const short = root.classList.contains("short");
    const height = W.h && !short ? Math.round(clamp(W.h, MIN_H, Math.max(MIN_H, bh - top - 4))) : 0;
    const key = `${right}|${bottom}|${top}|${height}|${bw}|${bh}|${short}`;
    if (key === lastPlace) return;
    lastPlace = key;
    root.style.right = tab.style.right = `${right}px`;
    root.style.top = tab.style.top = `${top}px`;
    root.style.bottom = height ? "auto" : `${bottom}px`;
    root.style.height = height ? `${height}px` : "";
  }

  /** 끌기: kind "move" = 제목 줄로 옮기기, "size" = 아래 막대로 높이. 손을 떼면 기억 (cfg.whales.pos · h) */
  function startDrag(e, kind) {
    if (e.button !== 0 || (kind === "move" && e.target.closest("button"))) return;
    const box = root.parentNode;
    if (!box) return;
    e.preventDefault();
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* 없어도 움직임은 온다 */
    }
    dragging = true;
    root.classList.add(kind === "move" ? "moving" : "sizing");
    const bw = box.clientWidth;
    const bh = box.clientHeight;
    const l0 = root.offsetLeft;
    const t0 = root.offsetTop;
    const w0 = root.offsetWidth;
    const h0 = root.offsetHeight;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev) => {
      const dx = ev.clientX - x0;
      const dy = ev.clientY - y0;
      if (kind === "move") {
        const left = clamp(l0 + dx, 0, Math.max(0, bw - w0));
        W.pos = { r: Math.round(bw - left - w0), t: Math.round(clamp(t0 + dy, 0, Math.max(0, bh - 40))) };
      } else W.h = Math.round(clamp(h0 + dy, MIN_H, Math.max(MIN_H, bh - t0 - 4)));
      place(true);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      dragging = false;
      root.classList.remove("moving", "sizing");
      save();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }
  topBar.addEventListener("pointerdown", (e) => startDrag(e, "move"));
  grip.addEventListener("pointerdown", (e) => startDrag(e, "size"));
  topBar.addEventListener("dblclick", (e) => {
    if (e.target.closest("button")) return;
    W.pos = null;
    save();
    lastPlace = "";
    place();
  });
  grip.addEventListener("dblclick", () => {
    W.h = null;
    save();
    lastPlace = "";
    place();
  });

  // ── 그리기 ──
  function schedulePaint() {
    if (paintTimer) return;
    paintTimer = setTimeout(() => {
      paintTimer = 0;
      if (document.hidden || !visible) return; // 안 보이면 안 그린다 (보일 때 한 번에)
      paintList("trades");
      paintList("liqs");
    }, 250);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      rebuild = { trades: true, liqs: true };
      schedulePaint();
    }
  });

  function rowEl(kind, r) {
    const ex = exOf(r.ex);
    const buy = kind === "trades" ? r.side === 1 : r.side === "L";
    const label = kind === "trades" ? (buy ? "매수" : "매도") : buy ? "롱 청산" : "숏 청산";
    return h(
      `div.wh-row.${buy ? "buy" : "sell"}`,
      { "data-tip-text": `${ex?.name ?? r.ex} · ${label} $${Math.round(r.usd).toLocaleString("en-US")}` },
      h(`span.wh-ex.${r.ex}`, ex?.tag ?? "?"),
      h("span.wh-side", label),
      h("b.wh-amt", wonText(r.usd * fxv())),
      h("span.wh-px", pxText(r.px)),
      h("span.wh-time", hhmmss(r.t))
    );
  }
  const shown = (kind, r) => W.ex[r.ex] !== false && r.usd * fxv() >= (kind === "trades" ? minTrade() : minLiq());

  function paintList(kind) {
    const box = S[kind].body;
    if (!W.sec[kind]) return;
    if (rebuild[kind]) {
      rebuild[kind] = false;
      fresh[kind] = [];
      const list = rows[kind].filter((r) => shown(kind, r));
      box.replaceChildren(...(list.length ? list.map((r) => rowEl(kind, r)) : [h("div.wh-empty", emptyText(kind))]));
      return;
    }
    const add = fresh[kind].filter((r) => shown(kind, r));
    fresh[kind] = [];
    if (!add.length) return;
    box.querySelector(".wh-empty")?.remove();
    for (const r of add) {
      const el = rowEl(kind, r);
      el.classList.add("new");
      box.prepend(el);
    }
    while (box.childElementCount > LIST_MAX) box.lastElementChild.remove();
  }
  function emptyText(kind) {
    if (!on) return "전체 스위치를 켜면 받기 시작해요";
    if (!mk) return "거래소 확인 중…";
    return kind === "trades" ? `${wonText(minTrade())} 넘는 체결을 기다리는 중` : `${wonText(minLiq())} 넘는 청산을 기다리는 중`;
  }

  function paintRatio() {
    const box = S.ratio.body;
    if (!W.sec.ratio) return box.replaceChildren();
    if (!on) return box.replaceChildren(h("div.wh-empty", "전체 스위치를 켜면 보여요"));
    if (!rat) return box.replaceChildren(h("div.wh-empty", mk ? "받는 중…" : "거래소 확인 중…"));
    const list = EXCHANGES.filter((e) => rat[e.key] > 0);
    if (!list.length) return box.replaceChildren(h("div.wh-empty", "이 종목은 롱/숏 비율 자료가 없어요"));
    const bar = (p) => h("div.wh-bar", h("i.l", { style: `width:${(p * 100).toFixed(1)}%` }), h("i.s"));
    const line = (name, p, big) =>
      h(
        `div.wh-rline${big ? ".big" : ""}`,
        h("span.wh-rname", name),
        bar(p),
        h("span.wh-rl", `${(p * 100).toFixed(1)}%`),
        h("span.wh-rs", `${((1 - p) * 100).toFixed(1)}%`),
        h("span.wh-rr", (p / (1 - p)).toFixed(2))
      );
    const avg = list.reduce((s, e) => s + rat[e.key], 0) / list.length;
    box.replaceChildren(
      line(`평균 ${list.length}곳`, avg, true),
      ...(W.ratioOpen ? list.map((e) => line(e.name, rat[e.key], false)) : []),
      h("div.wh-rnote", W.ratioOpen ? "롱 · 숏 · 비율 (계정 수 기준) · 누르면 접기" : "누르면 거래소별로")
    );
    S.ratio.sum.textContent = `롱 ${(avg * 100).toFixed(0)}%`;
  }

  function paintEx() {
    exBar.replaceChildren(
      ...EXCHANGES.map((e) => {
        const have = mk?.list?.[e.key];
        const skip = mk?.skip?.[e.key];
        const userOff = W.ex[e.key] === false;
        const st = status[e.key]?.state;
        const cls = !have ? "none" : userOff ? "off" : st === "on" ? "ok" : st === "bad" ? "bad" : st === "retry" || st === "rest" ? "warn" : on && worker ? "wait" : "idle";
        const why = !have ? SKIP_TEXT[skip] ?? (mk ? "없음" : "확인 중") : userOff ? "꺼 둠 (누르면 켜요)" : `${STATE_TEXT[st] ?? (on ? "대기" : "꺼짐")}${status[e.key]?.err ? ` · ${status[e.key].err}` : ""}\n누르면 이 거래소만 끄기`;
        return h(
          `button.wh-exchip.${cls}`,
          {
            "data-tip-text": `${e.name}${have ? ` (${have.inst})` : ""}\n${why}${e.liq ? "" : "\n청산 자료는 없어요"}`,
            onclick: () => {
              if (!have) return;
              W.ex[e.key] = userOff;
              save();
              rebuild = { trades: true, liqs: true };
              sync();
              paintEx();
              schedulePaint();
            },
          },
          e.tag
        );
      })
    );
    fxEl.textContent = fx ? `원달러 ${Math.round(fx).toLocaleString("en-US")}` : `원달러 ${FX_FALLBACK.toLocaleString("en-US")}(어림)`;
  }

  function chipRow(label, chips, get, set) {
    return h(
      "div.wh-chips",
      h("span.wh-clabel", label),
      ...chips.map((v) => h(`button.wh-chip${get() === v ? ".on" : ""}`, { onclick: () => (set(v), paintSettings(), (rebuild = { trades: true, liqs: true }), sendSet(), schedulePaint(), paint()) }, wonText(v)))
    );
  }
  function paintSettings() {
    for (const kind of ["trades", "liqs"]) {
      const box = S[kind].setBox;
      if (box.hidden) continue;
      const base = B?.base ?? "";
      const vol = h("input.wh-vol", { type: "range", min: 0, max: 1, step: 0.05, value: W.sound.vol, oninput: (e) => ((W.sound.vol = +e.target.value), save()), onchange: () => beep(kind, 1) });
      box.replaceChildren(
        kind === "trades"
          ? chipRow(`${base} 보여 줄 최소`, TRADE_CHIPS, minTrade, (v) => ((W.minTrade[base] = v), save()))
          : chipRow(`${base} 보여 줄 최소`, LIQ_CHIPS, minLiq, (v) => ((W.minLiq[base] = v), save())),
        kind === "trades"
          ? chipRow("소리 최소", TRADE_CHIPS, () => W.sound.trade, (v) => ((W.sound.trade = v), save()))
          : chipRow("소리 최소", LIQ_CHIPS, () => W.sound.liq, (v) => ((W.sound.liq = v), save())),
        h("div.wh-chips", h("span.wh-clabel", "볼륨"), vol),
        h("div.wh-rnote", "기준 금액은 종목마다 따로 기억해요 · 소리는 보이는 줄 중에서만")
      );
    }
  }

  function paint() {
    const show = visible;
    root.hidden = !show;
    root.classList.toggle("short", !supported() || !(W.sec.trades || W.sec.liqs) || (!!cell && !isLive(cell)));
    place(); // 짧은 패널이 되면 정한 높이는 쓰지 않는다
    tab.hidden = show || !on;
    tab.classList.toggle("live", on && !!worker);
    if (!show) return;
    const label = B?.base ?? cell?.info?.label ?? "";
    title.textContent = `🐋 ${label} 고래 데이터`;
    masterBtn.textContent = on ? "켜짐" : "꺼짐";
    masterBtn.classList.toggle("on", on);
    masterBtn.disabled = !on && !supported();
    masterBtn.dataset.tipText = on ? "누르면 모두 멈춰요 (연결 0개)" : "누르면 받기 시작해요\n앱을 켤 때마다 꺼진 채로 시작해요";
    let text = note;
    if (!supported()) text = "이 종목은 지원 안 돼요\n바이낸스 · OKX · 하이퍼리퀴드 선물 차트(코인 · 주식 선물)에서만 볼 수 있어요";
    else if (cell && !isLive(cell)) text = "리플레이 · 백테스트 중에는 쉬어요 (실시간 자료라서)";
    else if (on && mk && !Object.keys(mk.list).length) text = "이 종목을 찾은 거래소가 없어요";
    msg.textContent = text;
    msg.hidden = !text;
    for (const key of ["ratio", "trades", "liqs"]) {
      const s = S[key];
      const v = !!W.sec[key];
      s.sw.textContent = v ? "켬" : "끔";
      s.sw.classList.toggle("on", v);
      s.el.classList.toggle("off", !v);
      s.body.hidden = !v;
      if (!v) s.setBox.hidden = true;
      if (s.snd) s.snd.classList.toggle("on", !!W.sound.on);
    }
    S.trades.sum.textContent = `${wonText(minTrade())}↑`;
    S.liqs.sum.textContent = `${wonText(minLiq())}↑`;
    if (!rat || !W.sec.ratio) S.ratio.sum.textContent = "";
    paintRatio();
    paintEx();
    paintSettings();
    rebuild = { trades: true, liqs: true };
    paintList("trades");
    paintList("liqs");
  }

  tick();
  return {
    toggle: () => toggle(),
    get on() {
      return on;
    },
  };
}
