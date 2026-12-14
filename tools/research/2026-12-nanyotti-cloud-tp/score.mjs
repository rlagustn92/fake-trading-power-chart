// 나뇨띠 구름 = 익절 목표 채점 (RULES.md). 앱의 web/indicators/cloudboard.js · calc.js를 그대로 쓴다 → 앱 표의 목표 = 채점 목표
// 돌리기: 저장소 루트를 정적 서버로 (python -m http.server 5291 --bind 127.0.0.1) → http://localhost:5291/tools/research/2026-12-nanyotti-cloud-tp/score.html
// 결과: 화면 + window.RESULT (글 · 숫자). 글은 _data/nanyo-cloud/result.txt에 옮겨 둔다
import * as CB from "../../../web/indicators/cloudboard.js";
import { atr as atrOf } from "../../../web/indicators/calc.js";

const TAKER = 0.05; // %
const MAKER = 0.02; // %
const HOLD = 60; // 봉
const DRAWS = 10; // (b) 사건마다 무작위 봉 수
const utc = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 1000;
const CELLS = [
  { sym: "BTCUSDT", tf: "3m", from: "2024-12-14", mid: "2025-12-14", to: "2026-12-14" },
  { sym: "ETHUSDT", tf: "3m", from: "2024-12-14", mid: "2025-12-14", to: "2026-12-14" },
  { sym: "BTCUSDT", tf: "1m", from: "2025-12-14", mid: "2026-06-14", to: "2026-12-14" },
  { sym: "ETHUSDT", tf: "1m", from: "2025-12-14", mid: "2026-06-14", to: "2026-12-14" },
];

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const f2 = (x) => (x == null || !Number.isFinite(x) ? "—" : `${x >= 0 ? "+" : ""}${x.toFixed(3)}`);
const p1 = (x) => (x == null || !Number.isFinite(x) ? "—" : x.toFixed(1));
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
/** 가까운 순위 백분위 */
const pct = (a, q) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.max(0, Math.ceil(q * s.length) - 1)];
};

async function load(sym, tf) {
  const r = await fetch(`../_data/nanyo-cloud/${sym}_${tf}.json`);
  if (!r.ok) throw new Error(`${sym} ${tf} 없음`);
  return (await r.json()).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
}

/** 나가는 값 x로 판 수익 % (들어갈 때 테이커, 나갈 때 fee — 나간 값 기준) */
const netOf = (e, x, d, fee) => (d * (x - e) / e) * 100 - TAKER - (fee * x) / e;

/** 움직이는 구름 끝 익절 · 60봉 (사건 · (a)) */
function runEdge(bars, A, B, atr, i, side) {
  if (i + HOLD >= bars.length) return null;
  const d = side === "long" ? 1 : -1;
  const e = bars[i].c;
  let worst = e;
  for (let k = i + 1; k <= i + HOLD; k++) {
    const b = bars[k];
    worst = d > 0 ? Math.min(worst, b.l) : Math.max(worst, b.h);
    const tp = CB.cloudEdge(side, A[k], B[k]);
    if (tp != null && (d > 0 ? b.h >= tp : b.l <= tp)) return done(e, tp, d, MAKER, k - i, worst, atr[i], true, b.o, tp);
  }
  return done(e, bars[i + HOLD].c, d, TAKER, HOLD, worst, atr[i], false);
}
function done(e, x, d, fee, held, worst, a, hit, open, tp) {
  const adv = Math.max(0, d * (e - worst));
  return { net: netOf(e, x, d, fee), held, hit, maeP: (adv / e) * 100, maeA: a > 0 ? adv / a : null, past: hit && (d > 0 ? open >= tp : open <= tp) };
}
/** 고정 익절가 (진입가 × (1 ± dist)) · 60봉 ((b) · (c)) */
function runFixed(bars, i, side, dist) {
  if (i + HOLD >= bars.length) return null;
  const d = side === "long" ? 1 : -1;
  const e = bars[i].c;
  const tp = e * (1 + d * dist);
  for (let k = i + 1; k <= i + HOLD; k++) {
    const b = bars[k];
    if (d > 0 ? b.h >= tp : b.l <= tp) return { net: netOf(e, tp, d, MAKER), hit: true };
  }
  return { net: netOf(e, bars[i + HOLD].c, d, TAKER), hit: false };
}

const flip = (s) => (s === "long" ? "short" : "long");

