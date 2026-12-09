// 순환매 세트 채점 (회의 메모 2026-12-09 순환매 세트 §7 · 실험기록 §4 "만든 뒤 채울 칸")
// 신호 · 계획 · 성적은 앱의 cycle.js 순수 함수를 그대로 쓴다 (채점용 규칙을 따로 만들지 않는다).
// 봉: ../_data/cycle/*.json (fetch.py). 돌리는 법은 tools/research/README.md
import * as CY from "../../../web/indicators/cycle.js";

const DATA = "../_data/cycle/";
const START = Date.UTC(2024, 8, 10) / 1000; // 신호는 2024-09-10부터
const TAIL = 102; // 마지막 102봉은 뺀다 (결과가 안 끝남)
const RAND_FROM = 900; // 앞 900봉은 준비 구간
const RAND_STEP = 37; // 아무 때나: 37봉마다 롱 · 숏
const STAIR_STEP = 4; // 계단 비교용 아무 때나: 4봉마다
const STAIR_H = 20; // 1 ATR 먼저 닿기, 20봉 안
const REGS = ["bull", "bear", "turn"];
const KINDS = ["inL", "inS", "prepL", "prepS", "pull", "pop"];
const ROW = { inL: "롱 진입", inS: "숏 진입", prepL: "롱 준비에 바로", prepS: "숏 준비에 바로", pull: "눌림 롱", pop: "반등 숏" };
const sideOf = (kind) => (["inL", "prepL", "pull"].includes(kind) ? 1 : -1);

const load = async (name) => (await (await fetch(`${DATA}${name}.json`)).json()).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
const regimeFn = (daily) => {
  const regs = CY.regimeSeries(daily);
  return (t) => CY.regimeAt(t, daily, regs).regime ?? "none";
};
const push = (m, k, v) => (m[k] ??= []).push(v);

/** 신호 표: 종류 × 장세 → 성적과 아무 때나 차이 */
function signalTable(bars, reg) {
  const { atr, sigs } = CY.cycleSignalsFor(bars);
  const last = bars.length - 1 - TAIL;
  const plans = CY.cyclePlans(bars, sigs, atr); // 같은 종류는 겹쳐 세지 않음 (앱과 같음)
  const runs = {};
  const bigs = { big: [], normal: [] };
  for (const p of plans) {
    if (p.sig.t < START || p.sig.i > last) continue;
    push(runs, `${p.sig.kind}|${reg(p.sig.t)}`, p.run);
    if (p.sig.kind === "inL" || p.sig.kind === "inS") (p.sig.big ? bigs.big : bigs.normal).push(p.run);
  }
  for (let i = RAND_FROM; i <= last; i += RAND_STEP) {
    for (const side of [1, -1]) {
      const plan = CY.cyclePlan(bars, { i, side }, atr);
      if (plan) push(runs, `${side > 0 ? "randL" : "randS"}|${reg(bars[i].t)}`, CY.runCycle(bars, plan));
    }
  }
  const st = (k) => CY.cycleStats(runs[k] ?? []);
  const cells = {};
  for (const r of REGS) {
    const rand = { 1: st(`randL|${r}`), [-1]: st(`randS|${r}`) };
    cells[`randL|${r}`] = rand[1];
    cells[`randS|${r}`] = rand[-1];
    for (const k of KINDS) {
      const s = st(`${k}|${r}`);
      const base = rand[sideOf(k)];
      cells[`${k}|${r}`] = { ...s, diff: s.n && base.n ? s.avg - base.avg : null };
    }
  }
  return { cells, big: { big: CY.cycleStats(bigs.big), normal: CY.cycleStats(bigs.normal) }, n: bars.length, atr };
}

