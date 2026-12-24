// 쉬운 설명서 그림 공통 함수 (SVG만). 봉 · 선 · 구름 · 상자 · 화살표 · 글자 · 위아래 뒤집기.
// 그림의 봉은 모양을 알려 주려고 만든 가짜 봉이다. 숏 그림은 롱 그림을 위아래로 뒤집어 그린다 (both).
export const C = { up: "#ff5a52", dn: "#4d8dff", good: "#4cd5a0", bad: "#ff6fae", stop: "#ffb45c", ink: "#e8eaed", gray: "#8b94a3", cloud: "#cfd6e2", yel: "#ffd84d", vio: "#c77dff", cyan: "#3fd0e0" };
const FONT = "'Noto Sans KR','Malgun Gothic',system-ui,sans-serif";
const r1 = (v) => Math.round(v * 10) / 10;

/** 꺾이는 점만 주면 그 사이를 봉처럼 삐뚤빼뚤 이어 준다. walk([[-20, 90], [0, 100], [10, 130]], 흔들림) */
export function walk(pts, noise = 0, seed = 7) {
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280 - 0.5) * 2;
  const out = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const [a, p] = pts[k], [b, q] = pts[k + 1];
    for (let i = a; i < b; i++) out.push(p + ((q - p) * (i - a)) / (b - a) + (i === a ? 0 : rnd() * noise));
  }
  out.push(pts.at(-1)[1]);
  out.from = pts[0][0]; // 첫 값의 칸 번호 (0보다 작으면 화면 밖 = 이평선 준비용)
  return out;
}
const same = (d, v) => ((v.from = d.from ?? 0), v);
export const sma = (d, n) => same(d, d.map((_, i) => (i < n - 1 ? null : d.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n)));
export const ema = (d, n) => { let e = d[0]; return same(d, d.map((v) => (e += (v - e) * (2 / (n + 1))))); };
export const map = (d, f) => same(d, d.map((v, i) => (v == null ? null : f(v, i))));
export const sd = (d, n) => { const m = sma(d, n); return same(d, d.map((_, i) => (i < n - 1 ? null : Math.sqrt(d.slice(i - n + 1, i + 1).reduce((a, b) => a + (b - m[i]) ** 2, 0) / n)))); };
export const rsi = (d, n) => { let u = 0, w = 0; return same(d, d.map((v, i) => { if (!i) return null; const x = v - d[i - 1]; const k = i < n ? 1 / i : 1 / n; u += (Math.max(x, 0) - u) * k; w += (Math.max(-x, 0) - w) * k; return i < 3 ? null : w ? 100 - 100 / (1 + u / w) : 100; })); };

