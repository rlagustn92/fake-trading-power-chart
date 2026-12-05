// ✏️ 그리기 도구 막대 (SPEC §3.4): 아이콘 아래 원래 이름, 마우스를 올리면 쉬운 설명(§0.2-4)
import { h, colorPick } from "./dom.js";
import { TOOLS, DRAW_COLORS, BRUSH_WIDTHS, brushStyle } from "../drawings/layer.js";
import { confirmBox } from "./dialog.js";

const HOW = {
  trend: "시작점과 끝점을 찍으세요",
  info: "시작점과 끝점을 찍으세요",
  hline: "가격 한 곳을 찍으세요",
  hray: "시작할 곳을 찍으세요 → 오른쪽으로 쭉",
  rect: "네모의 한 모서리 → 반대쪽 모서리를 찍으세요 (다 그린 뒤엔 테두리를 누르면 선택)",
  triangle: "고점 → 저점 → 고점 → 저점 순서로 4번 찍으세요",
  fib: "움직임이 시작한 곳 → 끝난 곳 순서로 두 점을 찍으세요 (0 = 끝난 곳 · 노란 1.272·2 = 그 바깥)",
  avwap: "평균을 시작할 봉 하나를 찍으세요 (예: 급락 바닥, 실적 발표일)",
  brush: "마우스를 누른 채로 자유롭게 그리세요 (손을 떼면 끝 · 이 도구만 끌면 그려져요) · 색·두께는 옆에서",
  text: "글자를 쓸 곳을 누르세요",
};