/** 1 ATR 먼저 닿기 (20봉 안): +1 = 이 방향으로 먼저, −1 = 반대로 먼저, 0 = 같은 봉에 둘 다 · 시간 안에 안 닿음 (안 셈) */
function first1(bars, i, side, A) {
  const e = bars[i].c;
  const up = e + A;
  const dn = e - A;
  const end = Math.min(i + STAIR_H, bars.length - 1);
  for (let j = i + 1; j <= end; j++) {
    const hu = bars[j].h >= up;
    const hd = bars[j].l <= dn;
    if (hu && hd) return 0;
    if (hu) return side;
    if (hd) return -side;
  }
  return 0;
}
const pct = (w, l) => (w + l ? (w / (w + l)) * 100 : null);

/** 계단: 그날 처음으로 ±5u · ±8u 선에 닿은 봉의 종가에서 중심 쪽 (위 = 숏, 아래 = 롱) */
function stairTable(bars, h1, atr, reg) {
  const last = bars.length - 1 - TAIL;
  const days = CY.stairLevels(bars, h1);
  const res = { win: 0, loss: 0, skip: 0, exp: 0, bySide: { 1: [0, 0], [-1]: [0, 0] }, byK: {} };
  // 아무 때나 (4봉마다): 장세 · 방향별 이김 %
  const rand = {};
  for (let i = RAND_FROM; i <= last; i += STAIR_STEP) {
    if (!(atr[i] > 0)) continue;
    for (const side of [1, -1]) {
      const r = first1(bars, i, side, atr[i]);
      const k = `${side}|${reg(bars[i].t)}`;
      rand[k] ??= [0, 0];
      if (r > 0) rand[k][0]++;
      else if (r < 0) rand[k][1]++;
    }
  }
  const randPct = (side, r) => pct(...(rand[`${side}|${r}`] ?? [0, 0]));
  for (const d of days) {
    const end = d.to ?? bars.length;
    for (const k of [5, 8, -5, -8]) {
      const price = d.lines.find((x) => x.k === k).price;
      for (let i = d.from; i < end; i++) {
        const b = bars[i];
        if (!(k > 0 ? b.h >= price : b.l <= price)) continue;
        if (b.t >= START && i <= last && atr[i] > 0) {
          const side = k > 0 ? -1 : 1;
          const r = first1(bars, i, side, atr[i]);
          res.byK[k] ??= [0, 0];
          if (r === 0) res.skip++;
          else {
            const w = r > 0 ? 1 : 0;
            res.win += w;
            res.loss += 1 - w;
            res.bySide[side][1 - w]++;
            res.byK[k][1 - w]++;
            res.exp += randPct(side, reg(b.t)) ?? 0;
          }
        }
        break; // 그날 처음 닿은 봉만
      }
    }
  }
  const n = res.win + res.loss;
  const randAll = {};
  for (const side of [1, -1]) for (const r of REGS) randAll[`${side > 0 ? "롱" : "숏"} ${CY.regimeName(r)}`] = randPct(side, r);
  return { n, skip: res.skip, win: pct(res.win, res.loss), base: n ? res.exp / n : null, long: pct(...res.bySide[1]), short: pct(...res.bySide[-1]), byK: Object.fromEntries(Object.entries(res.byK).map(([k, v]) => [k, { n: v[0] + v[1], win: pct(...v) }])), rand: randAll };
}

// ── 글로 찍기 ──
const sg = (x, d = 2) => (x == null ? "—" : `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}`);
const p0 = (x) => (x == null ? "—" : `${Math.round(x)}%`);
function tableText(title, cells) {
  const out = [`**${title}** (평균 · 차이 · 이김 % · 횟수)`, "", "| 신호 | 강세 | 약세 | 전환 |", "|---|---|---|---|"];
  for (const k of KINDS) out.push(`| ${ROW[k]} | ${REGS.map((r) => { const c = cells[`${k}|${r}`]; return c.n ? `${sg(c.avg)} · ${sg(c.diff)} · ${p0(c.win)} · ${c.n}` : "—"; }).join(" | ")} |`);
  for (const [k, name] of [["randL", "아무 때나 롱"], ["randS", "아무 때나 숏"]]) out.push(`| ${name} | ${REGS.map((r) => { const c = cells[`${k}|${r}`]; return c.n ? `${sg(c.avg)} · ${p0(c.win)} · ${c.n}` : "—"; }).join(" | ")} |`);
  return out.join("\n");
}
function diffText(title, cells) {
  const out = [`**${title}** (차이 · 횟수)`, "", "| 신호 | 강세 | 약세 | 전환 |", "|---|---|---|---|"];
  for (const k of KINDS) out.push(`| ${ROW[k]} | ${REGS.map((r) => { const c = cells[`${k}|${r}`]; return c.n ? `${sg(c.diff)} (${c.n})` : "—"; }).join(" | ")} |`);
  return out.join("\n");
}

