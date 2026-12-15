// 🧾 체결 창: 포지션이 있을 때만 매매하는 칸 위에 떠 있는 작은 창.
// 0.67.0 처음 (docs/회의/2026-12-14_1700_체결창.md) → 0.68.0 거래소 모양으로 새로 (docs/회의/2026-12-15_1126_체결창시안B.md, 그림은 같은 이름 _그림.html)
// 위에서 아래로: 손익 · 6칸 · 본전(수수료 포함 켜고 끄기) · [레버리지] · [버틴 기록] · 수량(한 칸 · 바로 추가 · 슬라이더 · 단추 · 미리보기) · 예약 정리 · [체결 내역] · [계산기]
//   [ ] = 접는 상자 (기본 접힘, 접히면 오른쪽에 요약 한 줄). 접힘은 앱 전체에 하나로 기억 (cfg.trade.fillbox_folds)
// - 털기 · 추가는 시장가만 (💰 창의 closePart · enter와 같은 길 → 미끄러짐·수수료 같음). 계산은 모두 engine.js의 순수 함수
// - 🐋 창처럼 제목줄을 끌어 옮기고 자리를 기억(fillbox_pos), 제목을 두 번 누르면 제자리(왼쪽 위). ─ 접기(fillbox_fold)
// - 재생 중에는 한 칸마다 다시 그리므로 단추·입력 칸은 한 번만 만들고 글자만 바꾼다 (새로 만들면 누르는 사이에 바뀌어 안 눌린다)
// 색: 손익 숫자만 색 (이익 = 캔들 위 색). 단추만 앱 규칙의 예외 (사용자 결정): 사는 쪽 = 위 색, 파는 쪽 = 아래 색
import { h } from "../ui/dom.js";
import { ask } from "../ui/dialog.js";
import { num, setText } from "../ui/format.js";
import { upColor, downColor } from "../core/colors.js";
import * as E from "./engine.js";

const SHOW = 8; // 체결 줄은 최근 8건만 (더 있으면 "앞의 n건 더 보기")
const SNAP = 3; // 슬라이더가 눈금에 붙는 거리 (%)
export const DEF_TICKS = [25, 50, 80];

// ── 작은 순수 함수 (시험 있음) ──
const numbers = (v) => (Array.isArray(v) ? v : String(v ?? "").split(/[,\s/·]+/)).map((x) => parseFloat(x)).filter((x) => Number.isFinite(x));
/** 슬라이더 눈금: 1~99 사이 정수 최대 4개, 작은 것부터. 쓸 게 없거나 범위를 벗어나면 null */
export function cleanTicks(v) {
  const all = numbers(v);
  const out = [...new Set(all.map((x) => Math.round(x)))].sort((a, b) => a - b);
  return out.length && out.length <= 4 && out.every((x) => x >= 1 && x <= 99) ? out : null;
}
/** 바로 추가 개수 세 개 (0.001 단위). 셋이 아니거나 0 이하가 있으면 null */
export function cleanQuick(v) {
  const out = numbers(v).map((x) => Math.round(x * 1000) / 1000);
  return out.length === 3 && out.every((x) => x >= 0.001) ? out : null;
}
/** 보기 좋은 수로 (유효 숫자 1~2자리): 0.171 → 0.15, 27.3 → 25 */
export function niceQty(x) {
  if (!(x > 0)) return 0.001;
  const k = 10 ** Math.floor(Math.log10(x));
  const m = x / k;
  const best = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10].reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a));
  return Math.max(0.001, Math.round(best * k * 1000) / 1000);
}
/** 기억한 것이 없을 때 바로 추가 개수: 첫 진입 수량의 ×0.5 · ×1 · ×2 (같은 수가 겹치지 않게) */
export function quickOf(first) {
  const out = [0.5, 1, 2].map((m) => niceQty(first * m));
  for (let i = 1; i < 3; i++) if (out[i] <= out[i - 1]) out[i] = Math.round((out[i - 1] + 0.001) * 1000) / 1000;
  return out;
}
/** 보유 시간: "2일 1시간 12분째" (0인 단위는 뺀다) */
export function heldText(sec) {
  const m = Math.floor(Math.max(0, sec) / 60);
  const parts = [[Math.floor(m / 1440), "일"], [Math.floor((m % 1440) / 60), "시간"], [m % 60, "분"]].filter(([v]) => v > 0).map(([v, u]) => `${v}${u}`);
  return parts.length ? `${parts.join(" ")}째` : "1분 안 됨";
}
/** 종목 → {name: "BTC 무기한", unit: "BTC"} (주식은 단위가 "주") */
export function nameOf(info) {
  const label = String(info?.label ?? "").replace(/ 24h$/, "");
  const perp = info?.kind === "perp";
  return { name: perp ? `${label} 무기한` : label, unit: perp ? label.replace(/ \([^)]*\)$/, "") || "개" : "주" };
}

