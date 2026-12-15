// 포지션 한 줄 (0.69.0, 사용자: "종목 몇배 갯수 마크 엔트리 브리크이븐 청산가 현재 PNL 이런식으로 한줄 추가해서 맨 위에")
// 매매하는 칸의 머리줄과 차트 사이에 끼우는 진짜 한 줄이라 봉 · 범례를 가리지 않는다 (차트 그림 복사에도 같이 나온다).
// 그만큼(약 45px) 차트가 낮아지므로 접을 수 있다 (사용자: "차트 사이즈가 작아진다구라????"): 접으면 줄이 사라져 차트가 원래 높이로 돌아오고,
// 머리줄 빈자리에 "숏 10배 −28.44 $ 열기"만 남는다. 접힘은 앱 전체에 하나로 기억 (cfg.trade.posbar_fold)
// 체결 창을 접거나 꺼도 남는다. 끄기: 💰 ⚙ "포지션 한 줄 띄우기" (cfg.trade.posbar)
// 값은 체결 창과 같은 engine.js 함수로 계산한다 → 두 곳의 숫자가 다를 수 없다. 손익만 색, 청산가는 경고색(노랑)
import { h } from "../ui/dom.js";
import { num, setText } from "../ui/format.js";
import * as E from "./engine.js";
import { cls, fq, hasLiq, levText, nameOf } from "./fillbox.js";

/** state() (fillbox.js 설명) → 한 줄에 쓸 글자들. 가격을 아직 모르면 —, 손익은 빈칸 (순수, 시험 있음) */
export function posRow(s, feeOn = true) {
  const p = s.pos;
  const c = s.price;
  const { unit } = nameOf(s.info);
  const px = (v) => num(v, s.d);
  const u = c != null ? E.netAt(p, E.marketExit(p, c, s.r), "close", s.r) : null;
  const sign = (v, d) => `${v >= 0 ? "+" : "−"}${num(Math.abs(v), d)}`;
  return {
    name: String(s.info?.label ?? ""),
    chip: `${p.side > 0 ? "▲ 롱" : "▼ 숏"} ${levText(p.lev)}`,
    qty: `${fq(p.qty)} ${unit}`,
    now: c != null ? px(c) : "—",
    entry: px(p.entry),
    be: px(E.bePrice(p, s.r, feeOn)),
    liq: hasLiq(p) ? px(p.liq) : "없음",
    pnl: u == null ? "—" : `${sign(u, 2)} $${p.margin > 0 ? ` (${sign((u / p.margin) * 100, 2)}%)` : ""}`,
    tone: cls(u ?? 0),
  };
}

const COLS = [
  ["qty", "수량", "지금 들고 있는 개수예요"],
  ["now", "지금 가격", "마지막 1분봉 가격이에요"],
  ["entry", "평단", "들어간 가격의 평균이에요"],
  ["be", "본전", "다 털었을 때 0원이 되는 가격이에요\n수수료를 넣을지는 체결 창의 '수수료 포함'을 따라요"],
  ["liq", "청산가", "이 가격에 닿으면 강제로 정리돼요"],
  ["pnl", "평가 손익 (내 돈 대비)", "지금 시장가로 다 털면 손에 쥐는 돈이에요 (수수료·미끄러짐 뺀 것)"],
];

export function createPosbar({ T, state, save = () => {} }) {
  document.head.append(h("link", { rel: "stylesheet", href: new URL("./posbar.css", import.meta.url).href }));
  const nameEl = h("b.pb-name");
  const chipEl = h("span.pb-chip");
  const V = {};
  const cols = COLS.map(([k, label, tip]) => h(`div.pb-c.pb-${k}`, { "data-tip-text": tip }, h("div.pb-l", label), (V[k] = h("div.pb-v"))));
  const setFold = (on) => {
    T.posbar_fold = on;
    save();
    paint();
  };
  const foldBtn = h("button.pb-btn.pb-fold", { onclick: () => setFold(true), "data-tip-text": "한 줄을 접어요 · 차트가 원래 크기로 돌아와요" }, h("span", "접기 "), "▴");
  const root = h("div.pb", h("div.pb-c.pb-sym", nameEl, chipEl), ...cols, foldBtn);
  // 접었을 때 머리줄에 남는 단추
  const tabChip = h("span");
  const tabPnl = h("span.pb-tp");
  const tab = h("button.pb-btn.pb-tab", { onclick: (e) => (e.stopPropagation(), setFold(false)), "data-tip-text": "포지션 한 줄 열기 (수량 · 평단 · 본전 · 청산가)" }, tabChip, tabPnl, h("span.pb-open", "열기 ▾"));
  // 단추가 포커스를 갖지 않게: 누른 뒤 Space(리플레이 재생)를 치면 또 눌린다 (체결 창과 같은 까닭)
  for (const b of [foldBtn, tab]) b.addEventListener("mousedown", (e) => e.preventDefault());
  const off = (el) => el.parentNode && el.remove();

  function paint() {
    const s = state();
    const body = s.cell?.root?.querySelector?.(".cell-body");
    if (T.posbar === false || !s.pos || !body) return void (off(root), off(tab));
    const x = posRow(s, T.fillbox_be_fee !== false);
    const head = s.cell.root.querySelector(".cell-head");
    if (T.posbar_fold && head) {
      off(root);
      const price = head.querySelector(".ch-price");
      if (tab.parentNode !== head) head.insertBefore(tab, price);
      setText(tabChip, x.chip);
      setText(tabPnl, x.pnl);
      if (tabPnl.className !== `pb-tp ${x.tone}`) tabPnl.className = `pb-tp ${x.tone}`;
      return;
    }
    off(tab);
    if (root.nextSibling !== body) body.before(root);
    setText(nameEl, x.name);
    setText(chipEl, x.chip);
    for (const [k] of COLS) setText(V[k], x[k]);
    const tone = `pb-v ${x.tone}`;
    if (V.pnl.className !== tone) V.pnl.className = tone;
  }
  return { el: root, tab, paint };
}