export function createDrawbar(root, { cfg, grid, onToggle }) {
  const tool = (k, t) => h("button.dw-tool", { "data-tip": k, onclick: () => pick(k) }, h("span.dw-ico", t.icon), h("span.dw-name", t.name));
  const btns = Object.fromEntries(Object.entries(TOOLS).map(([k, t]) => [k, tool(k, t)]));
  const magnet = h(
    "button.dw-tool",
    {
      onclick: () => {
        cfg.chart.magnet = !(cfg.chart.magnet ?? true);
        cfg.save();
        paint();
      },
      "data-tip-text": "Magnet (자석)\n대충 찍어도 근처 봉들의 진짜 고점·저점에 착 붙어요\n꼭지점에서 멀면 그 봉의 시가·고가·저가·종가에 붙어요\nShift를 누르고 있으면 잠깐 꺼져요",
    },
    h("span.dw-ico", "🧲"),
    h("span.dw-name", "Magnet")
  );
  const keep = h(
    "button.dw-tool",
    {
      onclick: () => {
        cfg.chart.keep_draw_tool = !(cfg.chart.keep_draw_tool ?? true);
        cfg.save();
        paint();
      },
      "data-tip-text": "계속 그리기\n켜면: 하나를 다 그려도 도구가 그대로라 바로 다음 것을 그려요 (우클릭·Esc = 그만)\n끄면: 하나 그리면 도구가 꺼져요\n어느 쪽이든 누른 채 끌면 차트가 앞뒤로 움직여요",
    },
    h("span.dw-ico", "🔁"),
    h("span.dw-name", "계속 그리기")
  );
  const auto = h("button.dw-tool", { "data-tip": "triangle_auto", onclick: () => toggleAuto("triangle_auto") }, h("span.dw-ico", "△"), h("span.dw-name", "Auto Triangle"));
  const autoBox = h("button.dw-tool", { "data-tip": "box_auto", onclick: () => toggleAuto("box_auto") }, h("span.dw-ico", "⬚"), h("span.dw-name", "Auto Box"));
  const clear = h("button.dw-tool", { "data-tip-text": "이 종목에 그린 것 모두 지우기", onclick: () => clearAll() }, h("span.dw-ico", "🗑"), h("span.dw-name", "모두 지우기"));
  const hint = h("span.dw-hint");
  const close = h("button.dw-tool", { onclick: () => toggle(false), "data-tip-text": "도구 막대 닫기" }, h("span.dw-ico", "✕"), h("span.dw-name", "닫기"));
  // 브러시를 켜면 보이는 색·두께 (0.16.0). 고른 것은 cfg.chart.brush에 남아 다음에도 그대로 (이미 그린 선은 안 바뀐다)
  const brushBox = h("span.dw-brush", { hidden: true });
  root.replaceChildren(...Object.values(btns), brushBox, h("div.tb-sep"), magnet, keep, auto, autoBox, h("div.tb-sep"), clear, hint, h("div.grow"), close);

  function paintBrush(on) {
    brushBox.hidden = !on;
    if (!on) return;
    const st = brushStyle(cfg);
    const set = (patch) => {
      cfg.chart.brush = { ...st, ...patch };
      cfg.save();
      paint();
    };
    brushBox.replaceChildren(
      h("span.dw-colors", { "data-tip-text": "브러시 색 (지금부터 그리는 선)" }, DRAW_COLORS.map((c) => h(`button.swatch${st.color === c ? ".on" : ""}`, { style: `background:${c}`, onclick: () => set({ color: c }), "aria-label": c })), colorPick(st.color, (c) => set({ color: c }))),
      ...BRUSH_WIDTHS.map((w) => h(`button.dw-w${st.width === w ? ".on" : ""}`, { onclick: () => set({ width: w }), "data-tip-text": `브러시 두께 ${w}px` }, h("span.dw-w-line", { style: `height:${w}px;background:${st.color}` }), h("span.dw-w-num", `${w}`)))
    );
  }

  function pick(k) {
    const c = grid.current;
    if (!c) return;
    for (const o of grid.cells) if (o !== c) o.drawings.setTool(null);
    if (c.measure.on) c.measure.toggle(false); // 📏을 켠 채면 클릭이 측정으로 가서 그리기를 못 한다
    c.drawings.setTool(c.drawings.tool === k ? null : k);
  }

  function toggleAuto(id) {
    const c = grid.current;
    if (!c) return;
    const list = c.insts.map(({ uid, ...x }) => x);
    const has = list.some((x) => x.id === id);
    grid.setIndicators(has ? list.filter((x) => x.id !== id) : [...list, { id }]);
    paint();
  }

  async function clearAll() {
    const c = grid.current;
    if (!c?.drawings.count()) return;
    if (await confirmBox(`${c.info.label}에 그린 것 ${c.drawings.count()}개를 모두 지울까요?`, null, { ok: "모두 지우기", danger: true })) c.drawings.clearAll();
    paint();
  }

  function paint() {
    const c = grid.current;
    const t = c?.drawings.tool;
    for (const [k, b] of Object.entries(btns)) b.classList.toggle("on", t === k);
    paintBrush(t === "brush");
    magnet.classList.toggle("on", cfg.chart.magnet ?? true);
    keep.classList.toggle("on", cfg.chart.keep_draw_tool ?? true);
    auto.classList.toggle("on", !!c?.insts.some((x) => x.id === "triangle_auto"));
    auto.disabled = !!c?.info.line;
    autoBox.classList.toggle("on", !!c?.insts.some((x) => x.id === "box_auto"));
    autoBox.disabled = !!c?.info.line;
    clear.disabled = !c?.drawings.count();
    hint.textContent = t ? `${TOOLS[t].name}: ${HOW[t]}${t === "brush" ? "" : " · 끌면 차트 이동"} · 우클릭/Esc = 그만` : "";
    hint.dataset.tipText = hint.textContent; // 좁아서 잘려도 마우스를 올리면 다 보인다
  }

  function toggle(on = root.hidden) {
    cfg.layout.drawbar_visible = on;
    cfg.save();
    root.hidden = !on;
    if (!on) for (const c of grid.cells) c.drawings.setTool(null);
    paint();
    onToggle?.(on);
  }

  root.hidden = !cfg.layout.drawbar_visible;
  paint();
  return {
    paint,
    toggle,
    get visible() {
      return !root.hidden;
    },
    pick,
  };
}
