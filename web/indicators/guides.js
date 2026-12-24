// 매매 방식 지표 (0.21.0): 여러 공개 강의에서 배운 규칙을 AI 없이 숫자 규칙으로 옮겨, 진입·손절·익절 후보 선과 신호를 그린다.
// 계산은 setups.js (순수 함수), 여기는 그리기. index.js가 그리기 도구를 넘겨준다 (서로 import하지 않게).
// 원칙: ① 주문은 절대 내지 않는다 (선과 표시만) ② 미래 봉을 안 본다 ③ 숫자로 정한 값은 설정에서 바꿀 수 있다
// ④ 한 지표가 켜 둔 봉에 따라 다르게 동작한다 (큰 봉 = 계획, 작은 봉 = 진입 신호) — 지표 설명(explain.js)에 봉별 쓰는 법
import * as C from "./calc.js";
import * as S from "./setups.js";
import * as CB from "./cloudboard.js";
import * as W from "./wonyotti.js";
import * as WB from "./wanbro.js";
import * as CY from "./cycle.js";
import * as VR from "./vwrot.js";
import * as IC from "./ichimoku.js";
import * as CN from "./connors.js";
import { Levels, Bands, Boxes, BandFill, Segments, IchiCloud, BarMarks } from "../ui/primitives.js";
import { upColor, downColor, tpColor, rgba } from "../core/colors.js";
import { isDailyTf, TF_SEC } from "../core/bars.js";
import { tzOffset } from "../core/tz.js";

const ENTRY = "#e8eaed"; // 진입선
const STOP = "#ff8a3d"; // 손절선 (한국식·미국식 봉 색과 안 겹치게 주황)
const MUTE = "#8e99a6";
const LIM = 3000; // 신호는 최근 이만큼의 봉에서만 찾는다 (실시간으로 매번 다시 계산해도 가볍게)

