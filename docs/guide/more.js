// 설명서 맨 뒤에 덧붙인 '화면에 나오는 말' 그림들이 같이 쓰는 함수. 위쪽 그림은 draw.js 그대로.
import { C, chart, walk, txt } from "./draw.js";
export * from "./draw.js";
export const W = "#ffffff";

/** 작은 점 + 글자 표시 (○ ✕ ⏱ ② ½). up = 봉 위, 아니면 봉 아래 */
export function mark(g, i, p, s, c, up, { size = 21, r = 5 } = {}) {
  const x = g.X(i), y = g.Y(p) + (up ? -11 : 11);
  return g.raw(`<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" stroke="#0f131b" stroke-width="1.5"/>` + txt(x, y + (up ? -1 : 1) * (size * 0.62 + 8), s, { c, size }));
}

/**
 * 신호 하나와 계획선. d = 종가들, at = 신호 봉, end = 끝난 봉(null = 아직), lines = [{p, c, label, solid}],
 * sig = 화살표 글자, dir = "up" · "dn", res = {s, p, c, up}
 */
export function plan(id, { d, at, end = null, lines, sig = "", dir = "up", sigC = null, sigAt = null, res = null, lo = 0, hi = 100, n = 20, h = 220, extra = null }) {
  const g = chart(id, { lo, hi, n, h });
  const to = end ?? n - 0.5;
  for (const l of lines) {
    g.level(l.p, { c: l.c ?? W, from: l.from ?? at, to: l.to ?? to, dash: !l.solid, w: l.w ?? 2 });
    if (l.label) end == null ? g.text(n - 0.7, l.p, l.label, { c: l.c ?? W, a: "end", dy: l.dy ?? 12 }) : g.text(to + 0.8, l.p, l.label, { c: l.c ?? W, a: "start", dy: l.dy ?? 0 });
  }
  g.bars(d);
  if (sig) g.arrow(at, sigAt ?? d[at], dir, { label: sig, c: sigC });
  if (res) mark(g, end, res.p, res.s, res.c, res.up);
  extra?.(g);
  return g;
}

/** ○ · ✕ · 아직: 여러 지표가 같이 쓰는 세 그림 (oxW · oxL · oxN). tp = 목표 선 이름, sig = 화살표 글자 */
export function ox({ tp = "목표", sig = "신호" } = {}) {
  const L = [{ p: 54, label: "진입", solid: true }, { p: 34, c: C.stop, label: "손절" }, { p: 84, c: C.good, label: tp }];
  const o = { at: 5, lo: -2, hi: 108, lines: L, sig, sigAt: 33, h: 230 };
  plan("oxW", { ...o, d: walk([[0, 72], [3, 42], [5, 54], [8, 50], [10, 68], [12, 63], [14, 85]], 1.5, 3), end: 14, res: { s: "○", p: 88, c: C.good, up: true } });
  plan("oxL", { ...o, d: walk([[0, 72], [3, 42], [5, 54], [8, 66], [10, 52], [13, 33]], 1.5, 3), end: 13, res: { s: "✕", p: 30, c: C.stop, up: false } });
  plan("oxN", { ...o, d: walk([[0, 72], [3, 42], [5, 54], [8, 50], [11, 62], [13, 58]], 1.5, 3), end: null });
}

/** 자: a에서 b까지 unit 한 칸씩. far칸부터 주황 */
export function ruler(g, i, a, b, unit, { far = 99, name = "칸", num = true, c = C.yel } = {}) {
  const up = b > a ? 1 : -1, x = g.X(i), k = Math.abs(b - a) / unit;
  for (let j = 0; j < k - 0.01; j++) {
    const p = a + up * j * unit, q = a + up * Math.min(k, j + 1) * unit, col = j < far ? c : C.stop;
    g.raw(`<path d="M${x} ${g.Y(p)}V${g.Y(q)}M${x - 7} ${g.Y(p)}h14M${x - 7} ${g.Y(q)}h14" stroke="${col}" stroke-width="3" fill="none"/>`);
    if (num && k >= j + 1 - 0.01) g.raw(txt(x + 13, (g.Y(p) + g.Y(q)) / 2, `${j + 1}${name}`, { a: "start", c: col, size: 15 }));
  }
  return g;
}

