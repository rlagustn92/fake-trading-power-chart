// 🌡 분위기 카드 (0.62.0, 회의 docs/회의/2026-12-09_1623_분위기카드.md — 사용자: "차트만 보다가 그냥 얻어맞는 거잖아")
// - 🐋 · 📈 · 🎯처럼 떠 있는 창. main.js가 🌡을 처음 누를 때만 import()로 불러온다 (이 폴더를 지우면 기능만 사라짐)
// - 리플레이 중이면 리플레이 시각, 아니면 지금 기준으로 "그 전날까지 끝난 것"만 쓴다 (계산은 calc.js moodAt, 미래 금지)
// - 차트 거래소와 무관한 시장 전체의 날씨. 코인 차트인지 주식 차트인지는 맨 위 한 단어의 기준만 바꾼다 (줄 순서는 같음)
// - 신호가 아니다: 롱 · 숏을 말하지 않는다. 🙈는 카드 내용을 가리는 연습 버튼 (블라인드 분위기 맞히기)
import { h } from "../ui/dom.js";
import { getJson } from "../platform.js";
import { describe } from "../core/symbols.js";
import * as db from "../core/db.js";
import { DAY, parseYmd, ymd } from "../core/tz.js";
import { FOMC_DAYS, FOMC_UNSCHEDULED, FOMC_CANCELLED, CPI_DAYS, CPI_FROM, fomcDates } from "../core/events.js";
import { stageOf } from "../indicators/sentiment.js";
import { moodAt, refDay } from "./calc.js";
import { EVENTS, TABLE_END } from "./events.js";

// 일봉 (앱이 이미 받는 길 data.ensure로 받는다. VIX · 풋콜 · CNN은 앱에 있던 심리 지표 그대로)
// BTC는 야후 BTC-USD: 바이낸스 선물 일봉은 2019-09부터라 2020년 초에 200일선과 사상 최고(2017-12)가 안 맞는다
const SERIES = [
  ["BTC-USD", "2014-01-01"],
  ["QQQ", "2015-01-01"],
  ["^TNX", "2015-01-01"],
  ["DX-Y.NYB", "2015-01-01"],
  ["^VIX", "2015-01-01"],
  ["cboe:PC_EQUITY", "2015-01-01"],
  ["cnn:FEAR_GREED", "2015-01-01"],
];
const FNG_ID = "alt:FNG"; // 코인 공포·탐욕 (alternative.me, 2018-02-01부터, 키 없음) → 저장소에 일봉처럼
const FNG_URL = "https://api.alternative.me/fng/";
const FUND_FROM = parseYmd("2019-09-11"); // 바이낸스 BTCUSDT 선물 펀딩 기록 시작 다음 날
const FNG_FROM = parseYmd("2018-02-02");
const CNN_FROM = parseYmd("2021-01-05");
const NY = "America/New_York";
const DEF = { pos: null, hide: false };
const WORD_CLS = { 멸망: "w0", 겁: "w1", 보통: "w2", 들뜸: "w3", 광기: "w4" };
const FNG_KO = { "Extreme Fear": "극단적 공포", Fear: "공포", Neutral: "중립", Greed: "탐욕", "Extreme Greed": "극단적 탐욕" };
const WORD_TIP =
  "한 단어 정하는 법 (경계 숫자는 AI가 정한 값이에요, 써 보고 바꿔요)\n" +
  "코인 차트: 코인 공포·탐욕 0~10 멸망 · 11~25 겁 · 26~55 보통 · 56~75 들뜸 · 76~ 광기\n" +
  "주식 차트: CNN 공포·탐욕 같은 구간 · 단 VIX 40 이상이면 멸망, 30 이상이면 최소 겁\n" +
  "CNN이 없는 날(2021년 전): VIX 40 이상 멸망 · 30 이상 겁 · 13~30 보통 · 13 아래 들뜸\n" +
  "신호가 아니에요 — 롱 · 숏이 아니라 지금 시장의 날씨만";

