// 🧾 체결 창 (0.67.0, docs/회의/2026-12-14_1700_체결창.md): 포지션이 있을 때만 매매하는 칸 위에 떠 있는 작은 창.
// - 체결마다 몇 개를 얼마에 샀는지 (최근 8개), 지금 가격 · 평가 손익
// - 개수 또는 금액을 넣고 털기 · 더 사기 (시장가만. 💰 창의 closePart · enter와 같은 길 → 미끄러짐·수수료 같음)
// - 가격 칸: 기본은 지금 가격을 따라감. 고치면 그 가격으로 고정해서 "그 가격에서라면"으로 미리보기 · 거꾸로 계산 (실제 체결은 늘 지금 가격)
// - 목표 평단 · 목표 손익으로 몇 개를 더 사거나 털어야 하나 (E.qtyForAvg · E.qtyForPnl)
// - 🐋 창처럼 제목줄을 끌어 옮기고 자리를 기억(cfg.trade.fillbox_pos, 앱 전체에 하나), 제목을 두 번 누르면 제자리(왼쪽 위). ─ 접기
// 색: 손익만 빨강(이익)·파랑(손실). 방향은 ▲ 롱 / ▼ 숏으로 색 없이
import { h } from "../ui/dom.js";
import { num, signed } from "../ui/format.js";
import * as E from "./engine.js";

const SHOW = 8; // 체결 줄은 최근 8개만 (더 있으면 "앞의 n개 더 보기")
const WHY_KO = { tp: "익절", sl: "손절", liq: "청산", end: "끝냄", live: "실시간 끝" };
const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";

const usd = (n) => `${n >= 0 ? "+" : "−"}$${num(Math.abs(n), 2)}`;
const cls = (n) => (n > 0 ? "up" : n < 0 ? "down" : "");
const qtyText = (q) => `${Number((+q).toFixed(3)).toLocaleString("en-US", { maximumFractionDigits: 3 })}개`;
const parseNum = (s) => parseFloat(String(s ?? "").replace(/[,$\s]/g, "").replace(/^\+/, "").replace(/^−/, "-"));
const floor3 = (q) => Math.floor(q * 1000 + 1e-6) / 1000;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

/**
 * state() → {pos, cell(매매하는 칸|null), price(지금 가격|null), d(소수 자리), tick, r(E.rules), room(새로 넣을 수 있는 돈)}
 * reduce(q) = 💰 closePart(q) (전부면 closeNow) · add(q) = 💰 enter(같은 방향, {qty: q})
 */
