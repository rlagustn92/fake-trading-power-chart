// 지표 목록: 이름(교과서 원래 이름), 들어가는 창, 파라미터, 그리는 법 (SPEC §3.2, §3.5)
// make(ctx, inst) → { render(bars, from), legend(i), series:[], prims:[] }
//   render(bars, from): from=0이면 전체 다시, 아니면 from번째 봉부터만 고침(실시간)
import * as C from "./calc.js";
import { BandFill, Levels, VolumeProfile, AutoTriangle, AutoBoxes, Segments, AxisTag } from "../ui/primitives.js";
import { TF_SEC, isDailyTf, isLongTf, periodOf, periodEnd } from "../core/bars.js";
import { findTriangle, triangleHistory } from "./triangle.js";
import { scanBoxes, gradeBox, boxProfile, boxRR, PRIOR_NAME } from "./box.js";
import { rules as tradeRules } from "../trade/engine.js";
import { upColor, downColor, rgba } from "../core/colors.js";
import { guideIndicators, GUIDE_ORDER } from "./guides.js";
import { lineBreakIndicators } from "./linebreak_view.js";
import { openFlow, subTfFor } from "../flow/flow.js";
import { openFootprint, FootprintView, MIN_SPACING as FP_MIN_SPACING } from "../flow/footprint.js";
import { krCodeOf, openKisFootprint, kisState } from "../flow/kis.js";
import { qty, qtySigned } from "../ui/format.js";
import { thinTime } from "../core/combo.js";

// 오름·내림 색은 한국식·미국식 설정을 따른다 (core/colors.js, 0.13.0) → 그릴 때마다 읽는다
const close = (bars) => bars.map((b) => b.c);

// 같은 지표를 여러 번 넣을 때 돌아가며 쓰는 색
export const PALETTE = ["#f5c542", "#b18cff", "#4cd5a0", "#ff8a3d", "#5ec8d8", "#ff6fae", "#9ad04a", "#e8eaed"];
// 지표 설정에서 고를 수 있는 색 16가지 (0.13.0, 사용자: "지표 색상 더 다양하게") + 🎨 직접 고르기 (ui/indpanel.js)
export const SWATCHES = [...PALETTE, "#ff4d4f", "#3d8bff", "#00c853", "#26a69a", "#7c4dff", "#a1887f", "#8e99a6", "#ffffff"];

/** 선 하나 그리기 (전체 또는 from부터) */
function paintLine(series, bars, vals, time, from) {
  if (!from) {
    const data = [];
    for (let i = 0; i < bars.length; i++) if (vals[i] != null && Number.isFinite(vals[i])) data.push({ time: time(bars[i].t), value: vals[i] });
    series.setData(data);
    return;
  }
  for (let i = from; i < bars.length; i++) {
    if (vals[i] == null || !Number.isFinite(vals[i])) continue;
    series.update({ time: time(bars[i].t), value: vals[i] });
  }
}

function paintHist(series, bars, vals, time, from, color) {
  const pt = (i) => ({ time: time(bars[i].t), value: vals[i], color: color(i) });
  if (!from) {
    const data = [];
    for (let i = 0; i < bars.length; i++) if (vals[i] != null) data.push(pt(i));
    series.setData(data);
    return;
  }
  for (let i = from; i < bars.length; i++) if (vals[i] != null) series.update(pt(i));
}

/**
 * 다른 봉 기준(MTF) 값을 지금 봉에 계단 모양으로 맞추기 — 미래 값을 쓰지 않게 (TradingView lookahead_off와 같음):
 * 상위 봉이 아직 안 끝난 동안에는 직전(끝난) 상위 봉 값, 그 상위 봉의 마지막 아래 봉에서야 그 값으로 바뀐다.
 * 차트 맨 끝(지금 만들어지는 봉)은 진행 중 값 — 단, 리플레이 중에는 그것도 쓰지 않는다(뒤의 값이 섞여 있어서).
 */
export function mapHtf(bars, htf, vals, o) {
  const out = new Array(bars.length).fill(null);
  const key = o.htfKey; // 지금 봉 시각 → 상위 봉과 비교할 값 (상위 봉마다 다르다: 일봉은 날짜, 15분은 시각)
  // 리플레이 중 맨 끝 봉: 그 상위 봉이 리플레이 시각(o.endT)까지 다 지났으면 끝난 봉이니 그 값 (0.16.0).
  // 전에는 늘 직전 상위 봉 값이라, "⏭ 한 칸"으로 15:00 정각에 멈추면 방금 끝난 14시 1시간봉이 아니라 13시 봉 값이 보였다 (한 칸 늦음, 미래 값은 아님)
  // 월봉·년봉은 길이가 달마다 달라서 끝나는 날을 정확히 (o.endOf, 0.25.0)
  const doneBy = (j0) => o.replaying && o.endT != null && o.span > 0 && key(o.endT) >= (o.endOf ? o.endOf(htf[j0].t) : htf[j0].t + o.span);
  const idx = new Array(bars.length).fill(-1);
  let j = 0;
  for (let i = 0; i < bars.length; i++) {
    const k = key(bars[i].t);
    while (j + 1 < htf.length && htf[j + 1].t <= k) j++;
    if (htf[j] && htf[j].t <= k) idx[i] = j;
  }
  for (let i = 0; i < bars.length; i++) {
    const j0 = idx[i];
    if (j0 < 0) continue;
    const lastOfHtf = i + 1 < bars.length ? idx[i + 1] !== j0 : o.replaying ? doneBy(j0) : j0 === htf.length - 1;
    const v = lastOfHtf ? vals[j0] : vals[j0 - 1];
    out[i] = v ?? null;
  }
  return out;
}

/**
 * VWAP 범례 한마디 (0.26.0, 사용자: "간단명료 강력하게"): 종가 c가 VWAP v와 1배(u1·d1)·2배(u2·d2) 밴드의 어디에 있나.
 * 밴드가 없으면(null) 그 칸은 건너뛰고 위·아래만
 */
export function vwapZone(c, v, u1, d1, u2, d2) {
  if (u2 != null && c > u2) return "+2배 넘음 · 따라 사지 말기";
  if (d2 != null && c < d2) return "−2배 넘음 · 따라 팔지 말기";
  if (u1 != null && c > u1) return "+1~2배 · 강함";
  if (d1 != null && c < d1) return "−1~2배 · 약함";
  if (u1 == null) return c >= v ? "위 · 사는 쪽" : "아래 · 파는 쪽";
  return c >= v ? "위 · 보통 범위" : "아래 · 보통 범위";
}

/**
 * RSI·스토캐스틱 범례 한마디 (0.26.0, 사용자: "과매수·과매도를 한눈에, 너무 믿지는 말고"):
 * 신호가 아니라 경고 → "따라 사지 말기"처럼 조심만 말한다. 선 밖에서 안으로 막 들어온 봉(앞 봉 v0 → 이 봉 v)만 "힘 빠짐·반등 기미"
 */
export function obosZone(v, v0, hi, lo) {
  if (v == null) return "";
  if (v >= hi) return "과매수 · 따라 사지 말기";
  if (v <= lo) return "과매도 · 따라 팔지 말기";
  if (v0 != null && v0 >= hi) return "과매수에서 내려옴 · 힘 빠짐";
  if (v0 != null && v0 <= lo) return "과매도에서 올라옴 · 반등 기미";
  return "보통";
}

// 매물대 위·아래 길 (0.37.0) 글자와 색: [무엇, 어느 쪽, 색]. 숏 쪽 = 음봉 색, 롱 쪽 = 양봉 색 (봉 색 설정을 따른다)
const PATH_TEXT = {
  short: () => ["위 막힘 · 아래 빈 길", "숏 쪽", downColor()],
  long: () => ["아래 받침 · 위 빈 길", "롱 쪽", upColor()],
  even: () => ["위·아래 비슷", "쉼", "#a0a6ae"],
};

/** mapHtf에 넘길 것: 시각 → 비교 값, 리플레이 중인지, 리플레이 시각, 상위 봉 길이(초) — 모든 "기준 봉" 지표가 같이 쓴다 */
const htfOpt = (ctx, tf) => ({ htfKey: ctx.htfKeyOf(tf), replaying: ctx.replaying, endT: ctx.replayEnd, span: TF_SEC[tf], endOf: isLongTf(tf) ? (t) => periodEnd(tf, t) : null });

/**
 * 기준 봉(want)과 차트 봉 비교 (0.16.0): "same" 차트 봉으로 계산 · "htf" 큰 봉으로 계산해 계단 · "lower" 차트보다 작은 봉이라 숨김.
 * 예전에는 "lower"일 때 조용히 차트 봉으로 계산해서, 4시간봉 차트의 "SMA 20 (1시간봉)"이 실제로는 4시간 SMA 20이었다.
 */
export function tfMode(want, chartTf) {
  if (!want || want === chartTf) return "same";
  return TF_SEC[want] > TF_SEC[chartTf] ? "htf" : "lower";
}
/** 범례 이름 뒤에 붙는 기준 봉: "" · " (1시간봉)" · " (1시간봉 · 이 봉에선 숨김)" */
const tfTag = (want, ctx) => {
  const m = tfMode(want, ctx.tf);
  return m === "same" ? "" : ` (${ctx.tfName(want)}${m === "lower" ? " · 이 봉에선 숨김" : ""})`;
};

/** 가격 창 이동평균류 공통 (SMA·EMA·VWMA) — 기준 봉(tf)이 다르면 그 봉으로 계산. fn(bars, 기간, params) */
function maIndicator(fn, short, name = null) {
  return (ctx, inst) => {
    const p = inst.params;
    const s = ctx.addLine(0, { color: inst.color, lineWidth: inst.width ?? 1 });
    let vals = [];
    const calc = (bars) => {
      const m = tfMode(p.tf, ctx.tf);
      if (m === "lower") return new Array(bars.length).fill(null);
      if (m === "htf") {
        const htf = ctx.htf(p.tf);
        if (!htf) return new Array(bars.length).fill(null);
        return mapHtf(bars, htf, fn(htf, p.length, p), htfOpt(ctx, p.tf));
      }
      return fn(bars, p.length, p);
    };
    const srcName = p.src && p.src !== "c" ? ` ${C.SOURCES.find(([k]) => k === p.src)?.[1] ?? p.src}` : ""; // 범례: "SMA 20 고가"
    return {
      series: [s],
      render(bars, from) {
        vals = calc(bars);
        paintLine(s, bars, vals, ctx.time, from);
      },
      legend: (i) => [{ label: `${name ? name(p) : `${short} ${p.length}`}${srcName}${tfTag(p.tf, ctx)}`, value: ctx.fmt(vals[i]), color: inst.color }],
    };
  };
}

const lenParam = (def) => ({ key: "length", label: "기간", def, min: 1, max: 2000 });
// 소스 (TradingView 기본 기능과 같게, 0.14.0): 고가·저가로 바꾸면 이동평균 위·아래 선 (듀얼 이동평균 밴드를 직접 만들 때)
const srcParam = { key: "src", label: "소스", def: "c", type: "select", options: C.SOURCES, tip: "이 가격으로 평균을 내요 (TradingView '소스'와 같아요)\n고가·저가로 바꾸면 종가 이동평균 위·아래에 선이 하나씩 생겨요" };
const multParam = { key: "mult", label: "배수(σ)", def: 2, min: 0.1, max: 10, step: 0.1 };

/**
 * 가운데 선(점선) + 위·아래 띠 + 옅은 채우기 (볼린저 밴드류: BB·VWBB)
 * - 기준 봉(tf)이 더 크면 그 봉으로 계산해서 계단 모양으로 (끝난 봉 값만, SMA·VWMA와 같은 규칙)
 * - p.bands13이면 ±1σ·±3σ 점선도 (TradingView vwBB처럼), 아래 선은 p.tvLower 방식을 따른다
 */
function bandIndicator(calc, short) {
  return (ctx, inst) => {
    const p = inst.params;
    const o = { color: inst.color, lineWidth: inst.width ?? 1 };
    const mid = ctx.addLine(0, { ...o, lineStyle: 2 });
    const up = ctx.addLine(0, o);
    const dn = ctx.addLine(0, o);
    const thin = { color: hexA(inst.color, 0.6), lineWidth: 1, lineStyle: 1 };
    const extra = p.bands13 ? [1, 3].flatMap((k) => [{ k, side: "u", s: ctx.addLine(0, thin) }, { k, side: "l", s: ctx.addLine(0, thin) }]) : [];
    const fill = new BandFill(hexA(inst.color, 0.08));
    ctx.attach(fill);
    let r = { basis: [], upper: [], lower: [] };
    const htfOn = () => tfMode(p.tf, ctx.tf) === "htf";
    // 한 묶음 봉으로 계산: 가운데·위·아래 (+ ±1σ·±3σ)
    const calcAll = (src) => {
      const x = calc(src, p);
      const out = { basis: x.basis, upper: x.upper, lower: x.lower };
      for (const e of extra) {
        out[`${e.side}${e.k}`] = x.basis.map((b, i) => (b == null || x.dev?.[i] == null ? null : e.side === "u" ? b + e.k * x.dev[i] : C.bandLower(b, x.dev[i], e.k, p.tvLower)));
      }
      return out;
    };
    return {
      series: [mid, up, dn, ...extra.map((e) => e.s)],
      prims: [fill],
      render(bars, from) {
        if (tfMode(p.tf, ctx.tf) === "lower") r = { basis: [], upper: [], lower: [] }; // 차트보다 작은 기준 봉 → 숨김 (0.16.0)
        else if (htfOn()) {
          const htf = ctx.htf(p.tf);
          if (!htf) r = { basis: [], upper: [], lower: [] };
          else {
            const h = calcAll(htf);
            const o2 = htfOpt(ctx, p.tf);
            r = Object.fromEntries(Object.entries(h).map(([k, v]) => [k, mapHtf(bars, htf, v, o2)]));
          }
        } else r = calcAll(bars);
        paintLine(mid, bars, r.basis, ctx.time, from);
        paintLine(up, bars, r.upper, ctx.time, from);
        paintLine(dn, bars, r.lower, ctx.time, from);
        for (const e of extra) paintLine(e.s, bars, r[`${e.side}${e.k}`] ?? [], ctx.time, from);
        fill.setData(bars.map((b, i) => ({ up: r.upper[i], dn: r.lower[i] })));
      },
      legend: (i) => [
        {
          label: `${short} ${p.length} ${p.mult}${tfTag(p.tf, ctx)}${p.tvLower ? " TV" : ""}`,
          value: `${ctx.fmt(r.upper[i])} / ${ctx.fmt(r.basis[i])} / ${ctx.fmt(r.lower[i])}`,
          color: inst.color,
        },
      ],
    };
  };
}
const tfParam = { key: "tf", label: "기준 봉", def: "", type: "tf" };