let cssDone = false;
function loadCss() {
  if (cssDone) return;
  cssDone = true;
  document.head.append(h("link", { rel: "stylesheet", href: new URL("./mood.css", import.meta.url).href }));
}
const p2 = (n) => String(n).padStart(2, "0");
const md = (dayT) => {
  const s = ymd(dayT);
  return `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
};
const sign = (x, d = 1, unit = "%") => (x == null ? "—" : `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}${unit}`);
const pct = (x, d = 1) => (x == null ? "—" : sign(x * 100, d));
/** 겁 쪽 = 파랑(down), 들뜸 쪽 = 빨강(up) — 봉 색과 같은 느낌 (심리 지표 설명과 같음) */
const tone = (cls) => (cls === "down" ? "down" : cls === "up" ? "up" : "flat");

/**
 * @param env {grid, cfg, data, replayT() (리플레이 시각 또는 null), onState(열림)}
 */
export function createMood(env) {
  loadCss();
  const { grid, cfg, data } = env;
  const W = (cfg.mood = { ...DEF, ...(cfg.mood ?? {}) });
  const save = () => cfg.save?.();

  let visible = false;
  let cell = null;
  const S = {}; // id → 일봉
  let fng = [];
  const fund = new Map(); // UTC 날짜 값 → 정산 rows (없으면 [])
  const fundBusy = new Set();
  const tradfi = new Map();
  let loading = false;
  let loadedAt = 0;
  let ver = 0;
  let lastSig = "";
  let view = null;

  // ── 뼈대 ──
  const title = h("b.md-title", "🌡 그날의 분위기");
  const day = h("span.md-day");
  const hideBtn = h("button.md-icon", { onclick: () => ((W.hide = !W.hide), save(), paint(true)), "data-tip-text": "🙈 가리기 (연습)\n카드를 가린 채 차트만 보고 한 단어를 골라 보세요 (종이 · 매매일지에 적기)\n한 번 더 누르면 보여요" }, "🙈");
  const close = h("button.md-icon", { onclick: () => toggle(false), "data-tip-text": "닫기 (툴바 🌡로 다시 열어요)" }, "✕");
  const top = h("div.md-top", { "data-tip-text": "끌어서 옮기기 · 두 번 누르면 원래 자리 (왼쪽 위)" }, title, day, h("span.grow"), hideBtn, close);
  const body = h("div.md-body");
  const root = h("div.md-panel", { hidden: true }, top, body);
  for (const ev of ["pointerdown", "mousedown", "wheel", "dblclick", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());

  function toggle(force) {
    visible = typeof force === "boolean" ? force : !visible;
    env.onState?.(visible);
    if (visible) {
      tick();
      if (!loading && Date.now() - loadedAt > 30 * 60e3) loadAll();
    }
    paint(true);
  }

  // ── 자료 받기 · 읽기 ──
  async function readSeries(id, from) {
    S[id] = await db.getBars(id, "1D", { after: parseYmd(from), limit: 20000 }).catch(() => S[id] ?? []);
    ver++;
    paint();
  }

  /** 코인 공포·탐욕: 오늘 값이 없으면 받는다 (처음이면 전부 limit=0, 아니면 최근 것만) */
  async function updateFng() {
    const rng = await db.range(FNG_ID, "1D").catch(() => null);
    const today = refDay(Date.now() / 1000, "UTC");
    if (!rng || rng.last < today) {
      const limit = !rng || today - rng.last > 30 * DAY ? 0 : 40;
      const j = await getJson(`${FNG_URL}?limit=${limit}&format=json`);
      const rows = (j?.data ?? [])
        .map((x) => ({ t: +x.timestamp, v: +x.value, k: x.value_classification }))
        .filter((x) => Number.isFinite(x.t) && x.t % DAY === 0 && x.v >= 0 && x.v <= 100)
        .sort((a, b) => a.t - b.t)
        .map((x) => ({ t: x.t, o: x.v, h: x.v, l: x.v, c: x.v, v: 0 }));
      if (rows.length) await db.putBars(FNG_ID, "1D", rows);
    }
    fng = await db.getBars(FNG_ID, "1D", { after: parseYmd("2018-01-01"), limit: 20000 });
    ver++;
    paint();
  }

  async function loadAll() {
    if (loading) return;
    loading = true;
    paint(true);
    try {
      // 저장된 것부터 바로 보여 주고, 받기(이어 받기)는 그다음
      await Promise.all([...SERIES.map(([id, from]) => readSeries(id, from)), db.getBars(FNG_ID, "1D", { after: parseYmd("2018-01-01"), limit: 20000 }).then((r) => ((fng = r), ver++)).catch(() => {})]);
      paint();
      await Promise.all([
        fomcDates()
          .then(() => (ver++, paint()))
          .catch(() => {}), // 연준 일정 페이지 (일주일에 한 번, 다음 해 날짜)
        updateFng().catch((e) => console.warn("[mood] 코인 공포·탐욕 받기 실패", e?.message ?? e)),
        ...SERIES.map(([id, from]) =>
          data
            .ensure(describe(id), "1D")
            .then(() => readSeries(id, from))
            .catch((e) => console.warn("[mood] 받기 실패", id, e?.message ?? e))
        ),
      ]);
    } finally {
      loading = false;
      loadedAt = Date.now();
      paint(true);
    }
  }
  // 풋콜(CBOE)은 처음 받을 때 날짜마다 한 번씩 받아 몇 분 걸린다 → 받는 동안 오는 "bars" 소식으로 다시 읽는다
  data.on?.("bars", (e) => {
    if (!visible || e?.tf !== "1D") return;
    const s = SERIES.find(([id]) => id === e.id);
    if (s) readSeries(...s);
  });

  async function loadFunding(dayT) {
    if (dayT < FUND_FROM || fund.has(dayT) || fundBusy.has(dayT)) return;
    fundBusy.add(dayT);
    try {
      const url = `https://fapi.binance.com/fapi/v1/fundingRate?symbol=BTCUSDT&startTime=${(dayT - DAY) * 1000}&endTime=${(dayT + 60) * 1000}&limit=10`;
      const rows = await getJson(url);
      fund.set(dayT, Array.isArray(rows) ? rows : []);
      if (fund.size > 400) fund.delete(fund.keys().next().value);
      ver++;
      paint();
    } catch (e) {
      console.warn("[mood] 펀딩비 받기 실패", e?.message ?? e);
    } finally {
      fundBusy.delete(dayT);
    }
  }

  // ── 따라가기 (0.5초마다: 칸 · 기준 시각) ──
  function tick() {
    if (!visible) return;
    const c = grid.current ?? null;
    if (c !== cell) {
      cell = c;
      attach();
    }
    place();
    paint();
    // 지금 기준이면 30분마다 이어 받기 (날이 바뀌면 새 값)
    if (!env.replayT?.() && !loading && Date.now() - loadedAt > 30 * 60e3) loadAll();
  }
  setInterval(tick, 500);

  function coinChart(info) {
    if (!info?.id) return false;
    if (/-USD$/.test(info.id)) return true;
    if (info.kind !== "perp") return false;
    if (!tradfi.has(info.id)) {
      tradfi.set(info.id, null);
      Promise.resolve(data.tradfiPerp?.(info))
        .then((v) => (tradfi.set(info.id, !!v), ver++, paint()))
        .catch(() => tradfi.set(info.id, false));
    }
    return tradfi.get(info.id) !== true; // 모르는 동안은 코인으로 (선물 차트는 대부분 코인)
  }

  // ── 자리 (칸 왼쪽 위가 기본, 끌면 기억) ──
  function attach() {
    const b = cell?.root?.querySelector?.(".cell-body");
    if (b && root.parentNode !== b) b.append(root);
  }
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  let dragging = false;
  function place() {
    if (!cell || !root.parentNode || dragging) return;
    const box = root.parentNode;
    const p = W.pos ?? { l: 8, t: 64 };
    root.style.left = `${clamp(p.l, 0, Math.max(0, box.clientWidth - root.offsetWidth))}px`;
    root.style.top = `${clamp(p.t, 0, Math.max(0, box.clientHeight - 40))}px`;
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

  // ── 그리기 ──
  const row = (label, value, tip) => h("div.md-row", tip ? { "data-tip-text": tip } : {}, h("span.md-lab", label), h("span.md-val", ...[].concat(value)));
  const dim = (t) => h("span.md-dim", t);
  const missing = (from, name) => (loading ? dim("받는 중…") : dim(from ? `없음 (${name})` : "없음"));

  function paint(force) {
    root.hidden = !visible;
    if (!visible) return;
    const rt = env.replayT?.() ?? null;
    const live = rt == null;
    const T = live ? Math.floor(Date.now() / 1000) : Math.floor(rt);
    const utc = refDay(T, "UTC");
    const coin = coinChart(cell?.cc?.symbol ? cell.info : null);
    if (!fund.has(utc)) loadFunding(utc);
    const sig = JSON.stringify([utc, refDay(T, NY), coin, live, ver, loading, W.hide, FOMC_DAYS.length]);
    if (!force && sig === lastSig) return;
    lastSig = sig;
    view = moodAt(T, {
      coin,
      live,
      S,
      fng,
      funding: fund.get(utc) ?? null,
      events: EVENTS,
      sched: { fomc: FOMC_DAYS, unscheduled: new Set(FOMC_UNSCHEDULED), cancelled: FOMC_CANCELLED, cpi: CPI_DAYS, cpiFrom: CPI_FROM },
    });
    const prev = utc - DAY;
    day.textContent = live ? `${md(prev)}까지` : `⏪ ${md(prev)}까지`;
    day.dataset.tipText = live ? `지금 기준 · ${ymd(prev)}까지 끝난 날의 값 (오늘 값은 내일 보여요)` : `리플레이 ${ymd(refDay(T, "Asia/Seoul"))} ${p2(new Date(T * 1000).getHours())}:${p2(new Date(T * 1000).getMinutes())} 기준 · 그 전날까지 끝난 것만 (미래는 안 보여요)`;
    hideBtn.classList.toggle("on", W.hide);
    if (W.hide) {
      body.replaceChildren(h("div.md-hidden", h("div", "🙈 가려 뒀어요"), h("div.md-dim", "차트만 보고 한 단어를 골라 보세요: 멸망 · 겁 · 보통 · 들뜸 · 광기"), h("div.md-dim", "종이나 매매일지에 적고 🙈를 다시 누르면 맞춰 볼 수 있어요")));
      return;
    }
    body.replaceChildren(...rows(view, live));
  }

  function rows(v, live) {
    const out = [];
    const w = v.word;
    out.push(h("div.md-word", { "data-tip-text": WORD_TIP }, h(`span.md-big.${WORD_CLS[w.word] ?? "wx"}`, w.word), h("span.md-basis", `${w.basis} · ${v.coin ? "코인 차트" : "주식 차트"} 기준`)));

    // 코인 공포·탐욕
    {
      const f = v.fng;
      const k = f ? fngKo(f.v) : "";
      out.push(row("코인 공포·탐욕", f ? [h(`b.${f.v <= 45 ? "down" : f.v >= 55 ? "up" : "flat"}`, String(Math.round(f.v))), ` ${k}`, dim(` (${md(f.t)})`)] : missing(v.utc < FNG_FROM, "2018-02부터"), "alternative.me 코인 공포·탐욕 지수 (0 = 극단적 공포, 100 = 극단적 탐욕)\n날짜 D의 값은 D 다음 날부터 써요"));
    }
    // BTC 펀딩비
    {
      const x = v.funding;
      const val = x
        ? [h(`b.${x.last > 0.0003 ? "up" : x.last < 0 ? "down" : "flat"}`, sign(x.last * 100, 4)), " (8시간)", dim(` · 하루 평균 ${sign(x.avg * 100, 4)}`)]
        : v.utc < FUND_FROM
          ? dim("없음 (2019-09부터)")
          : dim(fund.has(v.utc) ? "없음" : "받는 중…");
      out.push(row("BTC 펀딩비", val, "바이낸스 BTCUSDT 선물 펀딩비 (8시간마다 정산) · 기준일 전날 정산된 3번 중 마지막과 평균\n+ = 롱이 숏에게 냄 (롱이 많음) · − = 숏이 롱에게 냄"));
    }
    // 200일선 거리 + BTC 사상 최고에서
    {
      const b = v.btc;
      const q = v.qqq.ma;
      const parts = [];
      parts.push(h("span", "BTC ", b.ma ? h(`b.${b.ma.gap >= 0 ? "up" : "down"}`, pct(b.ma.gap, 0)) : missing(false)));
      if (b.ath) parts.push(dim(` (최고에서 ${pct(b.ath.gap, 0)})`));
      parts.push(h("span", " · QQQ ", q ? h(`b.${q.gap >= 0 ? "up" : "down"}`, pct(q.gap, 0)) : missing(false)));
      const tip = `종가가 200일 단순 평균선에서 몇 % 떨어져 있나 (끝난 날 종가)\nBTC: 야후 BTC-USD 일봉 (2014-09부터) · QQQ: 야후 일봉${b.ath ? `\nBTC 사상 최고 ${Math.round(b.ath.hi).toLocaleString()} (${ymd(b.ath.hiT)}) → ${ymd(b.ath.t)} 종가 ${pct(b.ath.gap, 1)}` : ""}`;
      out.push(row("200일선 거리", parts, tip));
    }
    // 금리 · 달러
    {
      const t = v.tnx;
      const d = v.dxy;
      const parts = [
        h("span", "10년 ", t ? [h("b", `${t.v.toFixed(2)}%`), h(`span.${t.d > 0 ? "up" : "down"}`, ` (${sign(t.d, 2, "%p")})`)] : missing(false)),
        h("span", " · 달러 ", d ? [h("b", d.v.toFixed(1)), h(`span.${d.d > 0 ? "up" : "down"}`, ` (${pct(d.d, 1)})`)] : missing(false)),
      ];
      out.push(row("금리 · 달러", parts, "미국 10년 국채 금리(야후 ^TNX)와 달러 지수(DX-Y.NYB) · 괄호 = 최근 20일(거래일) 변화\n금리 · 달러가 빨리 오르면 위험 자산엔 바람이 거셀 때가 많아요"));
    }
    // 주식 쪽 겁
    {
      const parts = [];
      const one = (label, x, id, d) => {
        if (!x) return h("span", `${label} `, missing(false));
        const st = stageOf(id, x.v);
        return h("span", `${label} `, h(`b.${tone(st?.cls)}`, x.v.toFixed(d)), st ? dim(` ${st.name}`) : "");
      };
      parts.push(one("VIX", v.vix, "^VIX", 1));
      parts.push(h("span", " · "), one("풋콜", v.pc, "cboe:PC_EQUITY", 2));
      parts.push(h("span", " · "), v.cnn ? one("CNN", v.cnn, "cnn:FEAR_GREED", 0) : h("span", "CNN ", v.ny < CNN_FROM ? dim("없음 (2021부터)") : missing(false)));
      out.push(row("주식 쪽 겁", parts, "앱에 있던 심리 지표 그대로 (VIX · CBOE 주식 풋/콜 · CNN 공포·탐욕)\n뉴욕 기준 전날까지 끝난 값 · 단계 이름은 각 지표 설명과 같아요"));
    }
    // 일정
    {
      const s = v.sched;
      const dd = (n) => (n === 0 ? "오늘" : `D-${n}`);
      const parts = [];
      parts.push(h("span", "FOMC ", s.next ? h(`b${s.next.days <= 3 ? ".warn" : ""}`, `${md(s.next.d)} ${dd(s.next.days)}`) : dim("—")));
      if (s.last) parts.push(dim(` (지난 ${md(s.last.d)}${s.last.urgent ? " 긴급" : ""})`));
      parts.push(h("span", " · CPI ", s.cpi ? h(`b${s.cpi.days <= 3 ? ".warn" : ""}`, `${md(s.cpi.d)} ${dd(s.cpi.days)}`) : dim("날짜 없음")));
      out.push(row("일정", parts, "FOMC 금리 결정일 (뉴욕 날짜, 발표 뉴욕 오후 2시) · CPI 발표일 (뉴욕 아침 8시 반)\n결과는 그날이 지나야 사건으로 보여요 · 긴급 회의는 열린 다음 날부터\nCPI 날짜는 2026년부터만 넣었어요"));
    }
    // 큰 사건
    const ev = v.events;
    const list = ev.recent.slice(0, 7);
    const evBox = h("div.md-evs", h("div.md-sec", "큰 사건 ", dim("(최근 30일 · 새것이 위)")));
    if (!list.length) evBox.append(h("div.md-dim", "표에 있는 큰 사건이 없어요"));
    for (const e of list)
      evBox.append(
        h(
          `div.md-ev${e.on ? ".on" : ""}${e.c === 3 ? ".q" : ""}`,
          { "data-tip-text": [e.on ? "▶ 진행 중: 묶음이 끝나야 이름이 보여요 (이름에 뒤에 일어난 일이 들어 있어서)" : "", e.tip, e.c === 2 ? "🔍 검색으로 확인한 사건" : e.c === 3 ? "❓ 원인 확인 필요 (AI가 붙인 이름)" : ""].filter(Boolean).join("\n") },
          h("span.md-evd", e.on ? "▶" : e.span),
          h("span.md-evk", e.kind),
          h("span.md-evt", e.on && e.text.startsWith(`${e.kind} · `) ? e.text.slice(e.kind.length + 3) : e.text) // 종류는 옆 칸에 있으니 한 번만
        )
      );
    if (ev.recent.length > list.length) evBox.append(h("div.md-dim", `… 더 ${ev.recent.length - list.length}개`));
    out.push(evBox);
    if (ev.bands.length) out.push(h("div.md-evs", h("div.md-sec", "배경"), ...ev.bands.map((b) => h(`div.md-band${b.on ? ".on" : ""}`, { "data-tip-text": b.tip }, h("span.md-evk", b.kind), h("span.md-evt", b.text)))));
    out.push(h("div.md-foot", `사건 표: ${TABLE_END}까지 · 날씨만 보여 줘요 (롱 · 숏 신호 아님)`));
    if (live && loading) out.push(h("div.md-foot", "자료 받는 중… (풋콜은 처음 몇 분 걸려요)"));
    return out;
  }

  function fngKo(val) {
    const x = Math.round(val);
    return x <= 25 ? FNG_KO["Extreme Fear"] : x <= 45 ? FNG_KO.Fear : x <= 55 ? FNG_KO.Neutral : x <= 75 ? FNG_KO.Greed : FNG_KO["Extreme Greed"];
  }

  return { toggle: () => toggle() };
}
