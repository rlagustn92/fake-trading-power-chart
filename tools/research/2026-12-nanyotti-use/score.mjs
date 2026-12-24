// 나뇨띠 지표 쓰는 법 채점 (RULES.md). 앱의 cloudboard.js · calc.js를 그대로 쓴다
// 돌리기: node tools/research/2026-12-nanyotti-use/score.mjs BTCUSDT   (먼저 fetch.py) → 화면 + _data/nanyo-use/SYM.txt
import fs from "node:fs";
import * as C from "../../../web/indicators/calc.js";
import * as CB from "../../../web/indicators/cloudboard.js";
const sym = process.argv[2];
const dir = new URL("../_data/nanyo-use/", import.meta.url);
const B = JSON.parse(fs.readFileSync(new URL(`${sym}_3m.json`, dir))).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
const T0 = Date.UTC(2024, 11, 24) / 1000;
const MID = Date.UTC(2025, 11, 24) / 1000;
const N = B.length;
/** 3분봉 → 큰 봉 */
const group = (span) => {
  const out = [];
  for (const b of B) {
    const t = Math.floor(b.t / span) * span;
    const g = out[out.length - 1];
    if (g?.t === t) {
      g.h = Math.max(g.h, b.h);
      g.l = Math.min(g.l, b.l);
      g.c = b.c;
    } else out.push({ ...b, t });
  }
  return out;
};
const atr = C.atr(B, 14);
const cl = CB.ichimokuCloud(B);
const fr = CB.fractalRun(B, atr);
const lad = CB.ladderRun(B, atr);
const pos = {};
for (const [k, s] of [["h1", 3600], ["h4", 14400]]) {
  const g = group(s);
  const c = CB.ichimokuCloud(g);
  pos[k] = CB.htfPos(B, g, c.a, c.b, s);
}
const m15 = group(900);
const zb = CB.zoneBoxes(m15, C.atr(m15, 14), C.atr(m15, 28));
const zonesAt = [];
for (let n = 0; n <= m15.length; n++) zonesAt.push(CB.liveZones(zb, n).list);
const align = (i) => (pos.h1[i] !== "inside" && pos.h1[i] === pos.h4[i] ? (pos.h1[i] === "above" ? 1 : pos.h1[i] === "below" ? -1 : 0) : 0);

/** 한 판: 봉 i 종가에 d 방향으로 → 수수료 뺀 % (봉이 모자라면 null) */
const STOP = 3;
const TAKE = 4.5;
const HOLD = 100;
function trade(i, d) {
  if (i + HOLD >= N || !(atr[i] > 0)) return null;
  const e = B[i].c;
  const sl = e - d * STOP * atr[i];
  const tp = e + d * TAKE * atr[i];
  for (let k = i + 1; k <= i + HOLD; k++) {
    if (d > 0 ? B[k].l <= sl : B[k].h >= sl) return { r: (-STOP * atr[i] * 100) / e - 0.1, w: 0 };
    if (d > 0 ? B[k].h >= tp : B[k].l <= tp) return { r: (TAKE * atr[i] * 100) / e - 0.07, w: 1 };
  }
  const r = (d * (B[i + HOLD].c - e) * 100) / e - 0.1;
  return { r, w: r > 0 ? 1 : 0 };
}
const S = { S1: [], S2: [], S3: [], S4: [], S5: [], 아무때나: [], 거꾸로: [] };
for (let i = 400; i < N; i++) {
  if (B[i].t < T0) continue;
  const d = align(i);
  if (!d) continue;
  const b = B[i];
  const p = B[i - 1];
  const edge = (k) => (cl.a[k] == null || cl.b[k] == null ? null : d > 0 ? Math.max(cl.a[k], cl.b[k]) : Math.min(cl.a[k], cl.b[k]));
  const tip = d > 0 ? b.l : b.h;
  const beyond = (x, y) => d * (x - y) > 0; // x가 y보다 d 쪽
  const put = (name, dd = d) => {
    const t = trade(i, dd);
    if (t) S[name].push({ ...t, d: dd, half: b.t < MID ? 0 : 1 });
  };
  put("아무때나");
  put("거꾸로", -d);
  const e1 = edge(i);
  const e0 = edge(i - 1);
  if (e1 != null && e0 != null && beyond(p.c, e0) && !beyond(tip, e1) && beyond(b.c, e1)) put("S1");
  const n = Math.floor((b.t + 180 - m15[0].t) / 900);
  if (zonesAt[n]?.some((z) => { const x = d > 0 ? z.hi : z.lo; return beyond(p.c, x) && !beyond(tip, x) && beyond(b.c, x); })) put("S2");
  if (fr[i].state === "resume" && fr[i - 1].state !== "resume" && fr[i].dir === d) put("S3");
  if (sym.startsWith("BTC") && lad[i].react && (lad[i].band === 6 ? 1 : -1) === d) put("S4");
  const g = CB.cloudGap(b.c, cl.a[i], cl.b[i], atr[i]);
  const g0 = CB.cloudGap(p.c, cl.a[i - 1], cl.b[i - 1], atr[i - 1]);
  if (g != null && g0 != null && d * g >= 2 && d * g0 < 2) put("S5");
}
const mean = (a) => (a.length ? a.reduce((s, x) => s + x.r, 0) / a.length : NaN);
const f = (x) => (Number.isFinite(x) ? `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(3)}` : "—");
const base = S["아무때나"];
const lines = [`${sym} · 3분봉 ${N}개 · 매물영역 상자 ${zb.length}개 · 수수료 뺀 한 판 평균 % (앞 1년 / 뒤 1년)`];
for (const [name, a] of Object.entries(S)) {
  if (!a.length) continue;
  const cell = (h) => {
    const x = a.filter((q) => h == null || q.half === h);
    // 아무 때나 평균을 이 자리의 롱 · 숏 비율로 맞춤
    const wL = x.filter((q) => q.d > 0).length / (x.length || 1);
    const bs = name === "거꾸로" ? null : [1, -1].map((s) => mean(base.filter((q) => (h == null || q.half === h) && q.d === s)));
    return { m: mean(x), b: bs ? bs[0] * wL + bs[1] * (1 - wL) : NaN, n: x.length };
  };
  const [t, x, y] = [cell(null), cell(0), cell(1)];
  const sd = Math.sqrt(a.reduce((s, q) => s + (q.r - t.m) ** 2, 0) / a.length);
  const L = a.filter((q) => q.d > 0);
  const H = a.filter((q) => q.d < 0);
  lines.push(`${name.padEnd(5)} ${String(t.n).padStart(6)}번 (롱 ${L.length} · 숏 ${H.length}) 평균 ${f(t.m)} ±${((1.96 * sd) / Math.sqrt(t.n)).toFixed(3)} (${f(x.m)} / ${f(y.m)}) · 이김 ${((a.filter((q) => q.w).length / t.n) * 100).toFixed(0)}% · 아무 때나 ${f(t.b)} (${f(x.b)} / ${f(y.b)}) · 롱만 ${f(mean(L))} · 숏만 ${f(mean(H))}`);
}
console.log(lines.join("\n"));
fs.writeFileSync(new URL(`${sym}.txt`, dir), lines.join("\n") + "\n");