const abs$ = (n, d) => `$${num(Math.abs(n), d ?? (Math.abs(n) >= 1000 ? 0 : 2))}`;
const usd = (n, d = 2) => `${n >= 0 ? "+" : "−"}${abs$(n, d)}`;
/** 0원 근처는 "≈ $0" (본전 따라감 예약) */
const usd0 = (n) => (Math.abs(n) < 0.005 ? "≈ $0" : usd(n));
const cls = (n) => (n >= 0.005 ? "up" : n <= -0.005 ? "down" : "");
const fq = (q) => Number((+q).toFixed(3)).toLocaleString("en-US", { maximumFractionDigits: 3 });
/** 요약 줄의 큰돈: −67,000 → "−6.7만 달러", 1만 아래는 "−$4,321" */
const man = (n) => (Math.abs(n) >= 1e4 ? `${n >= 0 ? "+" : "−"}${num(Math.abs(n) / 1e4, 1)}만 달러` : usd(n, Math.abs(n) >= 100 ? 0 : 2));
const parseNum = (s) => parseFloat(String(s ?? "").replace(/[,$\s]/g, "").replace(/^\+/, "").replace(/^−/, "-"));
const floor3 = (q) => Math.floor(q * 1000 + 1e-6) / 1000;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const levText = (v) => `${Number((v ?? 1).toFixed(2))}배`;
const p2 = (n) => String(n).padStart(2, "0");
/** 초 → "YYYY-MM-DD HH:MM" (PC 시각, 📒 일지와 같음) */
const stamp = (t) => {
  if (t == null) return "—";
  const d = new Date(t * 1000);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
/** 글자 + 클래스 */
const put = (el, text, name) => {
  setText(el, text);
  if (el.className !== name) el.className = name;
};

// 선 그림 (글꼴을 따로 받지 않게 SVG로)
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  down: svg('<path d="M6 9l6 6l6 -6"/>'),
  calc: svg('<rect x="4" y="3" width="16" height="18" rx="2"/><rect x="8" y="7" width="8" height="3" rx="1"/><path d="M8 14v.01M12 14v.01M16 14v.01M8 17v.01M12 17v.01M16 17v.01"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M10.3 4.3c.4 -1.7 3 -1.7 3.4 0a1.7 1.7 0 0 0 2.6 1.1c1.5 -.9 3.3 .8 2.4 2.4a1.7 1.7 0 0 0 1 2.5c1.8 .5 1.8 3 0 3.4a1.7 1.7 0 0 0 -1 2.6c.9 1.5 -.9 3.3 -2.4 2.4a1.7 1.7 0 0 0 -2.6 1c-.4 1.8 -3 1.8 -3.4 0a1.7 1.7 0 0 0 -2.6 -1c-1.5 .9 -3.3 -.9 -2.4 -2.4a1.7 1.7 0 0 0 -1 -2.6c-1.8 -.4 -1.8 -2.9 0 -3.4a1.7 1.7 0 0 0 1 -2.5c-.9 -1.6 .9 -3.3 2.4 -2.4a1.7 1.7 0 0 0 2.6 -1.1z"/>'),
};
const icon = (name, sel = "span.fb-i") => {
  const el = h(sel);
  el.innerHTML = ICONS[name];
  return el;
};

const RESV_WHY = { px: "가격을 넣거나 본전을 눌러 주세요", qty: "털 수량을 넣어 주세요", pct: "100%까지만 돼요", max: `예약은 ${E.RESV_MAX}개까지예요`, same: "지금 가격과 달라야 해요", wait: "아직 가격을 받는 중이에요 · 잠깐 뒤에 다시 눌러 주세요" };

/**
 * state() → {pos, cell(매매하는 칸|null), info(종목), price(지금 가격|null), now(리플레이·실시간 시각, 초), d(소수 자리), tick, r(E.rules), room(새로 넣을 수 있는 돈), cash(잔고)}
 * reduce(q) = 💰 closePart(q) (전부면 closeNow) · add(q) = 💰 enter(같은 방향, {qty: q})
 * addResv({be | px, pct | qty}) → {resv} | {why} (E.makeResv) · delResv(id) · repaint() = 차트 선까지 다시 그리기
 */
