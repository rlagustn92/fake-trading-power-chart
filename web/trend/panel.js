// 📈 큰 흐름 창 (0.54.0, 사용자 2026-12-06: "4시간봉이랑 일봉을 보고 큰 추세를 파악하는거 … 고래 데이터처럼 플로팅 창에서")
// - 선택한 칸의 종목을 일봉 · 4시간 · 1시간으로 본다. 칸 위에 떠 있고 끌어서 옮긴다 (차트 크기는 그대로)
// - 왼쪽 "큰 흐름(이평)" = 규칙서 50·200선, 오른쪽 "요즘(고점·저점)" = 4시간봉 꼭짓점. 같은 크기로 나란히 (사용자가 고름: 판단은 사용자)
// - 리플레이 중에는 그 시각까지 끝난 봉 + 칸의 봉으로 만든 지금 봉만 쓴다 (미래 봉 안 씀)
// - 업비트 줄은 "확인"을 누를 때만 받는다 (사용자: "수동으로 누를때만 해도되지않아?"). 리플레이 중엔 숨긴다 (지난 순위가 없어서)
// - 저장소 봉만 읽고, 실시간이면 5분에 한 번 이어 받기를 부탁한다 (칸의 "기준 봉" 지표와 같은 규칙)
import { h } from "../ui/dom.js";
import { toast } from "../ui/dialog.js";
import { invoke } from "../platform.js";
import { num } from "../ui/format.js";
import { loadSeries } from "../core/series.js";
import { TF_SEC, isDailyTf, periodEnd } from "../core/bars.js";
import { tzOffset } from "../core/tz.js";
import * as BN from "../sources/binance.js";
import * as OK from "../sources/okx.js";
import { maState, swingState, combine, bigPumps, boxState, dayLabel, upbitTable, upbitBase, upbitFor, topAlts, wonShort, SAME_TOL } from "./calc.js";

const TFS = [
  ["1D", "일"],
  ["4h", "4H"],
  ["1h", "1H"],
];
const DEF = { pump: { pct: 20, days: 30 }, pos: null };
const PUMP_PCT = [10, 15, 20, 30, 50];
const PUMP_DAYS = [7, 14, 30, 60];
const MA_WORD = { up: "▲ 롱 쪽", down: "▼ 숏 쪽", mixed: "애매", split: "엇갈림" };
const SW_WORD = { up: "▲ 올라가는 중", down: "▼ 내려가는 중", mixed: "옆으로 · 엇갈림" };
const cls = (s) => (s === "up" ? "up" : s === "down" ? "down" : "flat");

