// 일목균형표 채점 (RULES.md). 앱의 web/indicators/ichimoku.js를 그대로 쓴다 → 앱 신호 = 채점 신호
// 돌리기: 저장소 루트를 정적 서버로 (python -m http.server 5291 --bind 127.0.0.1) → http://localhost:5291/tools/research/2026-12-ichimoku/score.html
// 결과: 화면 + window.RESULT (글). 글은 _data/ichimoku/result.txt에 옮겨 둔다
import * as I from "../../../web/indicators/ichimoku.js";

const SYMS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
const CELLS = [
  { tf: "4h", mode: "mid" },
  { tf: "1h", mode: "mid" },
  { tf: "15m", mode: "short" },
];
const FROM = Date.UTC(2020, 0, 1) / 1000;
const Y2024 = Date.UTC(2024, 0, 1) / 1000;
const MODE_KO = { mid: "중장기", short: "단타" };

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const f2 = (x) => (x == null ? "—" : `${x >= 0 ? "+" : ""}${x.toFixed(2)}`);
const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);

async function load(sym, tf) {
  const r = await fetch(`../_data/ichimoku/${sym}_${tf}.json`);
  if (!r.ok) throw new Error(`${sym} ${tf} 없음`);
  return (await r.json()).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
}

function statsOf(runs, bars) {
  const s = I.tradeStats(runs);
  const done = runs.filter((r) => r.end != null);
  const pre = done.filter((r) => bars[r.i].t < Y2024).map((r) => r.net);
  const post = done.filter((r) => bars[r.i].t >= Y2024).map((r) => r.net);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const days = done.map((r) => (bars[r.end].t - bars[r.i].t) / 86400);
  return { ...s, open: runs.length - done.length, pre: avg(pre), post: avg(post), preN: pre.length, postN: post.length, hold: avg(days) };
}

async function main() {
  const out = [];
  const say = (s) => {
    out.push(s);
    document.getElementById("out").textContent = out.join("\n");
  };
  const res = {};
  say(`일목균형표 채점 · ${new Date().toISOString().slice(0, 16)} · 규칙 RULES.md · 수수료 테이커 0.05 % 양쪽 · 한 판 평균 %`);
  for (let si = 0; si < SYMS.length; si++) {
    const sym = SYMS[si];
    for (let ci = 0; ci < CELLS.length; ci++) {
      const { tf, mode } = CELLS[ci];
      const bars = await load(sym, tf);
      const t0 = performance.now();
      const { L, atr, sts } = I.ichiAll(bars);
      let from = bars.findIndex((b) => b.t >= FROM);
      if (from < 1) from = 1;
      const elig = [];
      for (let i = from; i < bars.length - 1; i++) if (sts[i]) elig.push(i);
      say(`\n== ${sym} · ${tf} · ${MODE_KO[mode]} · ${day(bars[from].t)} ~ ${day(bars[bars.length - 1].t)} · 봉 ${bars.length}`);
      for (const d of [1, -1]) {
        const k = si * 6 + ci * 2 + (d > 0 ? 0 : 1);
        const sig = I.findSignals(sts, { mode, sides: [d], from });
        const runS = sig.map((s) => I.runTrade(bars, L, s.i, d, mode));
        const sigB = I.findSignals(sts, { mode, sides: [d], from, cond: I.trendCondOf });
        const runB = sigB.map((s) => I.runTrade(bars, L, s.i, d, mode));
        const rnd = mulberry32(20261214 + k);
        const runA = sig.map(() => I.runTrade(bars, L, elig[Math.floor(rnd() * elig.length)], d, mode));
        const S = statsOf(runS, bars);
        const A = statsOf(runA, bars);
        const B = statsOf(runB, bars);
        const side = d > 0 ? "롱" : "숏";
        res[`${sym}|${tf}|${d}`] = { S, A, B };
        say(`  ${side}: ${S.n}판 (진행 중 ${S.open}) · 평균 ${f2(S.mean)}% · 이김 ${S.win?.toFixed(0)}% · 가장 나쁜 판 ${f2(S.worst)}% · 2024 전 ${f2(S.pre)} (${S.preN}) / 뒤 ${f2(S.post)} (${S.postN}) · 평균 ${S.hold?.toFixed(1)}일`);
        say(`      (A) 아무 때나 ${A.n}판: 평균 ${f2(A.mean)}% · 이김 ${A.win?.toFixed(0)}%   → 차이 ${f2(S.mean - A.mean)}%p`);
        say(`      (B) 그냥 추세대로 ${B.n}판: 평균 ${f2(B.mean)}% · 이김 ${B.win?.toFixed(0)}%   → 차이 ${f2(S.mean - B.mean)}%p`);
      }
      say(`  (계산 ${(performance.now() - t0).toFixed(0)} ms)`);
    }
  }
  say("\n== 판정 (BTC · ETH 둘 다: 수수료 뺀 평균 > 0 이고 (A) · (B)보다 높음, RULES.md)");
  const verdict = {};
  for (const { tf, mode } of CELLS) {
    for (const d of [1, -1]) {
      const ok = ["BTCUSDT", "ETHUSDT"].map((sym) => {
        const { S, A, B } = res[`${sym}|${tf}|${d}`];
        return S.n > 0 && S.mean > 0 && S.mean > A.mean && S.mean > B.mean;
      });
      const pass = ok.every(Boolean);
      verdict[`${tf}|${d}`] = pass;
      say(`  ${tf} ${MODE_KO[mode]} ${d > 0 ? "롱" : "숏"}: ${pass ? "합격" : "불합격"} (BTC ${ok[0] ? "○" : "✕"} · ETH ${ok[1] ? "○" : "✕"})`);
    }
  }
  window.RESULT = { text: out.join("\n"), verdict, res };
  document.title = "끝 ✔";
}

main().catch((e) => {
  document.getElementById("out").textContent += `\n\n오류: ${e.message}`;
  document.title = "오류 ✘";
});
