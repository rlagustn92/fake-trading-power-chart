// 시험 (SPEC Phase 3·5): 지표 계산이 교과서·TradingView 정의와 같은지, 백테스트가 손계산과 센트 단위까지 같은지
import * as C from "../indicators/calc.js";
import { findTriangle, triangleHistory } from "../indicators/triangle.js";
import { runDca, fxLookup, xirr } from "../backtest/engine.js";
import { loadSeries } from "../core/series.js";
import { describe } from "../core/symbols.js";
import * as db from "../core/db.js";

const out = document.getElementById("out");
let pass = 0;
let fail = 0;
const section = (name) => out.insertAdjacentHTML("beforeend", `<h2>${name}</h2>`);
function check(name, got, want, tol = 1e-9) {
  const a = [].concat(got);
  const b = [].concat(want);
  const ok = a.length === b.length && a.every((x, i) => (x == null && b[i] == null) || (x != null && b[i] != null && Math.abs(x - b[i]) <= tol));
  ok ? pass++ : fail++;
  const fmt = (v) => [].concat(v).map((x) => (x == null ? "—" : +x.toFixed(6))).join(", ");
  out.insertAdjacentHTML("beforeend", `<div class="row ${ok ? "ok" : "bad"}">${name}${ok ? "" : `<br><span class="muted">얻음: ${fmt(got)}<br>기대: ${fmt(want)}</span>`}</div>`);
}

// ── 지표 ──
section("지표 (TradingView Pine 정의)");
const s10 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
check("SMA 3", C.sma(s10, 3), [null, null, 2, 3, 4, 5, 6, 7, 8, 9]);
check("EMA 3 (첫 값은 SMA로 시작)", C.ema(s10, 3), [null, null, 2, 3, 4, 5, 6, 7, 8, 9]);
{
  // KAMA (0.56.0, TradingView 기본 KAMA 식): 첫 봉 = 그 가격, 변화가 n개 모이기 전·오락가락은 er 0(느림), 곧게 가면 er 1(빠름)
  const fa2 = (2 / 3) ** 2;
  const sa2 = (2 / 31) ** 2;
  const k1 = sa2 * 2 + (1 - sa2) * 1;
  const k2 = fa2 * 3 + (1 - fa2) * k1; // 1→2→3: 곧게 2칸 → er 1
  const k3 = fa2 * 4 + (1 - fa2) * k2;
  const k4 = fa2 * 5 + (1 - fa2) * k3;
  const k5 = sa2 * 4 + (1 - sa2) * k4; // 5→4 되돌림: 2봉 전(4)과 같음 → er 0
  check("KAMA 2·2·30 손계산 (1,2,3,4,5,4)", C.kama([1, 2, 3, 4, 5, 4], 2, 2, 30), [1, k1, k2, k3, k4, k5], 1e-12);
  const a = ((1 / 3) * (2 / 3 - 2 / 31) + 2 / 31) ** 2; // 1→3→2: 1칸 갔는데 3만큼 움직임 → er 1/3
  check("KAMA er 1/3 (1,3,2)", C.kama([1, 3, 2], 2, 2, 30)[2], a * 2 + (1 - a) * (sa2 * 3 + (1 - sa2) * 1), 1e-12);
  check("KAMA: 같은 가격만 이어지면 그 가격 그대로 (변화 합 0)", C.kama([5, 5, 5, 5, 5], 3), [5, 5, 5, 5, 5]);
  const { INDICATORS: IND, ORDER: ORD } = await import("../indicators/index.js");
  const { EXPLAIN: EXP } = await import("../indicators/explain.js");
  check("KAMA 지표: 가격 창 · 기본 10·2·30 종가 · 목록에(EMA 다음) · 설명 있음", [IND.kama?.pane === "price" ? 1 : 0, ...["length", "fast", "slow"].map((k) => IND.kama?.params.find((x) => x.key === k)?.def), IND.kama?.params.find((x) => x.key === "src")?.def === "c" ? 1 : 0, ORD.indexOf("kama") === ORD.indexOf("ema") + 1 ? 1 : 0, EXP.kama?.one ? 1 : 0], [1, 10, 2, 30, 1, 1, 1]);
}
const bars5 = [1, 2, 3, 4, 5].map((c) => ({ o: c, h: c, l: c, c, v: 1 }));
const bb = C.bollinger(bars5, 5, 2);
check("Bollinger 5·2 위 (모표준편차)", bb.upper[4], 3 + 2 * Math.SQRT2);
check("VWMA 2", C.vwma([{ c: 10, v: 1 }, { c: 20, v: 3 }], 2)[1], 17.5);
// Wilder RSI 교과서 예 (StockCharts 표: 70.53 66.32 66.55 … — 표는 중간값을 반올림해서 ±0.07 차이)
const wilder = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46, 46.03, 46.41, 46.22, 45.64, 46.21, 46.25, 45.71, 46.45, 45.78, 45.35, 44.03, 44.18, 44.22, 44.57, 43.42, 42.66, 43.13];
const rsi = C.rsi(wilder.map((c) => ({ c })), 14).slice(14).map((v) => +v.toFixed(2));
check("RSI 14 (Wilder 교과서 예, 정확한 계산)", rsi, [70.46, 66.25, 66.48, 69.35, 66.29, 57.92, 62.88, 63.21, 56.01, 62.34, 54.67, 50.39, 40.02, 41.49, 41.9, 45.5, 37.32, 33.09, 37.79], 0.005);
check("RSI 14 ≈ StockCharts 표 (±0.1)", rsi, [70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93, 63.26, 56.06, 62.38, 54.71, 50.42, 39.99, 41.46, 41.87, 45.46, 37.3, 33.08, 37.77], 0.1);
check("Drawdown %", C.drawdown([10, 12, 9, 12, 6].map((c) => ({ c, h: c }))), [0, 0, -25, 0, -50]);
const tr = C.trueRange([{ h: 10, l: 8, c: 9 }, { h: 12, l: 9, c: 11 }, { h: 11, l: 7, c: 8 }]);
check("True Range", tr, [2, 3, 4]);
const fr = C.fractals([1, 2, 5, 2, 1, 2, 0.5, 2, 3].map((x) => ({ h: x, l: x })), 2);
check("Williams Fractals 고점", fr.up, [2]);
check("Williams Fractals 저점", fr.down, [6]);
{
  // 꼭짓점: 왼쪽은 확실히 높아야(낮아야), 오른쪽은 같아도 됨 → 같은 값이 이어지면 왼쪽 것 (TradingView ta.pivothigh)
  const pv = C.pivots([1, 3, 3, 1, 0, 0], 1, 1);
  check("꼭짓점 같은 값: 고점은 왼쪽 것 [1], 저점 [4]", [...pv.hi, ...pv.lo], [1, 4]);
  // RSI 다이버전스: 가격 저가 10 → 9 (더 낮음), RSI 바닥 30 → 35 (더 높음) = 상승
  const KIND = ["bull", "hbull", "bear", "hbear"];
  const enc = (ds) => [ds.length, ...ds.flatMap((d) => [d.a, d.b, KIND.indexOf(d.kind)])];
  const osc1 = [50, 40, 30, 40, 50, 45, 35, 45, 50];
  const b1 = osc1.map((_, i) => ({ h: 20, l: i === 2 ? 10 : i === 6 ? 9 : 15 }));
  const o = { left: 2, right: 2, minGap: 1, maxGap: 60 };
  check("RSI 다이버전스 상승: 2번·6번 바닥", enc(C.divergences(b1, osc1, o)), [1, 2, 6, 0]);
  check("RSI 다이버전스: 두 꼭짓점 사이(3봉)가 최소보다 짧으면 없음", enc(C.divergences(b1, osc1, { ...o, minGap: 4 })), [0]);
  // 가격 고가 20 → 19 (더 낮음), RSI 꼭대기 70 → 75 (더 높음) = 히든 하락
  const osc2 = [50, 60, 70, 60, 50, 55, 75, 55, 50];
  const b2 = osc2.map((_, i) => ({ h: i === 2 ? 20 : i === 6 ? 19 : 10, l: 5 }));
  check("RSI 다이버전스 히든 하락: 2번·6번 꼭대기", enc(C.divergences(b2, osc2, o)), [1, 2, 6, 3]);
}
check("RVOL 3 (이 봉 ÷ 앞 3봉 평균)", C.rvol([10, 10, 10, 30].map((v) => ({ v })), 3), [null, null, null, 3]);
{
  const D = 86400;
  const rb = [{ t: 0, v: 10 }, { t: 60, v: 20 }, { t: D, v: 5 }, { t: D + 60, v: 30 }];
  check("RVOL at Time 1일 (같은 시각까지 누적끼리)", C.rvolAtTime(rb, 1, (t) => Math.floor(t / D), (t) => t % D), [null, null, 0.5, 35 / 30], 1e-9);
}
const piv = C.pivotLevels(110, 90, 100);
check("Pivot Points (P R1 S1 R2 S2)", [piv.P, piv.R1, piv.S1, piv.R2, piv.S2], [100, 110, 90, 120, 80]);
const day = 86400;
check("XIRR: 1년 뒤 10% → 10%", xirr([[0, -1000], [365 * day, 1100]]), 0.1, 1e-9);

// ── QA 회귀 시험 ──
{
  // #2 MTF: 상위 봉(예: 일봉)이 끝나기 전에는 직전 상위 봉 값, 그 상위 봉의 마지막 아래 봉에서야 그 값
  const { mapHtf } = await import("../indicators/index.js");
  const low = [0, 1, 2, 10, 11, 12].map((t) => ({ t }));
  const htf = [{ t: 0 }, { t: 10 }];
  const key = { htfKey: (t) => t, replaying: false };
  check("MTF 미래 값 안 씀: [없음, 없음, A, A, A, B(진행 중 = 맨 끝만)]", mapHtf(low, htf, ["A", "B"].map((x) => (x === "A" ? 1 : 2)), key), [null, null, 1, 1, 1, 2]);
  check("MTF 리플레이 중에는 맨 끝도 끝난 봉 값만", mapHtf(low, htf, [1, 2], { ...key, replaying: true }), [null, null, 1, 1, 1, 1]);
  // 0.16.0: 리플레이 시각이 그 상위 봉의 끝(10~20 → 20)을 지났으면 끝난 봉이니 그 값. 정각에 멈춘 "⏭ 한 칸"에서 한 칸 늦던 것
  check("MTF 리플레이: 상위 봉이 아직 진행 중(13) → 직전 값 / 정각(20)에 끝남 → 그 값", [mapHtf(low, htf, [1, 2], { ...key, replaying: true, endT: 13, span: 10 })[5], mapHtf(low, htf, [1, 2], { ...key, replaying: true, endT: 20, span: 10 })[5]], [1, 2]);

  // 0.16.0 기준 봉 비교 · 멀티 이평 (사용자 아이디어 "5분봉에서 1시간·4시간·일봉 이평을 한 번에")
  const { tfMode, maOrder, distPct, INDICATORS: IND, withDefaults: wd } = await import("../indicators/index.js");
  const yes = (v) => (v ? 1 : 0);
  check("기준 봉: 비움·같음 → 차트 봉 / 큰 봉 → 계단 / 작은 봉 → 숨김", [tfMode("", "5m"), tfMode("5m", "5m"), tfMode("1h", "5m"), tfMode("1W", "1D"), tfMode("1h", "4h")].map((x, k) => yes(x === ["same", "same", "htf", "htf", "lower"][k])), [1, 1, 1, 1, 1]);
  check("이평 배열: 정배열·역배열·섞임·값 하나면 없음", [maOrder([{ span: 3, v: 1 }, { span: 1, v: 3 }, { span: 2, v: 2 }]), maOrder([{ span: 1, v: 1 }, { span: 2, v: 2 }, { span: 3, v: 3 }]), maOrder([{ span: 1, v: 3 }, { span: 2, v: 1 }, { span: 3, v: 2 }]), maOrder([{ span: 1, v: 3 }, { span: 2, v: null }])].map((x, k) => yes(x === ["up", "down", "mix", null][k])), [1, 1, 1, 1]);
  check("선까지 거리 %: 110 vs 100 → +10, 값 없으면 없음", [distPct(110, 100), distPct(90, 100), distPct(110, null)], [10, -10, null]);
  check("멀티 이평 처음 기간: 15분 20 · 1시간 20 · 4시간 20 · 일봉 200, 주봉은 꺼짐, 화면 안 늘림 켬", (() => { const q = wd({ id: "mtfma" }).params; return [q.len_15m, q.len_1h, q.len_4h, q.len_1D, yes(q.on_1D), yes(q.on_1W), yes(q.fit)]; })(), [20, 20, 20, 200, 1, 0, 1]);
  // 가짜 차트 칸: 5분봉 36개(3시간, 종가 = 0, 1, 2 …) + 1시간봉 3개(종가 11, 23, 35)
  const fakeCtx = (tf, htfs) => {
    const series = [];
    const ctx = {
      tf,
      replaying: false,
      time: (t) => t,
      tfName: (t) => `${t}봉`,
      fmt: (v) => (v == null ? "—" : v.toFixed(2)),
      addLine(_, o) {
        const s = { o, data: [], setData(d) { this.data = d; }, update(pt) { this.data.push(pt); } };
        series.push(s);
        return s;
      },
      htf: (t) => htfs[t] ?? null,
      htfKeyOf: () => (x) => x,
    };
    return { ctx, series };
  };
  const b5 = Array.from({ length: 36 }, (_, k) => ({ t: k * 300, o: k, h: k, l: k, c: k }));
  const h1 = [11, 23, 35].map((c, k) => ({ t: k * 3600, o: c, h: c, l: c, c }));
  const only1h = { on_15m: false, on_1h: true, len_1h: 2, on_4h: false, on_1D: false, on_1W: false, kind: "sma", tags: true, shape: "step" };
  {
    const { ctx, series } = fakeCtx("5m", { "1h": h1 });
    const hd = IND.mtfma.make(ctx, { params: only1h, color: "#f5c542", width: 1 });
    hd.render(b5, 0);
    const d = series[0].data;
    // 1시간 SMA 2 = [없음, 17, 29] → 두 번째 시간의 마지막 5분봉(23번째)부터 17, 맨 끝(진행 중)은 29
    check("멀티 이평 5분봉 위 1시간 SMA 2: 계단 (끝난 1시간봉 값만)", [d.length, d[0].time, d[0].value, d[11].value, d[12].value], [13, 23 * 300, 17, 17, 29]);
    check("멀티 이평 눈금 이름표 켜짐", yes(series[0].o.lastValueVisible && series[0].o.title === "1시간 2"), 1);
    const lg = hd.legend(35);
    check("멀티 이평 범례: 이름 · 거리 % (35 vs 29)", [yes(lg[0].label === "1시간 2"), +lg[0].more.text.replace("%", "")], [1, 20.69], 0.005);
  }
  {
    // 0.17.0 매끄럽게 (처음 값): 5분봉마다 (끝난 1시간봉 1개 + 지금 5분봉 종가) ÷ 2. 둘째 시간 첫 봉(12) = (11+12)/2 = 11.5,
    // 그 시간 끝 봉(23) = (11+23)/2 = 17 = 계단 값, 맨 끝(35) = (23+35)/2 = 29. 첫 시간은 끝난 봉이 없어서 비움
    const { ctx, series } = fakeCtx("5m", { "1h": h1 });
    const hd = IND.mtfma.make(ctx, { params: { ...only1h, shape: "smooth" }, color: "#f5c542", width: 1 });
    hd.render(b5, 0);
    const d = series[0].data;
    check("멀티 이평 매끄럽게: 5분봉마다 (끝난 1시간봉 + 지금 가격) — 12번째 11.5 · 23번째 17(계단과 같음) · 맨 끝 29", [d.length, d[0].time, d[0].value, d[11].value, d[23].value], [24, 12 * 300, 11.5, 17, 29]);
    const e = fakeCtx("5m", { "1h": h1 });
    const he = IND.mtfma.make(e.ctx, { params: { ...only1h, shape: "smooth", kind: "ema" }, color: "#f5c542", width: 1 });
    he.render(b5, 0);
    // EMA 2 (α = 2/3): 1시간 EMA = [없음, 17(첫 값은 SMA), 29] → 셋째 시간 봉 c: 17 + 2/3 × (c − 17), 맨 끝 35 → 29 (= EMA 확정 값)
    const de = e.series[0].data;
    check("멀티 이평 매끄럽게 EMA: 셋째 시간 첫 봉(24) 17 + 2/3×7 · 맨 끝 29", [de.length, de[0].value, de[11].value], [12, 17 + (2 / 3) * 7, 29], 1e-9);
    check("멀티 이평 처음 모양 = 매끄럽게", wd({ id: "mtfma" }).params.shape === "smooth" ? 1 : 0, 1);
  }
  {
    const { ctx, series } = fakeCtx("4h", { "1h": h1 });
    const hd = IND.mtfma.make(ctx, { params: only1h, color: "#f5c542", width: 1 });
    hd.render(b5, 0);
    check("멀티 이평: 차트(4시간)보다 작은 1시간 줄은 숨김", [series[0].data.length, yes(/큰 줄이 없어요/.test(hd.legend(0)[0].value))], [0, 1]);
  }
  {
    // 화면 안 늘림: 켜면 자동 눈금에서 뺀다(autoscaleInfoProvider → null), 끄면 라이브러리 기본(선까지 넣음)
    const on = fakeCtx("5m", { "1h": h1 });
    IND.mtfma.make(on.ctx, { params: { ...only1h, fit: true }, color: "#f5c542", width: 1 });
    const off = fakeCtx("5m", { "1h": h1 });
    IND.mtfma.make(off.ctx, { params: { ...only1h, fit: false }, color: "#f5c542", width: 1 });
    check("멀티 이평 '선 때문에 화면 안 늘림': 켬 → 눈금 계산에서 뺌, 끔 → 기본", [yes(on.series[0].o.autoscaleInfoProvider?.() === null), yes(!("autoscaleInfoProvider" in off.series[0].o))], [1, 1]);
  }
  {
    // 0.16.0 브러시 색·두께 (사용자: "브러시 색깔이랑 두께 설정 못 함?"): 처음 주황 2px · 고른 것 · 이상한 값이면 처음 값
    const { brushStyle, BRUSH_WIDTHS } = await import("../drawings/layer.js");
    const a = brushStyle({ chart: {} });
    const b = brushStyle({ chart: { brush: { color: "#3d8bff", width: 5 } } });
    const c = brushStyle({ chart: { brush: { color: "파랑", width: 9 } } });
    check("브러시: 처음 주황 2px · 파랑 5px 고르면 그대로 · 이상한 값은 처음 값 · 두께 1~5", [yes(a.color === "#ffb020" && a.width === 2), yes(b.color === "#3d8bff" && b.width === 5), yes(c.color === "#ffb020" && c.width === 2), BRUSH_WIDTHS.length], [1, 1, 1, 5]);
  }
  {
    const { ctx, series } = fakeCtx("4h", { "1h": h1 });
    const hd = IND.sma.make(ctx, { params: { length: 2, src: "c", tf: "1h" }, color: "#f5c542", width: 1 });
    hd.render(b5, 0);
    check("SMA 기준 봉 1시간인데 차트가 4시간 → 숨기고 범례에 알림 (예전엔 4시간 SMA로 몰래 바뀜)", [series[0].data.length, yes(/숨김/.test(hd.legend(0)[0].label))], [0, 1]);
  }
  {
    // 0.21.0 매매 방식 지표 (setups.js 계산 + guides.js 그리기)
    const S = await import("../indicators/setups.js");
    const { GUIDE_ORDER } = await import("../indicators/guides.js");
    const { EXPLAIN } = await import("../indicators/explain.js");
    const { ORDER } = await import("../indicators/index.js");
    const pl = S.tradePlan("long", 100, 98, 100);
    check("계획선 롱: 진입 100 · 손절 98 · 잃을 돈 100 → 수량 50, 금액 5000, 1R·2R·3R = 102·104·106", [pl.qty, pl.notional, pl.distPct, ...pl.targets.map((t) => t.price)], [50, 5000, 2, 102, 104, 106]);
    const ps = S.tradePlan("short", 100, 104, 200, [1, 2]);
    check("계획선 숏: 진입 100 · 손절 104 → 수량 50, 목표는 아래로 96·92 / 손절이 반대쪽이면 없음", [ps.qty, ...ps.targets.map((t) => t.price), yes(S.tradePlan("long", 100, 101, 100) === null)], [50, 96, 92, 1]);
    check("손익비: 롱 100→106 손절 98 = 3 · 숏 100→94 손절 102 = 3 · 반대로 가는 목표는 음수", [S.rrOf(100, 98, 106), S.rrOf(100, 102, 94), S.rrOf(100, 98, 96)], [3, 3, -2]);
    const sw = S.swingPoints([1, 2, 5, 2, 1, 2, 0.5, 2, 3].map((x) => ({ h: x, l: x })), 2);
    check("꼭짓점: 고점 2번(확정 4번 봉) · 저점 6번(확정 8번 봉)", sw.flatMap((x) => [x.i, x.at, yes(x.kind === "H")]), [2, 4, 1, 6, 8, 0]);
    const is = (a, b) => yes(a === b);
    check("6선 국면: 7>21>60 정배열 · 반대 역배열 · 뭉치면 박스 · 섞이면 전환", [is(S.sixState(30, 20, 10, 1), "up"), is(S.sixState(10, 20, 30, 1), "down"), is(S.sixState(10.2, 10, 10.5, 1), "box"), is(S.sixState(20, 30, 10, 1), "turn")], [1, 1, 1, 1]);
    check("20선 국면: 아래서 위로 기움 = 상승 · 위에서 아래로 = 하락 · 기울기 없으면 평평 · 엇갈리면 애매", [is(S.e20State(105, 100, 99, 1), "up"), is(S.e20State(95, 100, 101, 1), "down"), is(S.e20State(105, 100, 99.9, 1), "flat"), is(S.e20State(95, 100, 99, 1), "mixed")], [1, 1, 1, 1]);
    check("50·200 국면: 정배열+50선 위 = 롱 · 역배열+50선 아래 = 숏 · 정배열인데 50선 아래 = 기다림", [is(S.s50State(120, 110, 100), "up"), is(S.s50State(80, 90, 100), "down"), is(S.s50State(105, 110, 100), "wait")], [1, 1, 1]);
    check("4단계: 가격>50>200·50 오름 = 2 · 가격<50<200·50 내림 = 4 · 50>200인데 아님 = 3 · 50<200인데 아님 = 1", [S.stageOf(120, 110, 109, 100), S.stageOf(80, 90, 91, 100), S.stageOf(105, 110, 109, 100), S.stageOf(95, 90, 91, 100)], [2, 4, 3, 1]);
    {
      const bs = Array.from({ length: 16 }, (_, k) => ({ c: k < 12 ? 11 : 9 }));
      const st = S.alwaysIn(bs, bs.map(() => 10), 10, 3);
      check("올웨이즈 인: 위로 10봉째부터 추세(1) · 반대 종가 2봉까지는 유지 · 3봉째 레인지(0)", [st[8], st[9], st[13], st[14]], [0, 1, 1, 0]);
    }
    // 권총: 100에서 30봉 → 10봉 동안 120까지 급등 → 12봉 횡보(119.5~120.5) → 122로 마감. 느린 이평은 베이스 안(119.6)에 붙어 있다고 둔다
    const bar = (o, c, h = Math.max(o, c) + 0.5, l = Math.min(o, c) - 0.5) => ({ o, c, h, l, v: 1 });
    const flatAt = (p, n) => Array.from({ length: n }, () => bar(p, p));
    const rise = Array.from({ length: 10 }, (_, k) => bar(100 + 2 * k, 102 + 2 * k));
    const pb = [...flatAt(100, 30), ...rise, ...flatAt(120, 12), { o: 120, c: 122, h: 122.5, l: 119.8, v: 1 }].map((b, t) => ({ ...b, t }));
    const pe = S.findSetups(pb, pb.map(() => 119.6), C.atr(pb, 14));
    check("권총: 급등 뒤 12봉 횡보를 위로 마감 → 52번 봉 '권총 ▲', 베이스 119.5~120.5, 손절 = 베이스 아래", [pe.length, pe[0]?.i, is(pe[0]?.kind, "pistol"), is(pe[0]?.dir, "go"), pe[0]?.lo, pe[0]?.hi, pe[0]?.stop], [1, 52, 1, 1, 119.5, 120.5, 119.5]);
    const pend = S.pendingSetup(pb.slice(0, 52), pb.map(() => 119.6), C.atr(pb.slice(0, 52), 14));
    check("권총: 벗어나기 전에는 '만들어지는 중'으로 보인다", [is(pend?.kind, "pistol"), pend?.hi], [1, 120.5]);
    // ㄴ자: 120에서 30봉 → 10봉 동안 100까지 급락 → 12봉 횡보 → 이평(100.3)을 올라타며 102로 마감. 절반 익절 = 99.5 + (120.5 − 99.5)/2 = 110
    const drop = Array.from({ length: 10 }, (_, k) => bar(120 - 2 * k, 118 - 2 * k));
    const lb = [...flatAt(120, 30), ...drop, ...flatAt(100, 12), { o: 100, c: 102, h: 102.5, l: 99.8, v: 1 }].map((b, t) => ({ ...b, t }));
    const le = S.findSetups(lb, lb.map(() => 100.3), C.atr(lb, 14));
    check("ㄴ자: 급락 뒤 횡보를 이평 위로 마감 → 'ㄴ자 ▲', 절반 익절 110", [le.length, le[0]?.i, is(le[0]?.kind, "lshape"), is(le[0]?.dir, "go"), le[0]?.half], [1, 52, 1, 1, 110]);
    const lf = S.findSetups([...lb.slice(0, 52), { o: 100, c: 98, h: 100.2, l: 97.5, v: 1, t: 52 }], lb.map(() => 100.3), C.atr(lb, 14));
    check("ㄴ자: 아래로 마감하면 '이탈'(하락 지속)", [lf.length, is(lf[0]?.dir, "fail")], [1, 1]);
    {
      // 20선 눌림: 100 → 110 상승, 음봉 3개로 105.2까지(48% 되돌림), 좁은 봉. 진입 105.8 · 손절 105.2 · 목표 110 → 손익비 7
      const up = [102, 104, 106, 108, 110].map((c) => ({ o: c - 2, c, h: c, l: c - 2 }));
      const red = [[110, 108.5], [108.5, 107], [107, 105.5]].map(([o, c]) => ({ o, c, h: o, l: c }));
      const bs = [...Array.from({ length: 10 }, () => ({ o: 100, c: 100, h: 100.2, l: 100 })), ...up, ...red, { o: 105.5, c: 105.6, h: 105.8, l: 105.2 }];
      const ma = bs.map((_, i) => 105 - (18 - i) * 0.4);
      const ev = S.findPullbacks(bs, ma, bs.map(() => 1), { look: 10 });
      check("20선 눌림: 음봉 3개·48% 되돌림·좁은 봉 → 18번 봉, 진입 105.8 · 손절 105.2 · 목표 110 · 손익비 7", [ev.length, ev[0]?.i, ev[0]?.entry, ev[0]?.stop, ev[0]?.target, ev[0]?.rr, yes(ev[0]?.ok)], [1, 18, 105.8, 105.2, 110, 7, 1], 1e-6);
      check("20선 눌림: 음봉이 4개 이어져야 한다고 하면 없음 · 20선이 평평하면 없음", [S.findPullbacks(bs, ma, bs.map(() => 1), { look: 10, reds: 4 }).length, S.findPullbacks(bs, bs.map(() => 105), bs.map(() => 1), { look: 10 }).length], [0, 0]);
    }
    {
      // 매물대(자동): 12봉이 몸통 100에서 막히다가(꼬리 100.5) 몸통 큰 양봉이 103으로 뚫음 → 100이 지지. 4봉 뒤 100까지 내려와 닿음 = 리테스트
      const zb = [...flatAt(100, 30), { o: 100, c: 103, h: 103.2, l: 99.9, v: 5 }, ...flatAt(102.5, 3), { o: 102, c: 101, h: 102.2, l: 100, v: 1 }].map((b, t) => ({ ...b, t }));
      const zs = S.findZones(zb, C.atr(zb, 14));
      check("매물대(자동): 막히던 몸통 값 100을 큰 양봉이 뚫음 → 지지 100, 34번 봉에서 리테스트", [zs.length, zs[0]?.i, is(zs[0]?.kind, "sup"), zs[0]?.level, zs[0]?.test], [1, 30, 1, 100, 34]);
      check("매물대(자동): 다시 닿기 전에는 '아직 안 닿음'(−1) · 몸통이 작은 봉으로 넘으면 매물대 아님", [S.findZones(zb.slice(0, 34), C.atr(zb, 14))[0]?.test, S.findZones([...flatAt(100, 30), { o: 100, c: 100.9, h: 101, l: 99.9, v: 1 }], C.atr(zb, 14)).length], [-1, 0]);
      check("거래량 배수: 앞 20봉 평균 1인데 이 봉 5 → 5배 · 앞 봉이 모자라면 없음", [S.volRatio(zb, 30), S.volRatio(zb, 5)], [5, null]);
    }
    check("신호 봉: 고가 근처 마감 양봉 = 맞음 · 음봉 = 아님 · 가운데 마감 = 아님 · 너무 작은 봉 = 아님", [yes(S.isSignalBar({ o: 10, h: 11, l: 9.9, c: 10.95 }, 1)), yes(S.isSignalBar({ o: 11, h: 11, l: 10, c: 10.1 }, 1)), yes(S.isSignalBar({ o: 10, h: 11, l: 9.9, c: 10.4 }, 1)), yes(S.isSignalBar({ o: 10, h: 10.2, l: 9.98, c: 10.19 }, 1))], [1, 0, 0, 0]);
    {
      const bs = Array.from({ length: 30 }, (_, i) => ({ h: i === 25 ? 12 : 13, l: i === 25 ? 9.5 : 11, c: 12 }));
      const ft = S.firstTouches(bs, bs.map(() => 10));
      check("이평선 첫 닿음: 25번 봉에서 위에서 내려와 닿음", [ft.length, ft[0]?.i, is(ft[0]?.side, "sup")], [1, 25, 1]);
    }
    {
      // 미래 봉을 안 보는지: 400봉으로 찾은 신호 중 앞 300봉 안의 것 = 300봉만 주고 찾은 것 (리플레이에서 그때 보였을 그대로)
      let seed = 7;
      const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
      let pz = 100;
      const rw = Array.from({ length: 400 }, (_, t) => {
        const o = pz;
        const tr = Math.sin(t / 25) * 0.25;
        const c = o + tr + (rnd() - 0.5) * 1.2;
        pz = c;
        return { t: t * 300, o, c, h: Math.max(o, c) + rnd() * 0.4, l: Math.min(o, c) - rnd() * 0.4, v: 100 + rnd() * 50 };
      });
      const run = (bs) => {
        const cl = bs.map((b) => b.c);
        const atr = C.atr(bs, 14);
        const m20 = C.sma(cl, 20);
        const m7 = C.sma(cl, 7);
        const e20 = C.ema(cl, 20);
        const lvl = [{ name: "x", vals: C.sma(cl, 60) }];
        return [
          S.findSetups(bs, C.sma(cl, 50), atr, { impK: 3 }),
          S.findPullbacks(bs, m20, atr, { lo: 0.2, hi: 0.8, reds: 2, minRR: 0.5 }),
          S.findFirstHH(bs, m20, atr),
          S.findBarSignals(bs, e20, atr, S.alwaysIn(bs, e20, 5)),
          S.findSixTriggers(bs, m7, m20, atr, lvl, { nearPct: 1, gapPct: 0.2 }),
          S.findZones(bs, atr, { bigK: 0.8 }),
        ];
      };
      const full = run(rw).map((evs) => evs.filter((e) => e.i < 299).map((e) => e.i));
      const cut = run(rw.slice(0, 300)).map((evs) => evs.filter((e) => e.i < 299).map((e) => e.i));
      check("매매 방식 신호 6종: 미래 봉을 안 본다 (400봉으로 본 과거 신호 = 300봉만 보고 찾은 신호)", full.map((a, k) => yes(a.join() === cut[k].join())), [1, 1, 1, 1, 1, 1]);
      check("매매 방식 신호: 시험 자료에서 실제로 신호가 나온다 (빈 것끼리 비교한 게 아님)", yes(full.flat().length >= 5), 1);
      // 숏은 봉을 뒤집어 같은 함수로: 뒤집은 봉에서 찾은 롱 신호 수 = 원래 봉을 위아래로 뒤집어 다시 뒤집은 것과 같다
      const f2 = S.flipBars(S.flipBars(rw));
      check("봉 뒤집기 두 번 = 원래 봉", [f2[5].h, f2[5].l, f2[5].o, f2[5].c], [rw[5].h, rw[5].l, rw[5].o, rw[5].c]);
      // 그리기: 지표 9개가 가짜 차트 칸에서 오류 없이 그려지고 범례가 나오는지 (분봉·일봉 둘 다)
      const mkCtx = (tf) => {
        const mk = () => ({ data: [], setData(d) { this.data = d; }, update(pt) { this.data.push(pt); }, createPriceLine() {}, applyOptions() {} });
        return { tf, decimals: 2, replaying: false, replayEnd: null, info: { volume: true, rth: tf === "5m" ? [0, 86400] : null }, time: (t) => t, tfName: (t) => `${t}봉`, fmt: (v) => (v == null ? "—" : v.toFixed(2)), addLine: mk, addHist: mk, newPane: () => 1, attach() {}, setMarkers() {}, htf: () => null, htfKeyOf: () => (x) => x, dayKey: (t) => Math.floor(t / 86400), isRegular: () => true };
      };
      const bad = [];
      for (const tf of ["5m", "1D"]) {
        for (const id of GUIDE_ORDER) {
          try {
            const hd = IND[id].make(mkCtx(tf), wd({ id }));
            hd.render(rw, 0);
            hd.render(rw, rw.length - 1);
            const lg = hd.legend(rw.length - 1);
            if (!Array.isArray(lg) || !lg.length) bad.push(`${id} ${tf}: 범례 없음`);
            hd.legend(3);
          } catch (e) {
            bad.push(`${id} ${tf}: ${e.message}`);
          }
        }
      }
      if (bad.length) console.warn("[시험] 매매 방식 지표", bad);
      check(`매매 방식 지표 9개: 5분봉·일봉에서 오류 없이 그려지고 범례가 나온다${bad.length ? ` — ${bad.join(" / ")}` : ""}`, bad.length, 0);
      check("매매 방식 지표 18개 (0.28.0 나뇨띠 지표 · 0.32.0 고점·저점 % · 0.41.0 워뇨띠 지표 · 0.56.0 완브로 지표 · 0.61.0 순환매 세트 · 0.63.0 거가중 순환매 · 0.64.0 일목균형표 · 코너스 신호 포함): 설명서(쓰는 봉·보는 법)가 있고 지표 창 맨 위에 나온다", [GUIDE_ORDER.length, GUIDE_ORDER.filter((id) => EXPLAIN[id]?.one && /\[/.test(EXPLAIN[id].read)).length, yes(ORDER.slice(0, GUIDE_ORDER.length).join() === GUIDE_ORDER.join())], [18, 18, 1]);
      // 0.22.0 딱지: 신호를 내는 지표는 범례가 '롱 후보·숏 후보·쉼' 한 줄로 시작하고, 기본은 그 한 줄뿐 (자세한 글자는 설정에서)
      const SIG = ["regime", "sixma", "pull20", "setup50", "pistol", "lshape", "vwapswing", "barread"];
      const badgeOf = (id, detail) => {
        const hd = IND[id].make(mkCtx("5m"), wd({ id, params: { detail } }));
        hd.render(rw, 0);
        return hd.legend(rw.length - 1);
      };
      check("딱지: 신호 지표 8개의 범례 첫 칸이 롱·숏·쉼 딱지이고 이유가 적혀 있다", SIG.filter((id) => { const a = badgeOf(id, false)[0]; return ["long", "short", "rest"].includes(a?.badge) && a.value; }).length, 8);
      check("딱지: 기본은 딱지 한 줄만, '자세한 글자도 보기'를 켜면 더 나온다", [SIG.filter((id) => id === "regime" || badgeOf(id, false).length === 1).length, SIG.filter((id) => badgeOf(id, true).length > 1).length], [8, 8]);
      // 같은 자리 재실패: 근처에서 같은 방향 신호가 방금 손절선에 닿았으면 '조심' (막지는 않음)
      const { failedHere } = await import("../indicators/guides.js");
      const lb = [10, 9, 10, 10, 10].map((c, k) => ({ t: k * 60, o: c, h: c + 0.2, l: c - 0.2, c }));
      const sig = (i, entry = 10) => ({ i, entry, stop: entry - 0.5 });
      check("같은 자리 재실패: 앞 신호가 손절선에 닿았으면 참 · 멀리 떨어진 가격이면 아님 · 앞 신호가 안 닿았으면 아님", [yes(failedHere(lb, [sig(0)], sig(3))), yes(failedHere(lb, [sig(0)], sig(3, 12))), yes(failedHere(lb, [sig(2)], sig(4)))], [1, 0, 0]);
      // 신호 결과 (0.23.0): 익절선·손절선 중 먼저 닿은 쪽, 한 봉에서 둘 다면 손절, 아직이면 null
      const { outcomeOf } = await import("../indicators/guides.js");
      const ob = (rows) => rows.map(([h, l], k) => ({ t: k * 60, o: (h + l) / 2, h, l, c: (h + l) / 2 }));
      const ev = { i: 0, entry: 10, stop: 9, targets: [{ price: 12 }, { price: 11 }] };
      const oc = (r) => (r == null ? -1 : r.k * 10 + (r.win ? 1 : 0)); // 봉 번호×10 + (익절이면 1)
      check("신호 결과: 가장 가까운 익절선(11) 먼저 → ○ · 손절 먼저 → ✕ · 한 봉에서 둘 다 → ✕ · 아직 → 없음 · 숏도", [
        oc(outcomeOf(ob([[10, 10], [10.5, 9.5], [11.2, 10.4]]), ev)),
        oc(outcomeOf(ob([[10, 10], [10.2, 8.9]]), ev)),
        oc(outcomeOf(ob([[10, 10], [11.5, 8.5]]), ev)),
        oc(outcomeOf(ob([[10, 10], [10.5, 9.5]]), ev)),
        oc(outcomeOf(ob([[10, 10], [9.5, 8.8]]), { i: 0, entry: 10, stop: 11, targets: [{ price: 9 }] })),
      ], [21, 10, 10, -1, 11]);
      const SIGS = ["sixma", "pull20", "setup50", "pistol", "lshape", "vwapswing", "barread"];
      check("자동 멈춤: 신호 지표 7개가 이름표와 신호 목록을 준다", SIGS.filter((id) => { const hd = IND[id].make(mkCtx("5m"), wd({ id })); hd.render(rw, 0); return typeof hd.tag === "string" && Array.isArray(hd.signals()); }).length, 7);
      // 자동 피보: 저점이 먼저면 오른 움직임 → 0%는 고점, 100%는 저점, 50%는 한가운데
      const fb = [10, 11, 9, 12, 15, 14, 13].map((c, k) => ({ t: k * 60, o: c, h: c + 1, l: c - 1, c }));
      const af = S.autoFib(fb, 120);
      check("자동 피보: 오른 움직임이면 고점에서 아래로 잰다 (0% = 고점, 50% = 가운데, 100% = 저점)", [yes(af.up), af.price(0), af.price(0.5), af.price(1)], [1, 16, 12, 8]);
      const af2 = S.autoFib(S.flipBars(fb), 120);
      check("자동 피보: 내린 움직임이면 저점에서 위로 잰다", [yes(af2.up), af2.price(0), af2.price(1)], [0, -16, -8]);
      check("자동 피보: 그 봉까지만 본다 (뒤에 더 높은 고점이 있어도 안 씀)", S.autoFib(fb, 120, 3).H, 13);
      // 0.32.0 고점·저점 %: 5분봉, 범위 25분(봉 5개). 종가 130·100·110·105·98·92·95, 고가 = 종가+1, 저가 = 종가−1
      const pb = [130, 100, 110, 105, 98, 92, 95].map((c, k) => ({ t: k * 300, o: c, h: c + 1, l: c - 1, c }));
      const ph = S.pctFrom(pb, { range: 1500, span: 300 });
      check("고점·저점 %: 범위(25분 = 봉 5개) 안 고점 111 기준 · 지금 95 = −14.41% · 범위 밖 131은 안 씀 · 선 −5·−10·−15·−20 · −10% 선 = 111 × 0.90 = 99.9", [ph.idx, ph.from, ph.price, ph.n, ph.pct, ph.levels.length, ph.levels[1].price, yes(ph.short)], [2, 2, 111, 5, -14.41, 4, 99.9, 0], 0.01);
      const pl = S.pctFrom(pb, { range: 1500, span: 300, base: "lo", step: 5 });
      check("고점·저점 % 저점 기준: 저점 91 · 지금 +4.40% · 선은 범위 안 고점 111(+22%) 너머 한 칸 +25%까지 · +5% 선 = 95.55", [pl.idx, pl.price, pl.pct, pl.levels.length, pl.levels[0].price], [5, 91, 4.4, 5, 95.55], 0.01);
      const pe = S.pctFrom(pb, { end: 3, range: 1500, span: 300 });
      check("고점·저점 %: 그 봉까지만 본다 · 받은 봉이 범위보다 짧으면 short", [pe.idx, pe.price, pe.n, yes(pe.short)], [0, 131, 4, 1]);
      // 0.28.0 로그 피보 (양봉업자 강의 SOXX: 49.44 → 218.65를 로그로 나누면 0.5 = 103.97, 1.272 = 327.62, 2 = 966.99)
      const sx = [60, 49.44 + 1, 80, 120, 218.65 - 1, 200].map((c, k) => ({ t: k * 86400, o: c, h: c + 1, l: c - 1, c }));
      const lf = S.autoFib(sx, 120, sx.length - 1, true);
      check("자동 피보 로그: 0.5 = 103.97 · 1.272 = 327.62 · 2 = 966.99 · 지금(200) 되돌림 0.06", [lf.price(0.5), lf.price(-0.272), lf.price(-1), lf.back(200)], [103.97, 327.62, 966.99, 0.06], 0.01);
      const { fibPrice } = await import("../drawings/layer.js");
      check("그리기 피보: 일반 0.5 = 134.05 · 로그 0.5 = 103.97 · 로그 1.272 확장 = 327.62 (바닥 49.44 → 꼭대기 218.65)", [fibPrice(49.44, 218.65, 0.5, false), fibPrice(49.44, 218.65, 0.5, true), fibPrice(218.65, 49.44, 1.272, true)], [134.045, 103.97, 327.62], 0.01);
      // 0.28.0 나뇨띠 지표 (구름 상황판) — 바이낸스 BTCUSDT 3분봉 실제 봉으로 시험
      const CB = await import("../indicators/cloudboard.js");
      const mk3 = (rows) => rows.map(([o, h, l, c], k) => ({ t: k * 180, o, h, l, c, v: 1 }));
      // 0.76.0 2·4·6·8: 천 단위 T를 지나간 봉(저가 < T ≤ 고가)부터 10봉 동안 켜짐 · 닿음 = T ± 200 · ± 400 선에서 종가가 1.05 ATR 안이고,
      //   봉이 선을 지나거나 (여유 3달러) 꼬리가 20달러 안까지 갔다가 0.28 ATR 넘게 되돌아옴 · 반응 발생 = 닿음 + 같은 칸 앞 반응에서 6봉 이상 · 그 밖의 닿음 = 구간 관찰
      // 아래 ATR은 그 봉들의 실제 ATR(14)을 반올림한 값
      // 실제 봉 22:03~22:15: 22:09가 60,000을 지나감(종가 59,888 → 아래, 저가 59,824는 59,800까지 24달러 = 안 닿음) → 22:12 · 22:15가 59,800 선을 지남
      const lb3 = mk3([[60435.5, 60557.7, 60404.0, 60538.9], [60538.8, 60538.9, 60074.4, 60182.7], [60182.8, 60324.4, 59824.4, 59888.0], [59888.1, 60014.7, 59711.6, 59930.9], [59930.8, 60063.0, 59758.8, 59976.9]]);
      const lbA = [124, 148, 173, 182, 191];
      check("2·4·6·8: 22:06 = 1K 조건 대기 · 22:09 = 구간 반응 대기 · 22:12 = 6-8 반응 발생(새로 닿음) · 22:15 = 6-8 구간 관찰(계속 닿음)", [1, 2, 3, 4].map((k) => ["1K 조건 대기", "구간 반응 대기", "6-8 반응 발생", "6-8 구간 관찰"].indexOf(CB.ladderAt(lb3, lbA, k).text)), [0, 1, 2, 3]);
      const flat = mk3(Array(10).fill([59900, 59950, 59850, 59900]));
      const lfA = [...lbA, ...Array(10).fill(150)];
      check("2·4·6·8: 천 단위를 마지막으로 지난 봉(22:15)에서 9봉 뒤까지 켜짐, 10봉 뒤는 1K 조건 대기", [CB.ladderAt([...lb3, ...flat], lfA, 13).text === "구간 반응 대기", CB.ladderAt([...lb3, ...flat], lfA, 14).text === "1K 조건 대기"].map(yes), [1, 1]);
      // 실제 봉 22:54~23:27: 23:00이 60,400을 지나 바로 위에 마감 → 반응 · 23:03 = 관찰 · 23:15(고가 60,335, 선까지 65달러) = 대기 · 23:18(고가 60,385)은 60,400에 15달러 못 미쳤다가 93달러 되돌아옴 = 닿음, 6봉 뒤라 새 반응 → 23:21 · 23:27 = 관찰
      const up3 = mk3([[60057.1, 60068.9, 59980.1, 60001.0], [60001.0, 60015.4, 59918.1, 59986.9], [59986.9, 60475.8, 59953.7, 60402.5], [60402.6, 60408.6, 60232.7, 60256.6], [60256.6, 60270.6, 60168.8, 60237.0], [60237.0, 60375.0, 60187.5, 60316.5], [60316.6, 60352.7, 60258.7, 60295.5], [60295.3, 60335.5, 60255.0, 60335.2], [60335.2, 60385.0, 60280.1, 60292.0], [60291.6, 60399.0, 60286.4, 60389.7], [60389.6, 60457.7, 60352.2, 60382.6], [60382.6, 60484.2, 60370.0, 60398.4]]);
      const upA = [147, 144, 171, 171, 166, 168, 162, 157, 153, 150, 147, 144];
      const ladIs = (bars, a, want) => want.map(([k, text]) => yes(CB.ladderAt(bars, a, k).text === text));
      check("2·4·6·8 위로: 22:54 = 대기 · 23:00 = 2-4 반응 · 23:03 = 관찰 · 23:15 = 대기 · 23:18 = 꼬리만 다가갔다 되돌아온 새 반응 · 23:21 · 23:27 = 관찰", ladIs(up3, upA, [[0, "구간 반응 대기"], [2, "2-4 반응 발생"], [3, "2-4 구간 관찰"], [7, "구간 반응 대기"], [8, "2-4 반응 발생"], [9, "2-4 구간 관찰"], [11, "2-4 구간 관찰"]]), [1, 1, 1, 1, 1, 1, 1]);
      // 실제 봉 12:57~13:45: 13:00은 45,200을 지나지만 종가가 189달러 아래라 (1.05 ATR = 100) 안 닿음 → 13:06 · 13:24 · 13:42가 6봉 간격 반응, 13:15는 44,800을 지나 197달러 위에 마감 = 안 닿음
      const dn3 = mk3([[45160, 45190, 45120, 45173.4], [45173.4, 45203.7, 44966.1, 45011.3], [45011.2, 45144.3, 44938.8, 44976.4], [44976.3, 44988.9, 44564.3, 44655.4], [44655.3, 44771.7, 44606.4, 44684.5], [44684.5, 44775.3, 44642.7, 44760.7], [44760.6, 45040.0, 44744.7, 44997.0], [44997.0, 45007.6, 44836.9, 44901.6], [44901.5, 44942.0, 44852.2, 44887.7], [44887.7, 44903.4, 44688.5, 44803.1], [44803.1, 44822.7, 44722.0, 44728.1], [44728.1, 44891.6, 44700.0, 44851.3], [44851.4, 44863.7, 44797.2, 44848.5], [44848.5, 44887.0, 44769.3, 44776.8], [44776.6, 44853.7, 44750.0, 44825.1], [44825.1, 44874.0, 44666.0, 44687.3], [44687.3, 44729.4, 44611.3, 44627.1]]);
      const dnA = [84, 95, 103, 126, 128, 129, 141, 143, 139, 144, 141, 145, 139, 138, 135, 141, 139];
      const dnR = CB.ladderRun(dn3, dnA);
      check("2·4·6·8 아래로: 반응 발생 = 13:06 · 13:24 · 13:42 (6봉에 한 번, 화살표 자리) · 13:09 · 13:36 = 관찰 · 13:00 · 13:15 (선을 지났지만 멀리 마감) · 13:45 = 대기", [...dnR.flatMap((x, k) => (x.react ? [k] : [])), ...[[4, "6-8 구간 관찰"], [13, "6-8 구간 관찰"], [1, "구간 반응 대기"], [6, "구간 반응 대기"], [16, "구간 반응 대기"]].map(([k, t]) => yes(dnR[k].text === t))], [3, 9, 15, 1, 1, 1, 1, 1]);
      check("2·4·6·8: 미래 봉을 안 본다 (전체로 본 글자 = 그 봉까지만 본 글자)", yes([[dn3, dnA], [up3, upA], [lb3, lbA]].every(([bs, a]) => CB.ladderRun(bs, a).every((x, k) => x.text === CB.ladderAt(bs, a, k).text))), 1);
      // 0.71.0 구름 닿음 ✦ ◇: 봉 길이 100 (100 ~ 200), 선 하나만 움직임. 닿음 = 봉 길이의 2% 안, 가까이 = 30% 안
      const tb = (n) => Array.from({ length: n }, (_, k) => ({ t: k * 180, o: 150, h: 200, l: 100, c: 150 }));
      const touch = (line, line2 = null) => CB.cloudTouch(tb(line.length), line, line2 ?? line.map(() => null)).map((m) => `${m.i}${m.side > 0 ? "위" : "아래"}${m.hit ? "✦" : "◇"}`).join(" ");
      check("구름 닿음: 2만큼 위 = ✦ · 3 · 30만큼 위 = ◇ · 31만큼 위 = 없음 · 선이 위쪽 반에 들면 봉 위 · 아래쪽 반이면 봉 아래", [touch([202]) === "0위✦", touch([203]) === "0위◇", touch([230]) === "0위◇", touch([231]) === "", touch([160]) === "0위✦", touch([140]) === "0아래✦", touch([70]) === "0아래◇", touch([69]) === ""].map(yes), Array(8).fill(1));
      check("구름 닿음: 같은 표시가 이어지면 처음 한 번 · ✦ → ◇ → ✦는 바뀔 때마다 · 떨어졌다 오면 다시 · 두 선이 위아래로 닿으면 둘 다", [touch([190, 195, 180]) === "0위✦", touch([190, 220, 190]) === "0위✦ 1위◇ 2위✦", touch([190, 300, 190]) === "0위✦ 2위✦", touch([190], [110]) === "0위✦ 0아래✦"].map(yes), [1, 1, 1, 1]);
      check("구름 이격 글자: 위 0.8 ATR · 아래 7.3 ATR · 이격 큼 · 구름 안 (이격 큼은 2 ATR부터)", [CB.gapText(0.8) === "위 0.8 ATR", CB.gapText(-7.3) === "아래 7.3 ATR · 이격 큼", CB.gapText(0) === "구름 안", CB.gapText(1.4) === "위 1.4 ATR", CB.gapText(-2.2) === "아래 2.2 ATR · 이격 큼"].map(yes), [1, 1, 1, 1, 1]);
      // 일목 구름 (트레이딩뷰 기본 9·26·52, 26칸 앞으로): 고가 = 종가+1, 저가 = 종가−1, 종가 = 봉 번호 → 25봉 전의 가운데 값
      const lin = Array.from({ length: 120 }, (_, k) => ({ t: k * 60, o: k, h: k + 1, l: k - 1, c: k }));
      const ic = CB.ichimokuCloud(lin);
      // 100번 봉: 75번 봉 기준 전환선(67~75 가운데 71) · 기준선(50~75 가운데 62.5) → A = 66.75, 선행스팬B(24~75 가운데) = 49.5
      check("일목 구름: 100번 봉 A = 66.75 · B = 49.5 · 그 전 봉은 비어 있음(구름이 아직 없음)", [ic.a[100], ic.b[100], ic.b[75]], [66.75, 49.5, null]);
      check("구름 위치·이격: 위 → 롱 우세 · (종가 − 구름 위 끝) ÷ ATR", [CB.trendText(CB.cloudPos(70, 66.75, 49.5)) === "롱 우세", CB.cloudGap(70, 66.75, 49.5, 2), CB.cloudGap(40, 66.75, 49.5, 2), CB.cloudGap(60, 66.75, 49.5, 2)].map((v) => (typeof v === "boolean" ? yes(v) : v)), [1, 1.625, -4.75, 0]);
      // 0.76.0 큰 시간봉: 차트 봉이 시작할 때 이미 끝난 마지막 큰 봉의 종가 · 구름 (차트 봉 종가는 안 봄)
      const hb4 = [{ t: 0, c: 5 }, { t: 720, c: 30 }, { t: 1440, c: 15 }];
      const lo4 = Array.from({ length: 12 }, (_, k) => ({ t: k * 180, c: 999 }));
      check("큰 시간봉: 첫 큰 봉이 끝나기 전 = 없음 · 12분짜리 큰 봉이 끝난 다음 봉부터 그 봉 값 (구름 10 ~ 20: 5 = 아래 · 30 = 위) · 다음 큰 봉이 끝날 때까지 안 바뀜", CB.htfPos(lo4, hb4, [10, 10, 10], [20, 20, 20], 720).map((x) => (x == null ? "-" : x[0])).join("") === "----bbbbaaaa" ? 1 : 0, 1);
      // 0.76.0 시장 활동: ATR 배수의 평균에서 지금 봉을 뺀다
      const acA = [...Array(50).fill(10), 20];
      check("시장 활동: ATR = 지금 ATR ÷ 바로 앞 50봉 평균 (20 ÷ 10 = 2) · 앞 50봉이 모자라면 없음", [CB.activityAt(acA, null, 50).atr, CB.activityAt(acA, null, 49).atr], [2, null]);
      // 0.76.0 프랙탈 흐름 (ATR 10 고정): 0~9봉 1000 → 10~21봉 4씩 내려 952 (21봉은 위 꼬리 30이라 쉼에 못 듦) → 22~27봉 950 근처에서 쉼(고가~저가 폭 6) → 28봉부터
      const frMk = (tail) => {
        const c = [...Array(10).fill(1000), ...Array.from({ length: 12 }, (_, j) => 996 - 4 * j), 951, 952, 950, 951, 952, 951, ...tail];
        const b = mk3(c.map((x, j) => (j >= 22 && j < 28 ? [x, x + 2, x - 2, x] : [x, x + (j === 21 ? 30 : 3), x - 3, x])));
        return CB.fractalRun(b, c.map(() => 10)).map((x) => x.text);
      };
      const frS = (list, want) => want.map(([k, t]) => yes(list[k] === t));
      check("프랙탈 흐름: 6봉 쉰 다음 봉부터 하락 후 횡보 · 쉼 위로 마감 = 반대 이탈 6봉 · 그 뒤 조건 대기", frS(frMk([951, 965, ...Array(8).fill(965)]), [[27, "조건 대기"], [28, "하락 후 횡보"], [29, "반대 이탈 · 재검토"], [34, "반대 이탈 · 재검토"], [35, "조건 대기"]]), [1, 1, 1, 1, 1]);
      check("프랙탈 흐름: 쉼 아래로 마감 = 최근 하방 재개 · 쉼을 찾은 봉이 이미 위로 나가 있으면 바로 반대 이탈", [...frS(frMk([951, 940, 939]), [[28, "하락 후 횡보"], [29, "최근 하방 재개"], [30, "최근 하방 재개"]]), ...frS(frMk([965]), [[28, "반대 이탈 · 재검토"]])], [1, 1, 1, 1]);
      // 3분봉 18개: 움직임(12봉) + 쉼(6봉)을 볼 만큼 봉이 안 모여서 늘 조건 대기
      const frR = mk3([[46331.9, 46371, 46308, 46323], [46323, 46374, 46269.1, 46316.2], [46316.3, 46393.8, 46307, 46351.3], [46351.2, 46351.3, 46272.5, 46317.6], [46317.6, 46420, 46297.4, 46366.1], [46366.1, 46522.2, 46348.5, 46455.9], [46455.8, 46495.2, 46423.3, 46474.7], [46474.6, 46720.6, 46442.9, 46638.4], [46638.3, 46729.4, 46563, 46563], [46563, 46674.7, 46555, 46660.4], [46660.4, 46742.1, 46633.6, 46699], [46699, 46770.1, 46697.9, 46747.9], [46747.9, 46751.6, 46625, 46630], [46630.1, 46692.2, 46629.9, 46692], [46691.9, 46714.5, 46663.6, 46691.2], [46691.1, 46763.4, 46667.9, 46703], [46703, 46797.6, 46701, 46760.5], [46760.5, 46821.1, 46760.5, 46797.1]]);
      check("프랙탈 흐름: 움직인 봉이 모자라면(19봉까지) 늘 조건 대기 · 빈 봉이어도 안 죽음", [yes(CB.fractalRun(frR, frR.map(() => 120)).every((x) => x.state === "wait")), CB.fractalRun([], []).length], [1, 0]);
      // 0.76.0 매물영역: 8봉 고가~저가 (폭 ≤ 4.45 × ATR28, 순 이동 ≤ 폭의 0.505) · 종가가 0.1 × ATR14 넘게 벗어나면 끝 · 그 뒤 12봉이 더 끝나야 보임. ATR은 모두 10
      const zBox = (lo, n = 8) => Array(n).fill([lo + 5, lo + 10, lo, lo + 5]);
      const zMk = (rows) => { const b = mk3(rows); return { b, z: CB.zoneBoxes(b, b.map(() => 10), b.map(() => 10)) }; };
      const zA = zMk([...zBox(100), [104, 106, 98, 99.5], [99, 100, 88, 90], ...zBox(50, 40)]);
      check("매물영역 상자: 0~7봉 = 100~110 · 8번 봉 종가 99.5는 0.5만 밖이라 아직 안 벗어남 · 9번 봉(90)이 벗어난 봉 · 그다음 봉부터 새 상자 50~60", [zA.z.length, zA.z[0]?.s, zA.z[0]?.e, zA.z[0]?.lo, zA.z[0]?.hi, zA.z[0]?.k, zA.z[1]?.s, zA.z[1]?.lo], [2, 0, 7, 100, 110, 9, 10, 50]);
      check("매물영역: 벗어난 봉(9번) 뒤 12봉이 더 끝나야 보임 (21봉 = 없음 · 22봉 = 1개) · 아직 안 벗어난 상자는 안 보임", [CB.liveZones(zA.z, 21).count, CB.liveZones(zA.z, 22).count, CB.liveZones(zA.z, zA.b.length).count], [0, 1, 1]);
      const zD = zMk([...zBox(100), [100, 100, 88, 90], ...zBox(50, 20), [55, 130, 55, 120], [120, 121, 119, 120]]);
      check("매물영역: 아래로 벗어난 뒤 종가가 위로 뚫고 나가면(29번 봉) 지움 — 그 봉이 끝나기 전에는 보임", [zD.z[0]?.dead, CB.liveZones(zD.z, 29).list.some((z) => z.lo === 100) ? 1 : 0, CB.liveZones(zD.z, 30).list.some((z) => z.lo === 100) ? 1 : 0], [30, 1, 0]);
      check("매물영역: 순 이동이 폭의 절반을 조금 넘으면(10 가운데 6) 상자 아님 · 5면 상자 · 폭 45는 넓어서 아님 · 44는 상자", [[...zBox(100, 7).map(() => [100, 110, 100, 105]), [105, 110, 100, 106]], [...zBox(100, 7).map(() => [100, 110, 100, 105]), [105, 110, 100, 105]], Array(8).fill([120, 145, 100, 120]), Array(8).fill([120, 144, 100, 120])].map((r) => zMk(r).z.length), [0, 1, 0, 1]);
      check("매물영역: 살아 있는 상자와 새 상자 폭의 60%가 겹치면 새 상자를 버리고, 30%면 남김", [104, 107].map((lo) => zMk([...zBox(100), [110, 300, 110, 300], ...zBox(lo, 9)]).z.length), [1, 2]);
      const z5 = zMk([...[0, 1, 2, 3, 4].flatMap((k) => [...zBox(1000 - 100 * k), [1000 - 100 * k, 1000 - 100 * k, 940 - 100 * k, 950 - 100 * k]]), ...zBox(400, 20)]);
      const z5r = CB.liveZones(z5.z, z5.b.length);
      check("매물영역: 상자가 5개 살아 있어도 최근 4개만", [z5r.count, z5r.list.length, z5r.list[0]?.hi, z5r.list[3]?.lo], [4, 4, 910, 600]);
      check("가까운 영역: 거리가 같으면 먼저 생긴 상자 · 위치 글자 안 / 아래 / 위", [CB.nearestZone([{ lo: 100, hi: 120 }, { lo: 110, hi: 130 }], 115).z.lo, ...[[115, "안"], [90, "아래"], [140, "위"]].map(([c, w]) => yes(CB.nearestZone([{ lo: 100, hi: 120 }], c).where === w))], [100, 1, 1, 1]);
      // 미래 봉을 안 보나: 앞에서부터 자른 봉으로 센 상자 = 전체로 센 상자 (씨앗 고정 랜덤 봉 1,500개)
      let zSeed = 7;
      const zRnd = () => (zSeed = (zSeed * 16807) % 2147483647) / 2147483647;
      let px = 1000;
      const zr = Array.from({ length: 1500 }, (_, k) => { const o = px; px += (zRnd() - 0.5) * 12; return { t: k * 900, o, h: Math.max(o, px) + zRnd() * 5, l: Math.min(o, px) - zRnd() * 5, c: px }; });
      const zAll = CB.zoneBoxes(zr, C.atr(zr, 14), C.atr(zr, 28));
      const zTxt = (z, n) => CB.liveZones(z, n).list.map((x) => `${x.s}:${x.lo}`).join();
      const frAll = CB.fractalRun(zr, C.atr(zr, 14));
      check("매물영역 · 프랙탈: 미래 봉을 안 본다 (랜덤 봉 1,500개, 100봉마다 자른 결과 = 전체 결과) · 상자가 실제로 나옴", [yes([300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400].every((n) => { const b = zr.slice(0, n); return zTxt(CB.zoneBoxes(b, C.atr(b, 14), C.atr(b, 28)), n) === zTxt(zAll, n) && CB.fractalRun(b, C.atr(b, 14)).at(-1).text === frAll[n - 1].text; })), yes(zAll.length > 10)], [1, 1]);
      // 0.30.2: 1H·4H만 본다 — 11/25 16:06 BTCUSDT 3분봉은 지금 봉이 구름 위(롱 우세)인데 1H·4H 숏 → "큰 방향 숏 일치"
      check("관찰 기준: 1H·4H 둘 다 숏 = 숏 일치 · 둘 다 롱 = 롱 일치 · 엇갈림·구름 안 = 미일치 · 큰 시간봉 못 봄 = 데이터 대기", [CB.alignText("below", "below") === "큰 방향 숏 일치", CB.alignText("above", "above") === "큰 방향 롱 일치", CB.alignText("above", "below") === "큰 방향 미일치", CB.alignText("inside", "inside") === "큰 방향 미일치", CB.alignText(null, "below") === "큰 방향 데이터 대기"].map(yes), [1, 1, 1, 1, 1]);
      check("비트코인 달러만 2·4·6·8: bn:BTCUSDT · ok:BTC-USDT-SWAP 예 · bn:ETHUSDT · KRW-BTC 아니오", ["bn:BTCUSDT", "ok:BTC-USDT-SWAP", "bn:ETHUSDT", "KRW-BTC"].map((id) => yes(CB.isBtcUsd(id))), [1, 1, 0, 0]);
      const nhd = IND.nanyotti.make(mkCtx("5m"), wd({ id: "nanyotti" }));
      nhd.render(rw, 0);
      const pn = nhd.panel(rw.length - 1);
      check("나뇨띠 지표: 표 순서 (현재 추세 … 가까운 영역 + 익절 목표 — 0.67.0부터 기본 켬이라 10줄) + 한 줄 요약", [pn?.rows.map((r) => r.label).join("|") === "현재 추세|큰 시간봉|프랙탈|구름 이격|2·4·6·8|시장 활동|관찰 기준|매물영역|가까운 영역|익절 목표", !!pn?.summary].map(yes), [1, 1]);
      // 0.71.0 차트 표시: 끝난 봉까지만 · 설정으로 끄기 · 반응 화살표는 비트코인 달러 3분봉만
      const mkBtc = (tf, id, params) => { const h = IND.nanyotti.make({ ...mkCtx(tf), info: { id, volume: true } }, wd({ id: "nanyotti", params })); h.render(bt3, 0); return h.prims[h.prims.length - 1].marks; };
      const bt3 = [...Array.from({ length: 80 }, (_, k) => [45200, 45230, 45170, 45200]).map(([o, h, l, c]) => ({ o, h, l, c })), ...dn3].map((b, k) => ({ ...b, t: k * 180, v: 1 }));
      const kinds = (m, k) => m.filter((x) => x.kind === k).map((x) => x.i);
      const mAll = mkBtc("3m", "bn:BTCUSDT", {});
      check("나뇨띠 차트 표시: 화살표 = 반응 봉(83 · 89 · 95)이고 봉 아래 · ✦가 있음 · 봉 순서", [...kinds(mAll, "tick"), yes(mAll.filter((x) => x.kind === "tick").every((x) => x.side === -1)), yes(kinds(mAll, "star").length > 0), yes(mAll.every((x, k) => !k || mAll[k - 1].i <= x.i))], [83, 89, 95, 1, 1, 1]);
      check("나뇨띠 차트 표시 끄기: ✦ ◇ 끔 = 화살표만 · 화살표 끔 = ✦ ◇만 · 이더리움 · 5분봉은 화살표 없음", [yes(mkBtc("3m", "bn:BTCUSDT", { star: false }).every((x) => x.kind === "tick")), kinds(mkBtc("3m", "bn:BTCUSDT", { tick: false }), "tick").length, kinds(mkBtc("3m", "bn:ETHUSDT", {}), "tick").length, kinds(mkBtc("5m", "bn:BTCUSDT", {}), "tick").length, yes(kinds(mkBtc("5m", "bn:BTCUSDT", {}), "star").length > 0)], [1, 0, 0, 0, 1]);
      // ── 0.66.0 나뇨띠 앞쪽 구름 · 익절 목표 ──
      const t1 = CB.cloudTarget(40, -4.75, 66.75, 49.5);
      const t2 = CB.cloudTarget(90, 3, 66.75, 49.5);
      check("익절 목표: 구름 아래 2 ATR 넘게 = 롱 · 구름 아래 끝 · 거리 % / 위 = 숏 · 구름 위 끝 / 2 ATR 안 · 이격 없음 · 구름 없음 = 없음", [yes(t1?.side === "long"), t1?.price, t1?.pct, yes(t1?.edge === "구름 아래 끝"), yes(t2?.side === "short"), t2?.price, yes(t2?.edge === "구름 위 끝"), yes(CB.cloudTarget(60, -1.99, 66.75, 49.5) === null), yes(CB.cloudTarget(60, null, 66.75, 49.5) === null), yes(CB.cloudTarget(40, -2, null, 49.5) === null)], [1, 49.5, 23.75, 1, 1, 66.75, 1, 1, 1, 1]);
      const { NYT_TP } = await import("../indicators/guides.js");
      const nyMk = (params) => IND.nanyotti.make(mkCtx("3m"), wd({ id: "nanyotti", params }));
      check("나뇨띠 오른쪽 여백: 기본 26칸 (앞쪽 구름 켬) · 앞쪽 구름 끔 / 여백 넓히기 끔 / 구름 선 끔 = 안 늘림 · 익절 목표는 채점 불합격이지만 보기용이라 기본 켬 (0.67.0)", [nyMk({}).rightPad, nyMk({ ahead: false }).rightPad, nyMk({ pad: false }).rightPad, nyMk({ cloud: false }).rightPad, yes(NYT_TP.pass), yes(wd({ id: "nanyotti" }).params.tp)], [26, 0, 0, 0, 0, 1]);
      // lin (종가 = 봉 번호, 고가 +1 · 저가 −1, ATR 2): 봉 i 자리 구름 A = i − 33.25 · B = i − 50.5 → 늘 구름 위로 크게 벌어짐 → 숏 목표 = 다음 봉 자리 구름 위 끝
      const nyT = nyMk({ tp: true });
      nyT.render(lin, 0);
      const tRow = (hd, i) => hd.panel(i)?.rows.find((r) => r.label === "익절 목표")?.value ?? "";
      const ah = nyT.prims[0]?.src;
      check("나뇨띠 익절 목표 켬: 표 맨 아래 10번째 줄 · 100번 봉 = 101번 봉 자리 위 끝 67.75 · 맨 끝 봉 = 앞쪽 첫 칸 86.75 · 앞쪽 구름 25칸 (끝 칸 A 110.75 · B 93.5 = 맨 끝 봉으로 계산)", [yes(nyT.panel(100)?.rows[9]?.label === "익절 목표"), yes(tRow(nyT, 100) === "67.75 (−32.25%) · 구름 위 끝"), yes(tRow(nyT, 119).startsWith("86.75 ")), ah?.n, ah?.fa.length, ah?.fa[0], ah?.fa[24], ah?.fb[24]], [1, 1, 1, 120, 25, 86.75, 110.75, 93.5]);
      // 미래를 안 보나: 101봉만 준 것(리플레이에서 100번 봉까지 잘린 것)과 전체가 99번 봉 목표가 같고, 앞쪽 끝 칸은 100번 봉으로 계산
      const nyS = nyMk({ tp: true });
      nyS.render(lin.slice(0, 101), 0);
      const ltk = lin.map((b) => ({ ...b }));
      const nyK = nyMk({});
      nyK.render(ltk, 0);
      ltk[119] = { ...ltk[119], h: 200 };
      nyK.render(ltk, 119);
      check("나뇨띠 앞쪽 구름 · 익절 목표: 미래 봉 안 봄 (101봉만 = 전체의 99번 봉 목표 · 앞쪽 끝 칸 A 91.75) · 진행 중 봉이 움직이면 앞쪽 끝 칸만 바뀜 (고가 200 → A 150.75 · B 133.5)", [yes(tRow(nyS, 99) !== "" && tRow(nyS, 99) === tRow(nyT, 99)), nyS.prims[0]?.src.fa[24], nyK.prims[0]?.src.fa[24], nyK.prims[0]?.src.fb[24], nyK.prims[0]?.src.fa[23]], [1, 91.75, 150.75, 133.5, 109.75]);
      // ── 0.41.0 워뇨띠 지표: 1시간 변화 · 급변 끝 신호 · 사다리 1:2:3 · 보수적 진행 ──
      const WY = await import("../indicators/wonyotti.js");
      const m5 = (cs) => cs.map((c, k) => ({ t: k * 300, o: c, h: c, l: c, c }));
      const wch = WY.hourChanges(m5([...Array(12).fill(100), 110]));
      const wgap = WY.hourChanges([{ t: 0, c: 100 }, { t: 10800, c: 120 }]);
      check("워뇨띠 1시간 변화: 12봉(1시간) 전 대비 +10% · 1시간이 안 찼으면 없음 · 2시간 넘게 빈 곳을 건너면 없음", [wch[12], wch[11], wgap[1]], [0.1, null, null]);
      // 시험 봉 (5분봉): 0~399 = 100 ± 0.3 물결 (평소 1시간 움직임 약 0.4%) → 400~411 = 봉마다 −0.4 급락 → 412~459 바닥에서 쉼 → 460~471 또 급락 → 쉼
      const wcs = [];
      for (let k = 0; k < 521; k++) wcs.push(k < 400 ? 100 + 0.3 * Math.sin(k / 5) : (k >= 400 && k < 412) || (k >= 460 && k < 472) ? wcs[k - 1] - 0.4 : wcs[k - 1]);
      const wsp = wcs.map((c, k) => { const o = k ? wcs[k - 1] : c; return { t: k * 300, o, c, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, v: 1 }; });
      const sp = WY.findSpikes(wsp);
      check("급변 끝 신호: 급락 두 번에 롱 신호 두 번 (첫 급락은 400번 봉 · 두 번째는 460~462번) · 계속 내리는 봉은 30분 안이라 새 신호 아님 · 물결에서는 없음", [sp.length, sp.filter((s) => !s.short).length, sp[0]?.i, yes(sp[1]?.i >= 460 && sp[1]?.i <= 462)], [2, 2, 400, 1]);
      check("급변 끝 신호: 미래 봉을 안 본다 (430번 봉까지만 준 것 = 전체에서 430번까지) · from부터만 내도 30분 앞을 보고 같은 신호", [sp.filter((s) => s.i <= 430).map((s) => s.i).join() === WY.findSpikes(wsp, { upto: 430 }).map((s) => s.i).join(), sp.filter((s) => s.i >= 450).map((s) => s.i).join() === WY.findSpikes(wsp, { from: 450 }).map((s) => s.i).join(), WY.findSpikes(wsp, { from: 405 }).length === 1].map(yes), [1, 1, 1]);
      const wmir = wsp.map((b) => ({ ...b, o: 10000 / b.o, c: 10000 / b.c, h: 10000 / b.l, l: 10000 / b.h }));
      const spm = WY.findSpikes(wmir);
      check("급변 끝 신호: 위아래를 뒤집은 봉(급등)에서는 숏 신호 두 번 · 숏 끄면 없음", [spm.length, spm.filter((s) => s.short).length, WY.findSpikes(wmir, { shorts: false }).length], [2, 2, 0]);
      const g400 = WY.spikeCheck(wsp, 400);
      const g300 = WY.spikeCheck(wsp, 300);
      check("조건 확인 (기다리는 중 글자): 400번 봉 = 롱 쪽 평소의 2배 넘음 ✓ · 1시간 바닥 ✓ · 하루 아래쪽 ✓ · 300번 봉(물결) = 2배 안 됨", [yes(!g400.short), yes(g400.x >= 2), yes(g400.edge1), yes(g400.edge24), yes(g300.x < 2)], [1, 1, 1, 1, 1]);
      const lp = WY.ladderPlan({ entry: 100 });
      check("사다리 롱 100: ① 100 · ② 99.6 · ③ 99.2 · 손절 98.5 · 익절 = 찬 칸 평단 +0.3% (1칸 100.3 · 2칸 100.0325 · 3칸 99.7651)", [...lp.steps.map((s) => s.price), lp.stop, ...lp.tpAt], [100, 99.6, 99.2, 98.5, 100.3, 100.0325333, 99.7650667], 1e-6);
      const lps = WY.ladderPlan({ entry: 100, short: true });
      const lpx = WY.ladderPlan({ entry: 100 }, { sl: 0.6 });
      check("사다리 숏 100: ② 100.4 · ③ 100.8 · 손절 101.5 · 1칸 익절 99.7 / 손절 0.6%면 손절 너머의 ③은 안 씀", [lps.steps[1].price, lps.steps[2].price, lps.stop, lps.tpAt[0], ...lpx.steps.map((s) => yes(s.ok)), lpx.tpAt[2]], [100.4, 100.8, 101.5, 99.7, 1, 1, 0, lpx.tpAt[1]], 1e-9);
      const wb = (rows) => rows.map(([h, l, c], k) => ({ t: k * 300, o: c, h, l, c }));
      const L0 = { i: 0, short: false, entry: 100 };
      const rA = WY.runLadder(wb([[100, 100, 100], [100.4, 99.9, 100.2]]), L0);
      const rB = WY.runLadder(wb([[100, 100, 100], [100.5, 99.5, 100], [100.1, 99.9, 100]]), L0);
      const rC = WY.runLadder(wb([[100, 100, 100], [100, 98.4, 98.6]]), L0);
      check("사다리 진행: 1칸에서 익절 100.3 → 평단 +0.3% · 계획 전체 +0.05% (1/6만 들었으니)", [rA.end.k, yes(rA.end.kind === "tp"), rA.end.price, rA.end.ret, rA.end.full], [1, 1, 100.3, 0.3, 0.05], 1e-9);
      check("사다리 진행: ②가 찬 봉에서는 위로 익절선에 닿아도 익절로 안 셈 (봉 안 순서를 모름) → 다음 봉에서 2칸 익절 · 계획 전체 +0.15%", [rB.end.k, rB.stage, yes(rB.end.kind === "tp"), rB.end.full], [2, 2, 1, 0.15], 1e-9);
      check("사다리 진행: 한 봉에 ②③이 차고 손절까지 → 3칸 손절, 평단 99.4667 대비 −0.97%", [rC.end.k, rC.stage, yes(rC.end.kind === "sl"), rC.end.ret], [1, 3, 1, -0.9718499], 1e-6);
      const flatW = wb(Array(14).fill([100.05, 99.95, 100]));
      const rD = WY.runLadder(flatW, L0, { hold: 1 });
      const rD2 = WY.runLadder(flatW, L0, { hold: 1 }, 11, 11);
      const rB1 = WY.runLadder(wb([[100, 100, 100], [100.5, 99.5, 100], [100.1, 99.9, 100]]), L0, {}, 1);
      check("사다리 시간 정리: 1시간이면 12번 봉 종가로 정리 · 11번 봉까지만 보면 아직 (5분 남음) · 1번 봉까지만 보면 2칸 들고 있음 (미래 안 봄)", [rD.end.k, yes(rD.end.kind === "time"), yes(rD2.end == null), rD2.left, yes(rB1.end == null), rB1.stage, rB1.avg], [12, 1, 1, 300, 1, 2, 99.7333333], 1e-6);
      const rF = WY.runLadder(wb([[100, 100, 100], [100.1, 99.6, 99.8]]), { i: 0, short: true, entry: 100 });
      check("사다리 숏: 99.7 익절 → 평단 +0.3%", [yes(rF.end.kind === "tp"), rF.end.ret], [1, 0.3], 1e-9);
      const ls1 = WY.ladderStats([rA, rC, rB], 1);
      const ls2 = WY.ladderStats([rA, rC, rB], 2);
      check("지난 성적: 그 봉까지 끝난 것만 셈 (1번 봉 = 이김 1 · 짐 1, 2번 봉 = 이김 2 · 짐 1, 평균 −0.2573%)", [ls1.w, ls1.l, ls2.w, ls2.l, ls2.avg], [1, 1, 2, 1, (0.05 - 0.9718499 + 0.15) / 3], 1e-6);
      const why = (hd, i) => hd.legend(i)[0];
      const whd = IND.wonyotti.make(mkCtx("5m"), wd({ id: "wonyotti" }));
      whd.render(wsp, 0);
      const wl = [400, 402, 405].map((i) => why(whd, i));
      check("워뇨띠 지표 딱지: 400번 봉 = ▲ 롱 ① 1칸 진입 · 402번 = 3칸 들고 있음 · 405번 = ✕ 손절로 끝 (404번 봉에서) · 신호 목록 2개", [yes(wl[0].badge === "long" && /① 1칸 진입/.test(wl[0].label)), yes(/3칸 들고 있음/.test(wl[1].label)), yes(wl[2].badge === "rest" && /손절로 끝/.test(wl[2].label)), whd.signals().length, yes(Math.abs(whd.signals()[0].stop - wsp[400].c * 0.985) < 1e-9)], [1, 1, 1, 2, 1]);
      const whd1 = IND.wonyotti.make(mkCtx("1D"), wd({ id: "wonyotti" }));
      whd1.render(wsp, 0);
      check("워뇨띠 지표: 1·3·5·15분봉 전용 (일봉이면 쉼 + 안내, 신호 없음)", [yes(why(whd1, 400).badge === "rest" && /분봉/.test(why(whd1, 400).value)), whd1.signals().length], [1, 0]);
      // ── 0.42.0 거래량 평소의 몇 배 (딱지에 보여 주기만) · 사다리 손익비 ──
      const wvol = wsp.map((b, k) => ({ ...b, v: k >= 389 && k <= 400 ? 5 : 1 }));
      check("거래량 평소의 몇 배: 1시간(12봉) 거래량 ÷ 지난 7일 1시간 거래량 가운데 값 → 389~400번 봉만 5배면 400번 = 5배 · 412번(1시간 지남) = 1배 · 고르면 1배", [WY.volumeX(wvol, 400), WY.volumeX(wvol, 412), WY.volumeX(wsp, 400)], [5, 1, 1], 1e-12);
      const wnov = wsp.map(({ v, ...b }) => b);
      check("거래량 평소의 몇 배: 거래량이 없는 종목 · 하루치(1시간 24개) 안 되는 앞쪽 봉 → 없음", [WY.volumeX(wnov, 400), WY.volumeX(wsp, 100)], [null, null]);
      const wrr = WY.ladderRR();
      const avg3 = 596.8 / 6;
      check("사다리 손익비 (수수료 빼기 전): 1칸 0.3 ÷ 1.5 = 0.2 → 본전 승률 83.3% · 3칸 평단 99.467 → 0.309 → 76.4% · 손절 0.6%면 ③을 안 써서 2칸까지", [wrr.length, wrr[0].rr, wrr[0].need, wrr[2].rr, wrr[2].need, WY.ladderRR({ sl: 0.6 }).length], [3, 0.2, 1 / 1.2, (avg3 * 0.003) / (avg3 - 98.5), 1 / (1 + (avg3 * 0.003) / (avg3 - 98.5)), 2], 1e-9);
      check("워뇨띠 딱지에 거래량 평소의 몇 배: 400번 신호 = '거래량 평소의 1.0배' · 300번 기다리는 중에도 · 지난 성적에 이긴 %", [yes(/거래량 평소의 1\.0배/.test(wl[0].value)), yes(/기다리는 중.*거래량 평소의 1\.0배/.test(why(whd, 300).value)), yes(/이김 \d+ \(\d+%\)/.test(why(whd, 520).value))], [1, 1, 1]);
      // ── 0.45.0 급변 기준 1·4·24시간 (켠 것 중 하나라도) · 따라 숏 ──
      const toH1 = (bs) => {
        const o = [];
        for (const b of bs) {
          const t = Math.floor(b.t / 3600) * 3600;
          const c = o[o.length - 1];
          if (!c || c.t !== t) o.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 });
          else {
            c.h = Math.max(c.h, b.h);
            c.l = Math.min(c.l, b.l);
            c.c = b.c;
            c.v += b.v ?? 0;
          }
        }
        return o;
      };
      const wk = (cs, vol) => cs.map((c, k) => { const o = k ? cs[k - 1] : c; return { t: k * 300, o, c, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, v: vol ? vol(k) : 1 }; });
      const w48 = m5([...Array(48).fill(100), 110]);
      check("4시간 변화: 48봉(4시간) 전 대비 +10% · 4시간이 안 찼으면 없음", [WY.windowChanges(w48, 49, 4 * 3600)[48], WY.windowChanges(w48, 49, 4 * 3600)[47]], [0.1, null], 1e-12);
      const hh = Array.from({ length: 40 }, (_, k) => ({ t: k * 3600, o: 0, h: 0, l: 0, c: 100 * 1.001 ** k }));
      const hm = WY.hourlyMoves(hh, 4);
      check("평소 4시간 움직임 (1시간봉): 1시간마다 잰 |4시간 변화|의 가운데 = 1.001⁴ − 1 · 표본(36개)이 모자라면 없음", [WY.typicalAt(hm, 40 * 3600, 7 * 86400, 24), WY.typicalAt(hm, 40 * 3600, 7 * 86400, 37)], [1.001 ** 4 - 1, null], 1e-12);
      // 물결 400봉 → 48봉 동안 봉마다 −0.03 (1시간씩은 평소만큼) → 40분 반등 → 또 봉마다 −0.05
      const wa = [];
      for (let k = 0; k < 600; k++) wa.push(k < 400 ? 100 + 0.3 * Math.sin(k / 5) : k < 448 ? wa[k - 1] - 0.03 : k < 456 ? wa[k - 1] + 0.05 : k < 500 ? wa[k - 1] - 0.05 : wa[k - 1]);
      const wab = wk(wa);
      const wah = toH1(wab);
      const s4 = WY.findSpikes(wab, { wins: [4], h1: wah });
      check("급변 기준 4시간: 1시간 기준만이면 신호 없음 · 4시간 켜면 424번 · 반등 뒤 또 내린 463번은 4시간 안이라 '추가' · 1시간봉이 없으면 4시간은 못 잼", [WY.findSpikes(wab).length, s4.length, s4[0]?.i, yes(!s4[0]?.add), s4[1]?.i, yes(s4[1]?.add), yes(s4.every((s) => s.hits.length === 1 && s.hits[0].w === 4 && s.hits[0].x >= 2)), WY.findSpikes(wab, { wins: [4] }).length], [0, 2, 424, 1, 463, 1, 1, 0]);
      const s4f = WY.findSpikes(wab, { wins: [4], h1: wah, from: 450 });
      check("급변 기준: 1·4시간 켜면 하나라도 맞은 424·463번 · from부터만 내도 4시간 앞을 봐서 463번 '추가' 그대로 · 24시간은 1시간봉 168개(7일)도 없으면 안 잼", [yes(WY.findSpikes(wab, { wins: [1, 4], h1: wah }).map((s) => s.i).join() === "424,463"), s4f.length, s4f[0]?.i, yes(s4f[0]?.add), WY.findSpikes(wab, { wins: [24], h1: wah }).length], [1, 1, 463, 1, 0]);
      const g4 = WY.spikeCheck(wab, 430, { wins: [1, 4], h1: wah });
      check("조건 확인 (기다리는 중 글자): 430번 봉 = 1시간은 평소의 1배 남짓 · 4시간은 2배 넘음 → 롱 쪽, 가장 크게 움직인 4시간 기준", [yes(!g4.short), g4.w, g4.wins.length, yes(g4.wins[0].x < 2), yes(g4.wins[1].x >= 2)], [1, 4, 2, 1, 1]);
      let w4marks = [];
      const w4hd = IND.wonyotti.make({ ...mkCtx("5m"), htf: (t) => (t === "1h" ? wah : null), setMarkers: (_, m) => (w4marks = m) }, wd({ id: "wonyotti", params: { w4: true } }));
      w4hd.render(wab, 0);
      check("워뇨띠 지표 4시간 켬: 신호 424·463번 · 화살표에 맞은 기준 '롱 ① 4h'와 '추가' · 기다리는 중에 1시간·4시간 둘 다", [yes(w4hd.signals().map((e) => e.i).join() === "424,463"), yes(w4marks.some((m) => m.text === "롱 ① 4h")), yes(w4marks.some((m) => m.text === "롱 ① 4h 추가")), yes(/1시간 .*✗ · 4시간 /.test(why(w4hd, 300).value))], [1, 1, 1, 1]);
      check("워뇨띠 지표: 1시간봉을 아직 못 읽었으면 기다리는 중에 '1시간봉 읽는 중' (따라 숏이 기본으로 켜져 있어서)", yes(/1시간봉 읽는 중/.test(why(whd, 300).value)), 1);
      // 따라 숏: 17일 조용한 물결 끝에 12봉 급락 (봉마다 −0.4, 거래량 30) → 쉼
      const FN = 17 * 288;
      const wf = [];
      for (let k = 0; k < FN + 120; k++) wf.push(k < FN ? 100 + 0.3 * Math.sin(k / 5) : k < FN + 12 ? wf[k - 1] - 0.4 : wf[k - 1]);
      const wfb = wk(wf, (k) => (k >= FN && k < FN + 12 ? 30 : 1));
      const wfh = toH1(wfb);
      const fsg = WY.findFollowShorts(wfb, { h1: wfh });
      const f0 = fsg[0] ?? { i: FN, entry: 1, stop: 1 };
      check("따라 숏: 조용하던 끝 급락 3번째 봉에 1번 (1시간 평소의 3배 · 거래량 5배 넘음 · ATR 평소 수준) · 손절 = 최근 1시간 고점 · 1시간봉이 없으면 안 냄", [fsg.length, f0.i - FN, yes(f0.x >= 3 && f0.vx >= 5 && f0.ar < 1.3), f0.stop, WY.findFollowShorts(wfb).length], [1, 2, 1, Math.max(...wfb.slice(FN + 2 - 11, FN + 3).map((b) => b.h)), 0], 1e-9);
      const frun = WY.runFollow(wfb, f0);
      const fmid = WY.runFollow(wfb, f0, {}, f0.i + 10);
      check("따라 숏 진행: 손절에 안 닿으면 4시간(48봉) 뒤 종가로 정리 → 진입 대비 + · 10봉째까지만 보면 아직 (3시간 10분 남음)", [frun.end?.k - f0.i, yes(frun.end?.kind === "time"), frun.end?.ret, yes(fmid.end == null), fmid.left], [48, 1, (1 - wf[FN + 11] / wf[FN + 2]) * 100, 1, 38 * 300], 1e-9);
      const fsl = WY.runFollow(wb([[100, 100, 100], [101.2, 99.9, 101]]), { i: 0, entry: 100, stop: 101 });
      check("따라 숏 손절: 고가가 손절선 101에 닿으면 손절 −1%", [yes(fsl.end?.kind === "sl"), fsl.end?.ret, fsl.end?.full], [1, -1, -1], 1e-9);
      const fctx = { ...mkCtx("5m"), htf: (t) => (t === "1h" ? wfh : null) };
      const fhd = IND.wonyotti.make(fctx, wd({ id: "wonyotti" }));
      fhd.render(wfb, 0);
      const fl = why(fhd, f0.i);
      const fhdOff = IND.wonyotti.make(fctx, wd({ id: "wonyotti", params: { follow: false } }));
      fhdOff.render(wfb, 0);
      // ── 0.56.0 완브로 인생풀롱 지표: 주봉 다이버 프레임 → 빵덩어리 → 일봉 RSI 30 (마감된 봉만) ──
      {
        const WBm = await import("../indicators/wanbro.js");
        const DAY = 86400;
        const SPW = { W: 7 * DAY, D: DAY, H: 4 * 3600 };
        check("완브로 끝난 봉 수: t + 봉 길이 ≤ 지금 → 0·100 끝, 200은 진행 중 · 빈 목록 0", [WBm.closedCount([{ t: 0 }, { t: 100 }, { t: 200 }], 100, 250), WBm.closedCount([], 100, 250), WBm.closedCount([{ t: 0 }], 100, 100)], [2, 0, 1]);
        const rb = [...Array(60).fill(50), 72, 78, 82, 85, 60, 75, 81, ...Array(70).fill(50), 71, 77, 60];
        check("빵덩어리: 60일 동안 70 못 넘다가 70 구간에서 처음 80 넘은 날 1번 (62번) · 바로 뒤 81은 60일 안 깨끗해서 아님 · 77까지만 간 구간은 아님", WBm.breadDays(rb), [62]);
        const fr = [{ c: 10 }, { c: 11 }, { c: 10.5 }, { c: 12 }, { c: 11.8 }, { c: 13 }];
        check("진행 중 RSI: 끝난 봉 n개 + 지금 가격 = 봉 하나 더 있는 RSI (지금 가격 = 다음 종가면 같은 값) · 모자라면 없음", [WBm.formingRsi(fr, 5, 13, 3), WBm.formingRsi(fr, 2, 13, 3)], [C.rsi(fr, 3)[5], null], 1e-12);
        // 손으로 만든 계산 한 벌: 주봉 4개 (1번 주 바닥 상다, 2번 주에 확정) · 일봉 28개 (15번 빵덩어리 85, 20번 RSI 25) · 200일선 +2%
        const hW = [0, 1, 2, 3].map((k) => ({ t: k * 7 * DAY, c: 100 }));
        const hD = [...Array(28)].map((_, d) => ({ t: d * DAY, c: 100 }));
        const hDr = hD.map((_, d) => (d === 15 ? 85 : d === 20 ? 25 : 50));
        const hm = (o) => ({ o: WBm.WB_DEF, sp: SPW, W: hW, D: hD, H: null, Wr: [40, 45, 50, 55], Dr: hDr, Hr: [50, 25, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50], w20: [], w50: [], d200: hD.map((_, d) => (d === 20 ? 100 / 1.02 : null)), frames: [{ kind: "bull", a: 0, b: 1, conf: 2 }], bread: [15], h4bull: [], ...o });
        const L = (m, w, d, h) => WBm.lightAt(m, w, d, h).kind;
        check("신호등: 상다 확정 뒤 + 바닥 주 이후 빵덩어리 + 일봉 RSI 25 = 초록(★ 200일선 +2%) · 다이버 확정 전 주 = 프레임 없음 · 빵덩어리가 바닥 주보다 앞이면 빵 전 · 일봉 50 = 기다림 · 4H 25 = 노랑", [L(hm(), 2, 20, -1) === "green", WBm.lightAt(hm(), 2, 20, -1).star, L(hm(), 1, 20, -1) === "none", L(hm({ bread: [3] }), 2, 20, -1) === "pre", L(hm(), 2, 19, 0) === "wait", L(hm(), 2, 19, 1) === "yellow"].map(yes), [1, 1, 1, 1, 1, 1]);
        const bear = { frames: [{ kind: "bear", a: 0, b: 1, conf: 2 }], h4bull: [{ kind: "bull", a: 4, b: 7, conf: 10 }] };
        check("신호등: 하락 프레임 + 일봉 RSI 25 = 빨강 · 일봉 50이면 쉼 · 최근 6개 4시간봉 안에 4H 상다 확정 = 회색 (12번 봉: 10번 확정 → 회색, 16번 봉 → 쉼)", [L(hm(bear), 2, 20, 12) === "red", L(hm(bear), 2, 19, 0) === "rest", L(hm(bear), 2, 19, 12) === "gray", L(hm(bear), 2, 19, 16) === "rest"].map(yes), [1, 1, 1, 1]);
        check("함정2: 상승 프레임에서 일봉 RSI 80 이상 이틀 이어서 → 참 · 하루만이면 거짓", [yes(WBm.strongAt(hm({ Dr: hD.map((_, d) => (d === 14 || d === 15 ? 85 : 50)) }), 2, 15)), yes(WBm.strongAt(hm(), 2, 15))], [1, 0]);
        // 4H 저점 후보: 4시간봉 RSI 50 → 25·20·28 (눌림) → 35 (올라옴) → 저점 90 · 그 뒤 종가 89로 깨짐. 일봉 RSI가 30 아래로 가면 후보 아님
        const H0 = 7 * DAY;
        const hH = [[100, 99], [96, 95], [92, 90], [94, 92], [96, 93], [97, 95], [89, 88], [90, 89]].map(([c, l], k) => ({ t: H0 + k * 4 * 3600, c, l }));
        const lm = (dr) => ({ ...hm({ frames: [{ kind: "bull", a: 0, b: 0, conf: 0 }] }), H: hH, Hr: [50, 25, 20, 28, 35, 50, 40, 40], Dr: hD.map(() => dr) });
        check("4H 저점 후보: 눌림(1~4번 봉) 최저 90 · 4번 봉에 확정 · 6번 봉 종가 89 < 90 → 깨짐 · 5번 봉까지만 보면 안 깨짐 · 그동안 일봉 RSI 25면 후보 아님", [yes(JSON.stringify(WBm.frameLows(lm(50))) === JSON.stringify([{ s: 1, e: 4, low: 2, price: 90, broken: 6 }])), WBm.frameLows(lm(50), 5)[0]?.broken, WBm.frameLows(lm(25)).length], [1, -1, 0]);
        // 가짜 코인 4년 반치: 오름 → 급락(1차 바닥) → 반등 → 천천히 더 낮은 바닥(주봉 상다) → 급등(빵덩어리) → 눌림(일봉 30) → … → 하다 → 하락 (+ 무작위 흔들림)
        // 주봉·4시간봉은 일봉으로 만든다
        let sd = 5;
        const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
        const SEG = [[200, 0.002], [70, -0.012], [70, 0.006], [140, -0.0035], [40, 0.0005], [80, 0.012], [30, -0.015], [170, 0.004], [60, 0.012], [60, -0.006], [140, 0.0035], [90, -0.008], [70, -0.012], [70, 0.006], [140, -0.0035], [40, 0.0005], [80, 0.012], [30, -0.015], [60, 0.004]];
        const wD = [];
        let px = 100;
        for (const [cnt, g] of SEG) {
          for (let k = 0; k < cnt; k++) {
            const o = px;
            px *= Math.exp(g + (rnd() - 0.5) * 0.02);
            wD.push({ t: wD.length * DAY, o, h: Math.max(o, px) * 1.01, l: Math.min(o, px) * 0.99, c: px, v: 1 });
          }
        }
        const wW = [];
        for (const b of wD) {
          const t = Math.floor(b.t / (7 * DAY)) * 7 * DAY;
          const x = wW[wW.length - 1];
          if (x?.t === t) Object.assign(x, { h: Math.max(x.h, b.h), l: Math.min(x.l, b.l), c: b.c });
          else wW.push({ ...b, t });
        }
        const wH = wD.flatMap((b) => [...Array(6)].map((_, k) => {
          const o = b.o + ((b.c - b.o) * k) / 6;
          const c = b.o + ((b.c - b.o) * (k + 1)) / 6;
          return { t: b.t + k * 4 * 3600, o, c, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996 };
        }));
        const mF = WBm.buildModel({ W: wW, D: wD, H: wH }, SPW);
        const cutT = 1200 * DAY;
        const closed = (bs, span) => bs.filter((b) => b.t + span <= cutT);
        const mP = WBm.buildModel({ W: closed(wW, SPW.W), D: closed(wD, DAY), H: closed(wH, SPW.H) }, SPW);
        const evF = WBm.dailyEvents(mF);
        const js = (a) => JSON.stringify(a);
        check("완브로: 시험 자료에 주봉 상다·하다(1200일 안) · 빵덩어리 · 초록·빵 전·빨강 자리 · 4H 저점 후보가 실제로 있다 (빈 것끼리 비교한 게 아님)", [yes(mF.frames.some((f) => f.kind === "bull" && f.conf < 170) && mF.frames.some((f) => f.kind === "bear" && f.conf < 170)), yes(mF.bread.length >= 2), yes(["green", "pre", "red"].every((k) => evF.some((e) => e.kind === k))), yes(WBm.frameLows(mF).length >= 3)], [1, 1, 1, 1]);
        check("완브로: 미래 봉을 안 본다 (1200일까지만 준 계산 = 전체에서 1200일까지): 주봉 프레임 · 일봉 30 자리(첫 초록 포함) · 4H 저점 후보 · 빵덩어리", [js(mP.frames) === js(mF.frames.filter((f) => f.conf <= mP.W.length - 1)), js(WBm.dailyEvents(mP)) === js(WBm.dailyEvents(mF, mP.D.length - 1)), js(WBm.frameLows(mP)) === js(WBm.frameLows(mF, mP.H.length - 1)), js(mP.bread) === js(mF.bread.filter((k) => k < mP.D.length))].map(yes), [1, 1, 1, 1]);
        // 지표: 일봉 차트 · 주봉·4시간봉은 htf로
        let wbMarks = [];
        const wbCtx = (o) => ({ ...mkCtx("1D"), htf: (t) => (t === "1W" ? wW : t === "4h" ? wH : null), setMarkers: (_, mm) => (wbMarks = mm), ...o });
        const wbh = IND.wanbro.make(wbCtx(), wd({ id: "wanbro" }));
        wbh.render(wD, 0);
        const wpn = wbh.panel(wD.length - 1);
        const greens = evF.filter((e) => e.kind === "green" || e.kind === "pre").map((e) => e.d);
        check("완브로 지표: 표 8줄 순서 · 딱지 · 자동 멈춤 신호 = 초록·빵 전 일봉 30 자리 (일봉 차트는 그 봉) · 가격 차트 표시(인생 풀롱 포함)", [wpn?.rows.map((r) => r.label).join("|") === "신호등|주봉 프레임|빵덩어리|RSI|주봉 이평|4H 저점 후보|200일선|풀 TP", yes(!!wbh.legend(wD.length - 1)[0].badge), yes(js(wbh.signals().map((s) => s.i)) === js(greens) && greens.length > 0), yes(wbMarks.some((x) => /인생 풀롱/.test(x.text)))].map(yes), [1, 1, 1, 1]);
        // 리플레이: htf가 미래 봉까지 줘도 (저장소) 그 시각에 끝난 봉만 쓴다 → 끝난 봉만 준 것과 같은 표
        const rT = wD[700].t + DAY / 2;
        const rBars = [...wD.slice(0, 700), { ...wD[700], c: wD[700].o }];
        const rOnly = (bs, span) => bs.filter((b) => b.t + span <= rT);
        const rA = IND.wanbro.make(wbCtx({ replaying: true, replayEnd: rT }), wd({ id: "wanbro" }));
        const rB = IND.wanbro.make(wbCtx({ replaying: true, replayEnd: rT, htf: (t) => (t === "1W" ? rOnly(wW, SPW.W) : t === "4h" ? rOnly(wH, SPW.H) : null) }), wd({ id: "wanbro" }));
        rA.render(rBars, 0);
        rB.render(rBars, 0);
        check("완브로 지표 리플레이: 저장소가 미래 주봉·4시간봉을 줘도 표·딱지가 끝난 봉만 준 것과 같다 · 신호도 리플레이 시각 전 봉만", [js(rA.panel(700)) === js(rB.panel(700)), js(rA.legend(700)) === js(rB.legend(700)), yes(rA.signals().every((s) => s.i < 700))].map(yes), [1, 1, 1]);
        const wb5 = IND.wanbro.make(wbCtx({ tf: "1M" }), wd({ id: "wanbro" }));
        wb5.render(wW, 0);
        check("완브로 지표: 월봉·년봉에서는 쉼 + 안내 (표 없음)", [yes(wb5.legend(5)[0].badge === "rest" && /이하 차트/.test(wb5.legend(5)[0].value)), yes(wb5.panel(5) == null)], [1, 1]);
      }
      check("워뇨띠 지표 따라 숏: 신호 봉 딱지 = ▼ 따라 숏 1칸 진입 · 신호 목록에 숏·손절 (자동 멈춤·📝용) · 따라 숏 끄면 숏 없음", [yes(fl.badge === "short" && /따라 숏 1칸 진입/.test(fl.label)), yes(fhd.signals().some((e) => e.i === f0.i && e.short && e.stop === f0.stop)), yes(!fhdOff.signals().some((e) => e.short))], [1, 1, 1]);
    }
  }
  // 오프닝 레인지: 9:30~9:45(15분) 고가·저가는 9:45 봉부터, 다음 날은 다시
  const at = (d, hh, mm) => d * 86400 + hh * 3600 + mm * 60;
  const ob = [[0, 9, 30, 10, 8], [0, 9, 35, 12, 9], [0, 9, 40, 11, 7], [0, 9, 45, 13, 10], [1, 9, 30, 20, 19], [1, 9, 45, 21, 18]].map(([d, hh, mm, hi, lo]) => ({ t: at(d, hh, mm), h: hi, l: lo }));
  const orr = C.openingRange(ob, 15, (t) => Math.floor(t / 86400), (t) => t % 86400, 9.5 * 3600);
  check("오프닝 레인지 15분: 고가 [-,-,-,12,-,20] · 저가 [-,-,-,7,-,19]", [...orr.hi, ...orr.lo], [null, null, null, 12, null, 20, null, null, null, 7, null, 19]);
  // #28 Stochastic: 고가 = 저가 구간은 값 없음 (TradingView)
  const flat = C.stoch([1, 1, 1].map((c) => ({ h: c, l: c, c })), 3, 1, 1);
  check("Stochastic 고가=저가 → 빈 값", flat.k[2], null);
}

// ── 범례의 실제 거래가: 맞춘 가격 ÷ k = 그날 실제 가격 ──
{
  const { adjust, weekly } = await import("../core/bars.js");
  const D = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
  const rows = [{ t: D(2025, 11, 19), o: 100, h: 100, l: 100, c: 100.05, v: 10 }, { t: D(2025, 11, 20), o: 46, h: 47, l: 46, c: 46.45, v: 20 }];
  const adj = adjust(rows, { splits: [{ t: D(2025, 11, 20), r: 2 }], basis: "split" });
  const wk = weekly(adj);
  check("분할 전날: 차트 50.025 · 실제 100.05 / 분할한 날은 그대로 (k 없음)", [adj[0].c, adj[0].c / adj[0].k, adj[1].k ?? 1], [50.025, 100.05, 1]);
  check("주봉은 그 주 마지막 날 기준 (분할 뒤 → k 없음)", [wk.length, wk[0].k ?? 1], [1, 1]);
}

// ── 이동평균 소스 (0.14.0, TradingView source와 같게): 고가·저가·hl2·hlc3·ohlc4 → 듀얼 이동평균 밴드 = SMA(고가)·SMA(종가)·SMA(저가) ──
{
  const C = await import("../indicators/calc.js");
  const bars = [{ o: 10, h: 14, l: 8, c: 12 }, { o: 12, h: 16, l: 11, c: 15 }, { o: 15, h: 18, l: 13, c: 14 }];
  const s = (k) => C.source(bars, k)[1];
  const up = C.sma(C.source(bars, "h"), 2);
  const dn = C.sma(C.source(bars, "l"), 2);
  check("소스: 둘째 봉 종가15·시가12·고가16·저가11·hl2 13.5·hlc3 14·ohlc4 13.5 · SMA2 고가 끝 17 · 저가 끝 12", [s("c"), s("o"), s("h"), s("l"), s("hl2"), s("hlc3"), s("ohlc4"), up[2], dn[2]], [15, 12, 16, 11, 13.5, 14, 13.5, 17, 12]);
}

// ── 봉 색 한국식·미국식 (0.13.0): 기본 한국식 빨강 오름 → 미국식 초록 오름·빨강 내림 → 되돌리기 ──
{
  const K = await import("../core/colors.js");
  const kr = [K.upColor(), K.downColor()];
  K.setCandleStyle("us");
  const us = [K.upColor(), K.downColor(), K.tpColor()];
  K.setCandleStyle("kr");
  const got = [...kr, ...us, K.upColor(), K.rgba("#ff4d4f", 0.5)];
  const want = ["#ff4d4f", "#3d8bff", "#26a69a", "#ef5350", "#5ec8d8", "#ff4d4f", "rgba(255,77,79,0.5)"];
  check("봉 색: 한국식 빨강·파랑 → 미국식 초록·빨강(익절선 하늘색) → 한국식 · rgba (1 = 맞음)", got.map((x, i) => (x === want[i] ? 1 : 0)), want.map(() => 1));
}

// ── 30분봉 (FAKE TRADING 0.12.0): 미국 주식은 5분봉 6개를 정규장 09:30 기준으로 묶는다 ──
{
  const { aggregate, TF_SEC, TIMEFRAMES } = await import("../core/bars.js");
  const t0 = Date.UTC(2024, 0, 2, 14, 30) / 1000; // 2024-01-02 09:30 뉴욕
  const rows = Array.from({ length: 12 }, (_, i) => ({ t: t0 + i * 300, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 10 }));
  const m30 = aggregate(rows, TF_SEC["30m"], "America/New_York", 9.5 * 3600);
  check("30분봉: 09:30~10:25 5분봉 12개 → 09:30·10:00 두 개 · 첫 봉 시100 고106 저99 종105.5 거래량60 · 버튼 순서 15분 다음", [m30.length, (m30[1].t - t0) / 60, m30[0].o, m30[0].h, m30[0].l, m30[0].c, m30[0].v, TIMEFRAMES.indexOf("30m") - TIMEFRAMES.indexOf("15m")], [2, 30, 100, 106, 99, 105.5, 60, 1]);
  // 3분봉 (0.29.0): 주식은 1분봉 3개를 묶는다 · 버튼은 1분 다음
  const r1 = Array.from({ length: 6 }, (_, i) => ({ t: t0 + i * 60, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 10 }));
  const m3 = aggregate(r1, TF_SEC["3m"], "America/New_York", 9.5 * 3600);
  const { BASE_TF } = await import("../core/intraday.js");
  check("3분봉: 1분봉 6개 → 09:30·09:33 두 개 · 첫 봉 시100 고103 저99 종102.5 · 주식은 1분봉에서 · 버튼 1분 다음", [m3.length, (m3[1].t - t0) / 60, m3[0].o, m3[0].h, m3[0].l, m3[0].c, BASE_TF.alpaca["3m"] === "1m" && BASE_TF.yahoo["3m"] === "1m" ? 1 : 0, TIMEFRAMES.indexOf("3m")], [2, 3, 100, 103, 99, 102.5, 1, 1]);
}

// ── 🆕 새 버전 받기 (0.15.0): 버전 비교 · Releases 본문 읽기 좋게 ──
{
  const U = await import("../ui/update.js");
  const n = (a, b) => (U.newer(a, b) ? 1 : 0);
  check("새 버전 비교: 0.15.0>0.14.1 · 0.10.0>0.9.9 · 1.0.0>0.99.99 · 같으면 아님 · 0.14.9 아님 · 0.16 아님 · 0.16.0-beta 아님 · 개발용 아님", [n("0.15.0", "0.14.1"), n("0.10.0", "0.9.9"), n("1.0.0", "0.99.99"), n("0.15.0", "0.15.0"), n("0.14.9", "0.15.0"), n("0.16", "0.15.0"), n("0.16.0-beta", "0.15.0"), n("0.15.0", "개발용")], [1, 1, 1, 0, 0, 0, 0, 0]);
  const t = U.notesText("## 0.15.0 — 2026-11-03\r\n더한 것\r\n- **새 버전 받기**: `update.rs`\r\n\r\n\r\n끝");
  check("바뀐 것 글자: 머리줄·굵게·코드 표시 빼고 빈 줄은 하나만 (1 = 맞음)", t === "0.15.0 — 2026-11-03\n더한 것\n- 새 버전 받기: update.rs\n\n끝" ? 1 : 0, 1);
}

// ── 수수료·세금 (손계산: 10달러 주식을 101달러씩, 수수료 1% → 매달 정확히 10주, 배당 1달러 중 15% 세금) ──
{
  const D = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
  const bars = [D(2020, 1, 2), D(2020, 2, 3), D(2020, 2, 14), D(2020, 3, 2)].map((t) => ({ t, o: 10, h: 10, l: 10, c: 10, v: 1 }));
  const r = runDca({ bars, splits: [], events: [{ kind: "div", t: D(2020, 2, 14), a: 1 }] }, { start: { y: 2020, m: 1 }, end: { y: 2020, m: 3 }, monthly: 101, initial: 0, buyDay: "first", dividends: "accumulate", fractional: true, ccy: "USD", native: "USD", fx: null, lump: false, fee: 0.01, divTax: 0.15 });
  check("수수료 1%·배당세 15%: 수량 30주 · 평가금 317 · 수수료 3 · 세금 3", [r.summary.shares, r.summary.value, r.summary.fee, r.summary.tax], [30, 317, 3, 3], 1e-9);
}
{
  // 1주 단위 + 그 뒤 2:1 분할: 1월에 실제 20달러짜리를 30달러로 → 실제 1주(지금 기준 2주), 남은 10달러는 2월로
  const D = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
  const bars = [D(2020, 1, 2), D(2020, 2, 3)].map((t) => ({ t, o: 10, h: 10, l: 10, c: 10, v: 1 }));
  const r = runDca({ bars, splits: [{ t: D(2020, 2, 3), r: 2 }], events: [] }, { start: { y: 2020, m: 1 }, end: { y: 2020, m: 2 }, monthly: 30, initial: 0, buyDay: "first", dividends: "accumulate", fractional: false, ccy: "USD", native: "USD", fx: null, lump: false });
  check("1주 단위는 그날 실제 가격으로: 1월 실제 1주 · 합계 지금 기준 6주 · 평가금 60", [r.buys[0].rawShares, r.summary.shares, r.summary.value], [1, 6, 60]);
}
{
  // 매주·요일마다: 2026-10-05(월) ~ 10-16(금) 2주, 10-07(수)은 쉬는 날
  const D = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
  const days = [5, 6, 8, 9, 12, 13, 14, 15, 16].map((d) => D(2026, 10, d));
  const bars = days.map((t) => ({ t, o: 10, h: 10, l: 10, c: 10, v: 1 }));
  const run = (o) => runDca({ bars, splits: [], events: [] }, { start: { y: 2026, m: 10 }, end: { y: 2026, m: 10 }, monthly: 10, initial: 0, buyDay: "first", dividends: "accumulate", fractional: true, ccy: "USD", native: "USD", fx: null, lump: false, ...o });
  const dates = (r) => r.buys.map((b) => new Date(b.t * 1000).getUTCDate());
  check("매주 수요일 (첫 주 수요일이 쉬면 목요일)", dates(run({ freq: "weekly", weekday: 3 })), [8, 14]);
  check("요일마다 월·수 (쉬는 수요일은 건너뜀)", dates(run({ freq: "days", weekdays: [1, 3] })), [5, 12, 14]);
  check("매 영업일 (월~금 모두 = 거래일마다)", run({ freq: "days", weekdays: [1, 2, 3, 4, 5] }).summary.buys, 9);
}
{
  const { preferLive } = await import("../core/symbols.js");
  const ok = preferLive("BTC-USD") === "bn:BTCUSDT" && preferLive("QQQ") === "QQQ" && describe("^GSPC").label === "SPX" && describe("^NDX").label === "NDX";
  ok ? pass++ : fail++;
  out.insertAdjacentHTML("beforeend", `<div class="row ${ok ? "ok" : "bad"}">BTC-USD → Binance 실시간 · 지수 이름에서 ^ 빼기 (SPX, NDX)</div>`);
}

// ── CSV 가져오기 (SPEC §2.7): Yahoo 형식 · Investing 형식(따옴표·쉼표·M) ──
{
  const { parseCsv, guessSymbol } = await import("../core/csv.js");
  const y = parseCsv("Date,Open,High,Low,Close,Adj Close,Volume\n2024-01-03,10,11,9,10.5,10.4,1000\n2024-01-02,9,10,8,9.5,9.4,2000\nnull,,,,,,\n");
  check("CSV Yahoo: 날짜 순서·종가·거래량·못 읽은 줄", [y.rows.length, y.rows[0].c, y.rows[1].v, y.skipped], [2, 9.5, 1000, 1]);
  const inv = parseCsv('"Date","Price","Open","High","Low","Vol.","Change %"\n"10/23/2026","1,234.50","1,200.00","1,250.00","1,190.00","1.2M","0.5%"\n');
  check("CSV Investing: 10/23/2026 · 1,234.50 · 1.2M", [inv.rows[0].t, inv.rows[0].c, inv.rows[0].v], [Date.UTC(2026, 9, 23) / 1000, 1234.5, 1.2e6]);
  const ok = guessSymbol("QQQ (1).csv") === "QQQ" && guessSymbol("005930.KS_daily.csv") === "005930.KS";
  ok ? pass++ : fail++;
  out.insertAdjacentHTML("beforeend", `<div class="row ${ok ? "ok" : "bad"}">CSV 파일 이름 → 종목 (QQQ (1).csv → QQQ)</div>`);
}

// ── 백테스트 (SPEC §4.5) ──
// 거래량 가중 볼린저 (VWBB): 손계산 — 종가 10·12·11, 거래량 1·3·2, 3봉, 2σ
// VWMA = 68/6 = 34/3, σ² = (1·16/9 + 3·4/9 + 2·1/9) ÷ 6 = 5/9 → σ = √5/3, 위·아래 = (34 ± 2√5)/3
{
  const r = C.vwbb([{ c: 10, v: 1 }, { c: 12, v: 3 }, { c: 11, v: 2 }], 3, 2);
  check("VWBB 손계산 (가운데·위·아래)", [r.basis[2], r.upper[2], r.lower[2]], [34 / 3, (34 + 2 * Math.sqrt(5)) / 3, (34 - 2 * Math.sqrt(5)) / 3], 1e-9);
  const flat = Array.from({ length: 60 }, (_, i) => ({ c: 100 + 10 * Math.sin(i / 5) + (i % 7), v: 5 }));
  const a = C.vwbb(flat, 20, 2);
  const b = C.bollinger(flat, 20, 2);
  check("거래량이 모두 같으면 VWBB = 볼린저 밴드", [a.upper[59], a.lower[59], a.upper[30]], [b.upper[59], b.lower[59], b.upper[30]], 1e-9);
  // TradingView vwBB(xinolia) Pine 코드를 그대로 옮긴 계산과 비교 (deviation band Mode 켬 = 아래 밴드 TV 방식)
  const bars = Array.from({ length: 80 }, (_, i) => ({ c: 50 + 5 * Math.sin(i / 4) + (i % 5) * 0.3, v: 1000 + ((i * 37) % 900) }));
  const pine = (i, len, k, tv) => {
    let pv = 0;
    let sv = 0;
    for (let j = 0; j < len; j++) (pv += bars[i - j].c * bars[i - j].v), (sv += bars[i - j].v);
    const basis = pv / sv; // vwma(src, length)
    let std = 0;
    for (let j = 0; j < len; j++) std += (bars[i - j].c - basis) ** 2 * bars[i - j].v;
    const dev = Math.sqrt(std / ((sv / len) * len)); // sqrt(std / (sma(vol, len) * len))
    return { up: basis + k * dev, dn: tv ? (basis * basis) / (basis + k * dev) : basis - k * dev };
  };
  const t1 = C.vwbb(bars, 20, 2, true);
  const t0 = C.vwbb(bars, 20, 2, false);
  check("TradingView vwBB 코드와 같음: 위 밴드 · 아래(TV 방식) · 아래(보통)", [t1.upper[79], t1.lower[79], t0.lower[79]], [pine(79, 20, 2, true).up, pine(79, 20, 2, true).dn, pine(79, 20, 2, false).dn], 1e-9);
  check("아래 밴드 예: 가운데 100, σ 5, 2배 → 보통 90 · TV 방식 90.909", [C.bandLower(100, 5, 2, false), C.bandLower(100, 5, 2, true)], [90, 10000 / 110], 1e-9);
}

section("백테스트 — 실제 거래가 + 분할 날 수량 조정으로 따로 계산한 값과 비교 (센트 단위)");
const ym = (t) => {
  const d = new Date(t * 1000);
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
};
/** 손계산: 실제 거래가로 사고, 분할 날 수량을 바꾸고, 배당락일에 전날 수량 × 실제 배당 */
async function hand(sym, from, to, monthly, reinvest, krw) {
  const raw = await db.getBars(sym, "1D", { limit: 200000 });
  const ev = await db.getEvents(sym);
  const splits = new Map(ev.filter((e) => e.kind === "split" && e.a > 0 && e.b > 0 && e.a !== e.b).map((e) => [e.t, e.a / e.b]));
  const divs = new Map(ev.filter((e) => e.kind === "div" && e.a > 0).map((e) => [e.t, e.a]));
  const fx = krw ? fxLookup(await db.getBars("KRW=X", "1D", { limit: 200000 })) : null;
  const rng = raw.filter((b) => ym(b.t) >= from && ym(b.t) <= to);
  const buy = new Set();
  const seen = new Set();
  for (const b of rng) if (!seen.has(ym(b.t))) (seen.add(ym(b.t)), buy.add(b.t));
  let sh = 0;
  let cash = 0;
  let last = null;
  for (const b of rng) {
    if (splits.has(b.t)) sh *= splits.get(b.t);
    if (divs.has(b.t)) {
      const amt = sh * divs.get(b.t);
      if (reinvest) sh += amt / b.c;
      else cash += amt;
    }
    if (buy.has(b.t)) sh += (krw ? monthly / fx(b.t).rate : monthly) / b.c;
    last = b;
  }
  return (sh * last.c + cash) * (krw ? fx(last.t).rate : 1);
}
async function app(sym, from, to, monthly, reinvest, krw) {
  const s = await loadSeries(describe(sym), "1D", { basis: "split" });
  const fx = krw ? fxLookup((await loadSeries(describe("KRW=X"), "1D", { basis: "raw" })).bars) : null;
  const r = runDca(s, { start: { y: Math.floor(from / 100), m: from % 100 }, end: { y: Math.floor(to / 100), m: to % 100 }, monthly, initial: 0, buyDay: "first", dividends: reinvest ? "reinvest" : "accumulate", fractional: true, ccy: krw ? "KRW" : "USD", native: "USD", fx, lump: false });
  return r.summary.value;
}
const CASES = [
  ["QQQ 2010-01~2010-12 매월 $100 · 배당 쌓아두기", "QQQ", 201001, 201012, 100, false, false],
  ["TQQQ 2020-10~2021-03 (2021-01-21 2:1 분할)", "TQQQ", 202010, 202103, 100, false, false],
  ["SQQQ 2024-09~2025-01 (1:5 병합)", "SQQQ", 202409, 202501, 100, false, false],
  ["QQQ 2024-01~2024-12 배당 재투자", "QQQ", 202401, 202412, 100, true, false],
  ["QQQ 2008-06~2008-12 원화 50만원 (환율 빈 구간 → 직전 환율)", "QQQ", 200806, 200812, 500000, false, true],
];
for (const [name, ...args] of CASES) {
  try {
    const [a, b] = await Promise.all([app(...args), hand(...args)]);
    check(`${name} → ${a.toFixed(2)}`, +a.toFixed(2), +b.toFixed(2), args[5] ? 1 : 0.01);
  } catch (e) {
    fail++;
    out.insertAdjacentHTML("beforeend", `<div class="row bad">${name}: 데이터가 없어요 (${e.message})</div>`);
  }
}

// ── 국내 주식 (SPEC §2.10) ──
section("국내 주식 — 검색·휴장일 봉·빈 날·장 시간");
{
  const { getStockList } = await import("../core/stocklist.js");
  const { makeQuery } = await import("../ui/search.js");
  const { dropHolidayFill, dataGaps } = await import("../core/series.js");
  const { marketOpen } = await import("../core/session.js");
  const list = await getStockList();
  const top = (text) => {
    const m = makeQuery(text);
    return list.filter((s) => m.test(s.idx)).sort((a, b) => m.score(a.idx) - m.score(b.idx))[0]?.id;
  };
  const same = (name, got, want) => {
    const ok = got === want;
    ok ? pass++ : fail++;
    out.insertAdjacentHTML("beforeend", `<div class="row ${ok ? "ok" : "bad"}">${name}${ok ? "" : ` <span class="muted">얻음 ${got} · 기대 ${want}</span>`}</div>`);
  };
  same("검색 '삼성' → 삼성전자", top("삼성"), "005930.KS");
  same("검색 초성 'ㅅㅅㅈㅈ' → 삼성전자", top("ㅅㅅㅈㅈ"), "005930.KS");
  same("검색 '코덱스 레버' → KODEX 레버리지", top("코덱스 레버"), "122630.KS");
  same("검색 '타이거 나스닥' → TIGER 미국나스닥100", top("타이거 나스닥"), "133690.KS");
  same("검색 '247540' → 에코프로비엠(코스닥)", top("247540"), "247540.KQ");
  same("검색 '엔비디아' → NVDA", top("엔비디아"), "NVDA");
  const d = 86400;
  const fill = dropHolidayFill([{ t: 0, o: 10, h: 11, l: 9, c: 10, v: 5 }, { t: d, o: 10, h: 10, l: 10, c: 10, v: 0 }, { t: 2 * d, o: 10, h: 12, l: 10, c: 11, v: 3 }]);
  check("휴장일 채움 봉(거래량 0·전날 종가 그대로) 빼기", fill.map((b) => b.t), [0, 2 * d]);
  const mon = Date.UTC(2026, 9, 5) / 1000; // 월요일
  check("빈 날: 2주 구멍(평일 9일) → 9일, 짧은 연휴(평일 2일)는 안 셈", dataGaps([{ t: mon }, { t: mon + 3 * d }, { t: mon + 7 * d }, { t: mon + 21 * d }]).days, 9);
  const kst = (dd, hh, mm) => Date.UTC(2026, 9, dd, hh - 9, mm) / 1000;
  const S = describe("005930.KS");
  check("장 시간: 금 09:30 열림 · 22:40 닫힘 · 토 10:00 닫힘", [marketOpen(S, kst(23, 9, 30)), marketOpen(S, kst(23, 22, 40)), marketOpen(S, kst(24, 10, 0))].map(Number), [1, 0, 0]);
}

section("상태 줄 — 다음 FOMC·CPI 계산");
{
  const E = await import("../core/events.js");
  const eq = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    ok ? pass++ : fail++;
    out.insertAdjacentHTML("beforeend", `<div class="row ${ok ? "ok" : "bad"}">${name}${ok ? "" : ` <span class="muted">얻음 ${JSON.stringify(got)} · 기대 ${JSON.stringify(want)}</span>`}</div>`);
  };
  const ny = E.parseNyFed({ refRates: [{ effectiveDate: "2026-09-17", percentRate: 3.88, targetRateFrom: 3.75, targetRateTo: 4.0 }, { effectiveDate: "2026-09-16", percentRate: 3.63, targetRateFrom: 3.5, targetRateTo: 3.75 }, { effectiveDate: "2026-09-15", percentRate: 3.63, targetRateFrom: 3.5, targetRateTo: 3.75 }, { effectiveDate: "2026-09-19", percentRate: 3.88, targetRateFrom: 3.75, targetRateTo: 4.0 }] });
  eq("뉴욕 연준 금리 읽기 (날짜순)", ny.map((r) => r.d), ["2026-09-15", "2026-09-16", "2026-09-17", "2026-09-19"]);
  const tar = ny.map((r) => [r.d, r.hi]);
  eq("직전 FOMC(9-16): 3.75 → 4.00 = 인상", E.lastDecision(tar, "2026-09-16")?.text, "인상");
  eq("다음 날 값이 아직 없으면 모름", E.lastDecision(tar, "2026-09-19"), null);
  eq("금리 변화 글자: 0 동결 · −0.25 인하 · −0.5 인하 0.50%p", [E.rateMove(0), E.rateMove(-0.25), E.rateMove(-0.5)], ["동결", "인하", "인하 0.50%p"]);
  eq("선물 기호: 2026년 11월 = ZQX26 · 13월 → 다음 해 1월", [E.zqOf(2026, 11), E.zqOf(2026, 13)], ["ZQX26.CBT", "ZQF27.CBT"]);
  // 10-28 회의(달 후반) → 11월 선물 96.095 = 3.905%, 지금 3.88% → +0.025%p → 동결 90%
  eq("달 후반 회의: 다음 달 선물로 → 동결 90%", E.oddsText(E.futuresDelta("2026-10-28", 3.88, 96.12, 96.095)), "동결 90%");
  // 12-09 회의(달 전반): 12월 평균 4.04%, 회의 전 9일은 3.905% → 회의 뒤 (4.04×31 − 3.905×9)/22 = 4.095 → +0.19%p → 인상 76%
  eq("달 전반 회의: 그 달 선물에서 회의 전 날수를 빼서 → 인상 76%", E.oddsText(E.futuresDelta("2026-12-09", 3.905, 95.96, 95.9)), "인상 76%");
  const cal = `<h4><a>2024 FOMC Meetings</a></h4><div class="row fomc-meeting"><div class="fomc-meeting__month col-xs-5"><strong>Apr/May</strong></div> <div class="fomc-meeting__date col-xs-4">30-1</div></div>
    <div class="row"><div class="fomc-meeting__month col"><strong>June</strong></div><div class="fomc-meeting__date col">11-12*</div></div>
    <h4><a>2025 FOMC Meetings</a></h4><div><div class="fomc-meeting__month c"><strong>August</strong></div><div class="fomc-meeting__date c">22 (notation vote)</div></div>
    <div><div class="fomc-meeting__month c"><strong>December</strong></div><div class="fomc-meeting__date c">9-10*</div></div>`;
  eq("연준 일정 페이지 읽기: Apr/May 30-1 → 5-01 · 표결만 하는 날 뺌", E.parseFedCalendar(cal), ["2024-05-01", "2024-06-12", "2025-12-10"]);
  const nc = E.nowcastOf([
    { chart: { subcaption: "2026-9" }, dataset: [{ seriesname: "CPI Inflation", data: [{ value: "3.6" }] }, { seriesname: "Actual CPI Inflation", data: [{ value: "" }, { value: "3.74" }] }, { seriesname: "Actual Core CPI Inflation", data: [{ value: "2.56" }] }] },
    { chart: { subcaption: "2026-10" }, dataset: [{ seriesname: "CPI Inflation", data: [{ value: "3.7" }, { value: "3.75" }, { value: "" }] }, { seriesname: "Core CPI Inflation", data: [{ value: "2.48" }] }, { seriesname: "Actual CPI Inflation", data: [{ value: "" }] }] },
  ]);
  eq("CPI 날짜 알림: 2026-10 (2027 있음) → 없음 · 2027-10 → 2028 넣기 · 2028-01 (표 끝남) → 2028", [E.cpiNeedYear(new Date(2026, 9, 25)), E.cpiNeedYear(new Date(2027, 9, 20)), E.cpiNeedYear(new Date(2028, 0, 5))], [null, 2028, 2028]);
  // 신고가·ORB 알림: 그날 처음 넘은 봉에서 울림 (QA N4 — 9:45 첫 돌파, 연속 신고가)
  const A = await import("../alerts/engine.js");
  const S = { x: [9, 11, 12, 13, 5, 13], lv: (i) => [null, null, 10, 10, null, 12][i], day: [1, 1, 1, 1, 2, 2] };
  const hiA = { kind: "dayhigh", op: "up" };
  eq("신고가 알림: 기준이 처음 생긴 봉(9:45)에서 바로 · 연속 신고가는 하루 한 번 · 다음 날 다시", [0, 1, 2, 3, 4, 5].map((i) => A.firstBreakAt(hiA, S, i)), [false, false, true, false, false, true]);
  const orbA = { kind: "ind", op: "down", ind: { id: "orbl" } };
  eq("ORB 아래 돌파: 그날 처음 ORL 아래로 내려간 봉", [A.isFirstBreak(orbA), A.firstBreakAt(orbA, { x: [10, 9, 8], lv: (i) => [null, 9.5, 9.5][i], day: [1, 1, 1] }, 1), A.firstBreakAt(orbA, { x: [10, 9, 8], lv: (i) => [null, 9.5, 9.5][i], day: [1, 1, 1] }, 2)], [true, true, false]);
  // 실시간 현재가로 분봉 끝 고치기: 같은 칸이면 고치고, 다음 칸이면 새 봉 (1분봉 차트가 한 칸 늦던 문제)
  {
    const B = await import("../core/bars.js");
    const T0 = Date.UTC(2026, 9, 27, 14, 44) / 1000; // 뉴욕 10:44
    const list = [{ t: T0 - 60, o: 95, h: 96, l: 95, c: 96, v: 10 }, { t: T0, o: 96, h: 96.1, l: 95.9, c: 96.04, v: 5 }];
    const same = B.applyLiveQuote(list, { price: 96.2, ts: T0 + 30 }, 60, "America/New_York", 9.5 * 3600);
    const next = B.applyLiveQuote(list, { price: 96.15, ts: T0 + 95 }, 60, "America/New_York", 9.5 * 3600);
    const far = B.applyLiveQuote(list, { price: 97, ts: T0 + 3 * 3600 }, 60, "America/New_York", 9.5 * 3600);
    const old = B.applyLiveQuote(list, { price: 90, ts: T0 - 30 }, 60, "America/New_York", 9.5 * 3600);
    eq("실시간 현재가: 같은 1분 안이면 마지막 봉 종가·고가를 고침", [same.length, same[1].c, same[1].h], [2, 96.2, 96.2]);
    eq("실시간 현재가: 다음 1분이면 그 칸(10:45)에 새 봉을 연다", [next.length, next[2].t - T0, next[2].o, next[2].c], [3, 60, 96.15, 96.15]);
    eq("실시간 현재가: 3시간 떨어졌거나 지난 시각이면 그대로", [far === list, old === list], [true, true]);
  }
  let emptyOk = true;
  try {
    describe(null);
  } catch {
    emptyOk = false;
  }
  eq("빈 칸(종목 null)으로 저장돼 있어도 칸 만들기가 멈추지 않음 (켤 때 화면 멈춤 버그)", emptyOk, true);
  eq("클리블랜드: 10월 예측(마지막 값) + 9월 실제", [nc.y, nc.m, nc.cpi, nc.core, nc.actual.m, nc.actual.cpi, nc.actual.core], [2026, 10, 3.75, 2.48, 9, 3.74, 2.56]);
}

// ── 💰 모의매매 가상 체결 (web/trade/engine.js, 기획서 §6·§12) ──
section("모의매매 체결 규칙 (기획서 §6·§12)");
{
  const E = await import("../trade/engine.js");
  const r0 = E.rules({ fee_taker: 0, fee_maker: 0, slip: 0, tp_pct: 0.5, sl_pct: 0.25 });
  const L = { side: 1, entry: 100, tp: 101, sl: 99.5 };
  const S = { side: -1, entry: 100, tp: 99, sl: 100.5 };
  // 결과 → [체결 가격, 1=익절 2=손절] (안 걸리면 [0, 0])
  const x = (p, o, hi, lo, r = r0, brk = false) => {
    const v = E.exitOnBar(p, { o, h: hi, l: lo, c: o, brk }, r);
    return v ? [v.price, v.why === "tp" ? 1 : 2] : [0, 0];
  };
  check("롱 익절: 익절가에 닿기만 하면 안 걸림 (한 틱 넘어야)", x(L, 100.5, 101, 100.2), [0, 0]);
  check("롱 익절: 한 틱 넘으면 익절가로", x(L, 100.5, 101.01, 100.2), [101, 1]);
  check("롱 손절: 손절가에 닿으면 손절가로", x(L, 100, 100.4, 99.5), [99.5, 2]);
  check("롱: 한 봉에서 둘 다 닿으면 손절 먼저", x(L, 100, 102, 99), [99.5, 2]);
  check("롱: 시가가 손절선 아래로 건너뛰면(갭) 시가로", x(L, 99, 99.2, 98.5), [99, 2]);
  // 0.16.0 (사용자 결정): 걸어 둔 익절(지정가)은 장중 갭이면 익절가 그대로, 거래가 끊겼다 다시 시작된 첫 봉(장 시작·주말 뒤)만 시가
  check("롱: 장중에 시가가 익절선 위로 건너뛰면 익절가 그대로 (걸어 둔 지정가가 먼저 체결)", x(L, 101.5, 102, 101.2), [101, 1]);
  check("롱: 장 시작 첫 봉(밤사이 갭)에 익절선 위로 열리면 시가로", x(L, 101.5, 102, 101.2, r0, true), [101.5, 1]);
  check("롱: 손절 갭은 장중이든 장 시작이든 시가로 (불리하게)", [...x(L, 99, 99.2, 98.5), ...x(L, 99, 99.2, 98.5, r0, true)], [99, 2, 99, 2]);
  check("숏 익절: 닿기만 하면 안 걸림 · 한 틱 넘으면 익절가로", [...x(S, 99.5, 99.8, 99), ...x(S, 99.5, 99.8, 98.99)], [0, 0, 99, 1]);
  check("숏 손절: 손절가에 닿으면 손절가로", x(S, 100, 100.5, 99.8), [100.5, 2]);
  check("숏: 한 봉에서 둘 다 닿으면 손절 먼저", x(S, 100, 101, 98), [100.5, 2]);
  check("숏: 갭 위로 → 손절 시가 · 장중 갭 아래로 → 익절가 99 · 장 시작 갭 아래로 → 익절 시가", [...x(S, 101, 101.2, 100.8), ...x(S, 98.5, 98.7, 98.2), ...x(S, 98.5, 98.7, 98.2, r0, true)], [101, 2, 99, 1, 98.5, 1]);
  check("손절은 시장가 → 미끄러짐 0.1% (롱 99.5 → 99.4005)", x(L, 100, 100.2, 99.4, E.rules({ slip: 0.1 }))[0], 99.4005, 1e-9);
  const r = E.rules({ fee_taker: 0.09, fee_maker: 0.03, slip: 0.01, tp_pct: 0.5, sl_pct: 0.25 });
  const p = E.open({ side: 1, price: 100, margin: 1000, lev: 1, t: 0, tick: 0.01, r });
  check("시장가 진입: 미끄러짐 0.01% → 평단 100.01 · 수량 9.999 · 익절 +0.5% 100.51 · 손절 −0.25% 99.76", [p.entry, p.qty, p.tp, p.sl], [100.01, 9.999, 100.51, 99.76]);
  const q = { side: 1, qty: 10, entry: 100, fee: 100 * 10 * 0.0009, tp: 101, sl: 99, hi: 100, lo: 100 };
  check("손익: 롱 10주 100 → 101 익절 = 10 − 들어올 때 0.9 − 나갈 때(지정가 0.03%) 0.303 = 8.797", E.netAt(q, 101, "tp", r), 8.797, 1e-9);
  const tr = E.close(q, { price: 99, why: "sl", t: 60, sym: "T", r });
  check("손절 기록: 손익 −10 − 수수료 1.791 = −11.791 · 손익비 1", [tr.net, tr.fees, tr.rr], [-11.791, 1.791, 1], 1e-9);
  check("선 끌기 제한: 롱 익절을 현재가 아래로 → 현재가+1틱 · 롱 손절을 위로 → 현재가−1틱", [E.clampLevel("tp", 99, L, 100.5, 0.01), E.clampLevel("sl", 101, L, 100.5, 0.01)], [100.51, 100.49]);
  check("선 끌기 제한: 숏 익절을 위로 → 현재가−1틱 · 숏 손절을 아래로 → 현재가+1틱", [E.clampLevel("tp", 101, S, 99.5, 0.01), E.clampLevel("sl", 99, S, 99.5, 0.01)], [99.49, 99.51]);
  const st = E.stats([10, -5, 20, -5].map((net, i) => ({ net, t1: i })));
  check("통계: 승률 50% · 합계 20 · 평균 이익/손실 3 · 최대 낙폭 −5", [st.winRate, st.net, st.payoff, st.maxDD], [0.5, 20, 3, -5]);

  // 0.42.0 손익비 표시: 본전 승률 · 수수료 몫 · 기록의 본전 승률 · 선 손익비
  const q2 = { side: 1, qty: 10, entry: 100, fee: 100 * 10 * 0.0009, tp: 101, sl: 99 };
  const rq = E.rrRead(q2, r);
  const lossQ = 10 * (100 - 99 * 0.9999) + 0.9 + 99 * 0.9999 * 10 * 0.0009; // 손절 99 → 미끄러짐 98.9901 · 들어올 때 0.9 · 나갈 때 시장가 0.09%
  check("손익비 돈으로: 롱 100 → 익절 101 · 손절 99 (수수료 0.09/0.03% · 미끄러짐 0.01%) = 손익비 1 · 익절 +8.797 · 손절 −11.89 · 본전 승률 57.5% · 수수료 몫 15.9%", [rq.rr, rq.win, rq.loss, rq.need, rq.cost, rq.net], [1, 8.797, lossQ, lossQ / (8.797 + lossQ), (lossQ - 10) / lossQ, 8.797 / lossQ], 1e-9);
  const rz = E.rules({ fee_taker: 0, fee_maker: 0, slip: 0 });
  const rrL = E.rrRead({ side: 1, qty: 1, entry: 100, fee: 0, tp: 102, sl: 99 }, rz);
  const rrS = E.rrRead({ side: -1, qty: 1, entry: 100, fee: 0, tp: 97, sl: 101 }, rz);
  check("수수료가 없으면 본전 승률 = 1 ÷ (1 + 손익비): 롱 손익비 2 → 33.3% · 숏 손익비 3 → 25% · 수수료 몫 0", [rrL.rr, rrL.need, rrS.rr, rrS.need, rrL.cost], [2, 1 / 3, 3, 0.25, 0], 1e-12);
  const rrUp = E.rrRead({ side: 1, qty: 1, entry: 100, fee: 0, tp: 102, sl: 100.5 }, rz);
  const rrTiny = E.rrRead({ side: 1, qty: 10, entry: 100, fee: 0.9, tp: 100.05, sl: 99 }, r);
  check("손절선이 이익 쪽이면 본전 승률 0 · 익절이 수수료보다 작으면 1 (익절해도 손해) · 선이 없으면 없음", [rrUp.need, rrTiny.need, E.rrRead({ side: 1, qty: 1, entry: 100, fee: 0, tp: null, sl: 99 }, rz)], [0, 1, null]);
  const stN = E.stats([
    { net: 1, rr: 2, armed: true, t1: 0 },
    { net: -1, rr: 1, armed: true, t1: 1 },
    { net: 1, rr: 5, armed: false, t1: 2 },
  ]);
  check("기록의 본전 승률 = 1 ÷ (1 + 평균 이익 ÷ 손실): 이익 10·20 손실 5·5 → 25% · 1·1 대 1 → 50% · 다 이기거나 다 지면 · 거래 없으면 없음 (평균 이익이나 손실을 모름) · 선 손익비 = 선을 켜고 끝낸 것만 가운데 값 (2·1 → 1.5, 2개)", [st.need, stN.need, E.stats([{ net: 3, t1: 0 }]).need, E.stats([{ net: -3, t1: 0 }]).need, E.stats([]).need, stN.planRR, stN.planN], [0.25, 0.5, null, null, null, 1.5, 2], 1e-12);
  const trA = E.close({ ...q2, tpOn: true, slOn: true }, { price: 101, why: "tp", t: 60, sym: "T", r });
  const trB = E.close({ ...q2, tpOn: true, slOn: false }, { price: 101, why: "tp", t: 60, sym: "T", r });
  check("거래 기록에 '선을 둘 다 켜고 끝났나'가 남음 (켠 것만 선 손익비로 셈)", [trA.armed, trB.armed], [true, false]);

  // 레버리지·청산 (격리, 최대 20배 → 유지증거금 2.5%) · 분할 매수 · 일부 정리 (사용자 요청 2026-10-30)
  const rl = E.rules({ fee_taker: 0.09, fee_maker: 0.03, slip: 0, max_lev: 20 });
  const p10 = E.open({ side: 1, price: 100, margin: 100, lev: 10, t: 0, tick: 0.01, r: rl });
  check("10배 롱: 증거금 $100 → 10주 · 청산가 (100 − 10) ÷ 0.975 = 92.31", [p10.qty, p10.margin, p10.liq], [10, 100, 90 / 0.975], 1e-9);
  const s10 = E.open({ side: -1, price: 100, margin: 100, lev: 10, t: 0, tick: 0.01, r: rl });
  check("10배 숏: 청산가 (100 + 10) ÷ 1.025 = 107.32 · 1배 롱은 청산 없음", [s10.liq, E.open({ side: 1, price: 100, margin: 1000, lev: 1, t: 0, tick: 0.01, r: rl }).liq ?? 0], [110 / 1.025, 0], 1e-9);
  const p375 = E.open({ side: 1, price: 100, margin: 100, lev: 3.75, t: 0, tick: 0.01, r: rl });
  check("3.75배 롱 (직접 넣은 배율, 0.8.0): 증거금 $100 → 3.75주 · 청산가 (100 − 26.67) ÷ 0.975 = 75.21", [p375.qty, p375.margin, p375.liq], [3.75, 100, (100 - 100 / 3.75) / 0.975], 1e-9);
  const xl = (sl) => E.exitOnBar({ ...p10, sl }, { o: 99, h: 99.5, l: 91, c: 92 }, rl);
  check("청산가가 손절보다 먼저 닿으면 강제 청산 · 손절이 더 가까우면 손절", [xl(90).why === "liq" ? 1 : 0, xl(90).price, xl(95).why === "sl" ? 1 : 0], [1, 90 / 0.975, 1], 1e-9);
  const pa = E.open({ side: 1, price: 100, margin: 100, lev: 10, t: 0, tick: 0.01, r: rl });
  const qa = E.add(pa, { price: 110, margin: 100, lev: 10, tick: 0.01, r: rl });
  check("분할 매수: 100에 10주 + 110에 9.09주 → 평단 104.76 · 증거금 199.99 · 배율 그대로 10", [qa, pa.qty, pa.entry, pa.margin, pa.lev], [9.09, 19.09, 1999.9 / 19.09, 199.99, 10], 1e-9);
  const pr = { side: 1, qty: 10, entry: 100, fee: 0.9, margin: 100, marginIn: 100, lev: 10, tp: 120, sl: 95, hi: 100, lo: 100, t: 0 };
  const n1 = E.reduce(pr, 4, 105, "close", rl);
  check("일부 정리: 10주 중 4주를 105에 → +20 − 진입 수수료 몫 0.36 − 0.378 = 19.262 · 남은 6주 · 증거금 60", [n1, pr.qty, pr.margin, pr.fee], [19.262, 6, 60, 0.54], 1e-9);
  const rec = E.close(pr, { price: 110, why: "close", t: 60, sym: "T", r: rl });
  check("나머지 6주를 110에 → 한 번의 매매로 기록: 손익 78.128 · 나간 가격 평균 108 · 증거금 대비 78.1%", [rec.last, rec.net, rec.exit, rec.qty, rec.roe], [58.866, 78.128, 108, 10, 78.128], 1e-9);
  // 0.16.0: 0.102주를 0.051 · 0.012 · 0.039로 나눠 정리하면 합이 0.10200000000000001 → 기록 수량은 0.102 그대로
  const pq = { side: 1, qty: 0.102, entry: 100, fee: 0, margin: 10.2, marginIn: 10.2, lev: 1, tp: 120, sl: 95, hi: 100, lo: 100, t: 0 };
  E.reduce(pq, 0.051, 101, "close", rl);
  E.reduce(pq, 0.012, 101, "close", rl);
  check("나눠 정리한 기록의 수량에 소수 찌꺼기가 없다 (0.102)", E.close(pq, { price: 101, why: "close", t: 60, sym: "T", r: rl }).qty === 0.102 ? 1 : 0, 1);

  // 0.67.0 체결 기록 (fills): 기록만 하고 평단·개수·손익·청산가는 그대로
  {
    const rf = E.rules({ fee_taker: 0.09, fee_maker: 0.03, slip: 0.01, max_lev: 20 });
    const ops = (p) => {
      const a = E.add(p, { price: 110, margin: 100, lev: 10, tick: 0.01, r: rf, t: 600 });
      const n = E.reduce(p, 4, 105, "close", rf, 1200);
      p.liq = E.liqPrice(p, rf);
      const rec = E.close(p, { price: 108, why: "tp", t: 1800, sym: "T", r: rf });
      return { a, n, rec };
    };
    const pA = E.open({ side: 1, price: 100, margin: 100, lev: 10, t: 0, tick: 0.01, r: rf });
    const pB = structuredClone(pA);
    delete pB.fills; // 옛 포지션 (fills 없음)
    const strip = (o) => JSON.stringify({ ...o, fills: undefined });
    const is = (v, want) => (v === want ? 1 : 0); // check는 숫자만 비교한다
    check("체결 기록: 진입 1건 (10배 롱 · 미끄러짐 → 100.01 · 9.999개 · 시장가 수수료)", [pA.fills.length, is(pA.fills[0].kind, "진입"), pA.fills[0].qty, pA.fills[0].px, pA.fills[0].t, pA.fills[0].fee], [1, 1, 9.999, 100.01, 0, 100.01 * 9.999 * 0.0009], 1e-9);
    const mid = structuredClone(pA);
    E.add(mid, { price: 110, margin: 100, lev: 10, tick: 0.01, r: rf, t: 600 });
    const midOld = structuredClone(pB);
    E.add(midOld, { price: 110, margin: 100, lev: 10, tick: 0.01, r: rf, t: 600 });
    check("분할 매수 뒤 평단·개수·증거금·수수료·청산가가 fills 없는 옛 포지션과 똑같다", strip(mid) === strip(midOld) ? 1 : 0, 1);
    const oA = ops(pA);
    const oB = ops(pB);
    check("털기·전부 정리까지 똑같다: 더 산 개수 · 일부 정리 손익 · 기록 (fills만 빼고)", [oA.a, oA.n, strip(oA.rec) === strip(oB.rec) ? 1 : 0], [oB.a, oB.n, 1], 1e-12);
    const fA = oA.rec.fills;
    check("기록의 체결 목록: 진입 · 추가 · 정리 · 정리(익절) — 시각 0 · 600 · 1200 · 1800, 정리 개수 합 = 기록 개수, 정리 손익 합 = 기록 손익", [is(fA.map((f) => f.kind).join(","), "진입,추가,정리,정리"), is(fA.map((f) => f.t).join(","), "0,600,1200,1800"), is(fA[3].why, "tp"), +(fA[2].qty + fA[3].qty).toFixed(3), fA[2].net + fA[3].net], [1, 1, 1, oA.rec.qty, oA.rec.net], 1e-9);
    check("옛 포지션에 더 사면: 지금까지를 평단으로 1건(old) + 추가 1건", [midOld.fills.length, midOld.fills[0].old ? 1 : 0, midOld.fills[0].qty, is(midOld.fills[1].kind, "추가")], [2, 1, 9.999, 1]);
    const oldRec = { side: 1, qty: 2, entry: 100, exit: 101, t0: 10, t1: 70, net: 1.5, why: "tp" };
    const fo = E.fillsOf(oldRec);
    check("fills 없는 옛 기록: 진입 1건(평단) + 정리 1건(나간 가격 평균)으로 보여 줌", [fo.length, fo[0].px, fo[1].px, fo[1].net, fo[0].old ? 1 : 0], [2, 100, 101, 1.5, 1]);
    check("fills 없는 옛 포지션: 진입 1건 (지금 개수 @ 평단)", [E.fillsOf({ side: 1, qty: 3, entry: 50, t: 5 }).length, E.fillsOf({ side: 1, qty: 3, entry: 50, t: 5 })[0].qty], [1, 3]);
    check("기록을 저장했다 읽어도 체결 목록이 남는다 (JSON)", JSON.parse(JSON.stringify(oA.rec)).fills.length, 4);

    // 체결 창 계산기: 미리보기는 실제 털기·더 사기와 같은 값
    const pv = E.open({ side: 1, price: 100, margin: 500, lev: 5, t: 0, tick: 0.01, r: rf });
    const pr1 = E.previewReduce(pv, 7, 103, rf);
    const real = structuredClone(pv);
    const realNet = E.reduce(real, 7, E.marketExit(real, 103, rf), "close", rf);
    check("털기 미리보기 = 실제 털기 (103에서 7개: 확정 손익 · 남는 개수 · 평단 그대로)", [pr1.net, pr1.left, pr1.entry, pr1.all ? 1 : 0], [realNet, real.qty, real.entry, 0], 1e-9);
    check("털기 미리보기: 들고 있는 것보다 많이 넣으면 전부 (all)", [E.previewReduce(pv, 999, 103, rf).q, E.previewReduce(pv, 999, 103, rf).all ? 1 : 0], [pv.qty, 1]);
    const pa1 = E.previewAdd(pv, 3, 95, rf, 0.01);
    const realA = structuredClone(pv);
    const qa1 = E.add(realA, { price: 95, margin: E.marginForQty(realA, 3, 95, rf, 0.01), lev: realA.lev, tick: 0.01, r: rf });
    check("더 사기 미리보기 = 실제 더 사기 (95에서 3개: 개수 그대로 3 · 새 평단 · 새 청산가 · 더 드는 증거금)", [qa1, pa1.q, pa1.entry, pa1.qty, pa1.liq, pa1.margin], [3, 3, realA.entry, realA.qty, realA.liq, realA.margin - pv.margin], 1e-9);
    check("더 사기 미리보기는 포지션을 안 바꾼다", [pv.qty, pv.fills.length], [pv.qty, 1]);
    const rz0 = E.rules({ fee_taker: 0, fee_maker: 0, slip: 0 });
    const L10 = { side: 1, qty: 10, entry: 100, fee: 0, margin: 1000, marginIn: 1000, lev: 1, tp: 120, sl: 80, hi: 100, lo: 100, t: 0 };
    const S10 = { ...L10, side: -1, tp: 80, sl: 120 };
    check("목표 평단: 롱 10개 @100, 90에서 평단 95 → 10개 · 숏 10개 @100, 110에서 평단 105 → 10개", [E.qtyForAvg(L10, 95, 90).q, E.qtyForAvg(S10, 105, 110).q], [10, 10]);
    check("목표 평단을 못 만듦: 90에서 평단 89·101 · 이미 그 평단(100)", [is(E.qtyForAvg(L10, 89, 90).why, "cant"), is(E.qtyForAvg(L10, 101, 90).why, "cant"), is(E.qtyForAvg(L10, 100, 90).why, "same")], [1, 1, 1]);
    check("목표 평단 개수로 더 사면 평단이 그 값 (수수료·미끄러짐 0)", E.previewAdd(L10, E.qtyForAvg(L10, 95, 90).q, 90, rz0, 0.01).entry, 95, 1e-9);
    const qf = E.qtyForAvg(pv, 99, 97, rf, 0.01);
    const qfAvg = E.previewAdd(pv, qf.q, 97, rf, 0.01).entry;
    const qfLess = E.previewAdd(pv, qf.q - 0.001, 97, rf, 0.01).entry;
    check("목표 평단 (수수료·미끄러짐 있음): 그 개수면 평단이 99 이하로 · 하나 덜 사면 99 위", [qfAvg <= 99 ? 1 : 0, qfLess > 99 ? 1 : 0], [1, 1]);
    check("목표 손익: 롱 10개 @100, 105에서 +$20 → 4개 · +$100 → 전부 털어도 $50 · 95에서 +$20 → 털수록 손실 · 95에서 −$10 → 2개 · 105에서 −$10 → 털수록 이익", [E.qtyForPnl(L10, 20, 105, rz0).q, is(E.qtyForPnl(L10, 100, 105, rz0).why, "over"), E.qtyForPnl(L10, 100, 105, rz0).max, is(E.qtyForPnl(L10, 20, 95, rz0).why, "loss"), E.qtyForPnl(L10, -10, 95, rz0).q, is(E.qtyForPnl(L10, -10, 105, rz0).why, "gain")], [4, 1, 50, 1, 2, 1], 1e-9);
    const qp = E.qtyForPnl(pv, 30, 104, rf);
    check("목표 손익 (수수료·미끄러짐 있음): 그 개수면 +$30 이상 · 하나 덜 털면 모자람 · 털기 미리보기 값과 같음", [qp.net >= 30 ? 1 : 0, E.previewReduce(pv, qp.q - 0.001, 104, rf).net < 30 ? 1 : 0, qp.net], [1, 1, E.previewReduce(pv, qp.q, 104, rf).net], 1e-12);
    check("금액 ↔ 개수: $2,000 @ 47,255.9 → 0.042개 · 0.3개 @ 100 → $30 · 0이나 음수 → 0", [E.qtyFromUsd(2000, 47255.9), E.usdFromQty(0.3, 100), E.qtyFromUsd(-5, 100), E.qtyFromUsd(30, 100)], [0.042, 30, 0, 0.3], 1e-12);

    // 체결 창 화면 (web/trade/fillbox.js, 0.68.0 거래소 모양): 가짜 칸 위에 그려 본다
    const FB = await import("../trade/fillbox.js");
    check("슬라이더 눈금: '80, 25, 50' → 25 · 50 · 80 / 0 · 100 · 다섯 개 · 글자는 안 됨", [is(String(FB.cleanTicks("80, 25, 50")), "25,50,80"), ...["0, 50", "100", "10,20,30,40,50", "abc"].map((x) => is(FB.cleanTicks(x), null))], [1, 1, 1, 1, 1]);
    check("바로 추가 개수: '5, 10, 20' → 셋 / 두 개 · 0이 든 것은 안 됨", [is(String(FB.cleanQuick("5, 10, 20")), "5,10,20"), is(FB.cleanQuick("5, 10"), null), is(FB.cleanQuick("0, 1, 2"), null)], [1, 1, 1]);
    check("바로 추가 기본 = 첫 진입의 ×0.5 · ×1 · ×2를 보기 좋게: 14 → 7 · 15 · 30 / 0.341 → 0.15 · 0.3 · 0.7 / 0.001 → 안 겹치게", [...FB.quickOf(14), ...FB.quickOf(0.341), ...FB.quickOf(0.001)], [7, 15, 30, 0.15, 0.3, 0.7, 0.001, 0.002, 0.003], 1e-12);
    check("보유 시간: 1시간 12분 · 1일 5분 (0시간은 뺌) · 30초", [is(FB.heldText(4320), "1시간 12분째"), is(FB.heldText(86700), "1일 5분째"), is(FB.heldText(30), "1분 안 됨")], [1, 1, 1]);
    check("종목 이름 · 단위: 선물은 'NVDA 무기한' / NVDA, OKX는 단위에서 (OKX)를 뺀다, 주식은 주", [is(FB.nameOf({ label: "NVDA 24h", kind: "perp" }).name, "NVDA 무기한"), is(FB.nameOf({ label: "BTC (OKX)", kind: "perp" }).unit, "BTC"), is(FB.nameOf({ label: "삼성전자", kind: "kr" }).unit, "주")], [1, 1, 1]);
    const fakeRoot = document.createElement("div");
    const fakeBody = document.createElement("div");
    fakeBody.className = "cell-body";
    fakeBody.style.cssText = "position:relative;width:800px;height:1200px";
    fakeRoot.append(fakeBody);
    fakeRoot.style.cssText = "position:absolute;left:0;top:0;visibility:hidden";
    document.body.append(fakeRoot);
    const pf1 = E.open({ side: 1, price: 100, margin: 100, lev: 5, t: 1000, tick: 0.01, r: rf });
    for (let i = 0; i < 11; i++) E.add(pf1, { price: 100 - i * 0.1, margin: 10, lev: 5, tick: 0.01, r: rf, t: 1000 + 60 * (i + 1) });
    const Tf = { fillbox: true };
    const calls = [];
    const fbState = { pos: pf1, cell: { root: fakeRoot }, info: { id: "bn:T", label: "TEST", kind: "perp" }, price: 99.5, now: 1000 + 4320, d: 2, tick: 0.01, r: rf, room: 1000, cash: 2000 };
    const fb = FB.createFillbox({
      T: Tf,
      save: () => {},
      toast: () => {},
      state: () => fbState,
      reduce: (q) => calls.push(["r", q]),
      add: (q) => calls.push(["a", q]),
      addResv: (o) => {
        const g = E.makeResv(pf1, o, { price: fbState.price, tick: 0.01, r: rf, beFee: Tf.fillbox_be_fee !== false });
        if (g.resv) pf1.resv = [...(pf1.resv ?? []), g.resv];
        return g;
      },
      delResv: (id) => (pf1.resv = pf1.resv.filter((x) => x.id !== id)),
      addMore: (o) => {
        const g = E.makeAdd(pf1, o, { price: fbState.price, tick: 0.01, r: rf, room: fbState.room });
        if (g.add) pf1.radd = [...(pf1.radd ?? []), g.add];
        return g;
      },
      delMore: (id) => (pf1.radd = pf1.radd.filter((x) => x.id !== id)),
    });
    fb.paint();
    const el = fb.el;
    const $1 = (q) => el.querySelector(q);
    const type = (x, v) => {
      x.value = v;
      x.dispatchEvent(new Event("input"));
    };
    const key = (k) => $1(`[data-k="${k}"]`);
    const uNow = E.netAt(pf1, E.marketExit(pf1, 99.5, rf), "close", rf);
    check("체결 창: 포지션이 있으면 칸에 뜬다 · 제목 'TEST 무기한' '▲ 롱 5배' · 평가 손익 = 지금 다 털 때의 돈", [el.parentNode === fakeBody ? 1 : 0, el.hidden ? 0 : 1, is($1(".fb-name").textContent, "TEST 무기한"), is($1(".fb-chip").textContent, "▲ 롱 5배"), is($1(".fb-pnl").textContent, `−${Math.abs(uNow).toFixed(2)} $`), $1(".fb-pnl").classList.contains("down") ? 1 : 0], [1, 1, 1, 1, 1, 1]);
    check("접는 상자 셋은 처음에 접혀 있고 요약이 보인다", ["lev", "fill", "calc"].map((k) => (key(k).querySelector(".fb-fbody").hidden && !key(k).querySelector(".fb-fs").hidden && key(k).querySelector(".fb-fs").textContent ? 1 : 0)), [1, 1, 1]);
    const $txt = (x) => x.textContent.replace(/\s+/g, " ");
    check("맨 위 붙박이: 보유 수량 · 내 돈(증거금), 그 아래 포지션 크기 = 개수 × 지금 가격 (5배 적용)", [is([...el.querySelectorAll(".fb-pin .fb-hold")].map((x) => x.textContent).join(" / "), `${FB.fq(pf1.qty)} TEST / $${pf1.margin.toFixed(2)}`), $txt($1(".fb-card")).includes("포지션 크기 (5배 적용)") ? 1 : 0, $txt($1(".fb-card")).endsWith(`$${Math.round(pf1.qty * 99.5).toLocaleString("en-US")}`) ? 1 : 0], [1, 1, 1]); // $1,000부터는 소수를 뗀다

    // 차트 맨 위 포지션 한 줄 (web/trade/posbar.js, 0.69.0)
    const PB = await import("../trade/posbar.js");
    const pb = PB.createPosbar({ T: Tf, state: () => fbState });
    pb.paint();
    const cellsOf = () => [...pb.el.querySelectorAll(".pb-name, .pb-chip, .pb-v")].map((x) => x.textContent).join(" | ");
    const wantRow = `TEST | ▲ 롱 5배 | ${FB.fq(pf1.qty)} TEST | 99.50 | ${pf1.entry.toFixed(2)} | ${E.breakEven(pf1, rf).toFixed(2)} | ${pf1.liq.toFixed(2)} | −${Math.abs(uNow).toFixed(2)} $ (−${Math.abs((uNow / pf1.margin) * 100).toFixed(2)}%)`;
    const pb1 = [is(cellsOf(), wantRow), pb.el.nextSibling === fakeBody ? 1 : 0, pb.el.querySelector(".pb-pnl .pb-v").classList.contains("down") ? 1 : 0];
    Tf.fillbox_be_fee = false;
    pb.paint();
    const pb2 = is(pb.el.querySelector(".pb-be .pb-v").textContent, pf1.entry.toFixed(2));
    delete Tf.fillbox_be_fee;
    Tf.posbar = false;
    pb.paint();
    const pb3 = pb.el.parentNode ? 0 : 1;
    delete Tf.posbar;
    pb.paint();
    const pb4 = pb.el.parentNode ? 1 : 0;
    fbState.pos = null;
    pb.paint();
    const pb5 = pb.el.parentNode ? 0 : 1;
    fbState.pos = pf1;
    check("포지션 한 줄: 종목 · 배율 · 수량 · 지금 가격 · 평단 · 본전 · 청산가 · 손익 · 차트 바로 위 · 손해는 파랑 · '수수료 포함'을 끄면 본전 = 평단 · 설정을 끄거나 포지션이 없으면 사라진다", [...pb1, pb2, pb3, pb4, pb5], [1, 1, 1, 1, 1, 1, 1]);
    // 접기 · 열기: 접으면 줄이 사라지고(차트 원래 높이) 머리줄 가격 앞에 [열기]만, 열면 되돌아온다
    const fakeHead = document.createElement("div");
    fakeHead.className = "cell-head";
    fakeHead.innerHTML = '<span class="ch-sub"></span><span class="ch-price"></span>';
    fakeRoot.prepend(fakeHead);
    pb.paint();
    pb.el.querySelector(".pb-fold").click();
    const f1 = [Tf.posbar_fold ? 1 : 0, pb.el.parentNode ? 0 : 1, pb.tab.nextSibling?.className === "ch-price" ? 1 : 0, is(pb.tab.textContent, `▲ 롱 5배${PB.posRow(fbState).pnl}열기 ▾`)];
    pb.tab.click();
    const f2 = [Tf.posbar_fold ? 0 : 1, pb.tab.parentNode ? 0 : 1, pb.el.nextSibling === fakeBody ? 1 : 0];
    Tf.posbar_fold = true;
    fbState.pos = null;
    pb.paint();
    const f3 = pb.tab.parentNode || pb.el.parentNode ? 0 : 1;
    fbState.pos = pf1;
    delete Tf.posbar_fold;
    fakeHead.remove();
    check("포지션 한 줄 접기 → 줄은 사라지고 머리줄에 '롱 5배 · 손익 · 열기' · 열기 → 되돌아온다 · 포지션이 없으면 둘 다 없다", [...f1, ...f2, f3], [1, 1, 1, 1, 1, 1, 1, 1]);
    const one = E.open({ side: 1, price: 100, margin: 100, lev: 1, t: 0, tick: 0.01, r: rf });
    const noPx = PB.posRow({ pos: one, info: { label: "삼성전자", kind: "kr" }, price: null, d: 0, r: rf });
    check("포지션 한 줄: 가격을 아직 모르면 — · 단위는 주", [is(noPx.now, "—"), is(noPx.pnl, "—"), noPx.qty.endsWith(" 주") ? 1 : 0, is(noPx.tone, "")], [1, 1, 1, 1]);
    check("수량을 안 넣으면 단추 밑 미리보기(—)를 안 보여 준다", [...el.querySelectorAll(".fb-pv")].map((x) => (x.hidden ? 1 : 0)), [1, 1]);
    const cell6 = (name) => [...el.querySelectorAll(".fb-grid > div")].find((x) => x.firstChild.textContent === name);
    check("레버리지 요약: 실 레버리지 = 크기 ÷ (잔고 2,000 + 평가 손익)", is(key("lev").querySelector(".fb-fs").textContent.split(" · ")[0], `실 ${((pf1.qty * 99.5) / (2000 + uNow)).toFixed(2)}배`), 1);
    key("fill").querySelector(".fb-fr").click();
    const more = $1(".fb-more");
    check("체결 내역을 누르면 펼쳐지고 기억한다 · 체결 12개 중 최근 8건 · '앞의 4건 더 보기'", [key("fill").querySelector(".fb-fbody").hidden ? 0 : 1, is(Tf.fillbox_folds.fill, false), el.querySelectorAll(".fb-fill").length, is(more.textContent, "앞의 4건 더 보기")], [1, 1, 8, 1]);
    more.click();
    check("더 보기를 누르면 12건 다", el.querySelectorAll(".fb-fill").length, 12);
    key("fill").querySelector(".fb-fr").click();
    check("다시 누르면 접힌다", [key("fill").querySelector(".fb-fbody").hidden ? 1 : 0, is(Tf.fillbox_folds.fill, true)], [1, 1]);

    const be1 = E.breakEven(pf1, rf);
    const beTxt = () => parseFloat(cell6("본전").querySelector(".fb-v").textContent.replace(/,/g, ""));
    const beOff = () => ($1(".fb-main > .fb-note").hidden ? 0 : 1);
    const beNote0 = beOff();
    const be1Shown = beTxt();
    $1(".fb-sw").click();
    check("본전: 수수료 포함(기본 켬) = breakEven · 끄면 평단 + 노란 설명", [be1Shown, beNote0, beTxt(), beOff()], [+be1.toFixed(2), 0, +pf1.entry.toFixed(2), 1], 1e-9);
    $1(".fb-sw").click();

    const [qIn] = el.querySelectorAll(".fb-inp:not(.sm) input");
    const unit = $1(".fb-inp:not(.sm) .fb-unit");
    type(qIn, "2");
    const two = [is($1(".fb-conv .fb-own").textContent, "내 돈 $39.80"), is($1(".fb-conv .fb-mu").textContent, "5배 → 포지션 $199.00"), is($1(".fb-add").textContent, "2 TEST 롱 추가"), is($1(".fb-dump").textContent, "2 TEST 털기")];
    unit.click();
    check("수량 2 (5배) → '내 돈 $39.80' '5배 → 포지션 $199.00' · 단추 글 · ⇄를 누르면 같은 수량이 내 돈 39.80으로", [...two, is(qIn.value, "39.80"), is(unit.textContent, "내 돈 $ ⇄")], [1, 1, 1, 1, 1, 1]);
    type(qIn, "50");
    $1(".fb-dump").click();
    check("내 돈 $50을 넣고 털기 → reduce(50 × 5배 ÷ 99.5 → 2.512) · 누른 뒤 칸은 비운다", [calls.length, is(calls[0][0], "r"), calls[0][1], is(qIn.value, "")], [1, 1, 2.512, 1], 1e-12);
    unit.click();
    type(qIn, "9999");
    check("들고 있는 것보다 많이 넣으면 '전부 털기'", is($1(".fb-dump").textContent, "전부 털기"), 1);
    type(qIn, "1");
    $1(".fb-add").click();
    check("추가 → add(1)", [is(calls[1][0], "a"), calls[1][1]], [1, 1]);

    const quick = [...el.querySelectorAll(".fb-qa .fb-unit")];
    const q0 = FB.quickOf(pf1.fills[0].qty);
    quick[1].click();
    Tf.fillbox_quick = { "bn:T": [5, 10, 20] };
    fb.paint();
    quick[2].click();
    check("바로 추가: 기본은 첫 진입 수량 · 종목에 기억한 개수가 있으면 그것 (+20)", [calls[2][1], calls[3][1], is(quick[0].textContent, "+5")], [q0[1], 20, 1], 1e-12);

    const trk = $1(".fb-trk");
    const tr0 = trk.getBoundingClientRect();
    const slide = (pct) => {
      trk.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: tr0.left + (tr0.width * pct) / 100 }));
      trk.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      return parseFloat(qIn.value.replace(/,/g, ""));
    };
    const part = (f) => Math.floor(pf1.qty * f * 1000 + 1e-6) / 1000;
    const nCalls = calls.length;
    check("슬라이더: 48%를 누르면 50% 눈금에 붙고 · 40%는 그대로 · 99%는 전부 · 매매는 안 한다", [slide(48), Math.abs(slide(40) - part(0.4)) < pf1.qty * 0.005 ? 1 : 0, slide(99), calls.length], [part(0.5), 1, pf1.qty, nCalls], 1e-12);

    const [rPx, rQty] = el.querySelectorAll(".fb-radds input");
    const [rBe, rUnit] = el.querySelectorAll(".fb-radds .fb-unit");
    const rAdd = $1(".fb-radd");
    const chipTxt = () => [...el.querySelectorAll(".fb-rq .fb-unit")].filter((b) => !b.hidden).map((b) => b.textContent).join(" ");
    const [kAdd, kCut] = el.querySelectorAll(".fb-kind");
    // 추가 예약 (0.69.0): 처음 고른 쪽. 내 돈 · 지정가/돌파 · 새 평단을 보여 주고 건다
    const more0 = [kAdd.classList.contains("on") ? 1 : 0, rBe.hidden ? 1 : 0, rQty.value === "" ? 1 : 0];
    type(rPx, "98");
    type(rQty, "2");
    const pvTxt = $txt($1(".fb-rpv"));
    const newAvg = E.previewAdd(pf1, 2, 98, rf, 0.01, true).entry.toFixed(2);
    check("예약 · 추가: 98에 2개 → '내 돈 $39.20' '5배 → 포지션 $196.00' '지정가 · 내려오면 롱 추가 → 새 평단'", [...more0, pvTxt.includes("내 돈 $39.20") ? 1 : 0, pvTxt.includes("5배 → 포지션 $196.00") ? 1 : 0, pvTxt.includes(`지정가 · 내려오면 롱 추가 → 새 평단 ${newAvg}`) ? 1 : 0], [1, 1, 1, 1, 1, 1]);
    type(rPx, "101");
    const stopTxt = [$txt($1(".fb-rpv")).includes("⚠ 돌파 · 올라가면 시장가로 롱 추가") ? 1 : 0, $1(".fb-rpv").lastChild.classList.contains("fb-warn") ? 1 : 0];
    type(rPx, "98");
    rUnit.click();
    const inOwn = [is(rQty.value, "39.2"), is(rUnit.textContent, "내 돈 $ ⇄")];
    rAdd.click();
    check("101은 돌파라고 노랗게 알려 준다 · ⇄ 내 돈 39.2 · [예약] → 98에 2개 지정가 · 줄 '추가 98.00 2 TEST 내 돈 $39.20'", [...stopTxt, ...inOwn, pf1.radd.length, pf1.radd[0].px, pf1.radd[0].qty, is(pf1.radd[0].type, "limit"), is([...$1(".fb-rv").children].slice(0, 4).map((x) => x.textContent).join(" "), "추가 98.00 2 TEST 내 돈 $39.20"), is(rQty.value, "")], [1, 1, 1, 1, 1, 98, 2, 1, 1, 1]);
    type(rPx, "97");
    type(rQty, "999999");
    rAdd.click();
    check("돈이 모자라면 걸리지 않고 몇 개까지 되는지 알려 준다", [pf1.radd.length, $1(".fb-rerr").textContent.includes("까지 돼요") ? 1 : 0], [1, 1]);
    $1(".fb-rv .fb-x").click();
    check("✕를 누르면 추가 예약이 지워진다", [pf1.radd.length, el.querySelectorAll(".fb-rv").length], [0, 0]);
    // 한 번에 넣는 단추 (0.69.0): 추가 = 바로 추가와 같은 개수 · 정리 = 눈금 % · 전부. 누르면 수량 칸만 채운다 (매매 · 예약은 안 한다)
    const chip0 = el.querySelector(".fb-rq .fb-unit");
    const chipsA = [is(chipTxt(), "5 10 20"), (chip0.click(), is(rQty.value, "5")), is(rAdd.textContent, "롱 추가 예약 걸기")];
    type(rPx, "");
    kCut.click();
    const chipsC = [is(chipTxt(), "25% 50% 80% 전부"), (el.querySelectorAll(".fb-rq .fb-unit")[3].click(), is(rQty.value, "100")), is(rUnit.textContent, "% ⇄"), is(rAdd.textContent, "정리 예약 걸기")];
    check("예약 · 한 번에 넣는 단추: 추가는 5·10·20개, 정리는 25·50·80%·전부 → 수량 칸만 채운다", [...chipsA, ...chipsC, pf1.radd.length, (pf1.resv ?? []).length], [1, 1, 1, 1, 1, 1, 1, 0, 0]);
    const errs = [];
    const tryAdd = () => (rAdd.click(), errs.push($1(".fb-rerr").textContent));
    tryAdd();
    type(rPx, "101");
    type(rQty, "");
    tryAdd();
    type(rQty, "120");
    tryAdd();
    type(rPx, "99.5");
    type(rQty, "50");
    tryAdd();
    check("예약 칸이 잘못되면 노란 글씨로 이유", errs.map((x, i) => is(x, ["가격을 넣어 주세요", "수량을 넣어 주세요", "100%까지만 돼요", "지금 가격과 달라야 해요"][i])), [1, 1, 1, 1]);
    rBe.click();
    type(rQty, "80");
    rAdd.click();
    const row0 = $1(".fb-rv:not(.head)");
    const first = [pf1.resv[0].be ? 1 : 0, pf1.resv[0].pct, pf1.resv[0].dir, is(row0.children[3].textContent, "≈ $0"), is($1(".fb-rerr").textContent, "")];
    type(rPx, "98");
    rUnit.click();
    type(rQty, "1.5");
    rAdd.click();
    check("[본전] 80% 예약 → 본전 따라감(+1) · 예상 손익 ≈ $0 · 98에 1.5개 예약 → −1", [...first, pf1.resv[1].px, pf1.resv[1].qty, pf1.resv[1].dir, el.querySelectorAll(".fb-rv:not(.head)").length], [1, 80, 1, 1, 1, 98, 1.5, -1, 2]);
    const keep = $1(".fb-rv:not(.head)");
    E.add(pf1, { price: 97, margin: 60, tick: 0.01, r: rf, t: 5000 });
    fb.paint();
    check("더 사서 평단이 내려가면 본전 따라감 줄의 가격도 같이 · 줄은 새로 만들지 않는다 (누르는 사이 안 바뀌게)", [parseFloat(keep.children[1].textContent.replace("본전 ", "")), $1(".fb-rv:not(.head)") === keep ? 1 : 0], [+E.breakEven(pf1, rf).toFixed(2), 1], 1e-9);
    keep.querySelector(".fb-x").click();
    check("✕를 누르면 그 예약만 지운다", [pf1.resv.length, el.querySelectorAll(".fb-rv:not(.head)").length, pf1.resv[0].px], [1, 1, 98]);

    $1(".fb-icon").click(); // 🧮
    const [cPx, cAvg, cPnl] = key("calc").querySelectorAll("input");
    const goals = key("calc").querySelectorAll(".fb-goal");
    const ans = (q) => `→ ${Number(q.toFixed(3)).toLocaleString("en-US", { maximumFractionDigits: 3 })} TEST`;
    type(cPx, "95");
    type(cAvg, "97");
    const at95 = E.qtyForAvg(pf1, 97, 95, null, 0.01).q;
    const resvBtn = goals[0].querySelector("button");
    const off95 = [goals[0].textContent.startsWith(ans(at95)) ? 1 : 0, $txt(goals[0]).includes(`내 돈 $${((at95 * 95) / 5).toFixed(2)}`) ? 1 : 0, is(resvBtn.textContent, "이 가격에 예약")];
    resvBtn.click();
    check("계산기: 다른 가격(95)이면 내 돈과 [이 가격에 예약] → 95에 그 개수로 추가 예약", [...off95, pf1.radd.length, pf1.radd[0].px, pf1.radd[0].qty], [1, 1, 1, 1, 95, at95], 1e-9);
    pf1.radd = [];
    key("calc").querySelector(".fb-cr button").click(); // 지금
    const midAvg = +((pf1.entry + 99.5) / 2).toFixed(2);
    type(cAvg, String(midAvg));
    const want = E.qtyForAvg(pf1, midAvg, 99.5, rf, 0.01).q;
    const shown = goals[0].textContent.startsWith(ans(want)) ? 1 : 0;
    goals[0].querySelector("button").click();
    const filled = parseFloat(qIn.value.replace(/,/g, ""));
    type(cPx, "95");
    type(cAvg, "120");
    type(cPnl, "50");
    check("계산기: 🧮로 펼침 · 지금 가격이면 n개 [칸에 넣기] → 수량 칸 · 안 되는 평단 · 손실인데 수익을 원함", [key("calc").querySelector(".fb-fbody").hidden ? 0 : 1, shown, filled, goals[0].textContent.includes("사이만 돼요") ? 1 : 0, goals[1].textContent.includes("수익으로는 못 털어요") ? 1 : 0], [1, 1, want, 1, 1], 1e-12);

    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    quick[0].dispatchEvent(down);
    check("단추는 포커스를 안 갖는다 (누른 뒤 Space로 재생할 때 또 눌리지 않게)", down.defaultPrevented ? 1 : 0, 1);
    const oldP = { side: -1, qty: 3, entry: 100, fee: 0.27, margin: 300, marginIn: 300, lev: 1, liq: 190, tp: 90, sl: 110, hi: 100, lo: 100, t: 5 };
    fbState.pos = oldP;
    fb.paint();
    check("다른 포지션으로 바뀌면 넣던 값을 지운다 · 옛 포지션의 버틴 기록은 — · 숏이면 추가가 아래 색", [is(qIn.value, ""), is(rQty.value, "50"), is(cell6("최대 보유").querySelector(".fb-v").textContent, "—"), is(el.style.getPropertyValue("--fb-add"), (await import("../core/colors.js")).downColor())], [1, 1, 1, 1]);
    fbState.pos = null;
    fb.paint();
    check("포지션이 없으면 사라진다", el.hidden ? 1 : 0, 1);
    // 창 밑으로 손절선이 지나가는 높이의 단추를 눌러도 선이 잡히지 않는다 (선은 칸에서 먼저 누르기를 받는다)
    const { createOrderLines } = await import("../trade/orderlines.js");
    const none = () => {};
    const fakeSeries = { priceToCoordinate: () => 60, coordinateToPrice: () => 99, createPriceLine: () => ({ applyOptions: none }), removePriceLine: none, attachPrimitive: none, detachPrimitive: none, applyOptions: none, priceScale: () => ({ applyOptions: none }) };
    const fakeCell = { root: fakeRoot, main: fakeSeries, chart: { applyOptions: none, timeScale: () => ({ options: () => ({ rightOffset: 6 }), applyOptions: none, width: () => 800 }) } };
    let drops = 0;
    let armedBy = "";
    const ol = createOrderLines({ list: () => [{ key: "sl", price: 99, color: "#fff", text: "손절", drag: true, toggle: true }], onDrag: none, onToggle: none, onDrop: (k, moved) => (drops++, (armedBy = `${k} ${moved}`)) });
    ol.attach(fakeCell);
    const bodyTop = fakeBody.getBoundingClientRect().top;
    const press = (target) => {
      target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 30, clientY: bodyTop + 60 }));
      const on = ol.dragging;
      target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 30, clientY: bodyTop + 60 }));
      return on ? 1 : 0;
    };
    check("체결 창 밑을 지나는 손절선: 창의 단추를 누르면 선이 안 잡히고, 차트를 누르면 잡힌다", [press($1(".fb-add")), press(fakeBody)], [0, 1]);
    check("끌던 선을 놓으면 한 번 알린다 (그때 저장), 안 잡았으면 안 알린다 · 누르기만 했으면 moved = false", [drops, is(armedBy, "sl false")], [1, 1]);
    fakeBody.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 30, clientY: bodyTop + 60 }));
    const held = ol.dragKey;
    fakeBody.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 30, clientY: bodyTop + 62 }));
    fakeBody.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 30, clientY: bodyTop + 62 }));
    const shaky = armedBy; // 2픽셀 흔들림
    fakeBody.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 30, clientY: bodyTop + 60 }));
    fakeBody.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 30, clientY: bodyTop + 80 }));
    fakeBody.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 30, clientY: bodyTop + 80 }));
    check("끄는 동안 dragKey = 그 선 (대기선이면 체결을 안 본다) · 20픽셀 움직여 놓으면 moved = true (켜진 대기선은 이때 지정가 · 돌파를 다시 정한다) · 2픽셀 손떨림은 false", [is(held, "sl"), is(ol.dragKey, null), is(armedBy, "sl true"), is(shaky, "sl false")], [1, 1, 1, 1]);
    ol.detach();
    fakeRoot.remove();
  }

  // 0.68.0 예약 정리 · 수수료 포함 본전 · 버틴 기록
  {
    const is = (v, want) => (v === want ? 1 : 0);
    // (1) 예약이 없으면 0.67.0과 똑같다: 씨앗을 고정한 6,000봉 매매(진입·추가·일부 정리·익절·손절·청산)를 돌려
    //     0.67.0 엔진(커밋 5e44f4b)으로 같은 매매를 돌려 적어 둔 값과 비교한다
    const sim = (En, onBar) => {
      let seed = 79;
      const rnd = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let v = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        v = (v + Math.imul(v ^ (v >>> 7), 61 | v)) ^ v;
        return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
      };
      const r = En.rules({ fee_taker: 0.09, fee_maker: 0.03, slip: 0.01, max_lev: 20 });
      const recs = [];
      let px = 1000;
      let p = null;
      let liqSum = 0;
      for (let i = 0; i < 6000; i++) {
        const t = i * 60;
        if (!p) {
          p = En.open({ side: rnd() < 0.5 ? 1 : -1, price: px, margin: 500, lev: 1 + Math.floor(rnd() * 20), t, tick: 0.01, r, exact: rnd() < 0.3, maker: rnd() < 0.3 });
          p.tp = rnd() < 0.9 ? En.roundTick(p.entry * (1 + p.side * 0.01 * (0.3 + rnd())), 0.01) : null;
          p.sl = rnd() < 0.75 ? En.roundTick(p.entry * (1 - p.side * 0.02 * (0.3 + rnd())), 0.01) : null;
        } else if (rnd() < 0.06) En.add(p, { price: px, margin: 50 + rnd() * 400, tick: 0.01, r, exact: rnd() < 0.5, maker: rnd() < 0.5, t });
        else if (rnd() < 0.05 && En.reduce(p, p.qty * rnd() * 0.8, En.marketExit(p, px, r), "close", r, t)) p.liq = En.liqPrice(p, r);
        const o = px * (1 + (rnd() < 0.05 ? (rnd() - 0.5) * 0.02 : 0));
        const c = o * (1 + (rnd() - 0.5) * 0.014);
        const b = { t, o, c, h: Math.max(o, c) * (1 + rnd() * 0.003), l: Math.min(o, c) * (1 - rnd() * 0.003), brk: rnd() < 0.02 };
        px = c;
        liqSum += p.liq ?? 0;
        const x = onBar(En, p, b, r);
        if (x) {
          recs.push(En.close(p, { price: x.price, why: x.why, t: t + 60, sym: "T", r }));
          p = null;
        } else En.track(p, b, r);
      }
      const sum = (k) => recs.reduce((a, x) => a + (x[k] ?? 0), 0);
      const n = (w) => recs.filter((x) => x.why === w).length;
      return { recs, digest: [recs.length, n("tp"), n("sl"), n("liq"), sum("net"), sum("fees"), sum("entry"), sum("exit"), sum("qty"), sum("roe"), sum("mfe"), sum("mae"), liqSum] };
    };
    const GOLD_0670 = [172, 115, 51, 6, -13.165019045386472, 2411.9007359040243, 171230.14171240563, 171141.4007111877, 1927.4070000000004, -131.99692862188772, 164.5674702016941, -237.84214277869472, 6029318.440135441];
    const now = sim(E, (En, p, b, r) => {
      const l = En.fillsOnBar(p, b, r);
      return l.length ? l[l.length - 1] : null;
    });
    check("예약 없음 = 0.67.0: 같은 매매 6,000봉 → 거래 수 · 익절 · 손절 · 청산 · 손익 · 수수료 · 평단 · 나간 가격 · 수량 · 수익률 · MFE · MAE · 청산가 합계가 0.67.0 값 그대로", now.digest, GOLD_0670, 1e-6);
    const same = sim(E, (En, p, b, r) => {
      const a = En.exitOnBar(p, b, r);
      const l = En.fillsOnBar(p, b, r);
      if (l.length !== (a ? 1 : 0) || (a && (l[0].price !== a.price || l[0].why !== a.why || l[0].q !== p.qty || !l[0].all))) throw new Error("fillsOnBar ≠ exitOnBar");
      return a;
    });
    check("예약 없음: 봉마다 체결 목록 = 예전 판정(exitOnBar) 하나 그대로, 거래 기록도 같다", is(JSON.stringify(same.recs), JSON.stringify(now.recs)), 1);

    // (2) 수수료 포함 본전
    const rf = E.rules({ fee_taker: 0.09, fee_maker: 0.03, slip: 0.01, max_lev: 20 });
    const mk = (side, px = 100, t = 0) => E.open({ side, price: px, margin: 1000, lev: 10, t, tick: 0.01, r: rf });
    const zero = (p) => E.netAt(p, E.marketExit(p, E.breakEven(p, rf), rf), "sl", rf);
    const bL = mk(1);
    const bS = mk(-1);
    check("본전에서 시장가로 다 털면 0원: 롱 · 숏", [zero(bL), zero(bS)], [0, 0], 1e-9);
    check("본전은 롱이면 평단 위 · 숏이면 평단 아래", [E.breakEven(bL, rf) > bL.entry ? 1 : 0, E.breakEven(bS, rf) < bS.entry ? 1 : 0], [1, 1]);
    for (const p of [bL, bS]) E.add(p, { price: p.side > 0 ? 98 : 102, margin: 700, tick: 0.01, r: rf, exact: true, maker: true, t: 60 });
    check("지정가로 더한 몫(싼 수수료)이 섞여도 0원: 롱 · 숏", [zero(bL), zero(bS)], [0, 0], 1e-9);
    const be0 = E.breakEven(bL, rf);
    for (const p of [bL, bS]) E.reduce(p, 60, p.side > 0 ? 103 : 97, "close", rf, 120);
    check("일부 정리한 뒤에도 0원 · 본전은 남은 수량 기준이라 그대로", [zero(bL), zero(bS), E.breakEven(bL, rf)], [0, 0, be0], 1e-9);
    check("스위치를 끄면 본전 = 평단 · 수수료와 미끄러짐이 0이면 켜도 평단", [E.bePrice(bL, rf, false), E.bePrice({ side: -1, qty: 2, entry: 50, fee: 0 }, E.rules({ fee_taker: 0, slip: 0 }), true)], [bL.entry, 50], 1e-12);
    check("실 레버리지: 155개 × 46,700 ÷ 계좌 972,463.5 = 7.44배 · 계좌가 0 아래면 없음", [+E.realLev(155, 46700, 972463.5).toFixed(2), is(E.realLev(1, 100, -5), null)], [7.44, 1]);

    // (3) 예약 정리 (미끄러짐·수수료 0으로 손으로 푼 값)
    const rz = E.rules({ fee_taker: 0, fee_maker: 0, slip: 0, max_lev: 20 });
    const P = (side, resv, o = {}) => ({ side, qty: 100, entry: 100, fee: 0, margin: 10000, marginIn: 10000, lev: 1, liq: null, tp: null, sl: null, hi: 100, lo: 100, t: 0, resv, ...o });
    const bar = (o, h, l, c = o) => ({ t: 0, o, h, l, c, brk: false });
    const flat = (l) => l.map((x) => `${x.why}${x.id ?? ""}:${x.q}@${+x.price.toFixed(4)}${x.all ? "*" : ""}`).join(" ");
    const run = (p, b, r = rz, o) => flat(E.fillsOnBar(p, b, r, o));
    const half = { id: 1, px: 105, dir: 1, pct: 50 };
    check("롱 105에 50% 예약: 안 닿으면 없음 · 딱 닿으면 50개 @105 · 시가가 106으로 넘어 열리면 106", [is(run(P(1, [half]), bar(104, 104.9, 103)), ""), is(run(P(1, [half]), bar(104, 105, 103)), "resv1:50@105"), is(run(P(1, [half]), bar(106, 107, 105.5)), "resv1:50@106")], [1, 1, 1]);
    check("미끄러짐 1%면 불리하게 밀린다: 롱 105 → 103.95 · 숏 95 → 95.95", [E.fillsOnBar(P(1, [half]), bar(104, 106, 103), { ...rz, slip: 0.01 })[0].price, E.fillsOnBar(P(-1, [{ id: 1, px: 95, dir: -1, pct: 50 }]), bar(96, 97, 94), { ...rz, slip: 0.01 })[0].price], [103.95, 95.95], 1e-9);
    check("%는 체결되는 순간 들고 있는 수량의 %: 105에 50%, 106에 50% → 50개 다음 25개", is(run(P(1, [{ id: 2, px: 106, dir: 1, pct: 50 }, half]), bar(104, 107, 103)), "resv1:50@105 resv2:25@106"), 1);
    check("같은 봉: 불리한 쪽(98) 먼저, 그다음 유리한 쪽(105) · 같은 쪽은 시가에 가까운 것부터", [is(run(P(1, [half, { id: 2, px: 98, dir: -1, qty: 10 }]), bar(100, 106, 97)), "resv2:10@98 resv1:45@105"), is(run(P(-1, [{ id: 1, px: 90, dir: -1, qty: 5 }, { id: 2, px: 95, dir: -1, qty: 7 }, { id: 3, px: 103, dir: 1, qty: 9 }]), bar(100, 104, 89)), "resv3:9@103 resv2:7@95 resv1:5@90")], [1, 1]);
    check("손절·청산이 같은 봉에 닿으면 예약은 안 보고 전부 손절 · 청산", [is(run(P(1, [half], { sl: 97 }), bar(100, 106, 96)), "sl:100@97*"), is(run(P(1, [half], { liq: 96 }), bar(100, 106, 95)), "liq:100@96*")], [1, 1]);
    check("예약과 전부 익절선이 같은 봉에 닿으면 예약 먼저, 남은 50개에 익절", is(run(P(1, [half], { tp: 107 }), bar(104, 108, 103)), "resv1:50@105 tp:50@107*"), 1);
    check("개수 예약이 들고 있는 것보다 크면 전부 · 100%도 전부 → 남은 예약과 익절은 안 본다", [is(run(P(1, [{ id: 1, px: 105, dir: 1, qty: 999 }, { id: 2, px: 106, dir: 1, pct: 50 }], { tp: 107 }), bar(104, 108, 103)), "resv1:100@105*"), is(run(P(1, [{ id: 1, px: 105, dir: 1, pct: 100 }]), bar(104, 108, 103)), "resv1:100@105*")], [1, 1]);
    check("대기선이 체결된 봉: 불리한 쪽 예약만 (익절·유리한 예약은 다음 봉부터) · 순환매 추가가 체결된 봉은 예약을 아예 안 본다", [is(run(P(1, [half, { id: 2, px: 98, dir: -1, qty: 10 }], { tp: 107 }), bar(100, 108, 97), rz, { entry: true }), "resv2:10@98"), is(run(P(1, [half, { id: 2, px: 98, dir: -1, qty: 10 }]), bar(100, 108, 97), rz, { entry: true, cyc: true }), "")], [1, 1]);
    const tiny = P(1, [{ id: 1, px: 105, dir: 1, pct: 50 }], { qty: 0.001 });
    check("아주 작은 수량(0.001개)의 50% → 0.001개 (전부)", is(run(tiny, bar(104, 106, 103)), "resv1:0.001@105*"), 1);
    check("155개의 80% = 124개 · 10개의 33% = 3.3개 · 1개의 33.33% = 0.333개 (내림)", [E.resvQty({ pct: 80 }, 155), E.resvQty({ pct: 33 }, 10), E.resvQty({ pct: 33.33 }, 1)], [124, 3.3, 0.333], 1e-12);

    // 본전 따라감: 평단이 바뀌면 같이, 방향은 넣을 때 그대로
    const fS = mk(-1, 100);
    const put = (p, o, price, k = {}) => E.makeResv(p, o, { price, tick: 0.01, r: rf, ...k });
    const g1 = put(fS, { be: true, pct: 80 }, 101);
    fS.resv = [g1.resv];
    const beA = E.resvPx(fS, fS.resv[0], rf);
    E.add(fS, { price: 102, margin: 1000, tick: 0.01, r: rf, t: 60 });
    const beB = E.resvPx(fS, fS.resv[0], rf);
    check("본전 따라감: 더 팔아 평단이 오르면 예약 가격도 같이 · 방향은 그대로(−1) · 스위치를 끄면 평단", [beB > beA ? 1 : 0, beB, fS.resv[0].dir, E.resvPx(fS, fS.resv[0], rf, false)], [1, E.breakEven(fS, rf), -1, fS.entry], 1e-12);
    const q0 = fS.qty;
    const hit = E.fillsOnBar({ ...fS, tp: null, sl: null }, bar(101.5, 101.6, beB - 0.5), rf); // 익절·손절선은 꺼진 채 (panel.js armed)
    const netBe = E.reduce(fS, hit[0].q, hit[0].price, "resv", rf, 120);
    const lastF = fS.fills[fS.fills.length - 1];
    check("본전 따라감이 체결되면 확정 손익 ≈ 0 · 80%만 줄고 · 체결 기록은 '정리' + why 'resv'", [netBe, fS.qty, is(lastF.kind, "정리"), is(lastF.why, "resv")], [0, +(q0 - Math.floor(q0 * 0.8 * 1000 + 1e-6) / 1000).toFixed(3), 1, 1], 1e-9);
    check("예약 넣기 검사: 가격 없음 · 수량 없음 · 101% · 지금 가격과 같음 · 가격 모름", [put(fS, { px: 0, pct: 50 }, 101).why, put(fS, { px: 99, pct: 0 }, 101).why, put(fS, { px: 99, pct: 101 }, 101).why, put(fS, { px: 101.004, pct: 50 }, 101).why, put(fS, { px: 99, pct: 50 }, null).why].map((v, i) => is(v, ["px", "qty", "pct", "same", "wait"][i])), [1, 1, 1, 1, 1]);
    check("예약은 5개까지 · 번호는 안 겹친다 · 지금 가격 위면 +1", [is(put({ ...fS, resv: [1, 2, 3, 4, 5].map((id) => ({ id })) }, { px: 99, pct: 50 }, 101).why, "max"), put({ ...fS, resv: [{ id: 7 }] }, { px: 103, qty: 2.5 }, 101).resv.id, put(fS, { px: 103, qty: 2.5 }, 101).resv.dir], [1, 8, 1]);
    const rec5 = E.close(P(1, [half]), { price: 101, why: "resv", t: 60, sym: "T", r: rz });
    check("예약은 거래 기록에 남지 않는다 · 저장했다 읽어도 예약이 그대로", [is(rec5.resv, undefined), is(JSON.stringify(JSON.parse(JSON.stringify(P(1, [half]))).resv), JSON.stringify([half]))], [1, 1]);

    // (3-2) 추가 예약 (0.69.0, 미끄러짐·수수료 0으로 손으로 푼 값): 롱 10개 @100, 10배 → 증거금 100, 청산가 (100 − 10) ÷ 0.975 = 92.31
    const Q = (side, adds, o = {}) => {
      const p = { ...P(side, undefined, { qty: 10, margin: 100, marginIn: 100, lev: 10, adds: 0, fills: [] }), ...o };
      p.radd = adds.map(([px, qty, type = "limit"], i) => ({ id: i + 1, px, qty, type }));
      p.liq = E.liqPrice(p, rz);
      return p;
    };
    /** 앱의 judge()와 같은 차례: 닿은 추가 예약을 하나씩 채우고, 채웠으면 entry 규칙으로 나머지 */
    const walk = (p, b) => {
      const log = [];
      let entry = false;
      for (let x = E.nextAdd(p, b, rz); x; x = E.nextAdd(p, b, rz)) {
        p.radd = p.radd.filter((v) => v !== x.x);
        E.add(p, { price: x.price, exact: true, maker: x.maker, margin: ((x.x.qty * x.price) / p.lev) * (1 + 1e-9), tick: 0.01, r: rz, t: 60, why: "resv" });
        log.push(`+${x.x.qty}@${x.price}`);
        entry = true;
      }
      const rest = flat(E.fillsOnBar(p, b, rz, { entry }));
      return [...log, rest].filter(Boolean).join(" ");
    };
    check("추가 예약(지정가 98): 딱 닿기만 하면 아직 · 지나가면 98에 10개 → 평단 99", (() => {
      const p = Q(1, [[98, 10]]);
      const a = is(walk(p, bar(100, 101, 98)), "");
      const b = is(walk(p, bar(100, 101, 97.9)), "+10@98");
      return [a, b, p.entry, p.qty, p.radd.length];
    })(), [1, 1, 99, 20, 0], 1e-9);
    check("손절(97)이 먼저 닿는 깊은 예약(96)은 안 채운다 → 98만 채우고 20개 전부 손절", is(walk(Q(1, [[96, 10], [98, 10]], { sl: 97 }), bar(100, 101, 95)), "+10@98 sl:20@97*"), 1);
    check("청산가는 채울 때마다 다시 본다: 95가 차면 청산가가 92.31 → 90.00이라 92도 찬다 · 95가 없으면 92에 가기 전에 청산", [is(walk(Q(1, [[92, 10], [95, 10]]), bar(100, 101, 91)), "+10@95 +10@92"), walk(Q(1, [[92, 10]]), bar(100, 101, 91)).startsWith("liq:10@92.3") ? 1 : 0], [1, 1]);
    check("돌파(103 · 105)와 지정가(98)가 한 봉에 다 닿으면 돌파 먼저, 가까운 것부터", is(walk(Q(1, [[98, 1], [105, 1, "stop"], [103, 1, "stop"]]), bar(100, 106, 97)), "+1@103 +1@105 +1@98"), 1);
    check("시가가 이미 손절을 넘어 열리면 돌파 추가는 없다 · 숏도 거울처럼 (102 → 104, 손절 103이면 102만)", [is(walk(Q(1, [[103, 1, "stop"]], { sl: 97 }), bar(95, 104, 94)), "sl:10@95*"), is(walk(Q(-1, [[104, 10], [102, 10]], { sl: 103 }), bar(100, 105, 99)), "+10@102 sl:20@103*")], [1, 1]);
    check("추가가 찬 봉에서는 익절 · 유리한 정리 예약을 안 본다 (다음 봉부터)", (() => {
      const p = { ...Q(1, [[98, 10]], { tp: 104 }), resv: [half] };
      return [is(walk(p, bar(100, 106, 97)), "+10@98"), is(walk(p, bar(104, 106, 103)), "tp:20@104*")];
    })(), [1, 0]);
    const more = (o, room = 1000, p = Q(1, [])) => E.makeAdd(p, o, { price: 100, tick: 0.01, r: rf, room });
    check("추가 예약 넣기: 아래면 지정가 · 위면 돌파 · 같은 가격 · 가격/수량 없음 · 5개까지", [is(more({ px: 98, qty: 2.0006 }).add.type, "limit"), more({ px: 98, qty: 2.0006 }).add.qty, is(more({ px: 103, qty: 1 }).add.type, "stop"), is(more({ px: 100.004, qty: 1 }).why, "same"), is(more({ qty: 1 }).why, "px"), is(more({ px: 98, qty: 0 }).why, "qty"), is(more({ px: 98, qty: 1 }, 1000, Q(1, [1, 2, 3, 4, 5].map(() => [90, 1]))).why, "max")], [1, 2, 1, 1, 1, 1, 1], 1e-12);
    const cost1 = E.addCost({ px: 98, qty: 1, type: "limit" }, 10, rf);
    const poor = more({ px: 98, qty: 50 }, 100);
    check("묶이는 돈 = 증거금 + 수수료 · 합계 · 모자라면 걸 수 있는 개수 (그 개수는 걸리고 하나 더는 안 걸린다)", [cost1, E.lockedOf(Q(1, [[98, 1], [98, 2]]), rf), is(poor.why, "money"), more({ px: 98, qty: poor.max }, 100).add ? 1 : 0, more({ px: 98, qty: poor.max + 0.002 }, 100).add ? 1 : 0], [9.8 + 98 * rf.maker, 3 * cost1, 1, 1, 0], 1e-9);
    check("체결 때 돈이 줄었으면 되는 만큼만 · 넉넉하면 그대로 · 없으면 0", [E.fitQty(5, 100, 10, 0, 20), E.fitQty(5, 100, 10, 0, 999), E.fitQty(5, 100, 10, 0, -3)], [2, 5, 0], 1e-9);
    check("추가 예약이 없으면 아무 일도 없다 · 체결 기록은 '추가' + why 'resv' (그냥 추가에는 why가 없다)", (() => {
      const p = Q(1, [[98, 1]]);
      walk(p, bar(100, 101, 97));
      E.add(p, { price: 97, margin: 10, tick: 0.01, r: rz, t: 70 });
      const [a, b] = p.fills.slice(-2);
      return [is(E.nextAdd(Q(1, []), bar(100, 200, 1), rz), null), is(a.why, "resv"), is("why" in b, false)];
    })(), [1, 1, 1]);

    // (3-3) 대기선 처음 자리 (0.69.0): 가격 자릿수는 그대로 두고, 반올림이 지금 가격에 붙으면 한 칸 떼어 놓는다
    check("대기선 처음 자리: 1.1402 (한 칸 0.01) 숏 1.15 · 롱 1.13 / 44812.8 (한 칸 0.1) 숏 44947.2 · 롱 44678.4 = 예전과 같다", [E.startPx(-1, 1.1402, 0.3, 0.01), E.startPx(1, 1.1402, 0.3, 0.01), E.startPx(-1, 44812.8, 0.3, 0.1), E.startPx(1, 44812.8, 0.3, 0.1)], [1.15, 1.13, 44947.2, 44678.4], 1e-9);

    // (4) 버틴 기록
    const w = E.open({ side: -1, price: 100, margin: 1000, lev: 10, t: 0, tick: 0.01, r: rz });
    const w0 = [w.maxQty, is(w.worst, null)];
    E.track(w, { t: 60, o: 100, h: 102, l: 99, c: 101 }, rz);
    E.track(w, { t: 120, o: 101, h: 101.5, l: 98, c: 99 }, rz);
    E.add(w, { price: 101, margin: 1010, tick: 0.01, r: rz, t: 130 });
    const maxW = w.maxQty;
    E.reduce(w, 150, 100.5, "close", rz, 140);
    check("버틴 기록: 숏 100개는 고가 102에서 −$200 (그 봉 시각 60) · 더 얕은 봉은 안 바꿈 · 최대 보유는 정리해도 그대로 200개", [...w0, w.worst.usd, w.worst.t, maxW, w.maxQty], [100, 1, -200, 60, 200, 200], 1e-9);
    const wr = E.close(w, { price: 110, why: "sl", t: 200, sym: "T", r: rz });
    check("손절로 더 깊게 끝나면 그 값(50개 × −9.5 = −$475)이 가장 깊은 평가손 · 기록에 같이 남는다", [wr.worst.usd, wr.worst.t, wr.maxQty], [-475, 200, 200], 1e-9);
    const old = { side: 1, qty: 3, entry: 50, fee: 0, margin: 150, marginIn: 150, lev: 1, hi: 50, lo: 50, t: 5 };
    E.track(old, { t: 60, o: 50, h: 51, l: 40, c: 45 }, rz);
    E.add(old, { price: 45, margin: 45, tick: 0.01, r: rz, t: 70 });
    const oldR = E.close(old, { price: 46, why: "close", t: 80, sym: "T", r: rz });
    check("옛 포지션(값 없음)은 끝까지 모르는 채로 → 기록에도 없다 (화면에 —)", [is(oldR.maxQty, undefined), is(oldR.worst, undefined)], [1, 1]);
  }

  // 미리 깔기 (대기 주문) · 손절 기준 수량 (0.4.0)
  check("대기선 종류: 롱 현재가 아래 = 지정가 · 위 = 돌파 · 숏 위 = 지정가 · 아래 = 돌파", [E.pendingType(1, 99, 100), E.pendingType(1, 101, 100), E.pendingType(-1, 101, 100), E.pendingType(-1, 99, 100)].map((x) => (x === "limit" ? 1 : 2)), [1, 2, 1, 2]);
  const pf = (o, bo, bh, bl, brk = false) => {
    const v = E.fillPending(o, { o: bo, h: bh, l: bl, c: bo, brk }, rl);
    return v ? [v.price, v.maker ? 1 : 0] : [0, 0];
  };
  const lim = { side: 1, price: 99, type: "limit" };
  check("롱 지정가 99: 닿기만 하면 안 됨 · 한 틱 넘으면 99에 지정가 수수료 · 장중 98.5로 건너뛰면 99 · 장 시작 첫 봉이면 98.5", [...pf(lim, 99.5, 100, 99), ...pf(lim, 99.5, 100, 98.99), ...pf(lim, 98.5, 99, 98), ...pf(lim, 98.5, 99, 98, true)], [0, 0, 99, 1, 99, 1, 98.5, 1]);
  // 끊긴 뒤 첫 봉 (0.16.0): 1분봉이 이어지면 아님 · 30분 넘게 비면(미국 주식 16:00 → 다음 날 9:30) 맞음 · 주식 일봉은 늘 맞음 · 24시간 코인 일봉은 아님 · 앞 봉 모름 = 맞음
  const MIN1 = 60;
  const DAY1 = 86400;
  check("끊긴 뒤 첫 봉: 이어진 1분봉 · 20분 빔 · 장 마감 → 다음 날 장 시작 · 주식 일봉 · 코인 일봉 · 앞 봉 없음", [E.isBreak({ t: 0 }, { t: MIN1 }, MIN1, false), E.isBreak({ t: 0 }, { t: 21 * MIN1 }, MIN1, false), E.isBreak({ t: 0 }, { t: 17.5 * 3600 }, MIN1, false), E.isBreak({ t: 0 }, { t: DAY1 }, DAY1, false), E.isBreak({ t: 0 }, { t: DAY1 }, DAY1, true), E.isBreak(undefined, { t: 0 }, MIN1, true)].map((v) => (v ? 1 : 0)), [0, 0, 1, 1, 0, 1]);
  const stp = { side: 1, price: 101, type: "stop" };
  check("롱 돌파 101: 닿으면 시장가 · 시가가 102로 건너뛰면 102 (미끄러짐 0)", [...pf(stp, 100, 101, 99.8), ...pf(stp, 102, 102.5, 101.5)], [101, 0, 102, 0]);
  const sh = { side: -1, price: 101, type: "limit" };
  check("숏 지정가 101: 한 틱 넘게 올라오면 101", pf(sh, 100.5, 101.01, 100.2), [101, 1]);
  check("손절 기준 수량: $100 · 손절 0.25% · 미끄러짐 0 · 수수료 0.09%×2 → 포지션 $23,255.81", E.sizeForRisk(100, 0.0025, rl), 100 / 0.0043, 1e-6);
  const pm = E.open({ side: 1, price: 100, margin: 1000, lev: 1, t: 0, tick: 0.01, r: rl, exact: true, maker: true, tp: 103, sl: 98 });
  check("대기선 체결: 그 가격 그대로 · 지정가 수수료 · 미리 깐 익절·손절", [pm.entry, pm.fee, pm.tp, pm.sl], [100, 1000 * 0.0003, 103, 98], 1e-9);

  // 오른쪽 클릭으로 꺼내는 익절·손절선 · 개수로 첫 진입 (0.70.0)
  {
    const is = (v, want) => (v === want ? 1 : 0);
    check("오른쪽 클릭 자리: 숏은 지금 가격 위 = 손절 · 아래 = 익절, 롱은 반대", [is(E.levelAt(-1, 1434.57, 1359.74), "sl"), is(E.levelAt(-1, 1300, 1359.74), "tp"), is(E.levelAt(1, 1434.57, 1359.74), "tp"), is(E.levelAt(1, 1300, 1359.74), "sl")], [1, 1, 1, 1]);
    check("청산이 먼저인 자리: 숏 청산 1454.81 → 1434.57은 놓을 수 있음 · 1454.81 · 1460은 못 놓음 / 롱 청산 92 → 95는 됨 · 91은 안 됨 / 청산가 없음은 늘 됨", [E.pastLiq({ side: -1, liq: 1454.81 }, 1434.57), E.pastLiq({ side: -1, liq: 1454.81 }, 1454.81), E.pastLiq({ side: -1, liq: 1454.81 }, 1460), E.pastLiq({ side: 1, liq: 92 }, 95), E.pastLiq({ side: 1, liq: 92 }, 91), E.pastLiq({ side: 1, liq: null }, 1)].map(Number), [0, 1, 1, 0, 1, 0]);
    const rq = E.rules({ fee_taker: 0.09, fee_maker: 0.03, slip: 0.01, max_lev: 20 });
    const enter = (o) => E.open({ side: o.side, price: o.price, margin: E.marginForEntry({ ...o, r: rq }), lev: o.lev, t: 0, tick: o.tick, r: rq, exact: !!o.exact, maker: !!o.exact });
    const eth = enter({ side: -1, lev: 10, qty: 10, price: 1358.24, tick: 0.01 });
    check("개수로 첫 진입: ETH 10개 · 숏 10배 @1358.24 → 체결 1358.10 · 딱 10개 · 내 돈 $1,358.10", [eth.qty, eth.entry, eth.margin], [10, 1358.1, 1358.1], 1e-6);
    // 가격 · 배율 · 방향 · 시장가/대기선을 바꿔 가며 적은 개수가 그대로 들어가나 (0.001 모자라거나 남지 않게)
    let bad = 0;
    let n = 0;
    for (const price of [0.37, 1.14, 63.2, 1358.24, 44812.8, 103250.5])
      for (const lev of [1, 3, 3.75, 10, 20])
        for (const qty of [0.001, 0.015, 0.333, 1, 9.984, 10, 155, 12345.678])
          for (const side of [1, -1])
            for (const exact of [false, true]) {
              n++;
              const p = enter({ side, lev, qty, price, tick: 0.01, exact });
              if (!p || p.qty !== qty) bad++;
            }
    check(`개수로 첫 진입: ${n}가지 모두 적은 개수 그대로`, [n, bad], [960, 0]);
    const plan = { side: 1, entry: 100, qty: 10, fee: 0, tp: 102, sl: 99 };
    check("손익비는 두 선을 다 꺼냈을 때만: 둘 다 2 · 손절만 · 익절만 꺼내면 없음 (거래 기록에도 안 남는다)", [E.rrOf(plan), is(E.rrOf({ ...plan, tpHid: true }), null), is(E.rrOf({ ...plan, slHid: true }), null), is(E.rrRead({ ...plan, slHid: true }, rq), null)], [2, 1, 1, 1]);

    // 마우스 자리 → 가격: 눈금 · 아래 지표 칸 위에서는 없음
    const { createOrderLines } = await import("../trade/orderlines.js");
    const none = () => {};
    const rootEl = document.createElement("div");
    const bodyEl = document.createElement("div");
    bodyEl.className = "cell-body";
    bodyEl.style.cssText = "width:900px;height:400px";
    rootEl.append(bodyEl);
    document.body.append(rootEl);
    const series = { priceToCoordinate: () => 60, coordinateToPrice: (y) => 1000 - y, createPriceLine: () => ({ applyOptions: none }), removePriceLine: none, attachPrimitive: none, detachPrimitive: none, applyOptions: none, priceScale: () => ({ applyOptions: none }) };
    const chart = { applyOptions: none, paneSize: () => ({ height: 300, width: 800 }), timeScale: () => ({ options: () => ({ rightOffset: 6 }), applyOptions: none, width: () => 800 }) };
    const ol2 = createOrderLines({ list: () => [], onDrag: none });
    const at = (x, y, target = bodyEl) => {
      const b = bodyEl.getBoundingClientRect();
      return ol2.priceAt({ target, clientX: b.left + x, clientY: b.top + y });
    };
    const before = at(100, 50);
    ol2.attach({ root: rootEl, main: series, chart });
    check("오른쪽 클릭한 자리의 가격: 안 붙은 칸 없음 · 차트 950 · 가격 눈금 없음 · 아래 지표 칸 없음 · 차트 밖 없음", [is(before, null), at(100, 50), is(at(850, 50), null), is(at(100, 350), null), is(at(100, 50, document.body), null)], [1, 950, 1, 1, 1], 1e-6);
    ol2.detach();
    rootEl.remove();
  }

  // 📒 매매 일지 (web/trade/journal.js, 시안 A + C)
  const J = await import("../trade/journal.js");
  check("📒 버틴 기록 한 줄: 값이 있으면 개수 · 돈 · 시각, 옛 기록은 —", [J.heldLine({ maxQty: 155, worst: { usd: -66900.5, t: 1764593220 }, tf: "5m" }).startsWith("최대 155개 · 가장 깊은 평가손 −$66,900.50 (") ? 1 : 0, J.heldLine({}) === "최대 — · 가장 깊은 평가손 —" ? 1 : 0, J.RESULT.resv?.[0] === "예약 정리" ? 1 : 0], [1, 1, 1]);
  const tl = [
    { sym: "bn:NVDAUSDT", side: 1, net: 5, ses: 2, why: "tp" },
    { sym: "bn:NVDAUSDT", side: -1, net: -3, ses: 2, why: "sl" },
    { sym: "QQQ", side: 1, net: 10, why: "close" },
  ]; // 새것부터
  check("누적 손익 곡선: 매매한 차례대로 (옛것부터) 0 → 10 → 7 → 12", J.curve(tl), [0, 10, 7, 12]);
  check("걸러 보기: NVDA만 2개 · 숏만 1개 · 판 2만 2개 · 예전 기록 1개", [J.filterTrades(tl, { sym: "bn:NVDAUSDT" }).length, J.filterTrades(tl, { side: -1 }).length, J.filterTrades(tl, { ses: "2" }).length, J.filterTrades(tl, { ses: "old" }).length], [2, 1, 2, 1]);
  const ss = J.sessionsOf(tl);
  check("연습 판 묶기: 2판 · 판 2는 2번 +2 · 판 표시 없는 것은 '예전 기록'", [ss.length, ss[0].n, ss[0].net, ss[1].label === "예전 기록" ? 1 : 0], [2, 2, 2, 1]);
  check("익절인데 손해 알림: 익절 −1.33 → 알림 · 익절 +5 → 없음", [J.tpLoss({ why: "tp", net: -1.33 }) ? 1 : 0, J.tpLoss({ why: "tp", net: 5 }) ? 1 : 0], [1, 0]);
  const csv = J.toCsv([{ sym: "QQQ", label: "QQQ", tf: "1D", side: 1, lev: 1, qty: 2, entry: 100, exit: 101, why: "tp", t0: 0, t1: 86400, net: 1.5, fees: 0.5, memo: '지지선, "확인" 후' }]).split("\r\n");
  check("CSV: 머리 22칸 + 한 줄 · 쉼표·따옴표가 든 메모는 따옴표로 감쌈", [csv.length, csv[0].split(",").length, csv[1].endsWith('"지지선, ""확인"" 후"') ? 1 : 0], [2, 22, 1]);

  // 차트를 뒤로 밀어 받은 봉·옛날 구간 1분봉은 떨어진 덩어리 → "지금까지 이어진 부분"만 센다 (0.6.0)
  const HIS = await import("../trade/history.js");
  check("이어진 부분의 시작: 빈 곳 없으면 첫 봉 · 있으면 마지막 빈 곳 뒤 봉", [HIS.blockStart([], 100), HIS.blockStart([[200, 500], [700, 900]], 100)], [100, 900]);
  // 토스 1분봉 깊이 찾기 (0.6.3): 가짜 토스 = 400일 전부터 있음 → 1년 ○, 2년 × → 반씩 좁혀 400일 전 근처 (2일 안)
  const D = 86400;
  const now = 2_000_000_000;
  // 차트 봉 2년씩 받기 (0.9.0): 보름치 → 2년 · 거의 2년(1.95년) → 4년 · 3년 → 4년 · 4년 → 6년
  const Y = HIS.YEAR;
  check("2년씩 받기: 보름 → 2 · 1.95년 → 4 · 3년 → 4 · 4년 → 6 · 없음 → 2", [now - 15 * D, now - 1.95 * Y, now - 3 * Y, now - 4 * Y, now].map((f) => HIS.nextYears(f, now)), [2, 4, 4, 6, 2]);
  const dp = await HIS.findDepth(async (t) => t >= now - 400 * D, now);
  const none = await HIS.findDepth(async () => false, now);
  const all = await HIS.findDepth(async () => true, now);
  // 토스 1분봉 → 5분·1시간봉 (0.7.0): 한국 09:00 = UTC 00:00이라 정시 묶음이 야후 봉과 같은 자리
  const k0 = Date.UTC(2024, 0, 2, 0, 0) / 1000; // 2024-01-02 09:00 한국
  const ms = [0, 1, 2, 3, 4, 5, 59, 60].map((i) => ({ t: k0 + i * 60, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 10 }));
  const b5 = HIS.bucketRows(ms, 300);
  const b60 = HIS.bucketRows(ms, 3600);
  check("1분봉 묶기: 5분봉 4개(09:00 5개·09:05·09:55·10:00) · 첫 5분봉 시100 고105 저99 종104.5 거래량50 · 1시간봉 2개", [b5.length, b5[0].o, b5[0].h, b5[0].l, b5[0].c, b5[0].v, b60.length, b60[0].c], [4, 100, 105, 99, 104.5, 50, 2, 159.5]);
  check("정규장만 (한국 시각): 08:59 × · 09:00 ○ · 15:30 ○ · 15:31 × · 19:00(넥스트레이드) ×", [-1, 0, 390, 391, 600].map((m) => (HIS.krRegular({ t: k0 + m * 60 }) ? 1 : 0)), [0, 1, 1, 0, 0]);
  check("토스 깊이 찾기: 400일 전부터 → 2일 안으로 · 하나도 없음 → null · 10년 다 → beyond", [Math.abs(dp.oldest - (now - 400 * D)) <= 2 * D ? 1 : 0, none.oldest, all.beyond ? 1 : 0, dp.checked.length <= 20 ? 1 : 0], [1, null, 1, 1]);
}

// ── 💰 프로필 두 개: 📡 실시간 · ⏪ 리플레이 (0.35.0, web/trade/books.js) ──
section("모의매매 프로필 — 실시간·리플레이 따로 (0.35.0)");
{
  const BK = await import("../trade/books.js");
  const eq = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    ok ? pass++ : fail++;
    out.insertAdjacentHTML("beforeend", `<div class="row ${ok ? "ok" : "bad"}">${name}${ok ? "" : ` <span class="muted">얻음 ${JSON.stringify(got)} · 기대 ${JSON.stringify(want)}</span>`}</div>`);
  };
  // 옛 파일: 리플레이 기록 2개(+30, −10) · 실시간 기록 1개(+50) · 📡로 들고 있던 포지션(일부 정리 +5) → 잔고 10,075
  const old = { start: 10000, cash: 10075, trades: [{ net: 30 }, { net: 50, live: true }, { net: -10 }], livePos: { pos: { side: 1, qty: 1, realized: 5 }, sym: "bn:BTCUSDT", label: "BTCUSDT", tf: "5m", d: 1, ses: 7, sesLabel: "판", price: 100, at: 1000090 } };
  const m = BK.readBooks(old, 5000);
  eq("옛 파일 나누기: 리플레이 잔고 10,075 − 55 = 10,020 · 실시간 10,000 + 55 = 10,055 · 기록 2개·1개 (합계는 그대로)", [m.replay.cash, m.live.cash, m.replay.trades.length, m.live.trades.length, m.replay.cash + m.live.cash - m.live.start], [10020, 10055, 2, 1, 10075]);
  eq("옛 📡 포지션은 정리하지 않고 실시간 판으로 이어 감 · 마지막으로 본 1분봉부터 · 처음 보여 줄 프로필 = 실시간", [m.liveSes.sym, m.liveSes.pos.qty, m.liveSes.snap, m.profile], ["bn:BTCUSDT", 1, { t: 1000080, h: 100, l: 100, c: 100 }, "live"]);
  const empty = BK.readBooks(null, 5000);
  eq("파일이 없으면 두 프로필 모두 시작 자금 · 프로필은 설정 그대로", [empty.replay.cash, empty.live.cash, empty.liveSes, empty.profile], [5000, 5000, null, null]);
  const w = BK.writeBooks({ replay: m.replay, live: m.live, paused: { sym: "QQQ" }, liveSes: m.liveSes });
  const back = BK.readBooks(JSON.parse(JSON.stringify(w)), 5000);
  eq("저장 → 다시 읽기: 바깥 잔고·기록 = 리플레이 (옛 버전도 이것만 읽음) · 멈춘 판·실시간 판 그대로", [w.v, w.cash, w.trades.length, back.live.cash, back.paused.sym, back.liveSes.pos.realized, back.profile], [2, 10020, 2, 10055, "QQQ", 5, null]);
  // 실시간 판단 봉: 지난번 본 봉(t=0, 고 101 저 99 종 100) → 그 봉은 새로 나간 고가만, 그 뒤 봉은 하나씩
  const snap = { t: 0, h: 101, l: 99, c: 100 };
  const bars = [{ t: -60, o: 1, h: 1, l: 1, c: 1 }, { t: 0, o: 100, h: 102, l: 99, c: 101 }, { t: 60, o: 101, h: 103, l: 100, c: 102 }, { t: 120 + 3600, o: 104, h: 105, l: 103, c: 104 }];
  const r = BK.stepsFrom(snap, bars, 60, false);
  eq("같은 봉은 그때보다 새로 나간 것만 (시 100 고 102 저 100) · 다음 봉 그대로 · 1시간 비면 장 시작 첫 봉(brk) · 앞 봉은 뺌", r.steps.map((b) => [b.t, b.o, b.h, b.l, b.c, b.brk ? 1 : 0, b.end]), [[0, 100, 102, 100, 101, 0, 60], [60, 101, 103, 100, 102, 0, 120], [3720, 104, 105, 103, 104, 1, 3780]]);
  eq("새 기준 = 마지막 봉 · 움직임이 없으면 판단할 봉 없음 · 기준이 없으면 기준만", [r.snap, BK.stepsFrom(snap, [{ t: 0, o: 100, h: 101, l: 99, c: 100 }], 60, true).steps.length, BK.stepsFrom(null, bars, 60, true).steps.length, BK.stepsFrom(null, bars, 60, true).snap.t], [{ t: 3720, h: 105, l: 103, c: 104 }, 0, 0, 3720]);
  // 1분봉 빈 곳 → 1시간봉으로: 12:34에 멈춤 → 12:00 봉은 시가 = 그때 가격, 13:00 봉 그대로 → 기준은 13:59
  const H = 3600;
  const s2 = { t: 12 * H + 34 * 60, h: 50, l: 50, c: 50 };
  const cov = BK.pickCover([{ t: 11 * H }, { t: 12 * H }, { t: 13 * H }, { t: 14 * H }].map((b) => ({ ...b, o: 49, h: 52, l: 47, c: 51 })), H, s2.t + 60, 14 * H);
  const cs = BK.coverSteps(s2, cov, H, true);
  eq("빈 곳 덮기: 12시·13시 봉 · 첫 봉 시가 = 멈춘 가격 50 · 새 기준 13:59 종가 51", [cov.map((b) => b.t / H), cs.steps.map((b) => b.o), cs.snap], [[12, 13], [50, 49], { t: 14 * H - 60, h: 51, l: 51, c: 51 }]);
}

section("📋 이미지 복사 — 칸을 한 장으로 (0.18.0)");
{
  const { composeCells } = await import("../ui/snapshot.js");
  const mkCell = (left, k) => {
    const root = document.createElement("div");
    root.style.cssText = `position:fixed;left:${left}px;top:0;width:100px;height:60px`;
    root.innerHTML = `<div style="height:20px;color:rgb(255,0,0);font:700 16px sans-serif;overflow:hidden">■■■<button style="background:rgb(0,0,255);width:30px;height:20px;border:0"></button></div><div class="ch" style="position:absolute;left:0;top:20px;width:100px;height:40px"></div><div style="display:none;position:absolute;left:60px;top:0;width:40px;height:20px;background:rgb(255,255,0)"></div>`;
    document.body.append(root);
    const shot = document.createElement("canvas");
    shot.width = 100 * k;
    shot.height = 40 * k;
    const g = shot.getContext("2d");
    g.fillStyle = "rgb(0,128,0)";
    g.fillRect(0, 0, shot.width, shot.height);
    return { root, chart: root.querySelector(".ch"), shot };
  };
  const px = (cv, x, y) => [...cv.getContext("2d").getImageData(x, y, 1, 1).data];
  const count = (cv, x, y, w, want) => {
    const d = cv.getContext("2d").getImageData(x, y, w, 18).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (want(d[i], d[i + 1], d[i + 2])) n++;
    return n;
  };
  const a = mkCell(0, 1);
  const b = mkCell(104, 1);
  const two = composeCells([a, b]);
  check("분할 두 칸: 화면 배치 그대로 204×60", [two.width, two.height], [204, 60]);
  check("칸 사이는 불투명 어두운 바탕 (흰색이 비치지 않게)", px(two, 102, 30), [11, 13, 16, 255]);
  check("차트 그림이 두 칸 모두 제자리에", [px(two, 50, 40)[1], px(two, 150, 40)[1]], [128, 128]);
  check("머리줄 글자가 칸 색 그대로 들어감", count(two, 0, 0, 40, (r, gr, bl) => r > 200 && gr < 60 && bl < 60) > 10 ? 1 : 0, 1);
  check("버튼·숨긴 것은 그림에 없음 (파랑·노랑 0칸)", count(two, 0, 0, 100, (r, gr, bl) => (bl > 200 && r < 60) || (r > 200 && gr > 200 && bl < 60)), 0);
  a.root.remove();
  b.root.remove();
  const c = mkCell(0, 2);
  const one = composeCells([c]);
  check("윈도우 배율 200%: 한 칸 200×120, 차트도 2배로", [one.width, one.height, px(one, 100, 80)[1]], [200, 120, 128]);
  c.root.remove();
}

section("🧲 꼭지점 자석·평행선 복사 (0.20.0)");
{
  const { snapPeak, parallelOffset } = await import("../drawings/geom.js");
  const bars = [[10, 9], [12, 10], [15, 11], [13, 10], [11, 8], [12, 9]].map(([h, l]) => ({ h, l, c: (h + l) / 2 }));
  const yOf = (p) => 300 - p * 10; // 1원 = 화면 10칸
  const snap = (L, K, price, reach = 40, line = false) => {
    const r = snapPeak(bars, L, K, yOf(price), yOf, reach, line);
    return r ? [r.L, r.p] : [-1, -1];
  };
  check("옆 봉(3번)을 고점 높이로 눌러도 진짜 고점 2번 15에 붙음", snap(3, 2, 14), [2, 15]);
  check("같은 봉을 아래쪽으로 누르면 진짜 저점 4번 8에 붙음", snap(3, 2, 8.5), [4, 8]);
  check("고점·저점 둘 다 멀면 안 붙음", snap(3, 1, 11.5, 30), [-1, -1]);
  check("찾는 폭 밖의 고점은 안 봄 (0번 ±1봉 → 1번 12)", snap(0, 1, 12), [1, 12]);
  check("봉이 없는 먼 오른쪽은 안 붙음", snap(20, 2, 14), [-1, -1]);
  check("선 차트는 고가·저가 대신 종가로", snap(2, 1, 13, 40, true), [2, 13]);
  const flat = [{ h: 10, l: 9, c: 9.5 }, { h: 10, l: 9, c: 9.5 }, { h: 10, l: 9, c: 9.5 }];
  check("같은 고가가 여럿이면 누른 곳에 가까운 봉", snapPeak(flat, 2, 2, yOf(10), yOf, 40).L, 2);
  const id = (x) => x;
  check("고점끼리 이은 선 → 가장 낮은 저점으로 (사이 봉 기준 -5)", parallelOffset(bars, { L: 2, F: 15 }, { L: 5, F: 12 }, id), -5);
  check("저점끼리 이은 선 → 가장 높은 고점으로 (+5.667)", parallelOffset(bars, { L: 1, F: 10 }, { L: 4, F: 8 }, id), 5 + 2 / 3, 1e-9);
  check("로그 눈금: 수평선 15 → 저점 8 = 비율로 옮김", Math.exp(parallelOffset(bars, { L: 2, F: Math.log(15) }, { L: 4, F: Math.log(15) }, Math.log)), 8 / 15, 1e-9);
  check("두 점 사이에 봉이 없으면 안 만듦", parallelOffset(bars, { L: 20, F: 1 }, { L: 30, F: 2 }, id) ?? -1, -1);
}

section("📏 자 오른쪽 클릭 — 그리기 도구와 같은 규칙 (0.19.1)");
{
  const { createMeasure } = await import("../ui/measure.js");
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:0;top:0;width:400px;height:300px";
  box.setPointerCapture = () => {}; // 시험에서 만든 포인터는 잡을 수 없다
  document.body.append(box);
  const chart = { timeScale: () => ({ coordinateToLogical: (x) => x, logicalToCoordinate: (l) => l, subscribeVisibleLogicalRangeChange() {} }), applyOptions() {} };
  const series = { coordinateToPrice: (y) => 300 - y, priceToCoordinate: (p) => 300 - p };
  const m = createMeasure({ chart, getSeries: () => series, box, getBars: () => [], isDaily: () => false, getDecimals: () => 2 });
  const ptr = (type, x, y, extra) => box.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerType: "mouse", ...extra }));
  const click = (x, y) => (ptr("pointerdown", x, y), ptr("pointerup", x, y));
  const right = () => {
    const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    box.dispatchEvent(e);
    return e.defaultPrevented ? 1 : 0; // 1 = 자가 받음, 0 = 칸의 복사 메뉴로
  };
  const shown = () => (box.querySelector(".measure-label").style.display === "none" ? 0 : 1);
  m.toggle(true);
  click(100, 100);
  const first = [shown(), right(), shown(), m.on ? 1 : 0];
  check("첫 점 찍고 오른쪽 클릭: 첫 점만 취소, 자는 켜진 채", first, [1, 1, 0, 1]);
  click(100, 100);
  click(200, 50);
  const done = [shown(), right(), shown(), m.on ? 1 : 0];
  check("다 재고 오른쪽 클릭: 자 꺼짐, 잰 결과는 남음", done, [1, 1, 1, 0]);
  check("자가 꺼져 있으면 오른쪽 클릭은 칸의 복사 메뉴로", right(), 0);
  m.clear();
  m.toggle(true);
  check("자만 켜고 오른쪽 클릭: 자 꺼짐", [right(), m.on ? 1 : 0], [1, 0]);
  ptr("pointerdown", 100, 100, { shiftKey: true });
  ptr("pointermove", 150, 60, { shiftKey: true });
  check("자 없이 Shift+끌기 중 오른쪽 클릭: 재던 것 취소", [right(), shown()], [1, 0]);
  ptr("pointerup", 150, 60, { shiftKey: true });
  box.remove();
}

// ── 월봉·년봉 (0.25.0): 일봉을 묶어 만든다. 주봉·일봉은 예전과 똑같아야 한다 ──
section("월봉 · 년봉 · 주·월 VWAP (0.25.0)");
{
  const B = await import("../core/bars.js");
  const { mapHtf } = await import("../indicators/index.js");
  const D = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
  check("봉 순서: Alt+9 = 월봉, Alt+0 = 년봉 (앞 8개는 그대로) · 3분봉은 단축키 없이 버튼만 (0.29.0, Alt+2는 그대로 5분)", [B.ALT_TFS.indexOf("1W"), B.ALT_TFS.indexOf("1M"), B.ALT_TFS.indexOf("1Y"), B.ALT_TFS.length, B.ALT_TFS.indexOf("5m"), !B.ALT_TFS.includes("3m") && B.TIMEFRAMES.includes("3m") ? 1 : 0], [7, 8, 9, 10, 1, 1]);
  check("일·주·월·년 = 날짜 봉, 월·년 = 일봉을 묶는 봉", [B.isDailyTf("1D"), B.isDailyTf("1W"), B.isDailyTf("1M"), B.isDailyTf("1Y"), B.isDailyTf("4h"), B.isLongTf("1W"), B.isLongTf("1M"), B.isLongTf("1Y")].map(Number), [1, 1, 1, 1, 0, 0, 1, 1]);
  const mon = D(2026, 11, 25); // 수요일
  check("periodOf: 2026-11-25 → 일 그대로 · 주 11/23(월) · 월 11/1 · 년 1/1", [B.periodOf("1D", mon), B.periodOf("1W", mon), B.periodOf("1M", mon), B.periodOf("1Y", mon)], [mon, D(2026, 11, 23), D(2026, 11, 1), D(2026, 1, 1)]);
  check("periodEnd: 2월(28일) → 3/1 · 12월 → 다음 해 1/1 · 년 → 다음 해 · 주 +7일 · 일 +1일", [B.periodEnd("1M", D(2026, 2, 1)), B.periodEnd("1M", D(2026, 12, 1)), B.periodEnd("1Y", D(2026, 1, 1)), B.periodEnd("1W", D(2026, 11, 23)), B.periodEnd("1D", mon)], [D(2026, 3, 1), D(2027, 1, 1), D(2027, 1, 1), D(2026, 11, 30), mon + 86400]);
  const days = [
    { t: D(2025, 12, 30), o: 10, h: 12, l: 9, c: 11, v: 100 },
    { t: D(2025, 12, 31), o: 11, h: 15, l: 10, c: 14, v: 200 },
    { t: D(2026, 1, 2), o: 14, h: 16, l: 13, c: 15, v: 300 },
    { t: D(2026, 1, 5), o: 15, h: 15, l: 8, c: 9, v: 400 },
  ];
  const mo = B.groupDaily(days, "1M");
  check("월봉: 12월 = 시10 고15 저9 종14 량300 · 1월 = 시14 고16 저8 종9 량700", mo.flatMap((b) => [b.t, b.o, b.h, b.l, b.c, b.v]), [D(2025, 12, 1), 10, 15, 9, 14, 300, D(2026, 1, 1), 14, 16, 8, 9, 700]);
  const yr = B.groupDaily(days, "1Y");
  check("년봉: 2025 · 2026 두 개 (해가 바뀌면 새 봉)", yr.map((b) => [b.t, b.c, b.v]).flat(), [D(2025, 1, 1), 14, 300, D(2026, 1, 1), 9, 700]);
  check("groupDaily 주봉 = 예전 weekly 그대로 · 일봉은 손대지 않음", [JSON.stringify(B.groupDaily(days, "1W")) === JSON.stringify(B.weekly(days)), B.groupDaily(days, "1D") === days].map(Number), [1, 1]);
  // 주·월 VWAP: 달이 바뀌면 처음부터 (가격 = (고+저+종)/3)
  const vb = [
    { t: D(2026, 1, 30), h: 10, l: 10, c: 10, v: 1 },
    { t: D(2026, 1, 31), h: 20, l: 20, c: 20, v: 1 },
    { t: D(2026, 2, 2), h: 30, l: 30, c: 30, v: 2 },
    { t: D(2026, 2, 3), h: 60, l: 60, c: 60, v: 1 },
  ];
  check("월 VWAP: 1월 10 → 15, 2월에 다시 시작 30 → 40", C.vwap(vb, (t) => B.periodOf("1M", t)).vwap, [10, 15, 30, 40]);
  check("주 VWAP: 1/30(금)·1/31(토) 같은 주, 2/2(월)부터 새 주", C.vwap(vb, (t) => B.periodOf("1W", t)).vwap, [10, 15, 30, 40]);
  // 리플레이 중 월봉 기준 지표: 그달이 끝났는지는 실제 달 길이로 (30일로 어림하면 31일 달은 하루 일찍, 2월은 이틀 늦게 바뀐다)
  const htf = [{ t: D(2026, 1, 1) }, { t: D(2026, 2, 1) }];
  const o = (endT) => ({ htfKey: (x) => x, replaying: true, endT, span: 30 * 86400, endOf: (t) => B.periodEnd("1M", t) });
  const jan = [{ t: D(2026, 1, 30) }];
  check("1월 31일에는 1월이 아직 안 끝남 → 직전 값 (미래 값 안 씀)", mapHtf(jan, htf, [100, 200], o(D(2026, 1, 31)))[0], null);
  const feb = [{ t: D(2026, 2, 27) }];
  check("3월 1일이 되면 2월(28일)이 끝남 → 2월 값 바로", mapHtf(feb, htf, [100, 200], o(D(2026, 3, 1)))[0], 200);
  check("주식 종목은 월봉·년봉 있음 · 풋/콜 같은 심리 지표는 그대로 일·주만", [describe("005930.KS").tfs.includes("1M"), describe("NVDA").tfs.includes("1Y"), describe("bn:BTCUSDT").tfs.includes("1M"), describe("cboe:PC_TOTAL").tfs.includes("1M")].map(Number), [1, 1, 1, 0]);
}

// ── VWAP 밴드 기본 2 · 범례 한마디 (0.26.0) ──
section("VWAP 1배·2배 (0.26.0)");
{
  const { INDICATORS, withDefaults, vwapZone } = await import("../indicators/index.js");
  check("VWAP 밴드 기본 = 2 (1배·2배)", withDefaults({ id: "vwap" }).params.bands, 2);
  // VWAP 100, 1배 ±10, 2배 ±20
  const z = (c) => vwapZone(c, 100, 110, 90, 120, 80);
  check("범례 한마디: 2배 넘음 · 1~2배 · 1배 안(위·아래) · 반대쪽", [z(125), z(115), z(105), z(95), z(85), z(75)].map((s) => ["+2배 넘음 · 따라 사지 말기", "+1~2배 · 강함", "위 · 보통 범위", "아래 · 보통 범위", "−1~2배 · 약함", "−2배 넘음 · 따라 팔지 말기"].indexOf(s)), [0, 1, 2, 3, 4, 5]);
  check("밴드 0이면 위·아래만", [vwapZone(101, 100) === "위 · 사는 쪽", vwapZone(99, 100) === "아래 · 파는 쪽"].map(Number), [1, 1]);
  void INDICATORS;
  const { obosZone } = await import("../indicators/index.js");
  const o = (v, v0) => obosZone(v, v0, 70, 30);
  check("RSI 한마디: 70 위·30 아래 · 막 들어온 봉 · 보통 (앞 봉과 이 봉만 봄)", [o(72, 60), o(25, 40), o(68, 71), o(33, 29), o(50, 55), o(50, null)].map((s) => ["과매수 · 따라 사지 말기", "과매도 · 따라 팔지 말기", "과매수에서 내려옴 · 힘 빠짐", "과매도에서 올라옴 · 반등 기미", "보통"].indexOf(s)), [0, 1, 2, 3, 4, 4]);

}

// ── 선물 빈 곳 (0.31.0): 찾기 · 메우기 · 실시간 저장 문지기 (가짜 거래소·가짜 저장소로, 인터넷·저장소 없이) ──
section("선물 빈 곳 (0.31.0)");
{
  const HO = await import("../core/holes.js");
  const yes = (v) => (v ? 1 : 0);
  const tb = (ts) => ts.map((t) => ({ t, o: 1, h: 1, l: 1, c: 1, v: 1 }));
  const hs = HO.findHoles(tb([0, 60, 120, 300, 360, 600]), 60);
  check("빈 곳 찾기: 120→300 (2봉 빠짐) · 360→600 (3봉 빠짐), 이어진 곳은 아님", [hs.length, ...hs.flat(), HO.missingOf(hs[0], 60), HO.missingOf(hs[1], 60)], [2, 120, 300, 360, 600, 2, 3]);
  check("빈 곳 길이 글자: 5분봉 15분 · 21시간 · 3일", [HO.holeSpan([0, 1200], 300) === "15분", HO.holeSpan([0, 21 * 3600 + 300], 300) === "21시간", HO.holeSpan([0, 3 * 86400 + 3600], 3600) === "3일"].map(yes), [1, 1, 1]);
  // 가짜 거래소: 1분봉 120~540초 중 300·360은 거래소에도 없음. 한 번에 3개씩만 줌
  const ex = [120, 180, 240, 420, 480, 540, 600].map((t) => ({ t, o: 2, h: 2, l: 2, c: t, v: 1 }));
  const putRows = [];
  let pages = 0;
  const page = async (s, e) => (pages++, ex.filter((k) => k.t >= s && k.t <= e).slice(0, 3));
  const fr = await HO.fillHole([120, 600], 60, page, async (rows) => putRows.push(...rows));
  check("빈 곳 메우기: 앞 봉(120)도 다시 받음 · 안쪽 5봉 들어옴 · 거래소에도 없는 240→420은 남김 · 600(뒤 봉)은 안 건드림", [putRows[0].t, fr.added, fr.empty.length, ...fr.empty.flat(), putRows.some((k) => k.t === 600) ? 1 : 0, pages], [120, 5, 1, 240, 420, 0, 2]);
  // 실시간 저장 문지기: 이어 받기가 끝나기 전에는 쓰지 않는다
  let clock = 0;
  const written = [];
  let release;
  let calls = 0;
  let answer = true;
  const catchUp = () => (calls++, new Promise((r) => (release = () => r(answer))));
  const g = HO.createLiveGate({ sec: 60, catchUp, write: (rows) => written.push(...rows.map((r) => r.t)), now: () => clock, retryMs: 15000 });
  g.row({ t: 600 });
  const before = [g.flush(), written.length, calls];
  release();
  await g.waiting;
  const after = [g.flush(), written.join(",")];
  check("실시간 저장: 첫 봉이 오면 이어 받기 시작 · 끝나기 전에는 안 씀 · 끝나면 모아 둔 봉을 씀", [...before.map(Number), ...after.map((x) => (typeof x === "boolean" ? Number(x) : x === "600" ? 1 : 0))], [0, 0, 1, 1, 1]);
  g.row({ t: 660 });
  const sameCalls = calls;
  g.row({ t: 840 }); // 720·780을 건너뜀 (다시 연결·절전)
  const jumped = [calls - sameCalls, Number(g.flush())];
  answer = false; // 이번 이어 받기는 실패
  release();
  await g.waiting;
  clock = 5000;
  const failNow = [Number(g.flush()), calls];
  clock = 16000;
  g.flush(); // 15초가 지나 다시 이어 받기
  answer = true;
  release();
  await g.waiting;
  const ok2 = [Number(g.flush()), written.join(",")];
  check("실시간 저장: 봉을 건너뛰면 다시 이어 받기 · 실패하면 안 쓰고 15초 뒤 다시 · 성공하면 그때 씀", [...jumped, ...failNow, ...ok2.map((x) => (x === "600,660,840" ? 1 : x))], [1, 0, 0, 2, 1, 1]);
}

// ── OKX (0.25.0): 100개씩 주는 거래소를 바이낸스 klines와 같은 약속으로 감싼다 (가짜 거래소로, 인터넷 없이) ──
section("OKX 무기한선물 (0.25.0)");
{
  const OK = await import("../sources/okx.js");
  const { canBackfill } = await import("../trade/history.js");
  // 가짜 거래소: 1분봉이 listed부터 last까지 매분 (10:00~10:30은 거래 멈춤). OKX처럼 최신 것부터, 최대 100개, after(이전)·before(이후)
  const listed = 1_000_000 * 60;
  const last = listed + 1000 * 60;
  const all = [];
  for (let t = listed; t <= last; t += 60) if (!(t >= listed + 300 * 60 && t < listed + 600 * 60)) all.push({ t, o: 1, h: 1, l: 1, c: t / 60, v: 1 });
  let calls = 0;
  const page = async (id, tf, { after = null, before = null, limit = 100 }) => {
    calls++;
    const rows = all.filter((k) => (after == null || k.t * 1000 < after) && (before == null || k.t * 1000 > before));
    return rows.slice(-Math.min(limit, 100)); // 조건에 맞는 것 중 최신 100개 (시간순)
  };
  const kl = OK.makeKlines(page, async () => listed, () => last + 30);
  const fwd = await kl("X-USDT-SWAP", "1m", { startSec: listed + 50 * 60, limit: 150 });
  check("앞으로: 시작 시각부터 150개, 시간순, 빈틈 없음", [fwd.length, fwd[0].t, fwd[149].t, fwd.every((k, i) => !i || k.t - fwd[i - 1].t === 60) ? 1 : 0], [150, listed + 50 * 60, listed + 199 * 60, 1]);
  calls = 0;
  const first = await kl("X-USDT-SWAP", "1m", { startSec: 0, limit: 1 });
  check("첫 봉(startSec 0): 1970년부터 훑지 않고 상장 시각으로 바로 → 요청 1번", [first[0]?.t, calls], [listed, 1]);
  const gap = await kl("X-USDT-SWAP", "1m", { startSec: listed + 250 * 60, limit: 100 });
  check("거래가 멈췄던 구간(300~600분)을 건너뛰고 이어서", [gap.length, gap[49].t, gap[50].t], [100, listed + 299 * 60, listed + 600 * 60]);
  const back = await kl("X-USDT-SWAP", "1m", { endSec: listed + 800 * 60, limit: 250 });
  // 800~600분 = 201개 + 멈췄던 구간 앞 299~251분 = 49개
  check("뒤로: endSec까지(그 봉 포함) 마지막 250개, 멈춘 구간도 건너 시간순", [back.length, back[back.length - 1].t, back[0].t, back[48].t, back[49].t], [250, listed + 800 * 60, listed + 251 * 60, listed + 299 * 60, listed + 600 * 60]);
  const back2 = await kl("X-USDT-SWAP", "1m", { endSec: listed + 100 * 60, limit: 1500 });
  check("뒤로 상장일까지 가면 있는 만큼만 (101개 = 0~100분)", [back2.length, back2[0].t], [101, listed]);
  const latest = await kl("X-USDT-SWAP", "1m", { limit: 120 });
  check("아무것도 안 주면 가장 최근 120개", [latest.length, latest[latest.length - 1].t], [120, last]);
  check("OKX 봉 한 줄 → 거래량은 코인·주식 수(volCcy)", Object.values(OK.toRow(["1795392000000", "61240", "61439.7", "60887.6", "61197.7", "660679.89", "6606.7989", "403985964.8", "0"])), [1795392000, 61240, 61439.7, 60887.6, 61197.7, 6606.7989]);
  check("일·주봉은 UTC 기준(1Dutc·1Wutc) — 바이낸스·하이퍼리퀴드와 같은 날짜", [OK.TF["1D"] === "1Dutc", OK.TF["1W"] === "1Wutc", OK.TF["1h"] === "1H", OK.TF["1M"] === undefined].map(Number), [1, 1, 1, 1]);
  const d = describe("ok:NVDA-USDT-SWAP");
  const s = describe("ok:SAMSUNG-USDT-SWAP");
  check("ok:NVDA-USDT-SWAP → OKX 무기한선물 · 24시간 · 월봉도", [d.kind === "perp", d.daily === "okx", d.symbol === "NVDA-USDT-SWAP", d.label === "NVDA (OKX)", d.rth === null, d.tfs.includes("1M"), s.sub.startsWith("삼성전자")].map(Number), [1, 1, 1, 1, 1, 1, 1]);
  const { normalizeInput } = await import("../core/symbols.js");
  check("직접 입력: ok:samsung → ok:SAMSUNG-USDT-SWAP · 전체 이름은 그대로 · bn:은 예전과 같음", [normalizeInput("ok:samsung") === "ok:SAMSUNG-USDT-SWAP", normalizeInput("OK:nvda-usdt-swap") === "ok:NVDA-USDT-SWAP", normalizeInput("bn:HOODUSDT") === "bn:HOODUSDT"].map(Number), [1, 1, 1]);
  check("과거 1분봉 받기: 바이낸스·OKX는 됨 · 하이퍼리퀴드는 안 됨", [canBackfill(d), canBackfill(describe("bn:BTCUSDT")), canBackfill(describe("hl:BTC"))].map(Number), [1, 1, 0]);
}

// ── 국내 종목 선물의 원화 딱지 (0.30.0) ──
section("국내 종목 선물 원화 딱지");
{
  const K = await import("../core/krw.js");
  // check는 숫자만 비교한다 → 글자는 "같으면 1"로
  const same = (got, want) => got.map((x, i) => Number(x === want[i]));
  const ids = ["bn:SKHYNIXUSDT", "ok:SKHYNIX-USDT-SWAP", "hl:xyz:SKHX", "hl:xyz:SMSN", "ok:HYUNDAI-USDT-SWAP", "bn:NAVERUSDT", "bn:SKHYUSDT", "hl:xyz:SKHY", "ok:CSOPSAMSUNG2L-USDT-SWAP", "bn:BTCUSDT", "005930.KS"];
  const krx = ["000660.KS", "000660.KS", "000660.KS", "005930.KS", "005380.KS", "035420.KS", null, null, null, null, null];
  check("원화 딱지 붙는 선물: 하이닉스·삼성·현대차·네이버 × 바이낸스·OKX·하이퍼리퀴드 (ADR·2배·코인은 아님)", same(ids.map(K.krxOf), krx), krx.map(() => 1));
  check("국장 호가 단위 (1,000 · 500 · 100 · 50 · 10 · 5 · 1원)", [1096294, 266366, 179600, 45000, 15000, 3000, 1500].map(K.krxTick), [1000, 500, 100, 50, 10, 5, 1]);
  const texts = ["1,096,000", "179,600", "266,500", "154,200", "", ""];
  check("원화 글자: 호가 단위로 맞추고 세 자리마다 쉼표 (1,096,000 · 179,600 · 266,500 · 154,200)", same([K.krwText(816.85 * 1342.1), K.krwText(133.82 * 1342.1), K.krwText(198.47 * 1342.1), K.krwText(114.92 * 1342.1), K.krwText(0), K.krwText(null)], texts), texts.map(() => 1));
  // 2026-11-24 15:29 실제 값: 하이닉스 선물 $864.16 × 1,344.2 ≈ 국장 종가 1,158,000 (0.3% 차이)
  check("선물 × 원달러 ≈ 국장 종가 (어제 마감 확인값)", Math.abs((864.16 * 1344.2) / 1158000 - 1) < 0.005 ? 1 : 0, 1);
  const day = Date.UTC(2026, 10, 24) / 1000; // 11/24(화) 국장 일봉
  const days = [{ t: day - 86400, c: 1150000 }, { t: day, c: 1158000 }];
  check(
    "국장 종가: 15:30(06:30 UTC)이 지나야 그날 종가 · 그 전엔 전날 종가",
    [K.lastBefore(days, day + 6.5 * 3600 - 1, K.KRX_CLOSE)?.c, K.lastBefore(days, day + 6.5 * 3600, K.KRX_CLOSE)?.c, K.lastBefore(days, day - 5 * 86400, K.KRX_CLOSE)],
    [1150000, 1158000, null]
  );
  const fx = [{ t: day - 4 * 86400, c: 1340 }, { t: day, c: 1344.2 }]; // 11/20(금), 11/24(화)
  check("리플레이 환율: 그날이 끝나야 그날 환율 (미래를 안 본다) · 주말 지나 월요일엔 금요일 값", [K.lastBefore(fx, day + 12 * 3600, 86400)?.c, K.lastBefore(fx, day + 86400, 86400)?.c, K.lastBefore(fx, day - 12 * 3600, 86400)?.c], [1340, 1344.2, 1340]);
}

// ── 봉 마감 타이머 (0.34.0) ──
section("봉 마감 타이머");
{
  const C = await import("../core/barclock.js");
  const { tradingSpan } = await import("../core/session.js");
  const same = (got, want) => got.map((x, i) => Number(x === want[i]));
  const texts = ["02:10", "00:00", "1:02:05", "14:37:11", "3일 14시간", "마감", "마감", ""];
  check("남은 시간 글자: 1시간 안 02:10 · 하루 안 1:02:05 · 그 위 3일 14시간 · 0 이하 마감", same([130, 0.5, 3725, 14 * 3600 + 37 * 60 + 11, 3 * 86400 + 14 * 3600 + 5, 0, -5, null].map(C.clockText), texts), texts.map(() => 1));
  // 2026-11-23(월) 미국 겨울 시간 (ET = UTC−5)
  const mon = Date.UTC(2026, 10, 23) / 1000;
  const nvda = describe("NVDA");
  const s = tradingSpan(nvda, mon + 15 * 3600); // 10:00 ET
  check("미국 주식 정규장 09:30~16:00 ET (14:30~21:00 UTC)", [s.open - mon, s.close - mon, s.anchor - mon], [14.5 * 3600, 21 * 3600, 14.5 * 3600]);
  const sx = tradingSpan(nvda, mon + 21.5 * 3600, true); // 16:30 ET, 프리·애프터 포함
  check("프리·애프터 포함이면 04:00~20:00 ET · 묶기 기준 04:00", [sx.open - mon, sx.close - mon, sx.anchor - mon], [9 * 3600, 25 * 3600, 9 * 3600]);
  check(
    "장 밖(16:30 ET)·토요일·비교 차트·심리 지표는 타이머 없음 · 선물은 늘 있음",
    [tradingSpan(nvda, mon + 21.5 * 3600), tradingSpan(nvda, mon - 2 * 86400 + 15 * 3600), tradingSpan(describe("ratio:QQQ/SPY"), mon + 15 * 3600), tradingSpan(describe("cboe:VIX"), mon + 15 * 3600)].map((x) => Number(x === null)).concat([Number(tradingSpan(describe("bn:BTCUSDT"), mon - 2 * 86400).close === Infinity)]),
    [1, 1, 1, 1, 1]
  );
  const ks = tradingSpan(describe("005930.KS"), mon + 3600); // 10:00 KST
  check("국내 주식 09:00~15:30 KST (00:00~06:30 UTC)", [ks.open - mon, ks.close - mon], [0, 6.5 * 3600]);
  const now5 = mon + 15 * 3600 + 3 * 60 + 50; // 10:03:50 ET
  const a = C.intradaySlot(300, now5, s, null);
  check("NVDA 5분봉 10:03:50 → 10:00~10:05 봉, 남은 01:10", [a.start - mon, a.end - mon, Number(C.clockText(a.end - now5) === "01:10")], [15 * 3600, 15 * 3600 + 300, 1]);
  const now1h = mon + 20.75 * 3600; // 15:45 ET
  const b = C.intradaySlot(3600, now1h, tradingSpan(nvda, now1h), null);
  check("NVDA 1시간봉 15:45 → 15:30 봉이 장 마감 16:00에 끝남 (남은 15:00)", [b.start - mon, b.end - mon, Number(C.clockText(b.end - now1h) === "15:00")], [20.5 * 3600, 21 * 3600, 1]);
  const last = mon + 3600 * 7 + 300 * 4; // 선물 5분봉 마지막 봉 07:20 UTC
  const p = C.intradaySlot(300, last + 300 * 2 + 170, { open: -Infinity, close: Infinity }, last);
  check("24시간 선물: 마지막 봉 칸에 맞춰 다음 봉들 (07:30~07:35, 남은 02:10)", [p.start - last, p.end - last, Number(C.clockText(p.end - (last + 770)) === "02:10")], [600, 900, 1]);
  check("막대: 5분봉에 3분 50초 지나면 77% · 범위 밖은 0~1", [C.clockDone(a, now5), C.clockDone(a, a.start - 9), C.clockDone(a, a.end + 9)], [230 / 300, 0, 1], 1e-9);
}

// ── 매물대 (0.36.0) ──
section("매물대 VPVR (0.36.0)");
{
  // 범위 100~124, 24칸 → 한 칸 1. 거래량 0인 봉 두 개는 범위만 정한다
  const edge = [
    { o: 100, h: 101, l: 100, c: 101, v: 0 },
    { o: 123, h: 124, l: 123, c: 123, v: 0 },
  ];
  const sell = { o: 106, h: 106.2, l: 103.5, c: 104, v: 900 };
  const doji = { o: 110.5, h: 110.5, l: 110.5, c: 110.5, v: 50 };
  const p = C.volumeProfile([...edge, sell, doji], 24);
  check("걸친 길이 비율로 나눔: 저가 103.5·고가 106.2·900 → 103칸 167 · 104칸 333 · 105칸 333 · 106칸 67", [p.vol[3], p.vol[4], p.vol[5], p.vol[6]], [500 / 3, 1000 / 3, 1000 / 3, 200 / 3], 1e-6);
  check("나눠 담아도 합은 그대로 (900 + 50)", p.vol.reduce((s, x) => s + x, 0), 950, 1e-6);
  check("고가 = 저가 봉은 그 칸에 전부 · 종가 ≥ 시가라 매수", [p.vol[10], p.buy[10]], [50, 50], 1e-9);
  check("종가 < 시가 봉은 매도 (매수 0)", [p.buy[3], p.buy[4], p.buy[5], p.buy[6]], [0, 0, 0, 0]);
  const flat = (list) => list.flatMap((n) => [n.peak, n.a, n.z]);
  check("1·2·3등 덩어리: 봉우리 3개, 범위 = 봉우리의 70% 넘는 칸 (이웃과의 골은 안 넘음)", flat(C.profileNodes([1, 2, 8, 3, 1, 1, 6, 7, 2, 1, 4, 1], 0.7, 3)), [2, 2, 2, 7, 6, 7, 10, 10, 10]);
  check("사이가 덜 꺼진 두 봉우리는 한 덩어리 (5와 6 사이 4.5 > 5×0.7)", flat(C.profileNodes([1, 5, 4.5, 6, 1], 0.7, 3)), [3, 1, 3]);
  const many = C.volumeProfile(
    Array.from({ length: 60 }, (_, i) => {
      const m = 100 + 10 * Math.sin(i / 5) + (i % 7);
      return { o: m, h: m + 1.5, l: m - 1.2, c: m + (i % 2 ? 0.5 : -0.5), v: 100 + (i % 11) * 37 };
    }),
    30
  );
  check("1등 덩어리 = POC", C.profileNodes(many.vol, 0.7, 3)[0].peak, many.poc);
  const z = C.lowVolumeZones([0.1, 5, 6, 0.5, 0.2, 7, 4, 0.1], 0.3);
  check("빈 구간: 두 매물대 사이의 평균 30% 미만 칸만 (맨 위·아래 꼬리 칸은 뺌)", z.flatMap((x) => [x.a, x.z]), [3, 4]);
  const node = { peak: 4, a: 2, z: 6 };
  const pr = { lo: 100, step: 1 };
  check("지지·저항은 봉우리 칸(104~105)으로: 105.5 → 지지, 103.5 → 저항 (덩어리 안이어도), 104.5 → 지금 여기", [105.5, 103.5, 104.5].map((x) => ["support", "resist", "inside"].indexOf(C.nodeSide(pr, node, x))), [0, 1, 2]);
  const days = Array.from({ length: 11 }, (_, i) => ({ t: i * 86400 }));
  check("최근 3일: 마지막 봉 − 3일보다 뒤에 시작한 첫 봉", C.recentStart(days, 3 * 86400), 8);
}

section("매물대 위·아래 길 (0.37.0)");
{
  const pv = C.pathVolume([{ l: 100, h: 110, v: 100 }, { l: 106, h: 108, v: 50 }, { l: 104, h: 104, v: 10 }, { l: 90, h: 95, v: 999 }], 105, 2);
  check("가격 105에서 위·아래 2 안 거래량: 걸친 길이 비율로 (위 20+25, 아래 20+10, 먼 봉은 안 셈)", [pv.up, pv.down], [45, 30], 1e-9);
  check("판정: 2배 이상인 쪽이 막힘 (45:30 비슷 · 60:30 숏 쪽 · 10:30 롱 쪽 · 0:0 없음 · 5:0 숏 쪽)", [C.pathSide(45, 30, 2), C.pathSide(60, 30, 2), C.pathSide(10, 30, 2), C.pathSide(0, 0, 2), C.pathSide(5, 0, 2)].map((s) => (s == null ? null : ["even", "short", "long"].indexOf(s))), [0, 1, 2, null, 1]);
  const w = C.profileWalls({ lo: 100, step: 1, vol: [5, 1, 1, 1, 1, 6, 1] }, 102.5);
  check("벽: 위·아래로 처음 나오는 평균보다 두꺼운 칸 (위 = 그 칸 아래 끝 105, 아래 = 위 끝 101)", [w.up, w.down], [105, 101]);
  // 100~102에서 25봉 거래(두꺼움) → 거래량 거의 없이 99로 빠짐 → 위 두꺼움·아래 빔 = 숏 쪽. ATR은 1로 고정
  const base = Array.from({ length: 25 }, () => ({ o: 101, h: 102, l: 100, c: 101, v: 100 }));
  const drop = { o: 99.5, h: 99.6, l: 98.5, c: 99, v: 1 };
  const run = (next, win = { count: 20 }) => {
    const bars = [...base, drop, next].map((b, i) => ({ ...b, t: i * 60 }));
    const s = C.pathScore(bars, bars.map(() => 1), { win, dist: 2, ratio: 2, hold: 20, target: 1 });
    return [s.short.n, s.short.win, s.long.n];
  };
  check("채점: 숏 쪽 판정 뒤 아래로 ATR만큼 먼저 감 → 1번 중 1번 맞음 (두꺼운 곳 안에선 '비슷'이라 안 셈)", run({ o: 99, h: 99.2, l: 97.8, c: 98, v: 1 }), [1, 1, 0]);
  check("채점: 위로 ATR만큼 먼저 감 → 틀림", run({ o: 99, h: 100.2, l: 98.8, c: 100, v: 1 }), [1, 0, 0]);
  check("채점: 한 봉에서 위·아래 둘 다 닿으면 안 셈", run({ o: 99, h: 100.5, l: 97.5, c: 99, v: 1 }), [0, 0, 0]);
  check("채점: 최근 N일 창(20분)도 같은 결과", run({ o: 99, h: 99.2, l: 97.8, c: 98, v: 1 }, { sec: 1200 }), [1, 1, 0]);
}

section("자동 삼각형 · 지난 것 (0.38.0)");
{
  // 오르막 30봉 → 10봉마다 꺾이며 좁아지는 지그재그(고점 110 → 103.4, 저점 91.1 → 97.7) → 10봉 만에 80으로 이탈 → 80 근처 60봉
  const path = [];
  for (let i = 0; i < 30; i++) path.push(90 + (10 * i) / 30);
  let p0 = 100;
  for (let k = 0; k < 8; k++) {
    const s = k % 2 === 0 ? 100 + (10 - k * 1.1) : 100 - (10 - k * 1.1);
    for (let j = 1; j <= 10; j++) path.push(p0 + ((s - p0) * j) / 10);
    p0 = s;
  }
  for (let j = 1; j <= 10; j++) path.push(p0 + ((80 - p0) * j) / 10);
  for (let j = 0; j < 60; j++) path.push(80 + (j % 2 ? 0.2 : -0.2));
  const bars = path.map((c, i) => ({ t: i * 3600, o: c, c, h: c + 0.1, l: c - 0.1, v: 100 }));
  const opt = { n: 2, lookback: 150 };
  const H = triangleHistory(bars, opt);
  check("이탈한 지 오래됨: 지금 것은 없고 지난 것 1개 (대칭 · 아래 이탈)", [H.cur ? 1 : 0, H.past.length, H.past[0]?.kind === "sym" ? 1 : 0, H.past[0]?.breakout?.up === false ? 1 : 0], [0, 1, 1, 1]);
  const mid = triangleHistory(bars.slice(0, 115), opt);
  check("이탈 직후(5봉 뒤)에는 지금 것 · 아래 이탈 · 지난 것과 겹치지 않음", [mid.cur ? 1 : 0, mid.cur?.breakout?.up === false ? 1 : 0, mid.past.length], [1, 1, 0]);
  let st = null;
  for (const k of [60, 100, 115, 140, bars.length]) st = triangleHistory(bars.slice(0, k), opt, st?.state ?? null);
  check("새 봉만 이어서 훑어도 처음부터 훑은 것과 같음", st.past.flatMap((t) => [t.start, t.end]), H.past.flatMap((t) => [t.start, t.end]));
  const a = findTriangle(bars, { ...opt, upto: 110 });
  const b = findTriangle(bars.slice(0, 110), opt);
  check("upto = 앞 110봉만 잘라 찾은 것과 같은 답 (뒤 봉을 안 봄)", [a ? 1 : 0, a?.start, a?.end, a?.apexL], [1, b?.start, b?.end, b?.apexL], 1e-9);
}

// ── 저장소 읽기: 소수 시각 (0.38.1) — Rust(i64)와 개발 서버(devserver need_int)는 소수 시각을 거절한다. db.js가 올림해서 넘긴다 ──
section("저장소 읽기 · 소수 시각 (0.38.1)");
{
  const sym = "test:DBSEC";
  await db.deleteSymbol(sym);
  await db.putBars(sym, "1m", [0, 1, 2, 3, 4].map((k) => ({ t: 1000 + k * 60, o: k, h: k, l: k, c: k, v: 1 })));
  let got = null;
  let err = "";
  try {
    // after 1060.4 → 1061부터 (1060 봉은 1060.4보다 앞이라 빠진다), before 1180.2 → 1181 미만 (1180 봉은 들어간다)
    got = (await db.getBars(sym, "1m", { after: 1060.4, before: 1180.2, limit: 10.5 })).map((b) => b.t);
  } catch (e) {
    err = e.message;
  }
  check(`소수 after·before·limit도 읽힘 (Date.now()/1000 그대로)${err ? ` — ${err}` : ""}`, got ?? [], [1120, 1180]);
  const all = (await db.getBars(sym, "1m", { after: 999.5 })).map((b) => b.t);
  check("after 999.5 → 1000 봉부터 전부", all, [1000, 1060, 1120, 1180, 1240]);
  await db.deleteSymbol(sym);
}

// ── 🔎 조건 검색 (0.39.0): 종가 N일선 돌파·이탈, 장중 오늘 봉 고치기 ──
section("조건 검색 (일봉 이평 돌파)");
{
  const { maCross, withQuote } = await import("../core/scan.js");
  const D = 20000 * 86400;
  const mk = (cs) => cs.map((c, i) => ({ t: D + (i - cs.length + 1) * 86400, o: c, h: c, l: c, c, v: 1 }));
  const enc = (r) => (r ? [r.hit ? 1 : 0, r.ago ?? -1, r.back ? 1 : 0] : [-9]);
  // 3일선: 앞 봉 9 ≤ 9.67, 마지막 12 > 10.33 → 오늘 돌파
  check("3일선 위로 돌파 · 오늘", enc(maCross(mk([10, 10, 10, 10, 9, 12]), { len: 3 })), [1, 0, 0]);
  // 2봉 전에 돌파하고 아직 위 → 최근 3일 안이면 걸림, 오늘만이면 안 걸림
  check("2봉 전 돌파 · 최근 3일 안 → 걸림 (2봉 전)", enc(maCross(mk([10, 10, 10, 9, 12, 13, 14]), { len: 3, within: 3 })), [1, 2, 0]);
  check("2봉 전 돌파 · 오늘만 → 안 걸림", enc(maCross(mk([10, 10, 10, 9, 12, 13, 14]), { len: 3, within: 1 })), [0, -1, 0]);
  // 돌파했다가 마지막 봉이 다시 아래 → 안 걸림 (back)
  check("돌파 뒤 다시 아래로 → 안 걸림 · 되돌아감 표시", enc(maCross(mk([10, 10, 10, 9, 12, 8]), { len: 3, within: 3 })), [0, 1, 1]);
  check("3일선 아래로 이탈 · 오늘", enc(maCross(mk([10, 10, 10, 11, 8]), { len: 3, dir: "down" })), [1, 0, 0]);
  check("봉이 이평 길이 + 1보다 적으면 null", enc(maCross(mk([10, 10, 10]), { len: 3 })), [-9]);
  const r = maCross(mk([10, 10, 10, 10, 9, 12]), { len: 3 });
  check("이평에서 몇 % (12 ÷ 10.33 − 1)", r.dist, (12 / (31 / 3) - 1) * 100);

  // 장중 오늘 봉: 국내 09:00~15:30 = D ~ D + 6.5시간 (UTC로 D가 한국 09:00)
  const span = { open: D, close: D + 6.5 * 3600 };
  const bars = mk([100, 101]);
  const at = (h) => D + h * 3600; // 한국 9 + h시
  check("장 밖(span 없음)은 그대로", withQuote(bars, { price: 105, ts: at(1) }, "Asia/Seoul", null).bars.at(-1).c, 101);
  const lv = withQuote(bars, { price: 105, ts: at(1) }, "Asia/Seoul", span);
  check("장중 가격으로 오늘 종가·고가 고침", [lv.live ? 1 : 0, lv.bars.at(-1).c, lv.bars.at(-1).h, lv.bars.length], [1, 105, 105, 2]);
  check("장 시작 전 가격(프리·넥스트레이드)은 안 씀", withQuote(bars, { price: 105, ts: at(-0.5) }, "Asia/Seoul", span).bars.at(-1).c, 101);
  check("마감 정각(15:30:00)에 찍힌 종가는 씀 · 그 뒤(애프터)는 안 씀", [withQuote(bars, { price: 106, ts: at(6.5) }, "Asia/Seoul", span).bars.at(-1).c, withQuote(bars, { price: 107, ts: at(6.5) + 60 }, "Asia/Seoul", span).bars.at(-1).c], [106, 101]);
  const next = withQuote(bars, { price: 99, ts: at(25) }, "Asia/Seoul", { open: D + 86400, close: D + 86400 + 6.5 * 3600 });
  check("오늘 봉이 아직 없으면 새 봉 (다음 날 10시)", [next.bars.length, next.bars.at(-1).t, next.bars.at(-1).c], [3, D + 86400, 99]);

  // 24h 선물 → 본장 주식: 바이낸스 미국 주식(EQUITY), 국내 종목 선물(krxOf). 코인·원자재·지수 선물은 뺀다
  const { stockOf, scanTargets } = await import("../core/scan.js");
  const bn = new Map([
    ["NVDAUSDT", { underlying: "EQUITY", base: "NVDA" }],
    ["QQQUSDT", { underlying: "EQUITY", base: "QQQ" }],
    ["BRKBUSDT", { underlying: "EQUITY", base: "BRKB" }],
    ["XAUUSDT", { underlying: "COMMODITY", base: "XAU" }],
    ["BTCUSDT", { underlying: "COIN", base: "BTC" }],
  ]);
  const so = ["bn:NVDAUSDT", "bn:BRKBUSDT", "bn:SKHYNIXUSDT", "ok:SAMSUNG-USDT-SWAP", "bn:XAUUSDT", "bn:BTCUSDT", "hl:xyz:XYZ100"].map((id) => stockOf(id, bn));
  const soWant = ["NVDA", "BRK-B", "000660.KS", "005930.KS", null, null, null];
  check(`선물 → 본장 주식 (${so.map(String).join(", ")})`, so.every((x, i) => x === soWant[i]) ? 1 : 0, 1);
  const st = scanTargets(["bn:QQQUSDT", "QQQ", "^NDX", "bn:BTCUSDT", "KRW=X", "bn:NVDAUSDT"], bn);
  const stGot = `${st.targets.map((x) => `${x.id}${x.from ? `<${x.from}` : ""}`).join(" ")} | ${st.skipped.join(" ")}`;
  check(`관심종목 → 찾을 종목, 같은 주식은 한 번 (${stGot})`, stGot === "QQQ<bn:QQQUSDT ^NDX NVDA<bn:NVDAUSDT | bn:BTCUSDT KRW=X" ? 1 : 0, 1);
}

// ── 🔎 조건 검색 넓히기 (0.40.0): 골든·데드크로스, 시총·거래대금 순위, 시장별 대상 ──
section("조건 검색 (골크·데크 · 순위 · 대상)");
{
  const { maPair, scanCalc, lenName, buildTargets } = await import("../core/scan.js");
  const D = 20000 * 86400;
  const mk = (cs) => cs.map((c, i) => ({ t: D + (i - cs.length + 1) * 86400, o: c, h: c, l: c, c, v: 1 }));
  const enc = (r) => (r ? [r.hit ? 1 : 0, r.ago ?? -1, r.back ? 1 : 0] : [-9]);
  // 2선·4선: 마지막 봉에서 2선(10.5)이 4선(10.25)을 넘는다 (앞 봉 2선 9.5 ≤ 4선 9.75)
  const up = [10, 10, 10, 10, 10, 9, 12];
  check("골든크로스 (2선이 4선 위로) · 오늘", enc(maPair(mk(up), { fast: 2, slow: 4 })), [1, 0, 0]);
  check("데드크로스는 반대 모양에서 · 오늘", enc(maPair(mk([10, 10, 10, 10, 10, 11, 8]), { fast: 2, slow: 4, dir: "down" })), [1, 0, 0]);
  check("골크 뒤 2선이 다시 4선 아래 → 안 걸림 · 되돌아감", enc(maPair(mk([...up, 6]), { fast: 2, slow: 4, within: 3 })), [0, 1, 1]);
  check("봉이 긴 선 + 1보다 적으면 null", enc(maPair(mk([10, 10, 10, 10]), { fast: 2, slow: 4 })), [-9]);
  const g = maPair(mk(up), { fast: 2, slow: 4 });
  check("두 선 간격 % (10.5 ÷ 10.25 − 1)", g.dist, (10.5 / 10.25 - 1) * 100);
  check("scanCalc: gc → maPair, ma_up → maCross", [scanCalc(mk(up), { cond: "gc", fast: 2, slow: 4, within: 1 }).hit ? 1 : 0, scanCalc(mk([10, 10, 10, 10, 9, 12]), { cond: "ma_up", len: 3, within: 1 }).hit ? 1 : 0], [1, 1]);
  check("선 이름: 일·주·월·4시간", ["1D", "1W", "1M", "4h"].map((tf) => lenName(20, tf)).join(",") === "20일선,20주선,20개월선,20선(4시간)" ? 1 : 0, 1);

  // 네이버 시총 순위: 국장은 ETF·우선주 빼고, 미국은 두 거래소를 합쳐 줄 세우고 같은 회사(A·C주)·한국 ADR은 한 번만/빼기
  const { parseNaverKr, parseNaverUs, capRank, bnRank } = await import("../core/ranks.js");
  const kr = parseNaverKr(
    { stocks: [
      { itemCode: "005930", stockName: "삼성전자", stockEndType: "stock", marketValue: "11,680,865", closePrice: "199,800", localTradedAt: "2026-12-03T11:05:21+09:00" },
      { itemCode: "005935", stockName: "삼성전자우", stockEndType: "stock", marketValue: "1,320,703", closePrice: "164,600" },
      { itemCode: "069500", stockName: "KODEX 200", stockEndType: "etf", marketValue: "221,878", closePrice: "86,250" },
      { itemCode: "000660", stockName: "SK하이닉스", stockEndType: "stock", marketValue: "9,372,156", closePrice: "1,326,000" },
    ] },
    "KOSPI",
    30
  );
  check(`네이버 코스피: ETF·우선주 뺌 (${kr.map((x) => x.id).join(" ")})`, kr.map((x) => x.id).join(" ") === "005930.KS 000660.KS" ? 1 : 0, 1);
  check("네이버 코스피: 시총(억 원 → 원)·가격·시각", [kr[0].cap, kr[0].price, kr[0].at], [11680865e8, 199800, Date.parse("2026-12-03T11:05:21+09:00") / 1000]);
  check("네이버 코스닥 → .KQ", parseNaverKr({ stocks: [{ itemCode: "196170", stockName: "알테오젠", stockEndType: "stock", marketValue: "1", closePrice: "1" }] }, "KOSDAQ", 30)[0].id === "196170.KQ" ? 1 : 0, 1);
  const us = parseNaverUs(
    [
      { stocks: [
        { symbolCode: "AAPL", stockName: "애플", stockNameEng: "Apple Inc.", stockEndType: "stock", marketValueRaw: "5100", closePriceRaw: "350.95", localTradedAt: "2026-12-02T16:00:00-05:00" },
        { symbolCode: "GOOGL", stockName: "알파벳 Class A", stockNameEng: "Alphabet Inc. Class A", stockEndType: "stock", marketValueRaw: "1958" },
        { symbolCode: "GOOG", stockName: "알파벳 Class C", stockNameEng: "Alphabet Inc. Class C", stockEndType: "stock", marketValueRaw: "1609" },
        { symbolCode: "SKHY", stockName: "SK하이닉스 ADR", stockNameEng: "SK hynix Inc. ADR", stockEndType: "stock", marketValueRaw: "934" },
      ] },
      { stocks: [
        { symbolCode: "TSM", stockName: "TSMC ADR", stockNameEng: "Taiwan Semiconductor ADR", stockEndType: "stock", marketValueRaw: "1922" },
        { symbolCode: "BRK B", stockName: "버크셔 Class B", stockNameEng: "Berkshire Hathaway Inc. Class B", stockEndType: "stock", marketValueRaw: "808" },
        { symbolCode: "BRK A", stockName: "버크셔 Class A", stockNameEng: "Berkshire Hathaway Inc. Class A", stockEndType: "stock", marketValueRaw: "415" },
      ] },
    ],
    100
  );
  check(`네이버 미국: 합쳐서 시총 순, A·C주 한 번, 한국 ADR 뺌 (${us.map((x) => x.id).join(" ")})`, us.map((x) => x.id).join(" ") === "AAPL GOOGL TSM BRK-B" ? 1 : 0, 1);
  check("네이버 미국: 정규장 종가와 시각", [us[0].price, us[0].at], [350.95, Date.parse("2026-12-02T16:00:00-05:00") / 1000]);
  check("네이버 미국: n개까지만", parseNaverUs([{ stocks: [{ symbolCode: "A", stockNameEng: "A", stockEndType: "stock", marketValueRaw: "3" }, { symbolCode: "B", stockNameEng: "B", stockEndType: "stock", marketValueRaw: "2" }] }], 1).length, 1);

  // 토스로 계산 (네이버가 막혔을 때): 주식 수 × 현재가, 값이 없는 종목은 뺌
  const cr = capRank(
    [{ symbol: "005930", name: "삼성전자" }, { symbol: "000660", name: "SK하이닉스" }, { symbol: "000001", name: "없음" }],
    new Map([["005930", 5.9e9], ["000660", 7.3e8], ["000001", 1e9]]),
    new Map([["005930", { price: 199800, at: 1 }], ["000660", { price: 1326000, at: 2 }]]),
    30,
    (s) => `${s}.KS`
  );
  check(`토스 계산 시총 순위 (${cr.map((x) => x.id).join(" ")})`, cr.map((x) => x.id).join(" ") === "005930.KS 000660.KS" ? 1 : 0, 1);

  // 바이낸스 거래대금 순위: 주식·원자재 선물(상장 전 뺌) / USDT 코인 선물 (상장 30일 안 된 것 뺌)
  const NOW = D;
  const bsym = new Map([
    ["SOXLUSDT", { type: "TRADIFI_PERPETUAL", underlying: "EQUITY", base: "SOXL" }],
    ["XAUUSDT", { type: "TRADIFI_PERPETUAL", underlying: "COMMODITY", base: "XAU" }],
    ["NEWUSDT", { type: "TRADIFI_PERPETUAL", underlying: "PREMARKET", base: "NEW" }],
    ["BTCUSDT", { type: "PERPETUAL", underlying: "COIN", base: "BTC", quote: "USDT", since: NOW - 2000 * 86400 }],
    ["BTCUSDC", { type: "PERPETUAL", underlying: "COIN", base: "BTC", quote: "USDC", since: NOW - 900 * 86400 }],
    ["FRESHUSDT", { type: "PERPETUAL", underlying: "COIN", base: "FRESH", quote: "USDT", since: NOW - 5 * 86400 }],
    ["ETHUSDT", { type: "PERPETUAL", underlying: "COIN", base: "ETH" }],
    ["BTCDOMUSDT", { type: "PERPETUAL", underlying: "INDEX", base: "BTCDOM", quote: "USDT" }],
  ]);
  const vol = new Map([["SOXLUSDT", 4e9], ["XAUUSDT", 2e9], ["NEWUSDT", 9e9], ["BTCUSDT", 1e10], ["BTCUSDC", 2e9], ["FRESHUSDT", 3e9], ["ETHUSDT", 5e9], ["BTCDOMUSDT", 1e6]]);
  check("바이낸스 주식·원자재 선물 거래대금 순 (상장 전 뺌)", bnRank(bsym, vol, "tradfi", 30, NOW).map((x) => x.id).join(" ") === "bn:SOXLUSDT bn:XAUUSDT" ? 1 : 0, 1);
  check("바이낸스 코인 선물: USDT만 · 갓 상장 뺌 · 지수 뺌", bnRank(bsym, vol, "coin", 30, NOW).map((x) => x.id).join(" ") === "bn:BTCUSDT bn:ETHUSDT" ? 1 : 0, 1);

  // 시장별 대상: 본장 = 주식(24h 선물은 본장 주식으로), 24시간 = 선물·코인 그대로. 같은 종목은 한 번, 어디서 왔는지 꼬리표
  const bnm = new Map([["NVDAUSDT", { underlying: "EQUITY", base: "NVDA" }], ["BTCUSDT", { underlying: "COIN", base: "BTC" }]]);
  const ranks = { kospi: [{ id: "005930.KS" }, { id: "000660.KS" }], us: [{ id: "NVDA" }, { id: "AAPL" }], coin: [{ id: "bn:BTCUSDT" }, { id: "bn:ETHUSDT" }] };
  const tag = (x) => `${x.id}${x.from ? `<${x.from}` : ""}[${x.tags.join(",")}]`;
  const s1 = buildTargets("stock", { watch: ["bn:NVDAUSDT", "bn:BTCUSDT"], mine: ["005930.KS"], ranks }, bnm);
  check(
    `본장: 관심 선물 → 주식, 코인 뺌, 순위와 겹치면 꼬리표만 (${s1.targets.map(tag).join(" ")} | ${s1.skipped.join(" ")})`,
    `${s1.targets.map(tag).join(" ")} | ${s1.skipped.join(" ")}` === "NVDA<bn:NVDAUSDT[관심,미국 1위] 005930.KS[내 목록,코스피 1위] 000660.KS[코스피 2위] AAPL[미국 2위] | bn:BTCUSDT" ? 1 : 0,
    1
  );
  const s2 = buildTargets("perp", { watch: ["bn:NVDAUSDT", "QQQ", "bn:BTCUSDT"], mine: [], ranks }, bnm);
  check(`24시간: 선물·코인 그대로, 주식 뺌 (${s2.targets.map(tag).join(" ")} | ${s2.skipped.join(" ")})`, `${s2.targets.map(tag).join(" ")} | ${s2.skipped.join(" ")}` === "bn:NVDAUSDT[관심] bn:BTCUSDT[관심,코인 1위] bn:ETHUSDT[코인 2위] | QQQ" ? 1 : 0, 1);

  // 24시간 검색 대상 30위 → 60위 (0.61.0): 목록마다 개수. 주식·원자재 선물 · 코인 선물은 30 또는 60만, 코스피·코스닥은 30 그대로
  const { rankN } = await import("../core/scan.js");
  const keys = ["us", "tradfi", "coin", "kospi", "kosdaq"];
  check("rankN: us → usN · tradfi → tradN · coin → coinN · 코스피·코스닥 30", keys.map((k) => rankN(k, { usN: 50, tradN: 60, coinN: 60 })), [50, 60, 60, 30, 30]);
  check("rankN 기본: 미국 100 · 선물 30 · 코인 30", keys.map((k) => rankN(k, {})), [100, 30, 30, 30, 30]);
  check("rankN: 30·60이 아닌 값은 30 (설정이 깨져도)", [rankN("tradfi", { tradN: 45 }), rankN("coin", { coinN: 100 }), rankN("coin", { coinN: "60" })], [30, 30, 30]);
  const coin60 = Array.from({ length: 60 }, (_, i) => ({ id: `bn:C${i + 1}USDT` }));
  const s3 = buildTargets("perp", { watch: ["bn:C60USDT"], mine: [], ranks: { coin: coin60, tradfi: [{ id: "bn:SOXLUSDT" }] } }, bnm);
  const t60 = s3.targets.find((x) => x.id === "bn:C60USDT");
  check(`코인 60줄 순위 → 꼬리표 '코인 60위'까지 · 관심과 겹치면 같이 (${tag(t60)} · 대상 ${s3.targets.length}개)`, [tag(t60) === "bn:C60USDT[관심,코인 60위]" ? 1 : 0, s3.targets.length, s3.targets.find((x) => x.id === "bn:C31USDT")?.tags.join() === "코인 31위" ? 1 : 0], [1, 61, 1]);
}

// ── 🔎 📦 박스 검색 (0.58.0): 차트 Auto Box와 같은 계산, 끝난 봉으로만. 이탈 확정은 확정된 봉부터 센다 ──
section("조건 검색 📦 박스 (0.58.0)");
{
  const { boxState, scanCalc, lenName, condText, SCAN_TFS, BOX_OPT, BOX_MINS } = await import("../core/scan.js");
  const { INDICATORS } = await import("../indicators/index.js");
  // 100 ~ 104를 8봉마다 오가는 종가 (박스 위 104.2 · 아래 99.8 · 띠 0.88) 뒤에 사건 봉. 마지막 봉 = 만드는 중 (앞 봉과 같은 값)
  const W = [0, 1, 2, 3, 4, 3, 2, 1];
  const base = Array.from({ length: 64 }, (_, k) => 100 + W[k % 8]);
  const mk = (cs) => {
    const all = [...cs, cs[cs.length - 1]];
    return all.map((c, k) => {
      const o = k ? all[k - 1] : c;
      return { t: 2e9 + k * 900, o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c, v: 1 };
    });
  };
  const KIND = ["brk", "out", "fake", "in"];
  const enc = (r) => (r ? [KIND.indexOf(r.kind), r.hit ? 1 : 0, r.ago ?? -1, r.up == null ? -1 : r.up ? 1 : 0] : [-9]);
  const st = (cs, o) => boxState(mk(cs), o);
  const mid = st(base);
  check("박스 안 · 가운데 → 안 걸림 (가운데 묶음)", [...enc(mid), mid.mid ? 1 : 0, mid.box.hi, mid.box.lo], [3, 0, -1, -1, 1, 104.2, 99.8], 1e-9);
  const top = st([...base, 102, 103, 104]);
  check("박스 안 · 위 끝 근처 (종가가 위 띠 안) → 걸림", [...enc(top), top.edge === "top" ? 1 : 0], [3, 1, -1, 1, 1]);
  check("종가가 처음 밖 → 나감? · 방금 끝난 봉", enc(st([...base, 106])), [1, 1, 0, 1]);
  check("나간 지 2봉 · 아직 확정 전 → 나감? 2봉 전", enc(st([...base, 106, 107, 108])), [1, 1, 2, 1]);
  const b0 = st([...base, 106, 107, 108, 109]);
  check("4봉 연달아 밖 → 이탈 확정 · 방금 (처음 나간 봉은 3봉 전)", [...enc(b0), b0.outAgo], [0, 1, 0, 1, 3]);
  check("확정 1봉 뒤 · 최근 3봉 안 → 걸림", enc(st([...base, 106, 107, 108, 109, 110], { within: 3 })), [0, 1, 1, 1]);
  const b1 = st([...base, 106, 107, 108, 109, 110], { within: 1 });
  check("확정 1봉 뒤 · 방금만 → 안 걸림, 마지막 이탈로 남음", [...enc(b1), b1.lastBrk?.ago ?? -1, b1.lastBrk?.up ? 1 : 0], [-1, 0, -1, -1, 1, 1]);
  check("나갔다 바로 들어옴 → 가짜 ▲ 뒤 복귀 · 방금", enc(st([...base, 106, 102])), [2, 1, 0, 1]);
  check("가짜 복귀 1봉 뒤 · 방금만 → 박스 안으로", enc(st([...base, 106, 102, 102.5], { within: 1 })).slice(0, 2), [3, 0]);
  check("가짜 복귀 1봉 뒤 · 최근 3봉 안 → 가짜 복귀 1봉 전", enc(st([...base, 106, 102, 102.5], { within: 3 })), [2, 1, 1, 1]);
  const live = mk(base);
  live[live.length - 1] = { ...live[live.length - 1], c: 106, h: 106.2 };
  const lv = boxState(live);
  check("만드는 중인 봉이 밖이어도 상태는 끝난 봉으로 (박스 안), 지금 가격 꼬리표만", [KIND.indexOf(lv.kind), lv.nowOut], [3, 1]);
  check("봉이 40개보다 적으면 null", enc(st(base.slice(0, 30))), [-9]);
  check("scanCalc: box → boxState (최소 폭 · 언제 전달)", [scanCalc(mk([...base, 106]), { cond: "box", boxMin: 20, boxWithin: 3 })?.kind === "out" ? 1 : 0], [1]);
  // 차트 Auto Box 기본값과 같아야 클릭해서 연 차트에 같은 박스가 보인다
  const P = Object.fromEntries(INDICATORS.box_auto.params.map((p) => [p.key, p.def]));
  check(
    "박스 검색 설정 = 차트 Auto Box 기본값 (터치 · 최대 높이 · 가짜 이탈 · 꼭짓점 · 찾는 구간, 최소 폭 20이 버튼에)",
    [BOX_OPT.touch, BOX_OPT.maxAtr, BOX_OPT.back, BOX_OPT.n, BOX_OPT.lookback, BOX_MINS.includes(P.minBars) ? 1 : 0],
    [P.touch, P.maxAtr, P.back, P.n, P.lookback, 1]
  );
  check("24시간 봉에 5·15분봉 (0.60.0 5분 더함) · 선 이름 20선(15분) · 20선(5분)", [SCAN_TFS.perp.join(",") === "5m,15m,4h,1D,1W,1M" ? 1 : 0, lenName(20, "15m") === "20선(15분)" ? 1 : 0, lenName(20, "5m") === "20선(5분)" ? 1 : 0], [1, 1, 1]);
  check("박스 조건 설명", condText({ cond: "box", tf: "15m", boxMin: 12, boxWithin: 1 }) === "15분봉 · 📦 박스 (최소 폭 12봉) · 방금 끝난 봉" ? 1 : 0, 1);
}

// ── 🔎 🕯 변곡 캔들 (0.73.0): 최근 최고·최저를 찍은 몸통 작은 봉, 끝난 봉만, 꼬리 끝이 깨지면 빠짐 ──
section("조건 검색 🕯 변곡 캔들 (0.73.0)");
{
  const { turnState, closedCount, lastFullDay, condText, TURN_DEF, TURN_TFS } = await import("../core/scan.js");
  const { describe } = await import("../core/symbols.js");
  const DAY = 86400;
  const D = 20000 * DAY;
  // [시, 고, 저, 종] 목록 → 봉. 바탕 = 몸통 큰 봉 20개가 100 → 119로 오른다 (고가 = 종가 + 0.1)
  const mk = (list) => list.map(([o, h, l, c], i) => ({ t: D + i * DAY, o, h, l, c, v: 1 }));
  const up = Array.from({ length: 20 }, (_, i) => [100 + i, 101.1 + i, 99.9 + i, 101 + i]);
  const dn = Array.from({ length: 20 }, (_, i) => [140 - i, 140.1 - i, 138.9 - i, 139 - i]);
  const enc = (r) => (r ? [r.hit ? 1 : 0, r.side === "top" ? 1 : r.side === "bottom" ? -1 : 0, r.ago ?? -1] : [-9]);
  const O = { n: 20, within: 5 };
  const star = [120, 130, 119.5, 121]; // 윗꼬리 9 ÷ 10.5, 몸통 1 ÷ 10.5
  const a = turnState(mk([...up, star]), O);
  check("오르던 끝 긴 윗꼬리 → 꼭대기 · 방금 끝난 봉", enc(a), [1, 1, 0]);
  check("꼬리 끝 = 고가 · 꼬리 · 몸통 비율 · 지금 가격에서 거리", [a.tip, a.tail, a.body, a.dist], [130, 9 / 10.5, 1 / 10.5, (130 / 121 - 1) * 100]);
  const ham = [120, 120.5, 110, 119];
  const b = turnState(mk([...dn, ham]), O);
  check("내리던 끝 긴 아랫꼬리 → 바닥, 꼬리 끝 = 저가", [...enc(b), b.tip, b.tail], [1, -1, 0, 110, 9 / 10.5]);
  check("도지(위아래 꼬리)도 최고가를 찍었으면 걸림", enc(turnState(mk([...up, [122, 125, 119, 122.1]]), O)), [1, 1, 0]);
  check("같은 모양이라도 최고 · 최저가 아니면 안 걸림", enc(turnState(mk([...up, [110, 115, 109.5, 110.5]]), O)), [0, 0, -1]);
  check("몸통이 봉의 30%를 넘으면 안 걸림 · 딱 30%는 걸림", [enc(turnState(mk([...up, [120, 130, 120, 123.1]]), O))[0], enc(turnState(mk([...up, [120, 130, 120, 123]]), O))[0]], [0, 1]);
  check("시고저종이 같은 봉(거래 정지 · 시세만 있는 봉)은 안 봄", enc(turnState(mk([...up, [130, 130, 130, 130]]), O)), [0, 0, -1]);
  // 최근 5봉: 4봉 전은 걸리고 5봉 전은 안 걸린다 (뒤 봉은 꼬리 끝 아래)
  const rest = (k) => Array.from({ length: k }, () => [121, 122, 118, 118.5]);
  check("4봉 전까지 걸림 · 5봉 전은 안 걸림", [...enc(turnState(mk([...up, star, ...rest(4)]), O)), enc(turnState(mk([...up, star, ...rest(5)]), O))[0]], [1, 1, 4, 0]);
  const br = turnState(mk([...up, star, [121, 130.5, 120.9, 130.4]]), O);
  check("뒤 봉이 꼬리 끝을 넘으면 빠지고 broken에 남음 · 같은 값까지는 안 깨진 것", [...enc(br), br.broken.tip, enc(turnState(mk([...up, star, [121, 130, 120.9, 129.9]]), O))[0]], [0, 0, -1, 130, 1]);
  // 만드는 중인 봉: 모양은 안 보고, 꼬리 끝을 깼는지와 지금 가격에만 쓴다
  check("만드는 중인 봉의 모양은 안 봄", enc(turnState(mk([...up, star]), { ...O, closed: 20 })), [0, 0, -1]);
  const f = turnState(mk([...up, star, [121, 131, 120, 125]]), { ...O, closed: 21 });
  check("만드는 중인 봉이 꼬리 끝을 넘으면 깨진 것 · 지금 가격은 그 봉 종가", [f.hit ? 1 : 0, f.broken.tip, f.close], [0, 130, 125]);
  // 여럿이면 꼬리가 긴 것: 앞의 긴 꼬리(고가 130)는 아직 안 깨졌고, 뒤는 고가가 같은 도지
  const two = turnState(mk([...up, star, [125, 130, 121, 125.5]]), O);
  check("한 종목에 여럿이면 꼬리가 가장 긴 것", [two.ago, two.tail], [1, 9 / 10.5]);
  check("끝난 봉이 모자라면 null", enc(turnState(mk(up.slice(0, 19)), O)), [-9]);

  // 끝난 봉 세기: 2026-12-14(월) ~ 12-21(월). 주봉은 월요일 날짜로 적는다
  const day = (d) => Date.UTC(2026, 11, d) / 1000;
  const days = [14, 15, 16, 17, 18, 21].map((d) => ({ t: day(d) }));
  const weeks = [7, 14, 21].map((d) => ({ t: day(d) }));
  check("본장 일봉: 마지막 날까지 · 주봉: 금요일까지 끝난 주만", [closedCount(days, "1D", { lastDay: day(18) }), closedCount(weeks, "1W", { lastDay: day(17) }), closedCount(weeks, "1W", { lastDay: day(18) }), closedCount(weeks, "1W", { lastDay: day(20) })], [5, 1, 2, 2]);
  check("24시간: 봉 끝 시각이 지난 것만 (UTC 0시 정각이면 끝남)", [closedCount(days, "1D", { now: day(22) - 1 }), closedCount(days, "1D", { now: day(22) }), closedCount(weeks, "1W", { now: day(28) - 1 }), closedCount(weeks, "1W", { now: day(28) })], [5, 6, 2, 3]);
  const [kr, us] = [describe("005930.KS"), describe("SPY")];
  const kst = (d, h, m = 0) => day(d) + (h - 9) * 3600 + m * 60;
  check("국내: 장중 · 마감 직후는 어제까지, 16:00부터 오늘까지", [lastFullDay(kr, kst(21, 14)), lastFullDay(kr, kst(21, 15, 50)), lastFullDay(kr, kst(21, 16))], [day(20), day(20), day(21)]);
  check("미국: 한국 월요일 낮(현지 일요일 밤)이면 금요일 봉 끝남 · 금요일 장중(한국 토 01시)은 목요일까지", [lastFullDay(us, kst(21, 13)) >= day(18) ? 1 : 0, lastFullDay(us, kst(19, 1))], [1, day(17)]);
  // 토요일 아침: 금요일 봉이 시세로만 붙었으면(est) 목요일까지 → 그 주 주봉은 아직
  const late = lastFullDay(us, kst(19, 8), day(18));
  check("시세로 붙인 봉은 모양을 못 봄 → 그 전날까지, 그 주 주봉도 아직", [late, closedCount(weeks, "1W", { lastDay: late })], [day(17), 1]);
  check("고른 값: 일봉 20일 · 5봉, 주봉 10주 · 3봉, 일봉 · 주봉만", [TURN_DEF["1D"].n, TURN_DEF["1D"].within, TURN_DEF["1W"].n, TURN_DEF["1W"].within, TURN_TFS.join(",") === "1D,1W" ? 1 : 0], [20, 5, 10, 3, 1]);
  check("변곡 캔들 조건 설명", condText({ cond: "turn", tf: "1W" }) === "주봉 · 🕯️ 변곡 캔들 · 최근 3봉 안" ? 1 : 0, 1);
}

// ── 🔎 조건 검색 🎢 워뇨띠 (0.59.0): 차트 워뇨띠 지표와 같은 계산으로 최근 n봉 안의 신호 ──
section("조건 검색 🎢 워뇨띠 (0.59.0)");
{
  const { wonyState, wonyMerge, condText, WONY_BARS, WONY_TFS, WONY_WINS } = await import("../core/scan.js");
  const WY = await import("../indicators/wonyotti.js");
  const { INDICATORS } = await import("../indicators/index.js");
  const yes = (x) => (x ? 1 : 0);
  // 5분봉: 0~399 물결 (평소 1시간 움직임 약 0.4%) → 400~411 봉마다 −0.4 급락 → 쉼 (워뇨띠 지표 시험과 같은 봉: 400번 롱 ①, 402번에 3칸, 404번 손절)
  const wcs = [];
  for (let k = 0; k < 521; k++) wcs.push(k < 400 ? 100 + 0.3 * Math.sin(k / 5) : (k >= 400 && k < 412) || (k >= 460 && k < 472) ? wcs[k - 1] - 0.4 : wcs[k - 1]);
  const wsp = wcs.map((c, k) => { const o = k ? wcs[k - 1] : c; return { t: k * 300, o, c, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, v: 1 }; });
  const upto = (n) => wsp.slice(0, n + 1);
  const st = (n, opt = {}) => wonyState(upto(n), { span: 300, within: 5, now: wsp[n].t + 300, ...opt }); // n번 봉이 막 끝났을 때
  const a = st(402);
  const s0 = a.sigs[0] ?? {};
  check("400번 롱 ①: 402번 봉이 끝났을 때 = 2봉 전 · 3칸 찼음 · 진행 중 · 손절 = ① −1.5% · 지금가 ① 대비", [yes(a.hit), a.sigs.length, yes(s0.kind === "long" && !s0.short), s0.ago, s0.stage, yes(s0.end == null), s0.stop, s0.nowPct], [1, 1, 1, 2, 3, 1, wsp[400].c * 0.985, (wsp[402].c / wsp[400].c - 1) * 100], 1e-9);
  check("언제: 2봉 전 신호 → 최근 3봉 안 걸림 · 방금 끝난 봉만이면 안 걸림 (지난 신호로 남음)", [yes(st(402, { within: 3 }).hit), yes(st(402, { within: 1 }).hit), st(402, { within: 1 }).last?.ago, yes(st(402, { within: 1 }).last?.kind === "long")], [1, 0, 2, 1]);
  const f0 = wonyState(upto(400), { span: 300, within: 5, now: wsp[400].t + 100 });
  const f1 = wonyState(upto(400), { span: 300, within: 5, now: wsp[400].t + 300 });
  check("만드는 중인 봉에서는 신호를 안 찾음 (400번 봉이 안 끝났으면 없음) · 끝나면 방금 끝난 봉 (0봉 전)", [yes(f0.hit), yes(f1.hit), f1.sigs[0]?.ago], [0, 1, 0]);
  const e1 = wonyState(upto(404), { span: 300, within: 5, now: wsp[404].t + 100 });
  const e2 = st(404);
  check("진행: 404번 봉(만드는 중)에서 손절에 닿음 → '지금 봉에서' 손절 (endAgo −1) · 그 봉이 끝나면 손절로 끝 (0봉 전)", [yes(e1.sigs[0]?.end?.kind === "sl"), e1.sigs[0]?.endAgo, yes(e2.sigs[0]?.end?.kind === "sl"), e2.sigs[0]?.endAgo], [1, -1, 1, 0]);
  check("하루치(24시간) 봉이 안 되면 null", [wonyState(wsp.slice(0, 200), { span: 300, now: 1e12 })], [null]);
  const late = st(520);
  check("오래된 신호(460번대)는 5봉 밖 → 안 걸림 · 지난 신호 · 지금 움직임(check)은 늘 잼", [yes(late.hit), yes(late.last?.ago >= 48), yes(late.check?.x != null)], [0, 1, 1]);
  // 따라 숏: 17일 조용한 물결 끝에 12봉 급락 (봉마다 −0.4, 거래량 30) — 1시간봉이 있어야 잰다
  const toH1 = (bs) => {
    const o = [];
    for (const b of bs) {
      const t = Math.floor(b.t / 3600) * 3600;
      const c = o[o.length - 1];
      if (!c || c.t !== t) o.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 });
      else Object.assign(c, { h: Math.max(c.h, b.h), l: Math.min(c.l, b.l), c: b.c, v: c.v + (b.v ?? 0) });
    }
    return o;
  };
  const FN = 17 * 288;
  const wf = [];
  for (let k = 0; k < FN + 20; k++) wf.push(k < FN ? 100 + 0.3 * Math.sin(k / 5) : k < FN + 12 ? wf[k - 1] - 0.4 : wf[k - 1]);
  const wfb = wf.map((c, k) => { const o = k ? wf[k - 1] : c; return { t: k * 300, o, c, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, v: k >= FN && k < FN + 12 ? 30 : 1 }; });
  const fb = wfb.slice(0, FN + 5);
  const fs = WY.findFollowShorts(fb, { h1: toH1(fb) })[0];
  const fw = wonyState(fb, { span: 300, within: 5, h1: toH1(fb), now: fb[FN + 4].t + 300 });
  const ff = fw.sigs.find((s) => s.kind === "follow");
  check("따라 숏: 지표와 같은 봉(FN+2) · 2봉 전 · 손절 = 최근 1시간 고점 · 거래량 평소의 몇 배 · 1시간봉 없으면 안 나옴", [yes(!!fs), ff?.i, ff?.ago, ff?.stop, ff?.vx, yes(wonyState(fb, { span: 300, within: 5, now: fb[FN + 4].t + 300 }).sigs.some((s) => s.kind === "follow"))], [1, fs?.i, FN + 4 - fs?.i, fs?.stop, fs?.vx, 0], 1e-9);
  const sameBar = fw.sigs.filter((s) => s.i === ff?.i);
  check("같은 봉에 받아 롱도 뜨면 롱 먼저 · 롱에 '같은 봉에 따라 숏도' 표시", [yes(sameBar.length < 2 || (sameBar[0].kind === "long" && sameBar[0].withFollow))], [1]);
  // 받는 봉 수로 충분한지: 12일치 막 걷기 + 급락·급등 몇 번 → 끝 2,499봉만 쓴 신호 = 전부 쓴 신호 (마지막 36시간, 1·4·24시간 기준, '추가'까지)
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rw = [100];
  for (let k = 1; k < 12 * 288; k++) {
    const shock = k % 397 < 10 ? (k % 794 < 397 ? -0.5 : 0.45) : 0;
    rw.push(rw[k - 1] * (1 + (rnd() - 0.5) * 0.004 + shock / 100));
  }
  const rb = rw.map((c, k) => { const o = k ? rw[k - 1] : c; return { t: 1.7e9 + k * 300, o, c, h: Math.max(o, c) * 1.0005, l: Math.min(o, c) * 0.9995, v: 1 + (k % 7) }; });
  const rh = toH1(rb);
  const key = (s) => `${s.t}|${s.kind}|${s.add ? 1 : 0}|${s.hits.map((x) => x.w).join("·")}`;
  const nowR = rb[rb.length - 1].t + 300;
  const T0 = nowR - 36 * 3600;
  const allR = wonyState(rb, { span: 300, wins: [1, 4, 24], within: 433, h1: rh, now: nowR }).sigs.filter((s) => s.t >= T0).map(key);
  const cutR = wonyState(rb.slice(-WONY_BARS["5m"]), { span: 300, wins: [1, 4, 24], within: 433, h1: rh, now: nowR }).sigs.filter((s) => s.t >= T0).map(key);
  check("5분봉 2,499개면 마지막 36시간 신호가 전부 쓴 것과 같음 (12일치, 1·4·24시간 기준 · 추가 · 맞은 기준까지)", [yes(allR.length >= 2), yes(allR.join() === cutR.join())], [1, 1]);
  const need = 7 * 86400 + 86400 + 1800 + 3600; // 평소 7일 + 24시간 창 + 다시 무장 30분 + 1시간 변화
  check("받는 봉 수: 5·15분봉 = 7일 + 24시간 + 1시간 반 넘게 · 1시간봉 = 31일 넘게 (24시간 기준 평소 30일 · 따라 숏 ATR 30일)", [yes(WONY_BARS["5m"] * 300 >= need + 5 * 300), yes(WONY_BARS["15m"] * 900 >= need + 5 * 900), yes(WONY_BARS["1h"] * 3600 >= 31 * 86400)], [1, 1, 1]);
  const P = Object.fromEntries(INDICATORS.wonyotti.params.map((p) => [p.key, p.def]));
  check("검색 = 지표 기본값 (급변 배수 · 하루 범위 끝 · 숏 · 따라 숏 켬 · 1시간 기준만) · 봉 5·15분 · 급변 기준 1·4·24시간", [P.k, P.edge, yes(P.shorts), yes(P.follow), yes(P.w1 && !P.w4 && !P.w24), yes(WONY_TFS.join() === "5m,15m"), yes(WONY_WINS.join() === "1,4,24")], [WY.W_DEF.k, WY.W_DEF.edge, 1, 1, 1, 1, 1]);
  const m = wonyMerge({ "5m": { sigs: [{ t: 1000, kind: "long", hits: [{ w: 1 }] }], check: { x: 1.2 }, last: null }, "15m": { sigs: [{ t: 600, kind: "short", hits: [{ w: 1 }] }], check: { x: 1.7 }, last: null } });
  check("봉 합치기: 신호 봉이 늦게 끝난 것 먼저 (15분 600+900 > 5분 1000+300) · 안 걸렸을 때 가장 가까운 봉 = 평소의 몇 배가 큰 15분", [yes(m.sigs.map((s) => s.tf).join() === "15m,5m"), yes(m.best.tf === "15m"), yes(m.hit), yes(wonyMerge({ "5m": null }).hit)], [1, 1, 1, 0]);
  check("워뇨띠 조건 설명", [yes(condText({ cond: "wony", wonyTfs: ["5m", "15m"], wonyWins: [1, 4], wonyWithin: 5 }) === "5·15분봉 · 🎢 워뇨띠 (급변 기준 1·4시간) · 최근 5봉 안"), yes(condText({ cond: "wony", wonyTfs: ["15m"], wonyWins: [1], wonyWithin: 1 }) === "15분봉 · 🎢 워뇨띠 (급변 기준 1시간) · 방금 끝난 봉")], [1, 1]);
}

// ── 🔎 🧩 조합 검색 (0.60.0): 🧭 4시간 방향 · 📦 박스 자리 · 📊 같은 시각 거래량 · ⚖ 델타 · 🛡 반대 힘 빼기 · 얇은 시간 ──
section("조건 검색 🧩 조합 (0.60.0)");
{
  const CB = await import("../core/combo.js");
  const { boxState, condText, COMBO_BARS, SCAN_CONDS } = await import("../core/scan.js");
  const T = await import("../trend/calc.js");
  const { INDICATORS } = await import("../indicators/index.js");
  const yes = (x) => (x ? 1 : 0);
  const same = (name, got, want) => {
    const [g, w] = [JSON.stringify(got), JSON.stringify(want)];
    const ok = g === w;
    ok ? pass++ : fail++;
    out.insertAdjacentHTML("beforeend", `<div class="row ${ok ? "ok" : "bad"}">${name}${ok ? "" : ` <span class="muted">얻음 ${g} · 기대 ${w}</span>`}</div>`);
  };
  const D = 86400;
  // 📊 같은 시각 봉 거래량: 15분봉, 2026-11-30(월) 0시 UTC부터. 마지막 봉 = 만드는 중, 그 앞(L) = 띠 봉
  const t0 = Date.UTC(2026, 10, 30) / 1000;
  const mk15 = (days, vol) => Array.from({ length: days * 96 }, (_, k) => ({ t: t0 + k * 900, o: 1, h: 1, l: 1, c: 1, v: vol(t0 + k * 900, k) }));
  const a = mk15(12, (t, k) => (k === 12 * 96 - 2 ? 30 : 10));
  const La = a.length - 2;
  const ra = C.sameTimeAt(a, La);
  check("코인: 띠 봉 30 ÷ 앞 10일 같은 시각 10 = 3배 · 10개 모음", [ra.x, ra.n], [3, 10], 1e-9);
  const holes = a.filter((b) => b.t !== a[La].t - 2 * D && b.t !== a[La].t - 5 * D);
  const rh = C.sameTimeAt(holes, holes.length - 2);
  check("그 시각 봉이 없는 날은 건너뜀 (2·5일 전 없음 → 11일 전까지 가서 9개, 자료가 12일뿐)", [rh.x, rh.n], [3, 9], 1e-9);
  const few = mk15(4, (t, k) => (k === 4 * 96 - 2 ? 30 : 10));
  const rf = C.sameTimeAt(few, few.length - 2);
  check("5개 미만이면 평소 모름 (x = null)", [rf.x, rf.n], [null, 3]);
  // 평일끼리: 15일치, 주말 거래량 1 · 평일 10, 띠 봉(12/14 월 23:30) 20
  const wk = mk15(15, (t, k) => (k === 15 * 96 - 2 ? 20 : C.isWeekendT(t) ? 1 : 10));
  const Lw = wk.length - 2;
  const rAll = C.sameTimeAt(wk, Lw);
  const rWk = C.sameTimeAt(wk, Lw, { weekdayOnly: true });
  check("주식·원자재 선물: 평일 봉은 평일끼리 (2배, 14일 안에 평일 10개) · 모든 날이면 주말 4개가 끌어내려 3.1배", [rWk.x, rWk.n, rAll.x], [2, 10, 20 / 6.4], 1e-9);
  const Lsat = wk.findIndex((b) => b.t === Date.UTC(2026, 11, 12, 12) / 1000);
  check("주말 봉은 평일끼리 규칙이어도 모든 날과", [C.sameTimeAt(wk, Lsat, { weekdayOnly: true }).x], [C.sameTimeAt(wk, Lsat).x], 1e-12);
  check("차트 RVOL '봉 하나'(rvolSameTime) = 검색(sameTimeAt) 같은 숫자", [C.rvolSameTime(wk, { weekdayOnly: true })[Lw], C.rvolSameTime(a)[La]], [rWk.x, ra.x], 1e-12);
  check("주말 거래 확인 (주말 봉 거래량 > 0) · 주말 봉이 0이면 없음 · 날짜 = UTC 요일", [yes(C.weekendTraded(wk)), yes(C.weekendTraded(wk.map((b) => (C.isWeekendT(b.t) ? { ...b, v: 0 } : b)))), yes(C.isWeekendT(Date.UTC(2026, 11, 5, 12) / 1000)), yes(C.isWeekendT(Date.UTC(2026, 11, 7, 1) / 1000))], [1, 0, 1, 0]);
  check("평일 10개 = 달력 14일까지 봄", [C.sameTimeBack(10)], [14]);
  // 받는 봉 수가 같은 시각 평균(최대 14일)을 덮어야 차트와 검색 숫자가 같다
  check(
    "받는 봉 수: 주식·원자재 15·5분 = 14일 넘게 · 코인 15·5분 = 10일 넘게 · 4시간 499개",
    [yes(COMBO_BARS["15m"].tradfi * 900 >= 14 * D + 2 * 900), yes(COMBO_BARS["5m"].tradfi * 300 >= 14 * D + 2 * 300), yes(COMBO_BARS["15m"].coin * 900 >= 10 * D + 2 * 900), yes(COMBO_BARS["5m"].coin * 300 >= 10 * D + 2 * 300), COMBO_BARS["4h"]],
    [1, 1, 1, 1, 499]
  );

  // 🧭 4시간 방향
  const sw = (h0, h1, l0, l1, price) => ({ highs: [{ p: h0 }, { p: h1 }], lows: [{ p: l0 }, { p: l1 }], price });
  same(
    "🧭 하락 · 하락 중 반등 시작 (종가 > 마지막 고점) · 상승 · 상승 중 조정 시작 (종가 < 마지막 저점) · 애매 · 꼭짓점 모자람",
    [CB.dirState(sw(110, 105, 100, 95, 104)), CB.dirState(sw(110, 105, 100, 95, 106)), CB.dirState(sw(105, 110, 95, 100, 101)), CB.dirState(sw(105, 110, 95, 100, 99)), CB.dirState(sw(105, 110, 100, 95, 101)), CB.dirState(null)],
    ["down", "down_bounce", "up", "up_pullback", "mixed", null]
  );
  // 꼭짓점: 고점 8(7번) → 5(12번), 저점 3(5번) → 2(10번). 끝난 봉(14번) 종가 4.55, 만드는 봉(15번) 6 = 마지막 고점 위
  const hs = [5, 6, 10, 6, 5, 4, 5, 8, 5, 4, 3, 4, 5, 4.5, 4.6, 6.2];
  const cs = [4.5, 5.5, 9.5, 5.5, 4.5, 3.5, 4.5, 7.5, 4.5, 3.5, 2.5, 3.5, 4.5, 4, 4.55, 6];
  const sb = hs.map((h, k) => ({ t: k * 14400, o: cs[k], h, l: h - 1, c: cs[k], v: 1 }));
  const live = T.swingState(sb);
  const done = T.swingState(sb, 2, { closed: true });
  check(
    "4시간 꼭짓점은 📈 창과 같고, 판정은 끝난 봉 종가로 (만드는 봉이 고점 위여도 '하락') · 📈 창은 그대로 (지금 가격 → 고점 돌파 · 엇갈림)",
    [done.highs[0].p, done.highs[1].p, done.lows[0].p, done.lows[1].p, done.price, yes(CB.dirState(done) === "down"), yes(live.state === "mixed" && live.brk === "up"), live.price],
    [8, 5, 3, 2, 4.55, 1, 1, 6]
  );

  // 📦 박스 자리 (📦 박스 검색 시험과 같은 봉: 위 104.2 · 아래 99.8 · 띠 0.88)
  const W8 = [0, 1, 2, 3, 4, 3, 2, 1];
  const base = Array.from({ length: 64 }, (_, k) => 100 + W8[k % 8]);
  const mk = (cs2) => {
    const all = [...cs2, cs2[cs2.length - 1]];
    return all.map((c, k) => {
      const o = k ? all[k - 1] : c;
      return { t: 2e9 + k * 900, o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c, v: 1 };
    });
  };
  const sp = (cs2) => CB.boxSpot(boxState(mk(cs2)));
  const enc = (s) => [yes(s.has), s.edge ?? "-", yes(s.fake)];
  same(
    "📦 자리: 위 띠 · 아래 띠 · 가짜 이탈 뒤 위 띠 · 나감?(띠 밖, 박스는 있음) · 이탈 확정(박스 없음) · 가운데",
    [enc(sp([...base, 102, 103, 104])), enc(sp([...base, 100])), enc(sp([...base, 106, 104])), enc(sp([...base, 106])), enc(sp([...base, 106, 107, 108, 109])), enc(sp(base))],
    [[1, "top", 0], [1, "bottom", 0], [1, "top", 1], [1, "-", 0], [0, "-", 0], [1, "-", 0]]
  );
  check("띠 끝까지 거리 (박스 높이 몫): 위 띠 104 → (104.2 − 104) ÷ 4.4 · 아래 띠 100 → 0.2 ÷ 4.4", [sp([...base, 102, 103, 104]).near, sp([...base, 100]).near], [0.2 / 4.4, 0.2 / 4.4], 1e-9);

  // 블록 묶기 · 🛡 반대 힘 빼기
  const cfg0 = () => CB.applyRecipe(CB.fillCombo({}), "bear_short");
  const P = (o = {}) => ({ dir: "down", box: { edge: "top" }, vol: { x: 1.2 }, delta: { share: 0.4 }, bar: { o: 10, c: 9.9 }, ...o });
  const j1 = CB.comboJudge(P(), cfg0());
  check("모두: 🧭 하락 + 📦 위 띠 → 숏 자리 · 목표 반대 띠 · 🛡는 거래량 1.2배라 안 뺌", [yes(j1.hit), j1.side, yes(j1.target === "far"), yes(j1.counter && !j1.counter.out)], [1, -1, 1, 1]);
  const both = CB.fillCombo({});
  both.dir.want = ["down", "down_bounce", "up", "up_pullback"];
  both.box.bands = ["top", "bottom"];
  const j2 = CB.comboJudge(P({ box: { edge: "bottom" } }), both);
  const j3 = CB.comboJudge(P({ dir: "down_bounce", box: { edge: "bottom" } }), both);
  check("모두: 🧭와 📦가 다른 쪽(하락 = 숏 · 아래 띠 = 롱)이면 안 맞음 · 하락 중 반등 + 아래 띠 = 롱 자리, 목표 가운데까지만", [yes(j2.hit), yes(j2.apart), yes(j3.hit), j3.side, yes(j3.target === "mid")], [0, 1, 1, 1, 1]);
  const any = CB.fillCombo({});
  any.join = "any";
  any.dir.on = false;
  any.box.on = false;
  any.vol.on = true;
  any.vol.x = 2;
  any.delta.on = true;
  any.delta.side = "buy";
  check(
    "하나라도: 📊 2배 이상이거나 ⚖ 매수 우세면 맞음 (방향 없음 → 🛡 안 봄)",
    [yes(CB.comboJudge(P({ vol: { x: 2.5 } }), any).hit), yes(CB.comboJudge(P({ delta: { share: 0.6 } }), any).hit), yes(CB.comboJudge(P(), any).hit), CB.comboJudge(P({ vol: { x: 2.5 } }), any).side],
    [1, 1, 0, null]
  );
  const out1 = CB.comboJudge(P({ vol: { x: 2 }, bar: { o: 10, c: 10.3 }, delta: { share: 0.6 } }), cfg0()).counter;
  const keep1 = CB.comboJudge(P({ vol: { x: 2 }, bar: { o: 10, c: 10.3 }, delta: { share: 0.45 } }), cfg0()).counter;
  const nod = CB.comboJudge(P({ vol: { x: 2 }, bar: { o: 10, c: 10.3 }, delta: null }), cfg0()).counter;
  const unk = CB.comboJudge(P({ vol: { x: null }, bar: { o: 10, c: 10.3 } }), cfg0()).counter;
  check(
    "🛡 숏 자리: 1.5배 이상 + 양봉 + 매수 우세 → 뺌 · 매도가 더 많으면 안 뺌 · 델타 없으면 봉 색으로만 뺌 · 평소 모르면 못 뺌",
    [yes(out1.out), yes(/양봉/.test(out1.why) && /매수 우세/.test(out1.why)), yes(keep1.out), yes(nod.out && nod.noDelta && /델타 없음/.test(nod.why)), yes(unk.out), yes(unk.unknown)],
    [1, 1, 0, 1, 0, 1]
  );
  const bull = CB.applyRecipe(CB.fillCombo({}), "bull_long");
  const lo1 = CB.comboJudge(P({ dir: "up", box: { edge: "bottom" }, vol: { x: 3 }, bar: { o: 10, c: 9.5 }, delta: { share: 0.3 } }), bull);
  const lo2 = CB.comboJudge(P({ dir: "up", box: { edge: "bottom" }, vol: { x: 3 }, bar: { o: 10, c: 10.2 }, delta: { share: 0.3 } }), bull);
  check("🛡 롱 자리: n배 + 음봉 + 매도 우세 → 뺌 · 양봉이면 안 뺌 · 걸린 것은 hit 그대로 (뺀 묶음으로)", [yes(lo1.hit), yes(lo1.counter.out), yes(lo2.counter.out)], [1, 1, 0]);

  // 레시피 · 저장 모양
  const s = {};
  const c1 = CB.fillCombo(s);
  CB.fillCombo(s);
  check("cfg.scan.combo를 그 자리에서 채움 (같은 객체) · 처음 = 하락장 숏", [yes(s.combo === c1), yes(CB.isRecipe(c1, "bear_short")), c1.vol.x, c1.box.minBars], [1, 1, 1.5, 20]);
  const c2 = CB.applyRecipe(CB.fillCombo({ combo: { vol: { on: true, x: 3 }, box: { minBars: 12 } } }), "bear_bounce");
  check("레시피: 🧭 · 📦 · 🛡만 켜고 거래량 배수 · 최소 폭은 그대로", [yes(c2.dir.want.join() === "down_bounce"), yes(c2.box.bands.join() === "bottom"), yes(!c2.vol.on), c2.vol.x, c2.box.minBars, yes(c2.counter.on), yes(CB.currentRecipe(c2)?.key === "bear_bounce")], [1, 1, 1, 3, 12, 1, 1]);
  c2.vol.on = true;
  same(
    "손으로 바꾸면 내 조합 · 4시간 상태 + 띠 → 레시피 이름 · 흐름 따름(반대 띠) / 거스름(가운데)",
    [CB.currentRecipe(c2), CB.recipeOf("down", "top")?.name, CB.recipeOf("up_pullback", "top")?.name, CB.recipeOf("down", "bottom"), CB.RECIPES.map((r) => (CB.DIR_TREND[r.dir] ? "far" : "mid")).join()],
    [null, "하락장 숏", "상승장 조정 숏", null, "far,mid,far,mid"]
  );
  check(
    "조합 조건 설명 · 🔎 조건 목록에 조합",
    [yes(condText({ cond: "combo", combo: cfg0() }) === "🧩 조합 · 하락장 숏 (🧭 하락 + 📦 위 띠) · 🛡 반대 힘 빼기"), yes(CB.comboText(any) === "📊 2배 또는 ⚖ 매수 우세 · 🛡 반대 힘 빼기"), yes(SCAN_CONDS.some(([k]) => k === "combo"))],
    [1, 1, 1]
  );

  // 얇은 시간
  const U = (y, m, d, h, mi = 0) => Date.UTC(y, m - 1, d, h, mi) / 1000;
  same(
    "얇은 시간 · 미국: 뉴욕 04:00~20:00 밖이나 주말 (12월 EST · 7월 EDT)",
    [CB.thinTime("us", U(2026, 12, 8, 15)), CB.thinTime("us", U(2026, 12, 8, 2)), CB.thinTime("us", U(2026, 12, 8, 9)), CB.thinTime("us", U(2026, 12, 8, 8, 45)), CB.thinTime("us", U(2026, 12, 12, 15)), CB.thinTime("us", U(2027, 7, 7, 8))],
    [false, true, false, true, true, false]
  );
  same(
    "얇은 시간 · 국내: 서울 09:00~15:30 밖이나 주말 · 코인·지수·원자재는 없음",
    [CB.thinTime("kr", U(2026, 12, 8, 0)), CB.thinTime("kr", U(2026, 12, 8, 6, 15)), CB.thinTime("kr", U(2026, 12, 8, 6, 30)), CB.thinTime("kr", U(2026, 12, 7, 23, 45)), CB.thinTime("kr", U(2026, 12, 12, 2)), CB.thinTime(null, U(2026, 12, 8, 2))],
    [false, false, true, true, true, false]
  );
  same("얇은 시간 종류: 국내 종목 선물 · 이어 둔 미국 주식 · 국내 주식 · 없음", [CB.thinKindOf("bn:SAMSUNGUSDT", null), CB.thinKindOf("bn:NVDAUSDT", "NVDA"), CB.thinKindOf("hl:xyz:X", "000660.KS"), CB.thinKindOf("bn:BTCUSDT", null)], ["kr", "us", "kr", null]);

  // 차트 RVOL: 처음 값은 예전 방식(오늘 누적) → 이미 켜 둔 RVOL 숫자가 안 바뀐다
  const rp = Object.fromEntries(INDICATORS.rvol.params.map((p) => [p.key, p]));
  check("RVOL 분봉 방식: 처음 값 '오늘 누적' · '봉 하나' 고를 수 있음 · 비교할 날 10 = 검색과 같음", [yes(rp.mode.def === "cum"), yes(rp.mode.options.some(([k]) => k === "bar")), rp.days.def], [1, 1, CB.VOL_N]);
}

// ── 🔁 순환매 세트 (0.61.0): 회의 메모 2026-12-09 순환매 세트 §2~§8의 규칙 그대로 (시험 목록 1~11) ──
section("🔁 순환매 세트 (0.61.0)");
{
  const CY = await import("../indicators/cycle.js");
  const { cycleState, cycleMerge, cycText } = await import("../core/scan.js");
  const KINDS = ["prepL", "prepS", "inL", "inS", "pull", "pop"];
  const sig = (list) => list.map((s) => `${s.kind}@${s.i}${s.big ? "!" : ""}`).join(" ");
  const kindsOf = (list) => KINDS.map((k) => `${k} ${list.filter((s) => s.kind === k).length}`).join(" · ");
  const ones = (n, v) => new Array(n).fill(v);
  const same = (name, got, want) => {
    const [g, w] = [JSON.stringify(got), JSON.stringify(want)];
    const ok = g === w;
    ok ? pass++ : fail++;
    out.insertAdjacentHTML("beforeend", `<div class="row ${ok ? "ok" : "bad"}">${name}${ok ? "" : ` <span class="muted">얻음 ${g} · 기대 ${w}</span>`}</div>`);
  };
  const flat = (n, f) => Array.from({ length: n }, (_, i) => ({ t: i * 900, o: 100, h: 100.5, l: 99.5, c: 100, v: 100, ...(f?.(i) ?? {}) }));
  // 합성 15분봉: 오름 → 내림 → 오름 추세 + 급락·급등 10봉 (마지막 봉 거래량 6배) 뒤 반대색 봉
  const rnd = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const T0 = 1767225600; // 2026-01-01 00:00 UTC
  function synth(n, seed = 7) {
    const r = rnd(seed);
    const crash = new Set([120, 560, 930]);
    const pump = new Set([230, 470, 850]);
    const out = [];
    let c = 100;
    let ev = 0;
    let dir = 0;
    for (let i = 0; i < n; i++) {
      const drift = i < 300 ? 0.15 : i < 760 ? -0.15 : 0.15;
      if (crash.has(i)) [ev, dir] = [10, -1];
      if (pump.has(i)) [ev, dir] = [10, 1];
      let ch = drift + (r() - 0.5) * 0.8;
      let v = 100 + r() * 40;
      if (ev > 0) {
        ch = dir * 1.3;
        if (--ev === 0) v = 600;
      } else if (dir) {
        ch = -dir * 0.6; // 급락·급등 바로 다음 봉은 반대색
        dir = 0;
      }
      const o = c;
      c = Math.max(1, c + ch);
      out.push({ t: T0 + i * 900, o, h: Math.max(o, c) + r() * 0.2, l: Math.min(o, c) - r() * 0.2, c, v });
    }
    return out;
  }
  const B = synth(1000);

  // 1. 미래 안 봄
  const f1 = CY.cycleSignalsFor(B.slice(0, 400)).sigs.filter((s) => s.i < 300);
  const p1 = CY.cycleSignalsFor(B.slice(0, 300)).sigs;
  check(`1. 미래 안 봄: 400봉 신호 = 앞 300봉 신호 (${kindsOf(p1)})`, [sig(f1) === sig(p1) ? 1 : 0, p1.length > 0 ? 1 : 0], [1, 1]);
  const f2 = CY.cycleSignalsFor(B).sigs.filter((s) => s.i < 700);
  const p2 = CY.cycleSignalsFor(B.slice(0, 700)).sigs;
  check(`1. 미래 안 봄: 1000봉 = 앞 700봉, 모든 종류 (${kindsOf(p2)})`, [sig(f2) === sig(p2) ? 1 : 0, ...KINDS.map((k) => (p2.some((s) => s.kind === k) ? 1 : 0))], [1, 1, 1, 1, 1, 1, 1]);
  const all = CY.cycleSignalsFor(B).sigs;
  const fr = CY.cycleSignalsFor(B, { from: 560 }).sigs;
  check("1. from(최근 3,000봉만)부터 찾아도 그 뒤 신호는 처음부터 찾은 것과 같다 (진입의 앞 준비 7봉)", sig(fr) === sig(all.filter((s) => s.i >= 560)) ? 1 : 0, 1);

  // 2. 준비 경계값
  const prepAt = (rsiV, vx, r24, side = 1) => {
    const bars = flat(30, (i) => (i === 26 ? { c: 100 + r24, o: 100 - side * 0.5, v: 100 * vx } : {}));
    const rsi = ones(30, 50);
    rsi[26] = rsiV;
    return CY.findCycleSignals(bars, { atr: ones(30, 1), rsi, vma: ones(30, 100) }).filter((s) => s.kind === (side > 0 ? "prepL" : "prepS")).length;
  };
  check("2. 롱 준비: RSI 29.9 · 2.01배 · −3.01 ATR → 준비 / RSI 30 · 거래량 2배 · −3 ATR 중 하나라도 경계면 아님", [prepAt(29.9, 2.01, -3.01), prepAt(30, 2.01, -3.01), prepAt(29.9, 2, -3.01), prepAt(29.9, 2.01, -3)], [1, 0, 0, 0]);
  check("2. 숏 준비: RSI 70.1 · 2.01배 · +3.01 → 준비 / RSI 70 · +3 → 아님", [prepAt(70.1, 2.01, 3.01, -1), prepAt(70, 2.01, 3.01, -1), prepAt(70.1, 2.01, 3, -1)], [1, 0, 0]);
  {
    const nv = flat(30, (i) => (i === 26 ? { c: 90, o: 91 } : i === 27 ? { o: 99, c: 100 } : {})).map(({ v, ...b }) => b);
    const rsi = ones(30, 50);
    rsi[26] = 10;
    check("2. 거래량이 없는 종목: 준비·진입 없음", CY.findCycleSignals(nv, { atr: ones(30, 1), rsi }).length, 0);
    check("2. 평소 거래량 = 지금 봉을 뺀 앞 20봉 (i < 20이면 있는 만큼, 0번은 자기)", CY.volMa20([5, 1, 2, 3, ...ones(20, 4), 100].map((v) => ({ v }))).filter((_, i) => [0, 1, 3, 24].includes(i)), [5, 5, 8 / 3, 4]);
  }

  // 3. 진입: 준비 뒤 6봉 안의 첫 반대색 봉
  const entryCase = (preps, greens, opt = {}) => {
    const n = 50;
    const s = opt.side ?? 1;
    const bars = flat(n, (i) => {
      if (preps.includes(i)) return { c: 100 - s * 10, o: opt.selfColor ? 100 - s * 11 : 100 - s * 9, v: 300 };
      if (greens.includes(i)) return s > 0 ? { o: 99, c: 100 } : { o: 101, c: 100 };
      return {};
    });
    const rsi = ones(n, 50);
    for (const k of preps) rsi[k] = s > 0 ? 20 : 80;
    return CY.findCycleSignals(bars, { atr: ones(n, 1), rsi, vma: ones(n, 100) })
      .filter((x) => x.kind === (s > 0 ? "inL" : "inS"))
      .map((x) => x.i);
  };
  same("3. 6봉째 양봉은 진입 · 7봉째는 아님", [entryCase([30], [36]), entryCase([30], [37])], [[36], []]);
  check("3. 준비 봉 자신은 진입 아님 (준비 봉이 양봉이어도)", entryCase([30], [], { selfColor: true }).length, 0);
  same("3. 준비 한 번에 진입 한 번 · 새 준비 뒤에는 다시", [entryCase([30], [32, 33]), entryCase([30, 40], [32, 41])], [[32], [32, 41]]);
  same("3. 연속 준비는 마지막 준비부터 센다 (31 + 6 = 37 진입, 38은 아님)", [entryCase([30, 31], [37]), entryCase([30, 31], [38])], [[37], []]);
  same("3. 숏 대칭: 숏 준비 뒤 6봉 안 첫 음봉", [entryCase([30], [36], { side: -1 }), entryCase([30], [37], { side: -1 })], [[36], []]);

  // 4. 눌림·반등 경계
  const pp = (kind, x0, x1, e0, e1, ord) => {
    const key = kind === "pull" ? "l" : "h";
    const bars = flat(3, (i) => (i === 1 ? { [key]: x0 } : i === 2 ? { [key]: x1 } : {}));
    // 0번 봉의 EMA20은 1번 봉이 신호가 안 되게 (눌림: 0번 저가가 EMA20 아래 · 반등: 0번 고가가 EMA20 위)
    const e00 = kind === "pull" ? 1e9 : -1e9;
    return CY.findCycleSignals(bars, { atr: ones(3, 1), rsi: ones(3, 50), vma: ones(3, 100), cloud: { e20: [e00, e0, e1], order: [null, ord, ord] } }).filter((s) => s.kind === kind && s.i === 2).length;
  };
  check("4. 눌림 롱: 정배열 · 저가 ≤ EMA20 · 앞 봉 저가 > EMA20 (같으면 아님 · 안 닿으면 아님 · 꼬임이면 아님)", [pp("pull", 99.6, 99.5, 99.5, 99.5, "up"), pp("pull", 99.5, 99.5, 99.5, 99.5, "up"), pp("pull", 99.6, 99.51, 99.5, 99.5, "up"), pp("pull", 99.6, 99.4, 99.5, 99.5, "mixed")], [1, 0, 0, 0]);
  check("4. 반등 숏: 역배열 · 고가 ≥ EMA20 · 앞 봉 고가 < EMA20", [pp("pop", 100.4, 100.5, 100.5, 100.5, "down"), pp("pop", 100.5, 100.6, 100.5, 100.5, "down"), pp("pop", 100.4, 100.49, 100.5, 100.5, "down"), pp("pop", 100.4, 100.6, 100.5, 100.5, "up")], [1, 0, 0, 0]);
  {
    const cl = CY.cloudSeries(Array.from({ length: 260 }, (_, i) => ({ c: 100 + i })));
    const cd = CY.cloudSeries(Array.from({ length: 260 }, (_, i) => ({ c: 400 - i })));
    same("4. 구름: 오르면 정배열 · 내리면 역배열 · 200봉 전은 없음", [cl.order[259], cd.order[259], cl.order[198]], ["up", "down", null]);
  }

  // 5. 장세
  const D = 86400;
  const dbars = (closes, t0 = 0) => closes.map((c, j) => ({ t: t0 + j * D, o: c, h: c, l: c, c }));
  const upD = dbars(Array.from({ length: 260 }, (_, j) => 100 + j));
  const dnD = dbars(Array.from({ length: 260 }, (_, j) => 400 - j));
  const mixD = dbars([...Array.from({ length: 250 }, (_, j) => 100 + j), 200]);
  const ru = CY.regimeSeries(upD);
  same("5. 장세: 오름 → 강세 · 내림 → 약세 · 급락해 종가만 EMA200 아래 → 전환", [ru[259], CY.regimeSeries(dnD)[259], CY.regimeSeries(mixD)[250]], ["bull", "bear", "turn"]);
  same("5. 일봉 199개면 모름(null) · 200개면 판정", [CY.regimeSeries(upD.slice(0, 199))[198], CY.regimeSeries(upD.slice(0, 200))[199]], [null, "bull"]);
  {
    const intr = [{ t: 259 * D + 23 * 3600 + 2700 }, { t: 260 * D }];
    check("5. 분봉은 오늘 일봉 안 씀: 23:45 봉 → 전날(258) · 다음 날 00:00 봉 → 259", Array.from(CY.dailyIdx(intr, upD)), [258, 259]);
    check("5. 일봉 차트는 봉 i에 i−1 일봉 · regimeAt도 같은 값", [...Array.from(CY.dailyIdx(upD.slice(0, 3), upD, (t) => t)), CY.regimeAt(259 * D + 3600, upD, ru).j, CY.regimeAt(259 * D + 3600, upD, ru).count], [-1, 0, 1, 258, 259]);
  }

  // 6. runCycle (① 100 · ② 99 · ③ 98 · 손절 96.5 · 익절 평단 + 0.5, ATR 1)
  const rc = (rows, side = 1, opt = {}) => {
    const mir = (r) => (side > 0 ? r : [200 - r[0], 200 - r[2], 200 - r[1], 200 - r[3]]);
    const bars = [{ t: 0, o: 100, h: 100, l: 100, c: 100 }, ...rows.map((r, k) => mir(r)).map((r, k) => ({ t: (k + 1) * 900, o: r[0], h: r[1], l: r[2], c: r[3] }))];
    const plan = CY.cyclePlan(bars, { i: 0, side }, [1], opt);
    return CY.runCycle(bars, plan);
  };
  const A = [[100, 100.6, 98.9, 99.5], [99.5, 100.1, 99.2, 100]];
  const ra = rc(A);
  check("6. ② 찬 봉은 익절(100.5)에 닿아도 안 셈 → 다음 봉 평단 99.5 + 0.5 = 100에서 익절, 결과 0 + 1 = +1 ATR", [ra.res, ra.why === "tp" ? 1 : 0, ra.end, ra.stage], [1, 1, 2, 2]);
  const rb = rc([[99, 99.2, 97.9, 98.5], [98.5, 99.6, 96.4, 97]]);
  check("6. 같은 봉에 손절·익절 다 닿으면 손절: 세 칸 (−3.5 −2.5 −1.5) = −7.5", [rb.res, rb.why === "sl" ? 1 : 0, rb.stage], [-7.5, 1, 3]);
  const rt = rc([[100, 100.3, 99.5, 100.2], [100.2, 100.4, 99.6, 99.8], [99.8, 100.2, 99.3, 100.1]], 1, { hold: 3 });
  check("6. 시간 정리: hold봉째 종가 (100.1 → +0.1)", [rt.res, rt.why === "time" ? 1 : 0, rt.end], [0.1, 1, 3], 1e-9);
  const rs = rc(A, -1);
  check("6. 숏 대칭 (가격을 뒤집은 봉 → 같은 +1 ATR)", [rs.res, rs.why === "tp" ? 1 : 0, rs.stage], [1, 1, 2], 1e-9);
  const rp = rc([A[0]]);
  check("6. 끝 안 남 = 진행 중 (결과 없음 · 찬 칸 2 · 평단 99.5 · 익절 100)", [rp.res, rp.end, rp.stage, rp.avg, rp.tp], [null, null, 2, 99.5, 100]);
  {
    // busy: 같은 종류는 앞 계획이 끝난 봉까지 안 셈
    const bars = flat(10);
    const sigs = [{ i: 1, kind: "inL", side: 1 }, { i: 2, kind: "inL", side: 1 }, { i: 2, kind: "inS", side: -1 }];
    const pl = CY.cyclePlans(bars, sigs, ones(10, 1), { opt: { hold: 3 } });
    same("6. 같은 종류는 앞 계획이 끝날 때까지 안 셈 (다른 종류는 셈)", pl.map((x) => `${x.sig.kind}@${x.sig.i}`), ["inL@1", "inS@2"]);
    check("6. 성적: 끝난 것만 · 평균 · 이김 % · −3 ATR 아래", Object.values(CY.cycleStats([ra, rb, rt, rp])).map((x) => +x.toFixed(4)), [3, -2.1333, 66.6667, 1]);
  }

  // 7. stateOf 표 전부
  {
    const regs = ["bull", "bear", "turn", null];
    const row = (kind, mode) => regs.map((r) => CY.stateOf(kind, r, mode)).join(",");
    same("7. 자동: 롱 진입·눌림 롱 = 강세 켜짐 · 약세 흐리게 · 전환·모름 켜짐", [row("inL", "auto"), row("pull", "auto")], ["on,dim,on,on", "on,dim,on,on"]);
    same("7. 자동: 숏 진입 = 늘 켜짐 · 반등 숏 = 강세 흐리게 · 약세 켜짐 · 전환·모름 켜짐", [row("inS", "auto"), row("pop", "auto")], ["on,on,on,on", "dim,on,on,on"]);
    same("7. 늘 켜기 = 모두 켜짐 · 끄기 = 안 그림 · 준비 = 늘 표시", [...["inL", "inS", "pull", "pop"].map((k) => row(k, "on")), row("inL", "off"), row("prepL", "auto"), row("prepS", "on"), row("prepS", "off")], [...ones(4, "on,on,on,on"), "off,off,off,off", "show,show,show,show", "show,show,show,show", "off,off,off,off"]);
  }

  // 8. 큰 표시
  {
    const bigAt = (i0, rsiV, vx, r24, side = 1, lowOk = true) => {
      const n = 110;
      const bars = flat(n, (i) => {
        if (i === i0) return side > 0 ? { c: 100 + r24, o: 100, l: 90, v: 100 * vx } : { c: 100 + r24, o: 100, h: 110, v: 100 * vx };
        if (!lowOk && i === i0 - 50) return side > 0 ? { l: 89 } : { h: 111 };
        return {};
      });
      const rsi = ones(n, 50);
      rsi[i0] = rsiV;
      const s = CY.findCycleSignals(bars, { atr: ones(n, 1), rsi, vma: ones(n, 100) }).filter((x) => x.kind === (side > 0 ? "prepL" : "prepS"));
      return s.length !== 1 ? -1 : s[0].big ? 1 : 0;
    };
    check("8. 큰 롱 준비: RSI 24.9 · 3배 · −5 · 100봉 최저 → 큰 / RSI 25 · 2.99배 · −4.99 · 더 낮은 봉 있음 · 100번째 봉 전 → 보통 준비", [bigAt(100, 24.9, 3, -5), bigAt(100, 25, 3, -5), bigAt(100, 24.9, 2.99, -5), bigAt(100, 24.9, 3, -4.99), bigAt(100, 24.9, 3, -5, 1, false), bigAt(99, 24.9, 3, -5)], [1, 0, 0, 0, 0, 0]);
    check("8. 큰 숏 준비: RSI 80.1 · 2.5배 · +5 · 100봉 최고 → 큰 / 2.49배 → 보통", [bigAt(100, 80.1, 2.5, 5, -1), bigAt(100, 80.1, 2.49, 5, -1), bigAt(100, 80, 2.5, 5, -1)], [1, 0, 0]);
    const big = all.filter((s) => s.kind === "inL" && s.big);
    check(`8. 큰 준비 뒤 진입은 big 표시를 물려받는다 (합성 봉: 큰 뒤 롱 진입 ${big.length}개)`, big.length > 0 && big.every((s) => all.find((p) => p.i === s.prep && p.kind === "prepL")?.big) ? 1 : 0, 1);
  }

  // 9. 계단 목표선
  {
    const DT = CY.utcDay(T0);
    const T = DT + D;
    const b15 = Array.from({ length: 101 }, (_, k) => {
      const t = DT + k * 900;
      if (t === T) return { t, o: 100, h: 200, l: 95, c: 100 }; // 새 날 첫 봉: 중심에 안 들어감
      return { t, o: 100, h: k === 10 ? 110 : 101, l: k === 20 ? 90 : 99, c: 100 };
    });
    const h1 = Array.from({ length: 31 }, (_, k) => {
      const t = T - 30 * 3600 + k * 3600;
      return t === T ? { t, o: 100, h: 125, l: 75, c: 100 } : { t, o: 100, h: 102.5, l: 97.5, c: 100 }; // T에 시작한 1시간봉(안 끝남)은 안 씀
    });
    const st = CY.stairLevels(b15, h1);
    const d1 = st[0];
    check("9. 계단: 그날 첫 봉(T)부터 · 중심 = 앞 24시간 (110 + 90) / 2 · u = 끝난 1시간봉 ATR 5 ÷ 5 · +5 = 105 · −34 = 66", [st.length, d1?.from, d1?.center, d1?.u, d1?.lines.find((x) => x.k === 5)?.price, d1?.lines.find((x) => x.k === -34)?.price, d1?.to ?? "끝"].map((x) => (x === "끝" ? -1 : x)), [1, 96, 100, 1, 105, 66, -1]);
    check("9. 계단: 1시간봉이 없으면 안 그림", CY.stairLevels(b15, null).length, 0);
  }

  // 10. 찍은 캔들
  {
    const up = CY.pickLevels({ o: 100, c: 110, h: 112, l: 98 });
    const dn = CY.pickLevels({ o: 110, c: 100, h: 112, l: 98 });
    check("10. 찍은 캔들: 양봉은 아래로 고가 − 14 · 28 · 42 · 64.75 / 음봉은 위로 저가 + …", [up.dir === "down" ? 1 : 0, ...up.levels, dn.dir === "up" ? 1 : 0, ...dn.levels], [1, 98, 84, 70, 47.25, 1, 112, 126, 140, 162.75], 1e-9);
    check("10. 찍은 캔들: 길이 0이면 없음", CY.pickLevels({ o: 100, c: 100, h: 100, l: 100 }) == null ? 1 : 0, 1);
  }

  // 11. cycleState (🔎)
  {
    const daily = dbars(Array.from({ length: 300 }, (_, j) => 100 + j), CY.utcDay(T0) - 300 * D); // 15분봉 앞의 300일 오름 → 강세
    const n = B.length;
    const now = B[n - 1].t + 900; // 마지막 봉도 끝남
    const K4 = ["inL", "inS", "prepL", "prepS"];
    const tail = B.slice(-499);
    const cs = cycleState(tail, daily, { span: 900, kinds: K4, within: 300, now });
    const chart = CY.cycleSignalsFor(B).sigs.filter((s) => K4.includes(s.kind) && n - 1 - s.i < 300);
    const key = (s) => `${s.kind}@${s.t}`;
    const eq11 = cs && cs.sigs.map(key).sort().join() === chart.map(key).sort().join();
    check(`11. 같은 봉에서 차트 신호(1000봉) = 검색 신호(끝 499봉) (${chart.length}개: ${chart.map((s) => s.kind).join(" ")})`, [eq11 ? 1 : 0, chart.length > 0 ? 1 : 0, cs?.regime === "bull" ? 1 : 0], [1, 1, 1]);
    // 마지막 롱 진입이 끝에서 둘째 봉이 되게 자르고, 마지막 봉은 만드는 중
    const e = chart.filter((s) => s.kind === "inL").pop();
    const cut = B.slice(e.i + 2 - 499, e.i + 2);
    const lastT = cut[cut.length - 1].t;
    const forming = cycleState(cut, daily, { span: 900, kinds: K4, within: 1, now: lastT + 100 });
    const closed = cycleState(cut, daily, { span: 900, kinds: K4, within: 1, now: lastT + 900 });
    const closed2 = cycleState(cut, daily, { span: 900, kinds: K4, within: 2, now: lastT + 900 });
    check("11. ck = 끝난 봉만: 마지막 봉이 만드는 중이면 그 앞 봉이 '방금 끝난 봉' (within 1에 걸림) · 끝났으면 1봉 전 (within 2부터)", [forming.ck, forming.sigs.some((s) => s.kind === "inL" && s.ago === 0) ? 1 : 0, closed.ck, closed.sigs.some((s) => s.kind === "inL") ? 1 : 0, closed2.sigs.some((s) => s.kind === "inL" && s.ago === 1) ? 1 : 0], [497, 1, 498, 0, 1]);
    const only = cycleState(cut, daily, { span: 900, kinds: ["prepL"], within: 499, now: lastT + 100 });
    check("11. kinds: 롱 준비만 고르면 준비만 (계획 없음 · 진입이 떴나만)", [only.sigs.length > 0 && only.sigs.every((s) => s.kind === "prepL") ? 1 : 0, only.sigs.every((s) => s.stop == null) ? 1 : 0, only.sigs.some((s) => s.entered != null) ? 1 : 0], [1, 1, 1]);
    const ent = forming.sigs.find((s) => s.kind === "inL");
    check("11. 진입 상태: 계획 붙음 (손절 = ① − 3.5 ATR 쪽 · 찬 칸 ≥ 1)", [ent.stop < ent.e0 ? 1 : 0, ent.stage >= 1 ? 1 : 0, ent.adds.length], [1, 1, 2]);
    const want = (w, d = daily) => {
      const r = cycleState(cut, d, { span: 900, kinds: K4, within: 1, want: w, now: lastT + 100 });
      return `${r.hit ? 1 : 0}${r.out ? 1 : 0}`;
    };
    same("11. 장세 거르기: 강세 일봉에서 강세만 = 걸림 · 약세만 = 뺌(out) · 전환만 = 뺌 · 일봉 199개(모름)는 전환에 들어감", [want("bull"), want("bear"), want("turn"), want("turn", daily.slice(0, 199)), want("all")], ["10", "01", "01", "10", "10"]);
    check("11. 봉 100개 미만이면 null", cycleState(B.slice(0, 99), daily, { span: 900, now }) == null ? 1 : 0, 1);
    const m = cycleMerge({ "15m": forming, "4h": null });
    check(`11. 여러 봉 합치기 · 조건 글자 (${cycText({ cycTfs: ["15m"], cycKinds: ["inL", "inS"], cycWithin: 3, cycRegime: "bull" })})`, [m.hit ? 1 : 0, m.sigs.every((s) => s.tf === "15m") ? 1 : 0, cycText({ cycTfs: ["15m"], cycKinds: ["inL", "inS"], cycWithin: 3, cycRegime: "bull" }) === "15분봉 · 🔁 순환매 롱 진입·숏 진입 · 최근 3봉 안 · 강세만" ? 1 : 0], [1, 1, 1]);
  }

  // 지표 · 설명 · 일지 이름표
  {
    const { INDICATORS: IND, ORDER: ORD } = await import("../indicators/index.js");
    const { GUIDE_ORDER } = await import("../indicators/guides.js");
    const { EXPLAIN: EXP } = await import("../indicators/explain.js");
    const P = (k) => IND.cycleset?.params.find((x) => x.key === k);
    check("순환매 세트 지표: 가격 창 · 매매 방식 지표에서 완브로 바로 뒤 · 설명 있음 · 신호 넷 기본 자동", [IND.cycleset?.pane === "price" ? 1 : 0, GUIDE_ORDER.indexOf("cycleset") === GUIDE_ORDER.indexOf("wanbro") + 1 ? 1 : 0, ORD.includes("cycleset") ? 1 : 0, EXP.cycleset?.name === "순환매 세트" ? 1 : 0, ...["m_inL", "m_inS", "m_pull", "m_pop"].map((k) => (P(k)?.def === "auto" ? 1 : 0))], [1, 1, 1, 1, 1, 1, 1, 1]);
    check("순환매 세트 3분할 기본값 = 채점한 값 (1 · 2 · 3.5 · 0.5 · 100)", ["add1", "add2", "sl", "tp", "hold"].map((k) => P(k)?.def), [1, 2, 3.5, 0.5, 100]);
    const J = await import("../trade/journal.js");
    const tl = [{ sym: "a", side: 1, tag: "순) 롱 진입" }, { sym: "a", side: -1, tag: "순) 숏 진입" }, { sym: "a", side: 1, tag: "워) 급변 끝" }, { sym: "a", side: 1 }];
    check("일지 거르기: 순) 순환매만 = 2개 · 숏만 + 순) = 1개", [J.filterTrades(tl, { tag: "순)" }).length, J.filterTrades(tl, { tag: "순)", side: -1 }).length, J.filterTrades(tl, {}).length], [2, 1, 4]);
    // 0.61.1 표 바꾸기: 표를 주는 지표가 여럿이면 ⇄로 고른 것 (칸마다 cc.panel_pick), 고른 것이 없으면 첫 번째
    const { panelPick } = await import("../ui/cell.js");
    const ids = ["nanyotti", "cycleset"];
    check("오른쪽 위 표 고르기: 안 고름 · 순환매 · 나뇨띠 · 꺼진 지표 · 표 하나", [panelPick(ids, undefined), panelPick(ids, "cycleset"), panelPick(ids, "nanyotti"), panelPick(ids, "wanbro"), panelPick(["cycleset"], "nanyotti")], [0, 1, 0, 0, 0]);
    const cellTxt = await (await fetch("../ui/cell.js")).text();
    check("표 바꾸기 단추: pointerdown으로 (라이브 봉마다 다시 그려도 눌림) · 칸에 기억", [/span\.ip-swap[\s\S]{0,400}onpointerdown/.test(cellTxt) ? 1 : 0, cellTxt.includes("cc.panel_pick = next.id") ? 1 : 0], [1, 1]);
  }
}

// ── 거가중 순환매 (0.63.0): 회의 메모 2026-12-13 거가중 순환매 §1~§3. 판 진행은 채점 score2.py run2를 옮긴 것 (판 단위 대조는 tools/research/2026-12-vwma-rotation/match.html) ──
section("거가중 순환매 (0.63.0)");
{
  const VR = await import("../indicators/vwrot.js");
  const CY = await import("../indicators/cycle.js");
  const H4 = 14400;
  const L = { s: 2, R: [2, 2.5, 3, 3.5, 4], TB: 6, TX: 8, T5: 4 };
  const bar = (j, o, h, l, c) => ({ t: j * H4, o, h, l, c, v: 1 });
  // 손으로 푼 예 (숏, 앵커 = 시작 봉 VWMA 100,000): 칸 102,000 · 102,500 · 103,000 · 103,500 · 104,000, 대응 106,000, 끝내기 108,000
  const S0 = [bar(0, 101500, 102100, 101400, 102000), bar(1, 102200, 104000, 102100, 103900), bar(2, 104000, 106500, 103900, 106000), bar(3, 105500, 105600, 104700, 104900)];
  const vwS = [100000, 100500, 100800, 101000, 101000];
  const tpBars = [...S0, bar(4, 104000, 104100, 99000, 99500)];
  const r1 = VR.runRound(tpBars, vwS, 0, -1, L);
  check("손으로 푼 예 ① 가격: 칸 5개 · 대응 · 끝내기 = 앵커 100,000 × (1 + x/100)", [...r1.P, r1.PB, r1.PX], [102000, 102500, 103000, 103500, 104000, 106000, 108000], 1e-6);
  check("손으로 푼 예 ①: 시작 봉 1칸 → 다음 봉 4칸 (평단 103,000) → 대응 5개 (새 평단 104,500, 빼기 104,800) → 빼기 (확정 −1,500) → 익절 VWMA[3] 101,000 → 확정 +16,000", [r1.fills.length, r1.trims.length, r1.trims[0]?.px, r1.why === "tp" ? 1 : 0, r1.end, r1.endPx, r1.real, r1.q], [6, 1, 104800, 1, 4, 101000, 16000, 0], 1e-6);
  check("손으로 푼 예 ①: 수수료 전 +16,000 ÷ (10 × 102,000) · 수수료 445.4 (1칸 시장가 0.05 %, 나머지 지정가 0.02 %) · 가장 크게 물림 −20,239.6", [r1.gross, r1.fees, r1.net, r1.mae], [(16000 / 1020000) * 100, 445.4, ((16000 - 445.4) / 1020000) * 100, (-20239.6 / 1020000) * 100], 1e-6);
  const at3 = VR.roundAt(tpBars, vwS, { i: 0, d: -1, L, rule: {}, run: r1, upto: 4 }, 3);
  check("봉 3까지만 보면: 진행 중 · 남은 5개 · 평단 104,500 · 확정 −1,500 · 진짜 본절 104,200 (= 평단 − 방향 × 확정 ÷ 수량)", [at3.end, at3.q, at3.avg, at3.real, VR.trueBreakeven(at3)], [null, 5, 104500, -1500, 104200], 1e-6);
  const r2 = VR.runRound([...S0, bar(4, 105000, 108500, 104900, 108200)], vwS, 0, -1, L);
  check("손으로 푼 예 ②: 빼고 나서 106,000에 다시 넣음 (평단 105,250) → 같은 봉 108,000 끝내기 → 확정 −29,000", [r2.adds, r2.why === "exit" ? 1 : 0, r2.endPx, r2.real], [2, 1, 108000, -29000], 1e-6);
  const r3 = VR.runRound(S0.slice(0, 3), vwS, 0, -1, L, { reserve: false, pull: true });
  check("손으로 푼 예 ③ (역추세 · 전환 조심 규칙): 대응 없음 · 끝내기 = 대응 자리 106,000 → 5개 평단 103,000 → 확정 −15,000", [r3.adds, r3.PX, r3.why === "exit" ? 1 : 0, r3.real], [0, 106000, 1, -15000], 1e-6);
  const r4 = VR.runRound([bar(0, 98500, 98600, 97900, 98000), bar(1, 97200, 100500, 96900, 97500), bar(2, 98000, 99000, 97800, 98800)], [100000, 98500, 98500], 0, 1, L);
  check("롱: 시가 97,200이 ② 자리(97,500)를 넘어 열리면 시가 · ③ 97,000 · 그 봉은 VWMA를 넘어도 익절 안 함 · 다음 봉 VWMA[1] 98,500에 익절 (+3,300)", [...r4.fills.map((f) => f.px), r4.end, r4.endPx, r4.real], [98000, 97200, 97000, 2, 98500, 3300], 1e-6);
  const r5 = VR.runRound([bar(0, 102000, 103200, 101900, 103100)], vwS, 0, -1, L);
  check("시작 봉 종가가 이미 넘은 칸도 같이 (103,100 → ①②③) · 끝 봉이 없으면 진행 중", [r5.base, r5.q, r5.end], [3, 3, null]);
  const tl = [bar(0, 98500, 98600, 97900, 98000), ...Array.from({ length: 181 }, (_, j) => bar(j + 1, 98000, 98100, 97900, 98050))];
  const r6 = VR.runRound(tl, new Array(182).fill(100000), 0, 1, L);
  check("시간: 4시간봉 180개(30일)가 지나면 그 봉 종가에 정리", [r6.why === "time" ? 1 : 0, r6.end, r6.endPx], [1, 180, 98050]);

  // 사다리 · 분위수
  const rk = { 0.6: 3, 0.7: 4, 0.8: 5, 0.95: 9, 0.99: 12 };
  const l8 = VR.ladderAt(rk, 0.8);
  check("사다리: 상위 20 % 시작 → 5 · 6 · 7 · 8 · 9 / 대응 12 · 끝내기 12 + (12 − 9) = 15", [...l8.R, l8.TB, l8.TX], [5, 6, 7, 8, 9, 12, 15]);
  check("사다리: 상위 30 % 시작 → 4 · 5.25 · 6.5 · 7.75 · 9 · 상위 5 % ≥ 1 %이거나 시작 ≥ 5 %면 없음", [...VR.ladderAt(rk, 0.7).R, VR.ladderAt({ ...rk, 0.99: 9 }, 0.8), VR.ladderAt({ ...rk, 0.8: 9 }, 0.8)], [4, 5.25, 6.5, 7.75, 9, null, null]);
  check("분위수 = 정렬[ceil(q × m) − 1] · 상위 몇 % = 더 큰 값의 몫", [VR.quantile([1, 2, 3, 4], 0.8), VR.quantile([1, 2, 3, 4, 5], 0.6), VR.upperPct([1, 2, 3, 4, 5], 3.5), VR.upperPct([1, 2, 3, 4, 5], 5), VR.upperPct([1, 2, 3, 4, 5], 0)], [4, 3, 40, 0, 100]);
  check("판 종류: 강세 롱 · 약세 숏 = 추세 / 강세 숏 · 약세 롱 = 역추세 / 전환 · 모름 = 전환", ["bull:1", "bear:-1", "bull:-1", "bear:1", "turn:1", "null:-1"].map((s) => VR.kindOf(s.split(":")[0] === "null" ? null : s.split(":")[0], +s.split(":")[1])).map((k) => ["trend", "counter", "turn"].indexOf(k)), [0, 0, 1, 1, 2, 2]);

  // 1년 칸: 시간으로 [t − 1년, t) 창의 |이격|만 (빈 이격이 있거나 첫 이격이 1년 안이면 없음) = 직접 줄 세운 값과 같다
  const rnd = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  {
    const r = rnd(11);
    const yr = 60 * H4;
    const tb = Array.from({ length: 400 }, (_, i) => ({ t: (i + (i > 200 ? 7 : 0)) * H4 }));
    const gg = tb.map((_, i) => (i < 5 || i === 100 ? null : (r() - 0.5) * 20));
    const ranks = VR.yearRanks(tb, gg, { year: yr });
    let bad = 0;
    let some = 0;
    for (let i = 0; i < tb.length; i++) {
      const from = tb[i].t - yr;
      const ks = [];
      for (let k = 0; k < i; k++) if (tb[k].t >= from) ks.push(k);
      const full = tb[5].t <= from && i > 5 && ks.every((k) => gg[k] != null) && ks.length;
      const w = full ? ks.map((k) => Math.abs(gg[k])).sort((a, b) => a - b) : null;
      const want = w ? VR.VR_QS.map((q) => w[Math.ceil(q * w.length) - 1]).concat(w.length) : null;
      const got = ranks[i] ? VR.VR_QS.map((q) => ranks[i][q]).concat(ranks[i].m) : null;
      if (got) some++;
      if (JSON.stringify(got) !== JSON.stringify(want)) bad++;
    }
    check("1년 칸 = 직접 줄 세운 값 (400봉 · 시간 구멍 · 빈 이격 하나) · 첫 칸은 첫 이격 + 1년 뒤(65번 봉) · 빈 이격이 창에 있으면 없음", [bad, ranks.findIndex(Boolean), ranks[150], ranks[161] ? 1 : 0, some > 200 ? 1 : 0], [0, 65, null, 1, 1]);
    const w5 = VR.yearWindow(tb, gg, 300, yr);
    check("짚은 봉의 1년 창 (지금 이격 순위용) = 1년 칸의 창", [w5.length, VR.quantile(w5, 0.8)], [ranks[300].m, ranks[300][0.8]]);
  }

  // 0.65.0 짧은 기록 (회의 메모 2026-12-14 순환매짧은기록 §2): min을 주면 1년이 안 찬 봉도 첫 이격 봉부터 그 앞까지로 (min개 이상).
  // 1년이 찬 봉은 min 없을 때와 한 글자도 같다 (= 1년치가 있는 BTC는 0.63.0 그대로)
  {
    const r = rnd(31);
    const yr = 150 * H4;
    const tb = Array.from({ length: 400 }, (_, i) => ({ t: i * H4 }));
    const gg = tb.map((_, i) => (i < 20 || i === 300 ? null : (r() - 0.5) * 20));
    const base = VR.yearRanks(tb, gg, { year: yr });
    const sh = VR.yearRanks(tb, gg, { year: yr, min: 50 });
    let bad = 0;
    let same = 1;
    let shorts = 0;
    for (let i = 0; i < tb.length; i++) {
      if (base[i]) {
        if (JSON.stringify(base[i]) !== JSON.stringify(sh[i])) same = 0;
        continue;
      }
      const ks = [];
      for (let k = 20; k < i; k++) ks.push(k);
      const ok = !(tb[20].t <= tb[i].t - yr) && ks.length >= 50 && ks.every((k) => gg[k] != null);
      const w = ok ? ks.map((k) => Math.abs(gg[k])).sort((a, b) => a - b) : null;
      const want = w ? VR.VR_QS.map((q) => w[Math.ceil(q * w.length) - 1]).concat(w.length, 1) : null;
      const got = sh[i] ? VR.VR_QS.map((q) => sh[i][q]).concat(sh[i].m, sh[i].short ? 1 : 0) : null;
      if (got) shorts++;
      if (JSON.stringify(got) !== JSON.stringify(want)) bad++;
    }
    check("짧은 기록 (min 50): 1년이 찬 봉은 min 없을 때와 똑같다 · 안 찬 봉 = 첫 이격 봉(20)부터 직접 줄 세운 값 (short) · 70번 봉부터 · 1년 칸은 그대로 170번부터 · 짧은 칸 100개", [same, bad, sh.findIndex(Boolean), base.findIndex(Boolean), shorts, base.some((x) => x?.short) ? 1 : 0], [1, 0, 70, 170, 100, 0]);
    check("기본 최소 개수 = 이격 100개 (4시간봉 100개)", VR.VR_MIN, 100);
  }

  // 0.65.0 짧은 기록 그리기: 가짜 4시간봉 칸. htfStart = 읽은 4시간봉이 그 종목의 맨 처음부터 (cell.js deepHtf)
  {
    const { INDICATORS: IND, withDefaults: wd } = await import("../indicators/index.js");
    const r = rnd(41);
    const mkH = (n) => {
      let c = 100;
      return Array.from({ length: n }, (_, i) => {
        const o = c;
        c = Math.max(5, c * (1 + (r() - 0.5) * 0.05));
        return { t: i * H4, o, h: Math.max(o, c) * 1.005, l: Math.min(o, c) * 0.995, c, v: 100 + r() * 100 };
      });
    };
    const dOf = (H) => {
      const d = [];
      for (const b of H) {
        const k = Math.floor(b.t / 86400) * 86400;
        if (!d.length || d[d.length - 1].t !== k) d.push({ ...b, t: k });
        else Object.assign(d[d.length - 1], { h: Math.max(d[d.length - 1].h, b.h), l: Math.min(d[d.length - 1].l, b.l), c: b.c });
      }
      return d;
    };
    const mk = () => ({ data: [], setData(d) { this.data = d; }, update(pt) { this.data.push(pt); }, createPriceLine() {}, applyOptions() {} });
    const draw = (H, start) => {
      const D = dOf(H);
      const ctx = { tf: "4h", decimals: 2, replaying: false, replayEnd: null, info: { volume: true }, time: (t) => t, fmt: (v) => (v == null ? "—" : v.toFixed(2)), addLine: mk, attach() {}, setMarkers() {}, htf: (t) => (t === "4h" ? H : t === "1D" ? D : null), htfKeyOf: () => (x) => x, htfStart: () => start };
      const hd = IND.vwrot.make(ctx, wd({ id: "vwrot" }));
      hd.render(H, 0);
      const i = H.length - 1;
      return { pn: hd.panel(i), lg: JSON.stringify(hd.legend(i)), lines: hd.series.map((s) => s.data.filter((x) => x.value != null).length) };
    };
    // 글자 비교 (틀리면 얻은 값을 이름 뒤에 보여 준다)
    const same = (name, got, want) => {
      const ok = JSON.stringify(got) === JSON.stringify(want);
      check(ok ? name : `${name} — 얻음 ${JSON.stringify(got)}`, [ok ? 1 : 0], [1]);
    };
    const H43 = mkH(260); // 43일치 (VWMA 100 → 이격 160개)
    const a = draw(H43, true);
    const gapRow = a.pn?.rows.find((x) => x.label === "지금 이격")?.value ?? "";
    same("짧은 기록 켬 (43일치): 표 '지금 이격 … = 26일 중 상위 n%' · 표 맨 아래 ⚠ 한 줄 · 범례도 'N일 중' · 순위 선이 그려짐", [/= 26일 중 상위/.test(gapRow) ? 1 : 0, a.pn?.warn ?? "", /일 중 상위/.test(a.lg) ? 1 : 0, a.lines[1] > 0 ? 1 : 0], [1, "⚠ 1년치가 없어 26일치로 계산 · 기록이 짧을수록 순위가 덜 믿을 만해요", 1, 1]);
    const b = draw(H43, false);
    same("짧은 기록 꺼짐 (맨 처음부터가 아님 = 몇 년치 종목이 덜 읽힌 때): 0.63.0처럼 안내만 · 경고 줄 없음 · 순위 선 없음", [b.pn?.summary ?? "", b.pn?.warn ?? null, b.lines[1]], ["4시간봉 1년치가 필요해요 (지금 26일)", null, 0]);
    same("짧은 기록인데 이격이 100개보다 적음 (25일치): '4시간봉이 더 필요해요 (지금 25일치 · 약 9일 더)'", draw(mkH(150), true).pn?.summary ?? "", "4시간봉이 더 필요해요 (지금 25일치 · 약 9일 더)");
    same("VWMA도 아직 없음 (8일치): '지금 8일치 · 약 25일 더'", draw(mkH(50), true).pn?.summary ?? "", "4시간봉이 더 필요해요 (지금 8일치 · 약 25일 더)");
  }

  // 미래 안 봄: 판 찾기를 자른 봉으로 다시 해도 그 앞에서 끝난 판은 똑같다
  {
    const r = rnd(23);
    let c = 100;
    const W = Array.from({ length: 2400 }, (_, i) => {
      const o = c;
      c = Math.max(5, c * (1 + (r() - 0.5) * 0.04 + (i % 700 < 350 ? 0.0006 : -0.0006)));
      return { t: i * H4, o, h: Math.max(o, c) * (1 + r() * 0.01), l: Math.min(o, c) * (1 - r() * 0.01), c, v: 100 + r() * 200 };
    });
    const regsOf = (bars) => bars.map((b, i) => (i < 300 ? null : Math.floor(i / 400) % 3 === 0 ? "bull" : Math.floor(i / 400) % 3 === 1 ? "bear" : "turn"));
    const roundsOf = (bars, counter = true) => {
      const { vw, g } = VR.gapSeries(bars);
      const ranks = VR.yearRanks(bars, g, { year: 300 * H4 });
      return VR.findRounds(bars, { vw, g, ranks, regs: regsOf(bars), counter });
    };
    const key = (x) => `${x.i}:${x.d}:${x.kind}:${x.run.end}:${x.run.net.toFixed(9)}`;
    const full = roundsOf(W);
    let same = 1;
    for (const k of [1200, 1700, 2100]) {
      const cut = roundsOf(W.slice(0, k));
      const done = cut.filter((x) => x.run.end != null);
      const open = cut.find((x) => x.run.end == null);
      if (done.map(key).join() !== full.filter((x) => x.run.end != null && x.run.end <= k - 1).map(key).join()) same = 0;
      if (open && !full.some((x) => x.i === open.i && x.d === open.d)) same = 0;
    }
    const kinds = full.map((x) => x.kind);
    let apart = 1;
    for (let j = 1; j < full.length; j++) if (full[j].i <= full[j - 1].run.end) apart = 0;
    const trendOnly = roundsOf(W, false);
    check(`미래 안 봄: 1,200 · 1,700 · 2,100봉으로 잘라도 그 앞에서 끝난 판은 같다 (판 ${full.length}개 · 추세 ${kinds.filter((k) => k === "trend").length} · 역추세 ${kinds.filter((k) => k === "counter").length} · 전환 ${kinds.filter((k) => k === "turn").length})`, [same, full.length > 10 ? 1 : 0, kinds.includes("trend") && kinds.includes("counter") && kinds.includes("turn") ? 1 : 0], [1, 1, 1]);
    check("한 번에 한 판 (끝난 다음 봉부터) · 역추세 · 전환 판은 대응 없음 · 끝내기 = 대응 자리 · 추세만 켜면 역추세 판 없음", [apart, full.filter((x) => x.kind !== "trend").every((x) => x.run.adds === 0 && x.run.PX === x.run.PB) ? 1 : 0, trendOnly.every((x) => x.kind === "trend") && trendOnly.length > 0 ? 1 : 0], [1, 1, 1]);
    const st = VR.roundStats(full);
    check("성적 = 끝난 판만 (평균 · 이김 % · 합계)", [st.n, st.sum], [full.filter((x) => x.run.end != null).length, full.filter((x) => x.run.end != null).reduce((s, x) => s + x.run.net, 0)], 1e-9);
  }

  // 4시간봉 → 차트 봉 (1시간봉): 끝난 4시간봉의 값은 그 안 마지막 차트 봉부터, 그 전은 앞 끝난 4시간봉 값
  {
    const H = [{ t: 0 }, { t: H4 }, { t: 2 * H4 }];
    const ch = Array.from({ length: 10 }, (_, i) => ({ t: i * 3600 }));
    const m = VR.bucketMap(ch, H);
    check("차트 봉 → 4시간봉 번호 · 마지막 차트 봉", [...m.idx, ...m.lastOf], [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 7, 9]);
    check("계단 값 (끝난 4시간봉 2개, 셋째는 만드는 중): 첫 4시간봉 안은 없음 → 10 → 11", VR.stepValues(m, [10, 11, 12], 1), [null, null, null, 10, 10, 10, 10, 11, 11, 11]);
  }

  // 장세 = 순환매 세트와 같은 규칙 (전날까지 끝난 일봉 EMA50 · 200)
  {
    const days = Array.from({ length: 260 }, (_, i) => ({ t: i * 86400, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 1 }));
    const regs = CY.regimeSeries(days);
    const h4 = [{ t: 100 * 86400 }, { t: 250 * 86400 + 3 * H4 }];
    const idx = CY.dailyIdx(h4, days);
    check("장세: 오르는 일봉 → 일봉 200개 전은 모름 · 251번째 날 4시간봉은 전날(250번째) 일봉으로 강세", [...VR.regimeOfBars(regs, idx).map((x) => (x == null ? 0 : x === "bull" ? 1 : 2)), idx[1]], [0, 1, 249]);
  }

  // 지표 · 설명
  {
    const { INDICATORS: IND, ORDER: ORD } = await import("../indicators/index.js");
    const { GUIDE_ORDER } = await import("../indicators/guides.js");
    const { EXPLAIN: EXP } = await import("../indicators/explain.js");
    const P = (k) => IND.vwrot?.params.find((x) => x.key === k);
    check("거가중 순환매 지표: 가격 창 · 순환매 세트 뒤 · 설명 있음 · 기본 상위 20 % · 대응 켬 · 역추세 켬 · 순위 선 켬 · 사다리 선 지금 판만", [IND.vwrot?.pane === "price" ? 1 : 0, GUIDE_ORDER.indexOf("vwrot") === GUIDE_ORDER.indexOf("cycleset") + 1 ? 1 : 0, ORD.includes("vwrot") ? 1 : 0, EXP.vwrot?.name === "거가중 순환매" ? 1 : 0, P("start")?.def === "20" ? 1 : 0, P("reserve")?.def === true ? 1 : 0, P("counter")?.def === true ? 1 : 0, P("ranks")?.def === true ? 1 : 0, P("plan")?.def === "last" ? 1 : 0], [1, 1, 1, 1, 1, 1, 1, 1, 1]);
    const txt = JSON.stringify(EXP.vwrot) + JSON.stringify(IND.vwrot?.params);
    check("설명 · 설정에 성적이 있고 영상 주소는 없음", [/34판 \+0\.28/.test(txt) ? 1 : 0, /youtu|https?:/i.test(txt) ? 1 : 0], [1, 0]);
  }
}

section("일목균형표 (0.64.0)");
{
  const IC = await import("../indicators/ichimoku.js");
  const CB = await import("../indicators/cloudboard.js");
  const B = (t, o, h, l, c) => ({ t: t * 3600, o, h, l, c, v: 1 });
  const same = (name, got, want) => check(name, [JSON.stringify(got) === JSON.stringify(want) ? 1 : 0], [1]);
  // 손으로 푼 선 (짧은 길이: 전환 2 · 기준 3 · 선행 B 4 · 밀기 3 → 2봉 뒤 자리)
  const o = { ...IC.ICHI_DEF, conv: 2, base: 3, spanB: 4, disp: 3, atr: 2, look: 2 };
  const HL = [[10, 8, 9], [12, 9, 11], [11, 7, 8], [14, 10, 13], [13, 11, 12], [15, 12, 14.5], [16, 13, 15.5], [17, 15, 16.8]];
  const hb = HL.map(([h, l, c], i) => B(i, c, h, l, c));
  const L = IC.ichiLines(hb, o);
  check("선 (손으로): 전환 = 2봉 (최고 + 최저) ÷ 2", L.conv, [null, 10, 9.5, 10.5, 12, 13, 14, 15]);
  check("선 (손으로): 기준 = 3봉 · 선행 B 재료 = 4봉", [...L.base, ...L.b], [null, null, 9.5, 10.5, 10.5, 12.5, 13.5, 14.5, null, null, null, 10.5, 10.5, 11, 13, 14]);
  check("선 (손으로): 봉 i 자리 구름 = 봉 i − 2에서 계산한 A · B (트레이딩뷰 offset = 밀기 − 1)", [...L.ca, ...L.cb], [null, null, null, null, 9.5, 10.5, 11.25, 12.75, null, null, null, null, null, 10.5, 10.5, 11]);
  check("미래 구름 2칸 = 마지막 두 봉에서 계산한 A · B", [...L.fa, ...L.fb], [13.75, 14.75, 13, 14]);
  const atr = C.atr(hb, 2);
  const st = IC.stateAt(hb, L, atr, 7, o);
  same("상태 (손으로, 봉 7): 호전 · 구름 위 · 양운 · 후행스팬 위로 열림 (16.8 > 봉 5~6 최고 16, 그 자리 구름 10.5) · 그 자리 캔들 위 · 좁아짐 아님", [st.tk, st.pos, st.color, st.lag, st.lagC, st.narrow, atr[7] < 5], ["up", "above", "yang", "up", "up", false, true]);
  check("상태: 그 자리(i − 2) 구름 A나 B가 없으면 null (봉 5 = A 없음, 봉 6 = B 없음)", [IC.stateAt(hb, L, atr, 5, o) === null ? 1 : 0, IC.stateAt(hb, L, atr, 6, o) === null ? 1 : 0], [1, 1]);

  // 랜덤 봉: 나뇨띠 구름과 같고, 끝부분만 다시 계산해도 같고, 앞 봉만 본다
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rb = [];
  let px = 100;
  for (let i = 0; i < 700; i++) {
    const o0 = px;
    px *= 1 + (rnd() - 0.5) * 0.04;
    rb.push(B(i, o0, Math.max(o0, px) * (1 + rnd() * 0.01), Math.min(o0, px) * (1 - rnd() * 0.01), px));
  }
  const all = IC.ichiAll(rb);
  const cc = CB.ichimokuCloud(rb);
  check("기본 길이 9 · 26 · 52 · 26의 구름 = 나뇨띠 지표 구름 (cloudboard ichimokuCloud)", [...all.L.ca, ...all.L.cb].map((x) => x ?? -1), [...cc.a, ...cc.b].map((x) => x ?? -1), 1e-12);
  const Lt = IC.ichiLines(rb.slice(0, 650));
  const t1 = rb.map((b) => ({ ...b }));
  t1[699] = { ...t1[699], h: t1[699].h * 1.05, c: t1[699].c * 1.03 };
  IC.ichiLinesTail(t1, Lt, 649);
  const full1 = IC.ichiLines(t1);
  check("끝부분만 다시 (봉 50개 늘고 마지막 봉 바뀜) = 처음부터 계산", [...Lt.conv, ...Lt.base, ...Lt.ca, ...Lt.cb, ...Lt.fa, ...Lt.fb].map((x) => x ?? -1), [...full1.conv, ...full1.base, ...full1.ca, ...full1.cb, ...full1.fa, ...full1.fb].map((x) => x ?? -1), 1e-12);
  const cut = 450;
  const part = IC.ichiAll(rb.slice(0, cut));
  same("앞 봉만: 450봉으로 잘라도 그 앞 상태가 같다", part.sts, all.sts.slice(0, cut));
  for (const mode of ["mid", "short"]) {
    const sA = IC.findSignals(all.sts, { mode, upto: cut - 1 });
    const sB = IC.findSignals(part.sts, { mode });
    const rA = sA.map((s) => IC.runTrade(rb, all.L, s.i, s.d, mode, { upto: cut - 1 }));
    const rB = sB.map((s) => IC.runTrade(rb.slice(0, cut), part.L, s.i, s.d, mode));
    same(`앞 봉만 (${mode === "mid" ? "중장기" : "단타"}): 신호 ${sA.length}개와 그때까지의 정리가 같다`, [sA, rA.map((r) => [r.end, r.exits, r.net])], [sB, rB.map((r) => [r.end, r.exits, r.net])]);
  }
  check("랜덤 봉에서 신호가 있다 (중장기 · 단타)", [IC.findSignals(all.sts, { mode: "mid" }).length > 3 ? 1 : 0, IC.findSignals(all.sts, { mode: "short" }).length > 10 ? 1 : 0], [1, 1]);

  // 신호: 이 봉에서 처음 함께 성립 (앞 봉 상태 없음도 '아님')
  {
    const up = { tk: "up", pos: "above", lag: "up", lagC: "wall" };
    const dn = { tk: "down", pos: "below", lag: "down", lagC: "down" };
    const sts = [null, up, up, { ...up, tk: "flat" }, up, dn, { ...dn, pos: "in" }, { ...up, lagC: "up" }];
    same("중장기 신호: 봉 1 (앞 봉 없음) · 4 (앞 봉 붙음) · 7 (앞 봉 구름 안) 롱 · 5 숏", IC.findSignals(sts, { mode: "mid" }).map((s) => [s.i, s.d]), [[1, 1], [4, 1], [5, -1], [7, 1]]);
    same("단타 신호: 호전 + 후행 > 그 자리 고가 / 역전 + 후행 < 그 자리 저가", IC.findSignals(sts, { mode: "short" }).map((s) => [s.i, s.d]), [[5, -1], [7, 1]]);
    same("비교 (B) 그냥 추세대로: 중장기 = 구름 위로 올라선 첫 봉", IC.findSignals(sts, { mode: "mid", cond: IC.trendCondOf, sides: [1] }).map((s) => s.i), [1, 7]);
    same("방식 자동: 1시간봉 이상 중장기 · 미만 단타", [IC.modeOf("auto", 3600), IC.modeOf("auto", 900), IC.modeOf("auto", 86400), IC.modeOf("short", 14400)], ["mid", "short", "mid", "short"]);
  }

  // 정리 (손으로): 선은 직접 넣는다
  {
    const E = [B(0, 99, 100.5, 98.5, 100), B(1, 100, 103, 99.5, 102), B(2, 102, 108, 101.8, 102.5), B(3, 102, 102.2, 99, 100), B(4, 100, 101, 97, 97.5), B(5, 97.5, 98, 95, 96)];
    const LL = { conv: [95, 97, 99, 101, 103, 104], base: [90, 92, 94, 95, 96, 97] };
    const r = IC.runTrade(E, LL, 0, 1, "mid");
    same("중장기 롱: 봉 2 윗꼬리 1/3 (102.5) → 봉 3 전환선 아래 마감 1/3 (100) → 봉 5 기준선 아래 마감 나머지 (96)", r.exits.map((x) => [x.j, +x.w.toFixed(6), x.px, x.why]), [[2, 0.333333, 102.5, "윗꼬리"], [3, 0.333333, 100, "전환선"], [5, 0.333333, 96, "기준선"]]);
    check("중장기 롱: 수수료 전 −0.5 % · 수수료 0.05 % × (1 + 1.025/3 + 1/3 + 0.96/3) → −0.59975 %", [r.end, r.gross, r.net], [5, -0.5, -0.59975], 1e-9);
    const E2 = E.map((b) => ({ ...b }));
    E2[2] = B(2, 102, 103, 101.5, 102.8);
    E2[3] = B(3, 103, 103.2, 99, 99.5);
    const r2 = IC.runTrade(E2, LL, 0, 1, "mid");
    same("한 봉에 둘: 장악형 음봉 + 전환선 아래 마감 → 2/3를 그 종가에", r2.exits.map((x) => [x.j, +x.w.toFixed(6), x.px, x.why]), [[3, 0.666667, 99.5, "장악형 음봉 · 전환선"], [5, 0.333333, 96, "기준선"]]);
    const r3 = IC.runTrade(E, LL, 0, 1, "short");
    check("단타 롱: 전환선 아래 첫 마감(봉 3)에 전부 · −0.1 % (수수료만)", [r3.exits.length, r3.end, r3.exits[0].px, r3.net], [1, 3, 100, -0.1], 1e-9);
    const r4 = IC.runTrade(E, LL, 0, 1, "mid", { upto: 3 });
    check("봉 3까지만 보면 진행 중 (end null) · 남은 1/3", [r4.end === null ? 1 : 0, r4.left], [1, 1 / 3], 1e-9);
    const M = (b) => ({ t: b.t, o: 200 - b.o, h: 200 - b.l, l: 200 - b.h, c: 200 - b.c, v: 1 });
    const rs = IC.runTrade(E.map(M), { conv: LL.conv.map((x) => 200 - x), base: LL.base.map((x) => 200 - x) }, 0, -1, "mid");
    same("숏은 거울: 아랫꼬리 · 전환선 위 마감 · 기준선 위 마감, 수익 % 같음", [rs.exits.map((x) => [x.j, x.why]), +rs.gross.toFixed(9)], [[[2, "아랫꼬리"], [3, "전환선"], [5, "기준선"]], -0.5]);
    same("경고 캔들: 도지 (몸통 ≤ 봉 길이 10 %)", IC.warnCandle([B(0, 100, 105, 95, 100.5)], 0, 1), "도지");
  }

  // N파 목표 (표시만): 저점 2 (10) → 고점 5 (20) → 저점 8 (14) → 14 + 10 = 24
  {
    const NH = [[15, 13], [14, 12], [13, 10], [14, 11], [17, 12], [20, 16], [18, 15], [17, 15.5], [16, 14], [16.5, 14.5], [17, 15], [18, 16]];
    const nb = NH.map(([h, l], i) => B(i, l, h, l, h));
    const nw = IC.nWave(nb, 11, 1);
    same("N파 롱: 저점 → 고점 → 저점 = [2, 5, 8], 목표 24", [nw?.pts, nw?.target], [[2, 5, 8], 24]);
    const nwS = IC.nWave(nb.map((b) => ({ ...b, h: 100 - b.l, l: 100 - b.h })), 11, -1);
    same("N파 숏 (거울): 목표 76", [nwS?.pts, nwS?.target], [[2, 5, 8], 76]);
    same("확정 안 된 피벗(오른쪽 2봉 전)은 안 씀: 봉 9에서는 롱 목표 없음", IC.nWave(nb, 9, 1), null);
  }

  // 지표 · 설명 · 채점 결과
  {
    const { INDICATORS: IND, ORDER: ORD } = await import("../indicators/index.js");
    const { GUIDE_ORDER, ICHI_PASS } = await import("../indicators/guides.js");
    const { EXPLAIN: EXP } = await import("../indicators/explain.js");
    const P = (k) => IND.ichimoku?.params.find((x) => x.key === k);
    same("일목균형표 지표: 가격 창 · 거가중 순환매 뒤 · 설명 있음 · 선 6개 기본 켜짐 · 길이 9 · 26 · 52 · 26 · 신호 자동 · N파 꺼짐 · 표 켜짐", [IND.ichimoku?.pane === "price" ? 1 : 0, GUIDE_ORDER.indexOf("ichimoku") === GUIDE_ORDER.indexOf("vwrot") + 1 ? 1 : 0, ORD.includes("ichimoku") ? 1 : 0, EXP.ichimoku?.name === "일목균형표" ? 1 : 0, ["l_conv", "l_base", "l_a", "l_b", "l_lag", "l_cloud"].every((k) => P(k)?.def === true) ? 1 : 0, ["conv", "base", "spanB", "disp"].map((k) => P(k)?.def).join(), P("sig")?.def, P("s_long")?.def, P("nwave")?.def === false ? 1 : 0, P("table")?.def === true ? 1 : 0].map(String), ["1", "1", "1", "1", "1", "9,26,52,26", "auto", "auto", "1", "1"]);
    same("채점 결과 (자동에서 켜짐): 4시간봉 중장기 롱만 합격", Object.keys(ICHI_PASS).filter((k) => ICHI_PASS[k]), ["4h|mid|1"]);
    const txt = JSON.stringify(EXP.ichimoku) + JSON.stringify(IND.ichimoku?.params);
    check("설명에 성적이 있고 영상 주소는 없음", [/377판/.test(txt) ? 1 : 0, /youtu|https?:/i.test(txt) ? 1 : 0], [1, 0]);
  }
}

// ── 코너스 신호 (2026-12-17): 일봉 추세 + 이틀쯤 세게 되돌린 날 · 3번 나눠 들어가기 · 손절 · 익절 ──
section("코너스 신호 — 계산 · 지표");
{
  const CN = await import("../indicators/connors.js");
  const D = 86400;
  const same = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b) ? 1 : 0, 1);
  const B = (i, o, h, l, c) => ({ t: i * D, o, h, l, c, v: 1 });

  // 채점 코드(파이썬 split3.py)와 같은 셈: 같은 가짜 봉 3,000개 (tools/research/2026-12-swing10/app_check.py)
  const fake = (n = 3000, seed = 7) => {
    let x = seed;
    const u = () => (x = (x * 48271) % 2147483647) / 2147483647;
    const out = [];
    let p = 100;
    for (let i = 0; i < n; i++) {
      const o = p * (1 + (u() - 0.5) * 0.01);
      const c = o * (1 + (u() - 0.5) * 0.08 + (Math.floor(i / 200) % 2 === 0 ? 0.004 : -0.004));
      const h = Math.max(o, c) * (1 + u() * 0.02);
      const l = Math.min(o, c) * (1 - u() * 0.02);
      out.push(B(i, o, h, l, c));
      p = c;
    }
    return out;
  };
  const fb = fake();
  const S = CN.series(fb);
  const sum = (steps, hold) => {
    const a = CN.findTrades(fb, S.sig, { steps, hold }).filter((r) => r.j + hold <= fb.length);
    const add = (g) => a.reduce((s, r) => s + g(r), 0);
    return [a.length, a.filter((r) => r.d > 0).length, +add((r) => r.gross).toFixed(5), +add((r) => r.q).toFixed(5), add((r) => r.end), a.slice(0, 3).map((r) => r.i).join()];
  };
  same("채점 코드와 같은 셈: 3번 나눠서 · 12일 (판 77 · 합 79.47379)", sum(CN.CN_DEF.steps, 12), [77, 34, 79.47379, 61.33333, 119675, "75,94,109"]);
  same("채점 코드와 같은 셈: 한 번에 · 12일", sum(CN.CN_ONE, 12), [77, 34, 135.45842, 77, 119675, "75,94,109"]);
  same("채점 코드와 같은 셈: 3번 나눠서 · 주식 8일", sum(CN.CN_DEF.steps, 8), [86, 40, 96.33319, 65.33333, 133818, "75,94,109"]);
  same("채점 코드와 같은 셈: 한 번에 · 주식 8일", sum(CN.CN_ONE, 8), [86, 40, 160.76499, 86, 133818, "75,94,109"]);
  same("미래 금지: 봉을 앞에서 자른 것 = 전체에서 그때까지의 신호 · 50일선", [300, 777, 1500, 2222].filter((n) => { const c = CN.series(fb.slice(0, n)); return JSON.stringify(c.sig) !== JSON.stringify(S.sig.slice(0, n)) || JSON.stringify(c.ma) !== JSON.stringify(S.ma.slice(0, n)); }), []);

  // 손으로: 봉 0 신호 → 봉 1 시가 100
  const flat = (i) => B(i, 100, 100.5, 99.5, 100);
  const run = (rows, d, o) => CN.runTrade([flat(0), ...rows.map((r, k) => B(k + 1, ...r))], 0, d, o);
  const L = CN.levels(100, 1);
  same("칸 · 손절 · 익절: 롱 100이면 ① 100 ② 98.5 ③ 97 · 손절 95 · 절반 익절 110, 숏은 거울", [L.P.map((x) => +x.toFixed(6)), L.stop, +L.tp.toFixed(6), CN.levels(100, -1).P.map((x) => +x.toFixed(6)), CN.levels(100, -1).stop, CN.levels(100, -1).tp], [[100, 98.5, 97], 95, 110, [100, 101.5, 103], 105, 90]);
  const w = run([], 1);
  same("아직 다음 날이 없으면: 신호 날 종가로 어림 · 안 들어감", [w.est, w.e, w.fills.length, w.end], [true, 100, 0, null]);
  const r1 = run([[100, 101, 98, 99], [99, 99.5, 96.8, 97], [97, 97.5, 94, 94.5]], 1);
  same("②③ 차고 손절 95에 전부", [r1.fills.map((x) => [x.k, x.j, +x.px.toFixed(6)]), r1.exits.map((x) => [x.j, x.px, x.why]), r1.end, +r1.avg.toFixed(6)], [[[0, 1, 100], [1, 1, 98.5], [2, 2, 97]], [[3, 95, "sl"]], 3, 98.5]);
  check("그 판 손익: (95 ÷ 98.5 − 1) = −3.5533 % · 수수료 0.1 % 뺀 뒤 −3.6533 %", [r1.gross, r1.net], [-3.553299, -3.653299], 1e-5);
  const r2 = run([[100, 111, 99, 108], [108, 109, 98, 99], [99, 103, 98.9, 102]], 1, { hold: 3 });
  same("익절 110에 절반 → 안 찬 칸 취소 (다음 날 98까지 내려도 ② 안 참) → 3일째 종가 102에 나머지", [r2.fills.length, r2.exits.map((x) => [x.j, +x.px.toFixed(6), +x.w.toFixed(6), x.why])], [1, [[1, 110, 0.5, "tp"], [3, 102, 0.5, "time"]]]);
  check("그 판 손익: 크기 1/3 × (10 + 2) ÷ 2 = +2 %", r2.gross, 2, 1e-9);
  const r3 = run([[100, 112, 94, 100]], 1);
  same("한 봉에서 손절 · 익절 다 닿으면 손절", r3.exits.map((x) => x.why), ["sl"]);
  const r4 = run([[100, 101, 99, 100], [90, 92, 88, 91]], 1);
  same("갭으로 손절 아래에서 열리면 그 시가 (90)에 정리", r4.exits.map((x) => [x.px, x.why]), [[90, "sl"]]);
  const r5 = run([[100, 101, 99, 100], [100, 101, 99, 100]], 1, { hold: 2, closed: 2 });
  same("마지막 날 봉이 아직 안 끝났으면 정리하지 않음", [r5.end, r5.days], [null, 2]);
  const m = (r) => r.map((x) => [200 - x[0], 200 - x[2], 200 - x[1], 200 - x[3]]);
  const s1 = run(m([[100, 101, 98, 99], [99, 99.5, 96.8, 97], [97, 97.5, 94, 94.5]]), -1);
  same("숏은 거울: 101.5 · 103에서 더 들어가고 105에 손절", [s1.fills.map((x) => +x.px.toFixed(6)), s1.exits[0].px, s1.exits[0].why], [[100, 101.5, 103], 105, "sl"]);

  // 지표: 일봉 차트 = 1시간봉 차트 = 같은 판, 리플레이는 미래 안 봄
  const { INDICATORS: IND, ORDER: ORD } = await import("../indicators/index.js");
  const { GUIDE_ORDER } = await import("../indicators/guides.js");
  const { EXPLAIN: EXP } = await import("../indicators/explain.js");
  same("코너스 신호 지표: 가격 창 · 일목균형표 뒤 · 설명 있음 · 3번 나눠서 · 지금 판만 · 숏도 · 표는 꺼짐", [IND.connors?.pane, GUIDE_ORDER.indexOf("connors") === GUIDE_ORDER.indexOf("ichimoku") + 1, ORD.includes("connors"), EXP.connors?.name, ...["split", "plan", "shorts", "table"].map((k) => IND.connors.params.find((x) => x.key === k).def)], ["price", true, true, "코너스 신호", "three", "last", true, false]);
  const day = fb.slice(0, 400);
  // 하루 봉 하나 → 1시간봉 24개: 시가 → 저가 → 고가 → 종가 (직선)
  const hours = day.flatMap((b) => {
    const pts = [b.o, b.l, b.h, b.c];
    const at = (x) => { const k = Math.min(2, Math.floor(x * 3)); return pts[k] + (pts[k + 1] - pts[k]) * (x * 3 - k); };
    return Array.from({ length: 24 }, (_, k) => { const o = k ? at(k / 24) : b.o; const c = k === 23 ? b.c : at((k + 1) / 24); const v = [o, c, ...(k === 7 ? [b.l] : []), ...(k === 8 ? [b.l] : []), ...(k === 15 ? [b.h] : []), ...(k === 16 ? [b.h] : [])]; return { t: b.t + k * 3600, o, c, h: Math.max(...v), l: Math.min(...v), v: 1 }; });
  });
  const mk = () => ({ data: [], setData(d) { this.data = d; }, update(pt) { this.data.push(pt); }, createPriceLine() {}, applyOptions() {} });
  const mkCtx = (tf, o = {}) => ({ tf, decimals: 2, replaying: false, replayEnd: null, info: { kind: "perp", tz: "UTC", dayTz: "UTC", rth: null, volume: true }, time: (t) => t, tfName: (t) => `${t}봉`, fmt: (v) => (v == null ? "—" : v.toFixed(2)), addLine: mk, addHist: mk, newPane: () => 1, attach() {}, setMarkers() {}, htf: (t) => (t === "1D" ? day : null), htfKeyOf: () => (x) => Math.floor(x / D) * D, isRegular: () => true, ...o });
  const params = (o) => ({ uid: "cn", id: "connors", params: { ...Object.fromEntries(IND.connors.params.map((x) => [x.key, x.def])), ...o } });
  const make = (tf, o, p) => IND.connors.make(mkCtx(tf, o), params(p));
  let mD = {};
  let mH = {};
  const hD = make("1D", { setMarkers: (k, x) => (mD[k] = x) }, { plan: "all" });
  const hH = make("1h", { setMarkers: (k, x) => (mH[k] = x) }, { plan: "all" });
  hD.render(day, 0);
  hH.render(hours, 0);
  const sigOf = (h, bars) => h.signals().map((e) => [Math.floor(bars[e.i].t / D), e.short, +e.entry.toFixed(6), +e.stop.toFixed(6), +e.targets[0].price.toFixed(6)]);
  same("일봉 차트와 1시간봉 차트가 같은 판 (신호 날 · 방향 · 진입 · 손절 · 익절)", sigOf(hD, day), sigOf(hH, hours));
  const txt = (x) => x.cn.map((k) => k.text).sort().join();
  same("표시(화살표 · ②③ · ½ · ○ ✕)도 같은 개수 · 신호가 3개 넘게 있음", [txt(mD) === txt(mH), hD.signals().length > 3], [true, true]);
  same("1시간봉 차트의 신호 봉 = 그날 마지막 1시간봉", hH.signals().every((e) => hours[e.i].t % D === 23 * 3600), true);
  // 그리기: 열려 있는 판 (또는 마지막 판) 하나에 진입 구간 + 익절 구간 상자 2개, 선 5개 (①②③ · 손절 · 익절)
  const one = make("1D");
  one.render(day, 0);
  same("지금 판만: 상자 2개 (진입 구간 · 익절 구간) · 선 5개 (①②③ · 손절 · 절반 익절)", [one.prims[0].boxes.length, one.prims[1].segs.length], [2, 5]);
  const o1 = make("1D", {}, { split: "one" });
  o1.render(day, 0);
  same("한 번에: 익절 구간 상자만 · 선 3개", [o1.prims[0].boxes.length, o1.prims[1].segs.length], [1, 3]);
  const o0 = make("1D", {}, { plan: "off" });
  o0.render(day, 0);
  same("계획선 끄기: 상자 · 선 없음, 신호는 그대로", [o0.prims[0].boxes.length, o0.prims[1].segs.length, o0.signals().length], [0, 0, hD.signals().length]);
  const ls = make("1D", {}, { shorts: false });
  ls.render(day, 0);
  same("숏 신호 끄면 숏 없음", ls.signals().filter((e) => e.short).length, 0);
  const sg = hD.signals().map((e) => e.i);
  const view = (h, i) => { const a = h.legend(i)[0]; return [a.badge, a.label, a.value]; };
  // 리플레이: htf가 미래 일봉을 통째로 줘도 그 시각까지의 것만 준 것과 같다 · 옛 봉을 가리킨 글자도 그때 것
  const diffs = [];
  for (const k of [sg[1], sg[1] + 1, sg[1] + 3, sg[2], sg[2] + 2, 333]) for (const hr of [0, 5, 13, 23]) {
    const i = k * 24 + hr;
    const T = hours[i].t + 3600;
    const cutH = hours.slice(0, i + 1);
    const part = { ...day[k], h: Math.max(...cutH.slice(k * 24).map((b) => b.h)), l: Math.min(...cutH.slice(k * 24).map((b) => b.l)), c: hours[i].c };
    const a = make("1h", { replaying: true, replayEnd: T }, { table: true });
    const b = make("1h", { replaying: true, replayEnd: T, htf: () => [...day.slice(0, k), part] }, { table: true });
    a.render(cutH, 0);
    b.render(cutH, 0);
    const s = (h) => JSON.stringify([h.legend(i), h.panel(i), h.signals(), h.prims[0].boxes, h.prims[1].segs]);
    if (s(a) !== s(b)) diffs.push(`미래 ${k}일 ${hr}시`);
    if (JSON.stringify(view(a, i)) !== JSON.stringify(view(hH, i))) diffs.push(`가리킴 ${k}일 ${hr}시: ${view(a, i)} ≠ ${view(hH, i)}`);
  }
  same(`리플레이: 미래 일봉을 줘도 안 씀 · 옛 봉을 가리킨 딱지 = 그때 리플레이한 딱지 (24곳)${diffs.length ? ` — ${diffs.slice(0, 3).join(" / ")}` : ""}`, diffs, []);
  const rp = make("1D", { replaying: true, replayEnd: (sg[1] + 1) * D });
  rp.render(day.slice(0, sg[1] + 1), 0);
  same("신호가 막 끝난 봉에서: 후보 딱지 · 그 봉이 신호 목록 끝 (⏩ 멈춤)", [/후보/.test(rp.legend(sg[1])[0].label), rp.signals().at(-1).i === sg[1], rp.legend(sg[1])[0].badge !== "rest"], [true, true, true]);
  // 봉이 하나씩 늘고 마지막 봉이 움직여도 처음부터 그린 것과 같다
  const live = make("1h", { replaying: true });
  const st = (h, i) => JSON.stringify([h.legend(i), h.signals(), h.prims[0].boxes, h.prims[1].segs]);
  const bad = [];
  let cfgEnd = 0;
  const lc = mkCtx("1h", { replaying: true });
  Object.defineProperty(lc, "replayEnd", { get: () => cfgEnd });
  const lh = IND.connors.make(lc, params());
  for (let i = (sg[1] - 1) * 24; i < (sg[1] + 5) * 24; i++) {
    cfgEnd = hours[i].t + 3600;
    const bars = hours.slice(0, i + 1);
    lh.render(bars, i === (sg[1] - 1) * 24 ? 0 : i);
    const full = make("1h", { replaying: true, replayEnd: cfgEnd });
    full.render(bars, 0);
    if (st(lh, i) !== st(full, i)) bad.push(i);
  }
  same("한 봉씩 흘려도 처음부터 그린 것과 같음 (144봉)", bad, []);
  const wk = make("1W");
  wk.render(day, 0);
  same("주봉 이상: 안내만 · 신호 없음", [wk.legend(10)[0].badge, wk.signals().length], ["rest", 0]);
  // 주식: 정규장이 끝나면 그날 일봉이 끝난 것 (다음 날 0시까지 안 기다림)
  const kr = { kind: "kr", tz: "Asia/Seoul", dayTz: "Asia/Seoul", rth: [9 * 3600, 15.5 * 3600], volume: true };
  const kd = day.slice(0, sg[1] + 1);
  const krAt = (sec) => { const h = make("1D", { info: kr, replaying: true, replayEnd: kd.at(-1).t + sec - 9 * 3600 }); h.render(kd, 0); return h.signals().at(-1)?.i === sg[1]; };
  same("국내 주식: 15:29엔 아직 · 15:30에 신호 (그날 밤에 다음 시가 준비)", [krAt(15.5 * 3600 - 60), krAt(15.5 * 3600)], [false, true]);
  const all = JSON.stringify(EXP.connors) + JSON.stringify(IND.connors.params);
  same("설명에 성적 · 한계가 있고 주소는 없음", [/34종목/.test(all), /보류/.test(all), /https?:/.test(all)], [true, true, false]);
}

// ── 시간 없는 차트 (0.74.0): 삼선전환 + 20일선 · 렌코 · 카기 ──
section("삼선전환 · 렌코 · 카기 — 계산 · 지표 (0.74.0, 책의 조합 0.75.0)");
{
  const LB = await import("../indicators/linebreak.js");
  const { PriceBlocks, KagiLine } = await import("../ui/primitives.js");
  const D = 86400;
  const same = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b) ? 1 : 0, 1);
  const bad = (list) => (list.length ? ` — ${list.slice(0, 3).join(" / ")}` : "");
  const cl = (list) => list.map((c, i) => ({ t: i * D, o: c, h: c, l: c, c, v: 1 }));
  const r6 = (v) => (v == null ? null : +v.toFixed(6));
  const box = (b) => [b.i, r6(b.lo), r6(b.hi), b.d];

  // 손으로: 삼선전환
  const t1 = LB.lineBreak(cl([10, 11, 12, 13, 12.5, 10.9, 9.9, 9.5, 11, 13.1]));
  same("삼선전환 손계산: 상승 3줄 → 10 아래(9.9)로 끝나야 하락 줄 → 13 위(13.1)로 끝나야 상승 줄", t1.blocks.map(box), [[1, 10, 11, 1], [2, 11, 12, 1], [3, 12, 13, 1], [6, 9.9, 12, -1], [7, 9.5, 9.9, -1], [9, 9.9, 13.1, 1]]);
  same("삼선전환: 봉마다 방향 · 뒤집히는 값 (그 봉까지만 보고)", [t1.dir, t1.turn], [[0, 1, 1, 1, 1, 1, -1, -1, -1, 1], [null, 10, 10, 10, 10, 10, 13, 13, 13, 9.5]]);
  same("뒤집히는 값과 똑같이 끝나면 안 뒤집힘", LB.lineBreak(cl([10, 11, 12, 13, 10])).dir.at(-1), 1);
  // 손으로: 렌코 10%
  const t2 = LB.renko(cl([100, 110, 121, 115, 99, 96, 97, 120]), 10);
  same("렌코 손계산(10%): 두 칸을 못 채운 99는 그대로 · 96에서 한 칸 비우고 하락 벽돌 · 120에서 다시 상승", t2.blocks.map(box), [[1, 100, 110, 1], [2, 110, 121, 1], [5, 96.8, 108.9, -1], [7, 106.48, 116.16, 1]]);
  same("렌코: 방향 · 뒤집히는 값 = 두 칸 반대쪽", [t2.dir, r6(t2.turn[2]), r6(t2.turn[5])], [[0, 1, 1, 1, 1, -1, -1, 1], 96.8, 116.16]);
  same("렌코 자동 크기: ATR 14가 나오기 전(13봉)에는 벽돌 없음", LB.renko(cl([...Array(13).keys()].map((x) => 100 + x * 5))).blocks.length, 0);
  same("렌코: 한 봉에 100개 넘게 나올 만큼 튀면 큰 벽돌 하나", [LB.renko(cl([100, 1000]), 0.1).blocks.length, LB.renko(cl([100, 105]), 1).blocks.length], [1, 5]);
  // 손으로: 카기 10%
  const t3 = LB.kagi(cl([100, 111, 120, 105, 100, 95, 112, 121]), 10);
  same("카기 손계산(10%): 95에서 앞 허리 100을 깨서 가는 선 · 121에서 앞 어깨 120을 넘어 굵은 선", t3.moves.map((m) => [m.i, m.a, m.b, m.s0, m.s1, m.cut]), [[1, 100, 111, 0, 0, null], [2, 111, 120, 0, 0, null], [3, 120, 105, 0, 0, null], [4, 105, 100, 0, 0, null], [5, 100, 95, 0, -1, 100], [6, 95, 112, -1, -1, null], [7, 112, 121, -1, 1, 120]]);
  same("카기: 방향 · 뒤집히는 값 (가는 선 = 앞 어깨 120, 굵은 선 = 앞 허리 95)", [t3.dir, t3.turn], [[0, 0, 0, 0, 0, -1, -1, 1], [null, null, null, null, null, 120, 120, 95]]);
  same("카기 자동 되돌림: 일봉 이상 4 · 4시간 1.6 · 1시간 0.8 · 15분 0.4 · 5분 0.2 · 1분 0.1", ["1W", "1D", "4h", "1h", "15m", "5m", "1m"].map(LB.kagiAuto), [4, 4, 1.6, 0.8, 0.4, 0.2, 0.1]);

  // 채점 코드(파이썬)와 같은 셈: 같은 가짜 봉 3,000개 (tools/research/2026-12-linebreak/score.py check)
  const fb = (() => {
    let x = 7;
    const u = () => (x = (x * 48271) % 2147483647) / 2147483647;
    const out = [];
    let p = 100;
    for (let i = 0; i < 3000; i++) {
      const o = p * (1 + (u() - 0.5) * 0.01);
      const c = o * (1 + (u() - 0.5) * 0.08 + (Math.floor(i / 200) % 2 === 0 ? 0.004 : -0.004));
      const h = Math.max(o, c) * (1 + u() * 0.02);
      const l = Math.min(o, c) * (1 - u() * 0.02);
      out.push({ t: i * D, o, h, l, c, v: 1 });
      p = c;
    }
    return out;
  })();
  const sd = LB.maSide(fb).side;
  const sum = (dir) => {
    const f = LB.flips(dir, sd);
    return [f.length, f.filter((e) => e.ok).length, f.filter((e) => e.ok && e.d > 0).length, f.reduce((a, e) => a + e.i, 0), dir.reduce((a, v) => a + v, 0), f.slice(0, 4).map((e) => e.i).join()];
  };
  same("채점 코드와 같은 셈: 삼선 3 · 2 (바뀐 수 · 20일선과 같은 방향 · 그중 롱 · 자리 합 · 방향 합 · 처음 4곳)", [sum(LB.lineBreak(fb).dir), sum(LB.lineBreak(fb, 2).dir)], [[185, 66, 35, 293249, -133, "4,13,21,28"], [384, 149, 77, 601167, -293, "4,10,20,27"]]);
  same("채점 코드와 같은 셈: 렌코 ATR · 2%", [sum(LB.renko(fb).dir), sum(LB.renko(fb, 2).dir)], [[94, 34, 21, 153417, -434, "28,46,78,97"], [278, 99, 51, 450956, -174, "4,13,20,27"]]);
  same("채점 코드와 같은 셈: 카기 4% · 10%", [sum(LB.kagi(fb, 4).dir), sum(LB.kagi(fb, 10).dir)], [[89, 43, 19, 148118, -153, "82,110,172,434"], [21, 20, 10, 39204, -198, "229,512,611,893"]]);
  // 캔들 신호 (0.75.0). 손으로: 앞 12봉은 내려오는 음봉(몸통 1), 그 뒤에 모양
  const C0 = (list) => { // [시, 고, 저, 종]
    const pre = [...Array(14).keys()].map((i) => [120 - i, 120.2 - i, 118.8 - i, 119 - i]);
    return [...pre, ...list].map(([o, h, l, c], i) => ({ t: i * D, o, h, l, c, v: 1 }));
  };
  const flipB = (b) => b.map((x) => ({ ...x, o: 300 - x.o, h: 300 - x.l, l: 300 - x.h, c: 300 - x.c }));
  const last1 = (list) => { const b = C0(list); const c = LB.candles(b).at(-1); const m = LB.candles(flipB(b)).at(-1); return [c && [c.d, c.name], m && [m.d, m.name]]; };
  same("캔들 손계산 (뒤집으면 내림 모양): 망치형 · 장악형 · 관통형 · 샛별형", [
    last1([[105.8, 106.05, 104, 106]]),
    last1([[106, 106.2, 104.8, 105], [105, 106.8, 104.7, 106.5]]),
    last1([[106, 106.2, 103.8, 104], [104, 105.6, 103.7, 105.4]]),
    last1([[106, 106.2, 103.8, 104], [103.9, 104.2, 103.5, 104.1], [104.2, 105.9, 104.1, 105.8]]),
  ], [[[1, "망치형"], [-1, "유성형"]], [[1, "상승 장악형"], [-1, "하락 장악형"]], [[1, "관통형"], [-1, "흑운형"]], [[1, "샛별형"], [-1, "석별형"]]]);
  same("캔들 아님: 꼬리가 몸통의 2.5배 · 앞 몸통 가운데를 못 넘음 · 최근 5봉 최저 자리가 아님", [
    last1([[105.6, 106.05, 104.6, 106]])[0],
    last1([[106, 106.2, 103.8, 104], [104, 105.1, 103.7, 104.9]])[0],
    last1([[106, 109, 100, 108.8], [108.5, 108.8, 106.5, 108.7]])[0],
  ], [null, null, null]);
  const cs = LB.candles(fb);
  const grp = (names) => [1, -1].map((d) => cs.filter((c) => c && c.d === d && names.includes(c.name)).length);
  same("채점 코드와 같은 셈: 캔들 신호 (오름 · 내림 · 자리 합) · 카기 단 수", [grp(["망치형", "유성형", "상승 장악형", "하락 장악형", "관통형", "흑운형", "샛별형", "석별형"]), cs.reduce((a, c, i) => a + (c ? i : 0), 0), LB.kagi(fb, 4).step.reduce((a, v) => a + v, 0), LB.kagi(fb, 4).step.filter((v) => Math.abs(v) >= 2).length], [[260, 248], 764880, -9812, 1273]);
  same("캔들 미래 금지: 앞에서 자른 봉과 같음", [40, 333, 1501, 2600].filter((k) => JSON.stringify(LB.candles(fb.slice(0, k))) !== JSON.stringify(cs.slice(0, k))), []);
  same("신호 자리: 추세와 같은 방향 캔들만 · 바뀐 봉과 겹치면 하나 (이평이 달라도 롱 · 숏)", LB.events([-1, 1, 1, 1, -1], [0, 0, 0, 0, -1], [null, { d: 1, name: "가" }, { d: -1, name: "나" }, { d: 1, name: "다" }, null]), [{ i: 1, d: 1, ok: true, kind: "flip", name: "가" }, { i: 3, d: 1, ok: true, kind: "candle", name: "다" }, { i: 4, d: -1, ok: true, kind: "flip" }]);
  same("거래량 배수: 앞 20봉 평균의 몇 배 · 20봉 전과 거래량 없는 종목은 없음", [LB.volTimes([...Array(20).fill({ v: 2 }), { v: 5 }], 20), LB.volTimes([{ v: 1 }], 0), LB.volTimes(Array(21).fill({ v: 0 }), 20)], [2.5, null, null]);
  const kg = LB.kagi(cl([100, 111, 120, 105, 95, 112, 121, 108, 130, 115]), 10);
  same("카기 손계산: 121 = 앞 고점 1개 · 130 = 2개 넘음, 고점 · 저점이 같이 높아지면 1", [kg.step.slice(5), kg.tide.slice(6)], [[0, 1, 0, 2, 0], [0, 0, 1, 1]]);
  const ALL = [["삼선", (b) => LB.lineBreak(b)], ["렌코", (b) => LB.renko(b)], ["렌코 2%", (b) => LB.renko(b, 2)], ["카기", (b) => LB.kagi(b)]];
  same("미래 금지: 앞에서 자른 봉 = 전체에서 그때까지의 방향 · 뒤집히는 값 · 그림", ALL.flatMap(([n, f]) => {
    const w = f(fb);
    const pic = (x, k) => (x.blocks ?? x.moves).filter((b) => b.i < k);
    return [40, 333, 1501, 2600].filter((k) => { const c = f(fb.slice(0, k)); return JSON.stringify([c.dir, c.turn, c.blocks ?? c.moves]) !== JSON.stringify([w.dir.slice(0, k), w.turn.slice(0, k), pic(w, k)]); }).map((k) => `${n} ${k}`);
  }), []);
  const wrong = ALL.flatMap(([n, f]) => {
    const w = f(fb);
    const out = [];
    for (let i = 1; i < fb.length; i++) {
      const [d, t] = [w.dir[i - 1], w.turn[i - 1]];
      if (!d || t == null) continue;
      const over = (t - fb[i].c) * d; // + = 뒤집히는 값 너머에서 끝남
      if (Math.abs(over) > t * 1e-9 && over > 0 !== (w.dir[i] !== d)) out.push(`${n} ${i}`);
    }
    return out;
  });
  same(`뒤집히는 값: 다음 봉이 그 너머에서 끝난 때만 뒤집힘 (3,000봉 × 4)${bad(wrong)}`, wrong, []);
  same("판정: 막 바뀜 + 20일선 같은 방향 = 롱 · 그 뒤는 n봉째 · 반대면 쉼 · 처음 정해진 방향은 '막 바뀜' 아님", [LB.verdict([-1, 1, 1], [0, 1, 1], 1), LB.verdict([-1, 1, 1], [0, 1, 1], 2), LB.verdict([-1, 1, 1], [0, -1, 1], 1).kind, LB.verdict([0, 1], [0, 1], 1).fresh], [{ kind: "long", d: 1, side: 1, n: 1, fresh: true }, { kind: "long", d: 1, side: 1, n: 2, fresh: false }, "rest", false]);

  // 끝난 봉
  const kr = { rth: [9 * 3600, 15.5 * 3600], tz: "Asia/Seoul", dayTz: "Asia/Seoul" };
  const mon = 20444 * D; // 2025-12-22 월요일
  const at = (h) => mon + h * 3600 - 9 * 3600; // 한국 시각 h시
  const one = [{ t: mon, c: 1 }];
  same("끝난 봉: 국내 일봉은 15:30 (실시간은 20분 뒤) · 주봉은 금요일 15:30 · 24시간 종목 일봉은 다음 날 0시, 주봉은 다음 월요일 0시", [
    [at(15.4), at(15.5)].map((x) => LB.closedBars(one, "1D", kr, x, false)),
    [at(15.7), at(15.9)].map((x) => LB.closedBars(one, "1D", kr, x, true)),
    [at(4 * 24 + 15), at(4 * 24 + 15.5)].map((x) => LB.closedBars(one, "1W", kr, x, false)),
    [mon + D - 1, mon + D].map((x) => LB.closedBars(one, "1D", { kind: "perp", dayTz: "UTC" }, x)),
    [mon + 7 * D - 1, mon + 7 * D].map((x) => LB.closedBars(one, "1W", { kind: "perp", dayTz: "UTC" }, x)),
    [mon + 3599, mon + 3600].map((x) => LB.closedBars(one, "1h", kr, x)),
  ], Array(6).fill([0, 1]));

  // 지표
  const { INDICATORS: IND, ORDER: ORD, withDefaults: wd } = await import("../indicators/index.js");
  const { GUIDE_ORDER } = await import("../indicators/guides.js");
  const { EXPLAIN: EXP } = await import("../indicators/explain.js");
  const IDS = ["linebreak", "renko", "kagi"];
  same("지표 3개: 매매 방식 묶음 바로 뒤 · 아래 창 · 설명 있음", [ORD.slice(GUIDE_ORDER.length, GUIDE_ORDER.length + 3), IDS.map((id) => IND[id].pane), IDS.every((id) => EXP[id]?.one && /\[추세\].*\[신호\].*\[성적\]/.test(EXP[id].read))], [IDS, ["sub", "sub", "sub"], true]);
  same("처음 값: 신호 · 캔들은 셋 다 켬, 지난 신호는 셋 다 끔", IDS.map((id) => { const p = wd({ id }).params; return [p.sig, p.cdl, p.past]; }), Array(3).fill([true, true, false]));
  const mk = (pane) => ({ pane, data: [], prims: [], setData(d) { this.data = d; }, update(pt) { this.data.push(pt); }, attachPrimitive(x) { this.prims.push(x); }, applyOptions() {} });
  const run = (id, params, o = {}) => {
    const log = { marks: null, set: [], lines: [] };
    const ctx = { tf: "1D", decimals: 2, replaying: true, replayEnd: 1e12, info: { kind: "perp", tz: "UTC", dayTz: "UTC", rth: null }, time: (t) => t, fmt: (v) => (v == null ? "—" : v.toFixed(2)), newPane: () => 1, addLine: (pane) => (log.lines.push(mk(pane)), log.lines.at(-1)), setMarkers: (k, x) => (log.marks = x), setParam: (inst, k, v) => log.set.push([k, v]), ...o };
    const h = IND[id].make(ctx, wd({ id, params }));
    return { h, log, ctx };
  };
  const bars = fb.slice(0, 600);
  const N = bars.length - 1;
  const acts = (h, i = N) => h.legend(i).filter((x) => x.action).map((x) => x.action.text);
  const badge = (h, i = N) => h.legend(i).find((x) => x.badge);
  const a = run("linebreak");
  a.h.render(bars, 0);
  same("삼선전환: 20일선은 가격 창에 한 세트로, 그림은 아래 창에", [a.log.lines.map((x) => x.pane), a.log.lines[1].data.length, a.log.lines[0].prims.length], [[1, 0], 581, 2]);
  const evs = LB.events(LB.lineBreak(bars).dir, LB.maSide(bars).side, LB.candles(bars));
  const lastF = evs.filter((e) => e.kind === "flip").at(-1).i;
  same("신호 켬 · 지난 신호 끔: 표시는 가장 최근에 바뀐 자리와 그 뒤 마지막 캔들만 · 딱지 하나 · 단추 둘", [a.log.marks.map((m) => m.time / D), !!badge(a.h), acts(a.h)], [[...new Set([lastF, evs.at(-1).i])], true, ["신호 끄기", "지난 신호 켜기"]]);
  a.h.legend(N).filter((x) => x.action).forEach((x) => x.action.onclick());
  same("범례 단추: 신호 끄기 · 지난 신호 켜기 설정을 바꿈", a.log.set, [["sig", false], ["past", true]]);
  const off = run("linebreak", { sig: false });
  off.h.render(bars, 0);
  same("신호 끔: 화살표 · 딱지 없음, 추세와 단추 하나만 남음", [off.log.marks, badge(off.h) ?? null, /상승|하락/.test(off.h.legend(N)[0].value), acts(off.h)], [[], null, true, ["신호 켜기"]]);
  const all = run("linebreak", { past: true, cdl: false });
  all.h.render(bars, 0);
  const fl = LB.flips(LB.lineBreak(bars).dir, LB.maSide(bars).side);
  same("지난 신호 켬: 바뀐 자리마다 롱 · 숏(20일선 같은 방향) 또는 쉼", [all.log.marks.length, all.log.marks.map((m) => m.text.slice(2)).join() === fl.map((e) => (e.ok ? (e.d > 0 ? "롱" : "숏") : "쉼")).join(), new Set(all.log.marks.map((m) => m.text)).size], [fl.length, true, 3]);
  const okI = fl.find((e) => e.ok).i;
  const noI = fl.find((e) => !e.ok).i;
  same("리플레이 ⏩ 다음 신호: 신호를 켠 지표의 롱 · 숏 봉에서만 멈춤 (쉼 · 끈 지표는 아님), 손절이 없어 📝 주문선은 안 나옴", [all.h.signals().map((e) => [e.i, e.short]), a.h.signals().map((e) => [e.i, e.short]), off.h.signals(), a.h.signals().some((e) => e.stop != null), a.h.tag], [fl.filter((e) => e.ok).map((e) => [e.i, e.d < 0]), evs.filter((e) => e.ok).map((e) => [e.i, e.d < 0]), [], false, "삼선전환"]);
  const cE = evs.find((e) => e.kind === "candle");
  const cX = LB.candles(bars).findIndex((c, i) => c && LB.lineBreak(bars).dir[i] === -c.d && LB.verdict(LB.lineBreak(bars).dir, LB.maSide(bars).side, i).n > 1);
  const say = (i) => { const b = badge(a.h, i); return [b.badge, b.label, b.value]; };
  same("책의 조합 딱지: 추세 방향 캔들 = 들어가 볼 자리 · 반대 캔들 = 조심 · 바뀐 봉 = 반대쪽은 나갈 자리", [say(cE.i)[0] === (cE.d > 0 ? "long" : "short"), !/쪽/.test(say(cE.i)[1]), say(cE.i)[2].includes(`${cE.name} → 들어가 볼 자리`), say(cX)[2].includes("새로 들어가지 말고"), /방금 (상승|하락)으로 바뀜 → (롱|숏)은 나갈 자리/.test(say(noI)[2])], Array(5).fill(true));
  same("옛 봉을 가리키면 그때 딱지: 막 바뀐 봉 = '들어가 볼 자리', 서로 다르면 쉼", [/방금/.test(badge(all.h, okI).value), badge(all.h, okI).badge !== "rest", badge(all.h, noI).badge], [true, true, "rest"]);
  // 만들어지는 봉 · 한 봉씩 · 리플레이
  const st = (x, i) => { const s = x.h.state(); return JSON.stringify([x.h.legend(i), x.log.marks, s.pic.blocks ?? s.pic.moves, s.pic.end, s.lv.segs]); };
  const diff = [];
  for (const id of IDS) {
    let end = 0;
    const lc = run(id, { sig: true, past: true });
    Object.defineProperty(lc.ctx, "replayEnd", { get: () => end });
    for (let i = 300; i < 420; i++) for (const part of [0.5, 1]) {
      const b = bars.slice(0, i + 1);
      if (part < 1) b[i] = { ...b[i], c: b[i].c * 1.3, h: b[i].h * 1.3 }; // 만들어지는 중: 크게 튀어도
      end = b[i].t + D * part;
      lc.h.render(b, i === 300 && part < 1 ? 0 : i);
      const full = run(id, { sig: true, past: true }, { replayEnd: end });
      full.h.render(b, 0);
      if (st(lc, i) !== st(full, i)) diff.push(`${id} ${i} ${part}`);
      if (part < 1) {
        const before = run(id, { sig: true, past: true }, { replayEnd: end });
        before.h.render(bars.slice(0, i), 0);
        if (JSON.stringify(before.log.marks) !== JSON.stringify(full.log.marks) || JSON.stringify(before.h.legend(i - 1)) !== JSON.stringify(full.h.legend(i))) diff.push(`${id} ${i} 안 끝난 봉을 씀`);
      }
    }
  }
  same(`한 봉씩 흘려도 처음부터 그린 것과 같음 · 안 끝난 봉은 안 씀 (3개 × 120봉)${bad(diff)}`, diff, []);
  const small = IDS.map((id) => { const x = run(id, { sig: true }); x.h.render([], 0); const e = x.h.legend(-1).length; x.h.render(bars.slice(0, 3), 0); return [e, x.h.legend(2).length > 0]; });
  same("봉이 없거나 3개뿐이어도 오류 없음", small, [[1, true], [1, true], [1, true]]);
  const tfBad = [];
  for (const id of IDS) for (const tf of ["1m", "5m", "1h", "4h", "1D", "1W", "1M", "1Y"]) try { const x = run(id, { sig: true, past: true }, { tf }); x.h.render(bars, 0); x.h.legend(N); } catch (e) { tfBad.push(`${id} ${tf} ${e.message}`); }
  same(`모든 봉에서 오류 없음${bad(tfBad)}`, tfBad, []);

  // 그림: 칸의 오른쪽 끝 · 눈금 범위
  const pb = new PriceBlocks();
  pb.setData([{ i: 2, lo: 1, hi: 2, d: 1 }, { i: 5, lo: 2, hi: 3, d: 1 }, { i: 5, lo: 3, hi: 4, d: 1 }, { i: 9, lo: 0, hi: 2, d: -1 }], 12);
  same("칸은 다음 칸 앞 봉까지 (같은 봉의 두 벽돌은 같은 폭) · 마지막 칸은 마지막 봉까지", [pb.ends, pb.end], [[4, 8, 8, null], 12]);
  same("눈금 범위 = 보이는 칸만", [pb.autoscaleInfo(3, 6), pb.autoscaleInfo(10, 12), pb.autoscaleInfo(0, 1)], [{ priceRange: { minValue: 1, maxValue: 4 } }, { priceRange: { minValue: 0, maxValue: 2 } }, null]);
  const kl = new KagiLine();
  kl.setData(t3.moves, 7);
  same("카기 눈금 범위 = 보이는 선만", [kl.autoscaleInfo(0, 7), kl.autoscaleInfo(6, 7)], [{ priceRange: { minValue: 95, maxValue: 121 } }, { priceRange: { minValue: 95, maxValue: 121 } }]);
}

// ── 주식 분할 (0.43.0): 24h 선물은 거래소에서 실제로 끊긴 시각에 맞춰 나누고, 그 시각이 든 봉은 쪼갠 봉으로 다시 만든다 ──
section("주식 분할 — 24h 선물 · 분할 기록 (0.43.0)");
{
  const SP = await import("../core/splits.js");
  const { newSplits } = await import("../core/daily.js");
  const { splitList } = await import("../core/bars.js");
  const H = 3600;
  const DD = 86400;
  const S = 20000 * DD; // UTC 자정 (금요일)
  const bar = (t, o, c, v = 10) => ({ t, o, h: Math.max(o, c) * 1.02, l: Math.min(o, c) * 0.99, c, v });

  // 끊긴 곳 찾기
  const h1 = [0, 1, 2, 3, 4].map((k) => bar(S + k * H, 800, 800)).concat([5, 6].map((k) => bar(S + k * H, 100, 100)));
  const c1 = SP.findCut(h1, 8);
  check("끊긴 곳: 봉 사이 (앞 봉 종가 800 → 이 봉 시가 100 = 8:1)", [c1?.t, c1?.inside ? 1 : 0], [S + 5 * H, 0]);
  const c2 = SP.findCut([bar(S, 800, 800), bar(S + H, 800, 100), bar(S + 2 * H, 100, 100)], 8);
  check("끊긴 곳: 봉 안 (시가 800 → 종가 100) → 더 잘게 다시 봄", [c2?.t, c2?.inside ? 1 : 0], [S + H, 1]);
  check("4배 끊김은 8:1 분할이 아님 · 찾는 구간 밖도 아님", [SP.findCut([bar(S, 800, 800), bar(S + H, 200, 200)], 8) ? 1 : 0, SP.findCut(h1, 8, { to: S + 4 * H }) ? 1 : 0], [0, 0]);

  // 4시간봉 [S, S+4h) 안 S+2h에 8:1 — 1시간봉 둘은 800, 둘은 100
  const T = S + 2 * H;
  const fine = [bar(S, 800, 800), bar(S + H, 800, 800), bar(S + 2 * H, 100, 100, 80), bar(S + 3 * H, 100, 100, 80)].map((b) => ({ ...b, d: H }));
  const fx = SP.buildFixes(fine, T, 8, { "4h": S });
  const f4 = fx["4h"];
  check("쪼갠 1시간봉으로 다시 만든 4시간봉: 시 고 저 종 · 거래량(앞 10×8 둘 + 80 둘) · 분할 전 실제 거래량 · 쓴 자료 끝", [f4.o, f4.h, f4.l, f4.c, f4.v, f4.preV, f4.upto], [100, 102, 99, 100, 320, 20, S + 4 * H], 1e-6);

  // 저장된 거래소 봉 → 지금 기준
  const plan = [{ day: S, r: 8, T, fixes: fx }];
  const exA = bar(S - 4 * H, 800, 800); // 분할 전
  const exB = { t: S, o: 800, h: 816, l: 99, c: 100, v: 180 }; // 거래소가 준 섞인 봉 (고가는 옛 가격)
  const exC = bar(S + 4 * H, 100, 100); // 분할 뒤
  const adj = SP.adjustPerp([exA, exB, exC], plan, "4h");
  check("분할 전 봉 ÷8 · 거래량 ×8 · k = 1/8 (범례 '실제 800')", [adj[0].o, adj[0].h, adj[0].c, adj[0].v, adj[0].k], [100, 102, 100, 80, 1 / 8], 1e-6);
  check("섞인 봉 → 쪼갠 봉 (k 1: 이미 지금 기준)", [adj[1].o, adj[1].h, adj[1].l, adj[1].c, adj[1].v, adj[1].k], [100, 102, 99, 100, 320, 1], 1e-6);
  check("분할 뒤 봉 · 실제 거래가(목록 없음) · 끊긴 곳 못 찾은 분할 → 같은 봉 그대로", [adj[2] === exC, SP.adjustPerp([exA], [], "4h")[0] === exA, SP.adjustPerp([exA], [{ day: S, r: 8, T: null, why: "none" }], "4h")[0] === exA].map(Number), [1, 1, 1]);
  const cuts = SP.activeCuts(plan);
  check("1시간봉: 끝이 T인 봉은 ÷8, T에 시작한 봉은 그대로", [SP.adjustPerpRow(bar(S + H, 800, 800), cuts, "1h").c, SP.adjustPerpRow(fine[2], cuts, "1h") === fine[2] ? 1 : 0], [100, 1], 1e-6);
  const r2 = SP.adjustPerp([bar(S - DD, 600, 600), bar(S, 300, 300), bar(S + DD, 100, 100)], [{ T: S, r: 2 }, { T: S + DD, r: 3 }], "1D");
  check("분할 두 번 (2:1 뒤 3:1): 앞 봉 ÷6 · 가운데 ÷3 · 뒤 그대로", r2.map((b) => b.c), [100, 100, 100], 1e-6);
  check("병합 (1:10): 앞 봉 ×10", SP.adjustPerp([bar(S - 4 * H, 1, 1)], [{ T: S, r: 0.1 }], "4h")[0].c, 10, 1e-6);

  // 아직 자라는 섞인 봉 (실시간·조건 검색)
  const stale = { ...f4, upto: S + 3 * H };
  const mb = SP.mixedBar({ t: S, o: 800, h: 816, l: 90, c: 95, v: 300 }, 8, stale, S + 4 * H);
  check("자라는 섞인 봉: 쪼갠 봉 + 그 뒤 저가·종가, 거래량 = 거래소 + 분할 전 몫 ×7", [mb.o, mb.h, mb.l, mb.c, mb.v], [100, 102, 90, 95, 440], 1e-6);
  const mb0 = SP.mixedBar({ t: S, o: 800, h: 816, l: 90, c: 95, v: 300 }, 8, null, S + 4 * H);
  check("쪼갠 봉이 없으면: 시가만 ÷8, 고가 = 시가·종가 중 큰 것 (옛 가격 고가는 못 씀)", [mb0.o, mb0.h, mb0.l, mb0.c], [100, 100, 90, 95]);

  // 기록 없는 끊김 경고
  check("딱 떨어지는 배수: 8.1→8 · 1/2.02→1/2 · 7→없음 · 1.5→없음", [SP.niceRatio(8.1), SP.niceRatio(1 / 2.02), SP.niceRatio(7) ?? 0, SP.niceRatio(1.5) ?? 0], [8, 0.5, 0, 0]);
  const walk = [];
  let p = 100;
  for (let i = 0; i < 6; i++) {
    const c = p * (i % 2 ? 1.03 : 0.98);
    walk.push(bar(S + i * H, p, c));
    p = c;
  }
  check("분할 같은 끊김: 1/8로 끊긴 봉 하나만", SP.splitLikeJumps([...walk, bar(S + 6 * H, p / 8, (p / 8) * 1.01)]).flatMap((j) => [j.t, j.ratio]), [S + 6 * H, 8]);
  check("보통 움직임(±3%)은 끊김 아님", SP.splitLikeJumps(walk).length, 0);

  // Yahoo 분봉을 기록 없이 받은 날 (알테오젠 1시간봉 8/5 이전): 첫 시가가 일봉 ÷2와 딱 맞고 끝 종가도 ÷2 쪽에 가까운 날
  const spl = splitList([{ kind: "split", t: S + 12 * DD, a: 2, b: 1 }]);
  const dly = new Map([
    [S, { o: 100, c: 102 }], // ÷2로 저장됨
    [S + DD, { o: 100, c: 102 }], // 제대로
    [S + 2 * DD, { o: 100, c: 102 }], // 장중에 두 배 (시가만 ÷2 같음)
    [S + 3 * DD, { o: 100, c: 102 }], // ÷2인데 마감 동시호가로 끝 종가가 2% 넘게 다름
    // S+4일: 일봉 없음, ÷2 (앞뒤도 ÷2)
    [S + 5 * DD, { o: 102, c: 102 }], // ÷2
    // S+6일: 일봉 없음, 제대로
    [S + 7 * DD, { o: 103, c: 104 }], // 제대로
    [S + 9 * DD, { o: 104, c: 105 }], // 제대로
    // S+10일: 일봉 없음, ÷2 (앞뒤는 이미 고쳐 둔 날 — 두 번째로 볼 때)
    [S + 11 * DD, { o: 106, c: 107 }], // 제대로
    [S + 13 * DD, { o: 51, c: 51.5 }], // 분할 뒤
  ]);
  const two = (d, a, b, c) => [bar(S + d * DD + H, a, b), bar(S + d * DD + 2 * H, b, c)];
  const rowsY = [...two(0, 50, 50.5, 51), ...two(1, 100, 101, 102), ...two(2, 50, 80, 102), ...two(3, 50, 50, 49), ...two(4, 49, 50, 51), ...two(5, 51, 51, 51), ...two(6, 102, 103, 103), ...two(7, 103, 103, 104), ...two(9, 104, 104, 105), ...two(10, 52.5, 52.5, 53), ...two(11, 106, 106, 107), ...two(13, 51, 51, 51.5)];
  const st = SP.staleDays(rowsY, dly, spl, (t) => Math.floor(t / DD) * DD);
  check(
    "기록 없이 받은 날만 ×2: 마감 동시호가 날 · 일봉 없는 날은 앞뒤와 이어지는지로 (제대로 받은 날 · 장중 두 배 · 분할 뒤는 그대로)",
    [...st].sort((a, b) => a[0] - b[0]).flat(),
    [S, 2, S + 3 * DD, 2, S + 4 * DD, 2, S + 5 * DD, 2, S + 10 * DD, 2]
  );

  // 쪼갤 봉 고르기 · 다시 찾기
  const MON = 704 * DD; // 1971-12-06 월요일 00:00 UTC
  check("주봉 시작 (월요일)", SP.weekStartOf(MON + 3 * DD + 5 * H), MON);
  check("2시에 끊기면 4시간·일·주봉이 섞임 (1시간봉·월봉은 아님)", Object.keys(SP.mixedStarts(MON + 2 * H, ["1h", "4h", "1D", "1W", "1M"], 4 * DD)).join(",") === "4h,1D,1W" ? 1 : 0, 1);
  const none = { day: S, r: 8, T: null, why: "none", at: S + DD };
  check("못 찾은 분할: 30분 안엔 그대로 · 사흘 안이면 다시 · 사흘 지나 찾은 것은 그만", [SP.needsRedo(none, S + DD + 600), SP.needsRedo(none, S + DD + H), SP.needsRedo({ ...none, at: S + 4 * DD }, S + 5 * DD)].map(Number), [0, 1, 0]);
  const grow = { day: S, r: 8, T, at: S + 3 * H, fixes: { "4h": { t: S, upto: S + 3 * H } } };
  check("쪼갠 봉이 자라던 중이면 다시 · 봉이 끝난 뒤 만든 것은 끝에 빈 시간이 있어도 그만", [SP.needsRedo(grow, S + 5 * H), SP.needsRedo({ ...grow, at: S + 6 * H }, S + 9 * H)].map(Number), [1, 0]);

  // 가짜 거래소에 묻기: S+5시 1시간봉 안에서 바뀜 → 그 시간 1분봉으로 23분
  const Tm = S + 5 * H + 23 * 60;
  const asked = [];
  const fake = async (tf, from, to) => {
    asked.push(tf);
    const step = tf === "1h" ? H : 60;
    const out = [];
    for (let t = Math.ceil(from / step) * step; t < to; t += step) out.push(t + step <= Tm ? bar(t, 800, 800, 1) : t >= Tm ? bar(t, 100, 100, 8) : { t, o: 800, h: 816, l: 99, c: 100, v: 5 });
    return out;
  };
  const loc = await SP.locateCut(fake, { t: S, r: 8 }, { now: S + 20 * DD, tfs: ["1m", "5m", "15m", "1h", "4h", "1D", "1W"], weekOff: 4 * DD });
  check("거래소에서 끊긴 시각: 1시간봉에서 찾고 1분봉으로 23분까지 (물어본 것 1h, 1m)", [loc.T, asked.join(",") === "1h,1m" ? 1 : 0], [Tm, 1]);
  check("쪼갠 봉: 5분·15분·1시간·4시간·일·주봉", Object.keys(loc.fixes ?? {}).join(",") === "5m,15m,1h,4h,1D,1W" ? 1 : 0, 1);
  check("쪼갠 4시간봉 · 주봉 = 지금 기준 100 (800 ÷ 8)", [loc.fixes?.["4h"]?.o, loc.fixes?.["4h"]?.h, loc.fixes?.["4h"]?.c, loc.fixes?.["1W"]?.o, loc.fixes?.["1W"]?.c], [100, 102, 100, 100, 100], 1e-6);
  const flat = async (tf, from, to) => {
    const out = [];
    for (let t = Math.ceil(from / H) * H; t < to; t += H) out.push(bar(t, 800, 800));
    return out;
  };
  const nf = await SP.locateCut(flat, { t: S, r: 8 }, { now: S + DD, tfs: ["1h"] });
  check("거래소에서 안 끊겼으면 T 없음 (아직 안 바꿨을 수 있다 → 나중에 다시)", [nf.T ?? -1, nf.why === "none" ? 1 : 0, nf.at], [-1, 1, S + DD]);

  // 0.43.1 하이퍼리퀴드·OKX 미국 주식 선물 → 미국 종목 (이름 후보 → 종목 목록·가격으로 거름)
  const tick = [
    SP.usTickerOf("hl:xyz:SNDK"),
    SP.usTickerOf("hl:xyz:ALUMINIUM"),
    SP.usTickerOf("hl:BTC"),
    SP.usTickerOf("ok:SNDK-USDT-SWAP", { cat: "3", base: "SNDK" }),
    SP.usTickerOf("ok:CL-USDT-SWAP", { cat: "4", base: "CL" }),
    SP.usTickerOf("ok:BRKB-USDT-SWAP", { cat: "3", base: "BRKB" }),
    SP.usTickerOf("ok:BTC-USDT-SWAP", { cat: "1", base: "BTC" }),
  ];
  check(`미국 종목 후보: 하이퍼리퀴드 xyz:SNDK · OKX 주식(BRKB → BRK-B)만, 긴 이름·코인·원자재 분류는 아님 (${tick.join(" ")})`, tick.join(" ") === "SNDK   SNDK  BRK-B " ? 1 : 0, 1);
  check("같은 것인지 같은 때 가격으로 (±5%): SNDK 선물 96 ↔ 주식 98 같음, 원유 CL 85 ↔ 콜게이트 98 다름, 금 4,000 ↔ 배릭 30 다름", [SP.samePrice(96, 98), SP.samePrice(85, 98.46), SP.samePrice(4000, 30), SP.samePrice(null, 30)].map(Number), [1, 0, 0, 0]);

  check("일봉 받기: 새로 알게 된 분할만 센다 (배당 · 이미 있던 것 뺌)", newSplits([{ kind: "split", t: 1, a: 2, b: 1 }], [{ kind: "split", t: 1, a: 2, b: 1 }, { kind: "split", t: 9, a: 8, b: 1 }, { kind: "div", t: 9, a: 0.5, b: 0 }]), 1);

  // 저장소 → 차트 봉: 저장된 분할 목록으로 나누고, 실제 거래가로 보면 그대로 (분할 표시는 둘 다)
  const pid = "bn:ZZSPLITTESTUSDT";
  await db.deleteSymbol(pid);
  await db.putBars(pid, "4h", [exA, exB, exC]);
  await SP.savePlan(pid, { v: 1, stock: "ZZ", list: plan });
  const ls = await loadSeries(describe(pid), "4h", { basis: "split" });
  const lr = await loadSeries(describe(pid), "4h", { basis: "raw" });
  check("저장소 → 수정주가 4시간봉 100 · 100 · 100 (분할 표시 자리 = 끊긴 시각)", [...ls.bars.map((b) => b.c), ls.splits[0]?.T], [100, 100, 100, T], 1e-6);
  check("실제 거래가 800 · 100 · 100 (분할 표시는 그대로)", [...lr.bars.map((b) => b.c), lr.splits.length], [800, 100, 100, 1]);
  await db.deleteSymbol(pid);
  await SP.savePlan(pid, null);
}

// ── 🐋 고래 데이터 (0.44.0): 거래소 6곳 메시지 → 한 모양 (2026-12-04에 실제로 받은 메시지 그대로) ──
section("🐋 고래 데이터 (0.44.0, 거래소 6곳 체결·청산·롱숏 비율)");
{
  const W = await import("../whales/parse.js");
  const one = (ex, msg, ctx) => W.parse(ex, typeof msg === "string" ? msg : JSON.stringify(msg), ctx);
  const t1 = (r) => r?.trades?.[0] ?? {};
  const l1 = (r) => r?.liqs?.[0] ?? {};
  let r = one("binance", { stream: "btcusdt@aggTrade", data: { e: "aggTrade", s: "BTCUSDT", p: "50720.20", q: "0.002", T: 1796378013007, m: true } });
  check("바이낸스 체결: m=true → 매도, 금액 = 가격 × 수량", [t1(r).side, t1(r).usd, t1(r).px, t1(r).t], [-1, 101.4404, 50720.2, 1796378013007], 1e-6);
  r = one("binance", { stream: "btcusdt@forceOrder", data: { e: "forceOrder", o: { s: "BTCUSDT", S: "SELL", q: "0.004", z: "0.004", ap: "50697.30", p: "50400", T: 1796378032189 } } }, { inst: "BTCUSDT", mult: 1 });
  check("바이낸스 청산: S=SELL → 롱 청산 (평균 체결가 × 체결 수량)", [l1(r).side === "L" ? 1 : 0, l1(r).usd], [1, 202.7892], 1e-6);
  check("바이낸스 표시가격(살아 있는지 보는 용)은 줄이 안 생김", one("binance", { data: { e: "markPriceUpdate", p: "50000" } }) == null ? 1 : 0, 1);
  r = one("bybit", { topic: "publicTrade.BTCUSDT", data: [{ S: "Sell", v: "0.100", p: "50717.20", T: 1796378013234 }] });
  check("바이비트 체결: Sell → 매도", [t1(r).side, t1(r).usd], [-1, 5071.72], 1e-6);
  r = one("bybit", { topic: "allLiquidation.BTCUSDT", data: [{ S: "Buy", v: "0.028", p: "50532.10", T: 1796378053377, s: "BTCUSDT" }] });
  check("바이비트 청산: S=Buy → 롱 청산", [l1(r).side === "L" ? 1 : 0, l1(r).usd], [1, 1414.8988], 1e-6);
  check("바이비트 구독 거절 → 다시 맺지 않는 오류", one("bybit", { success: false, ret_msg: "Invalid symbol", op: "subscribe" })?.fatal ? 1 : 0, 1);
  r = one("okx", { arg: { channel: "trades", instId: "BTC-USDT-SWAP" }, data: [{ px: "50717.4", sz: "1.97", side: "buy", ts: "1796378013194" }] }, { inst: "BTC-USDT-SWAP", mult: 0.01 });
  check("OKX 체결: 계약 1.97개 × 0.01 BTC", [t1(r).side, t1(r).usd], [1, 999.13278], 1e-6);
  const okLiq = {
    arg: { channel: "liquidation-orders", instType: "SWAP" },
    data: [
      { instId: "TSLA-USDT-SWAP", details: [{ bkPx: "414.5", posSide: "long", side: "sell", sz: "0.97", ts: "1796361675024" }] },
      { instId: "BTC-USDT-SWAP", details: [{ bkPx: "50000", posSide: "short", side: "buy", sz: "1", ts: "1796361675024" }] },
    ],
  };
  r = one("okx", okLiq, { inst: "TSLA-USDT-SWAP", mult: 1 });
  check("OKX 청산: 모든 종목이 한 채널 → 이 종목만 · posSide long → 롱 청산", [r.liqs.length, l1(r).side === "L" ? 1 : 0, l1(r).usd], [1, 1, 402.065], 1e-6);
  r = one("okx", { arg: { channel: "liquidation-orders" }, data: [{ instId: "X-USDT-SWAP", details: [{ bkPx: "2", posSide: "net", side: "buy", sz: "10", ts: "1796361675024" }] }] }, { inst: "X-USDT-SWAP", mult: 1 });
  check("OKX 청산 (한 방향 모드 net): 사서 정리 = 숏 청산", l1(r).side === "S" ? 1 : 0, 1);
  r = one("gate", { channel: "futures.trades", event: "update", result: [{ size: 2388, price: "50718.9", create_time_ms: 1796378013125, contract: "BTC_USDT" }] }, { inst: "BTC_USDT", mult: 0.0001 });
  check("게이트 체결: 크기 + = 매수, 계약 × 0.0001 BTC", [t1(r).side, t1(r).usd], [1, 12111.67332], 1e-6);
  r = one("gate", { channel: "futures.public_liquidates", event: "update", result: [{ contract: "BTC_USDT", price: "50532.6", time: 1796378051366, size: -1920 }] }, { inst: "BTC_USDT", mult: 0.0001 });
  check("게이트 청산: 크기 − = 롱 청산, 계약 1920개 × 0.0001 BTC (부호는 바이낸스·OKX와 같은 순간 14번 맞춰 본 것)", [l1(r).side === "L" ? 1 : 0, l1(r).usd], [1, 9702.2592], 1e-6);
  r = one("bitget", { action: "update", arg: { instType: "usdt-futures", topic: "publicTrade", symbol: "BTCUSDT" }, data: [{ p: "50467.6", v: "0.072", S: "sell", T: "1796378416472" }] });
  check("비트겟 체결: sell → 매도", [t1(r).side, t1(r).usd], [-1, 3633.6672], 1e-6);
  check("비트겟 구독 직후 지난 기록(snapshot)은 건너뜀", one("bitget", { action: "snapshot", arg: { topic: "publicTrade" }, data: [{ p: "1", v: "1", S: "buy", T: "1" }] }) == null ? 1 : 0, 1);
  r = one("bitget", { action: "update", arg: { topic: "liquidation" }, data: [{ symbol: "BTCUSDT", side: "buy", price: "50214.3", amount: "215.92", ts: "1796378335680" }] }, { inst: "BTCUSDT", mult: 1 });
  check("비트겟 청산: buy → 롱 청산, 금액은 이미 달러", [l1(r).side === "L" ? 1 : 0, l1(r).usd], [1, 215.92], 1e-6);
  r = one("hl", { channel: "trades", data: [{ coin: "BTC", side: "A", px: "50731.0", sz: "0.0015", time: 1796378003151 }] });
  check("하이퍼리퀴드 체결: A → 매도", [t1(r).side, t1(r).usd], [-1, 76.0965], 1e-6);
  check("핑 답 · 깨진 글 · 모르는 거래소는 그냥 넘김 (던지지 않음)", [one("okx", "pong"), one("gate", "{oops"), one("zz", {})].every((x) => x == null) ? 1 : 0, 1);
  check("값이 이상한 체결(가격 0 · 숫자 아님)은 뺌", one("hl", { channel: "trades", data: [{ side: "B", px: "0", sz: "1", time: 1 }, { side: "B", px: "x", sz: "1", time: 1 }] })?.trades.length, 0);

  // 연결 계획
  const pb = W.plan("binance", "BTCUSDT", { trades: true, liqs: false });
  check("바이낸스 연결: 체결 + 살아있음 표시만 (청산 끔)", pb.url === "wss://fstream.binance.com/market/stream?streams=btcusdt@aggTrade/btcusdt@markPrice" ? 1 : 0, 1);
  check("하이퍼리퀴드: 청산만 켜면 연결 안 함 (청산 자료 없음) · 둘 다 끄면 어디도 안 맺음", [W.plan("hl", "BTC", { trades: false, liqs: true }), W.plan("okx", "BTC-USDT-SWAP", { trades: false, liqs: false })].every((x) => x == null) ? 1 : 0, 1);
  const pg = W.plan("gate", "SOXL_USDT", { trades: true, liqs: true });
  check("게이트 구독 2개 (체결 · 청산) · 핑 있음", [pg.subs(1).length, pg.ping() ? 1 : 0], [2, 1]);
  check("OKX 고래 연결은 443 포트 (8443 아님)", W.plan("okx", "BTC-USDT-SWAP").url === "wss://ws.okx.com/ws/v5/public" ? 1 : 0, 1);

  // 잘게 나뉜 체결 합치기
  let g = null;
  let done = null;
  const rows = [];
  for (const f of [{ side: 1, t: 5, usd: 100, px: 10 }, { side: 1, t: 5, usd: 300, px: 12 }, { side: -1, t: 5, usd: 50, px: 11 }]) {
    [g, done] = W.addFill(g, f);
    if (done) rows.push(W.groupRow(done));
  }
  rows.push(W.groupRow(g));
  check("같은 순간 · 같은 방향 체결 = 주문 하나 (금액 합, 가격은 금액 가중 평균)", [rows.length, rows[0].usd, rows[0].px, rows[1].usd], [2, 400, 11.5, 50]);

  // 종목 맞추기
  const b = (id) => {
    const x = W.baseOf(id);
    return x ? `${x.base}|${x.ex}|${x.inst}` : "null";
  };
  const ids = ["bn:BTCUSDT", "ok:SOXL-USDT-SWAP", "hl:BTC", "hl:xyz:SOXL", "bn:BTCUSDC", "AAPL", "005930.KS"].map(b).join(" ");
  check(`차트 종목 → 이름 뿌리, 지원 안 하는 종목은 없음 (${ids})`, ids === "BTC|binance|BTCUSDT SOXL|okx|SOXL-USDT-SWAP BTC|hl|BTC SOXL|hl|xyz:SOXL null null null" ? 1 : 0, 1);
  const cand = W.candidates("SOXL");
  check("거래소마다 찾아볼 이름 (게이트만 밑줄)", [cand.bybit, cand.okx, cand.gate, cand.bitget].join(" ") === "SOXLUSDT SOXL-USDT-SWAP SOXL_USDT SOXLUSDT" ? 1 : 0, 1);
  check("같은 종목인지 가격으로: 1000PEPE ↔ PEPE(1000배) 다름 · 4% 차이 같음 · 6% 차이 다름", [W.samePx(0.012, 0.000012), W.samePx(100, 104), W.samePx(100, 106)].map(Number), [0, 1, 0]);

  // 롱/숏 비율 (REST 응답 모양)
  check(
    "롱/숏 비율 → 롱 계정 비중 (바이낸스 · 바이비트 · OKX 비율 1.5 · 비트겟 최신 것 · 게이트 비율 3)",
    [
      W.longShare("binance", [{ longAccount: "0.6512" }]),
      W.longShare("bybit", { result: { list: [{ buyRatio: "0.55" }] } }),
      W.longShare("okx", { data: [["1796378400000", "1.5"]] }),
      W.longShare("bitget", { data: [{ ts: "2", longAccountRatio: "0.6" }, { ts: "1", longAccountRatio: "0.4" }] }),
      W.longShare("gate", [{ lsr_account: 3 }]),
    ],
    [0.6512, 0.55, 0.6, 0.6, 0.75]
  );
  check("자료 모양이 다르면 없음 (NaN, 던지지 않음)", [W.longShare("okx", { data: [] }), W.longShare("binance", null), W.longShare("hl", {})].every(Number.isNaN) ? 1 : 0, 1);

  // 보기
  const wt = [1.35e9, 8e8, 1.5e7, 7e6, 8e5, 1.23e12, 0].map(W.wonText).join(" ");
  check(`원화 줄여 쓰기 (${wt})`, wt === "13.5억 8억 1.5천만 700만 80만 12,300억 —" ? 1 : 0, 1);
  const pt = [50720.2, 414.5, 0.0123456].map(W.pxText).join(" ");
  check(`가격 보기 (${pt})`, pt === "50,720 414.5 0.01235" ? 1 : 0, 1);

  // 따로 떼어 둔 기능: main.js 맨 위에서 whales/를 불러오지 않는다 (버튼 누를 때만) → 이 폴더가 깨져도 차트는 켜진다
  const mainSrc = await (await fetch("../main.js")).text();
  check("main.js는 whales/를 🐋 버튼 누를 때만 불러옴 (맨 위 import 없음)", /^import[^\n]*whales\//m.test(mainSrc) || !mainSrc.includes('import("./whales/panel.js")') ? 0 : 1, 1);

  // 작업 칸: 뜨면 "준비됨", 맡긴 종목이 없으면 연결 0개 (거래소마다 off)
  const wk = await new Promise((res) => {
    let ready = false;
    const w = new Worker(new URL("../whales/worker.js", import.meta.url), { type: "module" });
    const end = (v) => (clearTimeout(t), w.terminate(), res(v));
    const t = setTimeout(() => end(null), 6000);
    w.onmessage = (e) => {
      if (e.data?.type === "ready") {
        ready = true;
        w.postMessage({ type: "set", markets: {}, sec: { trades: true, liqs: true }, exOn: {}, min: { trade: 1e5, liq: 1e4 } });
      } else if (e.data?.type === "status" && ready) end(e.data.st);
    };
    w.onerror = () => end(null);
  });
  check("작업 칸(worker.js)이 뜨고 상태를 보냄 · 맡긴 종목이 없으면 거래소 6곳 모두 연결 안 함", wk ? W.EX_KEYS.filter((k) => wk[k]?.state === "off").length : -1, 6);
}

// ── 0.46.0: 종목 찾기 코인 이름 · 네모 박스 ──
section("종목 찾기 코인 이름 · 네모 박스 그리기 (0.46.0)");
{
  const S = await import("../core/symbols.js");
  check("O 코인 = o1 exchange (티커가 같은 미국 주식 '리얼티 인컴'이 아님)", S.coinName("O") === "o1 exchange", true);
  check("1000PEPE → 페페 (1000 묶음 이름도)", S.coinName("1000PEPE") === "페페", true);
  check("모르는 코인은 빈 이름 (주식 이름을 빌려 오지 않음)", S.coinName("ZZZQ") === "", true);
  const Q = await import("../ui/search.js");
  const idx = Q.indexOf("O o1 exchange · 코인", "ok:O-USDT-SWAP", "perp 24시간 무기한", "O");
  check("'o1'을 치면 OKX O 코인이 찾아짐", Q.makeQuery("o1").test(idx), true);
  check("'o1 exchange'를 쳐도 찾아짐", Q.makeQuery("o1 exchange").test(idx), true);
  const src = await (await fetch("../ui/picker.js")).text();
  check("종목 찾기: 코인 줄은 코인 이름표만 씀 (주식 이름 describe를 안 씀)", src.includes('kind === "코인" ? coinName(base)'), true);

  const L = await import("../drawings/layer.js");
  const { createMapper } = await import("../drawings/geom.js");
  check("그리기 도구에 네모 박스 (두 점) · 알림 가능", L.TOOLS.rect?.n === 2 && L.ALERTABLE.has("rect"), true);
  const { EXPLAIN } = await import("../indicators/explain.js");
  check("네모 박스 설명(풍선 도움말)이 있음", !!EXPLAIN.rect?.one, true);
  const t0 = 1764547200; // 2025-12-01 00:00 UTC
  const bars = Array.from({ length: 12 }, (_, i) => ({ t: t0 + i * 3600, o: 100, h: 101, l: 99, c: 100, v: 1 }));
  const m = createMapper({ bars, tf: "1h", info: describe("bn:BTCUSDT") });
  const dw = { type: "rect", pts: [{ t: t0 + 5 * 3600, p: 100 }, { t: t0 + 2 * 3600, p: 110 }] }; // 오른쪽 아래 → 왼쪽 위로 찍어도
  const at = (i) => L.drawingValueAt(dw, m, bars, i, describe("bn:BTCUSDT"));
  check("네모 알림 값: 박스 왼쪽 끝 앞은 없음", at(1) == null, true);
  check("네모 알림 값: 박스 안 = 위 110 · 아래 100", [at(3).up, at(3).dn], [110, 100]);
  check("네모 알림 값: 박스 오른쪽 끝을 지나서도 계속 (박스 뒤 돌파도 알림)", [at(9).up, at(9).dn], [110, 100]);
  const ae = await (await fetch("../alerts/engine.js")).text();
  check("알림 글: 네모는 '밖으로 나가면'", ae.includes('dw?.type === "triangle" || dw?.type === "rect"'), true);
}

// ── 0.47.0: 진짜 매수·매도 (바이낸스 시장가 체결) · 매물대 칸 숫자 · 델타 ──
section("진짜 매수·매도 · 매물대 숫자 · 델타 (0.47.0)");
{
  const F = await import("../flow/flow.js");
  const C = await import("../indicators/calc.js");
  const { qty, qtySigned } = await import("../ui/format.js");
  check("가격 배수: 바이낸스 1000PEPE ÷ OKX PEPE = 1000", F.multOf(0.0027, 0.0000027), 1000);
  check("가격 배수: 같은 종목(1% 차이) = 1", F.multOf(41000, 41400), 1);
  check("가격 배수: 20% 다르면 다른 종목 (null)", F.multOf(100, 120) == null, true);
  check("바이낸스 차트는 그 종목 그대로", F.flowCandidates(describe("bn:BTCUSDT")).direct === "BTCUSDT", true);
  check("OKX PEPE → 바이낸스 PEPEUSDT · 1000PEPEUSDT 차례로 찾아봄", F.flowCandidates(describe("ok:PEPE-USDT-SWAP")).list.slice(0, 2).join() === "PEPEUSDT,1000PEPEUSDT", true);
  check("하이퍼리퀴드 kPEPE → k를 떼고 찾음 (1000PEPEUSDT도)", F.flowCandidates(describe("hl:kPEPE")).list.includes("1000PEPEUSDT"), true);
  check("하이퍼리퀴드 xyz:TSLA → TSLAUSDT", F.flowCandidates(describe("hl:xyz:TSLA")).list[0] === "TSLAUSDT", true);
  const stock = F.openFlow(describe("AAPL"), "15m", null);
  const monthly = F.openFlow(describe("bn:BTCUSDT"), "1M", null);
  check("주식 차트는 안 됨 (매수·매도는 봉 색 짐작으로)", stock.state === "none" && stock.why === "코인·선물 차트만 돼요 (바이낸스 체결 기준)", true);
  check("월봉은 안 됨 (바이낸스 봉이 없음)", monthly.state === "none", true);
  stock.dispose();
  monthly.dispose();
  const segs = F.addSeg(F.addSeg([], 60, 0, 600), 60, 660, 900);
  check("받은 구간: 바로 붙은 구간은 하나로 (0~600 + 660~900 → 0~900)", [segs.length, segs[0].lo, segs[0].hi], [1, 0, 900]);
  const gaps = F.gapsOf([{ lo: 0, hi: 600 }, { lo: 1200, hi: 1800 }], 60, 300, 2000);
  check("빠진 곳만 받음: 두 구간 사이(660~1140)와 끝(1860~2000)", gaps.flatMap((g) => [g.a, g.b]), [660, 1140, 1860, 2000]);
  check("상장 전은 빠진 곳이 아님", F.gapsOf([{ lo: 600, hi: 900 }], 60, 0, 900, 600).length, 0);
  check("매물대 작은 봉: 3분봉 300개 → 1분봉 (900개)", F.subTfFor(300 * 180, "3m") === "1m", true);
  check("매물대 작은 봉: 1시간봉 200개 → 5분봉 (1분봉은 1만 2천 개라 너무 많음)", F.subTfFor(200 * 3600, "1h") === "5m", true);
  check("매물대 작은 봉: 일봉 3,000개 → 일봉", F.subTfFor(3000 * 86400, "1D") === "1D", true);
  check("매물대 작은 봉: 월봉 차트 11년 → 주봉", F.subTfFor(4000 * 86400, "1M") === "1W", true);
  // 칸 둘(100~105 · 105~110): 차트 봉 거래량은 50씩, 작은 봉은 아래 칸 매수 80% · 위 칸 매수 20%
  const chart = [{ t: 0, o: 100, h: 104, l: 100, c: 104, v: 50 }, { t: 60, o: 110, h: 110, l: 106, c: 106, v: 50 }];
  const prof = C.volumeProfile(chart, 2);
  const real = C.profileRealBuy(prof, [{ t: 0, l: 100, h: 104, v: 10, tb: 8 }, { t: 60, l: 106, h: 109, v: 10, tb: 2 }]);
  check("봉 색 짐작: 양봉 칸 매수 50 · 음봉 칸 매수 0", prof.buy, [50, 0]);
  check("진짜 매수: 칸 거래량(50) × 그 칸 작은 봉 매수 비율 → 40 · 10, 막대 길이는 그대로", [...real.buy, ...real.vol, real.real ? 1 : 0], [40, 10, 50, 50, 1]);
  const half = C.profileRealBuy(prof, [{ t: 0, l: 100, h: 104, v: 10, tb: 8 }]);
  check("작은 봉이 안 닿은 칸은 기간 전체 비율(80%)", half.buy, [40, 40]);
  check("작은 봉이 없으면 null (봉 색 짐작 그대로)", C.profileRealBuy(prof, []) == null, true);
  check("숫자 짧게: 0.5 · 12.34 · 1234 · 12345 · −350", [qty(0.5), qty(12.34), qty(1234), qty(12345), qtySigned(-350)].join(" ") === "0.50 12.3 1,234 12.3K −350", true);
  const { INDICATORS, ORDER } = await import("../indicators/index.js");
  const { EXPLAIN } = await import("../indicators/explain.js");
  check("델타 지표: 보조 창 · 거래량 있는 종목만 · 목록에 (상대 거래량 다음) · 설명 있음", [INDICATORS.delta?.pane === "sub" ? 1 : 0, INDICATORS.delta?.needsVolume ? 1 : 0, ORDER.indexOf("delta") === ORDER.indexOf("rvol") + 1 ? 1 : 0, EXPLAIN.delta?.one ? 1 : 0], [1, 1, 1, 1]);
  check("매물대: 칸 숫자 설정 (기본 매수 / 매도 · 델타)", INDICATORS.vpvr.params.find((p) => p.key === "numbers")?.def === "all", true);
  const cellSrc = await (await fetch("../ui/cell.js")).text();
  check("지표를 지우거나 칸을 닫으면 지표가 연 것(바이낸스 연결·화면 범위 구독)도 닫음", cellSrc.includes("hd.dispose?.()") && /destroy\(\) \{[\s\S]{0,300}clearIndicators\(\);/.test(cellSrc), true);
  const bnSrc = await (await fetch("../sources/binance.js")).text();
  check("바이낸스 봉 연결: 시장가 매수량은 매수·매도 쪽에만 (차트 봉 모양은 그대로)", bnSrc.includes("cb(cb.flow ? fr : row)") && bnSrc.includes("tb: +r[9]"), true);
}

// ── 0.48.0: 풋프린트 ──
section("풋프린트 (0.48.0)");
{
  const FP = await import("../flow/footprint.js");
  check("칸 크기: 깔끔한 값으로 올림 (0.37 → 0.5, 3 → 5, 12 → 20, 0.0021 → 0.0025)", [FP.niceStep(0.37), FP.niceStep(3), FP.niceStep(12), FP.niceStep(0.0021)], [0.5, 5, 20, 0.0025]);
  // 가격 100.0~100.9 체결: 매수·매도 → 칸 0.5로 묶기
  const prices = new Map([[100.1, [2, 1]], [100.4, [3, 0]], [100.6, [1, 5]], [100.9, [0, 4]]]);
  const B = FP.binPrices(prices, 0.5);
  check("칸 묶기: 위 칸(100.5~101) 매수 1 · 매도 9, 아래 칸(100~100.5) 매수 5 · 매도 1", B.rows.flatMap((r) => [r.lo, r.b, r.s]), [100.5, 1, 9, 100, 5, 1]);
  check("칸 묶기: 합계 매수 6 · 매도 10, 가장 큰 칸(POC) = 위 칸", [B.buy, B.sell, B.poc], [6, 10, 0]);
  const pepe = FP.binPrices(new Map([[0.0027, [1, 0]], [0.0028, [0, 1]]]), 0.0000001, 1000);
  check("1000PEPE 가격은 1000으로 나눠 차트 가격 칸에", pepe.rows.map((r) => Math.round(r.lo * 1e7)), [28, 27]);
  // 대각선 불균형: 위에서 아래로 k3 매수 30·매도 1 / k2 매수 5·매도 10 / k1 매수 2·매도 40
  const rows = [{ k: 3, b: 30, s: 1 }, { k: 2, b: 5, s: 10 }, { k: 1, b: 2, s: 40 }];
  const im = FP.imbalances(rows, 3);
  check("불균형: k3 매수 30 ≥ 아래 칸 매도 10 × 3 → 매수 강함, k1 매도 40 ≥ 위 칸 매수 5 × 3 → 매도 강함", im.flatMap((x) => [x.buy ? 1 : 0, x.sell ? 1 : 0]), [1, 0, 0, 0, 0, 1]);
  check("불균형: 비교할 칸이 비어 있으면(0) 세지 않음", FP.imbalances([{ k: 5, b: 10, s: 0 }, { k: 4, b: 0, s: 0 }], 3)[0].buy, false);
  check("받을 요청 어림: 체결 7만 5천 × 0.5 ÷ 1,000 = 38번 · 체결 수 모르면 없음", [FP.estRequests(75000, 0.5), FP.estRequests(0, 0.5) == null], [38, true]);
  const { INDICATORS, ORDER } = await import("../indicators/index.js");
  const { EXPLAIN } = await import("../indicators/explain.js");
  check("풋프린트 지표: 가격 창 · 거래량 있는 종목만 · 목록에(매물대 다음) · 설명 있음", [INDICATORS.footprint?.pane === "price" ? 1 : 0, INDICATORS.footprint?.needsVolume ? 1 : 0, ORDER.indexOf("footprint") === ORDER.indexOf("vpvr") + 1 ? 1 : 0, EXPLAIN.footprint?.one ? 1 : 0], [1, 1, 1, 1]);
  check("풋프린트: 1분에 요청 기본 40번 (바이낸스 한도 무게 2,400 중 800)", INDICATORS.footprint.params.find((p) => p.key === "rate")?.def, 40);
  const bnSrc = await (await fetch("../sources/binance.js")).text();
  check("바이낸스 체결 묶음 요청은 무게 20 · 과거 봉 받기 몫 안에서", bnSrc.includes("await takeBudget(20, true);"), true);
}

// ── 0.51.0: 풋프린트는 누른 봉만 · 2일 지난 봉은 날짜별 파일 · 한 봉 실패가 다른 봉을 막지 않음 ──
section("풋프린트 누른 봉만 · 2일 지난 봉 (0.51.0)");
{
  const FP = await import("../flow/footprint.js");
  const now = Math.floor(Date.now() / 1000);
  const mk = () => {
    const s = new FP.FootprintStore("TESTFP2", "1m", 60);
    s.subs.add(() => {}); // 켜 둔 것처럼 (실시간 연결은 안 함)
    s.gate = async () => {};
    s.save = () => {};
    s.ping = () => {};
    return s;
  };
  const s = mk();
  const tNew = now - (now % 60) - 3600; // 1시간 전 봉
  const tOld = tNew - 3 * 86400; // 3일 전 봉
  check("바이낸스 체결 API는 최근 2일만 → 3일 전 봉은 파일로, 1시간 전 봉은 요청으로", [s.isOld(s.candle(tOld)) ? 1 : 0, s.isOld(s.candle(tNew)) ? 1 : 0], [1, 0]);
  check("누르지 않은 봉은 안 받음 (자동으로 받지 않기)", s.needs(s.candle(tNew)) ? 1 : 0, 0);
  // 둘 다 누름: 앞 봉은 바이낸스가 400으로 거절 → 그 봉만 "못 받음", 다음 봉은 받음, 전체 15초 쉼 없음
  const t2 = tNew + 60;
  s.step = async (c) => {
    if (c.t === tNew) throw new Error("HTTP 400 https://fapi.binance.com/fapi/v1/aggTrades?x=1");
    c.done = true;
  };
  let arch = 0;
  s.fromArchive = async (c) => {
    arch++;
    c.done = true;
  };
  for (const t of [tNew, t2, tOld]) {
    s.candle(t).force = true;
    s.candle(t).db = "miss";
  }
  s.want = [{ t: tNew }, { t: t2 }, { t: tOld }];
  await s.run();
  const c1 = s.candle(tNew);
  check("400 거절 → 그 봉만 못 받음 (주소는 빼고 까닭만) · 다음 봉 다 받음 · 전체 멈춤 없음", [c1.fail.startsWith("HTTP 400") && !c1.fail.includes("http") ? 1 : 0, s.candle(t2).done ? 1 : 0, s.errAt], [1, 1, 0]);
  check("2일 지난 봉은 바이낸스에 안 묻고 날짜별 파일로 (1번)", [arch, s.candle(tOld).done ? 1 : 0], [1, 1]);
  check("못 받은 봉은 다시 누를 때까지 다시 안 물음", s.needs(c1) ? 1 : 0, 0);
  // 429(너무 많이 물음)는 전체를 15초 쉼
  const s2 = mk();
  s2.step = async () => {
    throw new Error("HTTP 429 https://fapi.binance.com/x");
  };
  s2.candle(tNew).force = true;
  s2.candle(tNew).db = "miss";
  s2.want = [{ t: tNew }];
  await s2.run();
  check("429 → 전체 15초 쉼 (그 봉은 실패로 두지 않음)", [s2.errAt > 0 ? 1 : 0, s2.candle(tNew).fail ? 1 : 0], [1, 0]);
  s.subs.clear(); // 15초 뒤 다시 하기를 끔
  s2.subs.clear();
  const { INDICATORS: IX } = await import("../indicators/index.js");
  check("풋프린트 설정에 '알아서 받을 봉'이 없어짐 (누른 봉만)", IX.footprint.params.some((p) => p.key === "auto") ? 1 : 0, 0);
}

// ── 0.50.0: 풋프린트 PC 저장 (1분 조각) ──
section("풋프린트 PC 저장 (0.50.0)");
{
  const FP = await import("../flow/footprint.js");
  const { invoke } = await import("../platform.js");
  const btc = new Map([[42000.3, [1.5, 0]], [42000.7, [0, 2]], [42003.1, [0.25, 0.5]]]);
  const e1 = FP.encodePiece(7, btc);
  check("1분 조각 글자: BTC 4만 → 1달러 칸 (42000.3 · 42000.7 → 한 칸), 0은 빈칸", e1 === "7|0|42000|0:1.5:2,3:0.25:0.5" ? 1 : 0, 1);
  const d1 = FP.decodePiece(e1);
  check("글자 → 다시: 체결 7개 · 칸 가운데 가격 42000.5 · 42003.5", [d1.n, ...[...d1.prices.keys()], ...d1.prices.get(42000.5)], [7, 42000.5, 42003.5, 1.5, 2]);
  const o = FP.decodePiece(FP.encodePiece(1, new Map([[0.9341, [3, 0]], [0.9345, [0, 1]]])));
  const bo = FP.binPrices(o.prices, 0.0005);
  const br = FP.binPrices(new Map([[0.9341, [3, 0]], [0.9345, [0, 1]]]), 0.0005);
  check("0.93 코인: 0.00001 칸으로 저장 → 화면 칸(0.0005)으로 묶으면 저장 전과 같음", bo.rows.flatMap((r) => [r.k, r.b, r.s]), br.rows.flatMap((r) => [r.k, r.b, r.s]));
  check("체결 없던 분 = '0|' · 빈 글자는 못 읽음(null)", [FP.encodePiece(0, new Map()) === "0|" ? 1 : 0, FP.decodePiece("0|")?.prices.size, FP.decodePiece("") == null ? 1 : 0], [1, 0, 1]);
  // 3분봉 하나를 받아 끝냄 → 1분 조각 3개로 저장 → 1분봉 가게가 PC에서 채움 (바이낸스에 안 물음)
  await invoke("db_delete", { sym: "TESTFP", tf: null });
  const s3 = new FP.FootprintStore("TESTFP", "3m", 180);
  const t0 = 1700000100 - (1700000100 % 180);
  const c3 = s3.candle(t0);
  s3.add(c3, { a: 1, p: 100.12, q: 1, T: t0 * 1000 + 5000, m: false });
  s3.add(c3, { a: 2, p: 100.13, q: 2, T: t0 * 1000 + 6000, m: false });
  s3.add(c3, { a: 3, p: 100.5, q: 4, T: (t0 + 150) * 1000, m: true });
  c3.done = true;
  s3.save(c3);
  clearTimeout(s3.saveTimer);
  await s3.flushSave();
  const rows = await invoke("fp_get", { sym: "TESTFP", from: t0, to: t0 + 180 });
  check("저장: 3분봉 하나 → 1분 조각 3개 (체결 없던 둘째 분 = '0|')", [rows.length, rows[1]?.[1] === "0|" ? 1 : 0, rows.map((r) => r[0] - t0)].flat(), [3, 1, 0, 60, 120]);
  const s1 = new FP.FootprintStore("TESTFP", "1m", 60);
  s1.checkDb([t0, t0 + 60, t0 + 120, t0 + 180]);
  for (let i = 0; i < 30 && !s1.candles.get(t0)?.done; i++) await new Promise((r) => setTimeout(r, 100));
  const a = s1.candles.get(t0);
  const sum = (c, k) => [...c.prices.values()].reduce((x, v) => x + v[k], 0);
  check("1분봉에서 PC로 채움: 첫 분 매수 3 · 체결 2 · 둘째 분 빈 봉 · 셋째 분 매도 4 (다 '다 받음')", [a?.done ? 1 : 0, a?.fromDb ? 1 : 0, sum(a, 0), a?.count, s1.candles.get(t0 + 60)?.done ? 1 : 0, s1.candles.get(t0 + 60)?.count, sum(s1.candles.get(t0 + 120), 1)], [1, 1, 3, 2, 1, 0, 4]);
  check("저장 안 된 분(넷째)은 PC에 없음 → 바이낸스에서 받을 차례", s1.candles.get(t0 + 180)?.db === "miss" ? 1 : 0, 1);
  await invoke("db_delete", { sym: "TESTFP", tf: null });
  // 멀리서 누르기: 봉 위아래 끝 12px 안만 봉, 연 칸 안을 누르면 닫기
  const v = new FP.FootprintView(() => null);
  v.series = { priceToCoordinate: (p) => 1000 - p * 10 };
  const bar = { h: 50, l: 40 };
  check("멀리서 누르기: 봉(y 500~600)에서 12px 안만 → 489 · 550 · 611 예, 487 · 613 아니오", [489, 550, 611, 487, 613].map((y) => (v.onCandle(bar, y) ? 1 : 0)), [1, 1, 1, 0, 0]);
  v.pickRect = { left: 100, top: 200, right: 290, bottom: 400 };
  check("연 칸 안을 누르면 닫기 (칸 밖은 아님)", [v.inPick(150, 300) ? 1 : 0, v.inPick(50, 300) ? 1 : 0, v.inPick(150, 410) ? 1 : 0], [1, 0, 0]);
  check("크게 보는 폭 190px (매도 × 매수 글자가 들어감: 칸 폭 84px 이상)", FP.PICK_W - 9 >= 84 ? 1 : 0, 1);
}

// ── 0.49.0: 자동 박스 ──
section("자동 박스 (0.49.0)");
{
  const BX = await import("../indicators/box.js");
  // 봉 만들기: 시가 = 앞 종가, 꼬리 ±0.2
  const mk = (closes) => closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { t: i * 60, o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c, v: 100 };
  });
  // 오르는 40봉(80 → 99.5) → 100~110을 오가는 89봉(16봉마다 바닥 · 그 사이 꼭대기) → 위로 나가는 12봉(111 → 122)
  const wave = (k) => {
    const m = k % 16;
    return 100 + 10 * (m <= 8 ? m / 8 : (16 - m) / 8);
  };
  const base = [];
  for (let i = 0; i < 40; i++) base.push(80 + i * 0.5);
  for (let k = 0; k <= 88; k++) base.push(wave(k));
  const tail = Array.from({ length: 12 }, (_, k) => 111 + k);
  const bars = mk([...base, ...tail]);
  const r = BX.scanBoxes(bars, {});
  const b = r.past[0];
  check("박스 찾음: 지난 박스 1개 · 위 끝 110.2 · 아래 끝 99.8 (꼬리까지) · 지금 박스 없음", [r.past.length, b?.hi, b?.lo, r.cur == null ? 1 : 0], [1, 110.2, 99.8, 1], 1e-6);
  check("박스 시작 = 첫 터치(첫 꼭대기, 48번 봉) · 찾은 봉 = 위·아래·위·아래가 확정된 74번 봉 (바닥 72 + 오른쪽 2봉)", [b.start, b.found], [48, 74]);
  check("터치: 위 5번 · 아래 5번 (꼭대기 · 바닥마다)", [b.touches.filter((t) => t.side > 0).length, b.touches.filter((t) => t.side < 0).length], [5, 5]);
  check("박스 앞 움직임 = 오른 뒤 박스", b.prior === "up" ? 1 : 0, 1);
  check("진짜 이탈: 종가 111(위 끝 밖)이 129번 봉, 뒤 3봉 내내 밖 → ▲ 이탈", [b.breakout.i, b.breakout.up ? 1 : 0, b.fakes.length], [129, 1, 0]);
  check("채점: 이탈 뒤 박스 높이(10.4)만큼 위 = 120.6에 닿음 → 목표", BX.gradeBox(b, bars).target === "hit" ? 1 : 0, 1);
  // 미래 봉 안 씀: 박스 중간(91번 봉)까지만 있어도 같은 박스를 그때 찾는다
  const p1 = BX.scanBoxes(bars.slice(0, 92), {});
  check("앞 92봉만 있어도 같은 박스 (시작 · 위 · 아래 · 찾은 봉)", [p1.cur?.start, p1.cur?.hi, p1.cur?.lo, p1.cur?.found], [b.start, b.hi, b.lo, b.found], 1e-6);
  const p2 = BX.scanBoxes(bars, {}, p1.state);
  check("새 봉만 이어서 훑어도 처음부터 훑은 것과 같음", [p2.past.length, p2.past[0]?.breakout.i, p2.cur == null ? 1 : 0], [1, 129, 1]);
  // 0.52.0: 2,000봉 제한 없앰 — 박스 뒤에 2,500봉 오르기만 해도 그 박스가 남는다
  const longBars = mk([...base, ...tail, ...Array.from({ length: 2500 }, (_, k) => 122.5 + k * 0.5)]);
  const lg = BX.scanBoxes(longBars, {});
  check("2,000봉보다 더 앞의 박스도 찾음 (기본 = 불러온 봉 전부) · 예전처럼 2,000봉만 훑으면 못 찾음", [lg.past.length, lg.past[0]?.breakout.i, BX.scanBoxes(longBars, {}, null, 2000).past.length], [1, 129, 0]);
  const boxTip = (await import("../indicators/index.js")).INDICATORS.box_auto.params.find((p) => p.key === "past")?.tip ?? "";
  check("지난 박스 설명에 2,000봉 제한 글 없음", boxTip.includes("2,000") ? 1 : 0, 0);
  // 가짜 이탈: 꼭대기(96번 봉) 종가만 111.5 → 다음 봉이 다시 안
  const fk = [...base, ...tail];
  fk[96] = 111.5;
  const fb = mk(fk);
  const f = BX.scanBoxes(fb, {}).past[0];
  check("가짜 이탈: 96번 봉 ▲ 나갔다가 97번 봉에 다시 안 → 박스는 이어져 129번에 진짜 이탈", [f.fakes.length, f.fakes[0]?.i, f.fakes[0]?.up ? 1 : 0, f.fakes[0]?.back, f.breakout.i], [1, 96, 1, 97, 129]);
  check("채점: 가짜 ▲ 뒤 아래 띠(바닥)까지 감 → 반대 끝까지 1번", BX.gradeBox(f, fb).fakeOpp, 1);
  // 뒤집은 것: 내린 뒤 박스 → ▼ 이탈
  const dn = mk([...base, ...tail].map((c) => 200 - c));
  const d = BX.scanBoxes(dn, {}).past[0];
  check("뒤집으면: 내린 뒤 박스 · 위 100.2 · 아래 89.8 · ▼ 이탈", [d?.prior === "down" ? 1 : 0, d?.hi, d?.lo, d?.breakout.up ? 1 : 0], [1, 100.2, 89.8, 0], 1e-6);
  const trend = mk(Array.from({ length: 150 }, (_, i) => 100 + i * 0.4 + (i % 2) * 0.3));
  const tr = BX.scanBoxes(trend, {});
  check("한쪽으로만 가는 봉에서는 박스 없음", [tr.past.length, tr.cur == null ? 1 : 0], [0, 1]);
  const prof = BX.boxProfile(bars, b, b.end, 12);
  check("박스 안 매물대: 12칸 · 거래량 합 = 박스 봉 수 × 100", [prof.vol.length, Math.round(prof.vol.reduce((s, x) => s + x, 0))], [12, (b.end - b.start + 1) * 100]);
  const { INDICATORS, ORDER } = await import("../indicators/index.js");
  const { EXPLAIN } = await import("../indicators/explain.js");
  check("자동 박스 지표: 가격 창 · 목록에(Auto Triangle 다음) · 설명 있음", [INDICATORS.box_auto?.pane === "price" ? 1 : 0, ORDER.indexOf("box_auto") === ORDER.indexOf("triangle_auto") + 1 ? 1 : 0, EXPLAIN.box_auto?.one ? 1 : 0], [1, 1, 1]);
  const dbSrc = await (await fetch("../ui/drawbar.js")).text();
  const cellSrc = await (await fetch("../ui/cell.js")).text();
  check("그리기 막대에 Auto Box 버튼 · 박스를 네모 그림으로 고정", [dbSrc.includes('toggleAuto("box_auto")') ? 1 : 0, cellSrc.includes('type: "rect", pts, color: "#5ec8d8"') ? 1 : 0], [1, 1]);
  // 0.54.0: 번갈아 터치 기본 3 (저장된 4는 한 번만 3으로 — config.js box_touch_3)
  const cfgSrc = await (await fetch("../config.js")).text();
  check("번갈아 터치 기본 3 · 저장된 4를 한 번 옮김", [INDICATORS.box_auto.params.find((p) => p.key === "touch").def, cfgSrc.includes("box_touch_3") ? 1 : 0], [3, 1]);
  // 0.54.0 손익비: 박스 100~110, 띠 2, ATR 1, 손절 여유 0.2 → 롱 손절 99.8 · 띠 진입 102 · 가운데 105 · 반대 띠 108
  const box0 = { hi: 110, lo: 100, band: 2 };
  const free = { taker: 0, maker: 0, slip: 0 };
  const L = BX.boxRR(box0, 103, 1, { stopAtr: 0.2, r: free });
  check("손익비 롱: 손절 · 띠 진입 · 가운데 · 반대 띠 · rr1 · rr2 · 본전 승률(수수료 0)", [L.side, L.stop, L.band.entry, L.t1, L.t2, L.band.rr1, L.band.rr2, L.band.need1, L.band.need2, L.band.cost], [1, 99.8, 102, 105, 108, 3 / 2.2, 6 / 2.2, 2.2 / 5.2, 2.2 / 8.2, 0], 1e-9);
  check("지금 103에서 롱: 손절폭 3.2 → rr 0.625 · 1.5625", [L.now.entry, L.now.rr1, L.now.rr2], [103, 0.625, 1.5625], 1e-9);
  const S = BX.boxRR(box0, 107, 1, { stopAtr: 0.2, r: free });
  check("가운데 위면 숏: 손절 110.2 · 띠 진입 108 · 반대 띠 102", [S.side, S.stop, S.band.entry, S.t2, S.band.rr2], [-1, 110.2, 108, 102, 6 / 2.2], 1e-9);
  const O = BX.boxRR(box0, 112, 1, { stopAtr: 0.2, r: free });
  const M = BX.boxRR(box0, 105, 1, { stopAtr: 0.2, r: free });
  check("박스 밖(112)이면 지금 진입 없음 · 딱 가운데(105)도 지금 진입 없음 (1차 목표에 이미 닿음)", [O.now == null ? 1 : 0, M.now == null ? 1 : 0], [1, 1]);
  const F = BX.boxRR(box0, 103, 1, { stopAtr: 0.2 });
  check("수수료를 넣으면 본전 승률이 오르고 수수료 몫이 생김", [F.band.need2 > L.band.need2 ? 1 : 0, F.band.cost > 0 && F.band.cost < 1 ? 1 : 0, F.now.entry > 103 ? 1 : 0], [1, 1, 1]);
}

section("종목 찾기 거래소 탭 거래대금 100위 (0.53.0)");
{
  const OKS = await import("../sources/okx.js");
  const HLS = await import("../sources/hyperliquid.js");
  const { topPerps } = await import("../ui/picker.js");
  // OKX tickers: 거래대금 = volCcy24h(개수) × last
  const ov = OKS.parseVolumes({ data: [{ instId: "BTC-USDT-SWAP", volCcy24h: "10", last: "50000" }, { instId: "NVDA-USDT-SWAP", volCcy24h: "2000", last: "180" }, { instId: "DEAD-USDT-SWAP", volCcy24h: "0", last: "1" }] });
  check("OKX 거래대금 = 개수 × 가격 (0은 뺌)", [ov.size, ov.get("BTC-USDT-SWAP"), ov.get("NVDA-USDT-SWAP")], [2, 500000, 360000]);
  // Hyperliquid metaAndAssetCtxs: universe와 같은 순서의 dayNtlVlm, 상장 폐지는 뺌
  const hv = HLS.parseVolumes([{ universe: [{ name: "BTC" }, { name: "OLD", isDelisted: true }, { name: "xyz:NVDA" }] }, [{ dayNtlVlm: "123.5" }, { dayNtlVlm: "9" }, { dayNtlVlm: "7" }]]);
  check("Hyperliquid 거래대금 = dayNtlVlm (상장 폐지 뺌, xyz: 이름 그대로)", [hv.size, hv.get("BTC"), hv.get("xyz:NVDA"), hv.has("OLD") ? 1 : 0], [2, 123.5, 7, 0]);
  // 순위: 쪽(coin · tradfi)만, 큰 순, 1위부터 번호, 거래대금 없는 것 뺌, n위까지
  const L = [
    { id: "bn:BTCUSDT", side: "coin" },
    { id: "bn:ETHUSDT", side: "coin" },
    { id: "bn:DOGEUSDT", side: "coin" },
    { id: "bn:NEWUSDT", side: "coin" },
    { id: "bn:NVDAUSDT", side: "tradfi" },
    { id: "bn:XAUUSDT", side: "tradfi" },
    { id: "bn:BTCUSD1", side: null },
  ];
  const V = new Map([["bn:BTCUSDT", 500], ["bn:ETHUSDT", 900], ["bn:DOGEUSDT", 100], ["bn:NVDAUSDT", 50], ["bn:XAUUSDT", 80], ["bn:BTCUSD1", 9999]]);
  const tc = topPerps(L, V, "coin");
  check("코인 순위: ETH(900) → BTC(500) → DOGE(100), 거래대금 없는 NEW · USD1 짝은 안 들어감", tc.map((x) => x.id.replace("bn:", "") + x.rank + ":" + x.vol).join(" ") === "ETHUSDT1:900 BTCUSDT2:500 DOGEUSDT3:100" ? 1 : 0, 1);
  const tt = topPerps(L, V, "tradfi");
  check("TradFi 순위: 금(80) → 엔비디아(50), 코인은 안 섞임", tt.map((x) => x.id).join(" ") === "bn:XAUUSDT bn:NVDAUSDT" ? 1 : 0, 1);
  check("n위까지만 (2위까지)", topPerps(L, V, "coin", 2).length, 2);
  const many = Array.from({ length: 250 }, (_, k) => ({ id: "c" + k, side: "coin" }));
  check("기본 = 100위까지 (250개 중)", topPerps(many, new Map(many.map((x, k) => [x.id, k + 1])), "coin").length, 100);
  const src = await (await fetch("../ui/picker.js")).text();
  check("거래소 목록에 쪽 붙임: 바이낸스 TradFi · OKX 코인(instCategory 1) · Hyperliquid xyz = TradFi", [src.includes('x.type === "TRADIFI_PERPETUAL" ? "tradfi" : "coin"') ? 1 : 0, src.includes('x.cat === "1" ? "coin" : "tradfi"') ? 1 : 0, src.includes('"주식·지수·원자재", "tradfi"') ? 1 : 0], [1, 1, 1]);
}

section("큰 흐름 창 (0.54.0)");
{
  const T = await import("../trend/calc.js");
  // 글자가 섞인 값은 통째로 견준다 (check는 숫자만)
  const same = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    check(ok ? name : `${name} → 얻음 ${JSON.stringify(got)}`, [ok ? 1 : 0], [1]);
  };
  const H = 3600;
  const mkb = (cs) => cs.map((c, k) => ({ t: k * H, o: c, h: c + 0.5, l: c - 0.5, c }));
  // 1~260으로 꾸준히 오름: 50선 = 211~260 평균, 200선 = 61~260 평균, TR = 1.5
  const up = T.maState(mkb(Array.from({ length: 260 }, (_, k) => k + 1)));
  check("이평 상태 (오름): 50선 · 200선 · ↑↑ · 정배열 · ATR · 50선까지 ATR 배 · 롱 쪽 · 교차 없음", [up.m50, up.m200, up.d50, up.d200, up.order, up.atr, up.dist50, up.stage === "up" ? 1 : 0, up.cross == null ? 1 : 0], [235.5, 160.5, 1, 1, 1, 1.5, 24.5 / 1.5, 1, 1], 1e-9);
  const v = [...Array.from({ length: 300 }, (_, k) => 400 - k), ...Array.from({ length: 300 }, (_, k) => 101 + k)];
  const vs = T.maState(mkb(v));
  same("V자: 마지막 교차 = 골든 · 끝은 롱 쪽", [vs.cross?.gold ? 1 : 0, vs.stage], [1, "up"]);
  const dn = T.maState(mkb(Array.from({ length: 120 }, (_, k) => 200 - k)));
  same("봉 120개 (200선 없음): 50선만으로 숏 쪽 · 200 위치 없음 · 고점 대비 %", [dn.m200 == null ? 1 : 0, dn.above200 == null ? 1 : 0, dn.stage, Math.round(dn.fromHi * 1000)], [1, 1, "down", Math.round((81 / 200.5 - 1) * 1000)]);
  // 고점 120 → 115 (낮아짐), 저점 105 → 95 (낮아짐)
  const path = (pts) => {
    const out = [pts[0]];
    for (let k = 1; k < pts.length; k++) {
      const [a, b] = [pts[k - 1], pts[k]];
      const st = Math.abs(b - a);
      for (let j = 1; j <= st; j++) out.push(a + ((b - a) * j) / st);
    }
    return out;
  };
  const z = path([100, 120, 105, 115, 95, 110]);
  const sw = T.swingState(mkb(z));
  same("고점·저점 흐름: 고점 120→115 · 저점 105→95 = 내려가는 중", [sw.state, sw.highs.map((x) => x.p + 0), sw.lows.map((x) => x.p), sw.brk == null ? 1 : 0], ["down", [120.5, 115.5], [104.5, 94.5], 1]);
  const z2 = mkb([...z, 117]);
  same("지금 가격이 마지막 고점(115.5) 위로 → 고점 높아짐 · 저점 낮아짐 = 엇갈림", [T.swingState(z2).state, T.swingState(z2).brk], ["mixed", "up"]);
  same("두 시간봉 묶기: 같은 쪽 · 반대 = 엇갈림 · 애매 섞임", [T.combine("up", "up"), T.combine("down", "up"), T.combine("up", "mixed"), T.combine(null, "down")], ["up", "split", "mixed", "mixed"]);
  const D = 86400;
  const daily = [100, 130, 131, 100, 125, 126].map((c, k) => ({ t: k * D, o: c, h: c * 1.1, l: c, c }));
  const pumps = T.bigPumps(daily, { pct: 20, days: 30, nowT: 5 * D });
  same("최근 큰 펌핑 (+20%↑): 최근 날부터 +25% · +30%", [pumps.length, Math.round(pumps[0].pct), Math.round(pumps[1].pct), pumps[0].t], [2, 25, 30, 4 * D]);
  same("기간 2일이면 +25%만", [T.bigPumps(daily, { pct: 20, days: 2, nowT: 5 * D }).length], [1]);
  same("한국 날짜 · 요일 (2026-12-05 = 토)", [T.dayLabel(Date.UTC(2026, 11, 5) / 1000), T.dayLabel(Date.UTC(2026, 11, 5) / 1000, true)], ["12/05(토)", "26/12/05(토)"]);
  const osc = mkb(Array.from({ length: 160 }, (_, k) => 95 + 5 * Math.sin(k / 4)));
  const bx = T.boxState(osc);
  same("4시간 박스 줄: 위아래로 오가는 봉 → 박스 안 (위 ≈ 100 · 아래 ≈ 90)", [bx.kind === "in" || bx.kind === "out" ? 1 : 0, bx.hi > 99.5 && bx.hi < 101 ? 1 : 0, bx.lo > 89 && bx.lo < 90.5 ? 1 : 0], [1, 1, 1]);
  same("봉이 모자라면 박스 없음", [T.boxState(osc.slice(0, 30)).kind], ["none"]);
  // 업비트 (실제 응답 모양, 2026-12-06 일요일에 받은 것을 줄임)
  const markets = [
    { market: "KRW-BTC", korean_name: "비트코인", market_event: { warning: false, caution: {} } },
    { market: "KRW-USDT", korean_name: "테더", market_event: { warning: false, caution: {} } },
    { market: "KRW-O", korean_name: "오원익스체인지", market_event: { warning: false, caution: { PRICE_FLUCTUATIONS: false, TRADING_VOLUME_SOARING: true, DEPOSIT_AMOUNT_SOARING: false, GLOBAL_PRICE_DIFFERENCES: false, CONCENTRATION_OF_SMALL_ACCOUNTS: false } } },
    { market: "KRW-0G", korean_name: "제로지", market_event: { warning: true, caution: { GLOBAL_PRICE_DIFFERENCES: true } } },
    { market: "BTC-ETH", korean_name: "이더리움", market_event: { warning: false, caution: {} } },
  ];
  const tickers = [
    { market: "KRW-O", trade_price: 1133, acc_trade_price_24h: 906e8, signed_change_rate: -0.109 },
    { market: "KRW-BTC", trade_price: 60702000, acc_trade_price_24h: 5163e8, signed_change_rate: 0.022 },
    { market: "KRW-USDT", trade_price: 1381, acc_trade_price_24h: 1359e8, signed_change_rate: 0.002 },
    { market: "KRW-0G", trade_price: 900, acc_trade_price_24h: 5e8, signed_change_rate: 0.01 },
  ];
  const tb = T.upbitTable(markets, tickers);
  same("업비트 표: 원화만 · 거래대금 순위 · 테더 가격 · 경고 글자", [tb.rows.map((r) => r.base).join(","), tb.usdt, tb.rows.find((r) => r.base === "O").flags.join(","), tb.rows.find((r) => r.base === "0G").warn ? 1 : 0], ["BTC,USDT,O,0G", 1381, "거래량 급증", 1]);
  const o = T.upbitFor(tb, "O", 0.8255);
  check("O: 3위 · ₩906억 · 김프 = 1133 ÷ (0.8255 × 1381) − 1 · 같은 코인", [o.listed ? 1 : 0, o.rank, o.value, o.kimp, o.same ? 1 : 0], [1, 3, 906e8, 1133 / (0.8255 * 1381) - 1, 1], 1e-9);
  same("이름만 같은 다른 코인 (가격 10배) → same false · 없는 코인 → listed false", [T.upbitFor(tb, "O", 8.255).same ? 1 : 0, T.upbitFor(tb, "PEPE", 1).listed ? 1 : 0], [0, 0]);
  same("상위 알트: 비트·테더 빼고 순위는 전체 순위 그대로", [T.topAlts(tb, 10).map((r) => `${r.base}${r.rank}`).join(",")], ["O3,0G4"]);
  same("차트 종목 → 업비트 이름 (1000 배수 · 하이퍼리퀴드 k · 주식 선물 제외)", [JSON.stringify(T.upbitBase("bn:1000PEPEUSDT")), JSON.stringify(T.upbitBase("ok:O-USDT-SWAP")), JSON.stringify(T.upbitBase("hl:kPEPE")), T.upbitBase("hl:xyz:TSLA"), T.upbitBase("NVDA")], ['{"base":"PEPE","mult":1000}', '{"base":"O","mult":1}', '{"base":"PEPE","mult":1000}', null, null]);
  same("원화 짧게", [T.wonShort(906e8), T.wonShort(1.23e12), T.wonShort(3.4e7)], ["906억", "1.2조", "3,400만"]);
  const mainSrc = await (await fetch("../main.js")).text();
  same("큰 흐름 창은 처음 누를 때만 불러옴 (main.js 맨 위에서 안 부름)", [/^import .*trend\//m.test(mainSrc) ? 1 : 0, mainSrc.includes('import("./trend/panel.js")') ? 1 : 0], [0, 1]);
}

// ── 0.55.0: 🎯 청산 지도 (liqmap/) ──
section("청산 지도 (0.55.0)");
{
  const L = await import("../liqmap/calc.js");
  const same = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    check(ok ? name : `${name} → 얻음 ${JSON.stringify(got)}`, [ok ? 1 : 0], [1]);
  };
  // 종목 이름
  same("묶음 단위 떼기 (1000PEPE · 1000000BOB · 1MBABYDOGE · 1INCH는 그대로)", ["1000PEPE", "1000000BOB", "1MBABYDOGE", "1INCH", "BTC"].map((s) => { const r = L.splitMult(s); return `${r.coin}×${r.mult}`; }), ["PEPE×1000", "BOB×1000000", "BABYDOGE×1000000", "1INCH×1", "BTC×1"]);
  const co = (id) => { const c = L.coinOf(id); return c && [c.coin, c.mult, c.ex, c.inst, c.dex].join("|"); };
  same("차트 종목 → 코인 (바이낸스 · OKX · 하이퍼리퀴드 k · xyz:, 주식 · USDC는 없음)", ["bn:1000PEPEUSDT", "ok:BTC-USDT-SWAP", "hl:kPEPE", "hl:xyz:TSLA", "hl:BTC", "NVDA", "bn:BTCUSDC"].map(co), ["PEPE|1000|binance|1000PEPEUSDT|", "BTC|1|okx|BTC-USDT-SWAP|", "PEPE|1000|hl|kPEPE|", "TSLA|1|hl|xyz:TSLA|xyz", "BTC|1|hl|BTC|", null, null]);
  const names = new Set(["BTC", "kPEPE", "xyz:TSLA"]);
  same("하이퍼리퀴드 이름 찾기 (BTC · kPEPE ×1000 · xyz:TSLA · 없는 O)", ["bn:BTCUSDT", "bn:1000PEPEUSDT", "ok:TSLA-USDT-SWAP", "ok:O-USDT-SWAP", "hl:kPEPE"].map((id) => { const r = L.hlNameFor(L.coinOf(id), names); return r && `${r.name}×${r.mult}`; }), ["BTC×1", "kPEPE×1000", "xyz:TSLA×1", null, "kPEPE×1000"]);
  same("같은 코인 가격 확인 (5% 안만): 100 vs 104 같음 · 원유 85 vs 콜게이트 98 다름", [L.samePx(100, 104), L.samePx(85, 98)], [true, false]);

  // 실제 청산 메시지
  const bnMsg = { stream: "!forceOrder@arr", data: { e: "forceOrder", E: 1765000000123, o: { s: "1000PEPEUSDT", S: "SELL", o: "LIMIT", f: "IOC", q: "100000", p: "0.00500", ap: "0.00510", X: "FILLED", l: "100000", z: "100000", T: 1765000000100 } } };
  const b1 = L.parseBinanceLiq(JSON.stringify(bnMsg));
  check("바이낸스 청산: SELL = 롱 청산 · 1000PEPE 가격 ÷1000 · 달러 = 평균가 × 체결량", [b1.length, b1[0].side, b1[0].ex, b1[0].px * 1e6, b1[0].usd, b1[0].t], [1, 1, 1, 5.1, 510, 1765000000100], 1e-6);
  const b2 = L.parseBinanceLiq({ data: { e: "forceOrder", E: 1, o: { s: "BTCUSDT", S: "BUY", q: "0.5", p: "89000", ap: "90000", z: "0.5", T: 2 } } });
  same("바이낸스 BUY = 숏 청산 · USDC 종목 · 표시 가격 글은 건너뜀", [b2[0].side, b2[0].usd, L.parseBinanceLiq({ data: { e: "forceOrder", o: { s: "BTCUSDC", S: "SELL", ap: "1", z: "1" } } }).length, L.parseBinanceLiq({ data: { e: "markPriceUpdate", s: "BTCUSDT", p: "1" } }).length, L.parseBinanceLiq("{깨진").length], [-1, 45000, 0, 0, 0]);
  const okMsg = { arg: { channel: "liquidation-orders", instType: "SWAP" }, data: [{ instId: "BTC-USDT-SWAP", instType: "SWAP", details: [{ bkLoss: "0", bkPx: "90000", posSide: "long", side: "sell", sz: "20", ts: "1765000000200" }, { bkPx: "91000", posSide: "net", side: "buy", sz: "10", ts: "1765000000300" }] }, { instId: "ZZZ-USDT-SWAP", details: [{ bkPx: "1", posSide: "long", side: "sell", sz: "5", ts: "1" }] }] };
  const o1 = L.parseOkxLiq(JSON.stringify(okMsg), new Map([["BTC-USDT-SWAP", 0.01]]));
  check("OKX 청산: 계약 수 × ctVal · long = 롱 청산 · net+buy = 숏 청산 · ctVal 모르는 종목은 뺌", [o1.length, o1[0].side, o1[0].usd, o1[1].side, o1[1].usd, o1[0].ex, o1[1].t], [2, 1, 18000, -1, 9100, 2, 1765000000300], 1e-6);
  same("OKX pong · 다른 채널은 없음", [L.parseOkxLiq("pong", new Map()).length, L.parseOkxLiq({ arg: { channel: "tickers" }, data: [] }, new Map()).length], [0, 0]);

  // 하이퍼리퀴드
  const tr = { channel: "trades", data: [{ coin: "BTC", side: "B", px: "90000", sz: "0.1", time: 1, users: ["0xAbC0000000000000000000000000000000000001", "0x0000000000000000000000000000000000000002"] }, { coin: "ETH", px: "3000", sz: "1", users: ["0x0000000000000000000000000000000000000003", "0x0000000000000000000000000000000000000004"] }, { coin: "BTC", px: "1", sz: "1", users: ["bad", "0x12"] }] };
  same("하이퍼리퀴드 체결 → 주소 (그 코인만 · 소문자 · 사는 쪽 · 파는 쪽 둘 다 · 이상한 주소는 뺌)", L.hlTradeUsers(JSON.stringify(tr), "BTC"), [["0xabc0000000000000000000000000000000000001", 9000], ["0x0000000000000000000000000000000000000002", 9000]]);
  const st = { assetPositions: [{ position: { coin: "ETH", szi: "1" } }, { position: { coin: "BTC", szi: "-0.5", entryPx: "90000", liquidationPx: "99000", leverage: { type: "cross", value: 10 }, positionValue: "45500" } }] };
  same("포지션: 숏 −0.5 · 청산가 99000 · 교차 10배", L.hlPosition(st, "BTC"), { szi: -0.5, entry: 90000, liq: 99000, lev: 10, cross: true, usd: 45500 });
  same("청산가 없음(null) = 담보 넉넉 · 크기 0 = 포지션 없음", [L.hlPosition({ assetPositions: [{ position: { coin: "BTC", szi: "1", entryPx: "1", liquidationPx: null, leverage: { type: "isolated", value: 2 }, positionValue: "1" } }] }, "BTC").liq, L.hlPosition({ assetPositions: [{ position: { coin: "BTC", szi: "0" } }] }, "BTC")], [null, null]);
  const now = 1e7;
  same("다음 주소: 처음 보는 주소 중 큰 체결 먼저", L.pickNext(new Map([["a", { seen: 5000, seenAt: now, at: 0 }], ["b", { seen: 20000, seenAt: now, at: 0 }]]), now), "b");
  const bk = new Map([
    ["c", { seen: 0, seenAt: 0, at: now - 120e3, pos: { usd: 1000 } }],
    ["d", { seen: 0, seenAt: 0, at: now - 60e3, pos: { usd: 5000 } }],
    ["e", { seen: 0, seenAt: 0, at: now - 10e3, pos: { usd: 1e6 } }],
    ["f", { seen: 1e6, seenAt: now - 700e3, at: now - 600e3, pos: null }],
  ]);
  same("다시 볼 주소: 금액 × 지난 분 (30초 안은 건너뜀 · 포지션 없던 주소는 그 뒤 체결이 없으면 안 봄)", L.pickNext(bk, now), "d");
  bk.get("f").seenAt = now;
  same("포지션 없던 주소가 다시 체결하면 먼저", L.pickNext(bk, now), "f");
  check("본 몫 = (롱 + 숏) ÷ (2 × 미결제약정), 1을 넘지 않음", [L.coverage(10, 6, 20), L.coverage(50, 50, 20)], [0.4, 1]);
  same("미결제약정 모르면 본 몫 없음", L.coverage(1, 1, 0), null);

  // 가격 칸
  const items = [
    { px: 92, usd: 10, side: 1 },
    { px: 97, usd: 5, side: 1 },
    { px: 103, usd: 7, side: -1 },
    { px: 109.99, usd: 3, side: -1 },
    { px: 110, usd: 100, side: -1 },
    { px: 89, usd: 100, side: 1 },
    { px: 95, usd: 0, side: 1 },
  ];
  const Lad = L.ladder(items, 100, { range: 0.1, rows: 4 });
  same("가격 칸 (±10% · 4칸 = 5씩): 범위 밖 · 0원은 뺌", [Lad.lo, Lad.step, Lad.long, Lad.short, Lad.max], [90, 5, [10, 5, 0, 0], [0, 0, 7, 3], 10]);
  const pos = [{ szi: 2, liq: 95 }, { szi: 1, liq: 105 }, { szi: -3, liq: 104 }, { szi: -1, liq: 99 }, { szi: 1, liq: null }];
  same("앞으로 터질 자리: 롱은 아래 · 숏은 위만 (반대쪽 · 청산가 없음은 뺌) · 금액 = 크기 × 청산가", L.futureItems(pos, 100), [{ px: 95, usd: 190, side: 1 }, { px: 104, usd: 312, side: -1 }]);
  same("하이퍼리퀴드 가격과 차트 가격 단위가 다르면 f를 곱함", L.futureItems([{ szi: 2, liq: 95 }], 200, 2), [{ px: 190, usd: 190, side: 1 }]);
  const cl = L.clusters(Lad, 100, 1);
  check("큰 덩어리: 아래 롱 92.5 (−7.5%) · 위 숏 102.5 (+2.5%)", [cl.below.length, cl.below[0].px, cl.below[0].usd, cl.below[0].pct, cl.above[0].px, cl.above[0].usd, cl.above[0].pct], [1, 92.5, 10, -7.5, 102.5, 7, 2.5]);
  check("연료 끝: 아래 90% → 90 · 위 90% → 110 · 위 50% → 105", [L.fuelEnd(Lad, 100, 1), L.fuelEnd(Lad, 100, -1), L.fuelEnd(Lad, 100, -1, 0.5)], [90, 110, 105]);
  same("쌓인 게 없으면 연료 끝 없음", L.fuelEnd(L.ladder([], 100, { rows: 4 }), 100, 1), null);

  // 실제 청산 점
  const recs = [
    { t: 30e3, side: 1, px: 10, usd: 100 },
    { t: 59e3, side: 1, px: 12, usd: 300 },
    { t: 60e3, side: -1, px: 11, usd: 50 },
    { t: 500e3, side: 1, px: 9, usd: 10 },
    { t: -1000, side: 1, px: 9, usd: 999 },
  ];
  same("봉마다 쪽마다 점 하나 (달러 가중 평균가 × f · 첫 봉 전은 뺌)", L.perBar(recs, [0, 60, 120], 2), [{ i: 0, side: 1, px: 23, usd: 400 }, { i: 1, side: -1, px: 22, usd: 50 }, { i: 2, side: 1, px: 18, usd: 10 }]);
  same("기록 합 (그 시각부터)", L.sumSince(recs, 59e3), { long: 310, short: 50 });

  // 펀딩 · 미결제약정
  check("펀딩 8시간 기준: 4시간 주기 ×2 · 1시간 주기 ×8", [L.to8h(0.0001, 4), L.to8h(0.0001, 1), L.to8h(0.0001, 8)], [0.0002, 0.0008, 0.0001]);
  same("주기를 모르면 NaN", [L.to8h(NaN, 8), L.to8h(0.0001, 0)].map(Number.isNaN), [true, true]);
  same("쏠림 말 (0.01% 보통 · 0.025% 롱 쪽 · 0.035% 롱 과열 · 0.1% 롱 아주 과열 · −0.015% 숏 쪽 · −0.03% 숏 과열 · −0.06% 숏 아주 과열)", [0.0001, 0.00025, 0.00035, 0.001, -0.00015, -0.0003, -0.0006].map((r) => L.fundingKind(r).k).concat([L.fundingKind(NaN)]), ["flat", "long1", "long2", "long3", "short1", "short2", "short3", null]);
  const ser = [[0, 1], [100, 2], [200, 3]];
  same("가까운 시각 값 (멀면 NaN)", [L.valueAt(ser, 140, 50), Number.isNaN(L.valueAt(ser, 400, 50))], [2, true]);
  const nowT = 10 * 3600e3;
  const H1 = 3600e3;
  const oc = L.oiChange([
    [[nowT - H1, 100], [nowT - 60e3, 110]],
    [[nowT - H1, 200], [nowT, 220]],
    [[nowT - H1, 10], [nowT - 40 * 60e3, 20]],
    [],
    [[nowT, 5]],
  ], H1, nowT);
  check("미결제약정 1시간 변화: 지금 값이 30분 안이고 1시간 전 값도 있는 거래소만 (2곳, 300 → 330 = +10%)", [oc.n, oc.pct], [2, 10]);
  same("가격 · 미결제약정 읽기 6가지", [[1, 0.2], [0.1, 2], [2, 3], [2, -3], [-2, 3], [-2, -3], [NaN, 1]].map(([p, o]) => L.oiRead(p, o)), ["포지션 수는 거의 그대로", "가격은 그대로인데 포지션이 늘어요 (쌓이는 중)", "오르면서 새 포지션이 늘어요", "오르면서 포지션이 줄어요 (숏 정리 · 청산 쪽)", "내리면서 새 포지션이 늘어요", "내리면서 포지션이 줄어요 (롱 정리 · 청산 쪽)", null]);

  // 보기
  same("원화 줄여 쓰기", [1.35e9, 8e8, 1.5e7, 7e6, 8e5, 1.23e12, 2.5e10, 0].map(L.wonText), ["13.5억", "8억", "1.5천만", "700만", "80만", "1.2조", "250억", "0"]);
  same("남은 시간", [L.leftText(7509e3), L.leftText(570e3), L.leftText(0)], ["2:05:09", "9:30", "곧"]);

  // 따로 떼어 둔 기능: main.js 맨 위에서 liqmap/을 불러오지 않는다 → 이 폴더가 깨져도 차트는 켜진다
  const mainSrc = await (await fetch("../main.js")).text();
  same("청산 지도는 버튼 · 기록 시작 때만 불러옴 (main.js 맨 위 import 없음)", [/^import[^\n]*liqmap\//m.test(mainSrc) ? 1 : 0, mainSrc.includes('import("./liqmap/panel.js")') ? 1 : 0, mainSrc.includes('import("./liqmap/hub.js")') ? 1 : 0], [0, 1, 1]);

  // 작업 칸: 뜨면 "준비됨", 기록 · 하이퍼리퀴드 둘 다 끄면 연결 0개
  const wk = await new Promise((res) => {
    const w = new Worker(new URL("../liqmap/worker.js", import.meta.url), { type: "module" });
    const end = (v) => (clearTimeout(t), w.terminate(), res(v));
    const t = setTimeout(() => end(null), 6000);
    w.onmessage = (e) => {
      if (e.data?.type === "ready") w.postMessage({ type: "set", rec: false, hl: null });
      else if (e.data?.type === "status") end(e.data.st);
    };
    w.onerror = () => end(null);
  });
  same("작업 칸(worker.js)이 뜨고 상태를 보냄 · 끄면 거래소 3곳 모두 연결 안 함", wk ? ["binance", "okx", "hl"].map((k) => wk[k]?.state) : null, ["off", "off", "off"]);
}

// ── 0.56.0: 한투 실시간 체결 → 국내 주식 풋프린트 (flow/kis.js) ──
section("한투 실시간 체결 → 국내 주식 풋프린트 (0.56.0)");
{
  const K = await import("../flow/kis.js");
  const FP = await import("../flow/footprint.js");
  const yes = (v) => (v ? 1 : 0);
  const same = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    check(ok ? name : `${name} → 얻음 ${JSON.stringify(got)}`, [ok ? 1 : 0], [1]);
  };
  check("국내 주식만 종목코드: 005930.KS · 247540.KQ / 코스피 지수 · 미국 · 바이낸스는 없음", [K.krCodeOf({ kind: "kr", id: "005930.KS" }), K.krCodeOf({ kind: "kr", id: "247540.KQ" })].map(Number).concat([K.krCodeOf({ kind: "index", id: "^KS11" }), K.krCodeOf({ kind: "us", id: "AAPL" }), K.krCodeOf({ kind: "kr", id: "bn:005930" })].map((x) => (x == null ? 0 : 1))), [5930, 247540, 0, 0, 0]);
  const t0 = 1795996800; // 2026-11-30 (월) 09:00 한국 시간
  const at = (hh, mm) => t0 + ((hh - 9) * 60 + mm) * 60; // 그날 한국 시각
  check("장중 1분: 09:00 · 15:30 예 / 08:59 · 15:31 · 토요일 09:00 아니오", [K.sessionMinute(t0), K.sessionMinute(t0 + 390 * 60), K.sessionMinute(t0 - 60), K.sessionMinute(t0 + 391 * 60), K.sessionMinute(t0 - 2 * 86400)].map(yes), [1, 1, 0, 0, 0]);
  check("거래 시간 (0.57.0): 08:00 · 08:49 · 15:40 · 19:59 예 / 07:59 · 08:50 · 15:20 · 15:39 · 20:00 아니오", [at(8, 0), at(8, 49), at(15, 40), at(19, 59), at(7, 59), at(8, 50), at(15, 20), at(15, 39), at(20, 0)].map(K.sessionMinute).map(yes), [1, 1, 1, 1, 0, 0, 0, 0, 0]);
  check("연결 시간 (0.57.0): 07:58 ~ 20:01:59 (평일)", [K.connectWindow(at(7, 58) * 1000), K.connectWindow((at(7, 58) - 1) * 1000), K.connectWindow((at(20, 1) + 59) * 1000), K.connectWindow(at(20, 2) * 1000), K.connectWindow((t0 + 86400 * 5) * 1000)].map(yes), [1, 0, 1, 0, 0]);
  check("모을 체결 (0.57.0): 08:00 ~ 19:59:59 평일 (장 구분과 상관없이)", [at(8, 0) - 1, at(8, 0), at(20, 0) - 1, at(20, 0), t0 - 2 * 86400].map((t) => K.keepTrade({ t })).map(yes), [0, 1, 1, 0, 0]);

  // 가짜 시계 + 가짜 저장
  let now = (t0 - 120) * 1000;
  const saved = [];
  const rec = new K.KisRecorder({ now: () => now, put: async (sym, rows) => saved.push(...rows.map((r) => [sym, ...r])) });
  rec.status({ ok: true, msg: "connected" });
  rec.status({ ok: true, msg: "sub", code: "005930" });
  rec.status({ ok: true, msg: "sub", code: "000660" });
  const T = (sec, p, q, d, c = "005930", k = "20") => ({ c, t: t0 + sec, p, q, d, n: 1, k });
  rec.trades([T(0, 71900, 100, 3), T(1, 71900, 10, 1), T(30, 71800, 4, 5), T(40, 71950, 7, 1, "005930", "31")]);
  now = (t0 + 64) * 1000;
  rec.tick();
  const early = rec.minute("005930", t0).saved;
  rec.trades([T(62, 71900, 1, 1)]); // 거래소 시각이 09:01을 지남 → 09:00을 닫는다
  rec.tick();
  clearTimeout(rec.saveTimer);
  await rec.flush();
  const r0 = saved.find((r) => r[0] === "KRX:005930" && r[1] === t0);
  const d0 = r0 ? FP.decodePiece(r0[2]) : null;
  const sum = (x, i) => [...x.prices.values()].reduce((a, v) => a + v[i], 0);
  check("09:00을 다 본 뒤 닫음 (거래소 시각이 1분을 넘기 전엔 안 닫음) · 장 구분 31도 넣음 (0.57.0) · 동시호가 100주는 반반", [yes(early), d0?.n, d0 && sum(d0, 0), d0 && sum(d0, 1)], [0, 4, 67, 54]);
  check("체결이 없던 종목(000660): 그날 첫 체결 전에는 빈 1분을 안 씀", saved.filter((r) => r[0] === "KRX:000660").length, 0);
  now = (t0 + 125) * 1000;
  rec.trades([T(130, 180000, 3, 1, "000660")]); // 09:02:10 그 종목 그날 첫 체결 → 앞서 닫힌 09:00 빈 1분 저장
  rec.tick(); // 거래소 시각이 09:02를 지남 → 09:01을 닫는다 (000660은 체결 없던 장중 1분 → '0|')
  clearTimeout(rec.saveTimer);
  await rec.flush();
  check("그날 첫 체결이 오면 앞서 닫힌 장중 빈 1분을 '0|'로 (09:00 · 09:01)", saved.filter((r) => r[0] === "KRX:000660").map((r) => (r[2] === "0|" ? r[1] - t0 : -1)), [0, 60]);
  rec.status({ ok: false, msg: "연결이 끊김" }); // 09:02 도중 끊김 → 09:02는 저장 안 함
  rec.trades([T(150, 71900, 2, 1)]);
  now = (t0 + 300) * 1000;
  rec.tick();
  clearTimeout(rec.saveTimer);
  await rec.flush();
  check("끊긴 1분(09:02)은 저장 안 함 · 끊기기 전 1분(09:01)은 저장", [yes(saved.some((r) => r[0] === "KRX:005930" && r[1] === t0 + 120)), yes(saved.some((r) => r[0] === "KRX:005930" && r[1] === t0 + 60))], [0, 1]);
  const before = saved.length;
  rec.trades([T(5, 71000, 9, 1)]); // 이미 닫아 저장한 09:00에 늦게 온 체결
  clearTimeout(rec.saveTimer);
  await rec.flush();
  const again = saved.slice(before).find((r) => r[0] === "KRX:005930" && r[1] === t0);
  const d1 = again ? FP.decodePiece(again[2]) : null;
  check("늦게 온 체결 (0.57.0): 이미 닫은 09:00에 더해서 다시 저장 (n 4 → 5, 매수 +9)", [rec.minute("005930", t0).n, d1?.n, d1 && sum(d1, 0)], [5, 5, 76]);
  const tail = K.krTail(rec, "005930", (t0 + 300) * 1000);
  same("지금 봉 잇기 (krTail): 다 본 1분만 (09:00 · 09:01, 끊긴 09:02 뺌) · 늦게 온 09:00:05 체결은 종가를 안 바꿈", [tail.map((k) => k.t - t0), tail[0] && [tail[0].o, tail[0].h, tail[0].l, tail[0].c, tail[0].v]], [[0, 60], [71900, 71950, 71000, 71950, 130]]);
  check("krTail: 모르는 종목 · 10분 지난 1분은 안 줌", [K.krTail(rec, "123456", (t0 + 300) * 1000).length, K.krTail(rec, "005930", (t0 + 1300) * 1000).length], [0, 0]);

  // 풋프린트 손잡이: 메모리(이번에 모은 것) + PC(전에 모은 것)
  const pcRows = [0, 1, 2, 3, 4].map((m) => [t0 + 600 + m * 60, FP.encodePiece(2, new Map([[71500, [1, 2]]]))]);
  const fp = K.openKisFootprint("005930", "5m", 300, null, rec, async ({ sym, from, to }) => (sym === "KRX:005930" ? pcRows.filter((r) => r[0] >= from && r[0] < to) : []));
  fp.want([{ t: t0 }, { t: t0 + 300 }, { t: t0 + 600 }]);
  check("PC에서 찾는 중", yes(fp.state(t0 + 600) === "checking"), 1);
  await new Promise((r) => setTimeout(r, 0));
  const c5 = fp.candle(t0);
  check("5분봉 09:00: 모은 1분(09:00 · 09:01 저장, 09:02 일부) → 일부만 · 체결 수 합", [yes(fp.state(t0) === "part"), c5.count, Math.round(fp.progress(t0) * 100)], [1, 7, 40]);
  check("5분봉 09:10: PC에 1분 5개 다 있음 → 다 있음 (PC에서)", [yes(fp.state(t0 + 600) === "ok"), yes(fp.fromDb(t0 + 600)), fp.candle(t0 + 600).count], [1, 1, 10]);
  check("모은 것 없는 봉 → 안 그림(none)", yes(fp.state(t0 + 300) === "none"), 1);
  const fp1 = K.openKisFootprint("005930", "1m", 60, null, rec, async () => []);
  check("1분봉 09:00 · 09:01 다 있음, 09:02 일부", [fp1.state(t0), fp1.state(t0 + 60), fp1.state(t0 + 120)].map((s) => ["ok", "part", "none"].indexOf(s)), [0, 0, 1]);
  const fpk = K.openKisFootprint("005930", "5m", 300, null, rec, async () => [], { keep: (mt) => mt !== t0 + 60 });
  check("keep (0.57.0): 뺀 1분(09:01)은 봉에 안 넣고 셀 때도 뺌", [fpk.candle(t0).count, Math.round(fpk.progress(t0) * 100)], [6, 25]);
  fp.dispose();
  fp1.dispose();
  fpk.dispose();

  // 설정 · 연결부: 한투 주소는 Rust에만, 화면은 접속 명령 4개만
  const src = await (await fetch("../flow/kis.js")).text();
  check("화면 코드에 한투 주소 · 키 이름이 없음 (Rust kis.rs만 부름)", [/koreainvestment|oauth2|appsecret\s*:/i.test(src.replace(/invoke\("kis_save_key", \{ appkey, appsecret, demo: !!demo \}\)/, "")) ? 1 : 0, (src.match(/invoke\("kis_[a-z_]+"/g) ?? []).length], [0, 4]);
}

// ── 0.57.0: 한투 1분봉 → 국내 주식 분봉 (sources/kis.js, core/intraday.js) ──
section("한투 1분봉 → 국내 분봉 (0.57.0)");
{
  const KS = await import("../sources/kis.js");
  const I = await import("../core/intraday.js");
  const SY = await import("../core/symbols.js");
  const SE = await import("../core/session.js");
  const { invoke } = await import("../platform.js");
  const yes = (v) => (v ? 1 : 0);
  const same = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    check(ok ? name : `${name} → 얻음 ${JSON.stringify(got)}`, [ok ? 1 : 0], [1]);
  };
  const t0 = 1795996800; // 2026-11-30 (월) 09:00 한국 시간
  const at = (hh, mm) => t0 + ((hh - 9) * 60 + mm) * 60;
  same("한국 날짜 · 시각 글자 (한투 요청): 09:00 → 20261130 · 090000, 23:59:59 → 그날", [KS.kstStamp(t0), KS.kstStamp(at(23, 59) + 59)], [{ ymd: "20261130", hms: "090000" }, { ymd: "20261130", hms: "235959" }]);
  const kr = SY.describe("005930.KS");
  same("국내 주식 정보: 정규장 09:00 ~ 15:40 (종가 단일가 포함) · 프리 기준 08:00", [SY.KR_RTH, kr.rth, kr.extAnchor], [[32400, 56400], [32400, 56400], 28800]);
  same("종목코드: 국내 주식만", [KS.codeOf(kr), KS.codeOf(SY.describe("^KS11")), KS.codeOf(SY.describe("AAPL"))].map((x) => x ?? "-"), ["005930", "-", "-"]);
  const was = KS.keyInfo();
  KS.setKey({ saved: true });
  const withKey = [KS.kisFor(kr), I.baseTf(kr, "1h", true), I.baseTf(kr, "4h", true), I.baseTf(kr, "1h", false), I.baseTf(kr, "15m", true)];
  KS.setKey({ saved: false });
  const noKey = [KS.kisFor(kr), I.baseTf(kr, "1h", true)];
  KS.setKey(was);
  same("저장 봉: 한투 + 프리·애프터면 1시간 · 4시간봉도 5분봉에서 / 정규장만이면 1시간봉 (예전 야후 2년과 이어짐)", [...withKey, ...noKey].map((x) => (x === true ? 1 : x === false ? 0 : x)), [1, "5m", "5m", "1h", "5m", 0, "1h"]);
  same("미국 주식은 그대로 (알파카 5분봉)", I.baseTf(SY.describe("AAPL"), "1h", true), I.baseTf(SY.describe("AAPL"), "1h", false));
  // 한투 1분봉 모양: 프리 08:00~08:02, 정규 09:00~09:05, 종가 15:30, 애프터 15:40
  const bar = (t, c, v = 10) => ({ t, o: c, h: c + 1, l: c - 1, c, v });
  const rows = [bar(at(8, 0), 100), bar(at(8, 1), 101), bar(at(8, 2), 102), ...[0, 1, 2, 3, 4, 5].map((m) => bar(at(9, m), 110 + m)), bar(at(15, 30), 130, 500), bar(at(15, 40), 131)];
  const { m5, h1 } = I.kisDerive(rows);
  same("5분봉 = 1분봉 전부 (프리 · 애프터 포함)", m5.map((k) => [k.t - t0, k.o, k.c, k.v]), [[-3600, 100, 102, 30], [0, 110, 114, 50], [300, 115, 115, 10], [23400, 130, 130, 500], [24000, 131, 131, 10]]);
  same("1시간봉 = 정규장만 (09:00 ~ 15:39: 종가 단일가 15:30 넣고 프리 08시 · 애프터 15:40 뺌)", h1.map((k) => [k.t - t0, k.o, k.c, k.v]), [[0, 110, 115, 60], [21600, 130, 130, 500]]);
  const sat = at(9, 0) - 2 * 86400;
  check("프리·애프터 열림 (한투 국내): 평일 08:00 ~ 20:00 / 07:58 · 20:02 · 토요일 아니오", [at(8, 0), at(19, 59), at(7, 58), at(20, 2), sat].map((t) => SE.krExtOpen(kr, t)).map(yes), [1, 1, 0, 0, 0]);
  const sp = (t, ext) => SE.tradingSpan(kr, t, ext);
  same("봉 마감 타이머 거래 시간: 프리·애프터면 08:00 ~ 20:00, 아니면 09:00 ~ 15:30", [sp(at(8, 30), true) && [sp(at(8, 30), true).open - t0, sp(at(8, 30), true).close - t0], sp(at(8, 30), false), sp(at(10, 0), false) && sp(at(10, 0), false).close - t0], [[-3600, 39600], null, 23400]);
  // 개발 서버도 Rust처럼 거절 (0.38.1 규칙): 글자가 아닌 시각 · 없는 날짜
  const err = async (a) => {
    try {
      await invoke("kis_minutes", a);
      return "통과";
    } catch (e) {
      return /invalid args|형식/.test(String(e?.message ?? e)) ? "거절" : String(e?.message ?? e).slice(0, 20);
    }
  };
  same("kis_minutes: 숫자 시각 · 13월 · 5자리 코드 · 시장 빠짐은 거절", [await err({ code: "005930", date: "20261130", hour: 90000, market: "J" }), await err({ code: "005930", date: "20261330", hour: "090000", market: "J" }), await err({ code: "05930", date: "20261130", hour: "090000", market: "J" }), await err({ code: "005930", date: "20261130", hour: "090000" })], ["거절", "거절", "거절", "거절"]);
  // 하루 한 번 장 구분 기록 (app.log): 20:03에 한 줄
  const KF = await import("../flow/kis.js");
  const lines = [];
  let nowMs = at(8, 0) * 1000;
  const rec = new KF.KisRecorder({ now: () => nowMs, log: (s) => lines.push(s) });
  rec.trades([{ c: "005930", t: at(8, 10), p: 70000, q: 5, d: 1, n: 1, k: "11" }, { c: "005930", t: at(16, 0), p: 70100, q: 7, d: 5, n: 2, k: "31" }, { c: "005930", t: at(16, 1), p: 70100, q: 3, d: 5, n: 1, k: "31" }]);
  nowMs = at(20, 2) * 1000;
  rec.tick();
  const n0 = lines.length;
  nowMs = at(20, 3) * 1000;
  rec.tick();
  rec.tick();
  same("장 구분 기록: 20:03에 한 번만 · 시간대:코드 건/주", [n0, lines.length, lines[0]?.split(": ")[1]], [0, 1, "005930 애프터:31 3/10 · 005930 프리:11 1/5"]);
  const ssrc = await (await fetch("../sources/kis.js")).text();
  same("sources/kis.js: 한투 주소 없음 · Rust 명령은 kis_minutes · kis_key_status만", [yes(/koreainvestment|oauth2|appsecret/i.test(ssrc)), [...new Set(ssrc.match(/invoke\("kis_[a-z_]+"/g) ?? [])].sort().join(",")], [0, 'invoke("kis_key_status",invoke("kis_minutes"']);
}

// ── 0.57.1: 정규장은 KRX, 프리 · 애프터는 넥스트레이드 (사용자: "정규장은 KRX") ──
section("한투 KRX · 넥스트레이드 나눠 받기 (0.57.1)");
{
  const KS = await import("../sources/kis.js");
  const KF = await import("../flow/kis.js");
  const I = await import("../core/intraday.js");
  const SR = await import("../core/series.js");
  const SY = await import("../core/symbols.js");
  const { invoke } = await import("../platform.js");
  const yes = (v) => (v ? 1 : 0);
  const same = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    check(ok ? name : `${name} → 얻음 ${JSON.stringify(got)}`, [ok ? 1 : 0], [1]);
  };
  const t0 = 1795996800; // 2026-11-30 (월) 09:00 한국 시간
  const at = (hh, mm) => t0 + ((hh - 9) * 60 + mm) * 60;
  same(
    "1분봉 시장: 09:00 ~ 15:39 KRX(J) · 그 밖 넥스트레이드(NX)",
    [at(7, 59), at(8, 0), at(8, 59), at(9, 0), at(15, 30), at(15, 39), at(15, 40), at(19, 59)].map(I.kisMarketAt),
    ["NX", "NX", "NX", "J", "J", "J", "NX", "NX"]
  );
  same(
    "다음에 물을 시각: KRX 09:00 끝 → 전날 15:39 (종가 봉이 15:32로 늦은 날도 있음) · 10:00 → 09:59 · 16:30 → 15:39 / 넥스트레이드 15:40 끝 → 08:59 · 08:00 → 07:59 · 16:00 → 15:59",
    [I.kisNextAt("J", at(9, 0)), I.kisNextAt("J", at(10, 0)), I.kisNextAt("J", at(16, 30)), I.kisNextAt("J", at(15, 33)), I.kisNextAt("NX", at(15, 40)), I.kisNextAt("NX", at(8, 0)), I.kisNextAt("NX", at(16, 0))].map((t) => t - t0),
    [-62460, 3540, 23940, 23520, -60, -3660, 25140]
  );
  same(
    "그 시장 1분이 사이에 있나 (없으면 그 줄은 안 묻는다)",
    [
      I.kisMarketBetween("J", at(15, 40), at(19, 0)),
      I.kisMarketBetween("J", at(8, 0), at(9, 0)),
      I.kisMarketBetween("J", at(8, 0), at(8, 59)),
      I.kisMarketBetween("NX", at(10, 0), at(15, 0)),
      I.kisMarketBetween("NX", at(10, 0), at(15, 40)),
      I.kisMarketBetween("NX", at(16, 0), at(17, 0)),
      I.kisMarketBetween("J", at(19, 0), at(19, 0) + 86400),
      I.kisMarketBetween("J", at(10, 0), at(9, 0)),
    ].map(yes),
    [0, 1, 0, 0, 1, 1, 1, 0]
  );
  same(
    "1시간봉 이음매: 5분봉이 09:00(또는 더 일찍)부터 있는 날은 그날 0시부터, 중간부터면 다음 날 0시부터",
    [SR.extSeam(at(9, 0)), SR.extSeam(at(8, 0)), SR.extSeam(at(9, 5))].map((t) => t - t0).concat([SR.extSeam(null)]),
    [-32400, -32400, 54000, null]
  );
  const kr = SY.describe("005930.KS");
  const us = SY.describe("AAPL");
  const was = KS.keyInfo();
  KS.setKey({ saved: true });
  const withKey = [KS.extFor(kr, {}), KS.extFor(kr, { kr_regular_only: true }), KS.extFor(kr, { regular_hours_only: true }), KS.extFor(us, {}), KS.extFor(us, { regular_hours_only: false }), KS.extFor(us, { kr_regular_only: false })];
  KS.setKey({ saved: false });
  const noKey = [KS.extFor(kr, {}), KS.extFor(kr, { regular_hours_only: false })];
  KS.setKey(was);
  same("프리·애프터 기본: 한투 국내 주식은 켜짐(kr_regular_only로 끔) · 미국 · 한투 없는 국내는 예전 설정(기본 꺼짐)", [...withKey, ...noKey].map(yes), [1, 0, 1, 0, 1, 0, 0, 1]);
  const rej = async (p) => p.then(() => "통과", (e) => (/시장/.test(String(e?.message ?? e)) ? "시장 거절" : String(e?.message ?? e).slice(0, 20)));
  same("시장은 J · NX만 (통합 UN은 화면 · 개발 서버 모두 거절)", [await rej(KS.minutesAt("005930", t0, { market: "UN" })), await rej(invoke("kis_minutes", { code: "005930", date: "20261130", hour: "090000", market: "UN" }))], ["시장 거절", "시장 거절"]);
  same(
    "모을 체결: 정규장(09:00 ~ 15:39)은 KRX만 · 그 밖은 넥스트레이드만 · 거래소 표시가 없으면 시각만",
    [
      { t: at(10, 0), x: 0 },
      { t: at(10, 0), x: 1 },
      { t: at(8, 10), x: 0 },
      { t: at(8, 10), x: 1 },
      { t: at(15, 30), x: 0 },
      { t: at(15, 39), x: 1 },
      { t: at(15, 40), x: 1 },
      { t: at(15, 40), x: 0 },
      { t: at(10, 0) },
    ].map((r) => yes(KF.keepTrade(r))),
    [1, 0, 0, 1, 1, 0, 1, 0, 1]
  );
  const lines = [];
  let nowMs = at(8, 0) * 1000;
  const rec = new KF.KisRecorder({ now: () => nowMs, log: (s) => lines.push(s) });
  rec.trades([
    { c: "005930", t: at(8, 10), p: 70000, q: 5, d: 1, n: 1, k: "11", x: 1 },
    { c: "005930", t: at(10, 0), p: 70100, q: 4, d: 5, n: 1, k: "20", x: 0 },
    { c: "005930", t: at(10, 0), p: 70100, q: 9, d: 5, n: 1, k: "20", x: 1 }, // 정규장 넥스트레이드 → 버림
  ]);
  nowMs = at(20, 3) * 1000;
  rec.tick();
  same("장 구분 기록에 거래소 (K KRX · N 넥스트레이드) · 정규장 넥스트레이드 체결은 안 셈", lines[0]?.split(": ")[1], "005930 정규:K20 1/4 · 005930 프리:N11 1/5");
  // 구독을 풀면 (한도 밖으로 밀림 · 15:35 거래소 바꾸기) 다시 구독될 때까지 저장 멈춤 → 안 받는 동안을 "체결 없음"으로 안 쓴다
  nowMs = at(15, 34) * 1000;
  const r2 = new KF.KisRecorder({ now: () => nowMs });
  r2.status({ ok: true, msg: "sub", code: "005930" });
  const c1 = r2.covering("005930", at(15, 36));
  r2.status({ ok: false, msg: "unsub", code: "005930" });
  const c2 = r2.covering("005930", at(15, 36));
  nowMs = at(15, 35) * 1000;
  r2.status({ ok: true, msg: "sub", code: "005930" });
  same("unsub이면 저장 멈춤 · 다시 sub면 그다음 1분부터", [r2.covering("005930", at(15, 36)), r2.covering("005930", at(15, 35))].map(yes).concat([c1, c2].map(yes)), [1, 0, 1, 0]);
  r2.status({ ok: true, msg: "limit", code: "051910", cap: 3 });
  same("한도 알림(limit)은 오류가 아님: 다른 종목 저장은 그대로", yes(r2.covering("005930", at(15, 36))), 1);
}

// ── 0.62.0: 🌡 분위기 카드 (mood/) ──
section("분위기 카드 (0.62.0)");
{
  const M = await import("../mood/calc.js");
  const ME = await import("../mood/events.js");
  const EV = await import("../core/events.js");
  const { parseYmd: P, DAY: D, tzOffset: off } = await import("../core/tz.js");
  const same = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    check(ok ? name : `${name} → 얻음 ${JSON.stringify(got)}`, [ok ? 1 : 0], [1]);
  };
  // 한 단어 (회의 §5-1)
  same("공포·탐욕 구간: 0~10 멸망 · 11~25 겁 · 26~55 보통 · 56~75 들뜸 · 76~ 광기", [0, 10, 11, 25, 26, 55, 56, 75, 76, 100].map(M.fgWord), ["멸망", "멸망", "겁", "겁", "보통", "보통", "들뜸", "들뜸", "광기", "광기"]);
  const w = (o) => M.moodWord(o).word;
  same("주식 차트: CNN 구간 · VIX ≥ 40 멸망 · VIX ≥ 30 최소 겁 (겁 · 멸망은 그대로)", [w({ cnn: 60, vix: 45 }), w({ cnn: 60, vix: 32 }), w({ cnn: 20, vix: 32 }), w({ cnn: 5, vix: 32 }), w({ cnn: 60, vix: 25 }), w({ cnn: 80, vix: 12 })], ["멸망", "겁", "겁", "멸망", "들뜸", "광기"]);
  same("CNN 없는 날은 VIX만: ≥ 40 멸망 · ≥ 30 겁 · 13~30 보통 · < 13 들뜸 · 없으면 모름", [w({ vix: 42 }), w({ vix: 30 }), w({ vix: 20 }), w({ vix: 13 }), w({ vix: 12.9 }), w({}), w({ coin: true, fng: null }), w({ coin: true, fng: 8, vix: 12 })], ["멸망", "겁", "보통", "보통", "들뜸", "모름", "모름", "멸망"]);

  // 기준일: 리플레이 2020-03-12 03:00 KST = 3/11 18:00 UTC = 3/11 14:00 뉴욕 → 둘 다 3/10까지 끝난 날
  const T0 = Date.UTC(2020, 2, 11, 18) / 1000;
  same("기준일 (UTC · 뉴욕): 3/12 03:00 KST는 둘 다 3/11 → 3/10까지만", [M.refDay(T0, "UTC") === P("2020-03-11"), M.refDay(T0, "America/New_York") === P("2020-03-11"), M.refDay(Date.UTC(2020, 2, 12, 3) / 1000, "America/New_York") === P("2020-03-11"), M.refDay(Date.UTC(2020, 2, 12, 4) / 1000, "America/New_York") === P("2020-03-12")], [true, true, true, true]);

  // 미래 금지: 전부 준 것과 "그때 끝난 것만" 자른 것의 결과가 같아야 한다 (기준일 봉에 미끼 값을 넣어 둔다)
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const mk = (from, to, base, vol, bait) => {
    const out = [];
    let c = base;
    for (let t = P(from); t <= P(to); t += D) {
      c = Math.max(0.5, c * (1 + (rnd() - 0.5) * vol));
      out.push({ t, o: c, h: c * (1 + rnd() * vol), l: c * (1 - rnd() * vol), c, v: 1 });
    }
    return bait ? out.map((b) => (b.t >= bait ? { ...b, c: b.c * 50, h: b.h * 50 } : b)) : out;
  };
  const S = { "BTC-USD": mk("2018-01-01", "2020-12-31", 9000, 0.08), QQQ: mk("2018-01-01", "2020-12-31", 200, 0.03), "^TNX": mk("2019-01-01", "2020-12-31", 2, 0.04), "DX-Y.NYB": mk("2019-01-01", "2020-12-31", 97, 0.01), "^VIX": mk("2019-01-01", "2020-12-31", 18, 0.15), "cboe:PC_EQUITY": mk("2019-01-01", "2020-12-31", 0.6, 0.1), "cnn:FEAR_GREED": mk("2019-01-01", "2020-12-31", 50, 0.1).map((b) => ({ ...b, c: Math.min(100, b.c) })) };
  const fng = mk("2018-02-01", "2020-12-31", 40, 0.2).map((b) => ({ ...b, c: Math.min(100, Math.round(b.c)) }));
  const funding = [];
  for (let t = P("2020-01-01") * 1000; t < P("2020-12-31") * 1000; t += 8 * 3600e3) funding.push({ fundingTime: t + (rnd() < 0.5 ? 1 : 0), fundingRate: String((rnd() - 0.3) * 0.001) });
  const ev = [
    { id: "E001", a: "2020-03-08", b: "2020-03-16", k: "코로나", t: "코로나 폭락 · 3/16 바닥", c: 1, mv: [{ s: "BTC", t: "−39.5%", d: "2020-03-12" }, { s: "QQQ", t: "−12%", d: "2020-03-16" }] },
    { id: "E002", a: "2020-02-20", b: "2020-02-21", k: "코인", t: "지난 묶음", c: 3, mv: [] },
    { id: "M001", a: "2020-03-09", b: "2020-03-09", k: "원자재", t: "유가 전쟁", c: 1, in: "E001" },
    { id: "M002", a: "2020-03-01", b: "2020-03-01", k: "연준·금리", t: "따로 손 사건", c: 2 },
    { id: "M003", a: "2020-03-20", b: "2020-03-20", k: "연준·금리", t: "미래 손 사건", c: 1 },
    { id: "B001", a: "2020-03-03", b: "2022-03-09", k: "연준·금리", t: "제로금리 (QE, 나중에 축소)", c: 1, band: 1 },
    { id: "B002", a: "2019-01-01", b: "2020-02-20", k: "코인", t: "코인 강세장 (꼭지)", c: 1, band: 1 },
    { id: "B003", a: "2020-01-01", b: "", k: "코인", t: "끝 모르는 코인 띠", c: 1, band: 1 },
  ];
  const sched = { fomc: EV.FOMC_DAYS, unscheduled: new Set(EV.FOMC_UNSCHEDULED), cancelled: EV.FOMC_CANCELLED, cpi: EV.CPI_DAYS, cpiFrom: EV.CPI_FROM };
  const NYZ = "America/New_York";
  const ended = (b, T, tz) => b.t + D - off(tz, b.t) <= T; // 그 시간대 자정에 하루가 끝났나 (calc.js와 따로 쓴 규칙)
  const cutAll = (T) => {
    const S2 = {};
    for (const [id, bars] of Object.entries(S)) S2[id] = bars.filter((b) => ended(b, T, id === "BTC-USD" ? "UTC" : NYZ));
    const ref = M.refDay(T, "UTC");
    const known = ev
      .filter((e) => P(e.a) < ref)
      .map((e) => (e.b && P(e.b) >= ref ? { ...e, b: e.band ? "" : "2099-01-01", t: e.band ? e.t.replace(/\(.*\)/, "(미래)") : "???", mv: (e.mv ?? []).filter((m) => P(m.d) < ref) } : e));
    return { S: S2, fng: fng.filter((b) => ended(b, T, "UTC")), funding: funding.filter((r) => r.fundingTime <= T * 1000), events: known, sched };
  };
  const times = [T0, Date.UTC(2020, 2, 16, 13, 30) / 1000, Date.UTC(2020, 2, 17, 0, 5) / 1000, Date.UTC(2020, 5, 1, 23, 59) / 1000, Date.UTC(2020, 1, 22, 5) / 1000];
  for (let k = 0; k < 15; k++) times.push(P("2020-01-05") + Math.floor(rnd() * 300 * D));
  const diff = times.filter((T) => JSON.stringify(M.moodAt(T, { S, fng, funding, events: ev, sched })) !== JSON.stringify(M.moodAt(T, cutAll(T))));
  same(`미래 금지: 자료를 전부 준 것 = 그때 끝난 것만 자른 것 (${times.length}개 시각, 사건 제목 · 끝 날짜를 지워도 같음)`, diff.map((T) => new Date(T * 1000).toISOString()), []);
  const bait = P("2020-03-11");
  const S3 = Object.fromEntries(Object.entries(S).map(([id, bars]) => [id, bars.map((b) => (b.t >= bait ? { ...b, c: 99, h: 1e9 } : b))]));
  const vB = M.moodAt(T0, { S: S3, fng: fng.map((b) => (b.t >= bait ? { ...b, c: 99 } : b)), events: ev, sched });
  const vA = M.moodAt(T0, { S, fng, events: ev, sched });
  same("기준일 봉(3/11)에 미끼를 넣어도 값이 안 바뀜 (3/10까지만 씀)", [vB.vix.v === vA.vix.v, vB.fng.v === vA.fng.v, vB.btc.ath.hi === vA.btc.ath.hi, vB.vix.t === P("2020-03-10")], [true, true, true, true]);
  const gap = M.moodAt(T0, { S: { ...S, "cboe:PC_EQUITY": S["cboe:PC_EQUITY"].filter((b) => b.t <= P("2019-10-04")), "^VIX": S["^VIX"].filter((b) => b.t <= P("2020-03-03")) }, sched });
  same("구멍: 마지막 값이 7일보다 오래되면 없음으로 (풋콜 2019-10 → 2020-03에 안 씀 · VIX 3/3 → 3/11엔 7일 넘음)", [gap.pc, gap.vix, M.moodAt(T0, { S: { ...S, "^VIX": S["^VIX"].filter((b) => b.t <= P("2020-03-04")) }, sched }).vix?.t === P("2020-03-04")], [null, null, true]);
  const f0 = M.fundingDay(funding, P("2020-03-11"), T0);
  same("펀딩비: 기준일 전날 UTC 하루 정산 3번 (08 · 16 · 다음 00시), 기준 시각 뒤 정산은 안 씀", [f0.n, M.fundingDay(funding, P("2020-03-11"), P("2020-03-10") + 17 * 3600).n], [3, 2]);

  // 사건이 보이는 때 (회의 §5-2 · §5-3)
  const at = (s, o) => M.eventsAt(ev, P(s), o);
  const r12 = at("2020-03-12");
  const e12 = r12.recent.find((x) => x.id === "E001");
  same("진행 중 묶음: 제목 대신 종류 + 지난 큰 날만 · 3/12 일은 3/13부터 · 손 사건은 그 줄에 합침", [e12.on, e12.text, at("2020-03-13").recent.find((x) => x.id === "E001").text], [true, "코로나 · 진행 중 · 유가 전쟁 (3/9)", "코로나 · BTC −39.5% (3/12) · 유가 전쟁 (3/9)"]);
  const r17 = at("2020-03-17");
  same("끝난 묶음은 제목 · 합친 손 사건은 따로 안 보임 · 따로 손 사건은 그 다음 날부터 30일", [r17.recent.map((x) => x.id), r17.recent[0].text, at("2020-03-01").recent.map((x) => x.id), at("2020-03-31").recent.map((x) => x.id)], [["M003", "E001", "M002", "E002"].filter((id) => id !== "M003"), "코로나 폭락 · 3/16 바닥", ["E002"], ["M003", "E001", "M002", "E002"].filter((id) => id !== "E002")]);
  same("배경 띠: 연준 띠는 시작 다음 날부터 괄호 · 끝 숨김 · n일째 / 끝난 띠 · 끝난 코인 띠는 안 보임 / 끝 모르는 코인 띠는 지금 기준만", [at("2020-03-03").bands.map((b) => b.id), at("2020-03-04").bands.map((b) => b.text), at("2020-03-04", { live: true }).bands.map((b) => b.id), at("2022-03-09").bands.length, at("2022-03-10").bands.length], [[], ["제로금리 · 1일째"], ["B001", "B003"], 1, 0]);

  // 일정: 2020년 3월 긴급 회의 · 취소된 정기 회의
  const sAt = (s) => M.scheduleAt(P(s), sched);
  const s10 = sAt("2020-03-10");
  const s15 = sAt("2020-03-15");
  const s16 = sAt("2020-03-16");
  same("FOMC: 3/10엔 다음 3/18 (긴급 3/3 지남) · 3/15까지 3/18 · 3/16엔 4/29 (긴급 3/15 지남)", [s10.next.days, s10.last.urgent, s15.next.d === P("2020-03-18"), s16.next.d === P("2020-04-29"), s16.last.d === P("2020-03-15"), s16.last.urgent], [8, true, true, true, true, true]);
  same("FOMC 당일은 D-0 · CPI는 표가 있는 2026년부터 (그 전은 없음)", [sAt("2026-12-09").next.days, sAt("2026-12-09").cpi.days, sAt("2025-06-01").cpi, EV.FOMC_DAYS.filter((d) => d < P("2021-01-01")).length], [0, 1, null, 25]);

  // 앱 사건 자료 (사건 CSV → to_app.py)
  const ids = ME.EVENTS.map((e) => e.id);
  const byId = new Map(ME.EVENTS.map((e) => [e.id, e]));
  same("사건 자료: id 겹침 없음 · M014 없음 · 합친 손 사건은 있는 묶음을 가리킴 · ❓는 모두 '확인 필요'", [ids.length === new Set(ids).size, byId.has("M014"), ME.EVENTS.filter((e) => e.in && !byId.has(e.in)).length, ME.EVENTS.filter((e) => e.c === 3 && !e.t.includes("확인 필요")).length, ME.TABLE_END], [true, false, 0, 0, "2026-12-08"]);
  same("사건 이름에 뒤에 가서야 아는 말 없음 ('바닥' · '꼭지' · '~장 시작')", ME.EVENTS.filter((e) => /바닥|꼭지|장 시작|붐 시작|붕괴 시작/.test(e.t)).map((e) => e.id), []);
  const w1 = M.eventsAt(ME.EVENTS, P("2026-02-01"));
  const w2 = M.eventsAt(ME.EVENTS, P("2026-02-08"));
  same("겹치는 E192 ↔ M030: 진행 중엔 한 줄에 합침 · 끝난 뒤엔 E192 제목만 (두 번 안 보임)", [w1.recent.some((x) => x.id === "M030"), w1.recent.find((x) => x.id === "E192")?.text.includes("워시"), w1.recent.find((x) => x.id === "E192")?.text.includes("플래시"), w2.recent.some((x) => x.id === "M030"), w2.recent.find((x) => x.id === "E192")?.on], [false, true, false, false, false]);

  const mainSrc = await (await fetch("../main.js")).text();
  same("분위기 카드는 처음 누를 때만 불러옴 (main.js 맨 위에서 안 부름)", [/^import .*mood\//m.test(mainSrc) ? 1 : 0, mainSrc.includes('import("./mood/panel.js")') ? 1 : 0], [0, 1]);
}

// ── 📖 쉬운 설명서 (0.77.0): 단추가 보이는 지표는 웹페이지(docs/guide/<id>.html)가 있고 빈 칸이 없다 ──
section("쉬운 설명서 (단추 · 웹페이지)");
{
  const same = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    check(ok ? name : `${name} → 얻음 ${JSON.stringify(got)}`, [ok ? 1 : 0], [1]);
  };
  const { GUIDE_PAGES } = await import("../indicators/guidepages.js");
  const { guideButton } = await import("../ui/indpanel.js");
  const { ORDER } = await import("../indicators/index.js");
  const { EXPLAIN } = await import("../indicators/explain.js");
  // splits(분할·병합 표시)는 지표＋ 목록이 아니라 설정 화면에 단추가 있다
  same("설명서 이름은 모두 진짜 지표 · 겹침 없음", [GUIDE_PAGES.filter((id) => !(ORDER.includes(id) || id === "splits") || !EXPLAIN[id]), new Set(GUIDE_PAGES).size === GUIDE_PAGES.length], [[], true]);

  // 단추: 눌러도 줄(지표 추가)은 안 눌린다 · 페이지 없는 지표엔 없음
  let added = 0;
  const opened = [];
  const row = document.createElement("button");
  row.addEventListener("click", () => added++);
  row.append(guideButton("nanyotti", (id) => opened.push(id)));
  row.firstChild.click();
  row.firstChild.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await new Promise((r) => setTimeout(r));
  same("📖 단추: 그 지표 설명서만 열림 · 지표는 추가 안 됨 · 페이지 없는 지표엔 단추 없음", [opened, added, guideButton("없는것")], [["nanyotti", "nanyotti"], 0, null]);

  // 웹페이지를 진짜로 열어서 본다 (그림은 코드가 그리니까)
  const look = (id) =>
    new Promise((done) => {
      const f = document.createElement("iframe");
      f.style.cssText = "position:fixed;left:-3000px;top:0;width:1100px;height:800px";
      f.src = `/guide/${id}.html`;
      document.body.append(f);
      const t0 = performance.now();
      const poll = () => {
        const d = f.contentDocument;
        const svgs = [...(d?.querySelectorAll("figure svg, .lane svg") ?? [])];
        const ready = d?.querySelector("footer") && svgs.length && svgs.every((s) => s.childElementCount);
        if (!ready && performance.now() - t0 < 15000) return setTimeout(poll, 60);
        const bad = [];
        const need = (ok, what) => ok || bad.push(what);
        need(ready, `그림이 비었음 (${svgs.filter((s) => !s.childElementCount).map((s) => s.id).join(",") || "페이지 없음"})`);
        need(d?.querySelector('meta[name="robots"]')?.content.includes("noindex"), "noindex 없음");
        need(d?.querySelector('a.home[href="index.html"]'), "목록으로 단추 없음");
        need(d?.querySelector(".one")?.textContent.trim(), "한 문장 없음");
        const steps = d?.querySelectorAll("#steps li").length;
        need(steps === 3 || steps === 4, "보는 순서가 3 ~ 4단계가 아님");
        need((d?.querySelector("#gL") && d.querySelector("#gS")) || d?.querySelector("#spots")?.textContent.includes("방향은 몰라요"), "롱 · 숏 그림이 없음");
        for (const s of ["rest", "stop", "score"]) need(d?.querySelector(`#${s}`)?.textContent.trim().length > 40, `${s} 칸이 비었음`);
        const q = [...(d?.querySelectorAll("#quiz .q") ?? [])];
        need(q.length === 3 && q.every((x) => x.querySelectorAll("button[data-ok]").length === 1 && x.querySelector(".say").textContent.trim().length > 5), "퀴즈 3개가 아님");
        need(svgs.every((s) => s.getAttribute("role") === "img" && s.getAttribute("aria-label")?.trim()), "그림 설명(글)이 없음");
        const empty = [...(d?.querySelectorAll("h1,h2,h3,p,li,b,dt,dd,button,.row") ?? [])].filter((e) => !e.textContent.trim());
        need(!empty.length, `빈 칸: ${empty.map((e) => e.tagName).join(",")}`);
        need(!/undefined|NaN|\{\{/.test(d?.body?.innerHTML ?? ""), "글이나 그림에 undefined · NaN");
        f.remove();
        done(bad.length ? `${id}: ${bad.join(" · ")}` : null);
      };
      poll();
    });
  const wrong = [];
  for (let i = 0; i < GUIDE_PAGES.length; i += 8) wrong.push(...(await Promise.all(GUIDE_PAGES.slice(i, i + 8).map(look))).filter(Boolean));
  same(`단추가 보이는 지표 ${GUIDE_PAGES.length}개: 웹페이지가 모두 있고 빈 칸이 없음`, wrong, []);
  const list = await (await fetch("/guide/index.html")).text();
  same("전체 목록 페이지에 모두 있음", GUIDE_PAGES.filter((id) => !list.includes(`href="${id}.html"`)), []);
}

// ── 모든 화면 파일이 문법 오류 없이 읽히는지 (하나라도 깨지면 EXE가 검은 화면에서 멈춘다) ──
section("파일 읽기 (문법 오류 없는지)");
{
  const MODULES = ["alerts/engine", "backtest/engine", "backtest/view", "config", "core/barclock", "core/bars", "core/colors", "core/combo", "core/csv", "core/events", "core/daily", "core/data", "core/db", "core/estimate", "core/holes", "core/intraday", "core/krw", "core/limit", "core/ranks", "core/scan", "core/series", "core/session", "core/splits", "core/stocklist", "core/symbols", "core/tz", "drawings/geom", "drawings/layer", "drawings/store", "flow/flow", "flow/footprint", "flow/kis", "indicators/box", "indicators/calc", "indicators/cloudboard", "indicators/cycle", "indicators/explain", "indicators/guidepages", "indicators/guides", "indicators/connors", "indicators/ichimoku", "indicators/index", "indicators/linebreak", "indicators/linebreak_view", "indicators/setups", "indicators/sentiment", "indicators/triangle", "indicators/vwrot", "indicators/wanbro", "indicators/wonyotti", "platform", "sources/alpaca", "sources/binance", "sources/hyperliquid", "sources/kis", "sources/okx", "sources/reconnect", "sources/sentiment", "sources/status", "sources/toss", "sources/yahoo", "trade/books", "trade/engine", "trade/fillbox", "trade/history", "trade/journal", "trade/orderlines", "trade/panel", "trade/posbar", "ui/alerts", "ui/cell", "ui/dialog", "ui/dom", "ui/drawbar", "ui/format", "ui/goto", "ui/grid", "ui/indpanel", "ui/measure", "ui/menu", "ui/picker", "ui/primitives", "ui/replay", "ui/scan", "ui/search", "ui/settings", "ui/sidebar", "ui/snapshot", "ui/statusbar", "ui/tip", "ui/toolbar", "ui/update", "trend/calc", "trend/panel", "ui/welcome", "whales/markets", "whales/panel", "whales/parse", "liqmap/calc", "liqmap/hl", "liqmap/hub", "liqmap/markets", "liqmap/panel", "liqmap/view", "mood/calc", "mood/events", "mood/panel"];
  const broken = [];
  for (const m of MODULES) {
    try {
      await import(`../${m}.js`);
    } catch (e) {
      broken.push(`${m}.js: ${e.message}`);
    }
  }
  broken.length ? fail++ : pass++;
  out.insertAdjacentHTML("beforeend", `<div class="row ${broken.length ? "bad" : "ok"}">화면 파일 ${MODULES.length}개 모두 읽힘${broken.length ? `<br><span class="muted">${broken.join("<br>")}</span>` : ""}</div>`);
}

document.getElementById("sum").textContent = fail ? `✘ ${fail}개 틀림 · ✔ ${pass}개 맞음` : `✔ 모두 맞음 (${pass}개)`;
document.getElementById("sum").style.color = fail ? "#ff5b5b" : "#3ccf6e";
window.testResult = { pass, fail };