function scoreCell(cell, ci, bars) {
  const A0 = CB.ichimokuCloud(bars);
  const A = A0.a;
  const B = A0.b;
  const atr = atrOf(bars, 14);
  const n = bars.length;
  const g = new Array(n).fill(null);
  for (let i = 0; i < n; i++) g[i] = CB.cloudGap(bars[i].c, A[i], B[i], atr[i]);
  const T0 = utc(cell.from);
  const TM = utc(cell.mid);
  const T1 = utc(cell.to);
  const halfOf = (t) => (t < T0 || t >= T1 ? -1 : t < TM ? 0 : 1);
  const rnd = mulberry32(20261214 + ci);
  // 반쪽마다 (b)에 쓸 봉 (g가 있는 봉, 60봉 뒤가 있는 봉)
  const pool = [[], []];
  for (let i = 1; i < n; i++) {
    const h = halfOf(bars[i].t);
    if (h >= 0 && g[i] != null && i + HOLD < n) pool[h].push(i);
  }
  const H = [0, 1].map(() => ({ ev: [], a: { long: [], short: [] }, b: [], c: [], nL: 0, nS: 0 }));
  const all = [];
  for (let i = 1; i < n; i++) {
    const h = halfOf(bars[i].t);
    if (h < 0 || g[i] == null) continue;
    // (a) 같은 쪽 아무 봉
    if (g[i] !== 0) {
      const side = g[i] < 0 ? "long" : "short";
      const r = runEdge(bars, A, B, atr, i, side);
      if (r) H[h].a[side].push(r.net);
    }
    // 사건: 처음 2 ATR을 넘은 봉
    if (Math.abs(g[i]) < CB.GAP_BIG || g[i - 1] == null || Math.abs(g[i - 1]) >= CB.GAP_BIG) continue;
    const tg = CB.cloudTarget(bars[i].c, g[i], A[i + 1], B[i + 1]);
    if (!tg) continue;
    const r = runEdge(bars, A, B, atr, i, tg.side);
    if (!r) continue;
    const dist = Math.abs(tg.price - bars[i].c) / bars[i].c;
    const ev = { i, t: bars[i].t, side: tg.side, g: g[i], dist: dist * 100, ...r };
    H[h].ev.push(ev);
    all.push(ev);
    if (tg.side === "long") H[h].nL++;
    else H[h].nS++;
    // (b) 같은 거리 아무 때나 (같은 반쪽, 10번)
    const bs = [];
    for (let k = 0; k < DRAWS; k++) {
      const j = pool[h][Math.floor(rnd() * pool[h].length)];
      const rb = runFixed(bars, j, tg.side, dist);
      if (rb) bs.push(rb.net);
    }
    H[h].b.push(avg(bs));
    // (c) 그냥 추세대로 (반대 방향, 같은 거리)
    const rc = runFixed(bars, i, flip(tg.side), dist);
    if (rc) H[h].c.push(rc.net);
  }
  const halves = H.map((x) => {
    const evMean = avg(x.ev.map((e) => e.net));
    const aL = avg(x.a.long);
    const aS = avg(x.a.short);
    const nn = x.nL + x.nS;
    const aW = nn ? ((aL ?? 0) * x.nL + (aS ?? 0) * x.nS) / nn : null;
    const bM = avg(x.b);
    const cM = avg(x.c);
    const ok = nn > 0 && evMean > 0 && evMean > aW && evMean > bM && evMean > cM;
    return { n: nn, nL: x.nL, nS: x.nS, ev: evMean, aL, aS, aN: x.a.long.length + x.a.short.length, a: aW, b: bM, c: cM, ok, win: x.ev.length ? (x.ev.filter((e) => e.net > 0).length / x.ev.length) * 100 : null, hit: x.ev.length ? (x.ev.filter((e) => e.hit).length / x.ev.length) * 100 : null };
  });
  const evAll = all;
  const side = (s) => evAll.filter((e) => e.side === s);
  const mae = (list) => ({
    n: list.length,
    medP: pct(list.map((e) => e.maeP), 0.5),
    p90P: pct(list.map((e) => e.maeP), 0.9),
    maxP: list.length ? Math.max(...list.map((e) => e.maeP)) : null,
    medA: pct(list.filter((e) => e.maeA != null).map((e) => e.maeA), 0.5),
    p90A: pct(list.filter((e) => e.maeA != null).map((e) => e.maeA), 0.9),
    maxA: list.length ? Math.max(...list.filter((e) => e.maeA != null).map((e) => e.maeA)) : null,
  });
  return {
    halves,
    pass: halves.every((x) => x.ok),
    n: evAll.length,
    mean: avg(evAll.map((e) => e.net)),
    win: evAll.length ? (evAll.filter((e) => e.net > 0).length / evAll.length) * 100 : null,
    hit: evAll.length ? (evAll.filter((e) => e.hit).length / evAll.length) * 100 : null,
    heldHit: avg(evAll.filter((e) => e.hit).map((e) => e.held)),
    past: evAll.filter((e) => e.past).length,
    dist: pct(evAll.map((e) => e.dist), 0.5),
    long: { n: side("long").length, mean: avg(side("long").map((e) => e.net)) },
    short: { n: side("short").length, mean: avg(side("short").map((e) => e.net)) },
    worst: evAll.length ? Math.min(...evAll.map((e) => e.net)) : null,
    mae: mae(evAll),
    maeHit: mae(evAll.filter((e) => e.hit)),
    maeOut: mae(evAll.filter((e) => !e.hit)),
    days: (bars[n - 1].t - bars[0].t) / 86400,
  };
}

