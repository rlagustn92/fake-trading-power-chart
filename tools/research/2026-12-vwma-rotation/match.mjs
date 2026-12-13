// 거가중 순환매: 앱 계산(web/indicators/vwrot.js)이 채점 스크립트(score2 · score3 · score4)와 판 단위로 같은지 (dump.py가 꺼낸 py_rounds.json과 비교)
// 같은 봉(_data/vwrot/*_4h.json)으로 앱 함수만 써서 판을 다시 찾고, 판마다 시작 · 끝 · 방향 · 끝난 이유 · 수수료 전후 성적 · 가장 크게 물림 · 찬 칸 · 대응 · 빼기 수를 맞춘다
import * as V from "../../../web/indicators/vwrot.js";
import * as CY from "../../../web/indicators/cycle.js";

const DATA = "../_data/vwrot/";
const out = document.getElementById("out");
const say = (s, bad = false) => out.insertAdjacentHTML("beforeend", `<span class="${bad ? "bad" : ""}">${s}</span>\n`);
const load = async (name) => (await (await fetch(`${DATA}${name}`)).json());
const WHY = (r) => r.why;
const TOL = 1e-7; // 파이썬은 소수 9자리로 반올림해 꺼냈다

function appRows(rounds) {
  return rounds.filter((r) => r.run.end != null).map((r) => [r.i, r.run.end, r.d, WHY(r.run), r.run.gross, r.run.net, r.run.mae, r.run.base, r.run.adds, r.run.trims.length]);
}
function compare(name, app, py) {
  const bad = [];
  const n = Math.max(app.length, py.length);
  for (let k = 0; k < n; k++) {
    const a = app[k];
    const p = py[k];
    if (!a || !p) {
      bad.push(`${k}번: 앱 ${JSON.stringify(a)} · 파이썬 ${JSON.stringify(p)}`);
      continue;
    }
    const ok = a.every((x, q) => (typeof x === "number" && q >= 4 && q <= 6 ? Math.abs(x - p[q]) < TOL : x === p[q]));
    if (!ok) bad.push(`${k}번: 앱 ${JSON.stringify(a.map((x) => (typeof x === "number" ? +x.toFixed(6) : x)))} · 파이썬 ${JSON.stringify(p)}`);
  }
  const mean = (rs) => (rs.length ? rs.reduce((s, r) => s + r[5], 0) / rs.length : 0);
  say(`  ${bad.length ? "✘" : "✔"} ${name}: 앱 ${app.length}판 · 파이썬 ${py.length}판 · 평균 앱 ${mean(app).toFixed(4)}% / 파이썬 ${mean(py).toFixed(4)}%${bad.length ? ` · 다른 판 ${bad.length}개` : " · 판마다 똑같음"}`, !!bad.length);
  for (const b of bad.slice(0, 5)) say(`      ${b}`, true);
  return !bad.length;
}

async function main() {
  const py = await load("py_rounds.json");
  let allOk = true;
  for (const sym of ["BTCUSDT", "ETHUSDT", "SOLUSDT"]) {
    const t0 = performance.now();
    const H = (await load(`${sym}_4h.json`)).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
    const P = py[sym];
    // 장세: 채점처럼 4시간봉을 UTC 하루로 묶은 일봉 종가 (앱에서는 거래소 일봉 = 같은 종가)
    const daily = [];
    for (const b of H) {
      const d = CY.utcDay(b.t);
      if (!daily.length || daily[daily.length - 1].t !== d) daily.push({ t: d, c: b.c });
      else daily[daily.length - 1].c = b.c;
    }
    const regs = V.regimeOfBars(CY.regimeSeries(daily), CY.dailyIdx(H, daily));
    const { vw, g } = V.gapSeries(H);
    const ranks = V.yearRanks(H, g);
    const t1 = performance.now();
    const first = ranks.findIndex((r) => r);
    let ok = first === P.first;
    say(`== ${sym} · 4시간봉 ${H.length}개 (파이썬 ${P.n}) · 칸 첫 봉 앱 ${first} / 파이썬 ${P.first} · 1년 칸 계산 ${Math.round(t1 - t0)} ms`, !ok);
    // 칸 값 몇 봉
    let thBad = 0;
    for (const [i, r1, r5, tb, tx] of P.th) {
      const L = V.ladderAt(ranks[i], 0.8);
      const got = L ? [L.R[0], L.R[4], L.TB, L.TX] : [];
      if (!L || [r1, r5, tb, tx].some((x, q) => Math.abs(x - got[q]) > 1e-12)) thBad++;
    }
    say(`  ${thBad ? "✘" : "✔"} 칸 값 (80 · 95 · 99 % · 끝내기) ${P.th.length}봉 ${thBad ? `중 ${thBad}봉 다름` : "똑같음"}`, !!thBad);
    ok = ok && !thBad;
    const run = (o) => V.findRounds(H, { vw, g, ranks, regs, ...o });
    const t2 = performance.now();
    const trend = run({ counter: false });
    const t3 = performance.now();
    ok = compare("2차 추세 방향만 (역추세 보기 끔)", appRows(trend), P.trend) && ok;
    const open = trend.filter((r) => r.run.end == null).map((r) => r.i);
    const openOk = JSON.stringify(open) === JSON.stringify(P.open2);
    say(`  ${openOk ? "✔" : "✘"} 진행 중 판 시작 봉: 앱 ${JSON.stringify(open)} · 파이썬 ${JSON.stringify(P.open2)}`, !openOk);
    ok = ok && openOk;
    ok = compare("2차 (B) 대응 없이 (대응 끔)", appRows(run({ counter: false, reserve: false })), P.noreserve) && ok;
    const both = run({ counter: true });
    ok = compare("3차 C3 양방 (기본: 역추세 · 전환은 대응 없이 + 끝내기 = 대응 자리)", appRows(both), P.both) && ok;
    const kinds = both.filter((r) => r.run.end != null).map((r) => ({ trend: "추세", counter: "역추세", turn: "전환" })[r.kind]);
    const kindOk = JSON.stringify(kinds) === JSON.stringify(P.both_kind);
    say(`  ${kindOk ? "✔" : "✘"} 3차 판 종류 (추세 · 역추세 · 전환) ${kindOk ? "똑같음" : "다름"}`, !kindOk);
    ok = ok && kindOk;
    ok = compare("4차 시작 자리 상위 30 %", appRows(run({ counter: true, start: 0.7 })), P.p70) && ok;
    ok = compare("4차 시작 자리 상위 40 %", appRows(run({ counter: true, start: 0.6 })), P.p60) && ok;
    say(`  판 찾기 한 번 ${Math.round(t3 - t2)} ms`);
    allOk = allOk && ok;
  }
  say(allOk ? "\n✔ 모두 맞음: 앱 계산 = 채점 스크립트 (판 단위)" : "\n✘ 다른 곳이 있어요", !allOk);
  document.title = allOk ? "맞춤 ✔" : "맞춤 ✘";
}
main().catch((e) => say(`오류: ${e.stack ?? e}`, true));
