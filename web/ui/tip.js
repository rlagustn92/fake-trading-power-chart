// 큰 글씨 설명 상자 (SPEC §0.2-4): data-tip="지표 id" 또는 data-tip-text="직접 쓴 설명"인 곳에
// 마우스를 0.35초 올려 두면 뜬다. 브라우저 기본 툴팁(글씨가 작음)은 쓰지 않는다.
import { EXPLAIN } from "../indicators/explain.js";
import { h } from "./dom.js";

let box = null;
let timer = 0;
let target = null;

function content(el) {
  const id = el.dataset.tip;
  const e = id ? EXPLAIN[id] : null;
  if (e) {
    return [
      h("div.tip-name", e.name),
      e.ko ? h("div.tip-ko", e.ko) : null,
      h("div.tip-one", e.one),
      e.read ? h("div.tip-read", e.read) : null,
      el.dataset.tipFoot ? h("div.tip-read", el.dataset.tipFoot) : null,
    ];
  }
  const text = el.dataset.tipText;
  return text ? text.split("\n").map((line, i) => h(i ? "div.tip-read" : "div.tip-one", line)) : null;
}

function place(x, y) {
  const r = box.getBoundingClientRect();
  let lx = x + 16;
  let ly = y + 18;
  if (lx + r.width > innerWidth - 8) lx = Math.max(8, x - r.width - 16);
  if (ly + r.height > innerHeight - 8) ly = Math.max(8, y - r.height - 12);
  box.style.transform = `translate(${lx}px, ${ly}px)`;
}

export function hideTip() {
  clearTimeout(timer);
  target = null;
  if (box) box.hidden = true;
}

/** 같은 설명인가 (0.55.0): 범례·창은 실시간 가격마다 다시 그려져서, 마우스가 가만히 있어도 밑의 칸이 새것으로 바뀐다.
 *  그때마다 닫고 0.35초 뒤 다시 열어서 설명이 떴다 사라졌다 했다 → 설명이 같으면 새 칸을 이어받기만 한다 */
function same(a, b) {
  if (!a || !b) return false;
  return (a.dataset.tip ?? "") === (b.dataset.tip ?? "") && (a.dataset.tipText ?? "") === (b.dataset.tipText ?? "") && (a.dataset.tipFoot ?? "") === (b.dataset.tipFoot ?? "");
}

export function setupTips() {
  box = h("div.tip", { hidden: true });
  document.body.append(box);
  let lastX = 0;
  let lastY = 0;
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const el = e.target.closest?.("[data-tip],[data-tip-text]");
    if (el === target) return;
    if (el && target && !target.isConnected && same(el, target)) {
      target = el; // 다시 그려진 같은 칸: 떠 있는 설명(또는 기다리는 0.35초)을 그대로 둔다
      return;
    }
    hideTip();
    if (!el) return;
    target = el;
    timer = setTimeout(() => {
      // 기다리는 동안 다시 그려졌으면 target은 새 칸 (같은 설명) → 그 칸으로 띄운다
      const cur = target;
      if (!cur || (cur !== el && !same(cur, el))) return;
      const c = content(cur);
      if (!c) return;
      box.replaceChildren(...c.filter(Boolean));
      box.hidden = false;
      place(lastX, lastY);
    }, 350);
  });
  document.addEventListener("pointermove", (e) => {
    lastX = e.clientX;
    lastY = e.clientY;
    if (!box.hidden) place(lastX, lastY);
  });
  document.addEventListener("pointerdown", hideTip, true);
  addEventListener("blur", hideTip);
}