export function createFillbox({ T, save, toast, state, reduce, add }) {
  document.head.append(h("link", { rel: "stylesheet", href: new URL("./fillbox.css", import.meta.url).href }));

  let src = "qty"; // 마지막으로 고친 칸: "qty" = 개수, "usd" = 금액
  let pxFixed = null; // 사용자가 고친 가격 (null = 지금 가격을 따라감)
  let showAll = false;
  let cell = null;
  let autoTop = 6; // 기본 자리 (왼쪽 위, 범례 아래) — 붙을 때 한 번 잰다
  let listKey = "";
  let dragging = false;
  let lastPos = null;

  const field = (o = {}) => h("input.fb-in", { type: "text", inputMode: "decimal", spellcheck: false, autocomplete: "off", ...o });

  // ── 제목줄 ──
  const titleEl = h("span.fb-title");
  const titlePnl = h("b.fb-tpnl");
  const foldBtn = h("button.fb-icon", { onclick: () => setFold(!T.fillbox_fold) });
  const top = h("div.fb-top", { "data-tip-text": "끌어서 옮기기 · 두 번 누르면 제자리 (왼쪽 위)" }, titleEl, titlePnl, h("span.fb-grow"), foldBtn);

  // ── 체결 목록 · 지금 ──
  const moreBtn = h("button.fb-more", { onclick: () => ((showAll = !showAll), (listKey = ""), paint()) });
  const listEl = h("div.fb-fills");
  const nowEl = h("div.fb-now");

  // ── 개수 · 금액 · 가격 ──
  const qtyIn = field({ placeholder: "0" });
  const usdIn = field({ placeholder: "0" });
  const pxIn = field();
  const pxNowBtn = h("button.fb-btn.small", { onclick: () => ((pxFixed = null), paint()), "data-tip-text": "가격 칸을 다시 지금 가격에 맞춰요 (따라 움직여요)" }, "지금");
  const pxTag = h("span.fb-dim");
  qtyIn.addEventListener("input", () => ((src = "qty"), paint()));
  usdIn.addEventListener("input", () => ((src = "usd"), paint()));
  pxIn.addEventListener("input", () => {
    const v = parseNum(pxIn.value);
    pxFixed = v > 0 ? v : null;
    paint();
  });
  const pctBtns = [
    [0.25, "25%"],
    [0.5, "50%"],
    [1, "전부"],
  ].map(([f, label]) => h("button.fb-btn", { onclick: () => pickPart(f), "data-tip-text": f === 1 ? "들고 있는 개수 전부를 개수 칸에 넣어요" : `들고 있는 개수의 ${f * 100}%를 개수 칸에 넣어요` }, label));
  const dumpBtn = h("button.fb-btn.fb-dump", { onclick: () => act("reduce"), "data-tip-text": "넣은 개수만큼 지금 가격(시장가)으로 정리해요\n들고 있는 개수 전부면 포지션을 끝내요" }, "털기");
  const addBtn = h("button.fb-btn.fb-add", { onclick: () => act("add"), "data-tip-text": "넣은 개수만큼 지금 가격(시장가)으로 더 사요 (같은 방향 · 지금 배율)\n평단이 바뀌어요" }, "더 사기");
  const realEl = h("div.fb-real", "실제로는 지금 가격으로 체결돼요");
  const pvDump = h("div.fb-pv");
  const pvAdd = h("div.fb-pv");

  // ── 목표로 거꾸로 계산 ──
  const avgIn = field();
  const pnlIn = field({ placeholder: "+100" });
  // 결과 줄: 단추(누르면 그 개수를 개수 칸에) 또는 안내 글. 재생 중에도 눌리게 요소는 한 번만 만들고 글자만 바꾼다
  const goalLine = () => {
    const pick = h("button.fb-pick", { "data-tip-text": "이 개수를 개수 칸에 넣어요" });
    const msg = h("span.fb-dim");
    const tail = h("span");
    const el = h("div.fb-res", pick, msg, tail);
    pick.addEventListener("click", () => setQty(+pick.dataset.q));
    return {
      el,
      set(res) {
        el.hidden = !res.text;
        pick.hidden = !res.q;
        msg.hidden = !!res.q;
        if (res.q) {
          pick.dataset.q = String(res.q);
          if (pick.textContent !== res.text) pick.textContent = res.text;
        } else msg.textContent = res.text ?? "";
        tail.textContent = res.tail ?? "";
        tail.className = res.tailCls ?? "";
      },
    };
  };
  const avgLine = goalLine();
  const pnlLine = goalLine();
  const avgRes = avgLine.el;
  const pnlRes = pnlLine.el;
  avgIn.addEventListener("input", () => paint());
  pnlIn.addEventListener("input", () => paint());

  for (const el of [qtyIn, usdIn, pxIn, avgIn, pnlIn])
    el.addEventListener("keydown", (e) => {
      e.stopPropagation(); // 숫자를 칠 때 차트 단축키(B·S·X 매매 등)가 먹지 않게
      if (e.key === "Enter") el.blur();
    });

  const body = h(
    "div.fb-body",
    moreBtn,
    listEl,
    nowEl,
    h("div.fb-sep"),
    h("div.fb-row", h("span.fb-lab", "개수"), qtyIn, h("span.fb-lab", "또는 $"), usdIn),
    h("div.fb-note", "금액은 포지션 크기예요 (증거금 아님)"),
    h("div.fb-row", h("span.fb-lab", "가격"), pxIn, pxTag, pxNowBtn),
    h("div.fb-row.fb-btns", ...pctBtns),
    h("div.fb-row.fb-btns", dumpBtn, addBtn),
    realEl,
    pvDump,
    pvAdd,
    h("div.fb-cap", "목표로 거꾸로 계산"),
    h("div.fb-row", h("span.fb-lab", "평단"), avgIn, h("span.fb-lab", "만들려면")),
    avgRes,
    h("div.fb-row", h("span.fb-lab", "손익 $"), pnlIn, h("span.fb-lab", "확정하려면")),
    pnlRes
  );
  const root = h("div.fb-box", { hidden: true }, top, body);
  // 창 위의 마우스·휠·키가 아래 차트로 가지 않게
  for (const ev of ["pointerdown", "mousedown", "wheel", "dblclick", "contextmenu", "keydown"]) root.addEventListener(ev, (e) => e.stopPropagation());

  // ── 자리 (🐋 창과 같은 방식, 기억은 왼쪽 위 기준 {l, t}) ──
  function attach(c) {
    const box = c?.root?.querySelector?.(".cell-body");
    if (!box) return false;
    if (root.parentNode !== box) {
      box.append(root);
      measureAuto(box);
      lastPos = null;
    }
    return true;
  }
  /**
   * 기본 자리: 왼쪽 위, 범례(종목·지표 글자) 바로 아래. 붙을 때·제자리로 돌릴 때 처음부터 재고, 그 뒤로는 범례가 길어질 때만 내려간다
   * (짧아질 때 따라 올라가면 마우스를 움직일 때마다 창이 뛴다). 붙을 때 범례가 아직 비어 있을 수 있어서 그리기마다 다시 본다
   */
  function measureAuto(box, reset = true) {
    const lg = box.querySelector(":scope > .legend");
    const want = lg && lg.offsetHeight ? Math.round(lg.offsetTop + lg.offsetHeight + 6) : 6;
    autoTop = reset ? want : Math.max(autoTop, want);
  }
  function place(force) {
    const box = root.parentNode;
    if (!box || (dragging && !force)) return;
    const bw = box.clientWidth;
    const bh = box.clientHeight;
    const w = root.offsetWidth || 360;
    const P = T.fillbox_pos;
    if (!P) measureAuto(box, false);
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
    const box = root.parentNode;
    if (!box) return;
    e.preventDefault();
    try {
      top.setPointerCapture(e.pointerId);
    } catch {
      /* 없어도 움직임은 온다 */
    }
    dragging = true;
    root.classList.add("moving");
    const bw = box.clientWidth;
    const bh = box.clientHeight;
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

  // ── 입력 읽기 ──
  /** 미리보기·거꾸로 계산에 쓰는 가격 (가격 칸) */
  const pricePx = (s) => pxFixed ?? s.price;
  /** 개수 칸·금액 칸 중 마지막으로 고친 것 → 개수 (0.001 단위로 내림) */
  function qtyNow(s) {
    const P = pricePx(s);
    if (src === "usd") return E.qtyFromUsd(parseNum(usdIn.value), P);
    const q = parseNum(qtyIn.value);
    return q > 0 ? floor3(q) : 0;
  }

  function pickPart(f) {
    const s = state();
    if (!s.pos) return;
    src = "qty";
    qtyIn.value = String(f >= 1 ? s.pos.qty : floor3(s.pos.qty * f));
    paint();
  }

  function act(kind) {
    const s = state();
    if (!s.pos) return;
    const q = qtyNow(s);
    if (!(q >= 0.001)) return toast(kind === "reduce" ? "털 개수(또는 금액)를 넣어 주세요" : "더 살 개수(또는 금액)를 넣어 주세요");
    if (kind === "reduce") reduce(Math.min(q, s.pos.qty));
    else add(q);
    qtyIn.value = "";
    usdIn.value = "";
    src = "qty";
    paint();
  }

  // ── 그리기 ──
  const timeText = (t, withDay) => {
    if (t == null) return "";
    const d = new Date(t * 1000);
    const p = (n) => String(n).padStart(2, "0");
    return `${withDay ? `${d.getMonth() + 1}/${d.getDate()} ` : ""}${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const dayOf = (t) => (t == null ? "" : new Date(t * 1000).toDateString());

  function paintList(s) {
    const all = E.fillsOf(s.pos);
    const key = `${all.length}|${all[all.length - 1]?.t}|${all[all.length - 1]?.qty}|${s.d}|${showAll}`;
    if (key === listKey) return;
    listKey = key;
    const hidden = showAll ? 0 : Math.max(0, all.length - SHOW);
    moreBtn.hidden = all.length <= SHOW;
    moreBtn.textContent = showAll ? "최근 8개만 보기" : `앞의 ${hidden}개 더 보기`;
    const days = new Set(all.map((f) => dayOf(f.t)));
    const withDay = days.size > 1;
    listEl.replaceChildren(
      ...all.slice(hidden).map((f, k) => {
        const i = hidden + k;
        const why = f.kind === "정리" ? WHY_KO[f.why] : "";
        return h(
          `div.fb-fill.${f.kind === "정리" ? "out" : "in"}`,
          h("span.fb-no", CIRCLED[i] ?? `${i + 1}.`),
          h("span.fb-kind", f.old ? `${f.kind} (${f.kind === "정리" ? "평균" : "평단"}으로)` : why ? `${f.kind}·${why}` : f.kind),
          h("span.fb-q", qtyText(f.qty)),
          h("span.fb-px", `@ ${num(f.px, s.d)}`),
          f.net != null ? h(`b.fb-net.${cls(f.net)}`, usd(f.net)) : h("span.fb-net"),
          h("span.fb-t", timeText(f.t, withDay))
        );
      })
    );
  }

  function paint() {
    const s = state();
    const p = s.pos;
    const show = T.fillbox !== false && !!p && !!s.cell;
    if (!show) {
      root.hidden = true;
      if (!p) {
        // 포지션이 끝나면 넣던 값은 지운다 (다음 포지션에 남지 않게)
        if (qtyIn.value || usdIn.value || avgIn.value || pnlIn.value || pxFixed != null) {
          qtyIn.value = usdIn.value = avgIn.value = pnlIn.value = "";
          pxFixed = null;
          src = "qty";
        }
        showAll = false;
        listKey = "";
      }
      return;
    }
    if (s.cell !== cell || !root.isConnected) {
      cell = s.cell;
      if (!attach(cell)) return void (root.hidden = true);
    }
    root.hidden = false;
    const fold = !!T.fillbox_fold;
    root.classList.toggle("folded", fold);
    body.hidden = fold;
    const px = (v) => num(v, s.d);
    const c = s.price;
    const u = c != null ? E.netAt(p, E.marketExit(p, c, s.r), "close", s.r) : null;
    // 제목: 방향 · 배율 · 개수 · 평단 (접으면 평가 손익까지)
    titleEl.textContent = `${p.side > 0 ? "▲ 롱" : "▼ 숏"} ${Number((p.lev ?? 1).toFixed(2))}배 · ${qtyText(p.qty)} · 평단 ${px(p.entry)}`;
    titlePnl.hidden = !fold || u == null;
    titlePnl.textContent = u != null ? usd(u) : "";
    titlePnl.className = `fb-tpnl ${cls(u)}`;
    foldBtn.textContent = fold ? "＋" : "─";
    foldBtn.dataset.tipText = fold ? "펼치기" : "접기 (제목줄만 남겨요)";
    if (fold) return place();

    paintList(s);
    nowEl.replaceChildren(c != null ? `지금 ${px(c)} · 평가 ` : "가격 기다리는 중", c != null ? h(`b.${cls(u)}`, `${usd(u)} (${signed((u / p.margin) * 100, 2)}%)`) : "");
    // 가격 칸: 따라가는 중이면 지금 가격, 고정이면 그대로
    const P = pricePx(s);
    if (document.activeElement !== pxIn) pxIn.value = P != null ? px(P).replace(/,/g, "") : "";
    const following = pxFixed == null;
    pxTag.textContent = following ? "(지금 가격)" : "";
    pxNowBtn.hidden = following;
    realEl.hidden = following || c == null || Math.abs(P - c) < s.tick / 2;
    // 개수 ↔ 금액: 마지막으로 고친 칸을 기준으로 다른 칸을 가격 칸 기준으로 채운다
    const q = qtyNow(s);
    if (src === "qty" && document.activeElement !== usdIn) usdIn.value = q > 0 && P > 0 ? num(E.usdFromQty(q, P), 2) : "";
    if (src === "usd" && document.activeElement !== qtyIn) qtyIn.value = q > 0 ? String(q) : "";
    avgIn.placeholder = px(p.entry).replace(/,/g, "");
    for (const b of [dumpBtn, addBtn]) b.disabled = !(q >= 0.001);
    // 미리보기 (가격 칸 기준)
    const roomMargin = s.room / (1 + p.lev * s.r.taker); // 💰 창과 같은 식: 증거금 + 들어갈 때 수수료까지
    const short = (need) => (need > roomMargin + 0.005 ? ` · ⚠ 증거금 $${num(need - Math.max(0, roomMargin), 2)} 모자라요` : "");
    if (q >= 0.001 && P > 0) {
      const pr = E.previewReduce(p, q, P, s.r);
      pvDump.replaceChildren(h("span.fb-lab", pr.all ? "전부 털면: " : "털면: "), "확정 ", h(`b.${cls(pr.net)}`, usd(pr.net)), pr.all ? " · 포지션 끝" : ` · 남는 ${qtyText(pr.left)} · 평단 그대로 ${px(pr.entry)}`);
      const pa = E.previewAdd(p, q, P, s.r, s.tick);
      // 1배 롱은 청산가가 0 근처의 아주 작은 수로 나올 때가 있다 (소수 계산 찌꺼기) → "없음"
      const liq = pa?.liq != null && pa.liq > pa.entry * 1e-6 ? px(pa.liq) : "없음";
      pvAdd.replaceChildren(h("span.fb-lab", "더 사면: "), pa ? `새 평단 ${px(pa.entry)} · 청산가 ${liq} · 증거금 +$${num(pa.margin, 2)}${short(pa.margin)}` : "개수가 너무 작아요");
    } else {
      pvDump.replaceChildren(h("span.fb-dim", "개수나 금액을 넣으면 털 때 · 더 살 때를 미리 보여 줘요"));
      pvAdd.replaceChildren();
    }
    // 목표로 거꾸로 계산 (가격 칸 기준)
    const target = parseNum(avgIn.value);
    let avg = {};
    if (target > 0 && P > 0) {
      const g = E.qtyForAvg(p, target, P, s.r, s.tick);
      if (g.q) {
        const pa = E.previewAdd(p, g.q, P, s.r, s.tick);
        avg = { q: g.q, text: `→ 이 가격에서 ${qtyText(g.q)} 더 사기`, tail: pa ? short(pa.margin) : "", tailCls: "fb-warn" };
      } else avg = { text: g.why === "same" ? "이미 그 평단이에요" : "이 가격으로는 그 평단을 못 만들어요" };
    }
    avgLine.set(avg);
    const want = parseNum(pnlIn.value);
    let pn = {};
    if (Number.isFinite(want) && want !== 0 && P > 0) {
      const g = E.qtyForPnl(p, want, P, s.r);
      if (g.q) pn = { q: g.q, text: `→ 이 가격에서 ${qtyText(g.q)} 털기`, tail: ` · 확정 ${usd(g.net)}`, tailCls: cls(g.net) };
      else if (g.why === "loss") pn = { text: "이 가격에서는 털수록 손실이에요" };
      else if (g.why === "gain") pn = { text: "이 가격에서는 털수록 이익이에요" };
      else if (g.why === "over") pn = { text: `전부 털어도 ${usd(g.max)}` };
    }
    pnlLine.set(pn);
    place();
  }

  function setQty(q) {
    if (!(q > 0)) return;
    src = "qty";
    qtyIn.value = String(q);
    paint();
  }

  return {
    paint,
    /** 시험·확인용 */
    get el() {
      return root;
    },
  };
}