export function createFillbox({ T, save, toast, state, reduce, add, addResv = () => ({ why: "wait" }), delResv = () => {}, repaint = null }) {
  document.head.append(h("link", { rel: "stylesheet", href: new URL("./fillbox.css", import.meta.url).href }));

  // 수량 칸: 마지막으로 넣은 값과 그 단위. 칸에는 usdMode 단위로 보인다 ($로 넣으면 가격이 움직여도 그 돈을 지킨다)
  let amt = { unit: "qty", v: 0 };
  let usdMode = false;
  let pxFixed = null; // 계산기 가격: 사용자가 고친 값 (null = 지금 가격을 따라감)
  let rFollow = false; // 예약 가격 칸이 "본전 따라감"인가
  let rUnit = "pct";
  let showAll = false;
  let cell = null;
  let shown = null; // 지금 보여 주는 포지션 (바뀌면 넣던 값을 지운다)
  let autoTop = 6; // 기본 자리 (왼쪽 위, 범례 아래) — 붙을 때 한 번 잰다
  let listKey = "";
  let tickKey = "";
  let dragging = false;
  let sliding = false;
  let lastPos = null;

  const field = (o = {}) => h("input.fb-in", { type: "text", inputMode: "decimal", spellcheck: false, autocomplete: "off", ...o });
  const lab = (text, tip = null) => h("span.fb-l", { "data-tip-text": tip }, text);
  const cellOf = (label, tip, right = false) => {
    const v = h("div.fb-v");
    const sub = h("div.fb-sub");
    return { el: h(`div${right ? ".fb-r" : ""}`, h("div", lab(label, tip)), v, sub), v, sub };
  };
  const line = (label) => {
    const v = h("span");
    return { el: h("div.fb-st", h("span.fb-mu", label), v), v };
  };

  // ── 제목줄 ──
  const nameEl = h("b.fb-name");
  const chipEl = h("span.fb-chip");
  const foldQty = h("span.fb-fq");
  const foldPnl = h("b");
  const calcBtn = icon("calc", "button.fb-icon");
  calcBtn.dataset.tipText = "계산기 열기 (목표 평단 · 목표 손익)";
  calcBtn.addEventListener("click", () => {
    if (T.fillbox_fold) setFold(false);
    boxes.calc.set(true);
    body.scrollTop = body.scrollHeight; // 계산기는 맨 아래
  });
  const foldBtn = h("button.fb-icon", { onclick: () => setFold(!T.fillbox_fold) });
  const top = h("div.fb-top", { "data-tip-text": "끌어서 옮기기 · 두 번 누르면 제자리 (왼쪽 위)" }, nameEl, chipEl, foldQty, foldPnl, h("span.fb-grow"), calcBtn, foldBtn);

  // ── 손익 · 6칸 ──
  const metaEl = h("div.fb-meta");
  const pnlEl = h("span.fb-pnl");
  const roeEl = h("span.fb-roe");
  const G = {
    size: cellOf("포지션 크기", "들고 있는 개수와, 그 개수를 지금 가격으로 친 돈이에요\n내가 넣은 돈(증거금)이 아니라 배율까지 곱한 크기예요"),
    entry: cellOf("평단", "들어간 가격의 평균 (개수로 무게를 준 평균)\n더 들어가면 바뀌고, 털 때는 안 바뀌어요"),
    now: cellOf("지금 가격", "마지막 1분봉 가격이에요", true),
    margin: cellOf("증거금", "이 포지션에 묶인 내 돈이에요 (격리 증거금)"),
    liq: cellOf("청산가", "이 가격에 닿으면 강제로 정리돼요\n아래 %는 지금 가격에서 얼마나 떨어져 있는지예요"),
    real: cellOf("확정 손익", "이 포지션에서 지금까지 일부 정리해 확정된 손익이에요 (수수료 뺀 돈)", true),
  };

  // ── 본전 ──
  const beSw = h(
    "button.fb-sw",
    {
      onclick: () => {
        T.fillbox_be_fee = T.fillbox_be_fee === false;
        save();
        (repaint ?? paint)(); // 차트의 본전 점선 · 본전 따라감 예약선도 같이
      },
      "data-tip-text": "켜면: 시장가로 다 털었을 때 수수료·미끄러짐까지 내고 0원이 되는 가격\n끄면: 평단\n'본전 따라감' 예약과 차트의 본전 점선도 이 값을 따라요",
    },
    h("i"),
    "수수료 포함"
  );
  const beV = h("span.fb-bev");
  const beD = h("span.fb-bed");
  const beN = h("div.fb-note");

  // ── 접는 상자 ──
  const boxes = {};
  function foldBox(key, sel, title, ...content) {
    const sum = h("span.fb-fs");
    const inner = h("div.fb-fbody", ...content);
    const isOpen = () => T.fillbox_folds?.[key] === false; // 없으면 기본 = 접힘
    const el = h(sel, { "data-k": key }, h("div.fb-fr", { onclick: () => set(!isOpen()) }, title, sum, icon("down", "span.fb-cv")), inner);
    const show = () => {
      const on = isOpen();
      el.classList.toggle("open", on);
      inner.hidden = !on;
      sum.hidden = on;
    };
    const set = (on) => {
      T.fillbox_folds = { ...(T.fillbox_folds ?? {}), [key]: !on };
      save();
      show();
      paint();
    };
    show();
    boxes[key] = { el, sum, set, isOpen };
    return el;
  }

  // 레버리지
  const levSet = h("div.fb-b18");
  const levReal = h("div.fb-b18");
  const levBar = h("div");
  const levUse = h("span");
  const levRoom = h("span.fb-mu");
  // 버틴 기록
  const R = {
    max: cellOf("최대 보유", "이 포지션에서 가장 많이 들고 있었던 개수예요"),
    worst: cellOf("가장 깊은 평가손", "1분봉의 가장 불리한 끝에서 다 털었다면 나왔을 손익 중 가장 나쁜 값이에요\n0.68.0 전에 들어간 포지션은 앞부분을 몰라서 —로 나와요"),
    count: cellOf("횟수", "더 들어간 횟수 · 일부 정리한 횟수", true),
  };

  // ── 수량 ──
  const qIn = field({ placeholder: "0", "aria-label": "수량" });
  const unitBtn = h("button.fb-unit", { onclick: () => ((usdMode = !usdMode), paint()), "data-tip-text": "개수로 넣을지 $(포지션 크기)로 넣을지 바꿔요" });
  const convEl = h("div.fb-conv");
  const quickLab = h("span.fb-mu.fb-s12");
  const quickBtns = [0, 1, 2].map((i) => h("button.fb-unit", { onclick: () => quickAdd(i) }));
  const quickGear = icon("gear", "button.fb-gear");
  quickGear.dataset.tipText = "바로 추가 개수 바꾸기 (종목마다 따로 기억해요)";
  quickGear.addEventListener("click", () => editQuick());
  // 슬라이더
  const barFill = h("div.fb-bar.fill");
  const knob = h("span.fb-knob");
  const marks = h("span"); // 눈금 ◇들
  const trk = h("div.fb-trk", { "data-tip-text": "들고 있는 수량의 몇 %인지로 수량 칸을 채워요\n눌러도 바로 털리지 않아요" }, h("div.fb-bar"), barFill, marks, knob);
  const tickLabs = h("div.fb-ticks");
  const tickGear = icon("gear", "button.fb-gear");
  tickGear.dataset.tipText = "눈금 바꾸기";
  tickGear.addEventListener("click", () => editTicks());
  // 단추 · 미리보기
  const addBtn = h("button.fb-bb.fb-add", { onclick: () => act("add"), "data-tip-text": "넣은 수량만큼 지금 가격(시장가)으로 더 들어가요 (같은 방향 · 지금 배율)\n평단이 바뀌어요" });
  const dumpBtn = h("button.fb-bb.fb-dump", { onclick: () => act("reduce"), "data-tip-text": "넣은 수량만큼 지금 가격(시장가)으로 정리해요\n들고 있는 것 전부면 포지션을 끝내요" });
  const A = { entry: line("새 평단"), liq: line("청산가"), margin: line("증거금"), lev: line("실 레버리지") };
  const D = { net: line("확정 손익"), left: line("남는 수량"), lev: line("실 레버리지"), entry: line("평단") };
  const shortEl = h("div.fb-warn.fb-s12", { hidden: true });

  // ── 예약 정리 ──
  const rList = h("div");
  const rNone = h("div.fb-mu.fb-s12.fb-none", "예약이 없어요");
  const rRows = new Map(); // 예약 id → 줄 (한 번만 만든다)
  const rPx = field({ placeholder: "가격", "aria-label": "예약 가격" });
  const rBe = h(
    "button.fb-unit",
    {
      onclick: () => {
        rFollow = true;
        rPx.blur();
        setErr("");
        paint();
      },
      "data-tip-text": "본전 따라감: 예약 가격이 위 '본전'을 따라 움직여요\n더 들어가서 평단이 바뀌면 예약도 같이 옮겨 가요",
    },
    "본전"
  );
  const rQty = field({ value: "50", "aria-label": "예약 수량" });
  const rUnitBtn = h("button.fb-unit", { onclick: () => flipResvUnit(), "data-tip-text": "%: 닿는 순간 들고 있는 수량의 몇 %\n개수: 그 개수 (들고 있는 것보다 크면 전부)" });
  const rAdd = h("button.fb-unit.fb-radd", { onclick: () => putResv() }, "예약");
  const rErr = h("div.fb-warn.fb-rerr");

  // ── 체결 내역 ──
  const fillTitle = h("span");
  const fillSum = h("div.fb-mu.fb-s12.fb-mt6");
  const moreBtn = h("button.fb-unit.fb-more", { onclick: () => ((showAll = !showAll), paint()) });
  const listEl = h("div");

  // ── 계산기 ──
  const cPx = field({ "aria-label": "계산 가격" });
  const cNow = h("button.fb-unit", { onclick: () => ((pxFixed = null), paint()), "data-tip-text": "다시 지금 가격을 따라가요" }, "지금");
  const cTag = h("span.fb-mu.fb-s12", "(지금)");
  const cAvg = field({ "aria-label": "목표 평단" });
  const cPnl = field({ "aria-label": "목표 손익" });
  /** 계산기 답 한 줄: 요소는 한 번만 만든다 (재생 중에도 [칸에 넣기]가 눌리게) */
  const goal = () => {
    const pre = h("span");
    const q = h("b");
    const post = h("span");
    const btn = h("button.fb-unit.fb-put", { "data-tip-text": "이 수량을 위 수량 칸에 넣어요 (매매는 단추로 직접)" }, "칸에 넣기 ↑");
    let timer = 0;
    btn.addEventListener("click", () => {
      setQty(+btn.dataset.q);
      btn.textContent = "넣었어요 ✓";
      clearTimeout(timer);
      timer = setTimeout(() => (btn.textContent = "칸에 넣기 ↑"), 1500);
    });
    return {
      el: h("div.fb-goal", pre, q, post, btn),
      /** {q, unit, post} = 답 · {msg, warn} = 안내 글 */
      set(x) {
        put(pre, x.q ? "→ " : x.msg ?? "", x.warn ? "fb-warn" : x.q ? "" : "fb-mu");
        setText(q, x.q ? `${fq(x.q)} ${x.unit}` : "");
        setText(post, x.q ? x.post : "");
        btn.hidden = !x.q;
        btn.dataset.q = String(x.q ?? "");
      },
    };
  };
  const gAvg = goal();
  const gPnl = goal();

  const box = (el, w) => h("div.fb-inp.sm", { style: `width:${w}px` }, el);
  const body = h(
    "div.fb-body",
    metaEl,
    h(
      "div.fb-main",
      h("div.fb-two", lab("평가 손익 ($)", "지금 가격에 시장가로 다 털면 손에 쥐는 돈이에요 (수수료·미끄러짐 뺀 것)"), lab("수익률 (증거금 대비)", "평가 손익 ÷ 이 포지션에 묶인 증거금")),
      h("div.fb-two.base", pnlEl, roeEl),
      h("div.fb-grid", G.size.el, G.entry.el, G.now.el, G.margin.el, G.liq.el, G.real.el),
      h(
        "div.fb-card",
        h("div.fb-two.mid", lab("본전", "남은 수량을 다 털었을 때 0원이 되는 가격이에요\n앞서 일부 정리해 확정한 손익은 넣지 않아요 (거래소의 손익분기 가격과 같아요)"), beSw),
        h("div.fb-two.base", beV, h("span.fb-s13", h("span.fb-mu", "지금보다 "), beD)),
        beN
      ),
      foldBox(
        "lev",
        "div.fb-card",
        h("span", "레버리지"),
        h("div.fb-two.fb-mt6", h("div", lab("설정 배율", "들어갈 때 고른 배율이에요 (증거금 × 배율 = 포지션 크기)"), levSet), h("div.fb-r", lab("실 레버리지 (내 계좌 대비)", "포지션 크기 ÷ 내 계좌(잔고 + 평가 손익)\n계좌 전체로 보면 몇 배를 쓰고 있는지예요"), levReal)),
        h("div.fb-prog", levBar),
        h("div.fb-two.fb-s12", levUse, levRoom)
      ),
      foldBox("rec", "div.fb-card", h("span", "버틴 기록"), h("div.fb-grid.fb-mt6", R.max.el, R.worst.el, R.count.el))
    ),
    h(
      "div.fb-sec",
      h("div.fb-two.fb-mu.fb-s12", h("span", "수량"), h("span", "시장가 · 지금 가격으로 체결")),
      h("div.fb-inp", qIn, unitBtn),
      convEl,
      h("div.fb-qa", quickLab, ...quickBtns, quickGear),
      trk,
      tickLabs,
      h("div.fb-act", h("div", addBtn, h("div.fb-pv", A.entry.el, A.liq.el, A.margin.el, A.lev.el, shortEl)), h("div", dumpBtn, h("div.fb-pv", D.net.el, D.left.el, D.lev.el, D.entry.el)))
    ),
    h(
      "div.fb-sec",
      h("div.fb-cap", "예약 정리"),
      h("div.fb-note", "가격에 닿으면 그 수량만 시장가로 털어요 · 차트에 점선으로 보여요"),
      h("div.fb-rv.head", h("span", "가격"), h("span", "수량"), h("span.fb-r", "예상 손익"), h("span")),
      rNone,
      rList,
      h("div.fb-radds", box(rPx, 104), rBe, box(rQty, 64), rUnitBtn, rAdd),
      rErr,
      h("div.fb-note", "전부 정리하는 익절·손절선은 💰 창에 그대로 있어요")
    ),
    foldBox("fill", "div.fb-sec.slim", fillTitle, fillSum, h("div.fb-fh.head", h("span", "시간"), h("span", "구분"), h("span", "수량"), h("span", "가격")), moreBtn, listEl),
    foldBox(
      "calc",
      "div.fb-sec.slim",
      h("span.fb-ct", icon("calc"), "계산기"),
      h("div.fb-cr", "가격", box(cPx, 100), cTag, cNow),
      h("div.fb-cr", "평단을", box(cAvg, 100), "에 맞추려면"),
      gAvg.el,
      h("div.fb-cr.gap", "그 가격에서 털어 확정 손익을", box(cPnl, 88), "로 하려면"),
      gPnl.el
    )
  );
  setText(boxes.calc.sum, "목표 평단 · 목표 손익");
  const root = h("div.fb-box", { hidden: true }, top, body);
  // 창 위의 마우스·휠·키가 아래 차트로 가지 않게
  for (const ev of ["pointerdown", "mousedown", "wheel", "dblclick", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());
  // 단추가 포커스를 갖지 않게: 누른 뒤 Space(리플레이 재생)를 치면 방금 누른 "바로 추가"가 또 눌려 한 번 더 사게 된다
  root.addEventListener("mousedown", (e) => {
    if (!e.target.closest("button")) return;
    e.preventDefault();
    if (root.contains(document.activeElement)) document.activeElement.blur(); // 입력하던 칸은 놓는다 (값은 그대로)
  });

  // ── 입력 ──
  for (const el of [qIn, rPx, rQty, cPx, cAvg, cPnl]) {
    el.addEventListener("keydown", (e) => {
      e.stopPropagation(); // 숫자를 칠 때 차트 단축키(B·S·X 매매 등)가 먹지 않게
      if (e.key === "Enter") el.blur();
    });
  }
  qIn.addEventListener("input", () => {
    const v = parseNum(qIn.value);
    amt = { unit: usdMode ? "usd" : "qty", v: v > 0 ? v : 0 };
    paint();
  });
  for (const el of [qIn, cPx]) el.addEventListener("blur", () => paint()); // 쉼표를 넣은 모양으로
  rPx.addEventListener("input", () => {
    rFollow = false;
    setErr("");
  });
  rPx.addEventListener("focus", () => {
    if (!rFollow) return;
    rFollow = false;
    rPx.value = "";
  });
  rQty.addEventListener("input", () => setErr(""));
  cPx.addEventListener("input", () => {
    const v = parseNum(cPx.value);
    pxFixed = v > 0 ? v : null;
    paint();
  });
  cAvg.addEventListener("input", () => paint());
  cPnl.addEventListener("input", () => paint());

  /** 수량 칸 → 개수 (0.001 단위로 내림) */
  function qtyNow(s) {
    if (!(amt.v > 0)) return 0;
    return amt.unit === "usd" ? E.qtyFromUsd(amt.v, s.price) : floor3(amt.v);
  }
  function setQty(q) {
    if (!(q > 0)) return;
    amt = { unit: "qty", v: q };
    usdMode = false;
    paint();
  }
  function clearQty() {
    amt = { unit: "qty", v: 0 };
    qIn.value = "";
  }

  function act(kind) {
    const s = state();
    if (!s.pos) return;
    const q = qtyNow(s);
    if (!(q >= 0.001)) return toast(kind === "reduce" ? "털 수량을 넣어 주세요" : "더할 수량을 넣어 주세요");
    if (kind === "reduce") reduce(Math.min(q, s.pos.qty));
    else add(q);
    clearQty(); // 같은 단추를 또 눌러도 두 번 체결되지 않게
    paint();
  }

  // 바로 추가
  const quickNow = (s) => cleanQuick(T.fillbox_quick?.[s.info?.id]) ?? quickOf(E.fillsOf(s.pos)[0]?.qty ?? s.pos.qty);
  function quickAdd(i) {
    const s = state();
    if (!s.pos) return;
    add(quickNow(s)[i]);
    paint();
  }
  async function editQuick() {
    const s = state();
    if (!s.pos) return;
    const { name, unit } = nameOf(s.info);
    const v = await ask(`바로 추가 개수 · ${name}`, { value: quickNow(s).join(", "), placeholder: "예: 5, 10, 20" });
    if (v == null) return;
    const list = cleanQuick(v);
    if (!list) return toast(`숫자 세 개를 쉼표로 넣어 주세요 (예: 5, 10, 20 · 단위 ${unit})`, 4000);
    T.fillbox_quick = { ...(T.fillbox_quick ?? {}), [s.info.id]: list };
    save();
    paint();
  }

  // 슬라이더 (포인터 캡처: 창 밖으로 나가도 끌린다). 수량 칸만 채운다
  const ticksNow = () => cleanTicks(T.fillbox_ticks) ?? DEF_TICKS;
  async function editTicks() {
    const v = await ask("수량 눈금 (%)", { value: ticksNow().join(", "), placeholder: "예: 25, 50, 80" });
    if (v == null) return;
    const list = cleanTicks(v);
    if (!list) return toast("1~99 사이 숫자를 최대 4개까지 쉼표로 넣어 주세요 (예: 25, 50, 80)", 4000);
    T.fillbox_ticks = list;
    save();
    paint();
  }
  function slideTo(clientX) {
    const s = state();
    if (!s.pos) return;
    const b = trk.getBoundingClientRect();
    if (!b.width) return;
    let p = clamp(((clientX - b.left) / b.width) * 100, 0, 100);
    const near = [0, ...ticksNow(), 100].reduce((x, y) => (Math.abs(y - p) < Math.abs(x - p) ? y : x));
    if (Math.abs(near - p) <= SNAP) p = near;
    amt = { unit: "qty", v: p >= 100 ? s.pos.qty : floor3((s.pos.qty * p) / 100) };
    qIn.blur();
    paint();
  }
  trk.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    try {
      trk.setPointerCapture(e.pointerId);
    } catch {
      /* 없어도 누르기는 된다 */
    }
    sliding = true;
    slideTo(e.clientX);
  });
  trk.addEventListener("pointermove", (e) => sliding && slideTo(e.clientX));
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) trk.addEventListener(ev, () => (sliding = false));
  function paintTicks() {
    const list = ticksNow();
    const key = list.join();
    if (key === tickKey) return;
    tickKey = key;
    marks.replaceChildren(...[0, ...list, 100].map((p) => h("span.fb-nd", { "data-p": p, style: `left:${p}%` })));
    // 글자가 겹치면(눈금이 가까우면) 그 글자는 뺀다. 눈금 ◇은 그대로
    const labs = [];
    let last = 0;
    for (const p of list) {
      if (p - last < 9 || p > 84) continue;
      labs.push(h("span.mid", { style: `left:${p}%` }, `${p}%`));
      last = p;
    }
    tickLabs.replaceChildren(h("span", { style: "left:0" }, "0"), ...labs, h("span.end", "전부 ", tickGear));
  }

  // 예약
  function setErr(t) {
    setText(rErr, t);
  }
  function flipResvUnit() {
    const s = state();
    const v = parseNum(rQty.value);
    const to = rUnit === "pct" ? "qty" : "pct";
    // 넣어 둔 값은 지금 수량 기준으로 바꿔 준다 (50% ↔ 77.5개)
    if (v > 0 && s.pos) rQty.value = String(to === "qty" ? E.resvQty({ pct: Math.min(100, v) }, s.pos.qty) : clamp(Math.round((v / s.pos.qty) * 100), 1, 100));
    rUnit = to;
    setErr("");
    paint();
  }
  function putResv() {
    const s = state();
    if (!s.pos) return;
    const v = parseNum(rQty.value);
    const g = addResv({ ...(rFollow ? { be: true } : { px: parseNum(rPx.value) }), ...(rUnit === "pct" ? { pct: v } : { qty: v }) });
    if (!g?.resv) return setErr(RESV_WHY[g?.why] ?? "예약하지 못했어요");
    setErr("");
    rFollow = false;
    rPx.value = "";
    paint();
  }
  function resvRow(x) {
    const px = h("span");
    const qty = h("span");
    const net = h("span");
    const del = h("button.fb-x", { onclick: () => (delResv(x.id), paint()), "data-tip-text": "예약 지우기", "aria-label": "예약 지우기" }, "✕");
    return { el: h("div.fb-rv", h("span", x.be ? h("div", h("span.fb-chip.fb-s11", "본전 따라감")) : null, px), qty, net, del), px, qty, net };
  }

  // ── 자리 (🐋 창과 같은 방식, 기억은 왼쪽 위 기준 {l, t}) ──
  // 칸 크기가 바뀌면(화면 나누기 · 창 크기 · 💰 열고 닫기) 멈춰 있어도 자리와 높이를 다시 맞춘다
  const fit = new ResizeObserver(() => !root.hidden && place());
  function attach(c) {
    const at = c?.root?.querySelector?.(".cell-body");
    if (!at) return false;
    if (root.parentNode !== at) {
      fit.disconnect();
      fit.observe(at);
      at.append(root);
      measureAuto(at);
      lastPos = null;
    }
    return true;
  }
  /**
   * 기본 자리: 왼쪽 위, 범례(종목·지표 글자) 바로 아래. 붙을 때·제자리로 돌릴 때 처음부터 재고, 그 뒤로는 범례가 길어질 때만 내려간다
   * (짧아질 때 따라 올라가면 마우스를 움직일 때마다 창이 뛴다). 붙을 때 범례가 아직 비어 있을 수 있어서 그리기마다 다시 본다
   */
  function measureAuto(at, reset = true) {
    const lg = at.querySelector(":scope > .legend");
    const want = lg && lg.offsetHeight ? Math.round(lg.offsetTop + lg.offsetHeight + 6) : 6;
    autoTop = reset ? want : Math.max(autoTop, want);
  }
  function place(force) {
    const at = root.parentNode;
    if (!at || (dragging && !force)) return;
    const bw = at.clientWidth;
    const bh = at.clientHeight;
    const w = root.offsetWidth || 372;
    const P = T.fillbox_pos;
    if (!P) measureAuto(at, false);
    const l = P ? clamp(P.l, 0, Math.max(0, bw - w)) : 8;
    const t = P ? clamp(P.t, 0, Math.max(0, bh - 40)) : clamp(autoTop, 6, Math.max(6, bh - 160)); // 범례가 아주 길면 위로 겹치더라도 160px은 보이게
    const key = `${l}|${t}|${bh}`;
    if (key === lastPos) return;
    lastPos = key;
    root.style.left = `${l}px`;
    root.style.top = `${t}px`;
    root.style.maxHeight = `${Math.max(40, bh - t - 6)}px`; // 칸이 작으면 창 안에서 굴려 본다 (아래가 잘리지 않게)
  }
  top.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    const at = root.parentNode;
    if (!at) return;
    e.preventDefault();
    try {
      top.setPointerCapture(e.pointerId);
    } catch {
      /* 없어도 움직임은 온다 */
    }
    dragging = true;
    root.classList.add("moving");
    const bw = at.clientWidth;
    const bh = at.clientHeight;
    const l0 = root.offsetLeft;
    const t0 = root.offsetTop;
    const w0 = root.offsetWidth;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev) => {
      T.fillbox_pos = { l: Math.round(clamp(l0 + ev.clientX - x0, 0, Math.max(0, bw - w0))), t: Math.round(clamp(t0 + ev.clientY - y0, 0, Math.max(0, bh - 40))) };
      place(true);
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
    T.fillbox_pos = null;
    save();
    if (root.parentNode) measureAuto(root.parentNode);
    lastPos = null;
    place();
  });

  function setFold(v) {
    T.fillbox_fold = !!v;
    save();
    lastPos = null;
    paint();
  }

  // ── 그리기 ──
  /** 증거금이 얼마나 모자라나 (💰 창과 같은 식: 증거금 + 들어갈 때 수수료까지). 넉넉하면 0 */
  const shortOf = (s, need) => {
    const can = Math.max(0, s.room / (1 + s.pos.lev * s.r.taker));
    return need > can + 0.005 ? need - can : 0;
  };
  // 1배 롱은 청산가가 0 근처의 아주 작은 수로 나올 때가 있다 (소수 계산 찌꺼기) → "없음"
  const hasLiq = (p) => p.liq != null && p.liq > p.entry * 1e-6;

  function paintFills(s) {
    const list = E.fillsOf(s.pos);
    const adds = s.pos.adds ?? 0;
    const parts = s.pos.parts ?? 0;
    const fee = list.reduce((a, f) => a + (f.fee ?? 0), 0);
    setText(fillTitle, `체결 내역 ${list.length}건`);
    setText(boxes.fill.sum, `추가 ${adds} · 정리 ${parts} · 수수료 ${abs$(fee)}`);
    if (!boxes.fill.isOpen()) return;
    setText(fillSum, `진입 1 · 추가 ${adds} · 정리 ${parts} · 수수료 ${abs$(fee)}`);
    const last = list[list.length - 1];
    const key = `${list.length}|${last?.t}|${last?.qty}|${s.d}|${showAll}`;
    if (key === listKey) return;
    listKey = key;
    const hidden = showAll ? 0 : Math.max(0, list.length - SHOW);
    moreBtn.hidden = list.length <= SHOW;
    moreBtn.textContent = showAll ? `최근 ${SHOW}건만 보기` : `앞의 ${hidden}건 더 보기`;
    const rows = list.slice(hidden).map((f) => h("div.fb-fh.fb-fill", h("span", stamp(f.t)), h("span", f.old ? "진입*" : f.why === "resv" ? "정리(예약)" : f.kind), h("span", fq(f.qty)), h("span", num(f.px, s.d), f.net != null ? h("span", { className: `fb-net ${cls(f.net)}` }, usd0(f.net)) : null)));
    if (list.some((f) => f.old)) rows.push(h("div.fb-note", "* 체결을 따로 남기기 전에 들어간 것은 평단으로 한 줄이에요"));
    listEl.replaceChildren(...rows);
  }

  function paintResv(s, px, unit) {
    const p = s.pos;
    const feeOn = T.fillbox_be_fee !== false;
    const list = p.resv ?? [];
    for (const [id, row] of rRows)
      if (!list.some((x) => x.id === id)) {
        row.el.remove();
        rRows.delete(id);
      }
    for (const x of list) {
      let row = rRows.get(x.id);
      if (!row) {
        rRows.set(x.id, (row = resvRow(x)));
        rList.append(row.el);
      }
      const at = E.resvPx(p, x, s.r, feeOn);
      const q = E.resvQty(x, p.qty);
      const net = E.previewReduce(p, q, at, s.r)?.net ?? 0;
      setText(row.px, px(at));
      setText(row.qty, `${x.pct != null ? `${x.pct}% · ` : ""}${fq(q)} ${unit}`);
      put(row.net, usd0(net), `fb-r ${cls(net)}`);
    }
    rNone.hidden = list.length > 0;
    if (rFollow && document.activeElement !== rPx) rPx.value = `본전 ${px(E.bePrice(p, s.r, feeOn))}`;
    setText(rUnitBtn, rUnit === "pct" ? "%" : unit);
  }

  function paintCalc(s, px, dir, unit) {
    const p = s.pos;
    const P = pxFixed ?? s.price;
    if (document.activeElement !== cPx) cPx.value = P != null ? px(P) : "";
    cTag.hidden = pxFixed != null;
    cNow.hidden = pxFixed == null;
    if (!(P > 0)) {
      gAvg.set({ msg: "가격을 기다리는 중이에요" });
      return gPnl.set({});
    }
    const target = parseNum(cAvg.value);
    if (!(target > 0)) gAvg.set({ msg: "목표 평단을 넣어 주세요" });
    else {
      const g = E.qtyForAvg(p, target, P, s.r, s.tick);
      if (g.q) {
        const miss = shortOf(s, E.previewAdd(p, g.q, P, s.r, s.tick)?.margin ?? 0);
        gAvg.set({ q: g.q, unit, post: ` ${dir} 추가하면 돼요${miss ? ` · ⚠ 증거금 ${abs$(miss)} 모자라요` : ""}` });
      } else if (g.why === "same") gAvg.set({ msg: "이미 그 평단이에요" });
      else {
        const fill = E.roundTick(P * (1 + p.side * s.r.slip), s.tick);
        gAvg.set({ warn: true, msg: `${dir} 추가로는 ${px(Math.min(fill, p.entry))} ~ ${px(Math.max(fill, p.entry))} 사이만 돼요` });
      }
    }
    const want = parseNum(cPnl.value);
    if (!Number.isFinite(want) || want === 0) return gPnl.set({ msg: "목표 손익을 넣어 주세요 (손해는 -100처럼)" });
    const g = E.qtyForPnl(p, want, P, s.r);
    const each = usd(g.per ?? 0, clamp(s.d, 2, 4));
    if (g.q) gPnl.set({ q: g.q, unit, post: ` 털면 돼요 (개당 ${each})` });
    else if (g.why === "loss") gPnl.set({ warn: true, msg: `그 가격에선 개당 ${each}라 수익으로는 못 털어요` });
    else if (g.why === "gain") gPnl.set({ warn: true, msg: `그 가격에선 개당 ${each}라 손실로는 못 털어요` });
    else if (g.why === "over") gPnl.set({ warn: true, msg: `다 털어도 ${usd(g.max)}까지예요` });
    else gPnl.set({ msg: "그 가격에선 손익이 0이에요" });
  }

  /** 다른 포지션(끝남 · 새로 들어감 · 프로필 바꿈) → 넣던 값을 지운다 (다른 판에 잘못 넣지 않게) */
  function resetInputs(p) {
    shown = p;
    clearQty();
    for (const el of [rPx, cAvg, cPnl]) el.value = "";
    rQty.value = "50";
    rUnit = "pct";
    pxFixed = null;
    rFollow = false;
    showAll = false;
    listKey = "";
    setErr("");
    for (const row of rRows.values()) row.el.remove();
    rRows.clear();
  }

  function paint() {
    const s = state();
    const p = s.pos;
    if (p !== shown) resetInputs(p);
    if (T.fillbox === false || !p || !s.cell) return void (root.hidden = true);
    if (s.cell !== cell || !root.isConnected) {
      cell = s.cell;
      if (!attach(cell)) return void (root.hidden = true);
    }
    root.hidden = false;
    const fold = !!T.fillbox_fold;
    root.classList.toggle("folded", fold);
    body.hidden = fold;
    // 단추 색: 사는 쪽 = 위 색, 파는 쪽 = 아래 색 (한국식·미국식은 그릴 때 읽는다)
    const [buy, sell] = [upColor(), downColor()];
    root.style.setProperty("--fb-add", p.side > 0 ? buy : sell);
    root.style.setProperty("--fb-dump", p.side > 0 ? sell : buy);

    const px = (v) => num(v, s.d);
    const c = s.price;
    const { name, unit } = nameOf(s.info);
    const dir = p.side > 0 ? "롱" : "숏";
    const u = c != null ? E.netAt(p, E.marketExit(p, c, s.r), "close", s.r) : null;
    setText(nameEl, name);
    setText(chipEl, `${p.side > 0 ? "▲" : "▼"} ${dir} ${levText(p.lev)}`);
    foldQty.hidden = !fold;
    foldPnl.hidden = !fold || u == null;
    setText(foldQty, `${fq(p.qty)} ${unit}`);
    put(foldPnl, u != null ? usd(u) : "", `fb-fp ${cls(u ?? 0)}`);
    setText(foldBtn, fold ? "＋" : "─");
    foldBtn.dataset.tipText = fold ? "펼치기" : "접기 (제목줄만 남겨요)";
    if (fold) return place();

    // 손익 · 6칸
    setText(metaEl, `진입 ${stamp(p.t)}${s.now != null && p.t != null ? ` · 보유 ${heldText(s.now - p.t)}` : ""}`);
    const roe = u != null && p.margin > 0 ? (u / p.margin) * 100 : null;
    put(pnlEl, u != null ? `${u >= 0 ? "+" : "−"}${num(Math.abs(u), 2)}` : "가격 기다리는 중", `fb-pnl ${cls(u ?? 0)}`);
    put(roeEl, roe != null ? `${roe >= 0 ? "+" : "−"}${num(Math.abs(roe), 2)}%` : "", `fb-roe ${cls(u ?? 0)}`);
    setText(G.size.v, `${fq(p.qty)} ${unit}`);
    setText(G.size.sub, c != null ? abs$(p.qty * c) : "");
    setText(G.entry.v, px(p.entry));
    setText(G.now.v, c != null ? px(c) : "—");
    setText(G.margin.v, abs$(p.margin));
    setText(G.liq.v, hasLiq(p) ? px(p.liq) : "없음");
    setText(G.liq.sub, hasLiq(p) && c != null ? `${num(Math.abs(p.liq / c - 1) * 100, 1)}% ${p.liq >= c ? "위" : "아래"}` : "");
    const real = p.realized ?? 0;
    put(G.real.v, cls(real) ? `${real > 0 ? "+" : "−"}${num(Math.abs(real), 2)}` : "0.00", `fb-v ${cls(real)}`);

    // 본전
    const feeOn = T.fillbox_be_fee !== false;
    const be = E.bePrice(p, s.r, feeOn);
    beSw.classList.toggle("on", feeOn);
    setText(beV, px(be));
    setText(beD, c != null ? `${num((Math.abs(c - be) / c) * 100, 2)}% ${be < c ? "아래" : "위"}` : "—");
    beN.className = feeOn ? "fb-note" : "fb-note fb-warn";
    setText(beN, feeOn ? `평단 ${px(p.entry)}에서 수수료·미끄러짐 개당 $${px(Math.abs(p.entry - be))}만큼 ${p.side > 0 ? "올라가야" : "내려와야"} 0이에요` : `끄면 본전 = 평단이에요. 여기서 다 털면 ${usd(E.netAt(p, E.marketExit(p, p.entry, s.r), "close", s.r))} (수수료)`);

    // 레버리지: 실 레버리지 = 포지션 크기 ÷ 지금 계좌 (잔고 + 평가 손익)
    const eq = (s.cash ?? 0) + (u ?? 0);
    const lv = (q, e = eq) => {
      const v = E.realLev(q, c, e);
      return v == null ? "—" : `${num(v, 2)}배`;
    };
    const used = eq > 0 ? (p.margin / eq) * 100 : null;
    setText(boxes.lev.sum, `실 ${lv(p.qty)}${used != null ? ` · 계좌 ${num(used, 0)}% 사용` : ""}`);
    setText(levSet, levText(p.lev));
    setText(levReal, lv(p.qty));
    levBar.style.width = `${clamp(used ?? 100, 0, 100)}%`;
    setText(levUse, used != null ? `증거금으로 계좌의 ${num(used, 0)}% 사용` : "계좌가 0 아래예요");
    setText(levRoom, `남은 돈 ${abs$(Math.max(0, s.room))}`);

    // 버틴 기록 (옛 포지션은 —)
    const w = p.worst;
    setText(boxes.rec.sum, p.maxQty == null ? "—" : `최대 ${fq(p.maxQty)}개${w ? ` · 최저 ${man(w.usd)}` : ""}`);
    setText(R.max.v, p.maxQty != null ? `${fq(p.maxQty)} ${unit}` : "—");
    put(R.worst.v, w ? usd(w.usd, Math.abs(w.usd) >= 1000 ? 0 : 2) : "—", `fb-v ${w ? cls(w.usd) : ""}`);
    setText(R.worst.sub, w?.t != null ? stamp(w.t).slice(5) : "");
    setText(R.count.v, `추가 ${p.adds ?? 0} · 정리 ${p.parts ?? 0}`);

    // 수량 칸
    const q = qtyNow(s);
    if (document.activeElement !== qIn) {
      const v = !(amt.v > 0) ? "" : !usdMode ? (q > 0 ? fq(q) : "") : amt.unit === "usd" ? num(amt.v, 2) : c != null ? num(q * c, 2) : "";
      if (qIn.value !== v) qIn.value = v;
    }
    setText(unitBtn, usdMode ? "$ ⇄" : `${unit} ⇄`);
    setText(convEl, q > 0 && c != null ? (usdMode ? `≈ ${fq(q)} ${unit}` : `≈ ${abs$(q * c)} (포지션 크기 · 증거금 아님)`) : "");
    setText(quickLab, `바로 ${dir} 추가`);
    quickNow(s).forEach((n, i) => {
      setText(quickBtns[i], `+${fq(n)}`);
      quickBtns[i].dataset.tipText = `누르면 확인 없이 바로 시장가로 더 들어가요 (+${fq(n)} ${unit})`;
    });
    paintTicks();
    const pct = Math.min(100, (q / p.qty) * 100);
    barFill.style.width = `${pct}%`;
    knob.style.left = `${pct}%`;
    for (const n of marks.children) n.classList.toggle("on", +n.dataset.p <= pct + 0.05);

    // 단추 · 미리보기 (늘 지금 가격)
    const ok = q >= 0.001 && c != null;
    const pa = ok ? E.previewAdd(p, q, c, s.r, s.tick) : null;
    const pr = ok ? E.previewReduce(p, q, c, s.r) : null;
    setText(addBtn, ok ? `${fq(q)} ${unit} ${dir} 추가` : `${dir} 추가`);
    setText(dumpBtn, pr ? (pr.all ? "전부 털기" : `${fq(pr.q)} ${unit} 털기`) : "털기");
    addBtn.disabled = dumpBtn.disabled = !ok;
    setText(A.entry.v, pa ? px(pa.entry) : "—");
    setText(A.liq.v, pa ? (hasLiq(pa) ? px(pa.liq) : "없음") : "—");
    setText(A.margin.v, pa ? `+${abs$(pa.margin)}` : "—");
    setText(A.lev.v, pa ? `→ ${lv(pa.qty, eq - pa.fee)}` : "—");
    const miss = pa ? shortOf(s, pa.margin) : 0;
    shortEl.hidden = !miss;
    if (miss) setText(shortEl, `⚠ 증거금 ${abs$(miss)} 모자라요`);
    put(D.net.v, pr ? usd(pr.net) : "—", pr ? cls(pr.net) : "");
    setText(D.left.v, pr ? (pr.all ? "없음" : `${fq(pr.left)} ${unit}`) : "—");
    setText(D.lev.v, pr ? `→ ${pr.all ? "0배" : lv(pr.left)}` : "—");
    setText(D.entry.v, pr ? (pr.all ? "포지션 끝" : "그대로") : "—");

    paintResv(s, px, unit);
    paintFills(s);
    if (boxes.calc.isOpen()) paintCalc(s, px, dir, unit);
    place();
  }

  return {
    paint,
    /** 시험·확인용 */
    get el() {
      return root;
    },
  };
}