let cssDone = false;
function loadCss() {
  if (cssDone) return;
  cssDone = true;
  document.head.append(h("link", { rel: "stylesheet", href: new URL("./trend.css", import.meta.url).href }));
}
const p2 = (n) => String(n).padStart(2, "0");
const hhmm = (ms) => {
  const d = new Date(ms);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const pct = (x, d = 1) => (x == null ? "—" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(d)}%`);

/**
 * @param env {grid, cfg, data, isLive(c), replayT() (리플레이 시각 또는 null), prep(info, tf, t) (리플레이 시각까지 봉 받기), openSymbol(id), onState(열림)}
 */
export function createTrend(env) {
  loadCss();
  const { grid, cfg, data } = env;
  const saved = cfg.trend ?? {};
  const W = (cfg.trend = { ...structuredClone(DEF), ...saved, pump: { ...DEF.pump, ...saved.pump } });
  const save = () => cfg.save?.();

  let visible = false;
  let cell = null;
  let id = null;
  let gen = 0;
  let store = new Map(); // tf → {bars, live, from, to, at}
  const ensured = new Map(); // "id|tf" → 마지막으로 이어 받기를 부탁한 때
  const prepped = new Set();
  let busy = false;
  let again = false;
  let lastT = null;
  let lastCalc = 0;
  let view = null; // 마지막 계산 결과
  let lastSig = "";
  let showSet = false;
  let up = null; // 업비트 {at, table}
  let upBusy = false;
  let upErr = "";
  let tradfi = new Map(); // id → bool (주식·원자재 선물은 업비트 줄 없음)

  // ── 뼈대 ──
  const title = h("b.tr2-title");
  const gear = h("button.tr2-icon", { onclick: () => ((showSet = !showSet), paint(true)), "data-tip-text": "큰 펌핑 기준 바꾸기" }, "⚙");
  const close = h("button.tr2-icon", { onclick: () => toggle(false), "data-tip-text": "닫기 (툴바 📈로 다시 열어요)" }, "✕");
  const top = h("div.tr2-top", { "data-tip-text": "끌어서 옮기기 · 두 번 누르면 원래 자리 (왼쪽 아래)" }, title, h("span.grow"), gear, close);
  const body = h("div.tr2-body");
  const root = h("div.tr2-panel", { hidden: true }, top, body);
  for (const ev of ["pointerdown", "mousedown", "wheel", "dblclick", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());

  function toggle(force) {
    visible = typeof force === "boolean" ? force : !visible;
    env.onState?.(visible);
    if (visible) {
      tick();
      schedule(true);
    }
    paint(true);
  }

  // ── 따라가기 (0.5초마다: 칸 · 종목 · 리플레이 시각) ──
  function tick() {
    if (!visible) return;
    const c = grid.current ?? null;
    if (c !== cell) {
      cell = c;
      attach();
    }
    const nid = c?.cc?.symbol ? c.info.id : null;
    if (nid !== id) {
      id = nid;
      gen++;
      store = new Map();
      view = null;
      lastT = null;
      schedule(true);
    }
    place();
    const T = replayT();
    if (T !== lastT) {
      const was = lastT;
      lastT = T;
      if (T == null || was == null) store = new Map(); // 실시간 ↔ 리플레이: 다시 읽는다
      schedule(true);
    } else if (Date.now() - lastCalc > (T == null ? 5000 : 60000)) schedule(false);
  }
  setInterval(tick, 500);
  const replayT = () => (cell && !env.isLive(cell) && cell.replaying ? env.replayT() : null);

  function schedule() {
    if (busy) {
      again = true;
      return;
    }
    refresh();
  }

  const endOf = (info, tf, b) => {
    if (!isDailyTf(tf)) return b.t + TF_SEC[tf];
    const local = periodEnd(tf, b.t);
    return local - tzOffset(info.dayTz, local);
  };
  const startOf = (info, tf, t) => (isDailyTf(tf) ? t - tzOffset(info.dayTz, t) : t);

  async function loadTf(info, tf, T) {
    const s = store.get(tf);
    if (T == null) {
      if (s?.live && Date.now() - s.at < 60e3) return s.bars;
      const r = await loadSeries(info, tf, { limit: 700 });
      store.set(tf, { bars: r.bars, live: true, at: Date.now() });
      ensureLater(info, tf);
      return r.bars;
    }
    if (s && !s.live && s.from <= T && T <= s.to) return s.bars;
    const ahead = Math.max(3 * 86400, 50 * TF_SEC[tf]);
    const r = await loadSeries(info, tf, { before: T + ahead, limit: 760 });
    store.set(tf, { bars: r.bars, live: false, from: T, to: T + ahead - TF_SEC[tf], at: Date.now() });
    const key = `${info.id}|${tf}|${Math.floor(T / 86400)}`;
    if (env.prep && !prepped.has(key) && !isDailyTf(tf) && (!r.bars.length || r.bars[0].t > T - 300 * TF_SEC[tf])) {
      prepped.add(key);
      const my = gen;
      env
        .prep(info, tf, T)
        .then(() => my === gen && (store.delete(tf), schedule()))
        .catch(() => {});
    }
    return r.bars;
  }

  /** 실시간: 저장소가 뒤처져 있으면 이어 받기 (5분에 한 번, 알파카는 처음 받기가 몇 년치라 안 함) */
  function ensureLater(info, tf) {
    if (!(info.kind === "perp" || (info.intraday === "yahoo" && !isDailyTf(tf)))) return;
    const key = `${info.id}|${tf}`;
    if (Date.now() - (ensured.get(key) ?? 0) < 5 * 60e3) return;
    ensured.set(key, Date.now());
    const my = gen;
    data
      .ensure(info, tf)
      .then((n) => n && my === gen && (store.delete(tf), schedule()))
      .catch(() => {});
  }

  /** 끝난 봉 + 지금 만들어지는 봉 (칸의 봉으로 만든다 — 리플레이면 그 시각까지 잘린 칸의 봉이라 미래가 안 섞인다) */
  function seriesAt(info, tf, raw, T, live, price) {
    let k = raw.length;
    while (k > 0 && endOf(info, tf, raw[k - 1]) > T) k--;
    const out = raw.slice(0, k);
    const span = TF_SEC[tf];
    const nxt = raw[k];
    let start = nxt && startOf(info, tf, nxt.t) <= T ? nxt : null;
    if (!start && live && info.kind === "perp") {
      const t0 = Math.floor(T / span) * span; // 코인은 UTC 기준으로 나뉜다 (일봉 = 09:00 KST)
      if (!out.length || t0 > out[out.length - 1].t) start = { t: t0 };
    }
    if (!(price > 0) || !start) return out;
    const s0 = startOf(info, tf, start.t);
    const e0 = s0 + (isDailyTf(tf) ? 86400 : span);
    let form = live && start.o != null ? { ...start } : null;
    const cb = cell?.bars ?? [];
    if (cell && !isDailyTf(cell.tf) && TF_SEC[cell.tf] < span) {
      let first = null;
      let hi = -Infinity;
      let lo = Infinity;
      for (let j = cb.length - 1; j >= 0 && cb[j].t >= s0; j--) {
        if (cb[j].t >= e0) continue;
        first = cb[j];
        hi = Math.max(hi, cb[j].h);
        lo = Math.min(lo, cb[j].l);
      }
      if (first) form = form ? { ...form, h: Math.max(form.h, hi), l: Math.min(form.l, lo) } : { t: start.t, o: first.o, h: hi, l: lo, c: price };
    }
    if (!form) form = { t: start.t, o: price, h: price, l: price, c: price };
    form.c = price;
    form.h = Math.max(form.h, price);
    form.l = Math.min(form.l, price);
    out.push(form);
    return out;
  }

  async function refresh() {
    if (!visible || !cell?.cc?.symbol) return paint();
    busy = true;
    const my = gen;
    try {
      const info = cell.info;
      const T = replayT();
      const live = T == null;
      const now = live ? Date.now() / 1000 : T;
      const price = cell.bars?.[cell.bars.length - 1]?.c;
      const res = { info, T, live, price, tf: {} };
      for (const [tf] of TFS) {
        if (!info.tfs?.includes(tf)) continue;
        const raw = await loadTf(info, tf, T);
        if (my !== gen) return;
        const bars = seriesAt(info, tf, raw, now, live, price);
        res.tf[tf] = { bars: bars.length, ma: maState(bars), sw: swingState(bars), box: tf === "4h" ? boxState(bars) : null, pumps: tf === "1D" ? bigPumps(bars, { pct: W.pump.pct, days: W.pump.days, nowT: now }) : null };
      }
      view = res;
      lastCalc = Date.now();
      if (info.kind === "perp" && !tradfi.has(info.id)) {
        tradfi.set(info.id, null);
        data
          .tradfiPerp?.(info)
          .then((v) => (tradfi.set(info.id, !!v), paint(true)))
          .catch(() => tradfi.set(info.id, false));
      }
    } catch (e) {
      console.warn("[trend] 계산 실패", e?.message ?? e);
    } finally {
      busy = false;
      paint();
      if (again) {
        again = false;
        schedule();
      }
    }
  }

  // ── 업비트 (누를 때만) ──
  async function fetchUpbit() {
    if (upBusy || (up && Date.now() - up.at < 5000)) return;
    upBusy = true;
    upErr = "";
    paint(true);
    try {
      // 0.55.0: 앱 본체(Rust)로 받는다. 화면의 HTTP 플러그인은 Origin 머리글을 붙여서 업비트가 두 번째 요청부터 429로 거절했다
      const get = async (kind) => JSON.parse(await invoke("upbit_get", { kind }));
      const [m, t] = await Promise.all([get("markets"), get("tickers")]);
      up = { at: Date.now(), table: upbitTable(m, t) };
    } catch (e) {
      upErr = "업비트에서 받지 못했어요 · 잠시 뒤 다시 눌러 보세요";
      console.warn("[trend] 업비트 실패", e?.message ?? e);
    } finally {
      upBusy = false;
      paint(true);
    }
  }

  /** 업비트 상위 알트 누르기 → 같은 코인(가격 ±30%)인 바이낸스 · OKX 선물 차트로 */
  async function openAlt(r) {
    const usd = up?.table?.usdt > 0 ? r.price / up.table.usdt : null;
    const same = (px, mult) => usd > 0 && px > 0 && Math.abs(px / mult / usd - 1) <= SAME_TOL;
    try {
      const bn = await BN.symbols().catch(() => new Map());
      for (const [s, mult] of [[`${r.base}USDT`, 1], [`1000${r.base}USDT`, 1000], [`1000000${r.base}USDT`, 1e6]]) {
        const x = bn.get(s);
        if (!x || x.quote !== "USDT" || x.type === "TRADIFI_PERPETUAL") continue;
        const k = await BN.klines(s, "1m", { limit: 1 }).catch(() => []);
        if (same(k[k.length - 1]?.c, mult)) return env.openSymbol(`bn:${s}`);
      }
      const ok = await OK.symbols().catch(() => new Map());
      const inst = `${r.base}-USDT-SWAP`;
      if (ok.has(inst)) {
        const k = await OK.klines(inst, "1m", { limit: 1 }).catch(() => []);
        if (same(k[k.length - 1]?.c, 1)) return env.openSymbol(`ok:${inst}`);
      }
      toast(`${r.name}(${r.base})와 같은 코인을 바이낸스 · OKX 선물에서 못 찾았어요`, 4000);
    } catch (e) {
      toast("차트를 열지 못했어요", 3000);
    }
  }

  // ── 자리 (칸 왼쪽 아래가 기본, 끌면 기억) ──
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
      root.style.bottom = "auto";
    } else {
      let bottom = 32;
      try {
        bottom = Math.round(cell.chart.timeScale().height() || 26) + 8;
      } catch {}
      root.style.left = "8px";
      root.style.top = "auto";
      root.style.bottom = `${bottom}px`;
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
      root.style.bottom = "auto";
    };
    const up2 = () => {
      top.removeEventListener("pointermove", move);
      top.removeEventListener("pointerup", up2);
      top.removeEventListener("pointercancel", up2);
      dragging = false;
      root.classList.remove("moving");
      save();
    };
    top.addEventListener("pointermove", move);
    top.addEventListener("pointerup", up2);
    top.addEventListener("pointercancel", up2);
  });
  top.addEventListener("dblclick", (e) => {
    if (e.target.closest("button")) return;
    W.pos = null;
    save();
    place();
  });

  // ── 그리기 ──
  const fmt = (v) => (v == null ? "—" : num(v, cell?.decimals ?? 2));
  const arrow = (d) => (d > 0 ? "↑" : d < 0 ? "↓" : "→");
  function maRow(tf, name) {
    const x = view.tf[tf];
    if (!x) return h("tr", h("th", name), h("td.tr2-dim", { colSpan: 7 }, "이 종목은 이 봉이 없어요"));
    const m = x.ma;
    if (!m || m.m50 == null) return h("tr", h("th", name), h("td.tr2-dim", { colSpan: 7 }, x.bars ? `봉이 모자라요 (${x.bars}개, 50개 필요)` : "읽는 중… (저장된 봉이 없으면 받아 와요)"));
    const pos = m.above200 == null ? (m.above50 ? "50 위" : "50 아래") : m.above50 && m.above200 ? "둘 다 위" : !m.above50 && !m.above200 ? "둘 다 아래" : m.above50 ? "50 위·200 아래" : "50 아래·200 위";
    const cross = m.cross ? `${dayLabel(m.cross.t).replace(/\(.\)/, "")} ${m.cross.gold ? "골크" : "데크"}${m.cross.forming ? "?" : ""}` : "—";
    return h(
      "tr",
      h("th", name),
      h(`td.${m.d50 > 0 ? "up" : m.d50 < 0 ? "down" : "flat"}`, { "data-tip-text": `50선 ${fmt(m.m50)} (10봉 전보다 ${m.d50 > 0 ? "오름" : m.d50 < 0 ? "내림" : "같음"})` }, arrow(m.d50)),
      m.m200 == null ? h("td.tr2-dim", { "data-tip-text": `봉이 ${x.bars}개라 200선이 없어요` }, "—") : h(`td.${m.d200 > 0 ? "up" : m.d200 < 0 ? "down" : "flat"}`, { "data-tip-text": `200선 ${fmt(m.m200)}` }, arrow(m.d200)),
      h(`td.${m.order > 0 ? "up" : m.order < 0 ? "down" : "flat"}`, m.order > 0 ? "정" : m.order < 0 ? "역" : "—"),
      h("td", pos),
      h(`td${m.dist50 >= 3 ? ".warn" : ""}`, { "data-tip-text": "지금 가격이 50선에서 ATR(14 단순 평균)의 몇 배 떨어졌나\n크게 벌어지면 쫓지 않기 (규칙서)" }, m.dist50 == null ? "—" : `${m.dist50.toFixed(1)}배`),
      h("td", { "data-tip-text": m.cross ? `${dayLabel(m.cross.t, true)} ${m.cross.gold ? "골든 크로스 (50선이 200선 위로)" : "데드 크로스 (50선이 200선 아래로)"}${m.cross.forming ? "\n지금 봉에서 — 봉이 끝나야 확정" : ""}` : "읽은 봉 안에 교차 없음" }, cross),
      h("td", { "data-tip-text": m.hi ? `최근 120봉 고점 ${fmt(m.hi.p)} (${dayLabel(m.hi.t)}) · 저점 ${fmt(m.lo.p)} (${dayLabel(m.lo.t)})` : "" }, pct(m.fromHi, 0))
    );
  }

  function verdictBox(head, word, kind, lines, tip) {
    return h("div.tr2-v", { "data-tip-text": tip }, h("div.tr2-vh", head), h(`div.tr2-vw.${cls(kind)}`, word), ...lines.map((l) => h("div.tr2-vl", l)));
  }

  function upbitSection() {
    const info = view.info;
    const coin = info.kind === "perp" && tradfi.get(info.id) === false ? upbitBase(info.id) : null;
    if (!view.live) return h("div.tr2-up", h("div.tr2-dim", "업비트: 리플레이 중에는 숨겨요 (업비트는 지난 순위를 주지 않아서)"));
    const btn = h("button.tr2-btn", { onclick: () => fetchUpbit(), disabled: upBusy, "data-tip-text": "업비트 공개 시세를 지금 한 번 받아요 (원화 마켓 전체 · 키 없음 · 누를 때만)\n종목을 바꿔도 받은 표를 그대로 써요" }, upBusy ? "받는 중…" : up ? "다시 확인" : "업비트 확인");
    const head = h("div.tr2-uph", h("b", "업비트"), btn, up ? h("span.tr2-dim", ` ${hhmm(up.at)} 기준 · ${Math.max(0, Math.round((Date.now() - up.at) / 60e3))}분 전`) : h("span.tr2-dim", " 누를 때만 받아요"));
    const out = [head];
    if (upErr) out.push(h("div.warn", upErr));
    if (up) {
      if (coin) {
        const usd = view.price > 0 ? view.price / coin.mult : null;
        const u = upbitFor(up.table, coin.base, usd);
        if (!u.listed) out.push(h("div", `${coin.base}: 업비트 원화 마켓에 없음`));
        else if (u.same === false) out.push(h("div.warn", `업비트 ${u.name}(${coin.base})는 가격이 ${pct(u.kimp, 0)} 달라서 다른 코인 같아요`));
        else {
          out.push(
            h(
              "div.tr2-upl",
              { "data-tip-text": `${u.name} · 원화 24시간 거래대금 순위 (전체 ${up.table.rows.length}개 중)\n김프 = 업비트 원화 ÷ (이 차트 가격 × 업비트 테더 원화) − 1 → 환율 차이를 뺀 이 코인만의 웃돈` },
              h("b", `${u.rank}위`),
              ` · ₩${wonShort(u.value)} · 24h `,
              h(`span.${u.chg >= 0 ? "up" : "down"}`, pct(u.chg / 100)),
              u.kimp != null ? ` · 김프 ${pct(u.kimp)}` : ""
            )
          );
          const flags = [...(u.warn ? ["유의 종목"] : []), ...u.flags];
          if (flags.length) out.push(h("div.warn", { "data-tip-text": "업비트가 직접 붙인 표시예요 (투자 유의 · 주의)\n붙은 뒤 실제로 흘러내리는지는 아직 검증하지 않았어요 — 참고만" }, `⚠ ${flags.join(" · ")}`));
        }
      } else out.push(h("div.tr2-dim", info.kind === "perp" ? "이 종목은 코인이 아니라서 업비트 줄은 없어요" : "코인 선물 차트에서만 이 종목의 업비트 순위를 보여 줘요"));
      const alts = topAlts(up.table, 10);
      if (alts.length)
        out.push(
          h(
            "div.tr2-alts",
            h("span.tr2-dim", { "data-tip-text": "비트 · 이더 · 리플 · 스테이블코인을 뺀 원화 거래대금 상위 10 (순위는 전체 순위)\n누르면 그 코인 선물 차트로 (바이낸스 먼저, 없으면 OKX · 가격이 ±30% 안일 때만)" }, "상위 알트 "),
            ...alts.map((r) => h(`button.tr2-alt${r.flags.length || r.warn ? ".flag" : ""}`, { onclick: () => openAlt(r), "data-tip-text": `${r.name} · ${r.rank}위 · ₩${wonShort(r.value)} · 24h ${pct(r.chg / 100)}${r.flags.length || r.warn ? `\n⚠ ${[...(r.warn ? ["유의 종목"] : []), ...r.flags].join(" · ")}` : ""}` }, `${r.base} ${r.rank}${r.flags.length || r.warn ? "⚠" : ""}`))
          )
        );
    }
    return h("div.tr2-up", ...out);
  }

  function settings() {
    const chips = (label, list, get, set, unit) => h("div.tr2-chips", h("span.tr2-dim", label), ...list.map((v) => h(`button.tr2-chip${get() === v ? ".on" : ""}`, { onclick: () => (set(v), save(), store.delete("1D"), schedule(), paint(true)) }, `${v}${unit}`)));
    return h(
      "div.tr2-set",
      chips("큰 펌핑: 하루 +", PUMP_PCT, () => W.pump.pct, (v) => (W.pump.pct = v), "%"),
      chips("최근", PUMP_DAYS, () => W.pump.days, (v) => (W.pump.days = v), "일"),
      h("div.tr2-dim", "일봉 종가가 전날 종가보다 이만큼 넘게 오른 날 (기본 +20% · 30일, 제가 정한 값)")
    );
  }

  function paint(force) {
    root.hidden = !visible;
    if (!visible) return;
    const info = cell?.info;
    title.textContent = `📈 ${cell?.cc?.symbol ? info.label : ""} 큰 흐름`;
    if (!cell?.cc?.symbol) return body.replaceChildren(h("div.tr2-dim", "칸에 종목을 고르면 보여요"));
    if (!view || view.info.id !== info.id) return body.replaceChildren(h("div.tr2-dim", "읽는 중…"));
    const sig = JSON.stringify([view.T, view.price, Object.values(view.tf).map((x) => [x.bars, x.ma?.m50, x.ma?.stage, x.sw?.state, x.box?.kind, x.box?.pos, x.pumps?.length]), up?.at, upBusy, upErr, showSet, tradfi.get(info.id), W.pump]);
    if (!force && sig === lastSig) return;
    lastSig = sig;
    const D = view.tf["1D"];
    const H4 = view.tf["4h"];
    const H1 = view.tf["1h"];
    const word = (s) => MA_WORD[s] ?? "판단 불가";
    const sword = (s) => (s ? SW_WORD[s.state] : "꼭짓점 모자람");
    const left = combine(H4?.ma?.stage ?? null, D?.ma?.stage ?? null);
    const leftBox = verdictBox(
      "큰 흐름 (이평)",
      MA_WORD[left],
      left,
      [`4H ${word(H4?.ma?.stage)} · 일 ${word(D?.ma?.stage)}`],
      "규칙서 50·200선: 가격이 선 위 + 선이 오르는 중이면 롱 쪽, 아래 + 내리는 중이면 숏 쪽, 그 사이는 애매\n4시간봉과 일봉이 같으면 그 쪽, 반대면 엇갈림 (200선이 없으면 50선만)"
    );
    const s4 = H4?.sw;
    // 지금 가격이 마지막 고점·저점에서 얼마나 (펌핑 뒤 반등 없이 쭉 내리면 새 꼭짓점이 안 생겨 판정이 늦다 → 숫자로 같이 보여 준다)
    const away = s4 && view.price > 0 ? ` · 지금 고점에서 ${pct(view.price / s4.highs[1].p - 1, 0)} · 저점에서 ${pct(view.price / s4.lows[1].p - 1, 0)}` : "";
    const sl = s4 ? [`고점 ${fmt(s4.highs[0].p)} → ${fmt(s4.highs[1].p)}`, `저점 ${fmt(s4.lows[0].p)} → ${fmt(s4.lows[1].p)}${s4.brk ? (s4.brk === "up" ? " · 지금 고점 위" : " · 지금 저점 아래") : ""}`, away.slice(3), `일 ${sword(D?.sw)} · 1H ${sword(H1?.sw)}`] : [`일 ${sword(D?.sw)} · 1H ${sword(H1?.sw)}`];
    const rightBox = verdictBox(
      "요즘 (고점·저점, 4H)",
      s4 ? SW_WORD[s4.state] : "꼭짓점 모자람",
      s4?.state,
      sl,
      "4시간봉 끝난 봉의 꼭짓점 (왼쪽 2봉보다 높고 오른쪽 2봉보다 높거나 같은 봉, 자동 박스와 같은 규칙) 마지막 두 개씩\n고점·저점이 둘 다 높아지면 올라가는 중, 둘 다 낮아지면 내려가는 중\n지금 가격이 마지막 고점 위(저점 아래)면 확정 전이어도 높아진(낮아진) 것으로 봐요\n반등 없이 쭉 내리면(오르면) 새 꼭짓점이 안 생겨 판정이 늦어요 → '지금 고점에서 −n%'를 같이 보세요"
    );
    const rows = [h("div.tr2-two", leftBox, rightBox)];
    if (view.T != null) rows.unshift(h("div.tr2-note", `⏪ 리플레이 ${dayLabel(view.T)} ${hhmm(view.T * 1000)} 기준 · 그때까지의 봉만`));
    const P = D?.pumps;
    if (P?.length) rows.push(h("div.tr2-line", { "data-tip-text": `일봉 종가가 전날 종가보다 +${W.pump.pct}% 넘게 오른 날 (최근 ${W.pump.days}일) · ⚙에서 바꿔요\n꼬리 = 그날 고가가 전날 종가보다 몇 % 위까지 갔나` }, h("b.warn", "최근 큰 펌핑 "), P.slice(0, 4).map((p) => `${dayLabel(p.t)} ${pct(p.pct / 100, 0)}${p.wick - p.pct >= 10 ? ` (꼬리 ${pct(p.wick / 100, 0)})` : ""}`).join(" · ")));
    const B = H4?.box;
    if (B) {
      const txt =
        B.kind === "in"
          ? `안 ${fmt(B.lo)} ~ ${fmt(B.hi)} · 지금 ${B.pos < 0.34 ? "아래쪽" : B.pos > 0.66 ? "위쪽" : "가운데"} (${Math.round(B.pos * 100)}%)${B.fakes ? ` · 가짜 이탈 ${B.fakes}` : ""}`
          : B.kind === "out"
            ? `${B.up ? "▲ 위" : "▼ 아래"}로 나가는 중 (${fmt(B.lo)} ~ ${fmt(B.hi)}) · 3봉 안에 돌아오면 가짜`
            : B.hi != null
              ? `없음 · 마지막 박스 ${B.up ? "▲ 위" : "▼ 아래"}로 이탈 (${B.ago}봉 전, ${fmt(B.lo)} ~ ${fmt(B.hi)})`
              : "없음";
      rows.push(h("div.tr2-line", { "data-tip-text": "4시간봉 자동 박스 (번갈아 터치 3, 나머지는 Auto Box 기본값) · 참고용\n% = 박스 아래 끝 0% ~ 위 끝 100%에서 지금 가격 자리" }, h("b", "4H 박스 "), txt));
    }
    rows.push(
      h(
        "table.tr2-table",
        h("thead", h("tr", h("th", ""), h("th", { "data-tip-text": "50선 방향 (10봉 전보다)" }, "50"), h("th", { "data-tip-text": "200선 방향" }, "200"), h("th", { "data-tip-text": "정 = 50선이 200선 위 (정배열) · 역 = 아래" }, "배열"), h("th", "가격"), h("th", { "data-tip-text": "50선까지 거리 (ATR 배)" }, "50까지"), h("th", "마지막 교차"), h("th", { "data-tip-text": "최근 120봉 고점에서 몇 %" }, "고점比"))),
        h("tbody", ...TFS.map(([tf, name]) => maRow(tf, name)))
      )
    );
    rows.push(upbitSection());
    if (showSet) rows.push(settings());
    body.replaceChildren(...rows);
  }

  return { toggle: () => toggle() };
}