const tickOf = (ctx) => 1 / 10 ** (ctx.decimals ?? 2);
const closes = (bars) => bars.map((b) => b.c);
const sgn = (v, d = 2) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}%`;
const money = (v) => (v == null ? "—" : Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toLocaleString(undefined, { maximumFractionDigits: 2 }));
const qtyText = (q) => (q == null ? "—" : q >= 100 ? Math.round(q).toLocaleString() : q.toLocaleString(undefined, { maximumFractionDigits: 4 }));
const lastOf = (a) => a[a.length - 1];
// 고점·저점 % (0.32.0): 범위 = [값, 이름, 초]. 봉 수가 아니라 시간이라 시간봉이 달라도 같은 고점을 쓴다
const PCT_RANGES = [["24h", "24시간", 86400], ["12h", "12시간", 43200], ["3d", "3일", 3 * 86400], ["1w", "1주", 7 * 86400], ["1mo", "1달", 30 * 86400], ["1y", "1년", 365 * 86400]];
const PCT_MIN_BARS = 3; // 범위 안 봉이 이보다 적으면 (일봉의 24시간 = 1봉) 선을 안 긋고 안내만
/** −7.3% · +2.5% · 0% (끝의 0은 뺀다: −5.0 → −5%). d = 소수 자리 */
const pctText = (v, d = 1) => {
  const r = Number(Math.abs(v).toFixed(d));
  return `${r === 0 ? "" : v < 0 ? "−" : "+"}${r}%`;
};

/** 최근 LIM봉만 잘라 주기: {off, bars, arrs} — 찾은 봉 번호에는 off를 다시 더한다 (shift) */
function win(bars, ...arrs) {
  const off = Math.max(0, bars.length - LIM);
  return { off, bars: off ? bars.slice(off) : bars, arrs: off ? arrs.map((a) => a.slice(off)) : arrs };
}
const shift = (evs, off) =>
  !off
    ? evs
    : evs.map((e) => {
        const o = { ...e };
        for (const k of ["i", "s", "e", "h", "l"]) if (o[k] != null) o[k] += off;
        return o;
      });
/** 뒤집은 봉(숏)에서 찾은 것을 원래 가격으로 */
const unflip = (e) => {
  const o = { ...e, short: true };
  for (const k of ["entry", "stop", "target", "from", "half"]) if (o[k] != null) o[k] = -o[k];
  if (e.hi != null) {
    o.hi = -e.lo;
    o.lo = -e.hi;
  }
  return o;
};

const mark = (ctx, bars, i, long, text, color) => ({ time: ctx.time(bars[i].t), position: long ? "belowBar" : "aboveBar", shape: long ? "arrowUp" : "arrowDown", color: color ?? (long ? upColor() : downColor()), text });

/** 계획 한 벌의 가로선: 진입(흰색) · 손절(주황 점선) · 목표들(익절색 점선). ev = {i, entry, stop, targets:[{label, price}]} */
function planSegs(ctx, ev, to = null) {
  const f = ctx.fmt;
  const d = Math.abs(ev.entry - ev.stop);
  const segs = [
    { from: ev.i, to, price: ev.entry, color: ENTRY, label: `진입 ${f(ev.entry)}` },
    { from: ev.i, to, price: ev.stop, color: STOP, label: `손절 ${f(ev.stop)} (−${((d / Math.abs(ev.entry)) * 100).toFixed(2)}%)`, dash: true },
  ];
  for (const t of ev.targets ?? []) if (t.price != null && Number.isFinite(t.price)) segs.push({ from: ev.i, to, price: t.price, color: tpColor(), label: `${t.label} ${f(t.price)}`, dash: true });
  return segs;
}
/**
 * 신호 결과 (0.23.0): 신호 다음 봉부터 가장 가까운 익절선과 손절선 중 어느 쪽에 먼저 닿았나.
 * 한 봉에서 둘 다 닿으면 손절로 센다 (봉 안의 순서를 모르니 보수적으로). 아직 둘 다 안 닿았으면 null.
 * 보이는 봉까지만 본다 → 리플레이 중에는 그 시각까지의 결과만. → {k, win}
 */
export function outcomeOf(bars, ev) {
  const d = ev.entry - ev.stop;
  if (!(Math.abs(d) > 0)) return null;
  const long = d > 0;
  const tps = (ev.targets ?? []).map((t) => t?.price).filter((v) => v != null && Number.isFinite(v) && (long ? v > ev.entry : v < ev.entry));
  const tp = tps.length ? (long ? Math.min(...tps) : Math.max(...tps)) : null;
  for (let k = ev.i + 1; k < bars.length; k++) {
    const b = bars[k];
    if (long ? b.l <= ev.stop : b.h >= ev.stop) return { k, win: false };
    if (tp != null && (long ? b.h >= tp : b.l <= tp)) return { k, win: true };
  }
  return null;
}
const lastN = (arr, n) => (n <= 0 ? [] : arr.slice(-n));
/**
 * 신호들의 계획선 (0.23.0, 사용자: "지난 신호선도 다 보고 싶다 · 차트를 뒤로 밀 때마다 나오면 된다"):
 * 선은 결과가 난 봉(익절선·손절선에 먼저 닿은 봉)에서 끝나고 거기에 ○(익절 먼저)·✕(손절 먼저). 아직이면 오른쪽 끝까지.
 * 화면 밖 선은 그리지 않으니(Levels) 신호가 많아도 가볍다. → {segs, marks}
 */
function spanPlans(ctx, bars, evs, count, outs) {
  const segs = [];
  const marks = [];
  for (let k = count <= 0 ? evs.length : Math.max(0, evs.length - count); k < evs.length; k++) {
    const ev = evs[k];
    const r = outs ? outs[k] : outcomeOf(bars, ev);
    segs.push(...planSegs(ctx, ev, r ? r.k : null));
    if (r) {
      const long = ev.entry > ev.stop;
      marks.push({ time: ctx.time(bars[r.k].t), position: long === r.win ? "aboveBar" : "belowBar", shape: "circle", size: 0.5, color: r.win ? tpColor() : STOP, text: r.win ? "○" : "✕" });
    }
  }
  return { segs, marks };
}
/** R배 목표 (진입·손절 거리의 배수) */
const rTargets = (ev, list) => {
  const d = ev.entry - ev.stop; // 숏이면 음수 → 목표가 아래로
  return list.map(([k, label]) => ({ label: label ?? `${k}R`, price: ev.entry + k * d }));
};

const linesParam = { key: "plan", label: "계획선", def: "all", type: "select", options: [["all", "전부 (지난 신호도)"], ["last", "최근 신호만"], ["off", "끄기 (화살표만)"]], tip: "신호마다 진입(흰 선)·손절(주황 점선)·익절(점선)을 그려요\n선은 익절선이나 손절선에 먼저 닿은 봉에서 끝나고 ○(익절 먼저)·✕(손절 먼저)가 붙어요\n한 봉에서 둘 다 닿으면 ✕로 쳐요\n딱지 옆의 '지난 신호 ○18 ✕22' =익절선 먼저 18번, 손절선 먼저 22번 (최근 3,000봉 안)\n전부: 차트를 뒤로 밀면 지난 신호의 선도 보여요" };
const planN = (p) => (p.plan === "off" ? 0 : p.plan === "last" ? 1 : Infinity);
const shortsParam = { key: "shorts", label: "숏 신호도", def: true, type: "bool" };

// ── 딱지 (0.22.0, 사용자: "롱이면 롱, 쉬라면 쉬라는 화끈한 표시가 부족 · 그 외 글자는 잘 모르겠다") ──
// 범례 맨 앞에 '▲ 롱 후보 · ▼ 숏 후보 · 쉼' 한 줄. 자세한 글자는 기본으로 숨긴다 (detail을 켜면 보임)
const FRESH = 3; // 신호가 나온 봉부터 이만큼의 봉까지만 '후보'. 그 뒤는 늦은 것 → 쉼
const detailParam = { key: "detail", label: "자세한 글자도 보기", def: false, type: "bool", tip: "끄면(기본): 왼쪽 위에 '롱 후보 · 숏 후보 · 쉼' 딱지 한 줄만 보여요\n켜면: 이평 값·국면·최근 신호 같은 자세한 글자도 같이 보여요" };
const BADGE_KO = { long: "▲ 롱 후보", short: "▼ 숏 후보", rest: "쉼" };
/**
 * 딱지 정하기. e = i번 봉까지의 가장 최근 유효 신호 ({i, short, entry, stop}), rest = 신호가 없을 때의 이유 (없으면 기본 문구)
 * 후보 = 신호가 FRESH봉 안이고, 그 뒤 손절선에 닿은 적이 없다. i번 봉까지만 본다 (미래 봉 안 봄)
 */
function verdictOf(bars, e, i, rest, opt) {
  if (e && i >= e.i && i - e.i <= FRESH) {
    let stopped = false;
    if (e.stop != null) for (let k = e.i + 1; k <= i && bars[k]; k++) if (e.short ? bars[k].h >= e.stop : bars[k].l <= e.stop) stopped = true;
    if (stopped) return { kind: "rest", why: "방금 신호는 손절선에 닿았어요" };
    const warn = opt && failedHere(bars, opt.list, e) ? " · 조심: 같은 자리에서 방금 실패했어요" : "";
    return { kind: e.short ? "short" : "long", why: `${i === e.i ? "방금 조건이 맞았어요" : `${i - e.i}봉 전에 조건이 맞았어요`}${opt?.note ?? ""}${warn}` };
  }
  return { kind: "rest", why: rest ?? (e ? `마지막 신호가 ${i - e.i}봉 전이라 늦었어요` : "조건이 맞는 자리가 없어요") };
}
/**
 * 같은 자리 재실패 (강의: "같은 가격 재터치에서 반등 실패면 두 번째엔 조심"): 지금 신호의 진입가 근처(손절 거리 1배 안, 제가 정한 값)에서
 * 최근 60봉 안에 같은 방향 신호가 손절선에 닿았으면 참. 신호를 막지는 않고 딱지 이유에 '조심'만 붙인다. e.i번 봉 전까지만 본다
 */
export function failedHere(bars, list, e) {
  if (!list || e.stop == null || e.entry == null) return false;
  const tol = Math.abs(e.entry - e.stop);
  return list.some((x) => {
    if (x.i >= e.i || e.i - x.i > 60 || !!x.short !== !!e.short || x.stop == null || Math.abs(x.entry - e.entry) > tol) return false;
    for (let k = x.i + 1; k < e.i && bars[k]; k++) if (x.short ? bars[k].h >= x.stop : bars[k].l <= x.stop) return true;
    return false;
  });
}
/**
 * 성적 (0.23.0): i번 봉까지 결과가 난 신호 중 익절선 먼저(○)·손절선 먼저(✕) 개수. 마우스로 옛 봉을 짚으면 그때까지의 성적 (미래 안 봄).
 * 수수료·미끄러짐은 빼고 센다. 20번 미만이면 "표본 적음"
 */
function statText(planned, outs, i) {
  let w = 0;
  let l = 0;
  planned.forEach((e, k) => {
    const r = outs[k];
    if (r && r.k <= i) r.win ? w++ : l++;
  });
  return w + l ? ` · 지난 신호 ○${w} ✕${l}${w + l < 20 ? " (표본 적음)" : ""}` : "";
}
/** 범례 맨 앞에 딱지를 붙인다. v = {kind, why, text?}, stat = 성적 글자 */
function withBadge(p, tag, v, items, stat = "") {
  const head = { badge: v.kind, label: `${tag} ${v.text ?? BADGE_KO[v.kind]}`, value: `${v.why}${stat}` };
  return p.detail ? [head, { br: true }, ...items] : [head];
}

const SIX = [
  { n: 7, color: "#ff8a3d" },
  { n: 21, color: "#b18cff" },
  { n: 60, color: "#5ec8d8" },
  { n: 120, color: "#3d8bff" },
  { n: 224, color: "#ff6fae" },
  { n: 365, color: "#e8eaed" },
];
const SIX_KO = { up: "정배열 ▲ 롱만", down: "역배열 ▼ 올라올 때 숏", box: "박스 · 위아래 끝에서만 단타", turn: "전환 중 · 확인하고" };
const stColor = (s) => (s === "up" ? upColor() : s === "down" ? downColor() : "#a0a6ae");
const BASE_KO = { "1h": "1시간", "4h": "4시간", "1D": "일봉" };

// 완브로 인생풀롱 지표 (0.56.0): 신호등 색 (봉 색과 상관없이 늘 같은 색) · 딱지 · 표 글자
const WBC = { green: "#2ecc71", pre: "#f5c542", yellow: "#f5c542", red: "#ff5b6e", gray: "#a0a6ae", wait: "#c9ced6", rest: "#c9ced6", none: "#c9ced6", short: "#8e99a6", ob: "#4da3ff", os: "#ff5b6e", bread: "#4da3ff", tp: "#4da3ff", d: "#b18cff", h: "#5ec8d8", w: "#ff8a3d" };
const WB_LIGHT = {
  green: { badge: "long", text: "▲ 인생 풀롱 자리", light: "🟢 인생 풀롱 자리" },
  pre: { badge: "long", text: "▲ 소액만 · 빵덩어리 전", light: "🟡 빵덩어리 전 · 소액만" },
  yellow: { badge: "long", text: "▲ 소액만 · 4H 눌림", light: "🟡 4H 눌림 · 소액만" },
  red: { badge: "rest", text: "함정 · 반등만 소액", light: "🔴 함정 · 하락 프레임 과매도" },
  gray: { badge: "rest", text: "짧은 반등만", light: "⚫ 하락장 4H 상다 · 짧은 반등만" },
  wait: { badge: "rest", text: "기다림", light: "상승 프레임 · 일봉 30 기다림" },
  rest: { badge: "rest", text: "롱 쉼", light: "하락 프레임 · 롱 쉼" },
  none: { badge: "rest", text: "기다림", light: "주봉 다이버 없음 · 기다림" },
  short: { badge: "rest", text: "봉 모자람", light: "주봉·일봉이 모자라요" },
};
const WB_BG = new Set(["green", "pre", "yellow", "red", "gray"]);
// 표의 줄마다 마우스를 올리면 뜨는 뜻
const WB_TIP = {
  light: "지금 자리 (마감된 주봉·일봉·4시간봉으로 정해요)\n🟢 인생 풀롱 = 상승 프레임 + 빵덩어리 뒤 + 일봉 RSI 30 이하\n🟡 빵덩어리 전 = 상승 프레임인데 일봉 RSI 80이 아직 → 소액만\n🟡 4H 눌림 = 상승 프레임 + 4시간봉 RSI 30 이하 (일봉은 30 위) → 소액만\n🔴 함정 = 하락 프레임에서 일봉 RSI 30 이하 → 더 빠질 수 있어요\n⚫ = 하락 프레임에서 4시간봉 상승 다이버 → 짧은 반등만\n손절 규칙은 없어요. 크게 걸면 위험해요",
  frame: "주봉 프레임 = 가장 최근에 확정된 주봉 RSI 다이버전스\n상다(상승 다이버) = 가격 저점은 더 낮은데 RSI 바닥은 더 높아요 → 상승 프레임\n하다(하락 다이버) = 가격 고점은 더 높은데 RSI 꼭대기는 더 낮아요 → 하락 프레임\nRSI 꼭짓점 왼쪽 5주·오른쪽 5주라 바닥 주에서 5주 뒤에 확정돼요\n다음 다이버가 나올 때까지 그대로예요 (몇 달이 지나도)",
  bread: "빵덩어리 = 60일 넘게 일봉 RSI 70을 못 넘다가 처음 80까지 간 날\n오래 눌려 있던 게 힘 있게 뒤집혔다는 표시 (좋은 신호)\n그 자체는 사는 자리가 아니에요 → 그 뒤 일봉 RSI 30까지 눌릴 때를 기다려요\n상승 프레임의 다이버 바닥 주 이후에 나온 것만 쳐요",
  rsi: "RSI(14) 마감값: 주봉 · 일봉 · 4시간봉\n(진행) = 아직 안 끝난 봉을 지금 가격으로 잰 값 — 신호에는 안 써요",
  ma: "명세의 주봉 추세 (참고용 경고): 종가가 20·50주선 위 + 주봉 RSI 50 위 = 위\n상승 프레임인데 이평이 아래면 ⚠ — 주봉 다이버가 오래돼 늦었을 수 있어요\n2026-11 BTC처럼 프레임은 상승인데 크게 빠진 적이 있어요",
  low: "4H 저점 후보 = 상승 프레임에서 4시간봉 RSI가 30 아래로 들어갔다가 다시 올라올 때까지의 최저가\n(그동안 일봉 RSI는 30 아래로 안 감)\n그 아래로 4시간봉이 마감하면 깨짐 → 일봉 RSI 30까지 기다리기\n시험에서는 30일 안에 꼬리로 82%가 깨졌어요 — 바닥 보장 아님",
  d200: "일봉 종가와 200일 단순이평의 거리\n±3% 안이면 ★ (인생 풀롱 자리와 겹치면 더 본다는 자리)\n시험에서는 ★이 붙은 자리가 더 좋지는 않았어요",
  tp: "마감 주봉 RSI가 70 이상 = 풀 TP(익절) 구간\n시험에서는 처음 70을 넘은 뒤 26주 동안 더 오른 적이 많았어요 — 한 번에 다 팔지 말고 나눠서",
};

// 나뇨띠 지표 표의 줄마다 마우스를 올리면 뜨는 뜻 (0.28.0, 사용자: "1~9번을 어떻게 해석할지 몰라 · 가이드도 필요")
// 읽는 순서: 방향(1·2·7) → 위치(4·5·8·9) → 힘(6) → 확인(3)
const NYT_TIP = {
  now: "① 방향 — 지금 차트 봉이 구름 위면 롱 우세, 아래면 숏 우세, 안이면 중립\n구름 = 요즘 평균 가격대 띠 (일목균형표 9·26·52)\n끝난 봉으로 계산해요",
  htf: "① 방향 — 1시간봉·4시간봉의 구름 위치 (위 = 롱 · 안 = 중립 · 아래 = 숏)\n큰 물살이라 이게 더 중요해요\n바로 앞에 끝난 1시간봉(4시간봉)의 종가로 봐요 → 그 시간 동안은 안 바뀌어요\n차트가 1시간봉보다 크면 '범위 밖'",
  frac: "④ 확인 — 뚜렷하게 움직인 뒤 쉬는지, 다시 가는지\n'상승 후 횡보'·'하락 후 횡보' = 크게 움직이고 6봉 동안 좁게 쉬었어요\n'최근 상방 재개'·'최근 하방 재개' = 쉬던 자리를 가던 쪽으로 깼어요 (6봉 동안)\n'반대 이탈 · 재검토' = 쉬던 자리를 반대로 깼어요 → 생각을 다시 (6봉 동안)",
  gap: "② 위치 — 가격이 구름에서 얼마나 멀리 나갔나 (평소 한 봉 크기 ATR의 몇 배)\n2배 넘으면 '이격 큼' = 고무줄이 너무 늘어난 상태\n따라 사거나 팔면 위험하고, 되돌아올 수 있어요",
  ladder: "② 위치 — 비트코인 둥근 숫자 선\n봉이 천 단위(44,000 등)를 지나가면 10봉 동안 켜져요\n가격이 천 단위 위면 +200 · +400 선(2-4), 아래면 −200 · −400 선(6-8)을 봐요\n'반응 발생' = 봉이 그 선에 닿고 그 근처에서 끝났어요 (차트에 작은 화살표 · 같은 칸은 6봉에 한 번만)\n'구간 관찰' = 또 닿았지만 새 반응은 아니에요 · '구간 반응 대기' = 선에 안 닿았어요\n'1K 조건 대기' = 최근 10봉 동안 천 단위를 안 지났어요\n3분봉 전용 · 사라 · 팔아라 신호는 아니에요",
  act: "③ 힘 — 직전 봉 거래량이 앞 20봉 평균의 몇 배, ATR이 앞 50봉 평균의 몇 배\n1.5배 넘으면 시장이 뜨거워요 (큰 손이 움직임)\n0.5배 아래면 조용해요 (움직임을 믿기 어려워요)",
  align: "① 방향 — 1시간봉·4시간봉 구름 위치가 같으면 '큰 방향 숏 일치'처럼 나와요\n지금 봉 방향은 안 봐요 (지금 봉이 롱 우세여도 큰 방향은 숏일 수 있어요)\n엇갈리면 '미일치' = 조심, 크게 걸지 말기",
  zone: "② 위치 — 15분봉 8개가 좁게 모여 움직였던 가격 상자 (추정이에요)\n최근 것 4개까지 · 가격이 상자를 벗어난 뒤 약 3시간이 지나야 보여요\n벗어났다가 반대쪽으로 뚫고 나가면 지워요\n영역 아래 = 가격이 그 아래 → 올라가다 막힐 수 있어요\n영역 위 = 내려가다 받쳐 줄 수 있어요",
  near: "② 위치 — 가장 가까운 매물영역의 가격 범위 (추정이에요)\n차트 상자는 만들어진 자리에만 그려요 (안 보이면 왼쪽으로)\n분홍 = 가격 위, 초록 = 가격 아래",
  tp: "익절 목표 — 끝난 봉이 구름에서 2 ATR 넘게 벌어졌을 때 ('이격 큼')\n가격이 구름 아래면 롱 목표 = 구름 아래 끝, 위면 숏 목표 = 구름 위 끝\n값은 다음 봉 자리 구름 (앞쪽 구름에 이미 그려져 있어요) · ( ) 안은 종가에서 거리\n이격이 2 ATR보다 작으면 '—' · 신호가 아니라 들어갈지는 직접 정해요",
};

// 나뇨띠 익절 목표 채점 (0.66.0, docs/실험기록.md §11 · tools/research/2026-12-nanyotti-cloud-tp/): 바이낸스 무기한 BTC · ETH,
// 처음 2 ATR을 넘은 봉 종가에 구름 쪽으로 · 움직이는 구름 끝 익절 · 60봉이면 정리 · 손절 없음 · 수수료 뺀 뒤. pass = 채점 합격 여부.
// 0.67.0 사용자 결정 ("데이터 있으면 그냥 기본으로 켜놓으셔"): 보려는 기능이라 채점과 상관없이 기본 켬 (NYT_TP_ON). 신호는 아니다
export const NYT_TP_ON = true;
export const NYT_TP = {
  pass: false,
  short: "채점 (바이낸스 무기한 BTC · ETH 1 · 3분봉): 불합격 — 수수료 뺀 평균이 모두 0 아래 (−0.07 ~ −0.11 %), 아무 때나와 차이 없음 · 보기용이라 기본 켬 · 채점은 불합격 (참고)",
  tip: "채점 (바이낸스 무기한 BTC · ETH 3분봉 2년 · 1분봉 1년): 처음 2 ATR을 넘은 봉 종가에 구름 쪽으로 · 움직이는 구름 끝에서 익절 · 60봉이면 정리 · 손절 없음 · 수수료 뺀 뒤\n보기용이라 기본 켬 · 채점은 불합격 (참고)\n한 판 평균: 3분 BTC −0.078 % · ETH −0.112 % / 1분 BTC −0.074 % · ETH −0.076 %\n60봉 안에 구름에 92 ~ 94 % 닿지만 거리가 짧아(가운데 0.13 ~ 0.39 %) 수수료를 빼면 아무 때나 들어간 것과 같아요\n닿기 전 거꾸로 간 크기: 가운데 약 1.9 ATR · 상위 10 % 약 9.5 ATR · 최대 140 ~ 170 ATR",
  byTf: {
    "3m": "3분봉 채점 (2024-12 ~ 2026-12, 불합격): BTC 17,369번 평균 −0.078 % (이김 58 %) · ETH 16,670번 −0.112 % (이김 61 %) · 수수료 뺀 뒤\n60봉(3시간) 안에 구름에 92 % 닿음 · 아무 때나와 차이 ±0.04 %p 안\n닿기 전 거꾸로 간 크기: 가운데 1.9 ATR (BTC 0.19 % · ETH 0.30 %) · 상위 10 % 9.1 ~ 9.5 ATR (1.05 % · 1.71 %) · 최대 11.8 % · 25.4 %",
    "1m": "1분봉 채점 (2025-12 ~ 2026-12, 불합격): BTC 26,457번 평균 −0.074 % (이김 41 %) · ETH 26,385번 −0.076 % (이김 49 %) · 수수료 뺀 뒤\n60봉(1시간) 안에 구름에 93 ~ 94 % 닿음 · 아무 때나와 차이 ±0.02 %p 안\n닿기 전 거꾸로 간 크기: 가운데 1.9 ~ 2.0 ATR (BTC 0.10 % · ETH 0.13 %) · 상위 10 % 9.6 ~ 9.8 ATR (0.58 % · 0.76 %) · 최대 13.1 % · 11.7 %",
  },
};

// ── 🔁 순환매 세트 (0.61.0) 설정 글자 ──
// 성적 = 3분할(① 지금 · ② −1 ATR · ③ −2 ATR · 손절 −3.5 · 익절 평단 + 0.5 · 100봉)을 같은 장세 '아무 때나'와 비교한 평균 차이 (ATR, 수수료 빼기 전).
// 숫자는 docs/실험기록.md §4 (채점 스크립트: tools/research/2026-12-cycle-set/)
const CY_SCORE = {
  src: "바이낸스 BTC·ETH 15분봉 2024-09 ~ 2026-12 · 장세는 BTC 일봉",
  inL: "강세 BTC +0.25 · ETH +0.13 / 약세(흐리게) BTC −0.09 · ETH −0.06",
  inS: "강세 BTC +0.14 · ETH +0.07 / 약세 BTC −0.15 · ETH −0.05",
  pull: "강세 BTC +0.08 · ETH +0.22 / 약세(흐리게) BTC +0.03 · ETH −0.02",
  pop: "약세 BTC −0.04 · ETH +0.01 / 강세(흐리게) BTC +0.05 · ETH +0.00",
  big: "우리가 고른 숫자예요. 채점: 큰 준비 뒤 진입 평균 BTC +0.24 · ETH +0.07 ATR, 보통 진입 −0.05 · −0.11 (큰 것은 137 · 159번뿐이라 적어요)",
  stairs: "채점: 그날 처음 닿은 ±5·8 선에서 중심 쪽으로 1 ATR 먼저 갈 확률 BTC 49% · ETH 51% = 아무 때나(50%)와 같아서 기본은 꺼 뒀어요",
  fee: "수수료(지정가 0.02% · 시장가 0.05%)를 빼면 칸마다 왕복 약 0.1~0.4 ATR 손해 → 대부분 마이너스",
};
const CY_MODES = [["auto", "자동 (장세 따라)"], ["on", "늘 켜기"], ["off", "끄기"]];
const CY_MODE_TIP = "\n자동 = 장세에 맞으면 진하게(계획선 · ⏩ 멈춤 · 📝), 안 맞으면 흐리게(표시만)\n늘 켜기 = 장세와 상관없이 진하게 · 끄기 = 안 그림";
const cyTip = (what, auto, kind) => `${what}\n자동일 때: ${auto}\n성적 (같은 장세 아무 때나보다, ATR): ${CY_SCORE[kind]}\n${CY_SCORE.src}${CY_MODE_TIP}\n${CY_SCORE.fee}`;

// ── 거가중 순환매 (0.63.0) 설정 글자: 성적은 회의 메모 2026-12-13 거가중 순환매 · 실험기록 §8 (채점 tools/research/2026-12-vwma-rotation/) ──
// 바이낸스 선물 4시간봉 (BTC 2019-09 · ETH 2019-11 · SOL 2020-09 ~ 2026-12), 수수료 뺀 한 판 평균, 한도(10개) 대비 %
const VR_SCORE = {
  src: "바이낸스 선물 4시간봉 BTC · ETH (SOL은 참고), 수수료 뺀 한 판 평균 · 한도 10개 대비",
  start: "4차 채점 (한 달 판 수 BTC 전체 · 추세만 / 추세 판 평균 BTC · ETH · SOL)\n상위 20 %: 1.5 · 0.5판 / +0.28 · +0.46 · +1.22 % → 합격 (기본)\n상위 30 %: 2.0 · 0.7판 / +0.17 · +0.12 · +0.69 % → 합격, ETH 질이 1/4로\n상위 40 %: 2.4 · 0.9판 / +0.03 · −0.02 · +0.56 % → 불합격 (아무 때나 건 것보다 못함)\n가까이 들어갈수록 이기는 비율은 오르는데(86~90 %) 한 번에 먹는 폭이 줄어요. 끝내기 자리는 그대로라 원웨이 한 번에 잃는 크기는 같아요",
  reserve: "채점: 대응 효과 BTC −0.37 %p · ETH +0.13 · SOL +0.12 (한 판 평균, 섞임)",
  counter: "채점 (대응 없이 + 끝내기 = 대응 자리로 조심해도): BTC −0.46 % (80판) · ETH −0.57 % (83판) · SOL −0.95 % (57판)\n넣으면 전체 합계 BTC +9.4 → −27.1 % · ETH +17.4 → −30.3 % · SOL +39.0 → −15.2 %",
  trend: "추세 판 (강세 롱 · 약세 숏) 채점: BTC 34판 평균 +0.28 % · ETH 38판 +0.46 % (SOL 32판 +1.22 %)\n강세 롱 BTC +0.87 · ETH +1.01 / 약세 숏 BTC −0.38 · ETH −0.10\n가장 나쁜 판 BTC −18.9 · ETH −26.3 % · 가장 크게 물림 −30.0 · −38.5 %",
};
const VR_START = [["20", "상위 20 % (채점 합격 · 기본)"], ["30", "상위 30 % (합격 · 질 낮음)"], ["40", "상위 40 % (채점 불합격)"]];
const VR_Q = { 20: 0.8, 30: 0.7, 40: 0.6 };

// 일목균형표 (0.64.0) 채점 (tools/research/2026-12-ichimoku, 실험기록 §9): 봉|방식|방향 → 합격이면 '자동'에서 켜짐, 아니면 흐리게.
// 채점하지 않은 봉(1일봉 · 5분봉 등)도 자동에서는 흐리게. 판정 기준은 채점 전에 정했다 — 이 숫자를 보고 규칙을 바꾸지 않는다
export const ICHI_PASS = { "4h|mid|1": true, "4h|mid|-1": false, "1h|mid|1": false, "1h|mid|-1": false, "15m|short|1": false, "15m|short|-1": false };
const ICHI_SCORE = {
  "4h|mid": "채점 (2020-01 → 2026-12, 수수료 뺀 한 판 평균 · A 아무 때나 · B 구름 위로 올라선 첫 봉)\n롱 합격: BTC +0.27% (377판, A +0.04 · B −0.12) · ETH +0.97% (359판, A +0.23 · B +0.52) · SOL 참고 +0.78%\n  이김 40 · 42% — 작게 여러 번 지고 크게 한 번 먹는 모양 · 2024년 뒤로는 BTC +0.06%로 거의 0\n숏 불합격: BTC −0.22% (328판, A −0.17) · ETH +0.07% · SOL +0.12%",
  "1h|mid": "채점 (2020-01 → 2026-12, 수수료 뺀 한 판 평균)\n롱 불합격: BTC −0.04% (1,453판) · ETH +0.14% · SOL +0.26%\n숏 불합격: BTC −0.08% (1,284판) · ETH −0.13% · SOL −0.12%",
  "15m|short": "채점 (2020-01 → 2026-12, 수수료 뺀 한 판 평균)\n롱 불합격: BTC −0.10% (8,898판) · ETH −0.08% · SOL −0.10% — 아무 때나 들어간 것과 같아요\n숏 불합격: BTC −0.12% (8,427판) · ETH −0.10% · SOL −0.11%",
};
const ICHI_MODE = { mid: "중장기", short: "단타" };
const ICHI_TF = { "4h": "4시간봉", "1h": "1시간봉", "15m": "15분봉" };

// 코너스 신호 성적 (docs/실험기록.md §16, 표 풍선 도움말)
const CN_SCORE = "이 차트 일봉에서 이 규칙대로 했을 때 (수수료 0.1% 뺀 뒤, 전체 크기 대비)\n\n따로 채점한 것 (코인 · 미국 · 한국 34종목, 2000년대~2026-12):\n· 이기는 건 절반쯤 · +10%까지 가는 건 5번에 1번\n· 3번 나눠서 한 번 평균: 처음 본 8종목 +0.45%, 새로 본 26종목 +0.24% (작고 확실하지 않음)\n· 3번 나눠 들어가기보다 한 번에가 평균이 나았어요\n· 하루 늦게 들어가면 이익이 거의 사라져요";

export function guideIndicators(T) {
  const { paintLine, paintHist, paintSessionLine, hexA, mapHtf, mapHtfLive, htfOpt, tfMode } = T;
  const liveOpt = (ctx, tf) => {
    const intraday = !isDailyTf(ctx.tf);
    return { htfKey: ctx.htfKeyOf(tf), dayOnly: isDailyTf(tf) && intraday && ctx.isRegular ? (t) => !ctx.isRegular(t) : null };
  };
  const isDaily = (ctx) => isDailyTf(ctx.tf); // 일·주·월·년봉

  // ── 권총·ㄴ자·50·200 셋업 (같은 계산, 보여 주는 것만 다르다) ──
  const KIND_KO = { pistol: "권총", lshape: "ㄴ자" };
  function makeSetup(kinds, full) {
    return (ctx, inst) => {
      const p = inst.params;
      const w = inst.width ?? 1;
      const sFast = ctx.addLine(0, { color: full ? "#f5c542" : inst.color, lineWidth: w, lastValueVisible: false, title: "" });
      const sSlow = full ? ctx.addLine(0, { color: "#e8eaed", lineWidth: w + 1 }) : null;
      const sVw = full && p.vwma && ctx.info?.volume ? ctx.addLine(0, { color: "#4cd5a0", lineWidth: 1, lineStyle: 2 }) : null;
      // 강의의 전체 세팅 7·25·100 (기본은 꺼 둠: 선이 많으면 판단이 흐려진다)
      const extra = full && p.allma ? [[7, "#b18cff"], [25, "#ff8a3d"], [100, "#5ec8d8"]].map(([n, color]) => ({ n, s: ctx.addLine(0, { color: hexA(color, 0.7), lineWidth: 1 }) })) : [];
      const hasVol = !!ctx.info?.volume;
      let vw = [];
      const lv = new Levels();
      ctx.attach(lv);
      let m50 = [];
      let m200 = [];
      let evs = [];
      let planned = []; // 계획선을 그리는 신호 = 딱지 성적·자동 멈춤·주문선이 쓰는 신호
      let outs = []; // planned마다 결과 {k, win}
      let pend = null;
      let bigOrd = []; // 큰 봉의 50·200 배열 (up·down), 차트 봉마다
      let atrArr = [];
      let last = [];
      const o = () => ({ tight: p.tight, impK: p.impK });
      return {
        series: [sFast, sSlow, sVw, ...extra.map((x) => x.s)].filter(Boolean),
        prims: [lv],
        tag: full ? "불) 50·200 셋업" : `불) ${KIND_KO[kinds[0]]}`,
        signals: () => planned,
        render(bars, from) {
          last = bars;
          const cl = closes(bars);
          for (const x of extra) paintLine(x.s, bars, C.sma(cl, x.n), ctx.time, from);
          m50 = C.sma(cl, p.len);
          paintLine(sFast, bars, m50, ctx.time, from);
          if (sSlow) {
            m200 = C.sma(cl, p.slow);
            paintLine(sSlow, bars, m200, ctx.time, from);
          }
          if (sVw) {
            vw = C.vwma(bars, 100);
            paintLine(sVw, bars, vw, ctx.time, from);
          }
          const atr = C.atr(bars, 14);
          atrArr = atr;
          // 큰 봉 방향: 끝난 큰 봉의 50·200 배열 (미래 봉 안 봄 — mapHtf는 계단식)
          bigOrd = [];
          if (p.big && tfMode(p.big, ctx.tf) === "htf") {
            const hb = ctx.htf(p.big);
            if (hb) {
              const hc = closes(hb);
              const h50 = C.sma(hc, 50);
              const h200 = C.sma(hc, 200);
              bigOrd = mapHtf(bars, hb, hc.map((_, k) => S.s50Order(h50[k], h200[k])), htfOpt(ctx, p.big));
            }
          }
          const x = win(bars, m50, atr);
          // 거래량 확인: 벗어나는 봉의 거래량이 앞 20봉 평균의 몇 배인지. 기준에 못 미치면 "거래량 약함"(회색, 계획선 없음)
          evs = shift(S.findSetups(x.bars, x.arrs[0], x.arrs[1], o()), x.off)
            .filter((e) => kinds.includes(e.kind))
            .map((e) => {
              const vr = hasVol ? S.volRatio(bars, e.i) : null;
              // 손절 기준 (0.22.0 2차 검수): 강의의 ㄴ자 손절은 "기준선(50선) 종가 이탈". 자동 = ㄴ자는 이평선, 권총은 횡보 구간 아래
              // 진입가에 너무 붙으면 손절이 0에 가까워져서 최소 0.3 ATR은 띄운다 (제가 정한 값)
              let stop = e.stop;
              const byMa = p.stopBy === "ma" || (p.stopBy !== "base" && e.kind === "lshape");
              if (e.dir === "go" && byMa && m50[e.i] != null && m50[e.i] < e.entry) stop = Math.min(m50[e.i], e.entry - 0.3 * (atr[e.i] ?? 0));
              return { ...e, stop, vr, weak: e.dir === "go" && p.volK > 0 && vr != null && vr < p.volK, against: e.dir === "go" && e.kind === "pistol" && bigOrd[e.i] === "down" };
            });
          const pd = S.pendingSetup(x.bars, x.arrs[0], x.arrs[1], o());
          pend = pd && kinds.includes(pd.kind) ? shift([pd], x.off)[0] : null;
          const marks = evs.map((e) => mark(ctx, bars, e.i, e.dir === "go", `${KIND_KO[e.kind]} ${e.dir === "go" ? "▲" : "이탈"}${e.against ? " 큰 봉 역배열" : e.weak ? " 거래량 약함" : e.vr != null && e.dir === "go" ? ` 거래량×${e.vr.toFixed(1)}` : ""}`, e.weak || e.against ? MUTE : undefined));
          // 골든크로스·데드크로스 (50선이 200선을 넘는 봉): 사이클이 다시 시작되거나 꺾이는 자리
          if (sSlow) {
            for (let i = Math.max(1, bars.length - LIM); i < bars.length; i++) {
              if (m50[i] == null || m200[i] == null || m50[i - 1] == null || m200[i - 1] == null) continue;
              const up = m50[i] > m200[i] && m50[i - 1] <= m200[i - 1];
              const dn = m50[i] < m200[i] && m50[i - 1] >= m200[i - 1];
              if (up || dn) marks.push({ time: ctx.time(bars[i].t), position: up ? "belowBar" : "aboveBar", shape: "circle", size: 0.6, color: up ? upColor() : downColor(), text: up ? "골크" : "데크" });
            }
          }
          ctx.setMarkers(inst.uid, marks);
          const go = evs.filter((e) => e.dir === "go" && !e.weak && !e.against).map((e) => ({
            ...e,
            targets:
              e.kind === "lshape"
                ? [{ label: "절반 익절", price: e.half }, sVw && vw[e.i] > e.entry ? { label: "VWMA 100", price: vw[e.i] } : null, sSlow && m200[e.i] > e.entry ? { label: `${p.slow}선`, price: m200[e.i] } : null].filter(Boolean)
                : rTargets(e, [[1], [2], [3]]),
          }));
          const pl = spanPlans(ctx, bars, (planned = go), planN(p), (outs = planned.map((e) => outcomeOf(bars, e))));
          const segs = pl.segs;
          ctx.setMarkers(`${inst.uid}:res`, pl.marks);
          // 신호가 나온 베이스(옆으로 긴 구간)의 위·아래
          for (const e of lastN(go, planN(p))) segs.push({ from: e.s, to: e.i, price: e.hi, color: MUTE }, { from: e.s, to: e.i, price: e.lo, color: MUTE });
          if (pend) {
            const c = full ? "#f5c542" : inst.color;
            segs.push({ from: pend.s, to: null, price: pend.hi, color: c, dash: true, label: `${KIND_KO[pend.kind]} 대기 · 위로 마감하면 롱` });
            segs.push({ from: pend.s, to: null, price: pend.lo, color: c, dash: true, label: pend.kind === "pistol" ? "아래로 마감하면 추세 변곡" : "아래로 마감하면 하락 지속" });
          }
          lv.setData(segs);
        },
        legend(i) {
          const items = [];
          if (full) {
            const b = last[i];
            const ord = S.s50Order(m50[i], m200[i]);
            const st = b ? S.s50State(b.c, m50[i], m200[i]) : null;
            items.push({ label: `50·200 셋업 ${p.len}/${p.slow}`, value: `${ctx.fmt(m50[i])} / ${ctx.fmt(m200[i])}`, color: "#f5c542" });
            items.push({ label: ord == null ? "배열 —" : `${ord === "up" ? "정배열 ▲" : "역배열 ▼"} · ${st === "up" ? "롱 적극" : st === "down" ? "소극 · 오름 숏" : ord === "up" ? "눌림 중 · 50선 대기" : "반등 중 · 비중 작게"}`, value: "", color: stColor(st ?? "") });
            items.push({ br: true });
          } else items.push({ label: `${kinds.map((k) => KIND_KO[k]).join("·")} (이평 ${p.len})`, value: ctx.fmt(m50[i]), color: inst.color });
          const e = lastOf(evs.filter((x) => x.i <= i));
          if (pend && i >= last.length - 1) items.push({ label: `${KIND_KO[pend.kind]} 만들어지는 중`, value: `${pend.e - pend.s + 1}봉째 옆으로 · ${ctx.fmt(pend.lo)} ~ ${ctx.fmt(pend.hi)}`, color: "#f5c542" });
          else if (e) {
            const rr = e.dir === "go" && e.kind === "lshape" ? S.rrOf(e.entry, e.stop, e.half) : null;
            items.push({ label: `최근: ${KIND_KO[e.kind]} ${e.dir === "go" ? "▲" : "이탈"}${e.weak ? " (거래량 약함)" : ""}`, value: `${i - e.i}봉 전${e.vr != null ? ` · 거래량 ×${e.vr.toFixed(1)}` : ""}${rr != null ? ` · 절반 익절까지 손익비 ${rr.toFixed(1)}${rr < 1 ? " (낮음 → 패스)" : ""}` : ""}`, color: e.dir === "go" && !e.weak ? upColor() : e.dir === "go" ? MUTE : downColor() });
            // 시간 손절: 6봉이 지나도록 1R만큼도 못 갔으면 (4시간봉 롱 뒤 캔들 6개 동안 센 반등이 없으면 정리)
            const b = last[i];
            if (e.dir === "go" && !e.weak && b && i - e.i >= 6 && b.c > e.stop && b.c < e.entry + (e.entry - e.stop)) items.push({ br: true }, { label: `${i - e.i}봉째 반응 없음 → 시간 손절(본전 정리) 고려`, value: "", color: STOP });
          } else items.push({ label: "최근 신호 없음", value: "", color: "#a0a6ae" });
          // 딱지: 거래량까지 맞은 '벗어남'만 후보. 이 지표는 롱 자리만 찾는다
          const ok = (x) => x.dir === "go" && !x.weak && !x.against;
          const good = lastOf(evs.filter((x) => x.i <= i && ok(x)));
          const fresh = e && i - e.i <= FRESH;
          // 50·200 간격 (강의: 간격이 크게 벌어진 급락 뒤 반등이 크다). 기준 5·2 ATR은 제가 정한 값
          const gapK = good && good.kind === "lshape" && m200[good.i] != null && atrArr[good.i] > 0 ? (m200[good.i] - m50[good.i]) / atrArr[good.i] : null;
          const note = gapK == null ? "" : gapK >= 5 ? " · 50·200 간격 큼 (반등 여지 큼)" : gapK < 2 ? " · 50·200 간격 작음 (반등 여지 작음)" : "";
          const rest = fresh && e.against ? `${ctx.tfName(p.big)}이 역배열이에요 (큰 방향 반대)` : fresh && e.weak ? "벗어났지만 거래량이 약해요" : fresh && e.dir !== "go" ? "아래로 이탈했어요" : pend && i >= last.length - 1 ? "옆으로 기는 중 · 위로 마감하면 롱" : null;
          return withBadge(p, full ? "불) 셋업" : `불) ${KIND_KO[kinds[0]]}`, fresh && e !== good ? { kind: "rest", why: rest } : verdictOf(last, good, i, rest, { list: evs.filter(ok), note }), items, statText(planned, outs, i));
        },
      };
    };
  }
  const setupParams = [
    { key: "len", label: "이평 기간", def: 50, min: 5, max: 500, tip: "옆으로 기는 동안 따라와 붙는 이평선이에요 (기본 50)" },
    { key: "tight", label: "횡보 폭 기준", def: 1, min: 0.5, max: 3, step: 0.1, tip: "'옆으로 좁게 긴다'의 기준이에요 (제가 정한 값)\n1 = 기본. 키우면 조금 넓은 횡보도 잡고(신호 많아짐), 줄이면 아주 좁은 것만 잡아요" },
    { key: "impK", label: "직전 움직임 크기", def: 5, min: 2, max: 20, step: 0.5, tip: "횡보 앞의 급등·급락이 평소 한 봉 폭(ATR)의 몇 배 이상이어야 하는지 (제가 정한 값)\n키우면 아주 강한 움직임 뒤만 잡아요" },
    { key: "volK", label: "거래량 확인 배수", def: 1.5, min: 0, max: 10, step: 0.1, tip: "벗어나는 봉의 거래량이 앞 20봉 평균의 이 배수 이상이어야 신호로 쳐요 (배수는 제가 정한 값)\n못 미치면 '거래량 약함'(회색)으로만 표시하고 계획선은 안 그려요\n0이면 거래량을 안 봐요. 거래량이 없는 종목은 자동으로 건너뛰어요" },
    { key: "stopBy", label: "손절 기준", def: "auto", type: "select", options: [["auto", "자동 (ㄴ자 = 이평선 · 권총 = 횡보 아래)"], ["ma", "이평선 아래"], ["base", "횡보 구간 아래"]], tip: "강의의 ㄴ자 손절은 '봉이 기준 이평선(50선) 아래에서 끝나면'이에요 → 자동이면 ㄴ자는 이평선에 손절선을 그려요\n꼬리로 잠깐 닿는 것은 손절이 아니에요 (봉 마감 기준)\n권총은 횡보 구간 아래(단기 저점)가 기본이에요" },
    { key: "big", label: "큰 봉 방향 확인", def: "1h", type: "select", options: [["", "안 함"], ["1h", "1시간봉"], ["4h", "4시간봉"], ["1D", "일봉"]], tip: "권총은 상승장 매매예요. 큰 봉의 50선이 200선 아래(역배열)면 권총 롱 신호를 회색 '큰 봉 역배열'로만 표시하고 계획선은 안 그려요\n강의 사례: 셋업대로 들어갔는데 큰 방향이 반대라 실패\nㄴ자는 원래 하락 뒤 반등 매매라 거르지 않아요\n차트 봉이 이 봉보다 크거나 같으면 적용 안 해요" },
    linesParam, detailParam,
  ];

  return {
    // ── 자동 피보 (0.22.0, 사용자: "피보 자동으로 안 됨? · 0.25 단위로 쓰는 사람도 있더라") ──
    // 최근 N봉의 가장 큰 움직임(최저 저가 ↔ 최고 고가)에 되돌림 선을 긋는다. 신호는 안 낸다 (딱지 없음)
    autofib: {
      short: "자동 피보",
      pane: "price",
      noColor: true,
      params: [
        { key: "look", label: "찾는 봉 수", def: 120, min: 20, max: 2000, step: 10, tip: "최근 이만큼의 봉에서 가장 높은 곳과 가장 낮은 곳을 찾아 이어요 (제가 정한 값)\n키우면 더 큰 움직임을, 줄이면 최근의 작은 움직임을 잡아요" },
        { key: "unit", label: "단위", def: "std", type: "select", options: [["std", "기본 (0.236 · 0.382 · 0.5 · 0.618 · 0.786)"], ["q", "0.25 (0.25 · 0.5 · 0.75)"]] },
        { key: "ext", label: "1.272 · 2 확장", def: true, type: "bool", tip: "움직임이 끝난 쪽 바깥에 1.272배·2배 자리를 노란 선으로 그려요\n1.272 = 전 고점(저점)을 살짝 넘는 자리, 2 = 그다음 목표" },
      ],
      color: "#a0a6ae",
      make(ctx, inst) {
        const p = inst.params;
        const lv = new Levels();
        ctx.attach(lv);
        const STD = [[0, "#a0a6ae"], [0.236, "#ff4d4f"], [0.382, "#ff8a3d"], [0.5, "#4cd5a0"], [0.618, "#5ec8d8"], [0.786, "#3d8bff"], [1, "#a0a6ae"]];
        const QTR = [[0, "#a0a6ae"], [0.25, "#ff8a3d"], [0.5, "#4cd5a0"], [0.75, "#3d8bff"], [1, "#a0a6ae"]];
        // 확장 (0.28.0): 1.272 = 끝에서 0.272만큼 더 (price(−0.272)), 2 = 움직임 한 번 더 (price(−1))
        const EXT = [[1.272, -0.272], [2, -1]];
        const two = (v) => (Math.round(v * 100) / 100).toString();
        let f = null;
        let last = [];
        return {
          series: [],
          prims: [lv],
          // 0.28.0: 차트가 로그 눈금이면 로그로 나눈다 (Alt+L로 바꾸면 cell.js가 다시 그리게 한다)
          scaleAware: true,
          render(bars) {
            last = bars;
            f = bars.length ? S.autoFib(bars, p.look, bars.length - 1, ctx.log) : null;
            if (!f) return lv.setData([]);
            const segs = (p.unit === "q" ? QTR : STD).map(([k, c]) => ({ from: f.from, to: null, price: f.price(k), color: c, dash: k > 0 && k < 1, label: `${k} (${ctx.fmt(f.price(k))})` }));
            if (p.ext ?? true) for (const [name, k] of EXT) segs.push({ from: f.from, to: null, price: f.price(k), color: "#f5c542", label: `${name} (${ctx.fmt(f.price(k))})` });
            lv.setData(segs);
          },
          legend(i) {
            const b = last[i];
            if (!f || !b) return [{ label: "자동 피보", value: "—", color: inst.color }];
            const back = f.back(b.c);
            return [
              { label: `자동 피보 · ${f.up ? "오른" : "내린"} 움직임${f.log ? " · 로그" : ""}`, value: `${ctx.fmt(f.up ? f.L : f.H)} → ${ctx.fmt(f.up ? f.H : f.L)}`, color: f.up ? upColor() : downColor() },
              { label: "지금", value: back == null ? "—" : back < 0 ? "움직임을 넘어섰어요" : back > 1 ? "전부 되돌렸어요 (움직임 무효)" : `${two(back)} 되돌림`, color: "#c9ced6" },
            ];
          },
        };
      },
    },

    // ── 고점·저점 % (0.32.0, 사용자: "지금 얼마나 뺐는지 한눈에 · 5% 단위로 · 24시간어치를 내가 보는 시간봉에 알아서") ──
    // 최근 '범위'(시간) 안의 고점(또는 저점)에서 지금 몇 %인지 딱지 하나 + 기준에서 간격%마다 선. 선 글자는 %만 (숫자를 줄여 달라고 해서).
    // %는 늘 기준 한 점에서 잰다 (S.pctFrom). 기준은 설정에서만 바뀐다 — 저절로 바뀌면 같은 가격에서 숫자가 갑자기 달라진다. 신호는 안 낸다
    hlpct: {
      short: "고점·저점 %",
      pane: "price",
      noColor: true,
      params: [
        { key: "base", label: "기준", def: "hi", type: "select", options: [["hi", "고점 (얼마나 뺐나)"], ["lo", "저점 (얼마나 올렸나)"]], tip: "고점: 범위 안 가장 높은 곳에서 지금 몇 % 내려왔나 (선은 −5% · −10% …)\n저점: 범위 안 가장 낮은 곳에서 지금 몇 % 올라왔나 (선은 +5% · +10% …)\n같은 움직임도 기준에 따라 숫자가 달라요: 100 → 75는 −25%, 75 → 100은 +33%" },
        { key: "range", label: "범위", def: "24h", type: "select", options: PCT_RANGES.map(([k, l]) => [k, l]), tip: "봉 개수가 아니라 시간이에요. 보고 있는 시간봉에 맞춰 봉 수가 저절로 바뀌어요\n24시간 = 1분봉 1,440봉 · 5분봉 288봉 · 15분봉 96봉 · 1시간봉 24봉 · 4시간봉 6봉\n일봉 이상에서는 1달·1년을 고르세요" },
        { key: "step", label: "간격", def: "5", type: "select", options: [["1", "1%"], ["2.5", "2.5%"], ["5", "5%"], ["10", "10%"]], tip: "기준에서 이만큼마다 선을 그어요. 지금 가격 바로 위아래 두 선은 밝게 보여요" },
      ],
      color: "#f5c542",
      make(ctx, inst) {
        const p = inst.params;
        const lv = new Levels();
        ctx.attach(lv);
        const hiB = () => p.base !== "lo";
        const rangeKo = () => (PCT_RANGES.find(([k]) => k === p.range) ?? PCT_RANGES[0])[1];
        const opt = (end) => ({ end, range: (PCT_RANGES.find(([k]) => k === p.range) ?? PCT_RANGES[0])[2], span: TF_SEC[ctx.tf] ?? 60, base: hiB() ? "hi" : "lo", step: Number(p.step) || 5 });
        let last = [];
        return {
          series: [],
          prims: [lv],
          render(bars) {
            last = bars;
            const r = bars.length ? S.pctFrom(bars, opt(bars.length - 1)) : null;
            if (!r || r.n < PCT_MIN_BARS) return lv.setData([]);
            const w = inst.width ?? 1;
            const at = Math.abs(r.pct) / r.step; // 지금 가격이 몇 번째 칸에 있나 → 그 칸의 위아래 선을 밝게
            // 선은 범위의 첫 봉(24시간 전)부터: 범위가 눈에 보이고, 기준이 맨 끝 봉이어도 선이 짧아지지 않는다
            const segs = [{ from: r.from, to: null, price: r.price, color: "#f5c542", width: w + 1, label: `${rangeKo()} ${hiB() ? "고점" : "저점"}` }];
            for (const L of r.levels) {
              const near = L.k === Math.floor(at) || L.k === Math.ceil(at);
              segs.push({ from: r.from, to: null, price: L.price, color: near ? "#e8eaed" : MUTE, width: w, dash: true, label: pctText(L.pct, 1) });
            }
            lv.setData(segs);
          },
          legend(i) {
            const name = "고점·저점 %";
            const r = last[i] ? S.pctFrom(last, opt(i)) : null;
            if (!r) return [{ label: name, value: "—", color: MUTE }];
            if (r.n < PCT_MIN_BARS) return [{ label: name, value: `범위가 짧아요 (${rangeKo()} = 봉 ${r.n}개) · 설정에서 범위를 늘려 주세요`, color: MUTE }];
            const hi = hiB();
            return [{ badge: hi ? "short" : "long", label: `${hi ? "고점" : "저점"} ${pctText(r.pct, 1)}`, value: `${rangeKo()} ${hi ? "고점" : "저점"} ${ctx.fmt(r.price)}${r.short ? " · 받은 봉만" : ""}` }];
          },
        };
      },
    },

    // ── 나뇨띠 지표 = 구름 상황판 (0.28.0, 사용자: "구름 상황판을 나뇨띠 지표라고 해서 넣어줘") ──
    // 표 9줄 (계산은 cloudboard.js).
    // 차트에는 일목 구름 두 선 + 매물영역 상자 + 구름 닿음 ✦ ◇ · 2·4·6·8 반응 화살표 (0.71.0 세로선 → 0.76.0 화살표), 표는 오른쪽 위 (cell.js가 handle.panel(i)를 그린다). 신호(롱·숏)는 내지 않는다
    nanyotti: {
      short: "나뇨띠 지표",
      pane: "price",
      noColor: true,
      params: [
        { key: "board", label: "오른쪽 위 표", def: true, type: "bool", tip: "9줄 표를 차트 오른쪽 위에 띄워요\n표 제목을 누르면 접혀요 (한 줄만)" },
        { key: "cloud", label: "구름 선", def: true, type: "bool", tip: "일목균형표 구름의 위·아래 끝 (흰 선 두 줄)\n트레이딩뷰 기본 9·26·52, 26칸 앞으로 민 값" },
        { key: "ahead", label: "앞쪽 구름", def: true, type: "bool", tip: "아직 안 온 봉 자리(마지막 봉 뒤 25칸)까지 구름 두 선을 이어 그려요 (흰 선, 채우기 없음)\n앞쪽 칸의 값은 이미 있는 봉으로 계산한 것이라 미래를 안 봐요 (리플레이에서는 잘린 봉까지만)\n맨 끝 한 칸은 지금 만드는 봉으로 계산해서 틱마다 움직일 수 있어요\n'구름 선'이 켜져 있어야 보여요" },
        { key: "pad", label: "앞쪽 구름 보이게 여백 넓히기", def: true, type: "bool", tip: "차트 오른쪽 여백을 26칸으로 넓혀 밀지 않아도 앞쪽 구름이 보여요\n끄면 원래 여백(6칸)이에요 — 차트를 오른쪽으로 밀면 보여요\n지표를 끄면 원래 여백으로 돌아가요" },
        { key: "tp", label: "익절 목표", def: NYT_TP_ON, type: "bool", tip: `끝난 봉이 구름에서 2 ATR 넘게 벌어졌을 때 ('이격 큼') 구름 쪽 끝을 목표로 보여 줘요\n가격이 구름 아래면 롱 목표 = 구름 아래 끝, 위면 숏 목표 = 구름 위 끝 (다음 봉 자리 구름 값)\n표 맨 아래 '익절 목표' 줄 + 차트 점선 하나 · 들어갈지는 직접 정하세요 (신호 아님)\n${NYT_TP.tip}` },
        { key: "zones", label: "매물영역 상자", def: true, type: "bool", tip: "가격이 벗어난 뒤 약 3시간이 지난 매물영역(최근 4개, 추정)을 만들어진 자리에 상자로 그려요\n분홍 = 가격 위(막을 자리), 초록 = 가격 아래(받칠 자리)" },
        { key: "star", label: "구름 닿음 ✦ ◇", def: true, type: "bool", tip: "✦ = 봉이 구름 선에 닿았어요 · ◇ = 봉 길이의 30% 안까지 가까이 왔어요\n봉 위 = 올라가다 부딪힌 자리, 봉 아래 = 내려오다 부딪힌 자리\n튕길지 뚫을지는 알려 주지 않아요 (신호 아님) · 끝난 봉만 · 같은 표시가 이어지면 처음 한 번만" },
        { key: "tick", label: "2·4·6·8 반응 화살표", def: true, type: "bool", tip: "표의 2·4·6·8이 '반응 발생'인 봉에 작은 화살표를 그려요 (차트를 줄이면 짧은 세로선)\n초록 ↑(봉 아래) = 6-8, 분홍 ↓(봉 위) = 2-4\n비트코인 달러 3분봉에서만 나와요 (신호 아님)" },
      ],
      color: "#e8eaed",
      make(ctx, inst) {
        const p = inst.params;
        const lineOpt = { color: "rgba(232,234,237,0.8)", lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false };
        const sA = (p.cloud ?? true) ? ctx.addLine(0, lineOpt) : null;
        const sB = (p.cloud ?? true) ? ctx.addLine(0, lineOpt) : null;
        // 앞쪽 구름 (0.66.0): 마지막 봉 뒤 25칸의 A · B 선 = 일목균형표(0.64.0)의 ichiLines fa · fb, 그림도 IchiCloud (채우기 없음)
        const aheadOn = (p.cloud ?? true) && (p.ahead ?? true);
        const ahead = aheadOn ? new IchiCloud() : null;
        if (ahead) ctx.attach(ahead);
        // 익절 목표 (0.66.0): 표 맨 아래 줄 + 지금 봉부터 오른쪽 끝까지 점선 하나
        const tpOn = p.tp ?? NYT_TP_ON;
        const lv = tpOn ? new Levels() : null;
        if (lv) ctx.attach(lv);
        const boxes = new Boxes();
        ctx.attach(boxes);
        // 구름 닿음 ✦ ◇ · 2·4·6·8 반응 화살표 (0.71.0)
        const marks = new BarMarks();
        ctx.attach(marks);
        const ladOn = CB.isBtcUsd(ctx.info?.id) && ctx.tf === "3m";
        let lad = []; // 봉마다 2·4·6·8 (CB.ladderRun), 비트코인 달러 3분봉만
        let frs = []; // 봉마다 프랙탈 흐름 (CB.fractalRun)
        let last = [];
        let lastN = -1;
        let L = null; // IC.ichiLines (ca · cb = 봉 자리 구름, fa · fb = 앞쪽 25칸)
        let lKey = "";
        let cl = null;
        let atr = [];
        let rv = null;
        const zoneCache = new Map();
        const htfCache = new Map();
        const span = () => TF_SEC[ctx.tf] ?? 60;
        // 매물영역을 찾는 봉: 15분보다 작은 차트는 15분봉, 그 밖에는 차트 봉 (3·5분 차트 "15m 4개", 일봉 차트 "1D 4개")
        const zoneTf = () => (span() < TF_SEC["15m"] ? "15m" : ctx.tf);
        /** 마감 기준: 차트 맨 끝 봉이 아직 안 끝났으면 그 앞 봉으로 계산 */
        const closedIdx = (i) => {
          if (i < 0 || !last[i]) return -1;
          if (i < last.length - 1) return i;
          const now = ctx.replaying ? ctx.replayEnd : Date.now() / 1000;
          return now != null && last[i].t + span() <= now ? i : i - 1;
        };
        /** 큰 시간봉의 구름 위치 (차트 봉마다, CB.htfPos) → {at(k)} · 차트보다 작은 봉이면 {out} · 아직 읽는 중이면 null */
        const htfCloud = (tf) => {
          const mode = tfMode(tf, ctx.tf);
          if (mode === "lower") return { out: true };
          if (mode === "same") return { at: (k) => CB.cloudPos(last[k].c, cl.a[k], cl.b[k]) }; // 차트가 바로 그 봉이면 끝난 그 봉
          const hb = ctx.htf(tf);
          if (!hb || hb.length < 80) return null;
          const key = `${tf}|${hb.length}|${hb[hb.length - 1].t}|${last.length}`;
          if (!htfCache.has(key)) {
            const hc = CB.ichimokuCloud(hb);
            const pos = CB.htfPos(last, hb, hc.a, hc.b, TF_SEC[tf]);
            for (const old of htfCache.keys()) if (old.startsWith(`${tf}|`)) htfCache.delete(old);
            htfCache.set(key, { at: (k) => pos[k] });
          }
          return htfCache.get(key);
        };
        const firstAtOrAfter = (t) => {
          let lo = 0;
          let hi = last.length;
          while (lo < hi) {
            const m = (lo + hi) >> 1;
            if (last[m].t < t) lo = m + 1;
            else hi = m;
          }
          return lo;
        };
        /** 매물영역 봉 전체로 한 번 나눈 상자 (앞에서부터 세므로 n봉까지 잘라 써도 같다) */
        let zoneAll = { key: "", boxes: [] };
        /** k번 봉이 끝날 때까지 끝난 매물영역 봉으로 본 상자 → {count, list(보이는 상자), from·to(상자마다 차트 봉 번호)} */
        const zonesAt = (k) => {
          const zt = zoneTf();
          const same = zt === ctx.tf;
          const src = same ? last : ctx.htf(zt);
          if (k < 0 || !src) return { count: 0, list: [], from: [], to: [] };
          const cut = last[k].t + span();
          let n = same ? k + 1 : src.length;
          if (!same) while (n > 0 && src[n - 1].t + TF_SEC[zt] > cut) n--;
          const key = `${zt}|${n}|${k}`;
          if (!zoneCache.has(key)) {
            if (zoneCache.size > 300) zoneCache.clear();
            const allKey = `${zt}|${src.length}|${src[src.length - 1]?.t}`;
            if (zoneAll.key !== allKey) zoneAll = { key: allKey, boxes: CB.zoneBoxes(src, C.atr(src, 14), C.atr(src, 28)) };
            const { count, list } = CB.liveZones(zoneAll.boxes, n);
            const endOf = (z) => (same ? z.e : firstAtOrAfter(src[z.e].t + TF_SEC[zt]) - 1);
            zoneCache.set(key, { count, list, from: list.map((z) => (same ? z.s : firstAtOrAfter(src[z.s].t))), to: list.map(endOf) });
          }
          return zoneCache.get(key);
        };
        const P = (x) => (x === "above" || x === "below" || x === "inside" ? x : null);
        const posColor = (x) => (x === "above" ? upColor() : x === "below" ? downColor() : "#a0a6ae");
        /** 끝난 봉 k의 익절 목표 (CB.cloudTarget): 봉 k + 1 자리 구름 = 봉 k − 24에서 계산한 값 (k가 맨 끝이면 앞쪽 구름 첫 칸) */
        const targetAt = (k) => {
          if (k < 0 || !cl || !L || !last[k]) return null;
          const n = last.length;
          const j = k + 1;
          const a = j < n ? L.ca[j] : L.fa[j - n];
          const b = j < n ? L.cb[j] : L.fb[j - n];
          return CB.cloudTarget(last[k].c, CB.cloudGap(last[k].c, cl.a[k], cl.b[k], atr[k]), a, b);
        };
        const tpTip = () => `${NYT_TIP.tp}\n${NYT_TP.byTf[ctx.tf] ?? `이 봉은 채점 안 했어요 (채점은 1 · 3분봉)\n${NYT_TP.short}`}`;
        /** i번 봉 자리의 표 (마우스로 옛 봉을 가리키면 그때의 표 — 미래 봉 안 봄) */
        const boardAt = (i) => {
          const k = closedIdx(i);
          if (k < 60 || !cl) return null;
          const b = last[k];
          const f = ctx.fmt;
          const now = CB.cloudPos(b.c, cl.a[k], cl.b[k]);
          const posOf = (H) => (H == null ? "loading" : H.out ? "out" : H.at(k));
          const p1 = posOf(htfCloud("1h"));
          const p4 = posOf(htfCloud("4h"));
          const htfTxt = (name, x) => `${name} ${x === "out" ? "범위 밖" : x === "loading" ? "읽는 중" : CB.POS_KO[x] ?? "—"}`;
          const fr = frs[k];
          const gap = CB.cloudGap(b.c, cl.a[k], cl.b[k], atr[k]);
          // 3분봉 전용 (0.29.0에 3분봉이 생겨서 0.28.0의 1·5분봉 임시 허용을 뺐다)
          const ladTxt = ladOn ? lad[k]?.text ?? "—" : CB.isBtcUsd(ctx.info?.id) ? "3분봉 전용" : "BTC USD계열 전용";
          const act = CB.activityAt(atr, rv, k);
          const align = CB.alignText(P(p1), P(p4));
          const zs = zonesAt(k);
          const nz = CB.nearestZone(zs.list, b.c);
          const zt = zoneTf();
          const rows = [
            { label: "현재 추세", value: CB.trendText(now), color: posColor(now), tip: NYT_TIP.now },
            { label: "큰 시간봉", value: `${htfTxt("1H", p1)} / ${htfTxt("4H", p4)}`, color: "#e8eaed", tip: NYT_TIP.htf },
            { label: "프랙탈", value: fr.text, color: fr.state === "opp" ? "#ffb020" : fr.state === "resume" ? (fr.dir > 0 ? upColor() : downColor()) : "#c9ced6", tip: NYT_TIP.frac },
            { label: "구름 이격", value: CB.gapText(gap), color: gap != null && Math.abs(gap) >= CB.GAP_BIG ? "#ffb020" : "#c9ced6", tip: NYT_TIP.gap },
            { label: "2·4·6·8", value: ladTxt, color: /^2-4 반응/.test(ladTxt) ? "#ff6fae" : /^6-8 반응/.test(ladTxt) ? "#4cd5a0" : "#ffffff", bold: true, tip: NYT_TIP.ladder },
            { label: "시장 활동", value: `거래량 ${CB.xText(act.vol)} / ATR ${CB.xText(act.atr)}`, color: "#ffffff", bold: true, tip: NYT_TIP.act },
            { label: "관찰 기준", value: align, color: / 일치$/.test(align) ? posColor(P(p1)) : "#c9ced6", tip: NYT_TIP.align },
            { label: "매물영역", value: nz ? `${zt} ${zs.count}개 · 영역 ${nz.where}` : zs.count ? `${zt} ${zs.count}개` : `${zt} 없음`, color: "#f5c542", tip: NYT_TIP.zone },
            { label: "가까운 영역", value: nz ? `${f(nz.z.lo)} ~ ${f(nz.z.hi)}` : "—", color: "#ffffff", bold: true, tip: NYT_TIP.near },
          ];
          if (tpOn) {
            const tg = targetAt(k);
            rows.push({ label: "익절 목표", value: tg ? `${f(tg.price)} (${pctText(tg.pct, 2)}) · ${tg.edge}` : "—", color: tg ? tpColor() : "#c9ced6", bold: !!tg, tip: tpTip() });
          }
          const summary = CB.summaryOf({
            now,
            h1: P(p1),
            h4: P(p4),
            gap,
            ladder: ladTxt,
            near: nz && { where: nz.where, price: f(nz.where === "아래" ? nz.z.lo : nz.z.hi) },
            fr: fr.text,
            align: align === "큰 방향 미일치" ? false : null,
          });
          return { rows, summary, now, p1, p4 };
        };
        const drawBoxes = () => {
          if (!(p.zones ?? true)) return boxes.setData([]);
          const k = closedIdx(last.length - 1);
          const zs = zonesAt(k);
          const c = last[k]?.c;
          // 상자는 만들어진 자리에만 (지금 봉까지 늘이지 않음) · 가격 위 = 분홍(막을 자리), 아래 = 초록(받칠 자리)
          boxes.setData(zs.list.map((z, n) => ({ from: zs.from[n], to: zs.to[n], lo: z.lo, hi: z.hi, color: c != null && z.lo > c ? "#ff6fae" : "#4cd5a0", label: "매물영역" })));
        };
        /** 끝난 봉까지의 ✦ ◇ · 화살표. 화살표는 별 바깥에 쌓이게 같은 봉에서는 별을 먼저 */
        const drawMarks = () => {
          const k = closedIdx(last.length - 1);
          const at = (i, o) => ({ i, hi: last[i].h, lo: last[i].l, ...o });
          const out = (p.star ?? true) ? CB.cloudTouch(last, cl.a, cl.b).map((m) => at(m.i, { side: m.side, kind: m.hit ? "star" : "near", color: m.hit ? "#ffd27a" : "#9c9788" })) : [];
          if (p.tick ?? true) lad.forEach((x, i) => x.react && out.push(at(i, { side: x.band === 2 ? 1 : -1, kind: "tick", color: x.band === 2 ? "#ff6fae" : "#4cd5a0" })));
          marks.setData(out.filter((m) => m.i <= k).sort((x, y) => x.i - y.i));
        };
        /** 익절 목표 점선: 마지막 끝난 봉에서 이격이 크면 그다음 봉부터 오른쪽 끝까지 (구름이 움직이는 길은 앞쪽 구름 선이 보여 줌) */
        const drawTarget = () => {
          if (!lv) return;
          const k = closedIdx(last.length - 1);
          const tg = targetAt(k);
          lv.setData(tg ? [{ from: k + 1, price: tg.price, color: tpColor(), label: `익절 목표 ${pctText(tg.pct, 2)}`, dash: true }] : []);
        };
        const paintAhead = () => {
          if (!ahead || !L) return;
          const line = { color: lineOpt.color, width: 1 };
          ahead.setData({ ca: L.ca, cb: L.cb, fa: L.fa, fb: L.fb, n: last.length }, { fill: false, lineA: line, lineB: line });
        };
        return {
          series: [sA, sB].filter(Boolean),
          prims: [ahead, lv, boxes, marks].filter(Boolean),
          // cell.js: 오른쪽 여백 (앞쪽 구름 25칸 + 1)
          rightPad: aheadOn && (p.pad ?? true) ? 26 : 0,
          render(bars, from) {
            last = bars;
            const n = bars.length;
            // 구름 값은 일목균형표(0.64.0)와 같은 ichiLines: 처음 · 봉이 줄었을 때만 전부, 그 밖에는 바뀐 봉부터 (ichiLinesTail)
            const lk = n ? `${bars[0].t}` : "";
            if (!L || !from || lk !== lKey || L.conv.length > n) {
              L = IC.ichiLines(bars);
              lKey = lk;
            } else IC.ichiLinesTail(bars, L, from);
            paintAhead();
            // 표는 끝난 봉으로만 계산하니 진행 중 봉이 움직일 때는 다시 셀 것이 없다 (앞쪽 구름 맨 끝 한 칸만 틱마다 바뀜)
            if (from && n === lastN) return drawTarget();
            lastN = n;
            cl = { a: L.ca, b: L.cb }; // = CB.ichimokuCloud(bars) (기본 길이, 시험으로 확인)
            atr = C.atr(bars, 14);
            rv = ctx.info?.volume ? C.rvol(bars, 20) : null;
            lad = ladOn ? CB.ladderRun(bars, atr) : [];
            frs = CB.fractalRun(bars, atr);
            zoneCache.clear();
            htfCache.clear();
            if (sA) paintLine(sA, bars, cl.a, ctx.time, 0);
            if (sB) paintLine(sB, bars, cl.b, ctx.time, 0);
            drawBoxes();
            drawMarks();
            drawTarget();
          },
          legend(i) {
            const bd = boardAt(i);
            if (!bd) return [{ label: "나뇨띠 지표", value: "봉이 모자라요 (60봉 넘게 필요)", color: inst.color }];
            return [{ label: "나뇨띠 지표", value: `${CB.trendText(bd.now)} · ${bd.summary}`, color: inst.color }];
          },
          // 오른쪽 위 표 (cell.js): {title, rows, summary, foot}
          panel(i) {
            if (!(p.board ?? true)) return null;
            const bd = boardAt(i);
            if (!bd) return null;
            return { title: "나뇨띠 지표", sub: "추정판", rows: bd.rows, summary: bd.summary, foot: "끝난 봉으로 계산 · ✦ 구름 선에 닿음 · ◇ 가까이 옴" };
          },
        };
      },
    },

    // ── 워뇨띠 지표 (0.41.0, 사용자: "보기 쉽게 · 사다리선 · 언제 어떻게 들어가는지 명확히 · 이름은 워뇨띠 지표") ──
    // 계산은 wonyotti.js. 1시간 동안 평소의 2배 넘게 쏠린 끝(끝난 봉)에서 ① 1칸 → 더 불리한 ② ③에 2칸·3칸 (1:2:3)
    // 익절 = 찬 칸 평단 +0.3% · 손절 = ①에서 −1.5% · 2시간이면 정리. 주문은 내지 않는다 (선과 표시만). 1·3·5·15분봉 전용
    // 0.45.0 (사용자: "킨거 하나라도 맞으면 롱이든 숏이든 진입신호로 표시해줘 최종판단은 내가할거니까"): 급변 기준 1·4·24시간 골라 켜기 (하나라도) · 보라 '따라 숏'
    wonyotti: {
      short: "워뇨띠 지표",
      pane: "price",
      noColor: true,
      params: [
        { key: "k", label: "급변 배수", def: W.W_DEF.k, min: 1.2, max: 6, step: 0.1, tip: "최근 1시간(아래에서 켠 기준 시간) 동안 움직인 크기가 '평소 움직임'의 몇 배 넘어야 신호인지\n2 = 평소의 2배 넘게 쏠렸을 때 (기본)\n키우면 더 세게 쏠린 끝만 잡아요 (신호가 줄어요)\n1·4·24시간 기준이 같은 배수를 써요" },
        { key: "w1", label: "급변 기준 1시간", def: true, type: "bool", tip: "최근 1시간 변화가 평소 1시간 움직임(지난 7일, 1시간마다 잰 가운데 값)의 '급변 배수' 넘게\n켜 둔 기준 중 하나라도 맞으면 신호예요 (1시간 바닥 · 하루 범위 끝은 늘 필요)\n셋 다 끄면 1시간으로 봐요" },
        { key: "w4", label: "급변 기준 4시간", def: false, type: "bool", tip: "최근 4시간 변화가 평소 4시간 움직임(지난 7일, 1시간마다 잰 가운데 값)의 '급변 배수' 넘게\n천천히 오래 빠진(오른) 끝도 잡아요\n평소는 1시간봉으로 재요 (코인 무기한선물은 알아서 받아요. 미국 주식은 1시간 차트를 한 번 열어 주세요)" },
        { key: "w24", label: "급변 기준 24시간", def: false, type: "bool", tip: "최근 24시간 변화가 평소 24시간 움직임(지난 30일, 1시간마다 잰 가운데 값)의 '급변 배수' 넘게\n하루 내내 빠진(오른) 끝도 잡아요\n평소는 1시간봉으로 재요 (30일치가 있어야 해요)" },
        { key: "edge", label: "하루 범위 끝 %", def: W.W_DEF.edge, min: 5, max: 50, step: 1, tip: "종가가 최근 24시간 범위의 아래쪽(숏은 위쪽) 몇 % 안이어야 하는지\n20 = 하루 중 가장 싼 쪽 20% 안에서만 롱, 가장 비싼 쪽 20% 안에서만 숏" },
        { key: "gap", label: "사다리 간격 %", def: W.W_DEF.gap, min: 0.1, max: 3, step: 0.05, tip: "① 진입가에서 이만큼 더 불리한 곳에 ② 2칸, 두 배 불리한 곳에 ③ 3칸\n0.4 = 롱이면 ② −0.4% · ③ −0.8% (숏이면 +)\n칸 비율 1:2:3 → ①은 전체의 1/6만" },
        { key: "tp", label: "익절 (평단 + %)", def: W.W_DEF.tp, min: 0.05, max: 3, step: 0.05, tip: "지금까지 찬 칸의 평균 가격(평단)에서 이만큼 이익이면 전부 정리\n칸이 더 찰수록 평단이 좋아져서 익절선도 가까워져요" },
        { key: "sl", label: "손절 %", def: W.W_DEF.sl, min: 0.3, max: 10, step: 0.1, tip: "① 진입가에서 이만큼 불리하면 전부 정리\n손절선 너머에 있는 칸은 안 써요" },
        { key: "hold", label: "시간 정리", def: String(W.W_DEF.hold), type: "select", options: [["1", "1시간"], ["2", "2시간"], ["4", "4시간"]], tip: "신호 봉이 끝나고 이 시간 안에 익절·손절 어느 쪽에도 안 닿으면 그때 종가로 정리\n쏠린 끝의 되돌림은 빨리 나와야 해요. 오래 끌면 생각이 틀린 것" },
        shortsParam,
        { key: "follow", label: "따라 숏 신호", def: true, type: "bool", tip: `급락에 올라타는 숏 (받아 롱과 따로, 보라색 ▼ '따라 숏')\n조건: 1시간 동안 평소의 ${W.F_DEF.k}배 넘게 급락 · 1시간 거래량 평소의 ${W.F_DEF.vol}배 넘게 · 1시간봉 ATR이 평소(30일 가운데 값)의 ${W.F_DEF.calm}배 미만 (조용하다 터짐) · 1시간 바닥\n진입 = 그 봉 종가에 1칸 · 손절 = 최근 1시간 고점 · ${W.F_DEF.hold}시간이면 정리 (사다리 없음)\nATR은 1시간봉으로 재요 (15일치 넘게 필요)\n같은 봉에 받아 롱도 뜨면 둘 다 보여요 (롱 화살표에 '막 터진 급락')` },
        { key: "plan", label: "사다리 선", def: "last", type: "select", options: [["last", "최근 신호만"], ["all", "전부 (지난 신호도)"], ["off", "끄기 (화살표만)"]], tip: "①②③ 칸(흰 선)·익절(점선)·손절(주황 점선)을 그려요\n아직 안 찬 칸은 점선, 찬 칸은 실선\n선은 끝난 봉에서 멈춰요: ○ 익절 · ✕ 손절 · ⏱ 시간 정리\n화살표와 ②③·○✕⏱ 표시는 지난 신호에도 늘 나와요\n따라 숏도 같은 규칙으로 진입(보라)·손절 선을 그려요" },
        detailParam,
      ],
      color: "#f5c542",
      make(ctx, inst) {
        const p = inst.params;
        const lv = new Levels();
        ctx.attach(lv);
        const span = () => TF_SEC[ctx.tf] ?? 60;
        const usable = () => !isDailyTf(ctx.tf) && span() <= 900;
        const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
        const D = W.W_DEF;
        // 급변 기준 창 (켜 둔 것 중 하나라도). 셋 다 꺼져 있으면 1시간으로 본다
        const winsOn = () => [(p.w1 ?? true) && 1, p.w4 && 4, p.w24 && 24].filter(Boolean);
        const opt = () => ({ span: span(), k: num(p.k, D.k), edge: num(p.edge, D.edge), gap: num(p.gap, D.gap), tp: num(p.tp, D.tp), sl: num(p.sl, D.sl), hold: num(p.hold, D.hold), shorts: p.shorts ?? true, wins: winsOn().length ? winsOn() : [1], follow: p.follow ?? true });
        const only1 = (o) => o.wins.length === 1 && o.wins[0] === 1;
        // 4·24시간 '평소'와 따라 숏 ATR은 1시간봉으로 잰다 (무기한선물은 cell이 알아서 받는다). 필요 없으면 안 읽는다
        const needDays = (o) => (o.wins.includes(24) ? 31 : o.follow ? 16 : o.wins.includes(4) ? 8 : 0);
        const h1Of = (o) => (needDays(o) ? ctx.htf("1h") : null);
        /** 1시간봉이 모자라면 안내 글자 (없으면 "") */
        const h1Warn = (o, h1) => {
          const need = needDays(o);
          if (!need) return "";
          if (!h1) return "1시간봉 읽는 중";
          const days = h1.length > 1 ? (h1[h1.length - 1].t - h1[0].t) / 86400 : 0;
          return days < need ? `1시간봉이 ${Math.floor(days)}일치뿐이에요 (${need}일 넘게 필요) — 1시간 차트를 한 번 열어 주세요` : "";
        };
        const NUM = ["①", "②", "③"];
        const TAG = "워)";
        const FOLLOW = "#d77bff"; // 따라 숏 (받아 롱·역숏과 다른 색)
        let last = [];
        let sigs = [];
        let runs = [];
        let fsigs = []; // 따라 숏
        let fruns = [];
        let planned = [];
        let key = "";
        let h1Now = null;
        const nowT = () => (ctx.replaying ? ctx.replayEnd : Date.now() / 1000);
        /** 마감 기준: 맨 끝 봉이 아직 안 끝났으면 그 앞 봉까지만 신호를 찾는다 */
        const closedIdx = (i) => {
          if (i < 0 || !last[i]) return -1;
          if (i < last.length - 1) return i;
          const now = nowT();
          return now != null && last[i].t + span() <= now ? i : i - 1;
        };
        const leftText = (sec) => {
          const m = Math.max(0, Math.round(sec / 60));
          return m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}` : `${m}분`;
        };
        const offText = (price, base) => pctText((price / base - 1) * 100, 2);
        /**
         * 신호 하나의 사다리 선: ①②③ (찬 칸은 실선) · 익절 (칸이 찰 때마다 한 계단씩) · 손절.
         * 진행 중이면 오른쪽 끝까지 가격을 다 적고, 끝난 것은 선이 짧아 글자가 겹치니 ①②③·익절·손절만
         */
        const ladderSegs = (s, r, o) => {
          const f = ctx.fmt;
          const done = !!r.end;
          const to = done ? r.end.k : null;
          const { steps, stop, tpAt } = r.plan;
          const segs = [];
          for (const st of steps) {
            if (!st.ok) continue;
            const filled = st.n <= r.stage;
            segs.push({ from: s.i, to, price: st.price, color: ENTRY, width: st.n === 1 ? 2 : 1, dash: !filled, nudge: true, label: done ? NUM[st.n - 1] : `${NUM[st.n - 1]} ${st.w}칸 ${f(st.price)}${st.n > 1 ? ` (${offText(st.price, s.entry)})` : ""}` });
          }
          r.fills.forEach((a, q) => {
            const lastStep = q === r.fills.length - 1;
            segs.push({ from: a, to: lastStep ? to : r.fills[q + 1], price: tpAt[q], color: tpColor(), dash: true, nudge: true, label: !lastStep ? "" : done ? "익절" : `익절 ${f(tpAt[q])} (평단 +${o.tp}%)` });
          });
          segs.push({ from: s.i, to, price: stop, color: STOP, dash: true, nudge: true, label: done ? "손절" : `손절 ${f(stop)} (${offText(stop, s.entry)})` });
          return segs;
        };
        /** 따라 숏 선: 진입(보라, 1칸) · 손절(최근 1시간 고점). 끝난 것은 짧게 */
        const followSegs = (s, r) => {
          const f = ctx.fmt;
          const to = r.end ? r.end.k : null;
          return [
            { from: s.i, to, price: s.entry, color: FOLLOW, width: 2, nudge: true, label: r.end ? "따라 숏" : `따라 숏 1칸 ${f(s.entry)}` },
            { from: s.i, to, price: s.stop, color: STOP, dash: true, nudge: true, label: r.end ? "손절" : `손절 ${f(s.stop)} (${offText(s.stop, s.entry)})` },
          ];
        };
        const runAt = (s, i) => (i >= last.length - 1 ? runs[sigs.indexOf(s)] : W.runLadder(last, s, opt(), i, closedIdx(i)));
        const fRunAt = (s, i) => (i >= last.length - 1 ? fruns[fsigs.indexOf(s)] : W.runFollow(last, s, { span: span() }, i, closedIdx(i)));
        const statOf = (i) => {
          const st = W.ladderStats(runs, i);
          return st.n ? ` · 지난 ${st.n}번: 이김 ${st.w} (${Math.round((st.w / st.n) * 100)}%) · 짐 ${st.l} · 평균 ${pctText(st.avg, 2)}${st.n < 20 ? " (표본 적음)" : ""}` : "";
        };
        const fStatOf = (i) => {
          const st = W.ladderStats(fruns, i);
          return st.n ? `지난 ${st.n}번: 이김 ${st.w} · 짐 ${st.l} · 평균 ${pctText(st.avg, 2)}${st.n < 20 ? " (표본 적음)" : ""}` : "지난 신호 없음";
        };
        /** 신호가 맞은 창 글자: "1시간 −1.20% (평소의 2.3배) · 4시간 …" */
        const hitsText = (s) => s.hits.map((h) => `${h.w}시간 ${pctText(h.ch, 2)} (평소의 ${h.x.toFixed(1)}배)`).join(" · ");
        // 거래량 평소의 몇 배 (0.42.0, 사용자: "지표 규칙에는 넣지 말고 그냥 거래량 평소의 x배") — 보여 주기만
        const volTxt = (i) => {
          const x = i >= 0 ? W.volumeX(last, i) : null;
          return x == null ? "" : ` · 거래량 평소의 ${x.toFixed(1)}배`;
        };
        return {
          series: [],
          prims: [lv],
          tag: `${TAG} 급변 끝`,
          signals: () => planned,
          render(bars) {
            last = bars;
            if (!usable() || bars.length < 2) {
              sigs = [];
              runs = [];
              fsigs = [];
              fruns = [];
              planned = [];
              key = "";
              ctx.setMarkers(inst.uid, []);
              return lv.setData([]);
            }
            const o = opt();
            const n = bars.length;
            const ck = closedIdx(n - 1);
            const h1 = h1Of(o);
            h1Now = h1;
            // 신호는 끝난 봉이 늘 때(또는 1시간봉을 새로 읽었을 때)만 다시 찾는다 (진행 중 봉이 움직일 때는 진행만 다시 본다)
            const k2 = `${n}|${bars[0].t}|${ck}|${bars[ck]?.t}|${h1 ? `${h1.length}|${h1[0]?.t}|${h1[h1.length - 1]?.t}` : "-"}`;
            if (k2 !== key) {
              key = k2;
              const from = Math.max(0, n - LIM);
              sigs = W.findSpikes(bars, { ...o, h1, upto: ck, from });
              runs = sigs.map(() => null);
              fsigs = o.follow ? W.findFollowShorts(bars, { span: o.span, h1, upto: ck, from }) : [];
              fruns = fsigs.map(() => null);
            }
            for (let k = 0; k < sigs.length; k++) if (!runs[k]?.end) runs[k] = W.runLadder(bars, sigs[k], o, n - 1, ck);
            for (let k = 0; k < fsigs.length; k++) if (!fruns[k]?.end) fruns[k] = W.runFollow(bars, fsigs[k], { span: o.span }, n - 1, ck);
            // 자동 멈춤·📝 주문선 = ① 1칸 진입 · 손절 · 1칸일 때 익절 (②③은 손으로). 따라 숏은 진입·손절만.
            // 같은 봉에 둘 다면 받아 롱이 뒤에 있어야 📝이 사다리 ①을 고른다 (cell.guideSignalsOn은 뒤에서부터 찾는다)
            planned = [
              ...fsigs.map((s) => ({ i: s.i, short: true, entry: s.entry, stop: s.stop, targets: [] })),
              ...sigs.map((s, k) => ({ i: s.i, short: s.short, entry: s.entry, stop: runs[k].plan.stop, targets: [{ label: "익절", price: runs[k].plan.tpAt[0] }] })),
            ];
            const fBars = new Set(fsigs.map((s) => s.i));
            const marks = [];
            sigs.forEach((s, k) => {
              const r = runs[k];
              const long = !s.short;
              const win = only1(o) ? "" : ` ${s.hits.map((h) => h.w).join("·")}h`;
              marks.push(mark(ctx, bars, s.i, long, `${long ? "롱 ①" : "숏 ①"}${win}${s.add ? " 추가" : ""}${long && fBars.has(s.i) ? " 막 터진 급락" : ""}`));
              r.fills.slice(1).forEach((j, q) => marks.push({ time: ctx.time(bars[j].t), position: long ? "belowBar" : "aboveBar", shape: "circle", size: 0.5, color: long ? upColor() : downColor(), text: NUM[q + 1] }));
              if (r.end) {
                const e = r.end;
                const good = e.full > 0;
                marks.push({ time: ctx.time(bars[e.k].t), position: long === good ? "aboveBar" : "belowBar", shape: "circle", size: 0.5, color: e.kind === "sl" ? STOP : good ? tpColor() : MUTE, text: e.kind === "tp" ? "○" : e.kind === "sl" ? "✕" : "⏱" });
              }
            });
            fsigs.forEach((s, k) => {
              const r = fruns[k];
              marks.push(mark(ctx, bars, s.i, false, "따라 숏", FOLLOW));
              if (r?.end) {
                const e = r.end;
                const good = e.full > 0;
                marks.push({ time: ctx.time(bars[e.k].t), position: good ? "belowBar" : "aboveBar", shape: "circle", size: 0.5, color: e.kind === "sl" ? STOP : good ? tpColor() : MUTE, text: e.kind === "sl" ? "✕" : "⏱" });
              }
            });
            ctx.setMarkers(inst.uid, marks);
            const show = p.plan === "off" ? 0 : p.plan === "all" ? sigs.length : 1;
            const segs = [];
            for (let k = Math.max(0, sigs.length - show); k < sigs.length; k++) segs.push(...ladderSegs(sigs[k], runs[k], o));
            const fshow = p.plan === "off" ? 0 : p.plan === "all" ? fsigs.length : 1;
            for (let k = Math.max(0, fsigs.length - fshow); k < fsigs.length; k++) segs.push(...followSegs(fsigs[k], fruns[k]));
            lv.setData(segs);
          },
          legend(i) {
            if (!usable()) return [{ badge: "rest", label: `${TAG} 쉼`, value: "1·3·5·15분봉에서 써요 (1시간 동안 급하게 쏠린 끝을 봐요)" }];
            if (!last[i]) return [{ label: "워뇨띠 지표", value: "—", color: MUTE }];
            const o = opt();
            const f = ctx.fmt;
            const k = closedIdx(i);
            const s = lastOf(sigs.filter((x) => x.i <= k));
            const fs = o.follow ? lastOf(fsigs.filter((x) => x.i <= k)) : null;
            const stat = statOf(i);
            const rrs = W.ladderRR(o);
            const rrOne = (x) => `${x.n}칸 ${x.rr.toFixed(2)} (본전 승률 ${Math.round(x.need * 100)}%)`;
            const warn = h1Warn(o, h1Now);
            const allOff = !winsOn().length;
            const winTxt = only1(o) ? "1시간" : `${o.wins.join("·")}시간 중 하나라도`;
            const F = W.F_DEF;
            const items = [
              { label: "신호 조건", value: `${winTxt} 움직임 평소의 ${o.k}배 넘게 · 1시간 ${o.shorts ? "바닥(숏은 꼭대기)" : "바닥"} · 하루 범위 끝 ${o.edge}% 안${allOff ? " (급변 기준이 다 꺼져 있어 1시간으로 봐요)" : ""}`, color: inst.color },
              { label: "사다리", value: `1:2:3 · ② ${o.gap}% · ③ ${o.gap * 2}% 더 불리한 곳 · 익절 평단 +${o.tp}% · 손절 ${o.sl}% · ${o.hold}시간이면 정리`, color: "#c9ced6" },
              { label: "손익비", value: `${rrs.length > 1 ? `${rrOne(rrs[0])} → ${rrOne(rrs[rrs.length - 1])}` : rrOne(rrs[0])} · 수수료 빼기 전`, color: "#c9ced6" },
            ];
            if (o.follow) items.push({ label: "따라 숏", value: `1시간 평소의 ${F.k}배 넘게 급락 · 거래량 평소의 ${F.vol}배 넘게 · 1시간봉 ATR 평소의 ${F.calm}배 미만 · 1시간 바닥 → 1칸 · 손절 최근 1시간 고점 · ${F.hold}시간이면 정리 · ${fStatOf(i)}`, color: FOLLOW });
            if (warn) items.push({ label: "1시간봉", value: warn, color: STOP });
            let v = null;
            let fEnd = null;
            if (fs) {
              items.push({ br: true }, { label: `따라 숏 ${i - fs.i}봉 전`, value: `1시간 ${pctText(fs.ch, 2)} (평소의 ${fs.x.toFixed(1)}배) · 거래량 평소의 ${fs.vx.toFixed(1)}배 · ATR 평소의 ${fs.ar.toFixed(2)}배 · 손절 ${f(fs.stop)} (${offText(fs.stop, fs.entry)})`, color: FOLLOW });
              // 딱지: 따라 숏이 받아 롱보다 새로우면 (같은 봉 포함) 따라 숏을 먼저 말한다
              if (!s || fs.i >= s.i) {
                const fr = fRunAt(fs, i);
                const both = s && s.i === fs.i && !s.short ? " · 같은 봉에 ▲ 받아 롱 ①도 떴어요 (막 터진 급락)" : "";
                if (fr && !fr.end) {
                  if (i - fs.i <= 1) v = { kind: "short", text: "▼ 따라 숏 1칸 진입", why: `지금 ${f(fs.entry)} 근처에 1칸 · 손절 ${f(fs.stop)} (${offText(fs.stop, fs.entry)}) · ${F.hold}시간이면 정리 · 거래량 평소의 ${fs.vx.toFixed(1)}배${both}` };
                  else v = { kind: "short", text: "▼ 따라 숏 들고 있음", why: `진입 ${f(fs.entry)} · 손절 ${f(fs.stop)} · ${leftText(fr.left)} 남음${both}` };
                } else if (fr?.end && i - fr.end.k <= FRESH) {
                  // 끝난 따라 숏보다 아직 진행 중인 사다리를 먼저 말한다 (아래에서 v가 비었을 때만 씀)
                  fEnd = { kind: "rest", text: fr.end.kind === "sl" ? "✕ 따라 숏 손절로 끝" : "⏱ 따라 숏 시간 정리로 끝", why: `진입 대비 ${pctText(fr.end.ret, 2)} · 다음 쏠림 기다리기` };
                }
              }
            }
            if (s) {
              const r = runAt(s, i);
              const long = !s.short;
              const arrow = long ? "▲ 롱" : "▼ 숏";
              const act = long ? "사기" : "팔기";
              if (s.x != null) items.push({ br: true }, { label: `최근 신호 ${i - s.i}봉 전${s.add ? " · 추가 자리" : ""}`, value: `${hitsText(s)}${volTxt(s.i)}`, color: long ? upColor() : downColor() });
              if (v) {
                // 따라 숏이 진행 중이면 그쪽 딱지
              } else if (r && !r.end) {
                const next = r.plan.steps.filter((st) => st.ok && st.n > r.stage);
                const nextTxt = next.map((st) => `${NUM[st.n - 1]} ${f(st.price)}에 ${st.w}칸`).join(" · ");
                const endT = last[s.i].t + span() + o.hold * 3600;
                const at = i >= last.length - 1 ? (nowT() ?? last[i].t + span()) : last[i].t + span();
                if (r.stage === 1 && i - s.i <= 1) v = { kind: long ? "long" : "short", text: `${arrow} ① 1칸 진입`, why: `지금 ${f(s.entry)} 근처에 1칸만 · ${nextTxt} 더 ${act} · 익절 ${f(r.tp)} · 손절 ${f(r.plan.stop)}${volTxt(s.i)}` };
                else v = { kind: long ? "long" : "short", text: `${arrow} ${r.stage}칸 들고 있음`, why: `평단 ${f(r.avg)} → 익절 ${f(r.tp)} · 손절 ${f(r.plan.stop)}${nextTxt ? ` · 다음 ${nextTxt}` : ""} · ${leftText(endT - at)} 남음` };
              } else if (!fEnd && r?.end && i - r.end.k <= FRESH) {
                const e = r.end;
                v = { kind: "rest", text: e.kind === "tp" ? "○ 익절로 끝" : e.kind === "sl" ? "✕ 손절로 끝" : "⏱ 시간 정리로 끝", why: `${r.stage}칸 · 평단 대비 ${pctText(e.ret, 2)} · 계획 전체로는 ${pctText(e.full, 2)} · 다음 쏠림 기다리기` };
              }
            }
            if (!v && fEnd) v = fEnd;
            if (!v) {
              const g = W.spikeCheck(last, k, { ...o, h1: h1Now });
              const yes = (b) => (b ? "✓" : "✗");
              const tail = `${volTxt(k)}${warn ? ` · ${warn}` : ""}`;
              if (!g || g.x == null) v = { kind: "rest", why: `기다리는 중 · 평소 움직임을 재려면 하루치 넘는 봉이 필요해요${warn ? ` · ${warn}` : ""}` };
              else if (g.short && !o.shorts) v = { kind: "rest", why: `기다리는 중 · ${g.w}시간 ${pctText(g.ch, 2)} 올랐어요 (롱은 급하게 내린 끝에서만)${tail}` };
              else {
                const sh = g.short;
                // 켜 둔 창마다: 변화(평소의 몇 배) ✓✗ — ✓ = 이 쪽으로 급변 배수를 넘었다
                const wTxt = g.wins
                  .map((x) => `${x.w}시간 ${x.ch == null ? "—" : pctText(x.ch, 1)}${x.x == null ? "(평소 못 잼)" : `(평소 ${x.x.toFixed(1)}배)`} ${yes(x.x != null && x.x >= o.k && (sh ? x.ch > 0 : x.ch < 0))}`)
                  .join(" · ");
                v = { kind: "rest", why: `기다리는 중 · ${sh ? "▼ 숏" : "▲ 롱"} 조건: ${wTxt} · 1시간 ${sh ? "꼭대기" : "바닥"} ${yes(g.edge1)} · 하루 ${sh ? "위" : "아래"}쪽 ${yes(g.edge24)}${tail}` };
              }
            }
            return withBadge(p, TAG, v, items, stat);
          },
        };
      },
    },

    // ── 완브로 인생풀롱 지표 (0.56.0, 사용자: "완브로 인생풀롱 지표(RSI)" · "영상 방식으로 만들고") ──
    // 계산은 wanbro.js. 아래 창 = 주봉(굵게)·일봉·4시간봉(얇게) RSI 마감값 계단 + 진행 중 값 점선 + 신호등 배경 + 주봉 다이버 선.
    // 가격 창 = 주봉 상다·하다 · 빵덩어리 · 인생 풀롱 · 풀 TP 표시, 200일선(20주선), 4H 저점 후보 선. 표는 오른쪽 위. 주문은 내지 않는다
    wanbro: {
      short: "완브로 인생풀롱",
      pane: "sub",
      noColor: true,
      params: [
        { key: "len", label: "RSI 길이", def: WB.WB_DEF.len, min: 2, max: 100, tip: "종가 기준 Wilder RSI (트레이딩뷰 기본 RSI와 같아요)" },
        { key: "os", label: "과매도", def: WB.WB_DEF.os, min: 5, max: 50, tip: "일봉·4시간봉 RSI가 이 값 이하면 과매도 (신호등 초록·노랑·빨강)" },
        { key: "ob", label: "과매수", def: WB.WB_DEF.ob, min: 50, max: 95, tip: "마감 주봉 RSI가 이 값 이상이면 풀 TP(익절) 구간\n빵덩어리를 찾을 때 '60일 동안 이 값을 못 넘음'에도 써요" },
        { key: "bread", label: "빵덩어리 (일봉 RSI)", def: WB.WB_DEF.bread, min: 60, max: 95, tip: "60일 넘게 일봉 RSI가 과매수를 못 넘다가 처음 이 값까지 간 날 = 빵덩어리\n(오래 눌린 뒤 힘 있게 뒤집힘 → 상승 전환 확인)" },
        { key: "left", label: "다이버 꼭짓점 왼쪽 봉", def: WB.WB_DEF.left, min: 1, max: 20 },
        { key: "right", label: "다이버 꼭짓점 오른쪽 봉", def: WB.WB_DEF.right, min: 1, max: 20, tip: "오른쪽에 이만큼 봉이 끝나야 꼭짓점이 확정돼요 (주봉 5 = 바닥 주에서 5주 뒤)" },
        { key: "maxBars", label: "앞 꼭짓점과 최대 봉", def: WB.WB_DEF.maxBars, min: 10, max: 200 },
        { key: "star", label: "200일선 근처 ±%", def: WB.WB_DEF.star, min: 0.5, max: 20, step: 0.5, tip: "일봉 종가가 200일선에서 이 % 안이면 ★" },
        { key: "d200", label: "가격 차트에 200일선", def: true, type: "bool", tip: "일봉 200일 단순이평 (마감된 일봉 값, 흰 선)\n캔들 크기를 줄이지 않게 화면 맞춤에서는 빼요 — 멀면 안 보일 수 있어요" },
        { key: "w20", label: "가격 차트에 20주선", def: false, type: "bool", tip: "주봉 20 단순이평 (마감된 주봉 값, 노란 점선)" },
        { key: "marks", label: "가격 차트에 표시", def: true, type: "bool", tip: "▲ 주봉 상다 · ▼ 주봉 하다 (확정된 봉)\n● 빵덩어리 · ▲ 인생 풀롱 (프레임 첫 번, ★ = 200일선 근처) · ● 풀롱(또)\n● 빵 전 30 · ● 함정 · ● 풀 TP" },
        { key: "lows", label: "4H 저점 후보 선", def: true, type: "bool", tip: "노란 선 = 아직 안 깨진 4H 저점 후보 · 회색 점선 = 깨진 것 (최근 5개)\n일봉 이하 차트에서만" },
        { key: "board", label: "오른쪽 위 표", def: true, type: "bool", tip: "신호등 · 주봉 프레임 · 빵덩어리 · RSI · 주봉 이평 · 4H 저점 · 200일선 · 풀 TP\n표 제목을 누르면 접혀요" },
        detailParam,
      ],
      color: "#b18cff",
      make(ctx, inst) {
        const p = inst.params;
        const D0 = WB.WB_DEF;
        const num = (v, d) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
        const int = (v, d) => Math.max(1, Math.round(num(v, d)));
        const o0 = { ...D0, len: Math.max(2, int(p.len, D0.len)), os: num(p.os, D0.os), ob: num(p.ob, D0.ob), bread: num(p.bread, D0.bread), left: int(p.left, D0.left), right: int(p.right, D0.right), maxBars: int(p.maxBars, D0.maxBars), star: num(p.star, D0.star) };
        const SP = { W: TF_SEC["1W"], D: TF_SEC["1D"], H: TF_SEC["4h"] };
        const TAG = "완)";
        const chartSec = () => TF_SEC[ctx.tf] ?? 60;
        const usable = () => chartSec() <= SP.W; // 월봉·년봉은 안 씀
        const use4h = () => chartSec() <= SP.D;
        const showLine = (k) => chartSec() <= SP[k];
        const fmtR = { type: "price", precision: 2, minMove: 0.01 };
        const quiet = { lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false };
        const pane = ctx.newPane();
        // 주봉 선을 먼저 만든다: 기준선·배경·혹은 늘 값이 있는 주봉 선에 붙인다 (주봉 차트에서는 일봉 선이 비어 있다)
        const sW = ctx.addLine(pane, { color: WBC.w, lineWidth: 3, priceFormat: fmtR, title: "주", priceLineVisible: false });
        const sD = ctx.addLine(pane, { color: WBC.d, lineWidth: 2, priceFormat: fmtR, title: "일", priceLineVisible: false });
        const sH = ctx.addLine(pane, { color: hexA(WBC.h, 0.85), lineWidth: 1, priceFormat: fmtR, ...quiet });
        const sWf = ctx.addLine(pane, { color: WBC.w, lineWidth: 2, lineStyle: 1, priceFormat: fmtR, ...quiet });
        const sDf = ctx.addLine(pane, { color: WBC.d, lineWidth: 1, lineStyle: 1, priceFormat: fmtR, ...quiet });
        const level = (price, color, style) => sW.createPriceLine({ price, color, lineStyle: style, lineWidth: 1, axisLabelVisible: false });
        level(o0.ob, hexA(WBC.ob, 0.7), 2);
        level(o0.os, hexA(WBC.os, 0.7), 2);
        level(o0.bread, hexA(WBC.bread, 0.95), 2);
        level(50, "rgba(160,166,174,0.25)", 3);
        const bg = new Bands();
        const humpHi = new BandFill(hexA(WBC.ob, 0.35));
        const humpLo = new BandFill(hexA(WBC.os, 0.35));
        const divSegs = new Segments();
        for (const x of [bg, humpHi, humpLo, divSegs]) sW.attachPrimitive?.(x);
        const lv = new Levels();
        ctx.attach(lv);
        const s200 = (p.d200 ?? true) ? ctx.addLine(0, { color: "#e8eaed", lineWidth: 2, title: "200일", lastValueVisible: true, priceLineVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null }) : null;
        const s20w = p.w20 ? ctx.addLine(0, { color: "#ffb020", lineWidth: 2, lineStyle: 2, title: "20주", lastValueVisible: true, priceLineVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null }) : null;

        let last = [];
        let m = null;
        let mKey = "";
        let vKey = "";
        let per = null; // 차트 봉마다 {w, d, h, kind}
        let lows = [];
        let planned = [];
        let status = "";
        const nowT = () => (ctx.replaying ? ctx.replayEnd : Date.now() / 1000);
        /** 차트 봉 i가 끝나는 때 (다음 봉 시작이 더 이르면 그때 — 빈 곳에서 미래를 안 보게) */
        const endOf = (i) => {
          let e = last[i].t + chartSec();
          const nx = last[i + 1];
          if (nx && nx.t < e) e = nx.t;
          return e;
        };
        /** 차트 봉 i 자리의 '지금' = 그 봉이 끝난 때 (맨 끝 봉은 지금 시각까지) */
        const cutOf = (i) => {
          const e = endOf(i);
          const n = nowT();
          return n != null && n < e ? n : e;
        };
        /** 시각 T에 끝난 것이 처음 보이는 차트 봉 (차트 밖이면 −1) */
        const barAt = (T) => {
          if (!last.length || T <= last[0].t) return -1;
          let lo = 0;
          let hi = last.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (endOf(mid) >= T) hi = mid;
            else lo = mid + 1;
          }
          return lo < last.length ? lo : -1;
        };
        const srcOf = (tf) => (tf === ctx.tf ? last : ctx.htf(tf));
        const ymd = (t) => new Date(t * 1000).toISOString().slice(0, 10);
        const r1 = (v) => (v == null ? "—" : v.toFixed(1));
        const clear = () => {
          for (const s of [sW, sD, sH, sWf, sDf, s200, s20w]) s?.setData([]);
          bg.setTimeBands([]);
          humpHi.setData([]);
          humpLo.setData([]);
          divSegs.setData([]);
          lv.setData([]);
          ctx.setMarkers(inst.uid, []);
          planned = [];
          per = null;
          vKey = "";
        };
        const setVals = (s, show, vals) => (show ? paintLine(s, last, vals, ctx.time, 0) : s.setData([]));

        /** 끝난 봉 수가 바뀌었을 때만: 봉마다 신호등, 선, 배경, 표시 */
        const recompute = (o, cl) => {
          const n = last.length;
          per = { w: new Int32Array(n), d: new Int32Array(n), h: new Int32Array(n), kind: new Array(n) };
          const vW = new Array(n).fill(null);
          const vD = new Array(n).fill(null);
          const vH = new Array(n).fill(null);
          const v200 = new Array(n).fill(null);
          const v20 = new Array(n).fill(null);
          for (let i = 0; i < n; i++) {
            const c = WB.closedAt(m, cutOf(i));
            per.w[i] = c.w;
            per.d[i] = c.d;
            per.h[i] = c.h;
            per.kind[i] = WB.lightAt(m, c.w, c.d, c.h).kind;
            if (c.w >= 0) {
              vW[i] = m.Wr[c.w];
              v20[i] = m.w20[c.w];
            }
            if (c.d >= 0) {
              vD[i] = m.Dr[c.d];
              v200[i] = m.d200[c.d];
            }
            if (c.h >= 0 && m.Hr) vH[i] = m.Hr[c.h];
          }
          setVals(sW, showLine("W"), vW);
          setVals(sD, showLine("D"), vD);
          setVals(sH, showLine("H") && !!m.Hr, vH);
          if (s200) paintLine(s200, last, v200, ctx.time, 0);
          if (s20w) paintLine(s20w, last, v20, ctx.time, 0);
          // 혹: 기본 선(일봉 이하 차트 = 일봉, 주봉 차트 = 주봉)이 70 위·30 아래로 나간 만큼 칠하기
          const prim = showLine("D") ? vD : vW;
          humpHi.setData(prim.map((v) => (v == null ? null : { up: Math.max(v, o.ob), dn: o.ob })));
          humpLo.setData(prim.map((v) => (v == null ? null : { up: o.os, dn: Math.min(v, o.os) })));
          // 배경: 풀 TP(마감 주봉 RSI ≥ 70) 위에 신호등
          const bands = [];
          const runs = (keyOf, colorOf) => {
            let s = 0;
            let k = null;
            for (let i = 0; i <= n; i++) {
              const x = i < n ? keyOf(i) : null;
              if (x === k) continue;
              if (k != null) bands.push({ from: s, to: i - 1, color: colorOf(k) });
              k = x;
              s = i;
            }
          };
          runs((i) => (per.w[i] >= 0 && m.Wr[per.w[i]] >= o.ob ? "tp" : null), () => hexA(WBC.tp, 0.1));
          runs((i) => (WB_BG.has(per.kind[i]) ? per.kind[i] : null), (k) => hexA(WBC[k], 0.16));
          bg.setTimeBands(bands);
          bg.setPriceBands([
            { lo: o.ob, hi: 100, color: hexA(WBC.ob, 0.06) },
            { lo: 0, hi: o.os, color: hexA(WBC.os, 0.06) },
          ]);
          // 주봉 다이버 선 (주봉 RSI 선 위, 확정된 것만)
          const segs = [];
          if (showLine("W")) {
            for (const f of m.frames) {
              if (f.conf > cl.w) break;
              const ia = barAt(m.W[f.a].t + SP.W);
              const ib = barAt(m.W[f.b].t + SP.W);
              if (ia < 0 || ib < 0) continue;
              const bull = f.kind === "bull";
              segs.push({ a: ia, pa: m.Wr[f.a], b: ib, pb: m.Wr[f.b], color: bull ? upColor() : downColor(), label: bull ? "주봉 상다" : "주봉 하다", above: !bull });
            }
          }
          divSegs.setData(segs);
          // 가격 차트 표시
          const marks = [];
          const at = (T) => barAt(T);
          const put = (i, x) => i >= 0 && marks.push({ time: ctx.time(last[i].t), ...x });
          const evs = WB.dailyEvents(m, cl.d);
          planned = [];
          if (p.marks ?? true) {
            for (const f of m.frames) {
              if (f.conf > cl.w) break;
              const bull = f.kind === "bull";
              put(at(m.W[f.conf].t + SP.W), { position: bull ? "belowBar" : "aboveBar", shape: bull ? "arrowUp" : "arrowDown", color: bull ? upColor() : downColor(), text: bull ? "주봉 상다" : "주봉 하다" });
            }
            for (const k of m.bread) {
              if (k > cl.d) break;
              put(at(m.D[k].t + SP.D), { position: "aboveBar", shape: "circle", size: 0.6, color: WBC.bread, text: "빵덩어리" });
            }
            for (const w of WB.tpWeeks(m, cl.w)) put(at(m.W[w].t + SP.W), { position: "aboveBar", shape: "circle", size: 0.6, color: WBC.tp, text: "풀 TP" });
          }
          for (const e of evs) {
            const i = at(m.D[e.d].t + SP.D);
            if (i < 0) continue;
            if (e.kind === "green" || e.kind === "pre") planned.push({ i, short: false, kind: e.kind });
            if (!(p.marks ?? true)) continue;
            if (e.kind === "green" && e.first) put(i, { position: "belowBar", shape: "arrowUp", color: WBC.green, text: `인생 풀롱${e.star ? " ★" : ""}` });
            else if (e.kind === "green") put(i, { position: "belowBar", shape: "circle", size: 0.6, color: WBC.green, text: "풀롱(또)" });
            else if (e.kind === "pre") put(i, { position: "belowBar", shape: "circle", size: 0.6, color: WBC.pre, text: "빵 전 30" });
            else put(i, { position: "belowBar", shape: "circle", size: 0.6, color: WBC.red, text: "함정" });
          }
          marks.sort((a, b) => a.time - b.time);
          ctx.setMarkers(inst.uid, marks);
          // 4H 저점 후보 선
          lows = use4h() && m.H ? WB.frameLows(m, cl.h) : [];
          const segL = [];
          if ((p.lows ?? true) && lows.length) {
            const broken = lows.filter((x) => x.broken >= 0).slice(-5);
            const keep = new Set([...lows.filter((x) => x.broken < 0), ...broken]);
            const lastBroken = broken[broken.length - 1];
            for (const x of lows) {
              if (!keep.has(x)) continue;
              let from = at(m.H[x.e].t + SP.H);
              const to = x.broken >= 0 ? at(m.H[x.broken].t + SP.H) : null;
              if (to === -1) continue;
              if (from < 0) from = 0;
              const live = x.broken < 0;
              segL.push({ from, to, price: x.price, color: live ? "#f5c542" : MUTE, width: live ? 2 : 1, dash: !live, nudge: true, label: live ? `4H 저점 후보 ${ctx.fmt(x.price)}` : x === lastBroken ? "4H 저점 깨짐" : "" });
            }
          }
          lv.setData(segL);
        };

        /** 진행 중 주봉·일봉 RSI (지금 가격으로 잰 값): 마지막으로 끝난 값 자리에서 점선으로 이어 오른쪽 끝까지 (신호에는 안 씀) */
        const forming = (o, cl) => {
          const price = last[last.length - 1]?.c;
          const one = (s, show, bars, r, idx, span) => {
            if (!show || idx < 0) return s.setData([]);
            const fv = WB.formingRsi(bars, idx + 1, price, o.len);
            if (fv == null) return s.setData([]);
            const i0 = barAt(bars[idx].t + span);
            if (i0 >= last.length - 1) return s.setData([]);
            const data = [];
            if (i0 >= 0 && r[idx] != null) data.push({ time: ctx.time(last[i0].t), value: r[idx] });
            for (let i = Math.max(0, i0 + 1); i < last.length; i++) data.push({ time: ctx.time(last[i].t), value: fv });
            s.setData(data);
          };
          one(sWf, showLine("W"), m.W, m.Wr, cl.w, SP.W);
          one(sDf, showLine("D"), m.D, m.Dr, cl.d, SP.D);
        };

        /** i번 차트 봉 자리의 상태 (마우스로 옛 봉을 가리키면 그때 — 미래 안 봄) */
        const stateAt = (i) => {
          const c = per && i < per.w.length ? { w: per.w[i], d: per.d[i], h: per.h[i] } : WB.closedAt(m, cutOf(i));
          const L = WB.lightAt(m, c.w, c.d, c.h);
          const fl = lows.filter((x) => x.e <= c.h);
          const lw = fl[fl.length - 1] ?? null;
          return {
            c,
            L,
            ma: WB.weeklyMa(m, c.w),
            gap: WB.d200Gap(m, c.d),
            strong: WB.strongAt(m, c.w, c.d),
            gray: L.kind === "red" && c.h >= 0 && WB.grayAt(m, c.h),
            low: lw && { price: lw.price, broken: lw.broken >= 0 && lw.broken <= c.h, at: m.H[lw.e].t },
          };
        };
        const isLast = (i) => i >= last.length - 1;
        /** 진행 중 값 (맨 끝 봉에서만, 리플레이도 그 시각 가격으로) */
        const formNow = (bars, r, idx, o) => (idx >= 0 ? WB.formingRsi(bars, idx + 1, last[last.length - 1]?.c, o.len) : null);
        const frameText = (f, w) => {
          if (!f) return "없음 (불러온 주봉에 다이버가 없어요)";
          const weeks = Math.max(0, w - f.b);
          return `${f.kind === "bull" ? "상승 · 상다 바닥" : "하락 · 하다 꼭대기"} ${ymd(m.W[f.b].t)} 주 (${weeks}주 전)`;
        };
        const whyOf = (st, o) => {
          const { L } = st;
          const dr = r1(L.dr);
          const tail = [];
          if (L.frame?.kind === "bull" && st.ma?.kind === "down") tail.push("⚠ 주봉 이평은 아래 (20·50주선 · RSI 50)");
          if (st.strong) tail.push("함정2: 추세 강함 · 숏 금지");
          if (L.wr != null && L.wr >= o.ob) tail.push(`풀 TP 구간 (주봉 RSI ${r1(L.wr)})`);
          const base = {
            green: `상승 프레임 + 빵덩어리 뒤 + 일봉 RSI ${dr} ≤ ${o.os}${L.star ? " · ★ 200일선 근처" : ""} · 손절 규칙 없음`,
            pre: `상승 프레임인데 빵덩어리(일봉 RSI ${o.bread})가 아직 · 일봉 RSI ${dr}`,
            yellow: `상승 프레임 · 4시간봉 RSI ${r1(L.hr)} ≤ ${o.os} · 일봉 ${dr}`,
            red: `하락 프레임에서 일봉 RSI ${dr} ≤ ${o.os} → 더 빠질 수 있어요${st.gray ? " · 4H 상다도 있어요 (짧은 반등만)" : ""}`,
            gray: `하락 프레임 · 4시간봉 상승 다이버 → 1~2% 짧은 반등만`,
            wait: `상승 프레임 · 일봉 RSI ${dr} (${o.os}까지 기다리기)`,
            rest: `하락 프레임 · 일봉 RSI ${dr} · 주봉 상다가 나올 때까지 롱 쉼`,
            none: "불러온 주봉에서 다이버를 못 찾았어요",
            short: "주봉·일봉이 모자라요 (주봉 20개 넘게 필요)",
          }[L.kind];
          return [base, ...tail].join(" · ");
        };
        const breadText = (st, o) => {
          const f = st.L.frame;
          if (f?.kind !== "bull") return f ? "— (하락 프레임)" : "—";
          if (st.L.bread < 0) return `아직 (바닥 주 뒤 일봉 RSI ${o.bread} 없음)`;
          return `${ymd(m.D[st.L.bread].t)} · RSI ${r1(m.Dr[st.L.bread])}`;
        };
        const maText = (ma) => (!ma ? "—" : ma.kind === "up" ? "20·50주선 위 · RSI 50 위" : ma.kind === "down" ? "20·50주선 아래 · RSI 50 아래" : `20주선 ${ma.a20 ? "위" : "아래"} · 50주선 ${ma.a50 ? "위" : "아래"} · RSI 50 ${ma.r50 ? "위" : "아래"}`);
        const rsiText = (st, i, o) => {
          const L = st.L;
          const live = isLast(i);
          const wf = live ? formNow(m.W, m.Wr, st.c.w, o) : null;
          const df = live && showLine("D") ? formNow(m.D, m.Dr, st.c.d, o) : null;
          const h = m.Hr ? r1(L.hr) : "—";
          return `주 ${r1(L.wr)}${wf != null ? ` (진행 ${r1(wf)})` : ""} · 일 ${r1(L.dr)}${df != null ? ` (진행 ${r1(df)})` : ""} · 4H ${h}`;
        };
        const lowText = (st) => (!use4h() ? "일봉 이하 차트에서" : !st.low ? "없음" : st.low.broken ? `${ctx.fmt(st.low.price)} 깨짐 → 일봉 30 기다리기` : `${ctx.fmt(st.low.price)} (안 깨짐)`);
        const gapText = (st, o) => (st.gap == null ? "— (일봉 200개 필요)" : `${pctText(st.gap, 1)}${Math.abs(st.gap) <= o.star ? " ★ 근처" : ""}`);
        const tpText = (st, i, o) => {
          const wr = st.L.wr;
          if (wr == null) return "—";
          if (wr >= o.ob) return `주봉 RSI ${r1(wr)} → 익절 구간 (나눠서)`;
          const wf = isLast(i) ? formNow(m.W, m.Wr, st.c.w, o) : null;
          return wf != null && wf >= o.ob ? `아직 · 진행 중 주봉 ${r1(wf)} (마감 전이라 안 셈)` : `아직 (주봉 RSI ${r1(wr)})`;
        };

        return {
          series: [sW, sD, sH, sWf, sDf, s200, s20w].filter(Boolean),
          prims: [lv],
          tag: `${TAG} 일봉 30`,
          signals: () => planned,
          render(bars) {
            last = bars;
            if (!usable() || bars.length < 2) {
              status = usable() ? "" : "month";
              m = null;
              mKey = "";
              return clear();
            }
            const Wb = srcOf("1W");
            const Db = srcOf("1D");
            const Hb = use4h() ? srcOf("4h") : null;
            if (!Wb?.length || !Db?.length) {
              status = "주봉·일봉 읽는 중";
              m = null;
              mKey = "";
              return clear();
            }
            status = "";
            const o = o0;
            const k1 = [Wb, Db, Hb].map((x) => (x?.length ? `${x.length}|${x[0].t}|${x[x.length - 1].t}` : "-")).join("/");
            if (k1 !== mKey) {
              mKey = k1;
              m = WB.buildModel({ W: Wb, D: Db, H: Hb?.length ? Hb : null }, SP, o);
              vKey = "";
            }
            const n = bars.length;
            const cl = WB.closedAt(m, cutOf(n - 1));
            const k2 = `${n}|${bars[0].t}|${bars[n - 1].t}|${cl.w}|${cl.d}|${cl.h}|${mKey}`;
            if (k2 !== vKey) {
              vKey = k2;
              recompute(o, cl);
            }
            forming(o, cl);
          },
          legend(i) {
            if (!usable()) return [{ badge: "rest", label: `${TAG} 쉼`, value: "주봉·일봉·4시간봉 이하 차트에서 써요 (일봉 차트가 기본)" }];
            if (!m || !last[i]) return [{ badge: "rest", label: `${TAG} 읽는 중`, value: status || "주봉·일봉을 읽고 있어요" }];
            const o = o0;
            const st = stateAt(i);
            const lt = WB_LIGHT[st.L.kind];
            const v = { kind: lt.badge, text: lt.text, why: whyOf(st, o) };
            const items = [
              { label: "주봉 프레임", value: frameText(st.L.frame, st.c.w), color: st.L.frame?.kind === "bull" ? upColor() : st.L.frame ? downColor() : MUTE },
              { label: "빵덩어리", value: breadText(st, o), color: WBC.bread },
              { label: "RSI", value: rsiText(st, i, o), color: "#c9ced6" },
              { br: true },
              { label: "주봉 이평", value: maText(st.ma), color: st.ma?.kind === "down" ? STOP : "#c9ced6" },
              { label: "4H 저점", value: lowText(st), color: "#f5c542" },
              { label: "200일선", value: gapText(st, o), color: "#e8eaed" },
              { label: "풀 TP", value: tpText(st, i, o), color: WBC.tp },
            ];
            return withBadge(p, TAG, v, items);
          },
          // 오른쪽 위 표 (cell.js): {title, rows, summary, foot}
          panel(i) {
            if (!(p.board ?? true) || !usable() || !m || !last[i]) return null;
            const o = o0;
            const st = stateAt(i);
            const L = st.L;
            const lt = WB_LIGHT[L.kind];
            const f = L.frame;
            const rows = [
              { label: "신호등", value: `${lt.light}${L.kind === "green" && L.star ? " ★" : ""}`, color: WBC[L.kind], bold: true, tip: WB_TIP.light },
              { label: "주봉 프레임", value: frameText(f, st.c.w), color: f?.kind === "bull" ? upColor() : f ? downColor() : MUTE, tip: WB_TIP.frame },
              { label: "빵덩어리", value: breadText(st, o), color: WBC.bread, tip: WB_TIP.bread },
              { label: "RSI", value: rsiText(st, i, o), color: "#ffffff", tip: WB_TIP.rsi },
              { label: "주봉 이평", value: `${f?.kind === "bull" && st.ma?.kind === "down" ? "⚠ " : ""}${maText(st.ma)}`, color: st.ma?.kind === "down" ? STOP : "#c9ced6", tip: WB_TIP.ma },
              { label: "4H 저점 후보", value: lowText(st), color: "#f5c542", tip: WB_TIP.low },
              { label: "200일선", value: gapText(st, o), color: "#e8eaed", tip: WB_TIP.d200 },
              { label: "풀 TP", value: tpText(st, i, o), color: WBC.tp, tip: WB_TIP.tp },
            ];
            return { title: "완브로 인생풀롱", sub: "RSI 프레임", rows, summary: whyOf(st, o), sumTip: "지금 상황 한 줄 (사라·팔아라가 아니에요)\n신호등 + 경고(주봉 이평 · 함정2 · 풀 TP)", foot: "마감된 봉만 · 손절 규칙 없음 · 주문 안 냄" };
          },
        };
      },
    },

    // ── 🔁 순환매 세트 (0.61.0, 사용자: "3단계까지 한방에" · "장세는 표시만, 제약은 없게" · "기본은 자동, 꺼짐 버튼도") ──
    // 계산은 cycle.js (순수 · 시험 있음), 규칙은 docs/회의/2026-12-09_0204_순환매세트.md. 끝난 봉만 쓴다. 주문은 내지 않는다.
    // 돈 버는 신호가 아니라 순환매 연습판 (수수료 빼면 대부분 마이너스). 표는 오른쪽 위 (cell.js가 panel(i) 하나씩, 여럿이면 ⇄로 바꿔 봄)
    cycleset: {
      short: "순환매 세트",
      pane: "price",
      noColor: true,
      params: [
        { key: "m_inL", label: "▲ 롱 진입", def: "auto", type: "select", options: CY_MODES, tip: cyTip("롱 준비(아래 동그라미) 뒤 6봉 안의 첫 양봉 (준비 한 번에 한 번)", "강세 켜짐 · 약세 흐리게 · 전환 켜짐", "inL") },
        { key: "m_inS", label: "▼ 숏 진입", def: "auto", type: "select", options: CY_MODES, tip: cyTip("숏 준비(위 동그라미) 뒤 6봉 안의 첫 음봉 (준비 한 번에 한 번)", "늘 켜짐 (강세에선 짧게)", "inS") },
        { key: "m_pull", label: "▲ 눌림 롱", def: "auto", type: "select", options: CY_MODES, tip: cyTip("정배열(EMA 7>20>60>100>200)일 때 저가가 EMA20에 처음 닿은 봉", "강세 켜짐 · 약세 흐리게 · 전환 켜짐", "pull") },
        { key: "m_pop", label: "▼ 반등 숏", def: "auto", type: "select", options: CY_MODES, tip: cyTip("역배열일 때 고가가 EMA20에 처음 닿은 봉 (약세장은 숏 쪽이 롱보다 나았어요)", "약세 켜짐 · 강세 흐리게 · 전환 켜짐", "pop") },
        { key: "m_prep", label: "준비 표시", def: true, type: "bool", tip: "롱 준비 (아래 작은 동그라미): RSI 30 아래 + 거래량 평소(앞 20봉)의 2배 넘게 + 24봉 동안 3 ATR 넘게 내림\n숏 준비 (위): RSI 70 위 + 거래량 2배 넘게 + 24봉 동안 3 ATR 넘게 오름\n준비는 진입이 아니에요: 과열됐으니 따라가지 말고 반대색 봉을 기다리세요\n롱 준비: 약세장에서 이 봉에 바로 사면 가장 나빴어요\n숏 준비: 이 봉에 바로 팔면 거의 늘 나빴어요 → 음봉을 기다리세요" },
        { key: "m_big", label: "큰 표시", def: true, type: "bool", tip: `큰 롱 준비 (큰 동그라미): 준비 + 저가가 100봉 신저가 + RSI 25 아래 + 거래량 3배 넘게 + 5 ATR 넘게 내림\n큰 숏 준비: 준비 + 고가가 100봉 신고가 + RSI 80 위 + 거래량 2.5배 넘게 + 5 ATR 넘게 오름\n${CY_SCORE.big}\n끄면 보통 준비처럼 작게 보여요` },
        { key: "cloud", label: "구름 선", def: true, type: "bool", tip: "EMA 7·20·60·100·200 다섯 선 (얇게) + 20~60 사이 회색 띠\n정배열·역배열·꼬임은 오른쪽 위 표에 나와요\n먼 선이 봉을 눌러 보이게 하지 않아요 (화면 밖이면 안 보여요)" },
        { key: "plan", label: "계획선", def: "last", type: "select", options: [["last", "최근 신호만"], ["all", "전부 (지난 신호도)"], ["off", "끄기 (표시만)"]], tip: "켜진 진입 신호마다 ①②③ 칸(흰 선)·익절(점선)·손절(주황 점선)\n아직 안 찬 칸은 점선, 찬 칸은 실선 · 익절선은 칸이 찰 때마다 새 평단 쪽으로 한 계단씩\n선은 끝난 봉에서 멈춰요: ○ 익절 · ✕ 손절 · ⏱ 시간 정리\n흐린 신호에는 계획선이 없어요" },
        { key: "stairs", label: "계단 목표선", def: false, type: "bool", tip: `매일 한국 시각 09:00(UTC 0시)에 새로 잡아요\n중심 = 그 전 24시간 고가·저가의 가운데 · 단위 = 1시간봉 ATR의 1/5\n선 = 중심 ± 단위 × 5·8·13·21·34 · 지금 가격 바로 위아래 두 선만 밝아요\n1시간봉 이하 차트에서만 그려요\n${CY_SCORE.stairs}` },
        { key: "add1", label: "② 자리 (ATR)", def: 1, min: 0.1, max: 5, step: 0.1, tip: "①에서 이만큼(ATR 배수) 더 불리한 곳에 ② (①과 같은 크기)\n채점은 기본값(1)으로만 했어요" },
        { key: "add2", label: "③ 자리 (ATR)", def: 2, min: 0.2, max: 8, step: 0.1, tip: "①에서 이만큼 더 불리한 곳에 ③ (①과 같은 크기)\n채점은 기본값(2)으로만 했어요" },
        { key: "sl", label: "손절 (ATR)", def: 3.5, min: 0.5, max: 10, step: 0.1, tip: "①에서 이만큼 불리하면 전부 정리\n채점은 기본값(3.5)으로만 했어요" },
        { key: "tp", label: "익절 (평단 + ATR)", def: 0.5, min: 0.1, max: 5, step: 0.1, tip: "찬 칸들의 평단에서 이만큼 이익이면 전부 정리\n칸이 찰수록 평단이 좋아져서 익절선이 따라 움직여요\n채점은 기본값(0.5)으로만 했어요" },
        { key: "hold", label: "시간 정리 (봉)", def: 100, min: 10, max: 500, step: 10, tip: "신호 뒤 이만큼의 봉 안에 익절·손절이 안 나면 그 봉 종가에 정리\n채점은 기본값(100)으로만 했어요" },
        { key: "pick", type: "hidden", def: null }, // {종목 id: {t} 또는 {d}} — 범례 📍 단추로 찍는다 (매물대 앵커와 같은 모양)
        detailParam,
      ],
      color: "#5ec8d8",
      make(ctx, inst) {
        const p = inst.params;
        const TAG = "순)";
        const D = CY.CY_DEF;
        const span = () => TF_SEC[ctx.tf] ?? 60;
        const usable = () => !isDailyTf(ctx.tf) && span() <= 14400; // 신호는 4시간봉 이하에서만
        const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
        const opt = () => ({ add1: num(p.add1, D.add1), add2: num(p.add2, D.add2), sl: num(p.sl, D.sl), tp: num(p.tp, D.tp), hold: Math.max(1, Math.round(num(p.hold, D.hold))) });
        const MODE_KEY = { inL: "m_inL", inS: "m_inS", pull: "m_pull", pop: "m_pop" };
        const isPrep = (kind) => kind === "prepL" || kind === "prepS";
        const modeOf = (kind) => (isPrep(kind) ? ((p.m_prep ?? true) ? "auto" : "off") : (p[MODE_KEY[kind]] ?? "auto"));
        const NUM = ["①", "②", "③"];
        const CLOUD_COL = ["#f5c542", "#5ec8d8", "#b18cff", "#4cd5a0", "#e8eaed"]; // EMA 7 · 20 · 60 · 100 · 200
        const STAIR = "#9fb4c8";
        const PICK = "#ffd166";
        const cloudOn = p.cloud ?? true;
        const cLines = cloudOn ? CLOUD_COL.map((c) => ctx.addLine(0, { color: hexA(c, 0.6), lineWidth: 1, autoscaleInfoProvider: () => null })) : [];
        const fill = cloudOn ? new BandFill(hexA("#a0a6ae", 0.1)) : null;
        if (fill) ctx.attach(fill);
        const lv = new Levels(); // 3분할 계획선
        const tg = new Levels(); // 계단 · 찍은 캔들 목표선
        ctx.attach(lv);
        ctx.attach(tg);
        let last = [];
        let key = "";
        let cloud = null;
        let all = []; // 찾은 신호 전부 (끄기 포함)
        let sigs = []; // 그리는 신호 (+ regime, st)
        let plans = []; // 켜짐 진입의 계획 [{sig, plan, run}]
        let planned = []; // signals() — ⏩ 멈춤 · 📝
        let daily = null;
        let dKey = CY.utcDay;
        let regs = [];
        let rIdx = null;
        let stairs = [];
        let h1Wait = false;
        let vol = true;
        let pickNote = "";
        const nowT = () => (ctx.replaying ? ctx.replayEnd : Date.now() / 1000);
        /** 마감 기준: 맨 끝 봉이 아직 안 끝났으면 그 앞 봉까지만 (워뇨띠와 같다) */
        const closedIdx = (i) => {
          if (i < 0 || !last[i]) return -1;
          if (i < last.length - 1) return i;
          const now = nowT();
          return now != null && last[i].t + span() <= now ? i : i - 1;
        };
        const longTf = () => isDailyTf(ctx.tf) && ctx.tf !== "1D"; // 주봉 이상
        /** 봉 i에 쓸 장세 → {regime, count(그때까지 일봉 수), wait(일봉 읽는 중)}. 전날까지 끝난 일봉만 (주봉 이상은 그 봉이 끝난 때, 맨 끝 봉은 지금) */
        const regAt = (i) => {
          if (!daily) return { regime: null, count: 0, wait: true };
          if (longTf()) {
            const asOf = i >= last.length - 1 ? nowT() : last[i + 1].t;
            return CY.regimeAt(asOf, daily, regs, CY.utcDay);
          }
          const j = rIdx?.[i] ?? -1;
          return { regime: j >= 0 ? (regs[j] ?? null) : null, count: j + 1 };
        };
        const regText = (rg) => (rg.wait ? "일봉 읽는 중" : rg.regime == null ? `모름 · 일봉 ${rg.count}개뿐 (200개 필요)` : `${CY.regimeName(rg.regime)} (일봉 EMA50·200)`);
        const regColor = (r) => (r === "bull" ? upColor() : r === "bear" ? downColor() : r === "turn" ? "#f5c542" : MUTE);
        const cloudText = (i) => {
          const o = cloud?.order?.[i];
          return o ? CY.CLOUD_NAME[o] : "— (EMA200이 아직 없어요)";
        };
        const tfNote = () => (ctx.tf === "15m" ? "" : " (15분봉에서 채점함)");
        const offText = (price, base) => pctText((price / base - 1) * 100, 2);
        const runAt = (x, i) => (i >= closedIdx(last.length - 1) ? x.run : CY.runCycle(last, x.plan, i));

        function recompute(bars, ck) {
          const n = bars.length;
          regs = daily ? CY.regimeSeries(daily) : [];
          rIdx = daily && !longTf() ? CY.dailyIdx(bars, daily, dKey) : null;
          all = [];
          sigs = [];
          plans = [];
          planned = [];
          vol = CY.hasVolume(bars);
          if (!usable() || ck < 1) {
            ctx.setMarkers(inst.uid, []);
            lv.setData([]);
            return;
          }
          const atr = C.atr(bars, 14);
          const rsi = C.rsi(bars, 14);
          const o = opt();
          all = CY.findCycleSignals(bars, { atr, rsi, cloud, from: Math.max(0, n - LIM), upto: ck, opt: o });
          for (const s of all) {
            const regime = regAt(s.i).regime;
            const st = CY.stateOf(s.kind, regime, modeOf(s.kind));
            if (st !== "off") sigs.push({ ...s, regime, st });
          }
          plans = CY.cyclePlans(bars, sigs.filter((s) => s.st === "on" && CY.ENTRY_KINDS.includes(s.kind)), atr, { upto: ck, opt: o });
          planned = plans.map(({ sig, plan }) => ({ i: sig.i, short: sig.side < 0, entry: plan.e0, stop: plan.stop, targets: [{ label: "익절", price: plan.tp0 }], adds: plan.adds, tpDist: plan.tpDist, tag: `${TAG} ${CY.CY_NAME[sig.kind]}` }));
          paintMarks(bars);
          paintPlans(o);
        }
        /** 표시: 준비 = 작은 동그라미 (연속이면 첫 봉에만 '준비'), 큰 준비 = 큰 동그라미, 진입 = ▲▼, 눌림·반등 = 옅은 ▲▼, 흐리게 = 알파 0.35 · 글자 없음 */
        function paintMarks(bars) {
          const marks = [];
          const up = upColor();
          const dn = downColor();
          const prevPrep = { prepL: -2, prepS: -2 };
          for (const s of sigs) {
            const long = s.side > 0;
            const col = long ? up : dn;
            if (isPrep(s.kind)) {
              const big = s.big && (p.m_big ?? true);
              const first = prevPrep[s.kind] !== s.i - 1;
              prevPrep[s.kind] = s.i;
              marks.push({ time: ctx.time(bars[s.i].t), position: long ? "belowBar" : "aboveBar", shape: "circle", size: big ? 1.6 : 0.6, color: big ? col : rgba(col, 0.85), text: big ? "큰 준비" : first ? "준비" : "" });
              continue;
            }
            const dim = s.st === "dim";
            const soft = s.kind === "pull" || s.kind === "pop";
            marks.push(mark(ctx, bars, s.i, long, dim ? "" : CY.CY_NAME[s.kind], dim ? rgba(col, 0.35) : soft ? rgba(col, 0.7) : col));
          }
          for (const { sig, run } of plans) {
            const long = sig.side > 0;
            run.at.slice(1).forEach((j, q) => marks.push({ time: ctx.time(bars[j].t), position: long ? "belowBar" : "aboveBar", shape: "circle", size: 0.5, color: long ? up : dn, text: NUM[q + 1] }));
            if (run.end != null) {
              const good = run.res > 0;
              marks.push({ time: ctx.time(bars[run.end].t), position: long === good ? "aboveBar" : "belowBar", shape: "circle", size: 0.5, color: run.why === "sl" ? STOP : good ? tpColor() : MUTE, text: run.why === "tp" ? "○" : run.why === "sl" ? "✕" : "⏱" });
            }
          }
          ctx.setMarkers(inst.uid, marks);
        }
        /** 3분할 선 하나: ①②③ (찬 칸 실선) · 익절 (칸이 찰 때마다 새 평단 + tp·ATR로 한 계단씩) · 손절. 끝난 것은 ①②③·익절·손절만 */
        function planSegs({ sig, plan, run }, o) {
          const f = ctx.fmt;
          const done = run.end != null;
          const to = done ? run.end : null;
          const segs = [];
          [plan.e0, ...plan.adds].forEach((px, q) => {
            segs.push({ from: sig.i, to, price: px, color: ENTRY, width: q === 0 ? 2 : 1, dash: q >= run.stage, nudge: true, label: done ? NUM[q] : `${NUM[q]} ${f(px)}${q ? ` (${offText(px, plan.e0)})` : ""}` });
          });
          let sum = 0;
          run.at.forEach((a, q) => {
            sum += run.fills[q];
            const tpx = sum / (q + 1) + plan.d * plan.tpDist;
            const lastStep = q === run.at.length - 1;
            segs.push({ from: a, to: lastStep ? to : run.at[q + 1], price: tpx, color: tpColor(), dash: true, nudge: true, label: !lastStep ? "" : done ? "익절" : `익절 ${f(tpx)} (평단 + ${o.tp} ATR)` });
          });
          segs.push({ from: sig.i, to, price: plan.stop, color: STOP, dash: true, nudge: true, label: done ? "손절" : `손절 ${f(plan.stop)} (${offText(plan.stop, plan.e0)})` });
          return segs;
        }
        function paintPlans(o) {
          const show = p.plan === "off" ? 0 : p.plan === "all" ? plans.length : 1;
          const segs = [];
          for (let k = Math.max(0, plans.length - show); k < plans.length; k++) segs.push(...planSegs(plans[k], o));
          lv.setData(segs);
        }
        /** 계단 목표선 · 찍은 캔들 목표선 (지금 가격에 따라 밝은 두 선이 바뀌어서 그릴 때마다) */
        function paintTargets() {
          const segs = [];
          const n = last.length;
          stairs.forEach((s, k) => {
            const isLast = k === stairs.length - 1;
            const ref = isLast ? last[n - 1]?.c : last[(s.to ?? n) - 1]?.c;
            const above = ref == null ? null : s.lines.filter((x) => x.price >= ref).sort((a, b) => a.price - b.price)[0];
            const below = ref == null ? null : s.lines.filter((x) => x.price < ref).sort((a, b) => b.price - a.price)[0];
            segs.push({ from: s.from, to: s.to, price: s.center, color: hexA(STAIR, 0.3), dash: true, label: "" });
            for (const x of s.lines) {
              const bright = x === above || x === below;
              segs.push({ from: s.from, to: s.to, price: x.price, color: hexA(STAIR, bright ? 0.95 : 0.25), width: 1, label: isLast ? `${x.k > 0 ? "+" : "−"}${Math.abs(x.k)}` : "" });
            }
          });
          pickNote = "";
          const pt = p.pick?.[ctx.info?.id];
          if (pt && n) {
            const L = ctx.barOf(pt);
            if (L != null && L > n - 1 + 1e-6) pickNote = "시작봉이 지금 시각보다 뒤예요"; // 리플레이가 찍은 캔들보다 앞 (미래 막기)
            else if (L != null && L < -1e-6) pickNote = "찍은 캔들이 지금 받아 둔 봉보다 앞이에요";
            else if (L != null) {
              const i0 = Math.floor(L + 1e-6);
              const pl = CY.pickLevels(last[i0]);
              if (!pl) pickNote = "찍은 캔들의 고가와 저가가 같아서 목표선을 못 그어요";
              else pl.levels.forEach((px, q) => segs.push({ from: i0, to: null, price: px, color: PICK, width: q === 3 ? 2 : 1, dash: q < 3, label: `${q + 1}차 ${ctx.fmt(px)}` }));
            }
          }
          tg.setData(segs);
        }
        const pickId = () => ctx.info?.id;
        const doPick = () => ctx.pickBar((pt) => ctx.setParam(inst, "pick", { ...(p.pick ?? {}), [pickId()]: pt }), "📍 목표선을 그을 캔들을 누르세요 · Esc = 취소");
        const clearPick = () => {
          const o = { ...(p.pick ?? {}) };
          delete o[pickId()];
          ctx.setParam(inst, "pick", o);
        };
        /** 봉 i에서 본 상태 (표 · 딱지 · 범례가 같이 쓴다) */
        function stateAt(i) {
          const f = ctx.fmt;
          const k = closedIdx(i);
          const rg = regAt(Math.max(0, i));
          const st = { k, rg, cand: null, run: null, lastSig: null, prepWait: null, dim: null, todo: "신호 기다림" };
          if (!usable()) return st;
          // 가장 최근 켜짐 계획 (둘 다면 더 최근 것)
          let e = null;
          for (const x of plans) if (x.sig.i <= k) e = x;
          for (const s of sigs) if (s.i <= k && !isPrep(s.kind)) st.lastSig = s;
          for (const s of sigs) if (s.i <= k && s.st === "dim" && k - s.i <= FRESH) st.dim = s;
          // 준비 뒤 반대색 봉 기다리는 중 (마지막 준비 · 6봉 안 · 아직 진입이 안 나옴)
          const lp = {}; // 쪽마다 마지막 준비
          for (const s of all) if (s.i <= k && isPrep(s.kind)) lp[s.side] = s;
          for (const s of Object.values(lp)) {
            const used = all.some((x) => x.prep === s.i && x.side === s.side && x.i <= k);
            if (!used && k - s.i < D.wait && (!st.prepWait || s.i > st.prepWait.i)) st.prepWait = s;
          }
          if (e) {
            const r = runAt(e, k);
            st.run = r;
            st.plan = e;
            if (k - e.sig.i <= FRESH && r.why !== "sl") st.cand = e;
            if (r.end == null) {
              const nx = e.plan.adds[r.stage - 1];
              const head = r.stage === 1 ? "① 들어감" : r.stage === 2 ? "② 참" : "③까지 참";
              st.todo = `${head}${nx != null ? ` · ${NUM[r.stage]} 대기 ${f(nx)}` : ""}${r.stage > 1 ? ` · 평단 ${f(r.avg)}` : ""} · 손절 ${f(e.plan.stop)} · 익절 ${f(r.tp)}`;
            } else if (k - r.end <= FRESH) st.todo = `${r.why === "tp" ? "○ 익절로 끝" : r.why === "sl" ? "✕ 손절로 끝" : "⏱ 시간 정리로 끝"} (${r.res >= 0 ? "+" : "−"}${Math.abs(r.res).toFixed(2)} ATR) · 다음 신호 기다림`;
          }
          return st;
        }
        const sigName = (s) => `${s.side > 0 ? "▲" : "▼"} ${CY.CY_NAME[s.kind]}`;
        const dimText = (s) => `흐린 ${sigName(s)} (${s.regime === "bear" ? "약세장" : "강세장"}이라 자동은 흐리게 · 들어가려면 설정에서 '늘 켜기')`;
        const prepText = (s, k) => `${CY.CY_NAME[s.kind]}${s.big ? " (큰)" : ""} · ${k - s.i}봉 전 · ${s.side > 0 ? "양봉" : "음봉"} 기다림 (${D.wait - (k - s.i)}봉 남음)`;
        function lastSigText(st) {
          const s = st.lastSig;
          const k = st.k;
          const parts = [];
          if (s) parts.push(`${sigName(s)} · ${k - s.i}봉 전 (${s.st === "on" ? "켜짐" : "흐리게"})`);
          if (st.prepWait) parts.push(prepText(st.prepWait, k));
          return parts.length ? parts.join(" · ") : "아직 없음";
        }
        function statText2(k) {
          const s = CY.cycleStats(plans.filter((x) => x.run.end != null && x.run.end <= k).map((x) => x.run));
          return s.n ? ` · 지난 ${s.n}번: 이김 ${Math.round(s.win)}% · 평균 ${s.avg >= 0 ? "+" : "−"}${Math.abs(s.avg).toFixed(2)} ATR (수수료 빼기 전)${s.n < 20 ? " (표본 적음)" : ""}` : "";
        }
        function mineText() {
          const ts = ctx.tradeStats?.(TAG);
          if (!ts) return "—";
          if (!ts.n) return "아직 없음 · 리플레이에서 📝로 연습하면 쌓여요";
          return `${ts.n}번 · 이김 ${Math.round(ts.win * 100)}% · 평균 ${ts.avg >= 0 ? "+" : ""}${money(ts.avg)}${ts.need != null ? ` · 본전 승률 ${Math.round(ts.need * 100)}%` : ""}`;
        }
        return {
          series: cLines,
          prims: [fill, lv, tg].filter(Boolean),
          tag: TAG,
          signals: () => planned,
          render(bars, from) {
            last = bars;
            const n = bars.length;
            cloud = CY.cloudSeries(bars);
            if (cloudOn) {
              [cloud.e7, cloud.e20, cloud.e60, cloud.e100, cloud.e200].forEach((v, k) => paintLine(cLines[k], bars, v, ctx.time, from));
              fill.setData(cloud.e20.map((a, i) => (a == null || cloud.e60[i] == null ? {} : { up: Math.max(a, cloud.e60[i]), dn: Math.min(a, cloud.e60[i]) })));
            }
            // 장세용 일봉: 일봉 차트는 자기 봉 (봉 i에 i−1), 그 밖은 ctx.htf("1D") (처음엔 null → 읽은 뒤 다시 그린다)
            const d = ctx.tf === "1D" ? bars : ctx.htf("1D");
            daily = d?.length ? d : null;
            dKey = ctx.tf === "1D" ? (x) => x : ctx.htfKeyOf("1D");
            // 계단: 1시간봉 이하만. 1시간봉 차트는 자기 봉
            const stairOn = (p.stairs ?? false) && !isDailyTf(ctx.tf) && span() <= 3600; // 기본 꺼짐 (0.61.0 채점)
            const h1 = !stairOn ? null : span() === 3600 ? bars : ctx.htf("1h");
            h1Wait = stairOn && !h1;
            const ck = closedIdx(n - 1);
            const dk = daily ? `${daily.length}|${daily[0].t}|${daily[daily.length - 1].t}` : "-";
            const hk = h1 ? `${h1.length}|${h1[0]?.t}|${h1[h1.length - 1]?.t}` : "-";
            const k2 = [n, bars[0]?.t, ck, bars[ck]?.t, dk, hk, upColor()].join("|");
            if (k2 !== key) {
              key = k2;
              stairs = h1 ? CY.stairLevels(bars, h1).filter((s) => s.to == null || s.to > n - LIM) : [];
              recompute(bars, ck);
            }
            paintTargets();
          },
          legend(i) {
            const out = [];
            if (!last[i]) out.push({ label: "순환매 세트", value: "—", color: MUTE });
            else {
              const st = stateAt(i);
              const o = opt();
              const rg = st.rg;
              const items = [
                { label: "장세", value: regText(rg), color: regColor(rg.regime) },
                { label: "구름", value: cloudText(i), color: "#c9ced6" },
                { label: "3분할", value: `① 지금 · ② ${o.add1} ATR · ③ ${o.add2} ATR 더 불리한 곳 (같은 크기) · 손절 ${o.sl} ATR · 익절 평단 + ${o.tp} ATR · ${o.hold}봉이면 정리 · 수수료 빼기 전`, color: "#c9ced6" },
              ];
              if (usable()) items.push({ label: "마지막 신호", value: lastSigText(st), color: "#c9ced6" }, { label: "지금 할 일", value: st.todo, color: ENTRY });
              if (h1Wait) items.push({ label: "계단", value: "1시간봉 읽는 중", color: MUTE });
              let v;
              if (!usable()) v = { kind: "rest", why: `신호는 4시간봉 이하에서만 · 장세 ${regText(rg)} · 구름 ${cloudText(i)}` };
              else {
                if (st.cand) {
                  const s = st.cand.sig;
                  v = { kind: s.side > 0 ? "long" : "short", text: `${s.side > 0 ? "▲ 롱" : "▼ 숏"} 후보 · ${CY.CY_NAME[s.kind]}`, why: `${st.k === s.i ? "방금" : `${st.k - s.i}봉 전`} · ${st.todo}` };
                  if (rg.regime === "turn" || rg.regime == null) v.why += " · 장세 전환 — 물량 반만";
                } else {
                  const s = st.plan?.sig;
                  let why = st.prepWait ? prepText(st.prepWait, st.k) : st.run?.why === "sl" && s && st.k - s.i <= FRESH ? "방금 신호는 손절선에 닿았어요" : st.todo !== "신호 기다림" ? st.todo : "신호 기다림";
                  if (!vol) why += " · 거래량이 없는 종목이라 준비·진입은 안 세요 (눌림·반등만)";
                  v = { kind: "rest", why };
                }
                if (st.dim) v.why += ` · ${dimText(st.dim)}`;
              }
              v.why += tfNote();
              out.push(...withBadge(p, TAG, v, items, usable() ? statText2(st.k) : ""));
            }
            if (pickNote) out.push({ label: "📍", value: pickNote, color: STOP });
            out.push({ action: { text: p.pick?.[pickId()] ? "📍 다시 찍기" : "📍 캔들 찍기", tip: "누른 다음 차트에서 캔들 하나를 누르면 그 캔들 길이만큼씩 목표선 4칸을 그어요\n양봉은 아래로, 음봉은 위로 (마지막 칸만 1.625배) · 종목마다 따로 기억해요", onclick: doPick } });
            if (p.pick?.[pickId()]) out.push({ action: { text: "지우기", tip: "이 종목의 찍은 캔들 목표선을 지워요", onclick: clearPick } });
            return out;
          },
          // 오른쪽 위 표 (cell.js가 하나씩 그린다, 여럿이면 ⇄로 바꿔 봄): 장세 · 구름 · 마지막 신호 · 지금 할 일 · 내 기록
          panel(i) {
            if (!last[i]) return null;
            const st = stateAt(i);
            const rg = st.rg;
            const cl = cloud?.order?.[i];
            const rows = [
              { label: "장세", value: regText(rg), color: regColor(rg.regime), bold: true, tip: "일봉 EMA50·200, 전날까지 끝난 일봉으로 (오늘 일봉은 안 써요)\n강세 = 종가와 EMA50이 둘 다 EMA200 위 · 약세 = 둘 다 아래 · 그 밖 = 전환\n보여 주기만 해요 (아무것도 막지 않아요)\n📈 큰 흐름 창은 SMA 50·200이라 경계에서 말이 다를 수 있어요" },
              { label: "구름", value: cloudText(i), color: cl === "up" ? upColor() : cl === "down" ? downColor() : "#c9ced6", tip: "이 차트 봉의 EMA 7·20·60·100·200\n정배열 = 7>20>60>100>200 · 역배열 = 반대 순서 · 그 밖 = 꼬임" },
            ];
            let summary;
            if (!usable()) {
              rows.push({ label: "신호", value: "4시간봉 이하에서만", color: MUTE });
              summary = `${rg.regime ? CY.regimeName(rg.regime) : "장세 모름"} · ${cl ? CY.CLOUD_NAME[cl] : "구름 —"} · 신호는 4시간봉 이하에서만`;
            } else {
              rows.push(
                { label: "마지막 신호", value: lastSigText(st), color: st.lastSig ? (st.lastSig.side > 0 ? upColor() : downColor()) : MUTE, tip: "켜짐 = 진하게 (계획선 · ⏩ 멈춤 · 📝) · 흐리게 = 표시만\n준비 뒤 6봉 안에 반대색 봉이 나오면 진입이에요" },
                { label: "지금 할 일", value: st.todo, color: ENTRY, bold: true, tip: "켜진 진입 신호의 3분할 계획\n① 지금 → ② → ③ (같은 크기) · 손절 = 전부 정리 · 익절 = 찬 칸 평단 + 0.5 ATR" },
                { label: "내 기록", value: mineText(), color: "#c9ced6", tip: "💰 모의매매에서 이름표 '순)'이 붙은 거래 (📝로 깐 주문)\n지금 💰 창이 보여 주는 프로필 (📡 실시간 / ⏪ 리플레이) 기준" }
              );
              const s = st.lastSig && st.k - st.lastSig.i <= FRESH ? st.lastSig : null;
              const going = st.run && st.run.end == null ? st.todo.split(" · ")[0] : null; // 계획 진행 중이면 "② 참" 같은 머리말
              summary = `${rg.regime ? CY.regimeName(rg.regime) : "장세 모름"} · ${cl ? CY.CLOUD_NAME[cl] : "구름 —"} · ${s ? `${CY.CY_NAME[s.kind]} ${s.st === "on" ? "켜짐" : "흐리게"}` : going ?? (st.prepWait ? `${CY.CY_NAME[st.prepWait.kind]} · 반대색 봉 기다림` : "신호 기다림")}`;
            }
            return { title: "순환매 세트", sub: "연습판", rows, summary, sumTip: "장세 · 구름 · 최근 신호 한 줄 (사라·팔아라가 아니에요)\n수수료를 빼면 대부분 마이너스예요 · 연습용", foot: "15분봉에서 채점 · 끝난 봉만" };
          },
        };
      },
    },

    // ── 거가중 순환매 (0.63.0, 사용자: "거가중 100선 4시간봉으로 이격이 커지면 진입타점 · 롱숏 양방향 · 추가 · 손절 · 익절이 자동으로" ·
    //    "상위 40 %까지 보이게 하고, 지금 이격이 40 % 자리인지 20 % 자리인지만 알려 주면 된다") ──
    // 계산은 vwrot.js (순수 · 시험 · 채점 스크립트와 판 단위로 같음), 규칙은 docs/회의/2026-12-13_2318_거가중순환매.md. 끝난 4시간봉만 쓴다. 주문은 내지 않는다.
    // 4시간봉은 ctx.htf("4h", 2700) (1년 순위 + VWMA 100에 2,300개 넘게 필요 → cell.js가 그만큼 앞까지 읽는다). 4시간봉 차트도 같은 길로 읽는다
    vwrot: {
      short: "거가중 순환매",
      pane: "price",
      noColor: true,
      params: [
        { key: "start", label: "사다리 시작 자리", def: "20", type: "select", options: VR_START, tip: `지금 이격(4시간봉 VWMA 100에서 몇 %)이 이 종목의 지난 1년 중 이 순위보다 멀어지는 봉에서 판이 시작돼요\n사다리 ①~⑤는 시작 자리부터 상위 5 %까지 고르게 5칸\n${VR_SCORE.start}\n${VR_SCORE.src}` },
        { key: "reserve", label: "대응 (상위 1 %에서 5개 더)", def: true, type: "bool", tip: `추세 방향 판만: 상위 1 % 자리에 닿으면 5개를 더 넣어 평단을 끌어오고, 새 평단 바로 앞(평단 + 0.2 × (대응가 − 평단))에 닿으면 그 5개만 빼요 (작은 손실 확정, 물량은 다시 가볍게)\n빼고 나서 다시 닿으면 다시 넣어요\n${VR_SCORE.reserve}` },
        { key: "counter", label: "역추세 · 전환 판도", def: true, type: "bool", tip: `강세장 숏 · 약세장 롱 · 전환 장세의 판도 흐리게 보여 줘요 (⚠ 조심)\n조심 규칙: 대응 없이 기본 5칸만, 끝내기 = 대응 자리(상위 1 %)\n${VR_SCORE.counter}\n한 번에 한 판이라, 끄면 그 자리에서 판이 안 생겨 다음 추세 판이 더 빨리 시작될 수 있어요` },
        { key: "ranks", label: "1년 순위 선", def: true, type: "bool", tip: "VWMA 위 · 아래에 지난 1년 이격 순위 선: 상위 40 · 30 · 20 · 5 · 1 %\n시작 자리로 고른 선이 조금 진해요 · 오른쪽 끝에 이름\n선은 끝난 4시간봉마다 한 계단씩 (그 봉까지의 1년)\n상장한 지 1년이 안 된 종목은 있는 기록(이격 100개부터)으로 · 이름에 (N일)" },
        { key: "plan", label: "사다리 선", def: "last", type: "select", options: [["last", "지금 판만 (끝났으면 마지막 판)"], ["all", "지난 판도"], ["off", "끄기 (표시만)"]], tip: "판마다 ①~⑤(흰 선) · 대응(파랑 점선) · 빼기 · 끝내기(주황 점선)\n찬 칸은 실선, 아직 안 찬 칸은 점선 · 익절은 노란 VWMA 선 (닿으면 남은 것 전부)\n끝난 판은 끝난 봉에서 멈춰요: ○ 익절 · ✕ 끝내기 · ⏱ 30일 정리" },
        detailParam,
      ],
      color: "#e9b949",
      make(ctx, inst) {
        const p = inst.params;
        const TAG = "거)";
        const D = VR.VR_DEF;
        const VWC = "#e9b949"; // VWMA (= 익절 자리)
        const RANK = "#9fb4c8";
        const RES = "#4da3ff"; // 대응 · 빼기
        const BACK = 2700; // 4시간봉을 차트 첫 봉 앞으로 이만큼 (VWMA 100 + 1년 2,190 + 여유. 주식은 하루 2개라 시간으로 약 450일)
        const startPct = Number(p.start) || 20;
        const startQ = VR_Q[startPct] ?? D.start;
        const counterOn = p.counter ?? true;
        const reserveOn = p.reserve ?? true;
        const ranksOn = p.ranks ?? true;
        const span = () => TF_SEC[ctx.tf] ?? 60;
        const usable = () => !isDailyTf(ctx.tf) && span() <= 14400;
        const NUM = ["①", "②", "③", "④", "⑤"];
        const vwLine = ctx.addLine(0, { color: VWC, lineWidth: 2, title: "4H VWMA", autoscaleInfoProvider: () => null });
        // 순위 선: 위 · 아래 × 상위 40 · 30 · 20 · 5 · 1 %
        const RQ = VR.VR_QS;
        const rankCol = (q) => (q >= 0.99 ? "#ff5b6e" : q >= 0.95 ? "#ff8a3d" : RANK);
        const rankA = (q) => (q === startQ ? 0.75 : q >= 0.95 ? 0.55 : 0.3);
        const rLines = ranksOn ? RQ.flatMap((q) => [1, -1].map((s) => ({ q, s, line: ctx.addLine(0, { color: hexA(rankCol(q), rankA(q)), lineWidth: 1, lineStyle: q < 0.8 ? 2 : 0, lastValueVisible: false, priceLineVisible: false, autoscaleInfoProvider: () => null }) }))) : [];
        const lv = new Levels(); // 사다리
        const rk = new Levels(); // 순위 선 이름 (오른쪽 끝)
        ctx.attach(lv);
        ctx.attach(rk);
        let last = [];
        let H = []; // 4시간봉 (지금 만들어지는 봉까지, 미래 봉은 뺀다)
        let Hc = []; // 끝난 4시간봉
        let ck = -1;
        let calc = null; // {vw, g, ranks, regs, rounds}
        let map = null;
        let hKey = "";
        let mKey = "";
        let note = ""; // 못 그리는 까닭
        let dailyWait = false;
        let planned = [];
        let winCache = { j: -1, w: [] };
        let minN = 0; // 0.65.0 짧은 기록: 4시간봉이 그 종목의 맨 처음부터일 때만 VR_MIN (이격 100개부터 있는 것만으로 순위). 1년 넘게 읽힌 종목은 0 = 0.63.0 그대로
        const nowT = () => (ctx.replaying ? ctx.replayEnd : Date.now() / 1000);
        /** 짧은 기록일 때 시각 tj의 순위 창이 며칠치인가 (첫 이격 봉부터). 1년이 찼거나 짧은 기록 계산이 꺼져 있으면 null → "1년 중" */
        const spanOf = (tj) => (calc && calc.min > 0 && calc.fv >= 0 && Hc[calc.fv].t > tj - D.year ? Math.floor((tj - Hc[calc.fv].t) / 86400) : null);
        const inText = (span) => (span == null ? "1년" : `${span}일`);
        const f = (x) => ctx.fmt(x);
        const sideName = (d) => (d > 0 ? "롱" : "숏");
        const regName = (r) => (r ? CY.regimeName(r) : "모름");
        const regColor = (r) => (r === "bull" ? upColor() : r === "bear" ? downColor() : r === "turn" ? "#f5c542" : MUTE);
        /** 4시간봉 j(끝난 봉)의 창으로 x(%)가 1년 중 상위 몇 %인가 */
        const pctOf = (j, x) => {
          if (winCache.j !== j) winCache = { j, w: VR.yearWindow(Hc, calc.g, j) };
          return winCache.w.length ? VR.upperPct(winCache.w, Math.abs(x)) : null;
        };
        /** 차트 봉 i에서 본 것: k = 그때 끝난 마지막 4시간봉, gap = 지금 이격(차트 봉 종가 vs 그때 VWMA), pct = 1년 중 상위 % */
        function viewAt(i) {
          if (!calc || !map || i < 0 || !last[i]) return null;
          const j = map.idx[i];
          if (j < 0) return null;
          const k = j <= ck && map.lastOf[j] === i ? j : Math.min(j, ck + 1) - 1;
          if (k < 0) return null;
          const vw = calc.vw[k];
          const gap = vw ? ((last[i].c - vw) / vw) * 100 : null;
          // 끝난 4시간봉 자리면 그 봉의 창, 아니면 다음 4시간봉의 창 (그 봉 앞 1년)
          const wj = k === j ? k : k + 1;
          const pct = gap == null ? null : pctOf(wj, gap);
          const span = spanOf(wj < Hc.length ? Hc[wj].t : Hc[Hc.length - 1].t + 14400);
          return { k, vw, gap, pct, span, rank: calc.ranks[Math.min(k + (k === j ? 0 : 1), Hc.length - 1)] ?? calc.ranks[k] };
        }
        const cx = (j) => (j >= 0 && j < H.length && map.lastOf[j] >= 0 ? map.lastOf[j] : H[j] && last.length && H[j].t < last[0].t ? 0 : null);
        /** 4시간봉 j 안에서 가격 px에 처음 닿은 차트 봉 (없으면 그 4시간봉의 마지막 차트 봉). up = 위로 닿음 (고가 ≥ px) */
        function touchIdx(j, px, up) {
          const a = map.firstOf[j];
          const z = map.lastOf[j];
          if (a < 0) return cx(j);
          for (let i = a; i <= z; i++) if (up ? last[i].h >= px : last[i].l <= px) return i;
          return z;
        }
        function compute() {
          const bars = Hc;
          const { vw, g } = VR.gapSeries(bars);
          const ranks = VR.yearRanks(bars, g, { min: minN });
          const d = ctx.htf("1D");
          const daily = d?.length ? d : null;
          dailyWait = !daily;
          const regs = daily ? VR.regimeOfBars(CY.regimeSeries(daily), CY.dailyIdx(bars, daily, ctx.htfKeyOf("1D"))) : bars.map(() => null);
          const rounds = daily ? VR.findRounds(bars, { vw, g, ranks, regs, start: startQ, counter: counterOn, reserve: reserveOn }) : [];
          calc = { vw, g, ranks, regs, rounds, dk: daily ? `${daily.length}|${daily[daily.length - 1].t}` : "-", min: minN, fv: g.findIndex((x) => x != null) };
          winCache = { j: -1, w: [] };
        }
        function paintAll(bars) {
          const vwv = VR.stepValues(map, calc.vw, ck);
          paintLine(vwLine, bars, vwv, ctx.time, 0);
          for (const r of rLines) {
            const vals = Hc.map((_, j) => (calc.ranks[j] && calc.vw[j] ? calc.vw[j] * (1 + (r.s * calc.ranks[j][r.q]) / 100) : null));
            paintLine(r.line, bars, VR.stepValues(map, vals, ck), ctx.time, 0);
          }
          paintMarks(bars);
          paintPlans();
          planned = calc.rounds
            .map((r) => ({ r, ci: cx(r.i) }))
            .filter(({ ci }) => ci != null && ci > 0)
            .map(({ r, ci }) => ({ i: ci, short: r.d < 0, entry: Hc[r.i].c, stop: r.run.PX, targets: [{ label: "익절 (VWMA)", price: calc.vw[r.i] }], tag: `${TAG} ${r.kind === "trend" ? "" : "⚠ 역추세 · "}${sideName(r.d)} 판` }));
        }
        /** 표시: 판 시작 ▲▼ (역추세 · 전환은 흐리게 + ⚠), ②~⑤ · 대응 점, 빼기, 끝 ○ ✕ ⏱ */
        function paintMarks(bars) {
          const marks = [];
          const up = upColor();
          const dn = downColor();
          for (const r of calc.rounds) {
            const long = r.d > 0;
            const dim = r.kind !== "trend";
            const col = long ? up : dn;
            const s = cx(r.i);
            if (s == null || r.run.end != null && cx(r.run.end) == null) continue;
            if (map.lastOf[r.i] >= 0) marks.push({ time: ctx.time(bars[s].t), position: long ? "belowBar" : "aboveBar", shape: long ? "arrowUp" : "arrowDown", color: dim ? rgba(col, 0.45) : col, text: `${dim ? "⚠ " : ""}${sideName(r.d)} 판` });
            for (const fl of r.run.fills) {
              if (fl.j === r.i) continue;
              const ci = map.lastOf[fl.j] >= 0 ? touchIdx(fl.j, fl.px, !long) : null;
              if (ci != null) marks.push({ time: ctx.time(bars[ci].t), position: long ? "belowBar" : "aboveBar", shape: "circle", size: fl.k === 5 ? 0.9 : 0.5, color: fl.k === 5 ? RES : dim ? rgba(col, 0.45) : col, text: fl.k === 5 ? "대응" : NUM[fl.k] });
            }
            for (const t of r.run.trims) {
              const ci = map.lastOf[t.j] >= 0 ? touchIdx(t.j, t.px, long) : null;
              if (ci != null) marks.push({ time: ctx.time(bars[ci].t), position: long ? "aboveBar" : "belowBar", shape: "circle", size: 0.5, color: RES, text: "빼기" });
            }
            if (r.run.end != null && map.lastOf[r.run.end] >= 0) {
              const e = r.run.end;
              const ci = r.run.why === "time" ? map.lastOf[e] : touchIdx(e, r.run.endPx, r.run.why === "tp" ? long : !long);
              const good = r.run.net > 0;
              marks.push({ time: ctx.time(bars[ci].t), position: long === good ? "aboveBar" : "belowBar", shape: "circle", size: 0.5, color: r.run.why === "exit" ? STOP : good ? tpColor() : MUTE, text: r.run.why === "tp" ? "○" : r.run.why === "exit" ? "✕" : "⏱" });
            }
          }
          ctx.setMarkers(inst.uid, marks);
        }
        /** 사다리 선 한 판: ①~⑤ (찬 칸 실선) · 대응 · 빼기 · 끝내기 (판 동안 안 움직임). 익절은 VWMA 선 그 자체 (+ 진행 중이면 지금 익절 자리 글자) */
        function roundSegs(r) {
          const run = r.run;
          const from = cx(r.i);
          if (from == null) return [];
          const done = run.end != null;
          const to = done ? cx(run.end) : null;
          if (done && to == null) return [];
          const dim = r.kind !== "trend";
          const A = (c, a = 1) => (dim ? hexA(c, 0.45 * a) : a === 1 ? c : hexA(c, a));
          const c0 = Hc[r.i].c;
          const off = (px) => pctText(((px - c0) / c0) * 100, 1);
          const segs = [];
          run.P.forEach((px, k) => {
            const on = run.filled[k];
            segs.push({ from, to, price: px, color: A(ENTRY, on ? 1 : 0.7), width: k === 0 ? 2 : 1, dash: !on, nudge: true, label: done ? NUM[k] : `${NUM[k]} ${f(px)}${k ? ` (${off(px)})` : ""}` });
          });
          if (r.rule.reserve) segs.push({ from, to, price: run.PB, color: A(RES), dash: !run.resIn, nudge: true, label: done ? "대응" : `대응 ×5 ${f(run.PB)} (${off(run.PB)})` });
          if (run.resIn && run.ptrim != null && !done) segs.push({ from, to, price: run.ptrim, color: A(RES), dash: true, nudge: true, label: `빼기 ×5 ${f(run.ptrim)}` });
          segs.push({ from, to, price: run.PX, color: A(STOP), dash: true, nudge: true, label: done ? "끝내기" : `끝내기 ${f(run.PX)} (${off(run.PX)})${dim ? " = 대응 자리 (조심)" : ""}` });
          if (!done && calc.vw[ck] != null) segs.push({ from: last.length - 1, to: null, price: calc.vw[ck], color: VWC, nudge: true, label: `익절 = VWMA ${f(calc.vw[ck])}` });
          return segs;
        }
        function paintPlans() {
          const segs = [];
          if (p.plan !== "off") {
            const rs = calc.rounds;
            const list = p.plan === "all" ? rs : rs.slice(-1);
            for (const r of list) segs.push(...roundSegs(r));
          }
          lv.setData(segs);
        }
        /** 순위 선 이름 (지금 값, 오른쪽 끝) */
        function paintRankTags() {
          const n = last.length;
          if (!ranksOn || !calc || !n || ck < 0 || !calc.ranks[ck] || !calc.vw[ck]) return rk.setData([]);
          const segs = [];
          const span = calc.ranks[ck].short ? spanOf(Hc[ck].t) : null; // 짧은 기록: "상위 20% (152일)"
          for (const q of RQ)
            for (const s of [1, -1]) {
              const px = calc.vw[ck] * (1 + (s * calc.ranks[ck][q]) / 100);
              segs.push({ from: n - 1, to: null, price: px, color: hexA(rankCol(q), Math.min(1, rankA(q) + 0.3)), nudge: true, label: `상위 ${VR.topPct(q)}%${span != null ? ` (${span}일)` : ""}` });
            }
          rk.setData(segs);
        }
        function clearAll() {
          calc = null;
          planned = [];
          vwLine.setData([]);
          for (const r of rLines) r.line.setData([]);
          lv.setData([]);
          rk.setData([]);
          ctx.setMarkers(inst.uid, []);
        }
        /** 봉 i에서 본 판 (그때까지 시작한 마지막 판, 그때의 진행) */
        function roundAtView(v) {
          if (!v || !calc) return null;
          let r = null;
          for (const x of calc.rounds) if (x.i <= v.k) r = x;
          if (!r) return null;
          return { r, run: VR.roundAt(Hc, calc.vw, r, v.k) };
        }
        const gapText = (v) => (v?.gap == null ? "—" : `${pctText(v.gap, 1)}${v.pct != null ? ` = ${inText(v.span)} 중 상위 ${v.pct < 1 ? (v.pct === 0 ? `0% (${inText(v.span)} 중 가장 멂)` : "1% 안") : `${Math.round(v.pct)}%`}` : ""}`);
        const ladderText = (v) => {
          const L = v?.rank ? VR.ladderAt(v.rank, startQ) : null;
          if (!L) return null;
          return `시작 상위 ${startPct}% ±${L.s.toFixed(1)}% · ⑤ ±${L.R[4].toFixed(1)}% · 대응 ±${L.TB.toFixed(1)}% · 끝내기 ±${L.TX.toFixed(1)}%`;
        };
        /** 판 한 줄: "② 참 · ③ 대기 12,345 · 평단 … · 익절 VWMA … · 끝내기 …" */
        function roundText(x, v) {
          const { r, run } = x;
          if (run.end != null && run.end <= v.k) {
            const why = run.why === "tp" ? "○ 익절로 끝" : run.why === "exit" ? "✕ 끝내기로 끝" : "⏱ 30일 정리로 끝";
            return `${why} (${run.net >= 0 ? "+" : "−"}${Math.abs(run.net).toFixed(2)}%, 수수료 뺀 뒤 · 한도 대비)`;
          }
          const nx = run.filled.findIndex((b) => !b);
          const parts = [`${run.base}칸 참${run.resIn ? " + 대응" : ""}`];
          if (nx >= 0) parts.push(`${NUM[nx]} 대기 ${f(run.P[nx])}`);
          else if (r.rule.reserve && !run.resIn) parts.push(`대응 대기 ${f(run.PB)}`);
          if (run.resIn && run.ptrim != null) parts.push(`빼기 ${f(run.ptrim)}`);
          parts.push(`평단 ${f(run.avg)}`, `익절 VWMA ${f(calc.vw[v.k])}`, `끝내기 ${f(run.PX)}`);
          return parts.join(" · ");
        }
        function statsText(k) {
          const done = calc.rounds.filter((r) => r.run.end != null && r.run.end <= k);
          if (!done.length) return "";
          const s = VR.roundStats(done);
          const c = (w) => done.filter((r) => r.run.why === w).length;
          return ` · 지난 판 ○${c("tp")} ✕${c("exit")} ⏱${c("time")} · 평균 ${s.mean >= 0 ? "+" : "−"}${Math.abs(s.mean).toFixed(2)}% (수수료 뺀 뒤)${s.n < 20 ? " (표본 적음)" : ""}`;
        }
        return {
          series: [vwLine, ...rLines.map((r) => r.line)],
          prims: [lv, rk],
          tag: TAG,
          signals: () => planned,
          render(bars, from) {
            last = bars;
            if (!usable()) {
              note = "4시간봉 이하 차트에서만 (15분 · 1시간 · 4시간봉 권장)";
              if (calc) clearAll();
              return;
            }
            const H0 = ctx.htf("4h", BACK);
            if (!H0?.length || !bars.length) {
              note = "4시간봉 읽는 중";
              if (calc) clearAll();
              return;
            }
            const now = nowT();
            let cut = H0.length;
            while (cut > 0 && H0[cut - 1].t >= now) cut--; // 리플레이: 그 시각 뒤 봉은 빼기
            H = cut === H0.length ? H0 : H0.slice(0, cut);
            ck = H.length - 1;
            if (ck >= 0 && !(H[ck].t + 14400 <= now)) ck--; // 맨 끝 4시간봉이 아직 안 끝났으면 그 앞까지
            // 0.65.0: 읽은 4시간봉이 그 종목의 맨 처음부터면 (상장한 지 1년이 안 됨 · cell.js deepHtf) 1년이 안 차도 있는 기록으로 순위
            minN = ctx.htfStart?.("4h") ? VR.VR_MIN : 0;
            const k1 = [H.length, H[0]?.t, ck, H[ck]?.t, H[ck]?.c, minN].join("|");
            const d = ctx.htf("1D");
            const dk = d?.length ? `${d.length}|${d[d.length - 1].t}` : "-";
            const changed = k1 + dk !== hKey;
            if (changed) {
              hKey = k1 + dk;
              Hc = H.slice(0, ck + 1);
              compute();
            }
            const k2 = [bars[0].t, H.length, upColor()].join("|");
            if (changed || k2 !== mKey || !from || !map || bars.length < map.idx.length) {
              mKey = k2;
              map = VR.bucketMap(bars, H, ctx.htfKeyOf("4h"));
              // 짧은 기록인데 아직 모자람: 지금 며칠치 · 며칠 더 (VWMA 100개 + 이격 100개가 차는 4시간봉까지, 지금까지의 봉 간격으로 어림)
              const shortNote = () => {
                const fv0 = calc?.fv ?? -1; // calc가 지워진 뒤(VWMA도 없음)면 −1
                const need = (fv0 >= 0 ? fv0 : D.len - 1) + VR.VR_MIN - ck;
                const per = ck > 0 ? (Hc[ck].t - Hc[0].t) / ck : 14400;
                return `4시간봉이 더 필요해요 (지금 ${Math.floor((Hc[ck].t + 14400 - Hc[0].t) / 86400)}일치 · 약 ${Math.max(1, Math.ceil((need * per) / 86400))}일 더)`;
              };
              if (!calc || calc.vw.every((x) => x == null)) {
                note = ctx.info?.volume === false ? "거래량이 없는 종목이라 VWMA를 못 그려요" : minN > 0 && ck >= 0 ? shortNote() : "4시간봉이 100개보다 적어요";
                clearAll();
                return;
              }
              const fv = calc.fv;
              note = calc.ranks.some(Boolean) ? "" : calc.min > 0 ? shortNote() : `4시간봉 1년치가 필요해요 (지금 ${fv < 0 ? 0 : Math.floor((Hc[ck].t - Hc[fv].t) / 86400)}일)`;
              paintAll(bars);
            } else if (bars.length > map.idx.length) {
              // 같은 4시간봉 안에서 차트 봉만 늘었을 때 (끝난 4시간봉이 바뀌면 위에서 다 다시 그린다): 늘어난 봉만. 실시간 틱은 값이 안 바뀌어 할 일 없음
              const at = map.idx.length;
              map = VR.bucketMap(bars, H, ctx.htfKeyOf("4h"));
              paintLine(vwLine, bars, VR.stepValues(map, calc.vw, ck), ctx.time, at);
              for (const r of rLines) {
                const vals = Hc.map((_, j) => (calc.ranks[j] && calc.vw[j] ? calc.vw[j] * (1 + (r.s * calc.ranks[j][r.q]) / 100) : null));
                paintLine(r.line, bars, VR.stepValues(map, vals, ck), ctx.time, at);
              }
              paintPlans();
            }
            paintRankTags();
          },
          legend(i) {
            const out = [];
            if (!last[i]) return [{ label: "거가중 순환매", value: "—", color: MUTE }];
            const v = calc && usable() ? viewAt(i) : null;
            const x = roundAtView(v);
            const rg = v ? (calc.regs[v.k] ?? null) : null;
            const items = [
              { label: "장세", value: dailyWait ? "일봉 읽는 중" : `${regName(rg)} (일봉 EMA50·200, 전날까지)`, color: regColor(rg) },
              { label: "지금 이격", value: gapText(v), color: "#c9ced6" },
            ];
            const lt = ladderText(v);
            if (lt) items.push({ label: "칸", value: lt, color: "#c9ced6" });
            let vd;
            if (!usable() || note) vd = { kind: "rest", why: note || "—" };
            else if (dailyWait) vd = { kind: "rest", why: `일봉 읽는 중 (장세) · 지금 이격 ${gapText(v)}` };
            else if (x && (x.run.end == null || x.run.end > v.k)) {
              const trend = x.r.kind === "trend";
              vd = { kind: x.r.d > 0 ? "long" : "short", text: `${x.r.d > 0 ? "▲ 롱" : "▼ 숏"} 판${trend ? "" : " · ⚠ 역추세"}`, why: `${trend ? "" : `⚠ ${VR.VR_KIND[x.r.kind]} · 조심 (대응 없이, 끝내기 = 대응 자리) · `}${roundText(x, v)} · 이격 ${gapText(v)}` };
              items.push({ label: "판", value: roundText(x, v), color: ENTRY });
            } else {
              const L = v?.rank ? VR.ladderAt(v.rank, startQ) : null;
              const ended = x && x.run.end != null && v.k - x.run.end <= FRESH ? `${roundText(x, v)} · ` : "";
              vd = { kind: "rest", why: `${ended}지금 이격 ${gapText(v)}${L ? ` · 판은 상위 ${startPct}% (±${L.s.toFixed(1)}%)를 넘어서는 4시간봉에서` : ""}` };
            }
            out.push(...withBadge(p, TAG, vd, items, calc && v ? statsText(v.k) : ""));
            return out;
          },
          // 오른쪽 위 표 (메모 §4): 장세 · 지금 이격(1년 중 상위 몇 %) · 찬 칸 · 평단 · 확정 손익 · 진짜 본절 · 끝내기까지
          panel(i) {
            if (!last[i]) return null;
            const v = calc && usable() && !note ? viewAt(i) : null;
            const rg = v ? (calc.regs[v.k] ?? null) : null;
            const rows = [
              { label: "장세", value: dailyWait ? "일봉 읽는 중" : regName(rg), color: regColor(rg), bold: true, tip: "자기 일봉 EMA50·200, 전날까지 끝난 일봉으로\n강세 = 종가와 EMA50이 둘 다 EMA200 위 · 약세 = 둘 다 아래 · 그 밖 = 전환\n강세 롱 · 약세 숏 = 추세 판 (진하게) · 반대와 전환 = 역추세 판 (흐리게 · 조심 규칙)" },
              { label: "지금 이격", value: v ? gapText(v) : note || "—", color: "#c9ced6", bold: true, tip: "4시간봉 VWMA 100에서 지금 가격이 몇 % 떨어져 있나, 그게 이 종목 지난 1년 4시간봉 중 상위 몇 %인가\n상위 20 %보다 멀어지는 4시간봉에서 판이 시작돼요 (설정에서 30 · 40 %)\n들어갈지는 직접 정해요" },
            ];
            const x = roundAtView(v);
            const open = x && (x.run.end == null || x.run.end > v.k);
            let summary;
            if (!v) summary = note || "—";
            else if (open) {
              const { r, run } = x;
              const be = VR.trueBreakeven(run);
              const px = last[i].c;
              const lim = (D.base + D.res) * Hc[r.i].c;
              rows.push(
                { label: "판", value: `${r.d > 0 ? "▲ 롱" : "▼ 숏"} · ${VR.VR_KIND[r.kind]}${r.kind === "trend" ? "" : " ⚠ 조심"} · ${v.k - r.i}봉째 (4시간)`, color: r.d > 0 ? upColor() : downColor(), tip: r.kind === "trend" ? VR_SCORE.trend : `역추세 · 전환 판 = 대응 없이 기본 5칸만, 끝내기 = 대응 자리\n${VR_SCORE.counter}` },
                { label: "찬 칸", value: `${run.filled.map((b, k) => (b ? NUM[k] : "")).join("")} / 5${run.resIn ? " + 대응 5" : ""} (${run.q}개)`, color: ENTRY, tip: "기본 5칸 (1개씩) + 대응 5개 = 한도 10개\n①은 판이 시작된 4시간봉 종가, ②~⑤는 그 가격에 닿을 때" },
                { label: "평단", value: f(run.avg), color: ENTRY },
                { label: "확정 손익", value: run.trims.length ? `${pctText((run.real / lim) * 100, 2)} (빼기 ${run.trims.length}번, 한도 대비)` : "없음", color: run.real < 0 ? STOP : "#c9ced6", tip: "대응 5개를 빼서 이미 확정한 손익 (수수료 빼기 전, 한도 10개 대비)" },
                { label: "진짜 본절", value: be == null ? "—" : f(be), color: "#c9ced6", tip: "확정 손익까지 넣은 본전 가격 = 평단 − 방향 × 확정 손익 ÷ 남은 수량 (수수료 빼기 전)" },
                { label: "끝내기까지", value: `${f(run.PX)} (${pctText(((run.PX - px) / px) * 100, 1)})`, color: STOP, tip: r.kind === "trend" ? "끝내기 = 1년 상위 1 % 너머 (상위 1 % + (상위 1 % − 상위 5 %))에 닿으면 전부 정리\n판이 시작될 때 가격으로 박아서 안 움직여요" : "역추세 · 전환 판의 끝내기 = 대응 자리 (상위 1 %)" }
              );
              summary = `${r.d > 0 ? "▲ 롱" : "▼ 숏"} 판 · ${run.base}칸${run.resIn ? " + 대응" : ""} · 익절 VWMA ${f(calc.vw[v.k])}`;
            } else {
              const L = v.rank ? VR.ladderAt(v.rank, startQ) : null;
              if (L) rows.push({ label: "판 시작 자리", value: `±${L.s.toFixed(1)}% (상위 ${startPct}%)`, color: "#c9ced6", tip: "이 이격을 넘어서는 4시간봉 종가에서 판이 시작돼요 (아래로 = 롱, 위로 = 숏)" });
              rows.push({ label: "판", value: x ? roundText(x, v) : "아직 없음", color: MUTE });
              summary = `${regName(rg)} · 지금 이격 ${gapText(v)} · 판 없음`;
            }
            // 0.65.0 짧은 기록: 표 맨 아래 경고 한 줄 (판은 흐리게 하지 않는다 — 회의 메모 추천)
            const warn = v?.span != null ? `⚠ 1년치가 없어 ${v.span}일치로 계산 · 기록이 짧을수록 순위가 덜 믿을 만해요` : null;
            return { title: "거가중 순환매", sub: "4시간 VWMA 100", rows, summary, sumTip: "판 · 지금 이격 한 줄 (사라·팔아라가 아니에요)\n레버리지 1배로 한도 10개를 잡아야 버텨요 (채점에서 가장 크게 물림 −30 ~ −38 %)", warn, foot: "끝난 4시간봉 · BTC · ETH로 채점 · 수수료 뺀 뒤" };
          },
        };
      },
    },

    // ── 일목균형표 (0.64.0): 다섯 선 + 양운 · 음운 + 매매 규칙. 계산은 ichimoku.js, 규칙은 docs/회의/2026-12-13_2351_일목균형표.md ──
    ichimoku: {
      short: "일목균형표",
      pane: "price",
      noColor: true,
      noWidth: true,
      params: [
        { key: "l_conv", label: "전환선", def: true, type: "bool", group: "ic_conv", tip: "최근 9봉 (최고가 + 최저가) ÷ 2" },
        { key: "c_conv", label: "색", def: "#26c6da", type: "color", group: "ic_conv" },
        { key: "w_conv", label: "굵기", def: 1, min: 1, max: 4, group: "ic_conv" },
        { key: "l_base", label: "기준선", def: true, type: "bool", group: "ic_base", tip: "최근 26봉 (최고가 + 최저가) ÷ 2 · 중장기 신호의 손절선" },
        { key: "c_base", label: "색", def: "#ffb74d", type: "color", group: "ic_base" },
        { key: "w_base", label: "굵기", def: 1, min: 1, max: 4, group: "ic_base" },
        { key: "l_a", label: "선행스팬 A", def: true, type: "bool", group: "ic_a", tip: "(전환선 + 기준선) ÷ 2를 26칸 앞(25봉 뒤 자리)에\n마지막 봉 뒤 25칸까지 미래 구름도 그려요 (차트를 오른쪽으로 밀면 보여요)" },
        { key: "c_a", label: "색", def: "", type: "color", auto: "up", group: "ic_a" },
        { key: "w_a", label: "굵기", def: 1, min: 1, max: 4, group: "ic_a" },
        { key: "l_b", label: "선행스팬 B", def: true, type: "bool", group: "ic_b", tip: "최근 52봉 (최고가 + 최저가) ÷ 2를 26칸 앞에" },
        { key: "c_b", label: "색", def: "", type: "color", auto: "down", group: "ic_b" },
        { key: "w_b", label: "굵기", def: 1, min: 1, max: 4, group: "ic_b" },
        { key: "l_lag", label: "후행스팬", def: true, type: "bool", group: "ic_lag", tip: "종가를 26칸 뒤(25봉 앞 자리)에" },
        { key: "c_lag", label: "색", def: "#b18cff", type: "color", group: "ic_lag" },
        { key: "w_lag", label: "굵기", def: 1, min: 1, max: 4, group: "ic_lag" },
        { key: "l_cloud", label: "구름", def: true, type: "bool", group: "ic_cloud", tip: "선행스팬 A ≥ B = 양운, A < B = 음운\n기본색은 캔들 색 (한국식 빨강 · 파랑, 미국식 초록 · 빨강)" },
        { key: "c_yang", label: "양운", def: "", type: "color", auto: "up", group: "ic_cloud" },
        { key: "c_yin", label: "음운", def: "", type: "color", auto: "down", group: "ic_cloud" },
        { key: "conv", label: "전환", def: 9, min: 2, max: 300, group: "ic_len", tip: "길이는 트레이딩뷰 기본 9 · 26 · 52 · 26\n바꾸면 신호도 바뀐 길이로 세요 (채점은 기본 길이로만 했어요)" },
        { key: "base", label: "기준", def: 26, min: 2, max: 300, group: "ic_len" },
        { key: "spanB", label: "선행 B", def: 52, min: 2, max: 300, group: "ic_len" },
        { key: "disp", label: "밀기", def: 26, min: 2, max: 300, group: "ic_len" },
        { key: "sig", label: "매매 신호", def: "auto", type: "select", options: [["auto", "자동 (1시간봉 이상 중장기 · 미만 단타)"], ["mid", "중장기"], ["short", "단타"], ["off", "끄기"]], tip: "중장기 = 호전 + 구름 위 + 후행스팬 위로 열림 (숏은 거울), 기준선 넘어 마감이면 정리\n  익절 1/3씩: 경고 캔들(윗꼬리 · 도지 · 장악형) → 전환선 넘어 마감 → 기준선 넘어 마감\n단타 = 호전 + 후행스팬이 그 자리 캔들 위 (숏은 거울), 전환선 넘어 마감이면 전부 정리\n모두 끝난 봉 종가로 정해요" },
        { key: "s_long", label: "롱 신호", def: "auto", type: "select", options: [["auto", "자동 (채점 합격만 켜짐)"], ["on", "켜기"], ["dim", "흐리게 (표시만)"], ["off", "끄기"]], tip: "켜짐 = 화살표 · 계획선 · 리플레이 ⏩ 멈춤 · 📝 주문선\n흐리게 = 옅은 화살표만 (멈추지 않아요)\n자동 = 채점에서 합격한 봉 · 방식만 켜짐 (나머지는 흐리게)" },
        { key: "s_short", label: "숏 신호", def: "auto", type: "select", options: [["auto", "자동 (채점 합격만 켜짐)"], ["on", "켜기"], ["dim", "흐리게 (표시만)"], ["off", "끄기"]], tip: "롱 신호와 같아요 (숏 쪽)" },
        { key: "plan", label: "계획선", def: "all", type: "select", options: [["all", "전부 (지난 신호도)"], ["last", "최근 신호만"], ["off", "끄기 (화살표만)"]], tip: "켜진 신호마다 진입(흰 선) — 판이 끝난 봉에서 멈추고 ○(수수료 뺀 뒤 이익) · ✕(손해)\n1/3씩 판 자리에 ⅓ 점 · 진행 중이면 지금 정리선(기준선 · 단타는 전환선) 주황 점선" },
        { key: "nwave", label: "N파 목표선", def: false, type: "bool", tip: "직전 저점 → 고점 폭을 이번 저점에 더한 가격 (숏은 거울)\n피벗 = 양옆 2봉 · 표시만 (신호 · 정리 규칙에는 안 넣어요)" },
        { key: "table", label: "오른쪽 위 표", def: true, type: "bool", tip: "후행스팬 → 두 선 → 구름 → 할 일 순서로 한 줄씩\n다른 지표 표와 ⇄로 바꿔 봐요" },
        detailParam,
      ],
      color: "#26c6da",
      make(ctx, inst) {
        const p = inst.params;
        const TAG = "일)";
        const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 2 ? Math.round(Number(v)) : d);
        const o = { ...IC.ICHI_DEF, conv: num(p.conv, 9), base: num(p.base, 26), spanB: num(p.spanB, 52), disp: num(p.disp, 26) };
        const sh = o.disp - 1;
        const on = (k) => p[k] ?? true;
        const wid = (k) => Math.max(1, Math.min(4, Math.round(Number(p[k]) || 1)));
        const span = () => TF_SEC[ctx.tf] ?? 60;
        const quiet = { lastValueVisible: false, priceLineVisible: false };
        const C_CONV = p.c_conv || "#26c6da";
        const C_BASE = p.c_base || "#ffb74d";
        const C_LAG = p.c_lag || "#b18cff";
        const colA = () => p.c_a || hexA(upColor(), 0.8);
        const colB = () => p.c_b || hexA(downColor(), 0.8);
        const sConv = on("l_conv") ? ctx.addLine(0, { color: C_CONV, lineWidth: wid("w_conv"), ...quiet }) : null;
        const sBase = on("l_base") ? ctx.addLine(0, { color: C_BASE, lineWidth: wid("w_base"), ...quiet }) : null;
        const sA = on("l_a") ? ctx.addLine(0, { color: colA(), lineWidth: wid("w_a"), ...quiet }) : null;
        const sB = on("l_b") ? ctx.addLine(0, { color: colB(), lineWidth: wid("w_b"), ...quiet }) : null;
        const sLag = on("l_lag") ? ctx.addLine(0, { color: C_LAG, lineWidth: wid("w_lag"), ...quiet }) : null;
        const cloudOn = on("l_cloud");
        const cloud = new IchiCloud(); // 구름 채우기 + 미래 25칸의 A · B 선
        const lv = new Levels(); // 계획선 · N파
        ctx.attach(cloud);
        ctx.attach(lv);
        let last = [];
        let L = null;
        let lKey = "";
        let colKey = "";
        let atr = [];
        let sts = [];
        let key = "";
        let ck = -1;
        let mode = null;
        let sigs = []; // [{i, d, mode, st: "on" | "dim"}]
        let runs = []; // sigs[k]의 판 (끝난 봉 ck까지)
        let planned = [];
        let piv = null;
        const nowT = () => (ctx.replaying ? ctx.replayEnd : Date.now() / 1000);
        const closedIdx = (i) => {
          if (i < 0 || !last[i]) return -1;
          if (i < last.length - 1) return i;
          const now = nowT();
          return now != null && last[i].t + span() <= now ? i : i - 1;
        };
        const f = (x) => (x == null ? "—" : ctx.fmt(x));
        const sideName = (d) => (d > 0 ? "롱" : "숏");
        const auto = () => (p.sig ?? "auto") === "auto";
        /** 이 봉 · 방식 · 방향의 신호: on · dim · off (자동이면 채점 결과) */
        const sideOn = (d, m) => {
          const v = p[d > 0 ? "s_long" : "s_short"] ?? "auto";
          if (v !== "auto") return v;
          return ICHI_PASS[`${ctx.tf}|${m}|${d}`] ? "on" : "dim";
        };
        const exitLine = (m) => (m === "short" ? L.conv : L.base);
        const exitName = (m) => (m === "short" ? "전환선" : "기준선");
        const lagVals = (bars) => bars.map((_, k) => (k + sh < bars.length ? bars[k + sh].c : null));

        function recompute(bars) {
          const n = bars.length;
          atr = C.atr(bars, o.atr);
          sts = IC.states(bars, L, atr, o);
          mode = p.sig === "off" ? null : IC.modeOf(p.sig ?? "auto", span());
          sigs = [];
          runs = [];
          if (mode && ck >= 1) {
            const sides = [1, -1].filter((d) => sideOn(d, mode) !== "off");
            sigs = IC.findSignals(sts, { mode, sides, from: Math.max(1, n - LIM), upto: ck }).map((s) => ({ ...s, st: sideOn(s.d, mode) }));
            runs = sigs.map((s) => IC.runTrade(bars, L, s.i, s.d, mode, { upto: ck, o }));
          }
          planned = [];
          sigs.forEach((s) => {
            if (s.st !== "on") return;
            const entry = bars[s.i].c;
            const line = exitLine(mode)[s.i];
            const ok = line != null && (s.d > 0 ? line < entry : line > entry); // 손절선이 반대쪽이면 📝는 안 깐다 (⏩ 멈춤만)
            planned.push({ i: s.i, short: s.d < 0, entry, stop: ok ? line : null, targets: [], tag: TAG });
          });
          piv = p.nwave ? { hi: C.pivots(bars.map((b) => b.h), 2, 2).hi, lo: C.pivots(bars.map((b) => b.l), 2, 2).lo } : null;
          paintMarks(bars);
          paintPlans(bars);
        }
        /** 봉 k에서 본 마지막 켜진 신호와 그 판 (k까지의 정리만) */
        function tradeAt(k) {
          for (let x = sigs.length - 1; x >= 0; x--) {
            const s = sigs[x];
            if (s.i > k || s.st !== "on") continue;
            const r = runs[x];
            const exits = r.exits.filter((e) => e.j <= k);
            const open = r.end == null || r.end > k;
            return { s, r, exits, open };
          }
          return null;
        }
        const lastDim = (k) => {
          for (let x = sigs.length - 1; x >= 0; x--) if (sigs[x].i <= k && sigs[x].st === "dim") return sigs[x];
          return null;
        };
        function paintMarks(bars) {
          const marks = [];
          const res = [];
          const cnt = planN(p);
          const onIdx = sigs.map((_, k) => k).filter((k) => sigs[k].st === "on");
          const shown = new Set(cnt === Infinity ? onIdx : onIdx.slice(-cnt));
          sigs.forEach((s, k) => {
            const long = s.d > 0;
            const dim = s.st !== "on";
            const col = long ? upColor() : downColor();
            marks.push({ time: ctx.time(bars[s.i].t), position: long ? "belowBar" : "aboveBar", shape: long ? "arrowUp" : "arrowDown", color: dim ? hexA(col, 0.35) : col, text: dim ? "" : `일 ${sideName(s.d)}` });
            if (dim || !shown.has(k)) return;
            const r = runs[k];
            for (const e of r.exits) if (e.j !== r.end) res.push({ time: ctx.time(bars[e.j].t), position: long ? "aboveBar" : "belowBar", shape: "circle", size: 0.5, color: tpColor(), text: "⅓" });
            if (r.end != null) res.push({ time: ctx.time(bars[r.end].t), position: long ? "aboveBar" : "belowBar", shape: "circle", size: 0.5, color: r.net > 0 ? tpColor() : STOP, text: r.net > 0 ? "○" : "✕" });
          });
          ctx.setMarkers(inst.uid, marks);
          ctx.setMarkers(`${inst.uid}:res`, res);
        }
        function nwaveAt(k) {
          if (!piv || k < 0) return null;
          const t = tradeAt(k);
          const st = sts[k];
          const d = t?.open ? t.s.d : st?.tk === "up" ? 1 : st?.tk === "down" ? -1 : 0;
          if (!d) return null;
          const nw = IC.nWave(last, k, d, piv);
          return nw ? { ...nw, d } : null;
        }
        function paintPlans(bars) {
          const segs = [];
          const cnt = planN(p);
          if (mode && cnt > 0) {
            const onIdx = sigs.map((_, k) => k).filter((k) => sigs[k].st === "on");
            for (const k of cnt === Infinity ? onIdx : onIdx.slice(-cnt)) {
              const r = runs[k];
              segs.push({ from: sigs[k].i, to: r.end, price: r.e, color: ENTRY, label: `진입 ${f(r.e)}` });
              const line = exitLine(mode)[ck];
              if (r.end == null && line != null) segs.push({ from: ck, to: null, price: line, color: STOP, dash: true, label: `정리선 (${exitName(mode)}) ${f(line)}` });
            }
          }
          const nw = nwaveAt(ck);
          if (nw) segs.push({ from: nw.from, to: null, price: nw.target, color: tpColor(), dash: true, label: `N파 목표 ${f(nw.target)}` });
          lv.setData(segs);
        }
        function paintLines(bars, from) {
          const t = ctx.time;
          if (sConv) paintLine(sConv, bars, L.conv, t, from);
          if (sBase) paintLine(sBase, bars, L.base, t, from);
          if (sA) paintLine(sA, bars, L.ca, t, from);
          if (sB) paintLine(sB, bars, L.cb, t, from);
          if (sLag) paintLine(sLag, bars, lagVals(bars), t, from ? Math.max(0, from - sh) : from);
          const fillA = cloudOn ? hexA(p.c_yang || upColor(), 0.16) : null;
          const fillB = cloudOn ? hexA(p.c_yin || downColor(), 0.16) : null;
          cloud.setData(
            { ca: L.ca, cb: L.cb, fa: L.fa, fb: L.fb, n: bars.length },
            { fill: cloudOn, yang: fillA, yin: fillB, lineA: sA ? { color: colA(), width: wid("w_a") } : null, lineB: sB ? { color: colB(), width: wid("w_b") } : null }
          );
        }

        // 글자
        const LAG_KO = { up: "위로 열림", down: "아래로 열림", wall: "벽에 막힘 (캔들 · 구름)" };
        const LAGC_KO = { up: "그 자리 캔들 위", down: "그 자리 캔들 아래", wall: "그 자리 캔들 안 (벽)" };
        const TK_KO = { up: "호전 (전환 > 기준)", down: "역전 (전환 < 기준)", flat: "붙음 (0.1 ATR 안 · 호전 · 역전 아님)" };
        const POS_KO = { above: "구름 위", in: "구름 안", below: "구름 아래" };
        const THICK_KO = { thin: "얇음", mid: "보통", thick: "두꺼움" };
        const dirColor = (x) => (x === "up" || x === "above" ? upColor() : x === "down" || x === "below" ? downColor() : MUTE);
        /** 롱 · 숏 조건 ✓✕ (지금 방식 기준) */
        function checks(st, d) {
          const up = d > 0;
          const want = up ? "up" : "down";
          const a = [[st.tk === want, up ? "호전" : "역전"]];
          if (mode === "short") a.push([st.lagC === want, up ? "후행 > 그 자리 고가" : "후행 < 그 자리 저가"]);
          else a.push([st.pos === (up ? "above" : "below"), up ? "구름 위" : "구름 아래"], [st.lag === want, up ? "후행 위로 열림" : "후행 아래로 열림"]);
          const n = a.filter((x) => x[0]).length;
          return { d, n, all: n === a.length, text: `${sideName(d)} 조건 ${a.map(([ok, t]) => `${ok ? "✓" : "✕"}${t}`).join(" ")}` };
        }
        /** 봉 k까지 그 방향의 마지막 신호 (켜짐 · 흐리게) */
        const lastSide = (k, d) => {
          for (let x = sigs.length - 1; x >= 0; x--) if (sigs[x].i <= k && sigs[x].d === d) return sigs[x];
          return null;
        };
        const passText = (m, d) => {
          const k = `${ctx.tf}|${m}|${d}`;
          if (!(k in ICHI_PASS)) return "채점 안 한 봉";
          return ICHI_PASS[k] ? "채점 합격" : "채점 불합격";
        };
        /** 봉 i에서 본 할 일: {kind, text?, why} */
        function verdictAt(i) {
          const k = closedIdx(i);
          const st = k >= 0 ? sts[k] : null;
          if (!st) return { kind: "rest", why: `봉이 모자라요 (선행 B ${o.spanB}봉 + ${sh}칸 + ATR)` };
          if (!mode) return { kind: "rest", why: `매매 신호 꺼짐 · ${POS_KO[st.pos]} · ${TK_KO[st.tk].split(" (")[0]}` };
          const t = tradeAt(k);
          if (t && k - t.s.i <= FRESH && !t.exits.length) {
            const line = exitLine(mode)[k];
            return { kind: t.s.d > 0 ? "long" : "short", text: `${t.s.d > 0 ? "▲ 롱" : "▼ 숏"} 후보 · ${ICHI_MODE[mode]}`, why: `${k === t.s.i ? "방금 조건이 맞았어요" : `${k - t.s.i}봉 전에 조건이 맞았어요`} · 손절 = 종가가 ${exitName(mode)} ${t.s.d > 0 ? "아래" : "위"}로 마감 (지금 ${f(line)})` };
          }
          let why;
          if (t?.open) why = `${sideName(t.s.d)} 진행 중 ${k - t.s.i}봉째${t.exits.length ? ` · 1/3 정리 ${t.exits.length}번` : ""} · 정리선 ${exitName(mode)} ${f(exitLine(mode)[k])}`;
          else if (mode === "mid" && st.pos === "in") why = "구름 안 (중립)";
          else if (st.narrow) why = "두 선 사이 · 간격이 3봉째 좁아져요";
          else {
            const a = checks(st, 1);
            const b = checks(st, -1);
            const c = b.n > a.n ? b : a;
            why = c.text;
            if (c.all) {
              // 조건은 다 맞는데 쉼인 까닭: 신호가 흐리게 · 꺼짐이거나, 신호가 나온 지 오래됨
              const s = lastSide(k, c.d);
              const so = sideOn(c.d, mode);
              if (so === "off") why = `${sideName(c.d)} 조건 다 맞음 · ${sideName(c.d)} 신호를 꺼 두었어요`;
              else if (s && s.st !== "on") why = `${sideName(c.d)} 조건 다 맞음 · ${passText(mode, c.d)}이라 흐리게만 (설정 '${sideName(c.d)} 신호'에서 켜기)`;
              else if (s) why = `${sideName(c.d)} 조건 이어짐 · 신호는 ${k - s.i}봉 전이라 늦었어요`;
            }
          }
          const dm = lastDim(k);
          if (dm && k - dm.i <= FRESH && !why.includes("흐리게")) why += ` · 흐린 ${dm.d > 0 ? "▲" : "▼"} 신호 (${passText(mode, dm.d)}, 표시만)`;
          return { kind: "rest", why };
        }
        function statsText(k) {
          const done = runs.filter((r, x) => sigs[x].st === "on" && r.end != null && r.end <= k);
          if (!done.length) return "";
          const w = done.filter((r) => r.net > 0).length;
          const mean = done.reduce((s, r) => s + r.net, 0) / done.length;
          return ` · 지난 신호 ○${w} ✕${done.length - w} · 평균 ${sgn(mean)} (수수료 뺀 뒤)${done.length < 20 ? " (표본 적음)" : ""}`;
        }

        return {
          series: [sConv, sBase, sA, sB, sLag].filter(Boolean),
          prims: [cloud, lv],
          tag: TAG,
          signals: () => planned,
          render(bars, from) {
            last = bars;
            const n = bars.length;
            if (!n) return;
            const lk = `${bars[0].t}`;
            if (!L || !from || lk !== lKey || L.conv.length > n) {
              L = IC.ichiLines(bars, o);
              lKey = lk;
              from = 0;
            } else IC.ichiLinesTail(bars, L, from, o);
            const ck2 = [upColor(), downColor()].join("|");
            if (ck2 !== colKey) {
              colKey = ck2;
              sA?.applyOptions({ color: colA() });
              sB?.applyOptions({ color: colB() });
            }
            paintLines(bars, from);
            ck = closedIdx(n - 1);
            const k2 = [n, bars[0].t, ck, bars[ck]?.t, bars[ck]?.c, upColor()].join("|");
            if (k2 !== key) {
              key = k2;
              recompute(bars);
            }
          },
          legend(i) {
            if (!last[i] || !L) return [{ label: "일목균형표", value: "—", color: MUTE }];
            const k = closedIdx(i);
            const st = k >= 0 ? sts[k] : null;
            const items = [
              { label: "전환", value: f(L.conv[i]), color: C_CONV },
              { label: "기준", value: f(L.base[i]), color: C_BASE },
              { label: "구름", value: `A ${f(L.ca[i])} · B ${f(L.cb[i])}${st ? ` · ${st.color === "yang" ? "양운" : "음운"}` : ""}`, color: st ? (st.color === "yang" ? upColor() : downColor()) : MUTE },
              { label: "방식", value: mode ? `${ICHI_MODE[mode]}${auto() ? " (자동)" : ""}` : "신호 꺼짐", color: "#c9ced6" },
            ];
            if (st) items.push({ label: "후행스팬", value: mode === "short" ? LAGC_KO[st.lagC] : LAG_KO[st.lag], color: dirColor(mode === "short" ? st.lagC : st.lag) });
            const nw = k === ck ? nwaveAt(k) : null;
            if (nw) items.push({ label: "N파 목표", value: f(nw.target), color: tpColor() });
            return withBadge(p, TAG, verdictAt(i), items, mode ? statsText(k) : "");
          },
          // 오른쪽 위 표 (메모 §3): 후행스팬 → 두 선 → 구름 → 할 일
          panel(i) {
            if (p.table === false || !last[i] || !L) return null;
            const k = closedIdx(i);
            const st = k >= 0 ? sts[k] : null;
            const v = verdictAt(i);
            const rows = [];
            if (!st) rows.push({ label: "할 일", value: v.why, color: MUTE });
            else {
              const lagKey = mode === "short" ? st.lagC : st.lag;
              rows.push(
                { label: "후행스팬", value: mode === "short" ? LAGC_KO[st.lagC] : LAG_KO[st.lag], color: dirColor(lagKey), bold: true, tip: mode === "short" ? "단타: 지금 종가가 25봉 앞 자리 캔들의 고가보다 위 / 저가보다 아래 / 그 안" : "중장기: 지금 종가가 25봉 앞 자리부터 5봉의 최고가와 그 자리 구름 위 끝보다 위 = 위로 열림\n최저가와 구름 아래 끝보다 아래 = 아래로 열림 · 그 밖 = 벽에 막힘" },
                { label: "두 선", value: TK_KO[st.tk], color: dirColor(st.tk), tip: "전환선(9) · 기준선(26) · 차이가 ATR14의 0.1배보다 작으면 붙음" },
                { label: "구름", value: `${POS_KO[st.pos]} · ${st.color === "yang" ? "양운" : "음운"} · ${THICK_KO[st.thick]}${mode === "short" ? " (단타는 안 봐요)" : ""}`, color: dirColor(st.pos), tip: "지금 봉 자리 구름 (26칸 앞에서 그린 것)\n두께 = |A − B| ÷ ATR14: 0.5 미만 얇음 · 1.5 넘으면 두꺼움 (표시만)" },
                { label: "할 일", value: v.text ?? (v.kind === "rest" ? "쉼" : ""), color: v.kind === "long" ? upColor() : v.kind === "short" ? downColor() : MUTE, bold: true, tip: v.why }
              );
              if (mode) rows.push({ label: "채점", value: `롱 ${passText(mode, 1).replace("채점 ", "")} · 숏 ${passText(mode, -1).replace("채점 ", "")}`, color: "#c9ced6", tip: ICHI_SCORE[`${ctx.tf}|${mode}`] ?? "이 봉 · 방식은 채점하지 않았어요 (4시간봉 · 1시간봉 중장기, 15분봉 단타만 채점)\n자동에서는 흐리게 보여요" });
            }
            return { title: "일목균형표", sub: mode ? ICHI_MODE[mode] : "신호 꺼짐", rows, summary: `${v.text ?? "쉼"} · ${v.why}`, sumTip: "끝난 봉 종가 기준 (사라 · 팔아라가 아니에요)", foot: "끝난 봉 · BTC · ETH로 채점 · 수수료 뺀 뒤" };
          },
        };
      },
    },

    // ── 코너스 신호 (2026-12-17): 일봉 추세 + 이틀쯤 세게 되돌린 날. 계산은 connors.js, 채점은 docs/실험기록.md §16 ──
    connors: {
      short: "코너스 신호",
      pane: "price",
      noColor: true,
      params: [
        { key: "split", label: "들어가기", def: "three", type: "select", options: [["three", "3번 나눠서 (0 · −1.5 · −3%)"], ["one", "한 번에"]], tip: "3번 = ① 다음 일봉 시가 · ② 1.5% · ③ 3% 불리한 곳 (같은 크기)\n채점에서는 한 번에가 평균이 더 나았어요: 잘 갈 때 ②③이 안 차서 덜 실려요" },
        shortsParam,
        { key: "plan", label: "계획선", def: "last", type: "select", options: [["last", "지금 판만 (끝났으면 마지막 판)"], ["all", "지난 판도"], ["off", "끄기 (화살표만)"]], tip: "진입 구간 상자 (①②③) · 손절선 (주황) · 익절 구간 상자 (+10%에 절반)\n판이 끝난 날에서 멈춰요 · ○ 이익 ✕ 손해 (수수료 뺀 뒤)" },
        { key: "ma", label: "50일선", def: true, type: "bool", tip: "일봉 50일 이동평균\n종가가 위 + 선이 오르는 중 = 롱만 · 아래 + 내리는 중 = 숏만" },
        { key: "table", label: "오른쪽 위 표", def: false, type: "bool", tip: "추세 · 눌림 · 할 일 · 손절 · 익절 · 지난 성적\n기본은 꺼짐: 표가 진입 · 익절 구간을 가려서요 (딱지 한 줄이 같은 말을 해요)" },
        detailParam,
      ],
      color: "#e9b949",
      make(ctx, inst) {
        const p = inst.params;
        const TAG = "코)";
        const D = CN.CN_DEF;
        const NUM = ["①", "②", "③"];
        const steps = p.split === "one" ? CN.CN_ONE : D.steps;
        const sides = (p.shorts ?? true) ? [1, -1] : [1];
        const hold = ctx.info?.kind === "perp" ? D.days24 : D.daysStock; // 쉬는 날 없는 종목 12일 · 주식 거래일 8일
        const usable = () => ctx.tf === "1D" || !isDailyTf(ctx.tf);
        const sMa = (p.ma ?? true) ? ctx.addLine(0, { color: "#e9b949", lineWidth: 2, title: "50일선", lastValueVisible: false, priceLineVisible: false, autoscaleInfoProvider: () => null }) : null;
        const zone = new Boxes(); // 진입 구간 · 익절 구간
        const lv = new Levels(); // ①②③ · 손절 · 절반 익절
        ctx.attach(zone);
        ctx.attach(lv);
        let last = [];
        let H = []; // 일봉 (맨 끝은 만들어지는 중일 수 있다, 미래 봉은 뺀다)
        let nc = 0; // 끝난 일봉 수
        let S = null; // 끝난 일봉의 50일선 · RSI(2) · 추세 · 신호
        let trades = [];
        let map = null;
        let note = "";
        let key = "";
        let planned = [];
        const f = (x) => (x == null ? "—" : ctx.fmt(x));
        const sideName = (d) => (d > 0 ? "롱" : "숏");
        const sideColor = (d) => (d > 0 ? upColor() : downColor());
        const pct = (x, e) => pctText(((x - e) / e) * 100, 1);
        const nowT = () => (ctx.replaying ? ctx.replayEnd : Date.now() / 1000);
        const dayOf = (t) => (ctx.htfKeyOf ? ctx.htfKeyOf("1D")(t) : t);
        /** 종목 시간대의 지금 (일봉 시각 = 그 날짜 0시와 비교) */
        const localNow = () => {
          const t = nowT();
          return t == null ? null : t + tzOffset(ctx.info?.dayTz ?? ctx.info?.tz ?? "UTC", t);
        };
        const regular = (t) => !ctx.isRegular || ctx.isRegular(t);
        /** 차트 봉 a~z로 만든 하루 봉 */
        function dayBar(t, a, z) {
          let b = null;
          for (let i = a; i <= z; i++) {
            const x = last[i];
            if (ctx.tf !== "1D" && !regular(x.t)) continue;
            if (!b) b = { t, o: x.o, h: x.h, l: x.l, c: x.c };
            else {
              if (x.h > b.h) b.h = x.h;
              if (x.l < b.l) b.l = x.l;
              b.c = x.c;
            }
          }
          return b;
        }
        /** 쓸 일봉과 끝난 일봉 수. 일봉 차트는 자기 봉, 분봉은 ctx.htf("1D"). 리플레이면 오늘 봉은 차트 봉으로 다시 묶는다 (미래 안 보게) */
        function loadDaily(bars) {
          let d = bars;
          const now = localNow();
          if (ctx.tf !== "1D") {
            const h = ctx.htf("1D");
            if (!h?.length) return false;
            d = h;
            if (now != null) {
              const today = Math.floor(now / 86400) * 86400;
              let cut = h.length;
              while (cut > 0 && h[cut - 1].t > today) cut--;
              d = cut === h.length ? h : h.slice(0, cut);
              if (ctx.replaying) {
                const had = d.length && d[d.length - 1].t === today ? d[d.length - 1] : null;
                if (had) d = d.slice(0, -1);
                let a = bars.length;
                while (a > 0 && dayOf(bars[a - 1].t) === today) a--;
                const t = a < bars.length ? dayBar(today, a, bars.length - 1) : null;
                if (t) d = d.concat({ ...t, o: had?.o ?? t.o });
              }
            }
          }
          H = d;
          nc = H.length;
          // 하루가 끝나는 때: 24시간 종목 = 다음 날 0시 · 주식 = 정규장 끝 (실시간은 늦게 오는 시세 때문에 20분 더)
          const end = ctx.info?.rth ? ctx.info.rth[1] + (ctx.replaying ? 0 : 1200) : 86400;
          if (nc && now != null && H[nc - 1].t + end > now) nc--;
          return true;
        }
        const firstBar = (j) => (j < H.length && map.firstOf[j] >= 0 ? map.firstOf[j] : null);
        const lastBar = (j) => (j < H.length && map.lastOf[j] >= 0 ? map.lastOf[j] : null);
        /** 날 j 안에서 가격 px에 처음 닿은 차트 봉 (못 찾으면 그날 마지막 봉) */
        function touch(j, px, up) {
          const z = lastBar(j);
          if (z == null) return null;
          for (let i = map.firstOf[j]; i <= z; i++) if ((ctx.tf === "1D" || regular(last[i].t)) && (up ? last[i].h >= px : last[i].l <= px)) return i;
          return z;
        }
        const endBar = (r) => {
          const x = r.exits[r.exits.length - 1];
          return x.why === "time" ? lastBar(x.j) : touch(x.j, x.px, x.why === "tp" ? r.d > 0 : r.d < 0);
        };
        function paintMarks(bars) {
          const marks = [];
          const put = (i, above, shape, color, text, size) => i != null && marks.push({ time: ctx.time(bars[i].t), position: above ? "aboveBar" : "belowBar", shape, color, text, ...(size ? { size } : {}) });
          for (const r of trades) {
            const long = r.d > 0;
            put(lastBar(r.i), !long, long ? "arrowUp" : "arrowDown", sideColor(r.d), `코 ${sideName(r.d)}`);
            for (const x of r.fills) if (x.k) put(touch(x.j, x.px, !long), !long, "circle", ENTRY, NUM[x.k], 0.5);
            for (const x of r.exits) if (x.why === "tp" && x.j !== r.end) put(touch(x.j, x.px, long), long, "circle", tpColor(), "½", 0.5);
            if (r.end != null) {
              const win = r.net > 0;
              put(endBar(r), long === win, "circle", win ? tpColor() : STOP, win ? "○" : "✕", 0.5);
            }
          }
          marks.sort((a, b) => a.time - b.time);
          ctx.setMarkers(inst.uid, marks);
        }
        /** 차트에 보이는 판: 시작한 날이 차트 안 (또는 차트 첫 봉 앞에서 시작해 아직 안 끝난 것) */
        function startBar(r) {
          if (r.est) return last.length - 1;
          const a = firstBar(r.j);
          if (a != null) return a;
          const e = r.end == null ? last.length - 1 : lastBar(r.end);
          return H[r.j].t < dayOf(last[0].t) && e != null ? 0 : null;
        }
        function paintPlan() {
          const boxes = [];
          const segs = [];
          const cnt = planN(p);
          const list = cnt ? trades.map((r) => ({ r, from: startBar(r) })).filter((x) => x.from != null).slice(-cnt) : [];
          for (const { r, from } of list) {
            const to = r.end == null ? null : endBar(r); // 차트 밖에서 끝났으면 null = 오른쪽 끝까지
            const live = r.end == null;
            const text = live || list.length === 1; // 지난 판도 볼 때 끝난 판은 글자 없이 (②③ · ½ · ○ ✕ 표시가 대신)
            const deep = r.P[r.P.length - 1];
            if (r.P.length > 1) boxes.push({ from, to, hi: Math.max(r.e, deep), lo: Math.min(r.e, deep), color: ENTRY, label: "" });
            boxes.push({ from, to, hi: Math.max(r.e, r.tp), lo: Math.min(r.e, r.tp), color: tpColor(), label: "" });
            r.P.forEach((px, k) => {
              const on = r.fills.some((x) => x.k === k);
              const off = !on && (r.end != null || r.took); // 안 차고 끝난 칸
              segs.push({ from, to, price: px, color: off ? hexA(ENTRY, 0.4) : ENTRY, width: k ? 1 : 2, dash: !on, nudge: true, label: !text ? "" : `${NUM[k]} 진입 ${f(px)}${k ? ` (${pct(px, r.e)})` : r.est ? " (다음 일봉 시가)" : ""}${off ? " 안 참" : live && !on && !r.est ? " 대기" : ""}` });
            });
            segs.push({ from, to, price: r.stop, color: STOP, width: 2, dash: true, nudge: true, label: text ? `손절 ${f(r.stop)} (${pct(r.stop, r.e)}) 전부` : "" });
            segs.push({ from, to, price: r.tp, color: tpColor(), width: 2, dash: !r.took, nudge: true, label: text ? `익절 ${f(r.tp)} (${pct(r.tp, r.e)}) 절반 · 나머지 ${hold}일째` : "" });
          }
          zone.setData(boxes);
          lv.setData(segs);
        }
        function clearAll() {
          S = null;
          trades = [];
          planned = [];
          key = "";
          sMa?.setData([]);
          zone.setData([]);
          lv.setData([]);
          ctx.setMarkers(inst.uid, []);
        }
        /** 차트 봉 i에서 본 것 (미래 안 봄): k = 끝난 마지막 일봉, r = 그때의 마지막 판 */
        function viewAt(i) {
          if (!S || !map || !last[i]) return null;
          const j = map.idx[i];
          if (j < 0) return null;
          const now = i >= last.length - 1 && j === H.length - 1;
          const n = now ? nc : j < nc && map.lastOf[j] === i ? j + 1 : j;
          const k = n - 1;
          if (k < 0) return null;
          let r = null;
          for (const x of trades) if (x.i <= k) r = x;
          if (r && !now) {
            const part = n === j ? dayBar(H[j].t, map.firstOf[j], i) : null;
            const arr = H.slice(0, n);
            if (part) arr.push(part);
            r = CN.runTrade(arr, r.i, r.d, { steps, hold, closed: n });
          }
          return { k, r, trend: S.trend[k], rsi: S.rsi[k], ready: S.ma[k] != null && k >= D.ma + D.slope - 1 };
        }
        const WHY = { sl: "손절", tp: "익절", time: "날짜 정리" };
        const filled = (r) => (r.P.length > 1 ? `${r.fills.map((x) => NUM[x.k]).join("")} 참` : "들어감");
        const trendText = (v) => (!v.ready ? "일봉이 55개는 있어야 해요" : v.trend > 0 ? "▲ 오름 (50일선 위 · 선도 오름)" : v.trend < 0 ? "▼ 내림 (50일선 아래 · 선도 내림)" : "애매 (50일선과 방향이 안 맞음)");
        const waitText = (v) =>
          !v.ready ? trendText(v)
          : v.trend > 0 ? `오름 추세 · 세게 눌리면 롱 (RSI2 지금 ${v.rsi.toFixed(0)} → ${D.lo} 아래)`
          : v.trend < 0 ? (sides.length > 1 ? `내림 추세 · 세게 튀면 숏 (RSI2 지금 ${v.rsi.toFixed(0)} → ${D.hi} 위)` : "내림 추세 · 롱은 쉬어요 (숏 신호 꺼짐)")
          : "추세가 애매해서 쉬어요";
        /** 딱지: 후보 = 신호가 막 떠서 아직 ① 전이거나 ① 들어간 첫날. 그 뒤는 들고 있는 중 */
        function verdict(v) {
          if (!v) return { kind: "rest", why: note || "—" };
          const r = v.r;
          if (r && r.end == null) {
            const kind = r.d > 0 ? "long" : "short";
            const ar = r.d > 0 ? "▲" : "▼";
            if (r.est) return { kind, text: `${ar} ${sideName(r.d)} 후보`, why: `방금 일봉에서 신호 · 다음 일봉 시가에 ① · 손절 ${pct(r.stop, r.e)} · 익절 ${pct(r.tp, r.e)} 절반` };
            const base = `${filled(r)} · 평단 ${f(r.avg)} · 손절 ${f(r.stop)} · ${r.took ? "절반 익절함" : `익절 ${f(r.tp)}`}`;
            if (r.days <= 1) return { kind, text: `${ar} ${sideName(r.d)} 후보 · 첫날`, why: base };
            return { kind, text: `${ar} ${sideName(r.d)} 들고 있는 중 ${r.days}/${hold}일`, why: `${base} · 새로 들어가긴 늦었어요` };
          }
          let why = waitText(v);
          if (r && v.k - r.end < FRESH) why = `방금 ${sideName(r.d)} 판은 ${WHY[r.exits[r.exits.length - 1].why]}로 끝 (${sgn(r.net)}) · ${why}`;
          return { kind: "rest", why };
        }
        const statsAt = (v) => CN.stats(trades.filter((r) => r.end != null && r.end <= v.k));
        const statShort = (v) => {
          const s = statsAt(v);
          return s.n ? `○${s.win} ✕${s.lose} · 평균 ${sgn(s.mean)}${s.n < 20 ? " (표본 적음)" : ""}` : "";
        };
        return {
          series: [sMa].filter(Boolean),
          prims: [zone, lv],
          tag: TAG,
          signals: () => planned,
          render(bars, from) {
            last = bars;
            note = !usable() ? "일봉과 그보다 작은 봉에서만 나와요" : "";
            if (note || !bars.length || !loadDaily(bars)) {
              note ||= "일봉 읽는 중";
              if (S) clearAll();
              return;
            }
            const k1 = [H.length, H[0]?.t, nc, H[nc - 1]?.t, H[nc - 1]?.c, bars[0].t].join("|");
            const fresh = !S || !from || k1 !== key || !map;
            if (fresh) S = CN.series(H.slice(0, nc));
            if (fresh || map.idx.length !== bars.length) map = VR.bucketMap(bars, H, ctx.tf === "1D" ? undefined : dayOf);
            const opt = { steps, hold, closed: nc };
            let redo = fresh;
            if (fresh) {
              key = k1;
              trades = CN.findTrades(H, S.sig, { ...opt, sides });
              if (sMa) paintLine(sMa, bars, VR.stepValues(map, S.ma, nc - 1), ctx.time, 0);
            } else {
              if (sMa) paintLine(sMa, bars, VR.stepValues(map, S.ma, nc - 1), ctx.time, from);
              // 만들어지는 일봉이 움직일 때는 안 끝난 마지막 판만 다시 본다
              const r = trades[trades.length - 1];
              if (r && (r.end == null || r.end >= nc)) {
                const x = CN.runTrade(H, r.i, r.d, opt);
                redo = [x.e, x.fills.length, x.exits.length].join() !== [r.e, r.fills.length, r.exits.length].join();
                trades[trades.length - 1] = x;
              }
            }
            if (!redo) return;
            paintMarks(bars);
            paintPlan();
            planned = trades
              .map((r) => ({ r, i: lastBar(r.i) }))
              .filter((x) => x.i != null)
              .map(({ r, i }) => ({ i, short: r.d < 0, entry: r.e, stop: r.stop, targets: [{ label: "절반 익절", price: r.tp }], tag: TAG }));
          },
          legend(i) {
            if (!last[i]) return [{ label: "코너스 신호", value: "—", color: MUTE }];
            const v = viewAt(i);
            const items = v
              ? [
                  { label: "50일선", value: f(S.ma[v.k]), color: "#e9b949" },
                  { label: "추세", value: trendText(v), color: v.trend ? sideColor(v.trend) : MUTE },
                  { label: "RSI(2)", value: v.rsi == null ? "—" : v.rsi.toFixed(1), color: "#c9ced6" },
                ]
              : [];
            const st = v ? statShort(v) : "";
            return withBadge(p, TAG, verdict(v), items, st ? ` · 지난 신호 ${st}` : "");
          },
          panel(i) {
            if (!p.table || !last[i]) return null;
            const v = viewAt(i);
            const b = verdict(v);
            const rows = [];
            if (!v) rows.push({ label: "할 일", value: b.why, color: MUTE });
            else {
              const r = v.r && v.r.end == null ? v.r : null;
              rows.push(
                { label: "추세", value: trendText(v), color: v.trend ? sideColor(v.trend) : MUTE, bold: true, tip: "끝난 일봉 종가와 50일선 · 50일선이 5일 전보다 위인지 아래인지\n오름이면 롱만, 내림이면 숏만 봐요" },
                { label: "눌림", value: v.rsi == null ? "—" : `RSI(2) ${v.rsi.toFixed(0)} (롱 ${D.lo} 아래 · 숏 ${D.hi} 위)`, color: "#c9ced6", tip: "최근 이틀쯤의 오르내림을 0~100으로 잰 값\n0에 가까우면 세게 빠진 것, 100에 가까우면 세게 튄 것" },
                { label: "할 일", value: b.text ?? "쉼", color: b.kind === "rest" ? MUTE : sideColor(b.kind === "long" ? 1 : -1), bold: true, tip: b.why }
              );
              if (r) {
                rows.push({ label: "진입", value: r.P.map((_, k) => `${NUM[k]} ${r.fills.some((x) => x.k === k) ? "✓" : r.took ? "취소" : r.est ? "예정" : "대기"}`).join(" · "), color: ENTRY, tip: "① 다음 일봉 시가 · ② ①에서 1.5% · ③ 3% 불리한 곳 (같은 크기)\n✓ = 들어감 · 대기 = 그 가격에 닿으면 · 예정 = 다음 일봉이 열리면" });
                rows.push(
                  { label: "손절", value: `${f(r.stop)} (${pct(r.stop, r.e)}) 전부`, color: STOP, tip: "①에서 5% 불리한 곳에 닿으면 전부 정리" },
                  { label: "익절", value: `${f(r.tp)} (${pct(r.tp, r.e)}) ${r.took ? "절반 정리함" : "절반"}`, color: tpColor(), tip: `①에서 10% 이익이면 절반 정리 (안 찬 칸은 취소)\n나머지 절반은 ${hold}일째 일봉 종가에 정리` },
                  { label: "남은 날", value: r.est ? `${hold}일` : `${Math.max(0, hold - r.days)}일 (지금 ${r.days}일째)`, color: "#c9ced6" }
                );
              }
              const st = statShort(v);
              if (st) rows.push({ label: "지난 신호", value: st, color: "#c9ced6", tip: CN_SCORE });
            }
            return { title: "코너스 신호", sub: "일봉 · 며칠 들고 가기", rows, summary: b.kind === "rest" ? `쉼 · ${b.why}` : `${b.text} · ${v.r.est ? "다음 일봉 시가에 ①" : v.r.days <= 1 ? filled(v.r) : "새로 들어가긴 늦었어요"}`, sumTip: "끝난 일봉 기준 (사라 · 팔아라가 아니에요)", foot: "끝난 일봉으로만 · 수수료 0.1% 뺀 뒤 · 참고용" };
          },
        };
      },
    },

    // ── 공통 1. 손익 계획선 ──
    rplan: {
      short: "계획선",
      pane: "price",
      noColor: true,
      params: [
        { key: "side", label: "방향", def: "auto", type: "select", options: [["auto", "자동 (20선 위면 롱)"], ["long", "롱"], ["short", "숏"]] },
        { key: "stopMode", label: "손절 자리", def: "swing", type: "select", options: [["swing", "직전 저점·고점"], ["atr", "ATR 배수"], ["bar", "앞 봉 저가·고가"]], tip: "직전 저점·고점: 가장 가까운 꼭짓점 바로 너머 (근거가 깨지는 자리)\nATR 배수: 지금 가격에서 평소 한 봉 폭의 몇 배\n앞 봉 저가·고가: 바로 앞 봉 너머 (아주 짧은 손절)" },
        { key: "swingN", label: "꼭짓점 양옆 봉", def: 3, min: 1, max: 20, tip: "양옆으로 이만큼의 봉보다 낮아야(높아야) 저점(고점)으로 쳐요. 키우면 더 큰 저점을 잡아요" },
        { key: "atrMult", label: "ATR 배수", def: 1.5, min: 0.1, max: 10, step: 0.1 },
        { key: "risk", label: "잃어도 되는 돈", def: 100, min: 1, max: 10000000, step: 10, tip: "손절에 닿았을 때 잃을 돈 (이 종목의 통화 그대로)\n수량 = 이 돈 ÷ 손절까지 거리. 수수료·미끄러짐은 넣지 않은 값이에요" },
        { key: "r3", label: "3R까지", def: true, type: "bool" },
      ],
      color: "#e8eaed",
      make(ctx, inst) {
        const p = inst.params;
        const lv = new Levels();
        ctx.attach(lv);
        let pl = null;
        return {
          series: [],
          prims: [lv],
          render(bars) {
            pl = null;
            const n = bars.length;
            if (n < 30) return lv.setData([]);
            const tick = tickOf(ctx);
            const entry = bars[n - 1].c;
            let side = p.side;
            if (side === "auto") side = entry >= (lastOf(C.sma(closes(bars.slice(-40)), 20)) ?? entry) ? "long" : "short";
            const long = side === "long";
            let stop = null;
            let from = Math.max(0, n - 12);
            if (p.stopMode === "atr") {
              const a = lastOf(C.atr(bars.slice(-200), 14));
              if (a > 0) stop = long ? entry - p.atrMult * a : entry + p.atrMult * a;
            } else if (p.stopMode === "bar") {
              stop = long ? bars[n - 2].l - tick : bars[n - 2].h + tick;
              from = n - 2;
            } else {
              const off = Math.max(0, n - 400);
              const sw = S.swingPoints(bars.slice(off), Math.max(1, Math.round(p.swingN)));
              for (let k = sw.length - 1; k >= 0; k--) {
                const x = sw[k];
                if (long ? x.kind === "L" && x.p < entry : x.kind === "H" && x.p > entry) {
                  stop = long ? x.p - tick : x.p + tick;
                  from = x.i + off;
                  break;
                }
              }
            }
            pl = stop == null ? null : S.tradePlan(side, entry, stop, p.risk, p.r3 ? [1, 2, 3] : [1, 2]);
            lv.setData(pl ? planSegs(ctx, { i: from, entry, stop, targets: pl.targets.map((t) => ({ label: `${t.k}R`, price: t.price })) }) : []);
          },
          legend: () =>
            pl
              ? [
                  { label: `${pl.side === "long" ? "▲ 롱" : "▼ 숏"} 계획`, value: `진입 ${ctx.fmt(pl.entry)} · 손절 ${ctx.fmt(pl.stop)} (−${pl.distPct.toFixed(2)}%)`, color: pl.side === "long" ? upColor() : downColor() },
                  { label: "수량", value: `${qtyText(pl.qty)} (약 ${money(pl.notional)}) · 손절 시 −${money(p.risk)}`, color: ENTRY },
                ]
              : [{ label: "계획선", value: "손절 자리를 못 찾았어요 (꼭짓점 봉 수를 줄이거나 ATR 방식으로)", color: "#a0a6ae" }],
        };
      },
    },

    // ── 공통 2. 국면 신호등 (보조 창) ──
    regime: {
      short: "신호등",
      pane: "sub",
      params: [{ key: "tf", label: "기준 봉", def: "", type: "tf" }, detailParam],
      color: "#f5c542",
      make(ctx, inst) {
        const p = inst.params;
        const pane = ctx.newPane();
        const hs = ctx.addHist(pane, { priceFormat: { type: "price", precision: 0, minMove: 1 } });
        hs.createPriceLine({ price: 3, color: hexA(upColor(), 0.5), lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
        hs.createPriceLine({ price: -3, color: hexA(downColor(), 0.6), lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
        const NAMES = [["six", "6선"], ["s50", "50·200"], ["e20", "20선"], ["stage", "4단계"], ["ai", "봉 읽기"]];
        const code = (s) => (s === "up" ? 1 : s === "down" ? -1 : 0);
        const compute = (src) => {
          const cl = closes(src);
          const atr = C.atr(src, 14);
          const m = Object.fromEntries([7, 21, 60, 50, 200, 20].map((n) => [n, C.sma(cl, n)]));
          const ai = S.alwaysIn(src, C.ema(cl, 20));
          const r = { six: [], s50: [], e20: [], stage: [], ai, sum: [] };
          for (let i = 0; i < src.length; i++) {
            r.six[i] = code(S.sixState(m[7][i], m[21][i], m[60][i], atr[i]));
            r.s50[i] = code(S.s50State(cl[i], m[50][i], m[200][i]));
            r.e20[i] = code(S.e20State(cl[i], m[20][i], m[20][i - 5], atr[i]));
            const stg = S.stageOf(cl[i], m[50][i], m[50][i - 5], m[200][i]);
            r.stage[i] = stg === 2 ? 1 : stg === 4 ? -1 : 0;
            r.sum[i] = m[60][i] == null ? null : r.six[i] + r.s50[i] + r.e20[i] + r.stage[i] + r.ai[i];
          }
          return r;
        };
        let r = null;
        return {
          series: [hs],
          render(bars, from) {
            const mode = tfMode(p.tf, ctx.tf);
            if (mode === "lower") r = null;
            else if (mode === "htf") {
              const htf = ctx.htf(p.tf);
              const h = htf ? compute(htf) : null;
              r = h ? Object.fromEntries(Object.entries(h).map(([k, v]) => [k, mapHtf(bars, htf, v, htfOpt(ctx, p.tf))])) : null;
            } else r = compute(bars);
            const sum = r?.sum ?? [];
            paintHist(hs, bars, sum, ctx.time, from, (i) => (sum[i] > 0 ? rgba(upColor(), sum[i] >= 3 ? 0.85 : 0.4) : sum[i] < 0 ? rgba(downColor(), sum[i] <= -3 ? 0.9 : 0.45) : "rgba(160,166,174,0.4)"));
          },
          legend(i) {
            const tag = tfMode(p.tf, ctx.tf) === "htf" ? ` (${ctx.tfName(p.tf)})` : "";
            if (!r || r.sum[i] == null) return [{ label: `국면 신호등${tag}`, value: tfMode(p.tf, ctx.tf) === "lower" ? "이 봉에선 숨김" : "—", color: inst.color }];
            const items = [{ label: `국면 신호등${tag}`, value: "", color: inst.color }];
            let up = 0;
            let dn = 0;
            for (const [k, name] of NAMES) {
              const v = r[k][i] ?? 0;
              if (v > 0) up++;
              if (v < 0) dn++;
              items.push({ label: `${name} ${v > 0 ? "▲" : v < 0 ? "▼" : "–"}`, value: "", color: v > 0 ? upColor() : v < 0 ? downColor() : "#a0a6ae" });
            }
            items.push({ label: up >= 4 ? `→ 롱 쪽 ${up}/5` : dn >= 4 ? `→ 숏 쪽 ${dn}/5` : `→ 엇갈림 (롱 ${up} · 숏 ${dn}) 쉬는 쪽`, value: "", color: up >= 4 ? upColor() : dn >= 4 ? downColor() : "#a0a6ae" });
            const v = up >= 4 ? { kind: "long", text: "▲ 롱 쪽", why: `다섯 방식 중 ${up}개가 롱` } : dn >= 4 ? { kind: "short", text: "▼ 숏 쪽", why: `다섯 방식 중 ${dn}개가 숏` } : { kind: "rest", why: `방식들이 엇갈려요 (롱 ${up} · 숏 ${dn})` };
            return withBadge(p, `공)${tag}`, v, items);
          },
        };
      },
    },

    // ── 6선 자리 ──
    sixma: {
      short: "6선",
      pane: "price",
      noColor: true,
      params: [
        { key: "base", label: "계획 봉", def: "4h", type: "select", options: [["", "차트 봉 그대로"], ["1h", "1시간봉"], ["4h", "4시간봉"], ["1D", "일봉"]], tip: "자리를 정하는 큰 봉이에요 (기본 4시간봉)\n차트가 이 봉이거나 더 크면: 6선과 자리(지지·저항)를 그려요\n차트가 더 작으면(예: 5분봉): 이 봉의 선을 자리로 깔고, 작은 봉의 7·21선으로 진입 신호를 찾아요" },
        { key: "gap", label: "7선 이격 %", def: 0.6, min: 0.1, max: 5, step: 0.1, tip: "작은 봉에서 7선과 이만큼 벌어지며 꽂혀야 '힘이 실렸다'고 봐요\n비트코인 기준 0.6~1.2%. 덜 움직이는 종목은 줄이세요" },
        { key: "near", label: "자리 근처 %", def: 0.3, min: 0.05, max: 3, step: 0.05, tip: "가격이 자리(큰 봉 이평선)에서 이 % 안에 들어와야 신호를 찾아요" },
        { key: "marks", label: "첫 닿음 표시", def: true, type: "bool", tip: "한동안(20봉) 안 닿았던 이평선에 처음 닿은 봉을 표시해요\n'(약)' = 캔들이 간 게 아니라 이평선이 다가와 닿은 것" },
        { key: "zones", label: "매물대(자동·참고)", def: true, type: "bool", tip: "여러 봉이 같은 값에서 막히던 좁은 구간을 몸통 큰 봉이 뚫은 자리 = 손바뀜 자리(저항 → 지지, 지지 → 저항)\n아직 다시 안 닿은 것만 주황 선으로 그려요 (첫 리테스트가 가장 세다)\n기계가 찾은 근사치예요. 직접 그은 매물대가 더 정확해요" },
        { key: "daily", label: "일봉 이평 겹침 세기", def: true, type: "bool", tip: "지지·저항 자리에 일봉 이평선(21·60·120·224·365)이 같이 있으면 '근거 겹침'으로 세요" },
        { key: "both", label: "큰 방향 반대 신호도", def: false, type: "bool", tip: "끄면(기본): 계획 봉이 정배열이면 롱 신호만, 역배열이면 숏 신호만 보여요" },
        linesParam, detailParam,
        { key: "tags", label: "눈금에 이름표", def: true, type: "bool" },
        { key: "fit", label: "선 때문에 화면 안 늘림", def: true, type: "bool", tip: "켜면(기본): 멀리 있는 선(224·365) 때문에 캔들이 납작해지지 않아요. 대신 화면 밖 선은 안 보여요" },
      ],
      color: "#b18cff",
      make(ctx, inst) {
        const p = inst.params;
        const w = inst.width ?? 1;
        const trig = tfMode(p.base, ctx.tf) === "htf";
        const noFit = p.fit ? { autoscaleInfoProvider: () => null } : {};
        const lv = new Levels();
        ctx.attach(lv);
        const baseName = BASE_KO[p.base] ?? "";
        const big = SIX.filter((x) => !trig || x.n !== 7).map((x) => ({ ...x, name: trig ? `${baseName} ${x.n}` : `${x.n}`, vals: [], s: ctx.addLine(0, { color: x.color, lineWidth: Math.min(4, w + (trig || x.n >= 120 ? 1 : 0)), lastValueVisible: !!p.tags, title: p.tags ? (trig ? `${baseName} ${x.n}` : `${x.n}`) : "", ...noFit }) }));
        const small = trig ? [7, 21].map((n, k) => ({ n, vals: [], color: hexA(SIX[k].color, 0.75), s: ctx.addLine(0, { color: hexA(SIX[k].color, 0.75), lineWidth: 1 }) })) : [];
        let last = [];
        let atr = [];
        let hst = []; // 작은 봉 모드: 계획 봉의 국면 (봉별)
        let evs = [];
        let planned = []; // 계획선을 그리는 신호 = 딱지 성적·자동 멈춤·주문선이 쓰는 신호
        let outs = []; // planned마다 결과 {k, win}
        let info = null; // 지지·저항 요약 (맨 끝 봉)
        let dayLv = [];
        let zoneLv = []; // 아직 안 닿은 매물대 [{name, v}]
        const ZONE = "#ffb020";
        /** 매물대 찾기 (최근 LIM봉) → 봉 번호를 원래대로 */
        const zonesOf = (src) => {
          const x = win(src, C.atr(src, 14));
          return S.findZones(x.bars, x.arrs[0]).map((z) => ({ ...z, i: z.i + x.off, s: z.s + x.off, test: z.test < 0 ? -1 : z.test + x.off }));
        };
        const stateAt = (i) => (trig ? hst[i] ?? null : S.sixState(big[0].vals[i], big[1].vals[i], big[2].vals[i], atr[i]));

        function levelsNow(bars) {
          const n = bars.length;
          const c = bars[n - 1].c;
          const mine = big.filter((L) => L.n !== 7 && L.vals[n - 1] != null).map((L) => ({ name: `${L.name}선`, v: L.vals[n - 1] }));
          const all = [...mine, ...dayLv, ...zoneLv];
          const near = (x) => all.filter((y) => y !== x && Math.abs(y.v / x.v - 1) * 100 <= p.near * 2).map((y) => y.name);
          const below = mine.filter((x) => x.v < c).sort((a, b) => b.v - a.v).slice(0, 2);
          const above = mine.filter((x) => x.v >= c).sort((a, b) => a.v - b.v).slice(0, 2);
          return { c, below: below.map((x) => ({ ...x, with: near(x) })), above: above.map((x) => ({ ...x, with: near(x) })) };
        }

        return {
          series: [...big.map((L) => L.s), ...small.map((L) => L.s)],
          prims: [lv],
          tag: "비) 6선 자리",
          signals: () => (trig ? planned : []),
          render(bars, from) {
            last = bars;
            const n = bars.length;
            const cl = closes(bars);
            atr = C.atr(bars, 14);
            const marks = [];
            const segs = [];
            evs = [];
            if (!trig) {
              for (const L of big) {
                L.vals = C.sma(cl, L.n);
                paintLine(L.s, bars, L.vals, ctx.time, from);
              }
              if (p.marks) {
                for (const L of big) {
                  if (L.n === 7) continue;
                  for (const t of S.firstTouches(bars, L.vals)) marks.push(mark(ctx, bars, t.i, t.side === "sup", `${L.n} 첫 닿음${t.strong ? "" : " (약)"}`, L.color));
                }
              }
              zoneLv = [];
              if (p.zones) {
                const zs = zonesOf(bars);
                for (const z of zs) if (z.test >= 0) marks.push(mark(ctx, bars, z.test, z.kind === "sup", "매물대 리테", ZONE));
                const c = bars[n - 1].c;
                const open = zs.filter((z) => z.test < 0).sort((a, b) => Math.abs(a.level - c) - Math.abs(b.level - c)).slice(0, 4);
                for (const z of open) {
                  zoneLv.push({ name: "매물대", v: z.level });
                  segs.push({ from: z.s, to: null, price: z.level, color: ZONE, width: 2, label: `매물대(자동) ${z.kind === "sup" ? "지지" : "저항"} ${ctx.fmt(z.level)}` });
                }
              }
            } else {
              const htf = ctx.htf(p.base);
              for (const L of small) {
                L.vals = C.sma(cl, L.n);
                paintLine(L.s, bars, L.vals, ctx.time, from);
              }
              for (const L of big) {
                L.vals = htf ? mapHtfLive(bars, htf, L.n, "sma", liveOpt(ctx, p.base)) : [];
                paintLine(L.s, bars, L.vals, ctx.time, from);
              }
              hst = [];
              if (htf) {
                const hc = closes(htf);
                const [h7, h21, h60] = [7, 21, 60].map((k) => C.sma(hc, k));
                const ha = C.atr(htf, 14);
                const CODE = ["box", "up", "down", "turn"];
                const codes = htf.map((_, k) => {
                  const s = S.sixState(h7[k], h21[k], h60[k], ha[k]);
                  return s == null ? null : CODE.indexOf(s);
                });
                hst = mapHtf(bars, htf, codes, htfOpt(ctx, p.base)).map((x) => (x == null ? null : CODE[x]));
                const lvl = big.map((L) => ({ name: `${L.name}선`, vals: L.vals }));
                // 계획 봉의 매물대도 자리로: 만들어진 계획 봉이 끝난 뒤부터, 처음 다시 닿는 계획 봉이 끝날 때까지 살아 있다
                zoneLv = [];
                if (p.zones) {
                  const key = ctx.htfKeyOf(p.base);
                  const hidx = new Array(n).fill(-1);
                  let j = 0;
                  for (let i = 0; i < n; i++) {
                    const k = key(bars[i].t);
                    while (j + 1 < htf.length && htf[j + 1].t <= k) j++;
                    if (htf[j] && htf[j].t <= k) hidx[i] = j;
                  }
                  for (const z of zonesOf(htf).slice(-16)) {
                    const vals = hidx.map((h) => (h > z.i && (z.test < 0 || h <= z.test) ? z.level : null));
                    if (!vals.some((v) => v != null)) continue;
                    lvl.push({ name: `${baseName} 매물대`, vals });
                    if (vals[n - 1] != null) {
                      zoneLv.push({ name: `${baseName} 매물대`, v: z.level });
                      segs.push({ from: vals.findIndex((v) => v != null), to: null, price: z.level, color: ZONE, width: 2, label: `${baseName} 매물대(자동) ${z.kind === "sup" ? "지지" : "저항"} ${ctx.fmt(z.level)}` });
                    }
                  }
                }
                const o = { gapPct: p.gap, nearPct: p.near, tick: tickOf(ctx) };
                const x = win(bars, small[0].vals, small[1].vals, atr, ...lvl.map((L) => L.vals));
                const lv2 = lvl.map((L, k) => ({ name: L.name, vals: x.arrs[3 + k] }));
                const longs = shift(S.findSixTriggers(x.bars, x.arrs[0], x.arrs[1], x.arrs[2], lv2, o), x.off);
                const shorts = shift(S.findSixTriggers(S.flipBars(x.bars), S.neg(x.arrs[0]), S.neg(x.arrs[1]), x.arrs[2], lv2.map((L) => ({ name: L.name, vals: S.neg(L.vals) })), o), x.off).map(unflip);
                evs = [...longs.filter((e) => p.both || hst[e.i] !== "down"), ...shorts.filter((e) => p.both || hst[e.i] !== "up")].sort((a, b) => a.i - b.i);
                for (const e of evs) marks.push(mark(ctx, bars, e.i, !e.short, `${e.type} ${e.short ? "숏" : "롱"}`));
                const pl = spanPlans(ctx, bars, (planned = evs.map((e) => ({ ...e, targets: [{ label: e.type === "A" ? "익절 21선" : "익절 쌍고·쌍저", price: e.target }] }))), planN(p), (outs = planned.map((e) => outcomeOf(bars, e))));
                segs.push(...pl.segs);
                marks.push(...pl.marks);
              }
            }
            // 일봉 이평 (겹침 세기용): 끝난 일봉 값
            dayLv = [];
            if (p.daily && !isDaily(ctx) && n) {
              const d = ctx.htf("1D");
              if (d) {
                const dc = closes(d);
                for (const k of [21, 60, 120, 224, 365]) {
                  const v = lastOf(mapHtf(bars, d, C.sma(dc, k), htfOpt(ctx, "1D")));
                  if (v != null) dayLv.push({ name: `일봉 ${k}선`, v });
                }
              }
            }
            info = n ? levelsNow(bars) : null;
            if (info && !trig) {
              const down = stateAt(n - 1) === "down";
              const from8 = Math.max(0, n - 8);
              const pc = (v) => sgn((v / info.c - 1) * 100);
              info.below.forEach((x, k) => segs.push({ from: from8, to: null, price: x.v, color: down ? tpColor() : k ? STOP : ENTRY, dash: true, label: `${down ? "지지 (익절 후보)" : k ? "지지 ② 폐기선 (종가 이탈 시)" : "지지 ① 매수 자리"} ${x.name} ${pc(x.v)}` }));
              info.above.forEach((x, k) => segs.push({ from: from8, to: null, price: x.v, color: down ? (k ? STOP : ENTRY) : tpColor(), dash: true, label: `${down ? (k ? "저항 ② 폐기선 (종가 돌파 시)" : "저항 ① 숏 자리") : `저항 ${k ? "②" : "①"} 익절 후보`} ${x.name} ${pc(x.v)}` }));
            }
            lv.setData(segs);
            ctx.setMarkers(inst.uid, marks);
          },
          legend(i) {
            const b = last[i];
            const st = stateAt(i);
            const items = [{ label: trig ? `6선 · ${baseName}봉 자리 + 진입 신호` : "6선 자리", value: "", color: inst.color }];
            if (trig && !hst.length) return withBadge(p, "비)", { kind: "rest", why: "큰 봉을 읽는 중이에요…" }, items, statText(planned, outs, i));
            items.push({ label: st ? `${trig ? `${baseName}봉 ` : ""}${SIX_KO[st]}` : "국면 —", value: "", color: stColor(st) });
            const m7 = trig ? small[0].vals[i] : big[0].vals[i];
            if (b && m7 != null) {
              const g = (b.c / m7 - 1) * 100;
              items.push({ label: "7선 이격", value: sgn(g), color: SIX[0].color });
            }
            if (info && i >= last.length - 1) {
              const txt = (x) => `${x.name} ${ctx.fmt(x.v)}${x.with.length ? ` · 근거 ${x.with.length + 1}개 겹침 (${x.with.join(", ")})` : ""}`;
              if (info.below[0]) items.push({ br: true }, { label: "아래 자리", value: txt(info.below[0]), color: ENTRY });
              if (info.above[0]) items.push({ br: true }, { label: "위 자리", value: txt(info.above[0]), color: tpColor() });
            }
            const e = lastOf(evs.filter((x) => x.i <= i));
            if (e) {
              const rr = S.rrOf(e.entry, e.stop, e.target);
              items.push({ br: true }, { label: `최근: ${e.type} ${e.short ? "숏" : "롱"} (${e.lv})`, value: `${i - e.i}봉 전 · 손익비 ${rr == null ? "—" : rr.toFixed(1)}`, color: e.short ? downColor() : upColor() });
            }
            // 딱지: 큰 봉(계획)에서는 자리만 본다 → 늘 쉼. 신호는 작은 봉에서
            return withBadge(p, "비)", trig ? verdictOf(last, e, i, e ? null : "가격이 자리에 안 왔어요", { list: evs }) : { kind: "rest", why: "여기서는 자리만 봐요 · 신호는 5분봉에서" }, items, statText(planned, outs, i));
          },
        };
      },
    },

    // ── 20·200 눌림 ──
    pull20: {
      short: "20·200",
      pane: "price",
      params: [
        { key: "len", label: "빠른 선", def: 20, min: 5, max: 200 },
        { key: "slow", label: "느린 선", def: 200, min: 20, max: 500 },
        { key: "flatK", label: "평평함 기준", def: 0.25, min: 0.05, max: 2, step: 0.05, tip: "20선이 5봉 동안 움직인 폭이 평소 한 봉 폭(ATR)의 이 배수보다 작으면 '평평'으로 봐요 (제가 정한 값)\n평평하면 추세가 없는 것 → 매매하지 않는 구간" },
        { key: "lo", label: "되돌림 최소 %", def: 40, min: 10, max: 90 },
        { key: "hi", label: "되돌림 최대 %", def: 60, min: 20, max: 100, tip: "직전 상승폭의 40~60%만 되돌린 자리('골든존')에서만 신호를 내요" },
        { key: "reds", label: "연속 음봉(양봉) 수", def: 3, min: 1, max: 6, tip: "눌림 동안 음봉이 이만큼 이어져야 해요 (숏은 양봉)" },
        { key: "minRR", label: "최소 손익비", def: 2, min: 0.5, max: 10, step: 0.5 },
        { key: "gapMin", label: "갭 최소 % (주식 분봉)", def: 1, min: 0, max: 20, step: 0.5, tip: "꼭 있어야 하는 조건 '의미 있는 갭': 그날 시가가 전날 종가보다 이만큼 이상 높게(숏은 낮게) 시작한 날만 신호를 내요\n몇 %가 '의미 있는'지는 강의에 없어서 제가 1%로 정했어요\n정규장이 있는 종목(주식)의 분봉에만 적용돼요. 0이면 갭을 안 봐요" },
        shortsParam,
        { key: "bg", label: "평평한 구간 회색", def: true, type: "bool" },
        linesParam, detailParam,
      ],
      color: "#3d8bff",
      make(ctx, inst) {
        const p = inst.params;
        const w = inst.width ?? 1;
        const s20 = ctx.addLine(0, { color: inst.color, lineWidth: Math.min(4, w + 1) });
        const s200 = ctx.addLine(0, { color: "#e8eaed", lineWidth: w });
        const lv = new Levels();
        const bg = new Bands();
        ctx.attach(bg);
        ctx.attach(lv);
        let m20 = [];
        let m200 = [];
        let atr = [];
        let evs = [];
        let planned = []; // 계획선을 그리는 신호 = 딱지 성적·자동 멈춤·주문선이 쓰는 신호
        let outs = []; // planned마다 결과 {k, win}
        let last = [];
        let gapArr = null; // 봉별 그날 갭 % (정규장이 있는 종목의 분봉만)
        const st = (i) => (last[i] ? S.e20State(last[i].c, m20[i], m20[i - 5], atr[i], p.flatK) : null);
        return {
          series: [s20, s200],
          prims: [bg, lv],
          tag: "이) 20·200 눌림",
          signals: () => planned,
          render(bars, from) {
            last = bars;
            const n = bars.length;
            const cl = closes(bars);
            m20 = C.sma(cl, p.len);
            m200 = C.sma(cl, p.slow);
            atr = C.atr(bars, 14);
            paintLine(s20, bars, m20, ctx.time, from);
            paintLine(s200, bars, m200, ctx.time, from);
            const flats = [];
            if (p.bg) {
              let s = -1;
              for (let i = 0; i <= n; i++) {
                const f = i < n && st(i) === "flat";
                if (f && s < 0) s = i;
                if (!f && s >= 0) {
                  if (i - s >= 3) flats.push({ from: s, to: i - 1, color: "rgba(142,153,166,0.10)" });
                  s = -1;
                }
              }
            }
            bg.setTimeBands(flats);
            const o = { flatK: p.flatK, lo: p.lo / 100, hi: p.hi / 100, reds: p.reds, minRR: p.minRR, tick: tickOf(ctx) };
            const x = win(bars, m20, atr);
            const longs = shift(S.findPullbacks(x.bars, x.arrs[0], x.arrs[1], o), x.off);
            const shorts = p.shorts ? shift(S.findPullbacks(S.flipBars(x.bars), S.neg(x.arrs[0]), x.arrs[1], o), x.off).map(unflip) : [];
            gapArr = null;
            if (p.gapMin > 0 && ctx.info?.rth && !isDaily(ctx)) {
              gapArr = new Array(n).fill(null);
              let key = null;
              let lastClose = null;
              let g = null;
              for (let i = 0; i < n; i++) {
                if (ctx.isRegular(bars[i].t)) {
                  const k = ctx.dayKey(bars[i].t);
                  if (k !== key) {
                    key = k;
                    g = lastClose ? (bars[i].o / lastClose - 1) * 100 : null;
                  }
                  lastClose = bars[i].c;
                }
                gapArr[i] = g;
              }
            }
            const gapOk = (e) => !gapArr || (gapArr[e.i] != null && (e.short ? gapArr[e.i] <= -p.gapMin : gapArr[e.i] >= p.gapMin));
            evs = [...longs, ...shorts].filter(gapOk).sort((a, b) => a.i - b.i);
            ctx.setMarkers(inst.uid, evs.map((e) => (e.ok ? mark(ctx, bars, e.i, !e.short, `눌림 ${e.rr.toFixed(1)}R`) : { ...mark(ctx, bars, e.i, !e.short, `손익비 ${e.rr.toFixed(1)}`, MUTE), shape: "circle", size: 0.5 })));
            const pl = spanPlans(ctx, bars, (planned = evs.filter((e) => e.ok).map((e) => ({ ...e, targets: [{ label: e.short ? "목표 직전 저점" : "목표 직전 고점", price: e.target }] }))), planN(p), (outs = planned.map((e) => outcomeOf(bars, e))));
            lv.setData(pl.segs);
            ctx.setMarkers(`${inst.uid}:res`, pl.marks);
          },
          legend(i) {
            const s = st(i);
            const b = last[i];
            const KO = { up: "상승 ▲ 선이 가격 아래 · 위로 기움 → 눌림 매수", down: "하락 ▼ 선이 가격 위 · 아래로 기움 → 반등 매도", flat: "평평 → 매매 금지", mixed: "애매 (선 방향과 가격 위치가 다름) → 기다림" };
            const items = [
              { label: `20·200 눌림 ${p.len}/${p.slow}`, value: `${ctx.fmt(m20[i])} / ${ctx.fmt(m200[i])}`, color: inst.color },
              { label: s ? KO[s] : "—", value: "", color: stColor(s) },
            ];
            if (b && m20[i] != null && atr[i] > 0) {
              const ext = (b.c - m20[i]) / atr[i];
              if (Math.abs(ext) > 3) items.push({ label: `이격 큼 (${ext.toFixed(1)} ATR) → 지금은 진입 금지`, value: "", color: STOP });
              // 스퀴즈: 평평한 느린 선 아래에서, 오르는 빠른 선이 받치며 사이가 좁아짐
              if (m200[i] != null && m200[i - 20] != null && Math.abs(m200[i] - m200[i - 20]) < 0.5 * atr[i] && s !== "flat" && m20[i] > m20[i - 5] && b.c > m20[i] && b.c < m200[i] && m200[i] - m20[i] < 3 * atr[i]) items.push({ label: "스퀴즈 후보 (위 200 · 아래 20 사이가 좁아짐)", value: "", color: "#f5c542" });
            }
            if (gapArr) items.push({ label: gapArr[i] == null ? "갭 —" : `오늘 갭 ${sgn(gapArr[i])}${Math.abs(gapArr[i]) >= p.gapMin ? "" : " (작음 → 신호 없음)"}`, value: "", color: "#a0a6ae" });
            const e = lastOf(evs.filter((x) => x.i <= i && x.ok));
            if (e) items.push({ br: true }, { label: `최근: 눌림 ${e.short ? "숏" : "롱"}`, value: `${i - e.i}봉 전 · 되돌림 ${(e.ret * 100).toFixed(0)}% · 손익비 ${e.rr.toFixed(1)}`, color: e.short ? downColor() : upColor() });
            const far = b && m20[i] != null && atr[i] > 0 && Math.abs(b.c - m20[i]) / atr[i] > 3;
            const rest = s === "flat" ? "20선이 평평해요 (방향 없음)" : far ? "20선에서 너무 멀어요 (쫓아가지 않기)" : gapArr && (gapArr[i] == null || Math.abs(gapArr[i]) < p.gapMin) ? "오늘 갭이 작아요" : s === "mixed" ? "선 방향과 가격 위치가 달라요" : null;
            return withBadge(p, "이)", verdictOf(last, e, i, rest, { list: evs.filter((x) => x.ok) }), items, statText(planned, outs, i));
          },
        };
      },
    },

    // ── 50·200 셋업 (권총·ㄴ자 포함) / 권총 / ㄴ자 ──
    setup50: {
      short: "50·200",
      pane: "price",
      noColor: true,
      params: [
        setupParams[0],
        { key: "slow", label: "느린 선", def: 200, min: 20, max: 500 },
        { key: "vwma", label: "VWMA 100도", def: true, type: "bool", tip: "거래량 가중 이평 100 (1차 익절 기준으로 쓰는 선). ㄴ자 신호에 'VWMA 100' 익절선이 같이 그려져요. 거래량이 있는 종목만" },
        { key: "allma", label: "7·25·100선도", def: false, type: "bool", tip: "강의의 전체 세팅(7·25·50·100·200)으로 보고 싶을 때. 선이 많으면 판단이 흐려져서 기본은 꺼 둬요" },
        ...setupParams.slice(1),
      ],
      color: "#f5c542",
      make: makeSetup(["pistol", "lshape"], true),
    },
    pistol: { short: "권총", pane: "price", params: setupParams, color: "#ff8a3d", make: makeSetup(["pistol"], false) },
    lshape: { short: "ㄴ자", pane: "price", params: setupParams, color: "#4cd5a0", make: makeSetup(["lshape"], false) },

    // ── VWAP 스윙 ──
    vwapswing: {
      short: "VWAP 스윙",
      pane: "price",
      needsVolume: true,
      params: [
        { key: "ytd", label: "앵커: 연초", def: true, type: "bool", tip: "올해 첫 봉부터의 거래량 가중 평균가 = 올해 산 사람들의 평균 단가\n차트에 올해 첫 봉이 있어야 그려져요" },
        { key: "ahi", label: "앵커: 최근 큰 고점", def: true, type: "bool", tip: "꼭대기 근처에서 산 사람들의 평균 단가 → 반등의 저항이 되기 쉬워요" },
        { key: "alo", label: "앵커: 최근 큰 저점", def: true, type: "bool", tip: "바닥 이후 산 사람들의 평균 단가 → 눌림의 지지가 되기 쉬워요" },
        { key: "look", label: "고점·저점 찾는 봉 수", def: 250, min: 30, max: 2000, step: 10 },
        { key: "vwf", label: "VWAP 위에서만 신호", def: true, type: "bool", tip: "분봉에서: 종가가 그날 VWAP 위일 때만 진입 신호를 내요 (VWAP 아래 반등은 믿지 않는다)" },
        linesParam, detailParam,
      ],
      color: "#f5c542",
      make(ctx, inst) {
        const p = inst.params;
        const w = inst.width ?? 1;
        const daily = isDaily(ctx);
        const s5 = ctx.addLine(0, { color: inst.color, lineWidth: Math.min(4, w + 1) });
        const sv = daily ? null : ctx.addLine(0, { color: "#ff6fae", lineWidth: 2 });
        const s50 = daily ? ctx.addLine(0, { color: "#5ec8d8", lineWidth: w }) : null;
        const s200 = daily ? ctx.addLine(0, { color: "#e8eaed", lineWidth: w + 1 }) : null;
        const anchors = [p.ytd && { key: "ytd", name: "연초 AVWAP", color: "#b18cff" }, p.ahi && { key: "hi", name: "고점 AVWAP", color: "#3d8bff" }, p.alo && { key: "lo", name: "저점 AVWAP", color: "#4cd5a0" }]
          .filter(Boolean)
          .map((a) => ({ ...a, idx: -2, vals: [], s: ctx.addLine(0, { color: a.color, lineWidth: 1, lineStyle: 2 }) }));
        const lv = new Levels();
        ctx.attach(lv);
        let ma5 = [];
        let n5 = 5;
        let vw = [];
        let stage = [];
        let evs = [];
        let planned = []; // 계획선을 그리는 신호 = 딱지 성적·자동 멈춤·주문선이 쓰는 신호
        let outs = []; // planned마다 결과 {k, win}
        let last = [];
        const anchorIdx = (bars, key) => {
          const n = bars.length;
          if (key === "ytd") {
            const y = new Date(bars[n - 1].t * 1000).getUTCFullYear();
            let i = n - 1;
            while (i > 0 && new Date(bars[i - 1].t * 1000).getUTCFullYear() === y) i--;
            return i > 0 ? i : -1; // 차트가 올해 첫 봉까지 안 닿으면 못 그린다
          }
          let best = -1;
          for (let i = Math.max(0, n - Math.round(p.look)); i < n - 3; i++) {
            if (best < 0 || (key === "hi" ? bars[i].h > bars[best].h : bars[i].l < bars[best].l)) best = i;
          }
          return best;
        };
        return {
          series: [s5, sv, s50, s200, ...anchors.map((a) => a.s)].filter(Boolean),
          prims: [lv],
          tag: "섀) VWAP 스윙",
          signals: () => planned,
          render(bars, from) {
            last = bars;
            const n = bars.length;
            if (!n) return;
            const cl = closes(bars);
            const atr = C.atr(bars, 14);
            n5 = daily ? 5 : Math.max(5, Math.min(2000, 5 * S.barsPerDay(bars, ctx.dayKey)));
            ma5 = C.sma(cl, n5);
            paintLine(s5, bars, ma5, ctx.time, from);
            if (daily) {
              const m50 = C.sma(cl, 50);
              const m200 = C.sma(cl, 200);
              paintLine(s50, bars, m50, ctx.time, from);
              paintLine(s200, bars, m200, ctx.time, from);
              stage = cl.map((c, i) => S.stageOf(c, m50[i], m50[i - 5], m200[i]));
            } else {
              vw = C.vwap(bars, ctx.dayKey).vwap;
              paintSessionLine(sv, bars, vw, ctx, from);
              const d = ctx.htf("1D");
              if (d) {
                const dc = closes(d);
                const m50 = C.sma(dc, 50);
                const m200 = C.sma(dc, 200);
                stage = mapHtf(bars, d, dc.map((c, i) => S.stageOf(c, m50[i], m50[i - 5], m200[i])), htfOpt(ctx, "1D"));
              } else stage = [];
            }
            for (const a of anchors) {
              const idx = anchorIdx(bars, a.key);
              a.vals = idx >= 0 ? C.anchoredVwap(bars, idx) : [];
              paintLine(a.s, bars, a.vals, ctx.time, idx === a.idx ? from : 0); // 앵커가 옮겨 가면 처음부터 다시 그린다
              a.idx = idx;
            }
            const x = win(bars, ma5, atr);
            evs = shift(S.findFirstHH(x.bars, x.arrs[0], x.arrs[1], { tick: tickOf(ctx) }), x.off).filter((e) => daily || !p.vwf || vw[e.i] == null || bars[e.i].c > vw[e.i]);
            ctx.setMarkers(inst.uid, evs.map((e) => mark(ctx, bars, e.i, true, stage[e.i] === 4 ? "HH (4단계 · 사지 않기)" : "첫 HH", stage[e.i] === 4 ? MUTE : undefined)));
            const pl = spanPlans(ctx, bars, (planned = evs.filter((e) => stage[e.i] !== 4).map((e) => ({ ...e, targets: rTargets(e, [[1, "1R (1/3 덜기)"], [2, "2R"]]) }))), planN(p), (outs = planned.map((e) => outcomeOf(bars, e))));
            lv.setData(pl.segs);
            ctx.setMarkers(`${inst.uid}:res`, pl.marks);
          },
          legend(i) {
            const b = last[i];
            const STG = { 1: "1단계 매집 · 계획만", 2: "2단계 상승 · 눌림 뒤 매수", 3: "3단계 분배 · 주의", 4: "4단계 하락 · 사지 않기" };
            const items = [{ label: `VWAP 스윙 · 5일선(${n5})`, value: ctx.fmt(ma5[i]), color: inst.color }];
            if (stage[i]) items.push({ label: `${daily ? "" : "일봉 "}${STG[stage[i]]}`, value: "", color: stage[i] === 2 ? upColor() : stage[i] === 4 ? downColor() : "#a0a6ae" });
            if (b && ma5[i] != null && ma5[i - 5] != null) {
              const falling = ma5[i] < ma5[i - 5];
              const below = b.c < ma5[i];
              items.push({ label: falling && below ? "하락하는 5일선 아래 → 사지 않기" : below ? "5일선 아래 · 기다림" : falling ? "5일선 위지만 선이 내림 · 주의" : "5일선 위 · 선 오름", value: "", color: falling && below ? downColor() : !below && !falling ? upColor() : "#a0a6ae" });
            }
            if (!daily && b && vw[i] != null) items.push({ br: true }, { label: "VWAP", value: `${ctx.fmt(vw[i])} · ${b.c >= vw[i] ? "위 (오늘 매수자 주도)" : "아래 (오늘 매도자 주도)"}`, color: "#ff6fae" });
            for (const a of anchors) if (a.vals[i] != null) items.push({ br: true }, { label: a.name, value: `${ctx.fmt(a.vals[i])}${b ? ` · 가격이 ${b.c >= a.vals[i] ? "위" : "아래"}` : ""}`, color: a.color });
            // 딱지: 이 지표는 롱 자리만 찾는다. 일봉이 내리는 단계(4단계)의 신호는 후보가 아니다
            const e = lastOf(evs.filter((x) => x.i <= i && stage[x.i] !== 4));
            const rest = stage[i] === 4 ? "일봉이 내리는 중이에요 (사지 않기)" : b && ma5[i] != null && b.c < ma5[i] ? "가격이 5일선 아래예요" : !daily && b && vw[i] != null && b.c < vw[i] ? "가격이 오늘 VWAP 아래예요" : null;
            return withBadge(p, "섀)", verdictOf(last, e, i, rest, { list: evs.filter((x) => stage[x.i] !== 4) }), items, statText(planned, outs, i));
          },
        };
      },
    },

    // ── 봉 읽기 ──
    barread: {
      short: "봉 읽기",
      pane: "price",
      params: [
        { key: "len", label: "EMA 기간", def: 20, min: 5, max: 200 },
        { key: "minBars", label: "추세로 보는 봉 수", def: 10, min: 3, max: 50, tip: "종가가 이평선 한쪽에 이만큼 이어지면 추세로 봐요 (대략적인 기준 10)" },
        { key: "rr", label: "목표 (위험의 몇 배)", def: 2, min: 0.5, max: 10, step: 0.5 },
        { key: "skip", label: "장 시작 후 쉬는 봉", def: 6, min: 0, max: 30, tip: "정규장이 있는 종목(주식)의 분봉에서, 장 시작 후 이만큼의 봉은 신호를 안 내요 (6~12봉 권장)\n24시간 종목(코인)에는 적용되지 않아요" },
        { key: "rangeLen", label: "레인지 길이(봉)", def: 40, min: 10, max: 300, step: 5 },
        { key: "all", label: "취소·경고 신호도 표시", def: false, type: "bool", tip: "켜면: 다음 봉이 진입가를 못 넘어 취소된 신호(흐린 화살표)와 3번째 다리 경고(회색)도 보여요" },
        shortsParam,
        linesParam, detailParam,
      ],
      color: "#f5c542",
      make(ctx, inst) {
        const p = inst.params;
        const sE = ctx.addLine(0, { color: inst.color, lineWidth: inst.width ?? 1 });
        const lv = new Levels();
        ctx.attach(lv);
        let ema = [];
        let st = [];
        let evs = [];
        let planned = []; // 계획선을 그리는 신호 = 딱지 성적·자동 멈춤·주문선이 쓰는 신호
        let outs = []; // planned마다 결과 {k, win}
        let legs = 0;
        let last = [];
        return {
          series: [sE],
          prims: [lv],
          tag: "브) 봉 읽기",
          signals: () => planned,
          render(bars, from) {
            last = bars;
            const n = bars.length;
            ema = C.ema(closes(bars), p.len);
            paintLine(sE, bars, ema, ctx.time, from);
            const atr = C.atr(bars, 14);
            st = S.alwaysIn(bars, ema, p.minBars);
            legs = S.legCount(bars, st);
            // 장 시작 직후 봉 (정규장이 있는 종목의 분봉만)
            let skipArr = null;
            if (p.skip > 0 && ctx.info?.rth && !isDaily(ctx)) {
              skipArr = new Array(n).fill(false);
              let key = null;
              let cnt = 0;
              for (let i = 0; i < n; i++) {
                const k = ctx.dayKey(bars[i].t);
                if (k !== key) {
                  key = k;
                  cnt = 0;
                }
                if (!ctx.isRegular(bars[i].t)) skipArr[i] = true;
                else skipArr[i] = cnt++ < p.skip;
              }
            }
            const x = win(bars, ema, atr, st);
            const o = { tick: tickOf(ctx), rr: p.rr, rangeLen: p.rangeLen, skip: skipArr ? (i) => skipArr[i + x.off] : null };
            const longs = shift(S.findBarSignals(x.bars, x.arrs[0], x.arrs[1], x.arrs[2], o), x.off);
            const shorts = p.shorts ? shift(S.findBarSignals(S.flipBars(x.bars), S.neg(x.arrs[0]), x.arrs[1], x.arrs[2].map((v) => -v), o), x.off).map(unflip) : [];
            evs = [...longs, ...shorts].sort((a, b) => a.i - b.i);
            ctx.setMarkers(
              inst.uid,
              // 기본: 살아 있는 신호만. 취소된 것(다음 봉이 진입가를 못 넘음)·3번째 다리 경고는 '모두 표시'를 켜야 보인다 (화살표가 너무 많아져서)
              evs.filter((e) => p.all || (e.hit !== false && !e.warn)).map((e) => {
                const text = e.range ? `레인지 ${e.short ? "▼" : "▲"}` : e.warn ? `${e.leg}번째 다리` : `${e.short ? "L" : "H"}${e.n}`;
                const base = e.short ? downColor() : upColor();
                return mark(ctx, bars, e.i, !e.short, text, e.warn ? MUTE : e.hit === false ? hexA(base, 0.4) : base);
              })
            );
            const pl = spanPlans(ctx, bars, (planned = evs.filter((e) => e.hit !== false && !e.warn).map((e) => ({ ...e, targets: [{ label: e.range ? "목표 (반대쪽 1/3)" : `목표 ${p.rr}R`, price: e.target }] }))), planN(p), (outs = planned.map((e) => outcomeOf(bars, e))));
            const segs = pl.segs;
            ctx.setMarkers(`${inst.uid}:res`, pl.marks);
            if (n && st[n - 1] === 0) {
              const z = S.rangeZone(bars, n, p.rangeLen);
              if (z) {
                segs.push({ from: z.s, to: null, price: z.hi, color: MUTE, label: "레인지 위" }, { from: z.s, to: null, price: z.lo, color: MUTE, label: "레인지 아래" });
                segs.push({ from: z.s, to: null, price: z.t2, color: hexA(downColor(), 0.7), dash: true, label: "이 위 1/3 = 파는 쪽" }, { from: z.s, to: null, price: z.t1, color: hexA(upColor(), 0.7), dash: true, label: "이 아래 1/3 = 사는 쪽 · 가운데는 금지" });
              }
            }
            lv.setData(segs);
          },
          legend(i) {
            const s = st[i];
            const items = [
              { label: `봉 읽기 · EMA ${p.len}`, value: ctx.fmt(ema[i]), color: inst.color },
              { label: s > 0 ? "상승 추세 ▲ 롱만 · 들고 간다" : s < 0 ? "하락 추세 ▼ 숏만 · 들고 간다" : "레인지 · 아래 1/3 매수, 위 1/3 매도, 짧게", value: "", color: s > 0 ? upColor() : s < 0 ? downColor() : "#a0a6ae" },
            ];
            if (i >= last.length - 1 && legs) items.push({ label: legs >= 3 ? `${legs}번째 다리 → 새로 들어가지 않기` : `${legs}번째 다리`, value: "", color: legs >= 3 ? STOP : "#a0a6ae" });
            const e = lastOf(evs.filter((x) => x.i <= i));
            if (e) items.push({ br: true }, { label: `최근: ${e.range ? "레인지" : `${e.short ? "L" : "H"}${e.n}`} ${e.short ? "숏" : "롱"}`, value: `${i - e.i}봉 전 · ${e.hit === false ? "다음 봉이 안 넘어 취소" : e.hit ? "다음 봉에서 진입가 넘음" : "다음 봉이 넘으면 진입"}`, color: e.short ? downColor() : upColor() });
            // 딱지: 경고(3번째 다리)는 후보가 아니다. 신호 봉에서는 아직 진입 전 → "다음 봉이 진입선을 넘으면". 다음 봉이 못 넘으면 취소
            const g = lastOf(evs.filter((x) => x.i <= i && !x.warn));
            let v;
            const live = evs.filter((x) => !x.warn && x.hit !== false);
            if (g && i === g.i) v = { kind: g.short ? "short" : "long", why: `다음 봉이 진입선을 넘으면 들어가요${failedHere(last, live, g) ? " · 조심: 같은 자리에서 방금 실패했어요" : ""}` };
            else if (g && g.hit === false && i - g.i <= FRESH) v = { kind: "rest", why: "방금 신호는 취소됐어요 (진입선을 못 넘음)" };
            else v = verdictOf(last, g, i, i >= last.length - 1 && legs >= 3 ? `${legs}번째 다리예요 (새로 안 들어가기)` : null, { list: live });
            return withBadge(p, "브)", v, items, statText(planned, outs, i));
          },
        };
      },
    },
  };
}

/** 지표 창 순서 (맨 위에 모아서 보여 준다) */
export const GUIDE_ORDER = ["rplan", "regime", "sixma", "pull20", "setup50", "pistol", "lshape", "vwapswing", "barread", "autofib", "hlpct", "nanyotti", "wonyotti", "wanbro", "cycleset", "vwrot", "ichimoku", "connors"];