/** 건 돈(R) 자: 진입 아래로 1칸, 위로 여러 칸. rows = [[몇 배, 글자]] */
export function rSteps(id, rows, { h = 260, sig = "" } = {}) {
  const top = Math.max(...rows.map((x) => x[0])), g = chart(id, { lo: -1.5, hi: top + 0.45, n: 20, h });
  g.level(0, { c: W, dash: false, from: 3, to: 13 }).level(-1, { c: C.stop, from: 3, to: 13 });
  g.text(13.6, 0, "진입", { a: "start" }).text(13.6, -1, "손절", { a: "start", c: C.stop });
  for (const [k, s] of rows) g.level(k, { c: C.good, from: 3, to: 13 }).text(13.6, k, s, { a: "start", c: C.good });
  ruler(g, 1.2, 0, -1, 1, { num: false, c: C.stop }).text(0.4, -1.32, "건 돈", { c: C.stop, a: "start", size: 15 });
  ruler(g, 1.2, 0, top, 1, { num: false, c: C.good });
  const pts = [[3, 0], [5, -0.45], [6, 0.35]];
  rows.forEach(([k], j) => pts.push([7 + j * 2, k * 0.8], [8 + j * 2, k * 1.02]));
  g.bars(walk(pts.filter((p, j) => !j || p[0] > pts[j - 1][0]), 0.04, 3), { from: 3, wick: 0.12 });
  if (sig) g.text(3, -1.32, sig, { a: "start", c: C.up });
  return g;
}

/** 나간 봉의 거래량이 보통의 몇 배인지. d = 종가들, at = 나간 봉, k = 배수, box = [시작, 끝, 아래, 위] */
export function volBreak(id, { d, at, k, box, sig, grey = false, h = 250 }) {
  const n = d.length, g = chart(id, { lo: -4, hi: 112, n, h, y1: 158 }), b = g.pane(172, h - 8, 0, 2.6);
  g.box(box[0], box[1], box[2], box[3], { c: C.stop, o: 0.14 }).bars(d);
  const c = grey ? C.gray : C.up;
  g.arrow(at, box[2] - 6, "up", { label: sig, c });
  b.cols(d.map((_, i) => (i === at ? k : 0.75 + 0.35 * Math.abs(Math.sin(i * 1.7)))), { c: (v, i) => (i === at ? c : C.gray) }).level(1, { c: C.yel });
  (k > 1.4 ? b.text(at + 1, Math.min(k, 2) * 0.86, `${k}배`, { c, a: "start" }) : b.text(at, 1.75, `${k}배`, { c: W })).text(0, 2.05, "보통 거래량", { c: C.yel, a: "start", size: 14 });
  return g;
}

/** 50선과 200선 사이가 넓은지 좁은지 (ㄴ자). gap = ATR 몇 걸음 */
export function room(id, { top, say, c }) {
  const g = chart(id, { lo: 0, hi: 104, n: 20, h: 230 });
  g.line([[0, top + 5], [19, top]], { c: W, w: 3.5 }).line([[0, 62], [8, 40], [13, 31], [19, 33]], { c: C.yel, w: 3 });
  g.bars(walk([[0, 56], [4, 20], [8, 24], [12, 19], [14, 38]], 1.2, 3)).text(top > 80 ? 0 : 8.4, top + 5, "200선", { a: "start", dy: top > 80 ? 14 : 12 }).text(0.6, 8, "50선", { c: C.yel, a: "start" }).text(17, (top + 34) / 2, say, { c, size: 17 });
  g.raw(`<path d="M${g.X(18.6)} ${g.Y(36)}V${g.Y(top - 2)}M${g.X(18.2)} ${g.Y(36)}h9M${g.X(18.2)} ${g.Y(top - 2)}h9" stroke="${c}" stroke-width="3" fill="none"/>`);
  return g;
}