async function main() {
  const out = [];
  const say = (s) => {
    out.push(s);
    document.getElementById("out").textContent = out.join("\n");
  };
  say(`나뇨띠 구름 익절 목표 채점 · ${new Date().toISOString().slice(0, 16)} · 규칙 RULES.md · 이격 ${CB.GAP_BIG} ATR · ${HOLD}봉 · 진입 테이커 ${TAKER} % · 익절 메이커 ${MAKER} % · 시간 정리 테이커 · 한 판 평균 % (수수료 뺀 뒤)`);
  const res = {};
  for (let ci = 0; ci < CELLS.length; ci++) {
    const cell = CELLS[ci];
    const t0 = performance.now();
    const bars = await load(cell.sym, cell.tf);
    const R = scoreCell(cell, ci, bars);
    res[`${cell.sym}|${cell.tf}`] = R;
    const m = R.mae;
    say(`\n== ${cell.sym} · ${cell.tf} · ${cell.from} ~ ${cell.to} (반쪽 ${cell.mid}) · 봉 ${bars.length}`);
    say(`  사건 ${R.n}판 (롱 ${R.long.n} · 숏 ${R.short.n}) · 평균 ${f2(R.mean)}% · 이김 ${p1(R.win)}% · 구름에 닿음 ${p1(R.hit)}% (닿기까지 평균 ${p1(R.heldHit)}봉) · 가장 나쁜 판 ${f2(R.worst)}% · 첫 목표 거리 가운데 ${R.dist?.toFixed(2)}%`);
    say(`    롱 평균 ${f2(R.long.mean)}% · 숏 평균 ${f2(R.short.mean)}% · 시가가 이미 목표 너머 ${R.past}판`);
    R.halves.forEach((x, h) => {
      say(`  ${h ? "뒤" : "앞"} 반쪽: 사건 ${x.n}판 (롱 ${x.nL} · 숏 ${x.nS}) 평균 ${f2(x.ev)}% · 이김 ${p1(x.win)}% · 닿음 ${p1(x.hit)}%  →  ${x.ok ? "○" : "✕"}`);
      say(`      (a) 같은 쪽 아무 봉 ${x.aN}판: 롱 ${f2(x.aL)} · 숏 ${f2(x.aS)} → 사건 비율로 ${f2(x.a)}%   차이 ${f2(x.ev - x.a)}%p`);
      say(`      (b) 같은 거리 아무 때나 (사건마다 ${DRAWS}번): ${f2(x.b)}%   차이 ${f2(x.ev - x.b)}%p`);
      say(`      (c) 그냥 추세대로 (반대 방향 같은 거리): ${f2(x.c)}%   차이 ${f2(x.ev - x.c)}%p`);
    });
    say(`  거꾸로 간 크기 (MAE, 나간 봉 포함): 가운데 ${m.medP?.toFixed(2)}% · ${m.medA?.toFixed(2)} ATR / 상위 10% ${m.p90P?.toFixed(2)}% · ${m.p90A?.toFixed(2)} ATR / 최대 ${m.maxP?.toFixed(2)}% · ${m.maxA?.toFixed(2)} ATR`);
    say(`    닿은 판 ${R.maeHit.n}: 가운데 ${R.maeHit.medP?.toFixed(2)}% · ${R.maeHit.medA?.toFixed(2)} ATR / 상위 10% ${R.maeHit.p90P?.toFixed(2)}% · ${R.maeHit.p90A?.toFixed(2)} ATR / 최대 ${R.maeHit.maxP?.toFixed(2)}%`);
    say(`    못 닿은 판 ${R.maeOut.n}: 가운데 ${R.maeOut.medP?.toFixed(2)}% · ${R.maeOut.medA?.toFixed(2)} ATR / 상위 10% ${R.maeOut.p90P?.toFixed(2)}% · ${R.maeOut.p90A?.toFixed(2)} ATR / 최대 ${R.maeOut.maxP?.toFixed(2)}%`);
    say(`  칸 판정: ${R.pass ? "합격" : "불합격"} · (계산 ${(performance.now() - t0).toFixed(0)} ms)`);
  }
  const pass = Object.values(res).every((r) => r.pass);
  say(`\n== 전체 판정 (네 칸 모두, 앞 · 뒤 반쪽 둘 다 평균 > 0 이고 (a) · (b) · (c)보다 높음): ${pass ? "합격 → 익절 목표 기본 켬" : "불합격 → 익절 목표 기본 끔"}`);
  window.RESULT = { text: out.join("\n"), pass, res };
  document.title = "끝 ✔";
}

main().catch((e) => {
  document.getElementById("out").textContent += `\n\n오류: ${e.message}\n${e.stack}`;
  document.title = "오류 ✘";
});