const log = (s) => {
  document.getElementById("out").textContent += s + "\n";
};

async function main() {
  const [btcD, ethD] = [await load("BTCUSDT_1d"), await load("ETHUSDT_1d")];
  const regBtc = regimeFn(btcD);
  const regEth = regimeFn(ethD);
  const R = { run: new Date().toISOString() };
  const runs = [
    ["btc15", "BTCUSDT_15m", "BTCUSDT_1h", regBtc],
    ["eth15", "ETHUSDT_15m", "ETHUSDT_1h", regBtc],
  ];
  for (const [key, f15, f1h, reg] of runs) {
    log(`${key} 읽는 중…`);
    const bars = await load(f15);
    const h1 = await load(f1h);
    const t0 = performance.now();
    const sig = signalTable(bars, reg);
    const stairs = stairTable(bars, h1, sig.atr, reg);
    R[key] = { bars: bars.length, from: new Date(bars[0].t * 1000).toISOString(), to: new Date(bars[bars.length - 1].t * 1000).toISOString(), cells: sig.cells, big: sig.big, stairs };
    if (key === "eth15") R.eth15own = { cells: signalTable(bars, regEth).cells };
    log(`${key} ${bars.length}봉 ${Math.round(performance.now() - t0)}ms`);
  }
  log("btc5 읽는 중…");
  const b5 = await load("BTCUSDT_5m").catch(() => null); // 아직 안 받았으면 건너뜀
  R.btc5 = b5 ? { bars: b5.length, cells: signalTable(b5, regBtc).cells } : null;

  // 장세 날 수 (BTC · ETH 일봉, 신호 기간)
  const days = (daily) => {
    const regs = CY.regimeSeries(daily);
    const c = {};
    daily.forEach((b, j) => {
      if (b.t + 86400 > START) c[regs[j - 1] ?? "none"] = (c[regs[j - 1] ?? "none"] ?? 0) + 1;
    });
    return c;
  };
  R.days = { btc: days(btcD), eth: days(ethD) };

  // ── 판정 (메모 §7, 만든 뒤 바꾸지 않는다) ──
  const ON = [["inL", "bull"], ["inL", "turn"], ["inS", "bull"], ["inS", "bear"], ["inS", "turn"], ["pull", "bull"], ["pull", "turn"], ["pop", "bear"], ["pop", "turn"]];
  R.judge = {
    toDim: ON.filter(([k, r]) => [R.btc15, R.eth15].every((x) => x.cells[`${k}|${r}`].diff != null && x.cells[`${k}|${r}`].diff < -0.05)).map(([k, r]) => `${k}|${r}`),
    onCells: ON.map(([k, r]) => ({ cell: `${ROW[k]} ${CY.regimeName(r)}`, btc: R.btc15.cells[`${k}|${r}`].diff, eth: R.eth15.cells[`${k}|${r}`].diff })),
    bigWorse: [R.btc15, R.eth15].every((x) => x.big.big.n > 0 && x.big.big.avg < x.big.normal.avg),
    stairsOn: [R.btc15, R.eth15].map((x) => x.stairs.win != null && x.stairs.win > 55 && x.stairs.win - x.stairs.base > 5),
  };
  window.RESULT = R;

  // 글
  const s = [];
  s.push(`채점 ${R.run} · 신호 2024-09-10부터 · 마지막 ${TAIL}봉 뺌 · 아무 때나 ${RAND_FROM}번째 봉부터 ${RAND_STEP}봉마다 · 수수료 빼기 전 · ATR 단위`);
  s.push(`BTC 15분 ${R.btc15.bars}봉 (${R.btc15.from.slice(0, 10)} ~ ${R.btc15.to.slice(0, 16)}) · ETH 15분 ${R.eth15.bars}봉 · BTC 5분 ${R.btc5?.bars ?? "없음"}봉`);
  s.push(`장세 날 수 (신호 기간): BTC ${JSON.stringify(R.days.btc)} · ETH ${JSON.stringify(R.days.eth)}`, "");
  s.push(tableText("BTC 15분봉, BTC 장세", R.btc15.cells), "");
  s.push(tableText("ETH 15분봉, BTC 장세", R.eth15.cells), "");
  s.push(diffText("ETH 15분봉, 자기 일봉 장세", R.eth15own.cells), "");
  s.push(`아무 때나 (ETH 자기 장세): ${REGS.map((r) => `${CY.regimeName(r)} 롱 ${sg(R.eth15own.cells[`randL|${r}`].avg)} · 숏 ${sg(R.eth15own.cells[`randS|${r}`].avg)}`).join(" / ")}`, "");
  if (R.btc5) s.push(tableText("BTC 5분봉 (참고), BTC 장세", R.btc5.cells), "");
  s.push("**판정 1: 자동 표 켜짐 칸** (BTC 장세 · 차이 BTC / ETH)");
  for (const c of R.judge.onCells) s.push(`- ${c.cell}: ${sg(c.btc)} / ${sg(c.eth)}`);
  s.push(`→ 흐리게로 바꿀 칸: ${R.judge.toDim.length ? R.judge.toDim.join(", ") : "없음"}`, "");
  s.push("**판정 2: 큰 표시** (진입 · 평균 · 이김 % · 횟수)");
  for (const [k, x] of [["BTC", R.btc15], ["ETH", R.eth15]]) s.push(`- ${k}: 큰 준비 뒤 ${sg(x.big.big.avg)} · ${p0(x.big.big.win)} · ${x.big.big.n} / 보통 ${sg(x.big.normal.avg)} · ${p0(x.big.normal.win)} · ${x.big.normal.n}`);
  s.push(`→ 둘 다 나쁨: ${R.judge.bigWorse ? "예 → m_big 기본 false" : "아니오 → m_big 기본 true 그대로"}`, "");
  s.push("**판정 3: 계단** (±5u · ±8u 그날 처음 닿음 → 중심 쪽 · 1 ATR 먼저 · 20봉 · 같은 봉에 둘 다 · 시간 안에 안 닿음은 안 셈)");
  for (const [k, x] of [["BTC", R.btc15], ["ETH", R.eth15]]) {
    const st = x.stairs;
    s.push(`- ${k}: ${p0(st.win)} (${st.n}번, 안 셈 ${st.skip}) · 같은 장세·방향 아무 때나 ${p0(st.base)} · 롱 ${p0(st.long)} · 숏 ${p0(st.short)} · 선별 ${Object.entries(st.byK).map(([kk, v]) => `${kk > 0 ? "+" : ""}${kk}u ${p0(v.win)}(${v.n})`).join(" ")}`);
    s.push(`  아무 때나: ${Object.entries(st.rand).map(([kk, v]) => `${kk} ${p0(v)}`).join(" · ")}`);
  }
  s.push(`→ 켜짐 조건 (55% 넘고 아무 때나보다 5%p 넘게): BTC ${R.judge.stairsOn[0] ? "맞음" : "아님"} · ETH ${R.judge.stairsOn[1] ? "맞음" : "아님"}`);
  s.push("", "수수료(지정가 0.02% · 시장가 0.05%)를 빼면 칸마다 왕복 약 0.1~0.4 ATR 손해 → 대부분 마이너스");
  document.getElementById("out").textContent = s.join("\n");
  document.title = "채점 끝";
}

main().catch((e) => {
  log(`오류: ${e.stack ?? e}`);
  document.title = "채점 오류";
});