/** RSI 창 기준선: 위·아래 점선 + 50 옅은 선 */
function rsiLevels(s, hi, lo) {
  s.createPriceLine({ price: hi, color: hexA(upColor(), 0.6), lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
  s.createPriceLine({ price: lo, color: hexA(downColor(), 0.7), lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
  s.createPriceLine({ price: 50, color: "rgba(160,166,174,0.25)", lineStyle: 3, lineWidth: 1, axisLabelVisible: false });
}

// 다이버전스 종류: 이름표, 색(오를 쪽 빨강·내릴 쪽 파랑), 히든은 점선, 바닥(저가)끼리인지 꼭대기(고가)끼리인지
const DIV = {
  bull: { name: "상승", get color() { return upColor(); }, low: true },
  hbull: { name: "히든 상승", get color() { return upColor(); }, low: true, hidden: true },
  bear: { name: "하락", get color() { return downColor(); }, low: false },
  hbear: { name: "히든 하락", get color() { return downColor(); }, low: false, hidden: true },
};
const divSeg = (d, pa, pb, label) => {
  const k = DIV[d.kind];
  return { a: d.a, pa, b: d.b, pb, color: k.hidden ? hexA(k.color, 0.8) : k.color, dash: !!k.hidden, label: label ? k.name : "", above: !k.low };
};

// ── 멀티 이평 (0.16.0, 사용자 아이디어: "5분봉에서 1시간·4시간·일봉 이평을 한 번에") ──
// 줄마다 봉·기간을 따로 켜고 끈다. 큰 봉 줄은 '기준 봉'과 같은 규칙(mapHtf: 끝난 상위 봉 값만, TradingView lookahead_off)으로 계단.
// 차트 봉과 같은 줄은 차트 봉으로 계산, 차트보다 작은 봉 줄은 숨긴다 (tfMode). 색은 줄마다 정해 두고, 큰 봉일수록 굵게(w)
export const MTF_ROWS = [
  { tf: "15m", len: 20, on: true, color: "#5ec8d8", w: 0 },
  { tf: "1h", len: 20, on: true, color: "#f5c542", w: 0 },
  { tf: "4h", len: 20, on: true, color: "#b18cff", w: 1 },
  { tf: "1D", len: 200, on: true, color: "#ff8a3d", w: 1 },
  { tf: "1W", len: 20, on: false, color: "#e8eaed", w: 2 },
];
const MTF_KO = { "15m": "15분", "1h": "1시간", "4h": "4시간", "1D": "일봉", "1W": "주봉" };

/**
 * 이평선 배열 (0.16.0): 짧은 선(봉 길이 × 기간이 짧은 것)부터 늘어놓아
 * 위→아래로 차례면 "up"(정배열), 아래→위로 차례면 "down"(역배열), 아니면 "mix". 값이 2개 안 되면 null.
 * list = [{ span: 초, v: 값 }]
 */
export function maOrder(list) {
  const xs = list.filter((x) => x.v != null && Number.isFinite(x.v)).sort((a, b) => a.span - b.span);
  if (xs.length < 2) return null;
  let up = true;
  let dn = true;
  for (let k = 1; k < xs.length; k++) {
    if (!(xs[k - 1].v > xs[k].v)) up = false;
    if (!(xs[k - 1].v < xs[k].v)) dn = false;
  }
  return up ? "up" : dn ? "down" : "mix";
}
/** 지금 가격이 선보다 몇 % 위(+)·아래(−)인지 */
export const distPct = (price, v) => (price == null || v == null || !v || !Number.isFinite(price / v) ? null : (price / v - 1) * 100);

/**
 * 멀티 이평 "매끄럽게" (0.17.0, 사용자: "계단식 보니까 웃기다 · 계단/매끄럽게 선택하게"):
 * 아래 봉마다 "끝난 상위 봉 n−1개 + 그 아래 봉의 종가(= 그 순간 상위 봉의 진행 중 종가)"로 이평을 다시 계산한다.
 * = 그 순간 상위 봉 차트를 켰다면 보였을 값. 상위 봉의 진행 중 값은 저장소 것(끝난 봉)을 쓰지 않으니 리플레이에서도 미래가 섞이지 않는다.
 * 상위 봉이 끝나는 아래 봉에서는 계단(mapHtf)과 같은 값이 된다. kind = "sma" | "ema"
 * o: {htfKey, dayOnly(t) → 이 아래 봉이 상위 봉(일봉 등) 값을 바꾸지 않는 봉이면 true (프리·애프터 → 직전 끝난 값)}
 */
export function mapHtfLive(bars, htf, n, kind, o) {
  const out = new Array(bars.length).fill(null);
  const key = o.htfKey;
  const closes = htf.map((b) => b.c);
  const ps = [0];
  for (const c of closes) ps.push(ps[ps.length - 1] + c);
  const em = kind === "ema" ? C.ema(closes, n) : null;
  const a = 2 / (n + 1);
  let j = 0;
  for (let i = 0; i < bars.length; i++) {
    const k = key(bars[i].t);
    while (j + 1 < htf.length && htf[j + 1].t <= k) j++;
    if (!htf[j] || htf[j].t > k) continue;
    const c = o.dayOnly?.(bars[i].t) ? null : bars[i].c; // 정규장 밖 봉은 일봉을 안 바꾼다 → 직전 끝난 값
    if (kind === "ema") {
      const e = em[j - 1];
      if (e == null) continue;
      out[i] = c == null ? e : e + a * (c - e);
    } else {
      if (c == null) {
        out[i] = j - n >= 0 ? (ps[j] - ps[j - n]) / n : null;
        continue;
      }
      if (j - (n - 1) < 0) continue;
      out[i] = (ps[j] - ps[j - (n - 1)] + c) / n;
    }
  }
  return out;
}

function makeMtfMa(ctx, inst) {
  const p = inst.params;
  const w = inst.width ?? 1;
  const ema = p.kind === "ema";
  const lines = MTF_ROWS.filter((r) => p[`on_${r.tf}`]).map((r) => {
    const n = Math.max(1, Math.round(p[`len_${r.tf}`] ?? r.len));
    const name = `${MTF_KO[r.tf]} ${ema ? "EMA " : ""}${n}`;
    // B. 선 이름표: 오른쪽 가격 눈금에 이름 + 지금 값 (lightweight-charts가 눈금 글자끼리 겹치지 않게 비켜 놓는다)
    // 화면 높이 안 늘림 (기본 켬, 사용자 결정 2026-11-04): 먼 선(일봉 200 등) 때문에 캔들이 납작해지지 않게 자동 눈금 계산에서 뺀다.
    // 대신 화면 밖으로 나간 선과 그 이름표는 안 보인다 (범례의 값·%는 그대로). 끄면 TradingView 기본처럼 선까지 화면에 넣는다
    const noFit = p.fit ? { autoscaleInfoProvider: () => null } : {};
    const s = ctx.addLine(0, { color: r.color, lineWidth: Math.min(4, w + r.w), lastValueVisible: !!p.tags, title: p.tags ? name : "", ...noFit });
    return { tf: r.tf, n, name, color: r.color, s, vals: [] };
  });
  let last = [];
  const shown = () => lines.filter((L) => tfMode(L.tf, ctx.tf) !== "lower");
  return {
    series: lines.map((L) => L.s),
    render(bars, from) {
      last = bars;
      for (const L of lines) {
        const m = tfMode(L.tf, ctx.tf);
        if (m === "lower") L.vals = [];
        else if (m === "same") L.vals = ema ? C.ema(close(bars), L.n) : C.sma(close(bars), L.n);
        else {
          const htf = ctx.htf(L.tf); // 처음에는 null → 읽고 나서 다시 그린다
          if (!htf) L.vals = [];
          else if (p.shape === "step") L.vals = mapHtf(bars, htf, ema ? C.ema(close(htf), L.n) : C.sma(close(htf), L.n), htfOpt(ctx, L.tf));
          else {
            // 매끄럽게 (기본): 일·주봉 줄은 정규장 밖 봉(프리·애프터)에서 값이 안 바뀐다 (저장된 일봉이 정규장만이라)
            const intraday = !isDailyTf(ctx.tf);
            const dayOnly = isDailyTf(L.tf) && intraday && ctx.isRegular ? (t) => !ctx.isRegular(t) : null;
            L.vals = mapHtfLive(bars, htf, L.n, ema ? "ema" : "sma", { htfKey: ctx.htfKeyOf(L.tf), dayOnly });
          }
        }
        paintLine(L.s, bars, L.vals, ctx.time, from);
      }
    },
    legend(i) {
      const vis = shown();
      if (!vis.length) return [{ label: "멀티 이평", value: "이 봉보다 큰 줄이 없어요 (설정에서 켜기)", color: inst.color }];
      const price = last[i]?.c;
      const items = [];
      // E. 정배열·역배열 (짧은 선이 위·긴 선이 아래로 차례면 정배열)
      const ord = maOrder(vis.map((L) => ({ span: TF_SEC[L.tf] * L.n, v: L.vals[i] })));
      if (ord) items.push({ label: ord === "up" ? "정배열 ▲" : ord === "down" ? "역배열 ▼" : "섞임", value: "", color: ord === "up" ? upColor() : ord === "down" ? downColor() : "#a0a6ae" });
      vis.forEach((L, k) => {
        // D. 거리: 지금 가격이 이 선보다 몇 % 위·아래
        const d = distPct(price, L.vals[i]);
        if (k > 0) items.push({ br: true });
        items.push({ label: L.name, value: ctx.fmt(L.vals[i]), color: L.color, more: d == null ? null : { text: `${d >= 0 ? "+" : ""}${d.toFixed(2)}%`, cls: d > 0 ? "up" : d < 0 ? "down" : "flat" } });
      });
      return items;
    },
  };
}

export const INDICATORS = {
  sma: {
    short: "SMA",
    pane: "price",
    params: [lenParam(20), srcParam, tfParam],
    color: "#f5c542",
    make: maIndicator((bars, n, p) => C.sma(C.source(bars, p.src), n), "SMA"),
  },
  ema: {
    short: "EMA",
    pane: "price",
    params: [lenParam(20), srcParam, tfParam],
    color: "#ff8a3d",
    make: maIndicator((bars, n, p) => C.ema(C.source(bars, p.src), n), "EMA"),
  },
  // KAMA (0.56.0, 사용자: "트레이딩뷰에 보이는 그 KAMA로"): TradingView 기본 지표 Kaufman's Adaptive Moving Average와 같은 계산·기본값
  kama: {
    short: "KAMA",
    pane: "price",
    params: [
      lenParam(10),
      { key: "fast", label: "빠른 기간", def: 2, min: 1, max: 200, tip: "곧게 오르내릴 때 이 기간의 EMA만큼 빨리 따라가요 (TradingView 'Fast EMA Length', 기본 2)" },
      { key: "slow", label: "느린 기간", def: 30, min: 1, max: 2000, tip: "오락가락할 때 이 기간의 EMA보다 더 느리게 거의 멈춰 있어요 (TradingView 'Slow EMA Length', 기본 30)" },
      srcParam,
      tfParam,
    ],
    color: "#c77dff", // TradingView 기본은 파랑이지만 앱의 내림 캔들(#3d8bff)과 섞여서 보라 (영상의 KAMA 색)
    make: maIndicator((bars, n, p) => C.kama(C.source(bars, p.src), n, p.fast, p.slow), "KAMA", (p) => `KAMA ${p.length} ${p.fast} ${p.slow}`),
  },
  // 멀티 이평 (0.16.0): 15분·1시간·4시간·일봉·주봉 이동평균을 한 지표로. 설정 칸에서 줄마다 [✓ 봉] [기간]이 한 묶음(group)
  mtfma: {
    short: "멀티 이평",
    pane: "price",
    noColor: true, // 색은 줄마다 정해져 있다 (MTF_ROWS) → 지표 창에 색 고르기를 안 띄운다
    params: [
      ...MTF_ROWS.flatMap((r) => [
        { key: `on_${r.tf}`, label: `${MTF_KO[r.tf]}${r.tf.endsWith("D") || r.tf.endsWith("W") ? "" : "봉"}`, def: r.on, type: "bool", group: r.tf },
        { key: `len_${r.tf}`, label: "기간", def: r.len, min: 1, max: 2000, group: r.tf },
      ]),
      { key: "kind", label: "종류", def: "sma", type: "select", options: [["sma", "단순 (SMA)"], ["ema", "지수 (EMA)"]], tip: "단순: 기간 안의 가격을 똑같이 쳐서 평균\n지수: 최근 가격을 더 크게 쳐서 더 빨리 따라와요" },
      // 0.17.0 (사용자: "계단/매끄럽게 선택하게"). 처음 값 = 매끄럽게
      { key: "shape", label: "모양", def: "smooth", type: "select", options: [["smooth", "매끄럽게"], ["step", "계단"]], tip: "매끄럽게: 봉마다 그 순간 큰 봉 차트를 켰다면 보였을 값 (진행 중인 큰 봉 포함, 미래 값 없음)\n계단: 큰 봉이 끝나야 한 칸 바뀌는 확정 값만 (TradingView 기본과 같은 모양)\n큰 봉이 끝나는 순간에는 둘이 같은 값이에요" },
      { key: "tags", label: "눈금에 이름표", def: true, type: "bool", tip: "오른쪽 가격 눈금에 '1시간 20'처럼 선 이름과 지금 값을 붙여요" },
      { key: "fit", label: "선 때문에 화면 안 늘림", def: true, type: "bool", tip: "켜면(기본): 멀리 있는 선(예: 일봉 200) 때문에 캔들이 납작해지지 않아요\n대신 화면 밖으로 나간 선은 안 보여요 (범례의 값과 %는 그대로)\n끄면: TradingView 기본처럼 모든 선이 화면에 들어오게 넓혀요" },
    ],
    color: "#f5c542",
    make: makeMtfMa,
  },
  // 듀얼 이동평균 밴드 (0.14.0, 사용자가 본 유튜브 "이동평균 매매법" 14:30~): 같은 길이 이동평균을 종가·고가·저가로 세 줄 → 좁은 밴드.
  // 종가가 밴드 위로 마감 = 강세(롱 자리), 아래로 마감 = 약세(숏 자리), 밴드 안에서 마감 = 정리·쉬기. 200선은 큰 추세 확인 (영상의 "레벨 2")
  dualma: {
    short: "듀얼 이평",
    pane: "price",
    params: [
      lenParam(20),
      { key: "kind", label: "종류", def: "sma", type: "select", options: [["sma", "단순 (SMA)"], ["ema", "지수 (EMA)"]] },
      { key: "show200", label: "200선도", def: false, type: "bool", tip: "종가 200 이동평균도 같이 (큰 추세: 위면 롱 쪽, 아래면 숏 쪽만 보기)" },
      tfParam,
    ],
    color: "#5ec8d8",
    make(ctx, inst) {
      const p = inst.params;
      const w = inst.width ?? 1;
      const mid = ctx.addLine(0, { color: inst.color, lineWidth: w + 1 });
      const up = ctx.addLine(0, { color: hexA(inst.color, 0.85), lineWidth: w });
      const dn = ctx.addLine(0, { color: hexA(inst.color, 0.85), lineWidth: w });
      const long = p.show200 ? ctx.addLine(0, { color: "#e8eaed", lineWidth: 2 }) : null;
      const fill = new BandFill(hexA(inst.color, 0.12));
      ctx.attach(fill);
      const empty = { mid: [], up: [], dn: [], l200: [] };
      let r = empty;
      const ma = (vals, n) => (p.kind === "ema" ? C.ema(vals, n) : C.sma(vals, n));
      const calc = (src) => ({ mid: ma(C.source(src, "c"), p.length), up: ma(C.source(src, "h"), p.length), dn: ma(C.source(src, "l"), p.length), l200: p.show200 ? ma(C.source(src, "c"), 200) : [] });
      const htfOn = () => tfMode(p.tf, ctx.tf) === "htf";
      return {
        series: [mid, up, dn, long].filter(Boolean),
        prims: [fill],
        render(bars, from) {
          if (tfMode(p.tf, ctx.tf) === "lower") r = empty; // 차트보다 작은 기준 봉 → 숨김 (0.16.0)
          else if (htfOn()) {
            const htf = ctx.htf(p.tf);
            const o2 = htfOpt(ctx, p.tf);
            r = htf ? Object.fromEntries(Object.entries(calc(htf)).map(([k, v]) => [k, mapHtf(bars, htf, v, o2)])) : empty;
          } else r = calc(bars);
          paintLine(mid, bars, r.mid, ctx.time, from);
          paintLine(up, bars, r.up, ctx.time, from);
          paintLine(dn, bars, r.dn, ctx.time, from);
          if (long) paintLine(long, bars, r.l200, ctx.time, from);
          fill.setData(bars.map((b, i) => ({ up: r.up[i], dn: r.dn[i] })));
        },
        legend: (i) =>
          [
            { label: `듀얼 이평 ${p.length}${p.kind === "ema" ? " EMA" : ""}${tfTag(p.tf, ctx)}`, value: `${ctx.fmt(r.up[i])} / ${ctx.fmt(r.mid[i])} / ${ctx.fmt(r.dn[i])}`, color: inst.color },
            long ? { label: "200", value: ctx.fmt(r.l200[i]), color: "#e8eaed" } : null,
          ].filter(Boolean),
      };
    },
  },
  vwma: {
    short: "VWMA",
    pane: "price",
    params: [lenParam(20), tfParam],
    color: "#4cd5a0",
    needsVolume: true,
    make: maIndicator((bars, n) => C.vwma(bars, n), "VWMA"),
  },
  bb: {
    short: "BB",
    pane: "price",
    params: [lenParam(20), multParam, tfParam],
    color: "#5ec8d8",
    make: bandIndicator((bars, p) => C.bollinger(bars, p.length, p.mult), "BB"),
  },
  vwbb: {
    short: "VWBB",
    pane: "price",
    params: [
      lenParam(20),
      multParam,
      tfParam,
      { key: "bands13", label: "±1σ·±3σ 선도", def: false, type: "bool", tip: "TradingView vwBB처럼 ±1σ·±3σ 점선도 그려요 (가운데 굵은 띠는 위 '배수')" },
      { key: "tvLower", label: "아래 밴드 TradingView 방식", def: false, type: "bool", tip: "TradingView vwBB(xinolia) 기본과 같게: 아래 밴드 = 가운데² ÷ (가운데 + 배수×σ)\n끄면(기본) 보통 볼린저처럼 가운데 − 배수×σ\n예: 가운데 100, 2σ=10 → 끄면 90, 켜면 90.91" },
    ],
    color: "#c39bff",
    needsVolume: true,
    make: bandIndicator((bars, p) => C.vwbb(bars, p.length, p.mult, p.tvLower), "VWBB"),
  },
  hl52: {
    short: "52W",
    pane: "price",
    params: [],
    color: "#a0a6ae",
    dailyOnly: true,
    make(ctx, inst) {
      const hi = ctx.addLine(0, { color: hexA(upColor(), 0.7), lineWidth: 1, lineStyle: 2 });
      const lo = ctx.addLine(0, { color: hexA(downColor(), 0.8), lineWidth: 1, lineStyle: 2 });
      let r = { hi: [], lo: [] };
      return {
        series: [hi, lo],
        render(bars, from) {
          r = C.rollingHighLow(bars, { "1W": 52, "1M": 12, "1Y": 1 }[ctx.tf] ?? 252);
          paintLine(hi, bars, r.hi, ctx.time, from);
          paintLine(lo, bars, r.lo, ctx.time, from);
        },
        legend: (i) => [{ label: "52W 고/저", value: `${ctx.fmt(r.hi[i])} / ${ctx.fmt(r.lo[i])}`, color: inst.color }],
      };
    },
  },
  fractals: {
    short: "Fractals",
    pane: "price",
    params: [{ key: "n", label: "양옆 봉 수", def: 2, min: 1, max: 10 }],
    color: "#e8eaed",
    make(ctx, inst) {
      return {
        series: [],
        render(bars) {
          const f = C.fractals(bars, inst.params.n);
          const m = [];
          for (const i of f.up) m.push({ time: ctx.time(bars[i].t), position: "aboveBar", shape: "arrowDown", color: hexA(upColor(), 0.85), size: 0.6 });
          for (const i of f.down) m.push({ time: ctx.time(bars[i].t), position: "belowBar", shape: "arrowUp", color: hexA(downColor(), 0.9), size: 0.6 });
          ctx.setMarkers(inst.uid, m);
        },
        legend: () => [{ label: `Fractals ${inst.params.n}`, value: "", color: inst.color }],
      };
    },
  },
  vwap: {
    short: "VWAP",
    pane: "price",
    // 밴드 기본 2 = 1배·2배 (0.26.0, 사용자: "보통 사람들이 보는 것"). 3배는 거의 안 닿아서 기본에서 뺀다 (고를 수는 있음)
    params: [{ key: "bands", label: "표준편차 밴드 (추천 2)", def: 2, min: 0, max: 3 }],
    color: "#ff6fae",
    intradayOnly: true,
    needsVolume: true,
    make(ctx, inst) {
      const s = ctx.addLine(0, { color: inst.color, lineWidth: inst.width ?? 2 });
      const nb = Math.round(inst.params.bands ?? 0);
      const bands = [];
      for (let k = 1; k <= nb; k++) bands.push([ctx.addLine(0, { color: hexA(inst.color, 0.6), lineWidth: 1, lineStyle: 2 }), ctx.addLine(0, { color: hexA(inst.color, 0.6), lineWidth: 1, lineStyle: 2 })]);
      let r = { vwap: [], bands: [] };
      let last = [];
      return {
        series: [s, ...bands.flat()],
        render(bars, from) {
          last = bars;
          r = C.vwap(bars, ctx.dayKey, bands.map((_, k) => k + 1));
          paintSessionLine(s, bars, r.vwap, ctx, from);
          bands.forEach(([u, d], k) => {
            paintSessionLine(u, bars, r.bands[k].up, ctx, from);
            paintSessionLine(d, bars, r.bands[k].dn, ctx, from);
          });
        },
        // 범례: 값 뒤에 지금 자리를 한마디로 (1배 안 = 보통, 1~2배 = 강함·약함, 2배 넘음 = 따라가지 말기)
        legend: (i) => {
          const v = r.vwap[i];
          const c = last[i]?.c;
          return [{ label: "VWAP", value: v == null ? "—" : `${ctx.fmt(v)}${c == null ? "" : ` · ${vwapZone(c, v, r.bands[0]?.up[i], r.bands[0]?.dn[i], r.bands[1]?.up[i], r.bands[1]?.dn[i])}`}`, color: inst.color }];
        },
      };
    },
  },
  // 주·월 VWAP (0.25.0, 사용자 요청 2026-11-23: "일봉에서도 보이는 건 이번 주·이번 달 평균가니까 기존 VWAP이랑 분리").
  // 분봉 전용 VWAP(당일)과 따로. 일·주·월봉에서 그 주·달·해 첫 봉부터 다시 시작. 차트 봉보다 짧은 기간 줄은 숨긴다 (주봉 차트의 '이번 주' = 봉 하나)
  pvwap: {
    short: "주·월 VWAP",
    pane: "price",
    params: [
      { key: "week", label: "이번 주", def: true, type: "bool", tip: "일봉에서만 보여요 (주봉 이상은 봉 하나가 한 주라서)" },
      { key: "month", label: "이번 달", def: true, type: "bool", tip: "일봉·주봉에서 보여요. 주봉은 그 주 월요일이 있는 달로 묶어요" },
      { key: "year", label: "올해", def: false, type: "bool", tip: "일봉·주봉·월봉에서 보여요 (1월 1일부터의 평균 단가)" },
    ],
    color: "#5ec8d8",
    dailyOnly: true,
    needsVolume: true,
    make(ctx, inst) {
      const p = inst.params;
      const rows = [
        { tf: "1W", on: p.week, name: "주", color: inst.color },
        { tf: "1M", on: p.month, name: "월", color: "#ffb020" },
        { tf: "1Y", on: p.year, name: "년", color: "#b18cff" },
      ].filter((L) => L.on && TF_SEC[L.tf] > TF_SEC[ctx.tf]);
      for (const L of rows) {
        L.s = ctx.addLine(0, { color: L.color, lineWidth: inst.width ?? 2 });
        L.key = (t) => periodOf(L.tf, t);
        L.vals = [];
      }
      let last = [];
      return {
        series: rows.map((L) => L.s),
        render(bars, from) {
          last = bars;
          for (const L of rows) {
            L.vals = C.vwap(bars, L.key).vwap;
            paintSessionLine(L.s, bars, L.vals, ctx, from, L.key);
          }
        },
        legend: (i) => {
          if (!rows.length) return [{ label: "주·월 VWAP", value: ctx.tf === "1M" && !p.year ? "월봉에선 '올해' 선만 그려요 (꺼져 있음)" : "이 봉에선 숨김 · 일봉에서 보세요", color: inst.color }];
          const b = last[i];
          return rows.map((L) => {
            const v = L.vals[i];
            return { label: `${L.name} VWAP`, value: v == null ? "—" : `${ctx.fmt(v)}${b ? ` · ${b.c >= v ? "위" : "아래"}` : ""}`, color: L.color };
          });
        },
      };
    },
  },
  orb: {
    short: "ORB",
    pane: "price",
    params: [{ key: "minutes", label: "장 시작 몇 분", def: 15, min: 1, max: 120 }],
    color: "#ffb020",
    intradayOnly: true,
    make(ctx, inst) {
      const up = ctx.addLine(0, { color: hexA(upColor(), 0.9), lineWidth: inst.width ?? 2, lineStyle: 2 });
      const dn = ctx.addLine(0, { color: hexA(downColor(), 0.9), lineWidth: inst.width ?? 2, lineStyle: 2 });
      const m = Math.max(1, Math.round(inst.params.minutes ?? 15));
      let r = { hi: [], lo: [] };
      return {
        series: [up, dn],
        render(bars, from) {
          const start = ctx.info.rth ? ctx.info.rth[0] : ctx.info.anchor ?? 0;
          r = C.openingRange(bars, m, ctx.dayKey, ctx.tod, start);
          paintSessionLine(up, bars, r.hi, ctx, from);
          paintSessionLine(dn, bars, r.lo, ctx, from);
        },
        legend: (i) => [
          { label: `ORB ${m}분 고`, value: ctx.fmt(r.hi[i]), color: hexA(upColor(), 0.9) },
          { label: "저", value: ctx.fmt(r.lo[i]), color: hexA(downColor(), 0.9) },
        ],
      };
    },
  },
  pdhl: {
    short: "PDH/PDL",
    pane: "price",
    params: [],
    color: "#c9ced6",
    intradayOnly: true,
    make(ctx, inst) {
      const lv = new Levels();
      ctx.attach(lv);
      return {
        series: [],
        prims: [lv],
        render(bars) {
          lv.setData(dayLevels(bars, ctx, (prev, cur, day) => {
            const out = [];
            if (prev) {
              out.push({ price: prev.h, color: hexA(upColor(), 0.8), label: "PDH", dash: true });
              out.push({ price: prev.l, color: hexA(downColor(), 0.9), label: "PDL", dash: true });
              out.push({ price: prev.c, color: "rgba(201,206,214,0.7)", label: "PDC", dash: true });
            }
            if (day.pre) {
              out.push({ price: day.pre.h, color: "rgba(255,176,32,0.8)", label: "PMH", dash: true });
              out.push({ price: day.pre.l, color: "rgba(255,176,32,0.8)", label: "PML", dash: true });
            }
            return out;
          }));
        },
        legend: () => [{ label: "PDH/PDL/PDC", value: "", color: inst.color }],
      };
    },
  },
  pivots: {
    short: "Pivots",
    pane: "price",
    params: [],
    color: "#b18cff",
    intradayOnly: true,
    make(ctx, inst) {
      const lv = new Levels();
      ctx.attach(lv);
      return {
        series: [],
        prims: [lv],
        render(bars) {
          lv.setData(dayLevels(bars, ctx, (prev) => {
            if (!prev) return [];
            const p = C.pivotLevels(prev.h, prev.l, prev.c);
            return [
              { price: p.R2, color: hexA(upColor(), 0.55), label: "R2" },
              { price: p.R1, color: hexA(upColor(), 0.8), label: "R1" },
              { price: p.P, color: "rgba(232,234,237,0.8)", label: "P" },
              { price: p.S1, color: hexA(downColor(), 0.85), label: "S1" },
              { price: p.S2, color: hexA(downColor(), 0.6), label: "S2" },
            ];
          }));
        },
        legend: () => [{ label: "Pivots (Classic)", value: "", color: inst.color }],
      };
    },
  },
  triangle_auto: {
    short: "Auto Triangle",
    pane: "price",
    params: [
      { key: "n", label: "프랙탈 크기", def: 2, min: 1, max: 6 },
      { key: "lookback", label: "찾는 구간(봉)", def: 150, min: 40, max: 600, step: 10 },
      { key: "past", label: "지난 삼각형", type: "bool", def: true, tip: "예전에 찾았던 삼각형을 흐린 점선으로 남겨요 (받아 둔 봉 중 최근 2,000봉 안)\n봉마다 그때까지의 봉으로만 찾은 것이라, 그때 봤어도 똑같이 보였을 모양이에요\n화살표 = 어느 쪽으로 이탈했나" },
    ],
    color: "#ffb020",
    make(ctx, inst) {
      const P = inst.params;
      const prim = new AutoTriangle(inst.color);
      ctx.attach(prim);
      let tri = null;
      let past = []; // 0.38.0 지난 삼각형
      let state = null; // triangleHistory가 이어서 훑을 때 쓰는 것
      let nBars = 0;
      let lastN = -1;
      const BRK = (b) => (b.up ? "▲ 위 이탈" : "▼ 아래 이탈");
      return {
        series: [],
        prims: [prim],
        scaleAware: true, // 0.28.0: Alt+L로 눈금을 바꾸면 바로 다시 찾는다
        render(bars, from) {
          // 새 봉이 생길 때만 다시 찾는다 (실시간으로 마지막 봉만 바뀌면 그대로)
          if (from && bars.length === lastN && !tri?.breakout) return;
          lastN = nBars = bars.length;
          const log = ctx.log;
          const opt = { n: P.n, lookback: P.lookback, f: log ? Math.log : (x) => x, finv: log ? Math.exp : (x) => x };
          if (ctx.info.line) [tri, past] = [null, []];
          else if (P.past) ({ cur: tri, past, state } = triangleHistory(bars, opt, state));
          else [tri, past] = [findTriangle(bars, opt), []];
          prim.setData(tri, tri ? `자동 · 참고용 · ${tri.name}` : "", past);
          // 지난 것의 이탈 = 흐린 작은 화살표 (글자 없이), 지금 것 = 글자까지
          const marks = past
            .filter((t) => t.breakout)
            .map(({ breakout: b }) => ({ time: ctx.time(bars[b.i].t), position: b.up ? "aboveBar" : "belowBar", shape: b.up ? "arrowUp" : "arrowDown", size: 0.7, color: rgba(b.up ? upColor() : downColor(), 0.55), text: "" }));
          const b = tri?.breakout;
          if (b) marks.push({ time: ctx.time(bars[b.i].t), position: b.up ? "aboveBar" : "belowBar", shape: b.up ? "arrowUp" : "arrowDown", color: b.up ? upColor() : downColor(), text: BRK(b) });
          ctx.setMarkers(inst.uid, marks);
        },
        legend: () => {
          const out = [];
          if (tri) {
            out.push({ label: "Auto Triangle", value: `${tri.name} (자동·참고용)`, color: inst.color });
            out.push({ label: "", action: { text: "📌 그림으로 고정", tip: "이 삼각형을 직접 그린 Triangle Pattern으로 바꿔요", onclick: () => ctx.pinTriangle(tri) } });
          } else {
            // 지금 없으면 마지막 것을 알려 준다 (0.38.0: 열 때마다 "지금은 없음"만 보여서 고장 난 줄 알았다)
            const t = past[past.length - 1];
            const at = t ? (t.breakout ? t.breakout.i : t.end) : 0;
            out.push({ label: "Auto Triangle", value: t ? `지금은 없음 · 마지막: ${t.name} ${t.breakout ? BRK(t.breakout) : "이탈 없이 끝"} (${nBars - 1 - at}봉 전)` : "지금은 없음", color: inst.color });
          }
          if (past.length) {
            const u = past.filter((t) => t.breakout?.up).length;
            const d = past.filter((t) => t.breakout && !t.breakout.up).length;
            const none = past.length - u - d;
            out.push({ label: "지난", value: `${past.length}개 (▲ ${u} · ▼ ${d}${none ? ` · 이탈 없음 ${none}` : ""})`, color: "#a0a6ae" });
          }
          return out;
        },
      };
    },
  },
  // 자동 박스 (0.49.0, 사용자 2026-12-05 "박스도 자동으로 해주면 좋고"): 위·아래 끝을 번갈아 친 옆걸음 구간 (indicators/box.js)
  box_auto: {
    short: "Auto Box",
    pane: "price",
    params: [
      { key: "touch", label: "번갈아 터치", def: 3, min: 3, max: 8, tip: "위 끝 · 아래 끝을 번갈아 몇 번 건드려야 박스로 볼지 (같은 쪽을 연달아 친 건 한 번으로 세요)\n3 = 위·아래·위 (기본, 0.54.0부터) · 4로 올리면 더 늦게 · 더 적게 떠요\n가짜 이탈 거르기는 아래 '가짜 이탈(봉)' 설정이라 이 숫자와 상관없어요" },
      { key: "minBars", label: "최소 폭(봉)", def: 20, min: 8, max: 200, tip: "박스 시작부터 적어도 몇 봉이 지나야 박스로 볼지" },
      { key: "maxAtr", label: "최대 높이(ATR 배)", def: 10, min: 3, max: 30, tip: "박스 높이가 ATR(14)의 몇 배까지면 박스로 볼지 (너무 큰 흔들림은 빼려고)" },
      { key: "back", label: "가짜 이탈(봉)", def: 3, min: 1, max: 10, tip: "종가가 박스 밖으로 나간 뒤 이 봉 수 안에 다시 들어오면 가짜 이탈 (박스는 이어져요)\n이 봉 수 내내 밖에서 끝나면 진짜 이탈 → 박스 끝" },
      { key: "n", label: "꼭짓점 크기", def: 2, min: 1, max: 6, tip: "고점 · 저점 = 왼쪽 N봉보다 높고(낮고) 오른쪽 N봉보다 높거나 같은(낮거나 같은) 봉\n오른쪽 N봉이 생겨야 확정이라 그만큼 늦게 세요" },
      { key: "lookback", label: "찾는 구간(봉)", def: 200, min: 60, max: 600, step: 10, tip: "박스 시작을 몇 봉 앞까지 찾아볼지" },
      { key: "profile", label: "박스 안 매물대", type: "bool", def: true, tip: "박스 왼쪽에 박스 안 거래량을 가격 칸(12칸)으로, 노란 점선 = 가장 많이 거래된 칸(POC)\n코인·선물 차트는 바이낸스 체결로 매수 · 매도를 나눠요 (주식은 봉 색 짐작)" },
      { key: "rr", label: "손익비", type: "bool", def: true, tip: "범례에 박스 매매의 손익비 (계산만, 매매 신호 아님)\n가격이 박스 가운데 아래면 롱, 위면 숏 쪽을 보여 줘요\n띠에서 = 띠 안쪽 선에 지정가 · 지금 = 지금 가격에 시장가\n1차 목표 = 박스 가운데 · 2차 = 반대쪽 띠 안쪽 선 · 손절 = 박스 끝 너머 (아래 설정)\n본전 승률 = 💰 모의매매 수수료·미끄러짐까지 넣은 값 (이보다 자주 이겨야 남아요)\n손절 때 잃는 돈의 25% 넘게가 수수료면 ⚠ (25% = 제가 정한 값)" },
      { key: "stopAtr", label: "손절 여유 (ATR 배)", def: 0.2, min: 0, max: 2, step: 0.05, tip: "손절을 박스 끝에서 ATR(14)의 몇 배 더 바깥에 둘지 (0.2 = 제가 정한 값)\n0 = 박스 끝 바로" },
      { key: "past", label: "지난 박스", type: "bool", def: true, tip: "예전에 찾았던 박스를 흐린 점선으로 (불러온 봉 전부 — 차트를 뒤로 넘기면 더 옛날 것까지)\n봉마다 그때까지의 봉으로만 찾은 것이라, 그때 봤어도 똑같이 보였을 박스예요\n작은 화살표 = 진짜 이탈한 쪽, 회색 점 = 가짜 이탈" },
    ],
    color: "#5ec8d8",
    make(ctx, inst) {
      const P = inst.params;
      const sec = TF_SEC[ctx.tf];
      const prim = new AutoBoxes(inst.color);
      ctx.attach(prim);
      let bars = [];
      let res = { cur: null, past: [] };
      let state = null;
      let grades = [];
      let lastN = -1;
      let atrNow = null; // 손익비 손절 여유 (0.54.0): 마지막 끝난 봉의 ATR(14)
      let inBox = null; // 박스 안 진짜 매수 · 매도 (코인 · 선물)
      const back = P.back ?? 3;
      const opt = { n: P.n ?? 2, touch: P.touch ?? 3, minBars: P.minBars ?? 20, maxAtr: P.maxAtr ?? 10, back, lookback: P.lookback ?? 200 };
      const BRK = (k) => (k.up ? "▲ 위 이탈" : "▼ 아래 이탈");
      // 박스 안 매수 · 매도 = 바이낸스 체결 (OKX · 하이퍼리퀴드는 같은 종목의 매수 비율 × 이 차트 거래량)
      const flow = openFlow(ctx.info, ctx.tf, () => paint());
      const paint = () => {
        if (!bars.length) return;
        const last = bars.length - 1;
        const cur = res.cur;
        const show = (b, toIdx) => ({ ...b, toIdx, touches: b.touches.map((t) => ({ ...t, p: t.side > 0 ? bars[t.i].h : bars[t.i].l })) });
        const past = P.past === false ? [] : res.past.map((b) => show(b, b.breakout.i));
        let prof = null;
        inBox = null;
        if (cur && flow.state === "ok") {
          let buy = 0;
          let sell = 0;
          let got = 0;
          for (let i = cur.start; i <= last; i++) {
            const s = flow.share(bars[i].t);
            if (s == null || !(bars[i].v > 0)) continue;
            buy += s * bars[i].v;
            sell += (1 - s) * bars[i].v;
            got++;
          }
          if (got) inBox = { buy, sell, got, all: last - cur.start + 1 };
        }
        if (cur && P.profile !== false) {
          prof = boxProfile(bars, cur, last);
          if (prof && flow.state === "ok") prof = C.profileRealBuy(prof, flow.rows(bars[cur.start].t, bars[last].t + sec).list) ?? prof;
        }
        prim.setData(cur ? show(cur, last) : null, past, prof, cur ? `자동 박스 · 참고용 · ${PRIOR_NAME[cur.prior]}` : "");
        // 이탈 · 가짜 이탈 표시: 지난 것은 흐리게 글자 없이, 지금 것은 글자까지
        const T = (i) => ctx.time(bars[i].t);
        const marks = [];
        for (const b of past) {
          for (const f of b.fakes) marks.push({ time: T(f.i), position: f.up ? "aboveBar" : "belowBar", shape: "circle", size: 0.5, color: "rgba(160,166,174,0.55)", text: "" });
          const k = b.breakout;
          marks.push({ time: T(k.i), position: k.up ? "aboveBar" : "belowBar", shape: k.up ? "arrowUp" : "arrowDown", size: 0.7, color: rgba(k.up ? upColor() : downColor(), 0.55), text: "" });
        }
        if (cur) {
          for (const f of cur.fakes) marks.push({ time: T(f.i), position: f.up ? "aboveBar" : "belowBar", shape: "circle", size: 0.7, color: "#a0a6ae", text: f.up ? "가짜 ▲" : "가짜 ▼" });
          if (cur.out) marks.push({ time: T(cur.out.i), position: cur.out.up ? "aboveBar" : "belowBar", shape: cur.out.up ? "arrowUp" : "arrowDown", color: cur.out.up ? upColor() : downColor(), text: "나감?" });
        } else {
          // 막 끝난 박스의 이탈은 글자까지 (30봉 동안)
          const k = res.past[res.past.length - 1]?.breakout;
          if (k && last - k.i <= 30) marks.push({ time: T(k.i), position: k.up ? "aboveBar" : "belowBar", shape: k.up ? "arrowUp" : "arrowDown", color: k.up ? upColor() : downColor(), text: `박스 ${BRK(k)}` });
        }
        ctx.setMarkers(inst.uid, marks);
        ctx.legendSoon?.();
      };
      // 손익비 줄 (0.54.0): 띠에서 들어갈 때 · 지금 가격으로 들어갈 때 · 수수료 몫 경고
      const rrLegend = (cur, price) => {
        const q = boxRR(cur, price, atrNow, { stopAtr: P.stopAtr ?? 0.2, r: tradeRules(ctx.tradeCfg?.() ?? {}) });
        if (!q) return [];
        const long = q.side > 0;
        const color = long ? upColor() : downColor();
        const f = ctx.fmt;
        const pc = (x) => `${Math.round(x * 100)}%`;
        const n1 = (x) => x.toFixed(x < 10 ? 1 : 0);
        const risk = (L) => `${L.riskPct.toFixed(L.riskPct < 1 ? 2 : 1)}%`;
        const legs = (L, px) => `가운데${px ? ` ${f(q.t1)}` : ""} → ${n1(L.rr1)} (본전 ${pc(L.need1)}) · 반대 띠${px ? ` ${f(q.t2)}` : ""} → ${n1(L.rr2)} (본전 ${pc(L.need2)})`;
        // 한 줄씩 (br = 다음 줄로)
        const out = [{ br: true }, { label: `손익비 ${long ? "▲ 롱" : "▼ 숏"}`, value: `${long ? "아래" : "위"} 띠 ${f(q.band.entry)}에서 · 손절 ${f(q.stop)} (${risk(q.band)}) · ${legs(q.band, true)}`, color }];
        if (q.now) out.push({ br: true }, { label: "", value: `지금 ${f(price)}에서 ${long ? "롱" : "숏"}이면 · 손절 ${risk(q.now)} · ${legs(q.now, false)}`, color });
        const worst = Math.max(q.band.cost, q.now?.cost ?? 0);
        if (worst >= 0.25) out.push({ br: true }, { label: "", value: `⚠ 손절폭이 좁아 손절 때 잃는 돈의 ${pc(worst)}가 수수료·미끄러짐이에요`, color: "#ffb020" });
        out.push({ br: true });
        return out;
      };
      const want = () => {
        const c = res.cur;
        if (!c || flow.state === "none" || !bars.length) return;
        const end = bars[bars.length - 1];
        flow.need(bars[c.start].t, end.t, { t: end.t, c: end.c, sec });
      };
      return {
        series: [],
        prims: [prim],
        render(b, from) {
          bars = b;
          // 새 봉이 생길 때만 다시 훑는다 (끝난 봉으로만 정하니 지금 봉이 바뀌어도 그대로)
          if (from && b.length === lastN) return;
          lastN = b.length;
          if (ctx.info.line || b.length < 40) [res, state] = [{ cur: null, past: [] }, null];
          else {
            const r = scanBoxes(b, opt, state);
            res = { cur: r.cur, past: r.past };
            state = r.state;
          }
          grades = res.past.map((x) => gradeBox(x, b));
          if (b.length > 15) atrNow = C.atr(b, 14)[b.length - 2] ?? null;
          want();
          paint();
        },
        legend: () => {
          const out = [];
          const last = bars.length - 1;
          const cur = res.cur;
          if (cur) {
            const tops = cur.touches.filter((t) => t.side > 0).length;
            const pct = ((cur.hi - cur.lo) / cur.lo) * 100;
            out.push({ label: "Auto Box", value: `${PRIOR_NAME[cur.prior]} · 터치 위 ${tops} · 아래 ${cur.touches.length - tops} · 높이 ${pct.toFixed(pct < 1 ? 2 : 1)}% · ${last - cur.start + 1}봉 (자동·참고용)`, color: inst.color });
            out.push({ label: "", value: `위 ${ctx.fmt(cur.hi)} · 아래 ${ctx.fmt(cur.lo)}`, color: inst.color });
            if (cur.out) out.push({ label: "", value: `${cur.out.up ? "▲ 위" : "▼ 아래"}로 나감 · ${Math.max(1, back - (last - 1 - cur.out.i))}봉 더 밖에서 끝나면 이탈, 그 전에 들어오면 가짜`, color: cur.out.up ? upColor() : downColor() });
            if (cur.fakes.length) {
              const u = cur.fakes.filter((f) => f.up).length;
              out.push({ label: "가짜 이탈", value: `▲ ${u} · ▼ ${cur.fakes.length - u}`, color: "#a0a6ae" });
            }
            if (P.rr !== false) out.push(...rrLegend(cur, bars[last].c));
            if (inBox) out.push({ label: "박스 안", value: `매수 ${qty(inBox.buy)} · 매도 ${qty(inBox.sell)} · Δ ${qtySigned(inBox.buy - inBox.sell)}${inBox.got < inBox.all ? ` (${inBox.got}/${inBox.all}봉)` : ""} · ${flow.source}`, color: inBox.buy >= inBox.sell ? upColor() : downColor() });
            out.push({ label: "", action: { text: "📌 그림으로 고정", tip: "이 박스를 직접 그린 Rectangle(네모 박스)로 바꿔요 (오른쪽으로 계속 늘어나게)", onclick: () => ctx.pinBox({ start: cur.start, end: last, hi: cur.hi, lo: cur.lo, extR: true }) } });
          } else {
            // 지금 없으면 마지막 것을 알려 준다 (열 때마다 "지금은 없음"만 보이면 고장 난 줄 안다)
            const b = res.past[res.past.length - 1];
            out.push({ label: "Auto Box", value: b ? `지금은 없음 · 마지막: ${PRIOR_NAME[b.prior]} ${BRK(b.breakout)} (${last - b.breakout.i}봉 전)` : "지금은 없음", color: inst.color });
            if (b) out.push({ label: "", action: { text: "📌 마지막 박스 고정", tip: "마지막 박스를 직접 그린 Rectangle(네모 박스)로 바꿔요", onclick: () => ctx.pinBox({ start: b.start, end: b.breakout.i, hi: b.hi, lo: b.lo, extR: false }) } });
          }
          if (res.past.length && P.past !== false) {
            // 지난 기록 채점 (지나고 나서 본 것): 이탈한 쪽으로 박스 높이만큼 갔나 · 가짜 이탈 뒤 반대 끝까지 갔나
            let u = 0;
            let uh = 0;
            let d = 0;
            let dh = 0;
            let f = 0;
            let fo = 0;
            let open = 0;
            res.past.forEach((b, j) => {
              const g = grades[j];
              if (b.breakout.up) [u, uh] = [u + 1, uh + (g.target === "hit")];
              else [d, dh] = [d + 1, dh + (g.target === "hit")];
              open += g.target === "open";
              f += b.fakes.length;
              fo += g.fakeOpp;
            });
            out.push({ label: "지난", value: `${res.past.length}개 · ▲ 이탈 ${u} (목표 ${uh}) · ▼ 이탈 ${d} (목표 ${dh}) · 가짜 이탈 ${f}번 (반대 끝까지 ${fo})${open ? ` · 아직 보는 중 ${open}` : ""}`, color: "#a0a6ae" });
          }
          return out;
        },
        dispose() {
          flow.dispose();
        },
      };
    },
  },
  // 매물대 (0.36.0 다시 짬): 겹친 비율로 나눠 담기 · 매수·매도 색 · 1·2·3등 덩어리 + 지지·저항 · 빈 구간 · 기간 고정(최근 N일 · 앵커)
  vpvr: {
    short: "VPVR",
    pane: "price",
    params: [
      { key: "range", label: "기간", type: "select", def: "visible", options: [["visible", "보이는 범위"], ["days", "최근 N일 고정"], ["anchor", "📍 앵커 (시작봉부터 지금까지)"]], tip: "보이는 범위 = 화면에 보이는 봉만 (확대·축소하면 바뀜)\n최근 N일 고정 = 화면을 움직여도 그대로\n앵커 = 차트에서 찍은 봉부터 지금까지 (범례의 📍 버튼)" },
      { key: "days", label: "N일", def: 10, min: 1, max: 365, tip: "기간이 '최근 N일 고정'일 때 며칠 (달력 기준)" },
      { key: "rows", label: "칸 수", def: 24, min: 6, max: 120 },
      { key: "split", label: "매수·매도 색", type: "bool", def: true, tip: "코인·선물 차트 = 바이낸스 진짜 체결: 시장가로 산 양 = 매수(양봉 색), 시장가로 판 양 = 매도(음봉 색)\n  OKX·하이퍼리퀴드 차트는 바이낸스 같은 종목의 매수 비율을 그 차트 거래량에 곱해요\n주식 = 봉 색 짐작: 종가 ≥ 시가 봉의 거래량을 매수로 (진짜 체결 방향이 아니라)\n범례에 어느 쪽인지 적혀요" },
      { key: "numbers", label: "칸 숫자", type: "select", def: "all", options: [["all", "매수 / 매도 · 델타"], ["delta", "델타만"], ["vol", "거래량만"], ["off", "끄기"]], tip: "매물대 칸마다 오른쪽 끝에 숫자 (칸 높이가 12px 이상일 때만)\n델타 = 매수 − 매도 (+면 양봉 색, −면 음봉 색)\n단위 = 그 차트 거래량 단위 (코인 개수 · 계약 수)" },
      { key: "nodes", label: "1·2·3등 매물대", type: "bool", def: true, tip: "거래량이 볼록 튀어나온 덩어리 중 큰 것 3개\n1등(POC) = 주황 굵은 선 · 2·3등 = 점선\n오른쪽 눈금에 가격" },
      { key: "sr", label: "지지·저항 글자", type: "bool", def: true, tip: "지금 가격보다 아래 ①②③ 선 = 지지, 위 = 저항, 가격이 그 선 높이(한 칸 안)면 '지금 여기'" },
      { key: "lvn", label: "빈 구간", type: "select", def: "off", options: [["off", "끄기"], ["dim", "연하게"], ["hatch", "연하게 + 빗금"]], tip: "거래량이 칸 평균의 30%가 안 되는 칸 (두 매물대 사이만)\n가격이 빨리 지나가기 쉬운 구간이에요" },
      { key: "dip", label: "덩어리 나누기 %", def: 70, min: 30, max: 95, step: 5, tip: "두 봉우리 사이가 작은 쪽 높이의 이 % 아래로 꺼져야 다른 덩어리로 세요\n낮추면 덩어리가 적어지고, 높이면 많아져요 (70 = 제가 정한 값)" },
      // 기본 꺼짐 (사용자 결정 2026-12-01): BTC 3분·1시간봉 지난 기록 47~53%, SOXL 하락장 숏 쪽 57~62%였지만 같은 때 아무 봉 숏도 55~59% → 추세 덕이 대부분
      { key: "path", label: "위·아래 길", type: "bool", def: false, tip: "지금 가격 위·아래로 같은 거리 안의 거래량을 비교해요\n위가 2배 이상 = 위 막힘 · 아래 빈 길 (숏 쪽)\n아래가 2배 이상 = 아래 받침 · 위 빈 길 (롱 쪽)\n방향 예측이 아니라 길 상태예요 (경고로만 보세요)\nBTC에선 지난 기록이 거의 50%(동전)라 기본은 꺼 뒀어요" },
      { key: "pathAtr", label: "길 거리 (ATR 배)", def: 2, min: 0.5, max: 6, step: 0.5, tip: "위·아래로 얼마나 멀리까지 볼지: 평소 한 봉 폭(ATR 14)의 몇 배 (2 = 제가 정한 값)" },
      { key: "pathRatio", label: "막힘 배수", def: 2, min: 1.2, max: 5, step: 0.1, tip: "한쪽 거래량이 다른 쪽의 이 배수 이상이면 '막힘'이라고 해요 (2 = 제가 정한 값)" },
      { key: "score", label: "지난 기록 채점", type: "bool", def: true, tip: "지난 봉마다 '위·아래 길'을 그때까지의 봉으로 다시 판정해 보고 맞았는지 세요\n맞음 = 판정 쪽으로 ATR×1만큼 먼저 감 · 반대쪽이 먼저 = 틀림\n50% 근처면 동전 던지기와 같아요" },
      { key: "scoreHold", label: "채점 봉 수", def: 20, min: 3, max: 300, tip: "판정 뒤 이 봉 수 안에 위·아래 어느 쪽에도 안 닿으면 세지 않아요 (20 = 제가 정한 값)" },
      { key: "scoreAtr", label: "채점 거리 (ATR 배)", def: 1, min: 0.5, max: 5, step: 0.5, tip: "판정 쪽으로 얼마나 가야 '맞음'인지: ATR의 몇 배 (1 = 제가 정한 값)" },
      { key: "anchor", type: "hidden", def: null }, // {종목 id: {t} 또는 {d}} — 범례 📍 버튼으로 찍는다
    ],
    color: "#ffb020",
    needsVolume: true,
    make(ctx, inst) {
      const P = inst.params;
      const mode = P.range ?? "visible";
      let bars = [];
      let last = null; // 지금 가격 (리플레이면 그 시각 봉의 종가)
      let nodes = [];
      let note = "";
      let count = 0;
      let winBars = []; // 지금 매물대를 만든 봉 (0.37.0 위·아래 길)
      let atrs = [];
      let i0 = 0; // 기간 고정일 때 시작 봉 번호
      let path = null; // {side, up, down, walls}
      let scoreKey = "";
      let score = null;
      const tags = [0, 1, 2].map(() => new AxisTag(0.5));
      const SIDE = { support: "지지", resist: "저항", inside: "지금 여기" };
      // 진짜 매수·매도 (0.47.0): 기간에 맞는 작은 봉(1분~1주)을 바이낸스에서 받아 칸마다 매수 비율 → 막대 색 나눔·칸 숫자
      const flows = new Map(); // 작은 봉 → flow 손잡이
      let flowNote = ""; // 범례: 출처 · 받는 중 · 안 되는 이유
      let self = null;
      const refresh = () => {
        if (bars.length) self?.render(bars);
        ctx.legendSoon?.();
      };
      const flowOf = (t) => {
        if (!flows.has(t)) flows.set(t, openFlow(ctx.info, t, (full) => full && refresh())); // 지금 봉만 바뀐 건 차트가 다시 그릴 때 같이
        return flows.get(t);
      };
      const real = (pr, wb) => {
        flowNote = "";
        if (!pr || P.split === false || !wb.length) return pr;
        const sec = TF_SEC[ctx.tf];
        const a = wb[0].t;
        let b = Math.min(wb[wb.length - 1].t + sec, Date.now() / 1000);
        if (ctx.replaying && ctx.replayEnd != null) b = Math.min(b, ctx.replayEnd);
        const f = flowOf(subTfFor(b - a, ctx.tf));
        if (f.state === "none") {
          flowNote = f.why;
          return pr;
        }
        const end = bars[bars.length - 1];
        f.need(a, b - 1, { t: end.t, c: end.c, sec });
        if (f.state === "error") {
          flowNote = `바이낸스에서 못 받음 (${f.error})`;
          return pr;
        }
        const { list, complete } = f.rows(a, b);
        if (!complete) {
          flowNote = "바이낸스에서 받는 중…";
          return pr;
        }
        // 리플레이: 그 시각까지 다 끝난 작은 봉만 (만드는 중인 봉엔 뒤 체결이 섞여 있다)
        const subSec = TF_SEC[f.tf];
        const out = C.profileRealBuy(pr, ctx.replaying ? list.filter((r) => r.t + subSec <= b) : list);
        if (!out) {
          flowNote = "이 기간 바이낸스 거래 없음";
          return pr;
        }
        flowNote = `${f.source} · ${ctx.tfName(f.tf)} ${list.length.toLocaleString()}개로`;
        return out;
      };
      // 계산이 바뀔 때마다: 1·2·3등, 지지·저항, 빈 구간, 눈금 딱지, 위·아래 길
      const onProfile = (pr) => {
        nodes = [];
        if (pr && P.nodes) {
          nodes = C.profileNodes(pr.vol, (P.dip ?? 70) / 100, 3).map((n, k) => {
            const side = last == null ? "inside" : C.nodeSide(pr, n, last);
            return { ...n, rank: k + 1, side, price: pr.lo + (n.peak + 0.5) * pr.step, text: `${"①②③"[k]}${P.sr ? ` ${SIDE[side]}` : ""}` };
          });
        }
        path = null;
        const a = atrs[atrs.length - 1];
        if (pr && P.path && last != null && a > 0) {
          const { up, down } = C.pathVolume(winBars, last, a * P.pathAtr);
          path = { side: C.pathSide(up, down, P.pathRatio), up, down, walls: C.profileWalls(pr, last) };
        }
        ctx.legendSoon?.(); // 보이는 범위가 정해지거나 바뀌어 새로 구했을 때 범례도 (처음 열면 비어 있었다)
        vp.look = { split: P.split !== false, numbers: P.numbers ?? "all", color: inst.color, nodes, lvn: P.lvn ?? "off", zones: pr && P.lvn && P.lvn !== "off" ? C.lowVolumeZones(pr.vol, 0.3) : [] };
        tags.forEach((t, k) => {
          const n = nodes[k];
          if (n) t.set(n.price, ctx.fmt(n.price), { back: n.rank === 1 ? inst.color : "#d5d9de", fore: "#0b0d10" });
          else t.set(null, "");
        });
      };
      const vp = new VolumeProfile((from, to) => {
        winBars = bars.slice(from, to + 1);
        count = winBars.length;
        return real(C.volumeProfile(winBars, P.rows), winBars);
      }, onProfile);
      ctx.attach(vp);
      tags.forEach((t) => ctx.attach(t));
      const anchorPt = () => P.anchor?.[ctx.info.id] ?? null;
      const pick = () =>
        ctx.pickBar((pt) => ctx.setParam(inst, "anchor", { ...(P.anchor ?? {}), [ctx.info.id]: pt }), "📍 매물대를 시작할 봉을 누르세요 · 근처 고점·저점에 붙어요 (Shift = 안 붙음) · Esc = 취소");
      // 지난 기록 채점 (0.37.0): 마지막 봉(아직 만드는 중)은 빼고, 봉·설정이 바뀔 때만 다시 센다.
      // 창 = 지금과 같은 길이 (보이는 범위 = 지금 보이는 봉 수 · 최근 N일 = N일 · 앵커 = 시작봉부터)
      const scoreNow = () => {
        if (!P.score || bars.length < 3 || (mode === "anchor" && (note || !count))) return null;
        const n = bars.length - 1;
        const win = mode === "visible" ? { count } : mode === "days" ? { sec: (P.days ?? 10) * 86400 } : { from: i0 };
        const key = [n, bars[0].t, bars[n - 1].t, JSON.stringify(win), P.pathAtr, P.pathRatio, P.scoreHold, P.scoreAtr].join("|");
        if (key !== scoreKey) {
          scoreKey = key;
          score = C.pathScore(bars.slice(0, n), atrs, { win, dist: P.pathAtr, ratio: P.pathRatio, hold: P.scoreHold, target: P.scoreAtr });
        }
        return score;
      };
      return (self = {
        series: [],
        prims: [vp, ...tags],
        render(b) {
          bars = b;
          last = b.length ? b[b.length - 1].c : null;
          atrs = P.path ? C.atr(b, 14) : [];
          note = "";
          if (mode === "visible") return vp.showVisible();
          i0 = 0;
          let text = "";
          if (mode === "days") {
            i0 = C.recentStart(b, (P.days ?? 10) * 86400);
            text = `최근 ${P.days ?? 10}일`;
          } else {
            const L = ctx.barOf(anchorPt());
            if (L == null) note = anchorPt() ? "" : "pick";
            else if (L > b.length - 1 + 1e-6) note = "after"; // 리플레이가 시작봉보다 앞
            if (L == null || note) {
              count = 0;
              winBars = [];
              return vp.setFixed(null, null);
            }
            if (L < 0) note = "cut"; // 받아 둔 봉이 시작봉보다 뒤에서 시작
            i0 = L < 0 ? 0 : Math.floor(L + 1e-6);
            text = "📍 시작";
          }
          count = b.length - i0;
          winBars = b.slice(i0);
          vp.setFixed(real(C.volumeProfile(winBars, P.rows), winBars), { L: i0, text });
        },
        dispose() {
          for (const f of flows.values()) f.dispose();
        },
        legend: () => {
          const head = mode === "days" ? `최근 ${P.days ?? 10}일` : mode === "anchor" ? "📍 앵커" : "보이는 범위";
          // 믿을 만한지 (0.37.0): 봉 수 (100봉 미만 = 적음) · ①이 ②의 몇 배 (1.2배 미만 = 비슷, 1.5배 이상 = 뚜렷). 기준은 제가 정한 값
          const facts = [];
          if (count) facts.push(`${count.toLocaleString()}봉${count < 100 ? " (적음)" : ""}`);
          if (nodes.length === 1) facts.push("① 하나뿐");
          else if (nodes.length > 1 && nodes[1].vol > 0) {
            const r = nodes[0].vol / nodes[1].vol;
            facts.push(`①이 ②의 ${r.toFixed(2)}배${r < 1.2 ? " (비슷)" : r >= 1.5 ? " (뚜렷)" : ""}`); // 소수 둘째 자리: 1.19가 "1.2배 (비슷)"로 보이면 헷갈림
          }
          const out = [{ label: `VPVR ${head}`, value: facts.join(" · "), color: inst.color }];
          if (mode === "anchor") {
            if (note === "pick") out.push({ label: "", value: "차트에서 시작봉을 찍어 주세요 →" });
            if (note === "after") out.push({ label: "", value: "시작봉이 지금 시각보다 뒤예요" });
            if (note === "cut") out.push({ label: "", value: "그 앞 봉이 없어서 첫 봉부터" });
            out.push({ action: { text: anchorPt() ? "📍 다시 찍기" : "📍 시작봉 찍기", tip: "누른 다음 차트에서 봉 하나를 누르면 그 봉부터 지금까지로 매물대를 계산해요\n종목마다 따로 기억해요", onclick: pick } });
          }
          if (P.sr && nodes.length && last != null) {
            const inside = nodes.find((n) => n.side === "inside");
            const below = nodes.filter((n) => n.side === "support").sort((x, y) => y.price - x.price)[0];
            const above = nodes.filter((n) => n.side === "resist").sort((x, y) => x.price - y.price)[0];
            if (inside) out.push({ label: `지금 ${"①②③"[inside.rank - 1]} 자리`, value: ctx.fmt(inside.price), color: "#a0a6ae" });
            out.push({ label: "아래 지지", value: below ? ctx.fmt(below.price) : "없음", color: "#a0a6ae" });
            out.push({ label: "위 저항", value: above ? ctx.fmt(above.price) : "없음", color: "#a0a6ae" });
          }
          // 위·아래 길 (0.37.0): 둘째 줄. 신호가 아니라 길 상태 → 큰 딱지 대신 색 글자
          if (path?.side) {
            const [what, side, color] = PATH_TEXT[path.side]();
            const { up, down, walls } = path;
            const lean = !(down > 0) ? "아래 거래 없음" : !(up > 0) ? "위 거래 없음" : up >= down ? `위가 아래의 ${(up / down).toFixed(1)}배` : `아래가 위의 ${(down / up).toFixed(1)}배`;
            const pct = (p) => {
              const x = Math.abs(((p - last) / last) * 100);
              return `${p >= last ? "+" : "−"}${x.toFixed(x < 1 ? 2 : 1)}%`; // 1% 안쪽은 소수 둘째 자리 (분봉에선 0.0%만 나왔다)
            };
            const wall = (p, name) => `${name} 벽 ${p == null ? "없음" : pct(p)}`;
            out.push({ br: true }, { label: `${what} (${side})`, value: `${lean} · ${wall(walls.up, "위")} · ${wall(walls.down, "아래")}`, color });
            const s = scoreNow();
            if (s) {
              const one = (x, name) => (x.n ? `${name} ${x.n}번 중 ${x.win}번 맞음 (${Math.round((x.win / x.n) * 100)}%)` : `${name} 없음`);
              const few = s.long.n + s.short.n < 10 ? " · 아직 적음" : "";
              out.push({ label: "지난 기록", value: `${one(s.short, "숏 쪽")} · ${one(s.long, "롱 쪽")}${few}`, color: "#a0a6ae" });
            }
          }
          // 매수·매도 합계 (0.47.0): 진짜(바이낸스 체결)인지 봉 색 짐작인지 같이
          const pr = vp.prof;
          if (P.split !== false && pr) {
            const V = pr.vol.reduce((s, x) => s + x, 0);
            const B = pr.buy.reduce((s, x) => s + x, 0);
            out.push({ br: true }, { label: pr.real ? "매수·매도" : "매수·매도 (봉 색 짐작)", value: `매수 ${qty(B)} · 매도 ${qty(V - B)} · 델타 ${qtySigned(2 * B - V)}`, color: "#a0a6ae" });
            if (flowNote) out.push({ label: "", value: flowNote, color: "#a0a6ae" });
          }
          return out;
        },
      });
    },
  },

  // 풋프린트 (0.48.0, 사용자 요청 2026-12-05): 봉마다 가격 칸별 시장가 매도 × 매수 (바이낸스 체결 묶음). 0.51.0부터 누른 봉만 받는다 (flow/footprint.js)
  footprint: {
    short: "Footprint",
    pane: "price",
    params: [
      { key: "show", label: "칸 글자", type: "select", def: "both", options: [["both", "매도 × 매수"], ["delta", "칸 델타만"]], tip: "매도 × 매수 = 왼쪽이 시장가로 판 양, 오른쪽이 시장가로 산 양\n칸 델타만 = 매수 − 매도 하나 (봉이 좁을 때도 이렇게 나와요)" },
      { key: "imbalance", label: "불균형 굵게", type: "bool", def: true, tip: "한 칸의 매수가 바로 아래 칸 매도의 N배 이상이면 매수 숫자를 굵은 양봉 색으로,\n한 칸의 매도가 바로 위 칸 매수의 N배 이상이면 매도 숫자를 굵은 음봉 색으로 (대각선 비교)" },
      { key: "ratio", label: "불균형 배수", def: 3, min: 1.5, max: 10, step: 0.5, tip: "불균형으로 볼 배수 (3 = 흔히 쓰는 값)" },
      { key: "rate", label: "1분에 요청", def: 40, min: 5, max: 55, tip: "바이낸스에 체결을 1분에 몇 번까지 물어볼지 (한 번에 1,000개, 무게 20)\n바이낸스 한도는 1분에 무게 2,400 → 40번이면 800 (차트 받기 몫을 남겨요)" },
    ],
    color: "#ffb020",
    needsVolume: true,
    make(ctx, inst) {
      const P = inst.params;
      const sec = TF_SEC[ctx.tf];
      const ts = ctx.chart.timeScale();
      let bars = [];
      let fp = null;
      let timer = 0;
      // 리플레이: 리플레이 시각까지 다 끝난 봉만
      const done = (b) => !ctx.replaying || ctx.replayEnd == null || b.t + sec <= ctx.replayEnd;
      const nOf = (t) => flow.row(t)?.n ?? 0;
      const view = new FootprintView(() => fp && { bars, fp, mult: flow.mult, hidden: (b) => !done(b), n: nOf, imbalance: P.imbalance !== false, ratio: P.ratio ?? 3, show: P.show ?? "both" });
      ctx.attach(view);
      // 국내 주식 (0.56.0): 한투 실시간 체결을 앱이 켜져 있는 동안 1분 조각으로 모은 것 (flow/kis.js). 바이낸스 체결은 안 묻는다
      const kr = krCodeOf(ctx.info);
      const connect = () => {
        if (fp || flow.state !== "ok" || !flow.sym) return;
        const onFp = () => {
          view.update();
          ctx.legendSoon?.();
        };
        // 정규장만 보는 차트 · 일봉(정규장 봉)은 프리 · 애프터 1분을 빼야 봉과 같은 시간이 된다 (0.57.0)
        const keep = (mt) => (ctx.ext && sec < 86400) || ctx.isRegular(mt);
        fp = kr ? openKisFootprint(kr, ctx.tf, sec, onFp, undefined, undefined, { keep }) : openFootprint(flow.sym, ctx.tf, sec, onFp);
        fp.setLimit(P.rate ?? 40);
      };
      // 봉마다 체결 수(받을 양 어림)는 바이낸스 봉에서 → flow (1분봉 등 그 봉 그대로)
      const flow = kr
        ? { state: sec > 0 && sec <= 86400 && sec % 60 === 0 ? "ok" : "none", why: "국내 주식 풋프린트는 1분봉 ~ 일봉에서만 봐요", sym: `KRX:${kr}`, mult: 1, source: "한투 KRX 체결", error: "", row: () => null, need() {}, dispose() {} }
        : openFlow(ctx.info, ctx.tf, () => {
            connect();
            want();
            view.update();
          });
      if (kr) connect();
      // 화면이 멈추면(0.3초) 보이는 봉만, 최근 봉부터 받기. 확대 전(봉 간격이 좁음)에는 아무것도 안 받는다
      // 0.3초는 화면을 움직일 때만 다시 센다. 실시간 봉 갱신은 이미 기다리는 중이면 그대로 둔다 (BTC처럼 0.25초마다 갱신돼도 멈추지 않게)
      const want = (restart = false) => {
        if (timer && !restart) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          timer = 0;
          if (!bars.length) return;
          const r = ts.getVisibleLogicalRange();
          const end = bars[bars.length - 1];
          const i0 = Math.max(0, Math.min(bars.length - 1, Math.floor(r ? r.from : bars.length - 30)));
          const i1 = Math.max(i0, Math.min(bars.length - 1, Math.ceil(r ? r.to : bars.length - 1)));
          if (flow.state !== "none") flow.need(bars[i0].t, end.t, { t: end.t, c: end.c, sec });
          if (!fp) return;
          // 바이낸스에는 누른 봉만 묻는다 (0.51.0). 확대했을 때 보이는 봉은 PC에 저장된 것만 꺼내 보인다 (멀리서는 누른 봉 하나만)
          if ((ts.options().barSpacing ?? 6) < FP_MIN_SPACING) return fp.want([], end.t);
          const list = [];
          for (let i = i1; i >= i0; i--) if (done(bars[i])) list.push({ t: bars[i].t, n: nOf(bars[i].t) });
          fp.want(list, end.t);
        }, 300);
      };
      const onRange = () => want(true);
      ts.subscribeVisibleLogicalRangeChange(onRange);
      // 봉을 눌러야 받는다 (0.51.0, 사용자: "자동으로 하니까 한 번에 받아져서 당황스러워 → 다 수동으로"). 봉 위아래 끝 12px 안을 누르기.
      // 멀리서(봉 간격이 좁음)는 누른 봉 하나만 크게 (0.50.0, 같은 봉 · 연 칸을 다시 누르면 닫기)
      const onClick = (p) => {
        if (!fp || p?.logical == null || !p.point) return;
        if (p.paneIndex != null && p.paneIndex !== 0) return;
        const b = bars[Math.round(p.logical)];
        if (!view.zoomOk) {
          if (view.inPick(p.point.x, p.point.y) || (b && b.t === view.pick && view.onCandle(b, p.point.y))) view.pick = null;
          else if (b && done(b) && view.onCandle(b, p.point.y)) {
            view.pick = b.t;
            fp.grab(b.t);
          } else return;
        } else {
          if (!b || !done(b) || !view.onCandle(b, p.point.y)) return;
          const st = fp.state(b.t);
          if (st === "ok" || st === "live") return;
          fp.grab(b.t);
        }
        view.update();
        ctx.legendSoon?.();
      };
      ctx.chart.subscribeClick(onClick);
      const visibleCounts = () => {
        const r = ts.getVisibleLogicalRange();
        const out = { ok: 0, live: 0, part: 0, loading: 0, wait: 0, checking: 0, archive: 0, fail: 0, none: 0, db: 0 };
        if (!r || !fp) return out;
        for (let i = Math.max(0, Math.floor(r.from)); i <= Math.min(bars.length - 1, Math.ceil(r.to)); i++) {
          if (!done(bars[i])) continue;
          out[fp.state(bars[i].t)]++;
          if (fp.fromDb(bars[i].t)) out.db++;
        }
        return out;
      };
      // 범례 아래: 봉 하나의 매수 · 매도 · Δ · POC
      const details = (b, source) => {
        const c = b && done(b) && fp ? fp.candle(b.t) : null;
        if (!c?.count || !view.step) return [];
        const B = c.bin?.step === view.step ? c.bin : null;
        const buy = B ? B.buy : [...c.prices.values()].reduce((s, x) => s + x[0], 0);
        const sell = B ? B.sell : [...c.prices.values()].reduce((s, x) => s + x[1], 0);
        const poc = B && B.poc >= 0 ? B.rows[B.poc] : null;
        return [
          { label: "매수", value: qty(buy), color: upColor() },
          { label: "매도", value: qty(sell), color: downColor() },
          { label: "Δ", value: qtySigned(buy - sell), color: buy >= sell ? upColor() : downColor() },
          poc ? { label: "POC", value: `${ctx.fmt(poc.lo)}~${ctx.fmt(poc.lo + view.step)}`, color: "#ffb020" } : null,
          { label: "", value: `체결 ${c.count.toLocaleString()}건 · ${source}`, color: "#a0a6ae" },
        ].filter(Boolean);
      };
      // 국내 주식 범례: 한투 연결 상태 + 모은 봉 (0.56.0)
      const krLegend = (i) => {
        const s = kisState();
        const conn =
          s.key === false ? "한투 키가 없어요 · ⚙ 설정 → 데이터에서 넣으면 앱을 켜 둔 동안 장중 체결을 모아요"
          : !s.open ? "장 밖 · 평일 09:00~15:30에 앱을 켜 두면 체결을 모아요 (지난 체결은 한투가 안 줘요)"
          : s.ok ? `한투 실시간 모으는 중 (${s.codes}종목)`
          : s.ok === false ? `한투 연결 안 됨${s.msg && s.msg !== "idle" ? ` (${s.msg})` : ""} · 잠시 뒤 다시 붙어요`
          : "한투 연결 중…";
        const bs = ts.options().barSpacing ?? 6;
        const far = bs < FP_MIN_SPACING;
        const pb = far && view.pick != null ? bars.find((x) => x.t === view.pick && done(x)) : null;
        const parts = [];
        if (pb) {
          const st = fp.state(pb.t);
          parts.push(
            st === "ok" ? "누른 봉 다 있음"
            : st === "live" ? "누른 봉 지금 모으는 중"
            : st === "part" ? `누른 봉 일부만 ${Math.round(fp.progress(pb.t) * 100)}% (앱을 껐던 사이는 비어요)`
            : st === "checking" ? "PC에서 찾는 중"
            : "누른 봉은 모은 체결이 없어요",
            "다시 누르면 닫기"
          );
        } else if (far) parts.push(`봉을 누르면 그 봉만 크게 보여줘요 (봉 간격 ${Math.round(bs)}px · ${FP_MIN_SPACING}px부터는 봉 자리에)`);
        else {
          const k = visibleCounts();
          if (k.ok + k.live) parts.push(`다 있음 ${k.ok + k.live}봉`);
          if (k.part) parts.push(`일부만 ${k.part}봉`);
          if (k.checking) parts.push(`PC에서 찾는 중 ${k.checking}봉`);
          if (!(k.ok + k.live + k.part + k.checking)) parts.push("보이는 봉에 모은 체결이 없어요");
        }
        return [
          { label: "Footprint", value: parts.join(" · "), color: inst.color },
          { label: "", value: conn, color: s.ok ? "#a0a6ae" : "#f5c542" },
          ...details(pb ?? bars[i], "한투 KRX 체결 (동시호가는 매수 · 매도 반반)"),
        ];
      };
      return {
        series: [],
        prims: [view],
        render(b) {
          bars = b;
          want();
          view.update();
        },
        legend: (i) => {
          const head = (v) => [{ label: "Footprint", value: v, color: inst.color }];
          if (flow.state === "none") return head(flow.why);
          if (kr) return krLegend(i);
          if (!fp) return head(flow.state === "error" ? `바이낸스에서 못 받음 (${flow.error})` : "바이낸스 종목 찾는 중…");
          const bs = ts.options().barSpacing ?? 6;
          const far = bs < FP_MIN_SPACING;
          const pb = far && view.pick != null ? bars.find((x) => x.t === view.pick && done(x)) : null;
          if (far && !pb) return head(`봉을 누르면 그 봉만 받아서 크게 보여줘요 (봉 간격 ${Math.round(bs)}px · ${FP_MIN_SPACING}px부터는 봉 자리에)`);
          const parts = [];
          if (pb) {
            const st = fp.state(pb.t);
            const a = fp.arch(pb.t);
            const how =
              st === "ok" ? `다 받음${fp.fromDb(pb.t) ? " (PC에 저장된 것)" : ""}`
              : st === "live" ? "지금 봉 (실시간)"
              : st === "loading" ? `받는 중 ${Math.round(fp.progress(pb.t) * 100)}%`
              : st === "archive" ? `2일 지난 봉이라 바이낸스 하루치 파일${a?.mb != null ? ` ${a.mb >= 10 ? Math.round(a.mb) : a.mb.toFixed(1)}MB` : ""} 받는 중 (그날은 PC에 저장)`
              : st === "checking" ? "PC에서 찾는 중"
              : st === "fail" ? `못 받음 (${fp.fail(pb.t)}) · 다시 누르면 다시`
              : "차례 기다림";
            parts.push(`누른 봉 ${how} · 다시 누르면 닫기`);
          } else {
            const k = visibleCounts();
            if (k.ok + k.live) parts.push(`다 받음 ${k.ok + k.live}봉${k.db ? ` (PC에 저장된 것 ${k.db})` : ""}`);
            if (k.loading) parts.push(`받는 중 ${k.loading}봉`);
            if (k.archive) parts.push(`하루치 파일 받는 중 ${k.archive}봉`);
            if (k.wait + k.checking) parts.push(`차례 ${k.wait + k.checking}봉`);
            if (k.fail) parts.push(`못 받음 ${k.fail}봉 (다시 누르면 다시)`);
            parts.push("봉을 누르면 받아요");
          }
          const out = [{ label: "Footprint", value: `${parts.join(" · ")} · 요청 ${fp.usedPerMin()}/${P.rate ?? 40} (1분)`, color: inst.color }];
          if (fp.error) out.push({ label: "", value: `바이낸스: ${fp.error} (15초 뒤 다시)`, color: "#ff6b6b" });
          out.push(...details(pb ?? bars[i], flow.source.replace("매수 비율", "체결")));
          return out.filter(Boolean);
        },
        dispose() {
          clearTimeout(timer);
          ts.unsubscribeVisibleLogicalRangeChange(onRange);
          ctx.chart.unsubscribeClick(onClick);
          flow.dispose();
          fp?.dispose();
        },
      };
    },
  },

  // ── 보조 창 ──
  volume: {
    short: "Vol",
    pane: "sub",
    params: [{ key: "ma", label: "이평", def: 20, min: 0, max: 500 }],
    color: "#a0a6ae",
    needsVolume: true,
    make(ctx, inst) {
      const pane = ctx.newPane();
      const hs = ctx.addHist(pane, { priceFormat: { type: "volume" } });
      const ma = inst.params.ma ? ctx.addLine(pane, { color: "#f5c542", lineWidth: 1, priceFormat: { type: "volume" } }) : null;
      let vals = [];
      let mav = [];
      return {
        series: [hs, ma].filter(Boolean),
        render(bars, from) {
          vals = bars.map((b) => b.v);
          paintHist(hs, bars, vals, ctx.time, from, (i) => (bars[i].c >= bars[i].o ? rgba(upColor(), 0.45) : rgba(downColor(), 0.45)));
          if (ma) {
            mav = C.sma(vals, inst.params.ma);
            paintLine(ma, bars, mav, ctx.time, from);
          }
        },
        legend: (i) => [{ label: "Vol", value: ctx.compact(vals[i]), color: inst.color }, ma ? { label: `MA ${inst.params.ma}`, value: ctx.compact(mav[i]), color: "#f5c542" } : null].filter(Boolean),
      };
    },
  },
  // 진짜 매수·매도 델타 (0.47.0, 사용자 요청 2026-12-05 "매도 매수 숫자와 델타도 보였으면"): 봉마다 매수 − 매도 (바이낸스 시장가 체결, flow/flow.js)
  delta: {
    short: "Delta",
    pane: "sub",
    params: [
      { key: "cvd", label: "누적 델타 (CVD)", type: "select", def: "off", options: [["off", "끄기"], ["day", "하루마다 0부터 (UTC)"], ["all", "받은 첫 봉부터"]], tip: "델타를 계속 더한 노란 선 (눈금 없이 겹쳐서)\n하루마다 = 날짜(UTC 0시)가 바뀌면 0부터\n받은 첫 봉부터 = 바이낸스에서 받은 맨 앞 봉부터 (왼쪽으로 더 보면 시작이 바뀌어요)" },
      { key: "strong", label: "봉 색과 반대면 진하게", type: "bool", def: true, tip: "양봉인데 매도가 더 많았던 봉, 음봉인데 매수가 더 많았던 봉을 진하게 칠해요\n봉 색만 보고는 반대로 짐작하게 되는 봉이에요" },
    ],
    color: "#5ec8d8",
    needsVolume: true,
    make(ctx, inst) {
      const P = inst.params;
      const pane = ctx.newPane();
      const hs = ctx.addHist(pane, { priceFormat: { type: "volume" } });
      const mode = P.cvd ?? "off";
      const line = mode !== "off" ? ctx.addLine(pane, { color: "#f5c542", lineWidth: 1, priceScaleId: "cvd", priceFormat: { type: "volume" } }) : null;
      const sec = TF_SEC[ctx.tf];
      let bars = [];
      let buy = [];
      let dl = [];
      let cv = [];
      let run = [];
      // 리플레이: 리플레이 시각까지 다 끝난 봉만 (만드는 중인 봉의 매수량엔 그 뒤 체결이 섞여 있다)
      const done = (b) => !ctx.replaying || ctx.replayEnd == null || b.t + sec <= ctx.replayEnd;
      const paint = (from) => {
        const n = bars.length;
        if (!from) {
          buy = new Array(n).fill(null);
          dl = new Array(n).fill(null);
          cv = new Array(n).fill(null);
          run = new Array(n).fill(0);
        }
        for (let i = from; i < n; i++) {
          const b = bars[i];
          const s = done(b) && b.v > 0 ? flow.share(b.t) : null;
          buy[i] = s == null ? null : b.v * s;
          dl[i] = s == null ? null : 2 * buy[i] - b.v;
          const reset = i === 0 || (mode === "day" && ctx.dayKey(b.t) !== ctx.dayKey(bars[i - 1].t));
          run[i] = (reset ? 0 : run[i - 1]) + (dl[i] ?? 0);
          cv[i] = dl[i] == null ? null : run[i];
        }
        paintHist(hs, bars, dl, ctx.time, from, (i) => {
          const up = dl[i] >= 0;
          const against = P.strong !== false && (up ? bars[i].c < bars[i].o : bars[i].c > bars[i].o);
          return rgba(up ? upColor() : downColor(), against ? 0.95 : 0.45);
        });
        if (line) paintLine(line, bars, cv, ctx.time, from);
      };
      // 받은 봉이 바뀌면: 지난 봉이 새로 들어옴 = 전부 다시, 지금 봉만 = 맨 끝만
      const flow = openFlow(ctx.info, ctx.tf, (full) => {
        if (!bars.length) return;
        paint(full || dl.length !== bars.length ? 0 : bars.length - 1);
        ctx.legendSoon?.();
      });
      // 보이는 범위 왼쪽(조금 더)부터 맨 끝 봉까지만 받는다
      const want = () => {
        if (!bars.length || flow.state === "none") return;
        const r = ctx.chart.timeScale().getVisibleLogicalRange();
        const i0 = Math.max(0, Math.min(bars.length - 1, Math.floor(r ? r.from : bars.length - 300) - 50));
        const end = bars[bars.length - 1];
        flow.need(bars[i0].t, end.t, { t: end.t, c: end.c, sec });
      };
      const onRange = () => want();
      ctx.chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
      return {
        series: [hs, line].filter(Boolean),
        render(b, from) {
          bars = b;
          if (!from) want();
          paint(from > 0 && from <= dl.length ? from : 0);
        },
        legend: (i) => {
          const b = bars[i];
          const head = (v) => [{ label: "Delta", value: v, color: inst.color }];
          if (flow.state === "none") return head(flow.why);
          if (!b) return head("—");
          if (dl[i] == null) {
            if (flow.state === "error") return head(`바이낸스에서 못 받음 (${flow.error})`);
            if (flow.state === "wait") return head("바이낸스에서 받는 중…");
            if (!done(b)) return head("리플레이: 이 봉이 끝나야 보여요");
            return head(b.v > 0 ? "이 봉은 아직 못 받음" : "거래 없음");
          }
          const up = upColor();
          const dn = downColor();
          return [
            { label: "매수", value: qty(buy[i]), color: up },
            { label: "매도", value: qty(b.v - buy[i]), color: dn },
            { label: "Delta", value: `${qtySigned(dl[i])} (매수 ${Math.round((buy[i] / b.v) * 100)}%)`, color: dl[i] >= 0 ? up : dn },
            line ? { label: mode === "day" ? "CVD 오늘" : "CVD", value: qtySigned(cv[i]), color: "#f5c542" } : null,
            { label: "", value: flow.source, color: "#a0a6ae" },
          ].filter(Boolean);
        },
        dispose() {
          ctx.chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
          flow.dispose();
        },
      };
    },
  },
  rvol: {
    short: "RVOL",
    pane: "sub",
    params: [
      { key: "length", label: "일·주봉: 비교할 봉 수", def: 20, min: 2, max: 500 },
      { key: "days", label: "분봉: 비교할 날 수", def: 10, min: 1, max: 60 },
      // 0.60.0 (🔎 조합 검색과 같은 숫자): 처음 값은 예전 방식(오늘 누적) → 이미 켜 둔 RVOL은 숫자가 안 바뀐다
      {
        key: "mode",
        label: "분봉 방식",
        def: "cum",
        type: "select",
        options: [
          ["cum", "오늘 누적"],
          ["bar", "봉 하나 (같은 시각 평균)"],
        ],
        tip: "오늘 누적: 오늘 이 시각까지 쌓인 거래량 ÷ 지난 날들의 같은 시각까지 쌓인 양 (하루 흐름)\n봉 하나: 이 봉 거래량 ÷ 앞 날들의 같은 시각 봉 평균 (봉 하나가 튀었나, 🔎 조합 검색과 같은 숫자)\n봉 하나는 그 시각 봉이 없는 날을 건너뛰어 최근 '비교할 날 수'개까지 모아요 (5개 미만이면 '평소 모름')\n주식·원자재 선물은 평일 봉끼리만 비교해요 (조용한 주말이 평균을 끌어내리지 않게)",
      },
    ],
    color: "#ffb020",
    needsVolume: true,
    make(ctx, inst) {
      const p = inst.params;
      const pane = ctx.newPane();
      const fmt = { type: "custom", formatter: (v) => `${v.toFixed(2)}x`, minMove: 0.01 };
      const hs = ctx.addHist(pane, { priceFormat: fmt });
      hs.createPriceLine({ price: 1, color: "rgba(160,166,174,0.6)", lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
      hs.createPriceLine({ price: 1.5, color: "rgba(255,176,32,0.55)", lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
      hs.createPriceLine({ price: 2, color: "rgba(255,138,61,0.7)", lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
      const atTime = !isDailyTf(ctx.tf);
      const one = atTime && p.mode === "bar";
      let vals = [];
      let ts = [];
      return {
        series: [hs],
        render(bars, from) {
          // 봉 하나: 주식·원자재 선물(ctx.tradfi, 거래소 목록을 본 뒤 알게 되면 칸이 다시 그린다)은 평일 봉끼리
          vals = one ? C.rvolSameTime(bars, { n: p.days, weekdayOnly: !!ctx.tradfi }) : atTime ? C.rvolAtTime(bars, p.days, ctx.dayKey, ctx.tod) : C.rvol(bars, p.length);
          ts = bars.map((b) => b.t);
          // 2배 이상 = 진한 주황(사람이 확 몰림), 1~2배 = 옅은 주황, 1배 아래 = 회색
          paintHist(hs, bars, vals, ctx.time, from, (i) => (vals[i] >= 2 ? "rgba(255,138,61,0.9)" : vals[i] >= 1 ? "rgba(255,176,32,0.5)" : "rgba(160,166,174,0.35)"));
        },
        legend: (i) => {
          // 얇은 시간 (0.60.0): 본장 주식에 이어진 24h 선물이 그 나라 장(미국 04~20시 · 국내 09~15:30) 밖이거나 주말 → 바탕이 작아 배수가 쉽게 큼
          const thin = atTime && ts[i] != null && thinTime(ctx.thinKind, ts[i]);
          const label = one ? `RVOL 봉 하나 ${p.days}일` : atTime ? `RVOL at Time ${p.days}일` : `RVOL ${p.length}`;
          const v = vals[i] == null ? (one ? "평소 모름" : "—") : `${vals[i].toFixed(2)}x`;
          return [{ label, value: thin ? `${v} · 얇은 시간` : v, color: inst.color }];
        },
      };
    },
  },
  rsi: {
    short: "RSI",
    pane: "sub",
    params: [lenParam(14), { key: "hi", label: "위 기준선", def: 70, min: 50, max: 100 }, { key: "lo", label: "아래 기준선", def: 30, min: 0, max: 50 }],
    color: "#b18cff",
    make(ctx, inst) {
      const p = inst.params;
      const pane = ctx.newPane();
      const s = ctx.addLine(pane, { color: inst.color, lineWidth: inst.width ?? 1, priceFormat: { type: "price", precision: 2, minMove: 0.01 } });
      rsiLevels(s, p.hi, p.lo);
      let vals = [];
      return {
        series: [s],
        render(bars, from) {
          vals = C.rsi(bars, p.length);
          paintLine(s, bars, vals, ctx.time, from);
        },
        legend: (i) => [{ label: `RSI ${p.length}`, value: vals[i] == null ? "—" : `${vals[i].toFixed(2)} · ${obosZone(vals[i], vals[i - 1], p.hi, p.lo)}`, color: inst.color }],
      };
    },
  },
  rsi_div: {
    short: "RSI Div",
    pane: "sub",
    params: [
      lenParam(14),
      { key: "left", label: "꼭짓점 왼쪽 봉", def: 5, min: 1, max: 30 },
      { key: "right", label: "꼭짓점 오른쪽 봉", def: 5, min: 1, max: 30 },
      { key: "minGap", label: "두 꼭짓점 사이 최소 봉", def: 5, min: 0, max: 500 },
      { key: "maxGap", label: "최대 봉", def: 60, min: 1, max: 1000 },
      { key: "hiddenDiv", label: "히든 다이버전스도", def: false, type: "bool", tip: "히든 상승: 가격 바닥은 높아졌는데 RSI 바닥은 낮아짐 (오르던 흐름이 이어질 수 있음)\n히든 하락: 가격 꼭대기는 낮아졌는데 RSI 꼭대기는 높아짐 (내리던 흐름이 이어질 수 있음)\n점선으로 그려요" },
      { key: "onPrice", label: "가격 차트에도 선", def: true, type: "bool", tip: "RSI 창의 선과 같은 두 봉을 가격 차트에서도 이어요 (저가끼리·고가끼리)" },
    ],
    color: "#b18cff",
    make(ctx, inst) {
      const p = inst.params;
      const pane = ctx.newPane();
      const s = ctx.addLine(pane, { color: inst.color, lineWidth: inst.width ?? 1, priceFormat: { type: "price", precision: 2, minMove: 0.01 } });
      rsiLevels(s, 70, 30);
      const inPane = new Segments();
      s.attachPrimitive(inPane);
      const onPrice = p.onPrice ? new Segments() : null;
      if (onPrice) ctx.attach(onPrice);
      let vals = [];
      let divs = [];
      return {
        series: [s],
        prims: onPrice ? [onPrice] : [],
        render(bars, from) {
          vals = C.rsi(bars, p.length);
          paintLine(s, bars, vals, ctx.time, from);
          divs = C.divergences(bars, vals, p).filter((d) => p.hiddenDiv || !DIV[d.kind].hidden);
          inPane.setData(divs.map((d) => divSeg(d, vals[d.a], vals[d.b], true)));
          onPrice?.setData(divs.map((d) => (DIV[d.kind].low ? divSeg(d, bars[d.a].l, bars[d.b].l) : divSeg(d, bars[d.a].h, bars[d.b].h))));
        },
        legend: (i) => {
          // 이 봉에서 이미 확정된 것(꼭짓점 오른쪽 봉이 다 생긴 것) 중 마지막
          let last = null;
          for (const d of divs) if (d.b + p.right <= i) last = d;
          return [
            { label: `RSI Div ${p.length}`, value: vals[i] == null ? "—" : vals[i].toFixed(2), color: inst.color },
            { label: "최근", value: last ? `${DIV[last.kind].name} 다이버전스 · ${i - last.b}봉 전` : "없음", color: last ? DIV[last.kind].color : "#a0a6ae" },
          ];
        },
      };
    },
  },
  macd: {
    short: "MACD",
    pane: "sub",
    params: [{ key: "fast", label: "빠른 선", def: 12, min: 1, max: 500 }, { key: "slow", label: "느린 선", def: 26, min: 1, max: 500 }, { key: "signal", label: "시그널", def: 9, min: 1, max: 500 }],
    color: "#5ec8d8",
    make(ctx, inst) {
      const p = inst.params;
      const pane = ctx.newPane();
      const fmt = { type: "price", precision: ctx.decimals, minMove: 1 / 10 ** ctx.decimals };
      const hs = ctx.addHist(pane, { priceFormat: fmt });
      const m = ctx.addLine(pane, { color: inst.color, lineWidth: 1, priceFormat: fmt });
      const sg = ctx.addLine(pane, { color: "#ff8a3d", lineWidth: 1, priceFormat: fmt });
      let r = { macd: [], signal: [], hist: [] };
      return {
        series: [hs, m, sg],
        render(bars, from) {
          r = C.macd(bars, p.fast, p.slow, p.signal);
          paintHist(hs, bars, r.hist, ctx.time, from, (i) => {
            const v = r.hist[i];
            const pv = r.hist[i - 1] ?? 0;
            return v >= 0 ? rgba(upColor(), v >= pv ? 0.75 : 0.35) : rgba(downColor(), v <= pv ? 0.8 : 0.4);
          });
          paintLine(m, bars, r.macd, ctx.time, from);
          paintLine(sg, bars, r.signal, ctx.time, from);
        },
        legend: (i) => [
          { label: `MACD ${p.fast} ${p.slow} ${p.signal}`, value: ctx.fmt(r.macd[i]), color: inst.color },
          { label: "Signal", value: ctx.fmt(r.signal[i]), color: "#ff8a3d" },
          { label: "Hist", value: ctx.fmt(r.hist[i]), color: "#a0a6ae" },
        ],
      };
    },
  },
  stoch: {
    short: "Stoch",
    pane: "sub",
    params: [lenParam(14), { key: "k", label: "%K 평활", def: 3, min: 1, max: 50 }, { key: "d", label: "%D 평활", def: 3, min: 1, max: 50 }],
    color: "#5ec8d8",
    make(ctx, inst) {
      const p = inst.params;
      const pane = ctx.newPane();
      const f2 = { type: "price", precision: 2, minMove: 0.01 };
      const k = ctx.addLine(pane, { color: inst.color, lineWidth: 1, priceFormat: f2 });
      const d = ctx.addLine(pane, { color: "#ff8a3d", lineWidth: 1, priceFormat: f2 });
      k.createPriceLine({ price: 80, color: hexA(upColor(), 0.6), lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
      k.createPriceLine({ price: 20, color: hexA(downColor(), 0.7), lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
      let r = { k: [], d: [] };
      return {
        series: [k, d],
        render(bars, from) {
          r = C.stoch(bars, p.length, p.k, p.d);
          paintLine(k, bars, r.k, ctx.time, from);
          paintLine(d, bars, r.d, ctx.time, from);
        },
        legend: (i) => [
          { label: `Stoch ${p.length} ${p.k} ${p.d}  %K`, value: r.k[i] == null ? "—" : `${r.k[i].toFixed(2)} · ${obosZone(r.k[i], r.k[i - 1], 80, 20)}`, color: inst.color },
          { label: "%D", value: r.d[i] == null ? "—" : r.d[i].toFixed(2), color: "#ff8a3d" },
        ],
      };
    },
  },
  atr: {
    short: "ATR",
    pane: "sub",
    params: [lenParam(14)],
    color: "#ff8a3d",
    make(ctx, inst) {
      const pane = ctx.newPane();
      const s = ctx.addLine(pane, { color: inst.color, lineWidth: 1, priceFormat: { type: "price", precision: ctx.decimals, minMove: 1 / 10 ** ctx.decimals } });
      let vals = [];
      return {
        series: [s],
        render(bars, from) {
          vals = C.atr(bars, inst.params.length);
          paintLine(s, bars, vals, ctx.time, from);
        },
        legend: (i) => [{ label: `ATR ${inst.params.length}`, value: ctx.fmt(vals[i]), color: inst.color }],
      };
    },
  },
  drawdown: {
    short: "DD",
    pane: "sub",
    params: [],
    color: "#3d8bff",
    make(ctx, inst) {
      const pane = ctx.newPane();
      const s = ctx.addArea(pane, {
        lineColor: inst.color,
        topColor: "rgba(61,139,255,0.05)",
        bottomColor: "rgba(61,139,255,0.35)",
        lineWidth: 1,
        invertFilledArea: true,
        priceFormat: { type: "custom", formatter: (v) => `${v.toFixed(1)}%`, minMove: 0.1 },
      });
      let vals = [];
      return {
        series: [s],
        render(bars, from) {
          vals = C.drawdown(bars);
          paintLine(s, bars, vals, ctx.time, from);
        },
        legend: (i) => [{ label: "Drawdown", value: vals[i] == null ? "—" : `${vals[i].toFixed(1)}%`, color: inst.color }],
      };
    },
  },
  disparity: {
    short: "Disparity",
    pane: "sub",
    params: [lenParam(200)],
    color: "#9ad04a",
    make(ctx, inst) {
      const pane = ctx.newPane();
      const s = ctx.addLine(pane, { color: inst.color, lineWidth: 1, priceFormat: { type: "custom", formatter: (v) => `${v.toFixed(1)}%`, minMove: 0.1 } });
      s.createPriceLine({ price: 0, color: "rgba(160,166,174,0.5)", lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
      let vals = [];
      return {
        series: [s],
        render(bars, from) {
          vals = C.disparity(bars, inst.params.length);
          paintLine(s, bars, vals, ctx.time, from);
        },
        legend: (i) => [{ label: `Disparity ${inst.params.length}`, value: vals[i] == null ? "—" : `${vals[i].toFixed(2)}%`, color: inst.color }],
      };
    },
  },
  // ── 시간 없는 차트 (0.74.0, linebreak_view.js): 삼선전환 + 20일선 · 렌코 · 카기 ──
  ...lineBreakIndicators({ paintLine }),
  // ── 매매 방식 지표 (0.21.0, guides.js): 손익 계획선·국면 신호등·6선 자리·20·200 눌림·50·200 셋업·권총·ㄴ자·VWAP 스윙·봉 읽기 ──
  ...guideIndicators({ paintLine, paintHist, paintSessionLine, hexA, mapHtf, mapHtfLive, htfOpt, tfMode }),
};

/** VWAP처럼 세션마다 새로 시작하는 선: 날짜가 바뀌는 첫 봉은 비워서 선이 이어지지 않게 */
function paintSessionLine(series, bars, vals, ctx, from, keyOf = ctx.dayKey) {
  const pts = [];
  let key = null;
  const start = from ? Math.max(0, from) : 0;
  if (!from) {
    for (let i = 0; i < bars.length; i++) {
      const k = keyOf(bars[i].t);
      const t = ctx.time(bars[i].t);
      if (k !== key && key !== null) pts.push({ time: t });
      else if (vals[i] != null) pts.push({ time: t, value: vals[i] });
      key = k;
    }
    series.setData(pts);
    return;
  }
  for (let i = start; i < bars.length; i++) if (vals[i] != null) series.update({ time: ctx.time(bars[i].t), value: vals[i] });
}

/**
 * 하루(세션)마다 가로 구간선 만들기. make(prevDay, curDay, day) → [{price,color,label,dash}]
 * day = {from, to, h, l, c, pre:{h,l}|null}
 */
function dayLevels(bars, ctx, make) {
  const days = [];
  let cur = null;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const k = ctx.dayKey(b.t);
    if (!cur || cur.key !== k) {
      cur = { key: k, from: i, to: i, h: -Infinity, l: Infinity, c: b.c, pre: null };
      days.push(cur);
    }
    cur.to = i;
    if (ctx.isRegular(b.t)) {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
    } else if (ctx.isPre(b.t)) {
      cur.pre ??= { h: -Infinity, l: Infinity };
      if (b.h > cur.pre.h) cur.pre.h = b.h;
      if (b.l < cur.pre.l) cur.pre.l = b.l;
    }
  }
  const segs = [];
  days.forEach((d, i) => {
    const prev = days[i - 1];
    const prevOk = prev && prev.h > -Infinity ? prev : null;
    const last = i === days.length - 1;
    const named = i >= days.length - 3; // 글자는 최근 3일만 (축소하면 지저분해서)
    for (const s of make(prevOk, d, d)) segs.push({ ...s, label: named ? s.label : "", from: d.from, to: last ? null : d.to });
  });
  return segs;
}

/** #rrggbb → rgba */
export function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** 지표 설정 기본값 채우기 */
export function withDefaults(inst, k = 0) {
  const def = INDICATORS[inst.id];
  if (!def) return null;
  const params = {};
  for (const p of def.params) params[p.key] = inst.params?.[p.key] ?? p.def;
  return { uid: inst.uid ?? `${inst.id}-${Math.random().toString(36).slice(2, 8)}`, id: inst.id, params, color: inst.color ?? (k ? PALETTE[k % PALETTE.length] : def.color), width: inst.width ?? 1, hidden: !!inst.hidden, ...(inst.fold ? { fold: true } : {}) };
}

/** 지표 목록 화면 순서 */
export const ORDER = [...GUIDE_ORDER, "linebreak", "renko", "kagi", "sma", "ema", "kama", "mtfma", "dualma", "vwma", "bb", "vwbb", "volume", "rvol", "delta", "rsi", "rsi_div", "macd", "stoch", "atr", "drawdown", "disparity", "fractals", "hl52", "triangle_auto", "box_auto", "vwap", "pvwap", "vpvr", "footprint", "orb", "pdhl", "pivots"];