/** 그림판. lo ~ hi = 가격 범위, n = 봉 칸 수, flip = 위아래 뒤집기 */
export function chart(id, { lo = 0, hi = 100, n = 30, w = 400, h = 280, flip = false, y0 = 14, y1 = null, x0 = 10, x1 = null } = {}) {
  const svg = typeof id === "string" ? document.getElementById(id) : id;
  y1 ??= h - 14;
  x1 ??= w - 10;
  if (!svg.getAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  const step = (x1 - x0) / n;
  const X = (i) => r1(x0 + (i + 0.5) * step);
  const Y = (p) => r1(y1 - (((flip ? lo + hi - p : p) - lo) / (hi - lo)) * (y1 - y0));
  const add = (s) => (svg.insertAdjacentHTML("beforeend", s), me);
  const pts = (d) => (Array.isArray(d[0]) ? d : d.map((v, i) => [i + (d.from ?? 0), v])).filter(([i, v]) => v != null && i >= -0.5 && i <= n - 0.5);
  const me = {
    svg, X, Y, step, flip, n, lo, hi,
    /** 봉. 값 하나 = 종가(시가는 앞 봉 종가), [시, 고, 저, 종] = 그대로 */
    bars(d, { o = 1, up = C.up, dn = C.dn, wick = (hi - lo) * 0.022, wide = 0.68, from = d.from ?? 0, hollow = false } = {}) {
      let s = "";
      d.forEach((v, k) => {
        const i = k + from;
        if (v == null || i < 0 || i > n - 1) return;
        let [op, hh, ll, cl] = Array.isArray(v) ? v : [k ? (Array.isArray(d[k - 1]) ? d[k - 1][3] : d[k - 1]) : v - (hi - lo) * 0.03, null, null, v];
        hh ??= Math.max(op, cl) + wick * (0.5 + ((k * 7) % 5) / 5);
        ll ??= Math.min(op, cl) - wick * (0.5 + ((k * 3) % 5) / 5);
        const c = (cl >= op) !== flip ? up : dn;
        const t = Math.min(Y(op), Y(cl)), b = Math.max(2, Math.abs(Y(op) - Y(cl)));
        s += `<path d="M${X(i)} ${Y(hh)}V${Y(ll)}" stroke="${c}" stroke-width="${Math.min(2, step * 0.25)}"/><rect x="${r1(X(i) - (step * wide) / 2)}" y="${t}" width="${r1(step * wide)}" height="${r1(b)}" fill="${hollow ? "#0f131b" : c}" stroke="${c}"/>`;
      });
      return add(`<g opacity="${o}">${s}</g>`);
    },
    line(d, { c = C.yel, w: lw = 2.5, dash = "", o = 1, stair = false } = {}) {
      const p = pts(d);
      if (!p.length) return me;
      const path = p.map(([i, v], k) => (k ? (stair ? `H${X(i)}V${Y(v)}` : `L${X(i)} ${Y(v)}`) : `M${X(i)} ${Y(v)}`)).join("");
      return add(`<path d="${path}" fill="none" stroke="${c}" stroke-width="${lw}" stroke-linejoin="round" stroke-linecap="round" opacity="${o}"${dash ? ` stroke-dasharray="${dash === true ? "6 5" : dash}"` : ""}/>`);
    },
    /** 두 선 사이 칠하기 (구름 · 띠) */
    fill(a, b, { c = "#ffffff", o = 0.14, edge = null } = {}) {
      const p = pts(a), q = pts(b);
      add(`<path d="M${p.map(([i, v]) => `${X(i)} ${Y(v)}`).join("L")}L${q.reverse().map(([i, v]) => `${X(i)} ${Y(v)}`).join("L")}Z" fill="${c}" fill-opacity="${o}"/>`);
      return edge ? me.line(a, { c: edge, w: 1.5 }).line(b, { c: edge, w: 1.5 }) : me;
    },
    box(i1, i2, p1, p2, { c = C.good, o = 0.2, line = true } = {}) {
      const a = Math.min(Y(p1), Y(p2)), x = X(i1) - step / 2;
      return add(`<rect x="${r1(x)}" y="${a}" width="${r1(X(i2) + step / 2 - x)}" height="${r1(Math.abs(Y(p1) - Y(p2)))}" rx="3" fill="${c}" fill-opacity="${o}"${line ? ` stroke="${c}"` : ""}/>`);
    },
    /** 가로 선 + 글자. on: "start" · "middle" · "end" = 글자 자리, dy = 선에서 위로(+) · 아래로(−) */
    level(p, { c = C.good, from = -0.5, to = n - 0.5, dash = true, w: lw = 2, label = "", on = "end", dy = 13 } = {}) {
      add(`<path d="M${X(from)} ${Y(p)}H${X(to)}" stroke="${c}" stroke-width="${lw}"${dash ? ' stroke-dasharray="6 5"' : ""}/>`);
      return label ? me.text(on === "end" ? to : on === "start" ? from : (from + to) / 2, p, label, { c, a: on, dy }) : me;
    },
    /** 신호 화살표: "up" = 봉 아래에서 위로, "dn" = 봉 위에서 아래로 (뒤집으면 서로 바뀐다) */
    arrow(i, p, dir = "up", { c = null, label = "", size = 9 } = {}) {
      const up = (dir === "up") !== flip, x = X(i), s = up ? 1 : -1, y = Y(p) + s * 8;
      c ??= up ? C.up : C.dn;
      add(`<path d="M${x} ${y}l${size} ${s * size * 1.25}h${-size * 0.55}v${s * size * 1.1}h${-size * 0.9}v${-s * size * 1.1}h${-size * 0.55}Z" fill="${c}" stroke="#0f131b"/>`);
      return label ? add(txt(x, y + s * (size * 2.4 + 11), label, { c, a: "middle" })) : me;
    },
    /** 손가락처럼 가리키는 화살 (i1,p1) → (i2,p2) */
    point(i1, p1, i2, p2, { c = "#fff", w: lw = 2.5 } = {}) {
      const x = X(i1), y = Y(p1), X2 = X(i2), Y2 = Y(p2), a = Math.atan2(Y2 - y, X2 - x), k = (d) => `L${r1(X2 - 10 * Math.cos(a + d))} ${r1(Y2 - 10 * Math.sin(a + d))}`;
      return add(`<path d="M${x} ${y}L${X2} ${Y2}M${X2} ${Y2}${k(0.5)}M${X2} ${Y2}${k(-0.5)}" stroke="${c}" stroke-width="${lw}" stroke-linecap="round" fill="none"/>`);
    },
    ring(i, p, r = 15, { c = "#fff", w: lw = 2.5 } = {}) {
      return add(`<circle cx="${X(i)}" cy="${Y(p)}" r="${r}" fill="none" stroke="${c}" stroke-width="${lw}"/>`);
    },
    dot(i, p, { c = C.yel, r = 5 } = {}) {
      return add(`<circle cx="${X(i)}" cy="${Y(p)}" r="${r}" fill="${c}" stroke="#0f131b" stroke-width="1.5"/>`);
    },
    /** 글자. dy = 위로 몇 칸(뒤집으면 아래로) */
    text(i, p, s, { c = C.ink, a = "middle", dy = 0, size = 16 } = {}) {
      return add(txt(X(i), Y(p) - (flip ? -dy : dy), s, { c, a, size }));
    },
    /** 막대 (거래량 · MACD). 0에서 값까지. 뒤집기 판이면 값도 거울 */
    cols(d, { c = C.gray, base = 0, o = 1, wide = 0.68, from = d.from ?? 0 } = {}) {
      return add(d.map((v, k) => { const i = k + from; if (v == null || i < 0 || i > n - 1) return ""; const a = Y(base), b = Y(v); return `<rect x="${r1(X(i) - (step * wide) / 2)}" y="${Math.min(a, b)}" width="${r1(step * wide)}" height="${Math.max(1.5, r1(Math.abs(a - b)))}" fill="${typeof c === "function" ? c(v, k, d) : c}" opacity="${o}"/>`; }).join(""));
    },
    /** 옆으로 누운 막대 (매물대). side "right" = 오른쪽 벽에서 왼쪽으로 */
    hbar(p1, p2, len, { c = C.gray, o = 0.6, side = "right", from = null } = {}) {
      const a = Math.min(Y(p1), Y(p2)), x = side === "right" ? (from ?? x1) - len : from ?? x0;
      return add(`<rect x="${r1(x)}" y="${r1(a + 0.5)}" width="${r1(len)}" height="${r1(Math.max(1, Math.abs(Y(p1) - Y(p2)) - 1))}" fill="${c}" opacity="${o}"/>`);
    },
    /** 세로로 나눈 아래 창 (같은 가로 칸을 쓴다) */
    pane(a, b, l, h2, { line = true, flip: f = flip } = {}) {
      if (line) add(`<path d="M0 ${a - 8}H${w}" stroke="#2b3342"/>`);
      return chart(svg, { lo: l, hi: h2, n, w, h, flip: f, y0: a, y1: b, x0, x1 });
    },
    /** 쌓는 벽돌 (삼선전환 · 렌코). breaks() · bricks()가 만든 목록 */
    blocks(list) {
      return add(list.map((b) => { const x = X(b.i) - step / 2; return `<rect x="${r1(x)}" y="${Math.min(Y(b.lo), Y(b.hi))}" width="${r1(X(b.to) + step / 2 - x)}" height="${r1(Math.max(3, Math.abs(Y(b.lo) - Y(b.hi))))}" fill="${(b.d > 0) !== flip ? C.up : C.dn}" stroke="#0f131b"/>`; }).join(""));
    },
    /** 카기 선. kagi()가 만든 조각 목록: 굵은 선 = 상승, 가는 선 = 하락 */
    kagi(list) {
      for (const s of list) me.line(s.pts, { c: s.thick !== flip ? C.up : C.dn, w: s.thick !== flip ? 7 : 2 });
      return me;
    },
    raw: add,
  };
  return me;
}
/** 화면 자리(px)에 글자. 검은 테두리가 있어서 봉 위에서도 읽힌다 */
export const txt = (x, y, s, { c = C.ink, a = "middle", size = 16 } = {}) =>
  `<text x="${r1(x)}" y="${r1(y)}" fill="${c}" font-size="${size}" font-weight="700" font-family="${FONT}" text-anchor="${a}" dominant-baseline="central" stroke="#0f131b" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${s}</text>`;

/** 롱 그림과 숏 그림을 한 번에: f(그림판, t, 숏인가). t("롱 글자", "숏 글자")는 맞는 쪽을 고른다 */
export function both(opt, f, ids = ["gL", "gS"]) {
  ids.forEach((id, k) => f(chart(id, { ...opt, flip: !!k }), (l, s) => (k ? s : l), !!k));
}
/** 봉 하나를 크게 (캔들 모양 설명). 화면 자리: x 가운데, y는 [시, 고, 저, 종]의 px */
export const candle = (x, wd, [o, h, l, c], color) => `<path d="M${x} ${h}V${l}" stroke="${color}" stroke-width="3"/><rect x="${x - wd / 2}" y="${Math.min(o, c)}" width="${wd}" height="${Math.max(3, Math.abs(o - c))}" rx="2" fill="${color}"/>`;

// ── 여러 설명서가 같이 쓰는 그림 ──
/** 이평선 눌림: 선 위에서 놀다가 선까지 내려와 튕긴다 (숏은 거울). ma(d) = 선 계산 */
export function pullback({ ma, c = C.yel, name = "선", labels = {} }) {
  let d, v = 123;
  for (let k = 0; k < 6; k++) (d = walk([[-24, 62], [0, 84], [8, 124], [11, 118], [15, 146], [22, v], [24, v + 7], [29, 160]], 2.4, 5)), (v = ma(d)[46]); // 바닥이 선에 딱 닿게
  both({ lo: 66, hi: 172, n: 32 }, (g, t) => {
    const m = ma(d);
    const low = m[22 + 24];
    g.line(m, { c }).bars(d).ring(22, low, 17);
    g.level(low - 13, { c: C.stop, from: 19, label: "손절", dy: -13 });
    g.text(22, low - 13, t(labels.long ?? "여기서 롱", labels.short ?? "여기서 숏"), { dy: -13, a: "end" });
    g.text(1, m[25], name, { c, dy: -18, a: "start" });
  });
}
/** 쉬는 때: 선을 자꾸 넘나든다 */
export function chop(id, { ma, c = C.yel, name = "선", say = "선을 자꾸 넘나들면 쉬기" }) {
  const d = walk([[-24, 104], [0, 98], [4, 108], [8, 94], [12, 107], [16, 93], [20, 106], [24, 95], [28, 106], [31, 97]], 2, 3);
  const g = chart(id, { lo: 70, hi: 126, n: 32 });
  g.line(ma(d), { c }).bars(d).text(15.5, 120, say).text(1, 78, name, { c, a: "start" });
}

/** 삼선전환: 새 고점 · 새 저점으로 끝난 날만 한 줄. 색이 바뀌려면 앞의 세 줄을 넘어야 한다 */
export function breaks(c, k = 3) {
  const B = [];
  c.forEach((v, i) => {
    const w = B.slice(-k), L = B.at(-1), a = L ? 0 : v - c[0];
    const hi = Math.max(...w.map((b) => b.hi)), lo = Math.min(...w.map((b) => b.lo));
    const d = !L ? Math.sign(a) : L.d > 0 ? (v > L.hi ? 1 : v < lo ? -1 : 0) : v < L.lo ? -1 : v > hi ? 1 : 0;
    if (!d) return;
    const base = !L ? c[0] : d > 0 ? L.hi : L.lo;
    if (L) L.to = i - 1;
    B.push({ i, to: c.length - 1, d, lo: Math.min(base, v), hi: Math.max(base, v) });
  });
  return B;
}
/** 렌코: size만큼 갈 때마다 벽돌 하나. 반대 색은 두 칸을 가야 나온다 */
export function bricks(c, size) {
  const B = [];
  let top = c[0], bot = c[0], n = 0;
  c.forEach((v, i) => {
    for (const d of [1, -1])
      while (d > 0 ? v >= top + size : v <= bot - size) {
        const from = d > 0 ? top : bot;
        for (const b of B) if (b.open && b.i < i) (b.to = i - 1), (b.open = false);
        B.push({ i, to: c.length - 1, d, open: true, lo: Math.min(from, from + d * size), hi: Math.max(from, from + d * size) });
        top = d > 0 ? from + size : from;
        bot = d > 0 ? from : from - size;
        if (++n > 200) return;
      }
  });
  return B;
}
/** 카기: 가는 쪽으로 긋다가 rev만큼 돌아서면 꺾는다. 앞 고점을 넘으면 굵게, 앞 저점을 깨면 가늘게 */
export function kagi(c, rev = 0.04) {
  const S = [{ thick: false, pts: [[0, c[0]]] }];
  let d = 0, ext = c[0], hi = null, lo = null;
  const go = (i, p) => {
    const q = S.at(-1).pts.at(-1)[1], up = p > q, lv = up ? hi : lo;
    S.at(-1).pts.push([i, q]);
    if (lv != null && S.at(-1).thick !== up && (up ? q <= lv && p > lv : q >= lv && p < lv)) {
      S.at(-1).pts.push([i, lv]);
      S.push({ thick: up, pts: [[i, lv]] });
    }
    S.at(-1).pts.push([i, p]);
    ext = p;
  };
  c.forEach((p, i) => {
    if (!d) { if (Math.abs(p / c[0] - 1) >= rev / 2) { d = p > c[0] ? 1 : -1; S[0].thick = d > 0; go(i, p); } return; }
    if ((p - ext) * d > 0) go(i, p);
    else if (d > 0 ? p <= ext * (1 - rev) : p >= ext * (1 + rev)) { if (d > 0) hi = ext; else lo = ext; d = -d; go(i, p); }
  });
  const e = S.at(-1).pts;
  e.push([c.length - 1, e.at(-1)[1]]);
  return S;
}
/** 삼선전환 · 렌코 · 카기가 같이 쓰는 그림: 롱 · 숏(gL · gS), 쉬기(pRest), 나갈 때(pStop). draw(아래 창, 종가들)는 지표마다 */
export function nison(draw) {
  const O = { hi: 142, n: 30, y1: 134 }, P = [156, 268];
  const go = walk([[0, 88], [11, 114], [15, 107.5], [16, 107.5], [18, 111], [29, 134]], 0.5, 3);
  both({ ...O, lo: 80 }, (g, t) => {
    const b = go.slice();
    b[16] = [107, 108.4, 99, 108];
    g.bars(b).ring(16, 103.5, 17).text(13, 93, t("여기서 롱", "여기서 숏"), { a: "end" });
    const z = g.pane(...P, 80, 142);
    draw(z, go);
    z.text(1, 130, t("상승 추세", "하락 추세"), { a: "start" });
  });
  const flat = walk([[0, 104], [3, 114], [7, 99], [11, 115], [15, 98], [19, 116], [23, 98], [27, 115], [29, 108]], 0.5, 3);
  const r = chart("pRest", { ...O, lo: 80, hi: 134 });
  r.bars(flat).text(14.5, 128, "왔다 갔다 = 쉬기");
  draw(r.pane(...P, 88, 126), flat);
  const end = walk([[0, 90], [11, 120], [14, 114], [18, 126], [29, 92]], 0.5, 3);
  const e = chart("pStop", { ...O, lo: 80 });
  e.bars(end);
  const z = e.pane(...P, 80, 142);
  draw(z, end);
  return { e, z, end };
}
/** 들어가는 캔들 네 가지 (위 줄 롱, 아래 줄 숏) */
export function candles4(id) {
  const g = chart(id), K = [["망치", [[34, 22, 104, 26]]], ["장악", [[48, 40, 78, 70], [78, 28, 86, 34]]], ["관통", [[34, 26, 78, 70], [82, 34, 88, 44]]], ["샛별", [[30, 24, 72, 66], [82, 76, 92, 86], [74, 30, 80, 38]]]], N = ["유성", "장악", "흑운", "석별"];
  K.forEach(([name, cs], k) => {
    const x = 50 + k * 100;
    cs.forEach((v, j) => {
      const at = x + (j - (cs.length - 1) / 2) * 24, up = v[0] > v[3];
      g.raw(candle(at, 16, v, up || cs.length === 1 ? C.up : C.dn) + candle(at, 16, v.map((y) => 280 - y), up || cs.length === 1 ? C.dn : C.up));
    });
    g.raw(txt(x, 122, name, { c: C.up }) + txt(x, 158, N[k], { c: C.dn }));
  });
}

// ── 퀴즈 ──
for (const q of document.querySelectorAll(".q")) {
  const say = q.querySelector(".say");
  for (const b of q.querySelectorAll("button"))
    b.addEventListener("click", () => {
      const ok = b.hasAttribute("data-ok");
      for (const x of q.querySelectorAll("button")) x.className = x.hasAttribute("data-ok") ? "ok" : x === b ? "miss" : "";
      q.querySelector(".mark").textContent = ok ? "맞았어요!" : "아쉬워요.";
      say.hidden = false;
    });
}
// 글씨체는 나중에 와도 된다 (못 받아도 글은 바로 보인다)
const f = document.createElement("link");
f.rel = "stylesheet";
f.href = "https://fonts.googleapis.com/css2?family=Jua&family=Noto+Sans+KR:wght@400;700&display=swap";
document.head.append(f);
