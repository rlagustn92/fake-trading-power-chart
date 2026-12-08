// 🔎 조합 검색 (0.60.0, 사용자 2026-12-08: "4시간봉으로 큰 방향 → 15분봉 박스 → 5분봉으로 들어감",
// "거래량과 매수·매도 세기를 못 읽으니 근거 있는 자리를 검색이 대신 골라 주는 보조바퀴").
// 블록을 켜고 끄며 묶는다: 🧭 4시간 방향 · 📦 박스 자리 · 📊 띠 봉 거래량 · ⚖ 델타(매수 비중) · 🛡 반대 힘 빼기.
// 이 파일은 순수 함수만 (시험: tests.js "조합 검색"). 봉 받기와 boxState는 core/scan.js comboOne.
// 시험으로 확인한 이기는 법이 아니다: 실험기록 §1 — 거래량 2배·델타는 박스 돌파·가짜 이탈을 돈 되게 만들지 못했다.
import { tzOffset } from "./tz.js";
import { krxOf } from "./krw.js";

/** 🧭 4시간 방향 상태 (끝난 4시간봉 꼭짓점, 📈 창 swingState와 같은 규칙) */
export const DIRS = [
  ["down", "하락"],
  ["down_bounce", "하락 중 반등 시작"],
  ["up", "상승"],
  ["up_pullback", "상승 중 조정 시작"],
];
export const DIR_NAME = { ...Object.fromEntries(DIRS), mixed: "애매" };
/** 상태 → 자리 방향 (1 롱 · −1 숏) */
export const DIR_SIDE = { down: -1, down_bounce: 1, up: 1, up_pullback: -1 };
/** 흐름을 따르는 상태 (목표 = 반대 띠), 아니면 거스르는 상태 (목표 = 박스 가운데까지만) */
export const DIR_TREND = { down: true, up: true, down_bounce: false, up_pullback: false };
export const BANDS = [
  ["top", "위 띠"],
  ["bottom", "아래 띠"],
];
/** 📊 띠 봉 거래량 배수 고르기 (🛡도 이 배수를 쓴다) */
export const VOL_XS = [1.5, 2, 3];
export const DELTA_SIDES = [
  ["buy", "매수 우세"],
  ["sell", "매도 우세"],
];
/** 같은 시각 평균: 최근 몇 개까지 · 몇 개 미만이면 "평소 모름" */
export const VOL_N = 10;
export const VOL_MIN = 5;

/** 레시피 4개 (사용자가 정함): 흐름을 따르는 두 개는 반대 띠까지, 거스르는 두 개는 가운데까지만 */
export const RECIPES = [
  { key: "bear_short", name: "하락장 숏", dir: "down", band: "top" },
  { key: "bear_bounce", name: "하락장 반등 롱", dir: "down_bounce", band: "bottom" },
  { key: "bull_long", name: "상승장 롱", dir: "up", band: "bottom" },
  { key: "bull_pull", name: "상승장 조정 숏", dir: "up_pullback", band: "top" },
];

/** 처음 값 = 하락장 숏 레시피 */
export const COMBO_DEF = {
  join: "all",
  recipe: "bear_short",
  dir: { on: true, want: ["down"] },
  box: { on: true, bands: ["top"], minBars: 20 },
  vol: { on: false, x: 1.5 },
  delta: { on: false, side: "sell" },
  counter: { on: true },
};

/** cfg.scan.combo를 그 자리에서 채운다 (늘 같은 객체 → 화면에서 잡아 둔 값을 고쳐도 저장된다) */
export function fillCombo(s) {
  const c = s.combo && typeof s.combo === "object" ? s.combo : (s.combo = {});
  if (c.join !== "all" && c.join !== "any") c.join = COMBO_DEF.join;
  if (c.recipe === undefined) c.recipe = COMBO_DEF.recipe;
  for (const k of ["dir", "box", "vol", "delta", "counter"]) {
    if (!c[k] || typeof c[k] !== "object") c[k] = JSON.parse(JSON.stringify(COMBO_DEF[k]));
    for (const [kk, v] of Object.entries(COMBO_DEF[k])) if (c[k][kk] === undefined) c[k][kk] = Array.isArray(v) ? [...v] : v;
  }
  if (!Array.isArray(c.dir.want)) c.dir.want = [...COMBO_DEF.dir.want];
  if (!Array.isArray(c.box.bands)) c.box.bands = [...COMBO_DEF.box.bands];
  if (!VOL_XS.includes(c.vol.x)) c.vol.x = COMBO_DEF.vol.x;
  return c;
}

/** 레시피 누르기: 블록을 그 레시피대로 (박스 최소 폭 · 거래량 배수 · 델타 쪽은 그대로 두고 꺼짐/켜짐만) */
export function applyRecipe(c, key) {
  const r = RECIPES.find((x) => x.key === key);
  if (!r) return c;
  c.join = "all";
  c.recipe = key;
  c.dir.on = true;
  c.dir.want = [r.dir];
  c.box.on = true;
  c.box.bands = [r.band];
  c.vol.on = false;
  c.delta.on = false;
  c.counter.on = true;
  return c;
}

/** 지금 블록이 그 레시피 그대로인가 (손으로 바꾸면 '내 조합') */
export function isRecipe(c, key) {
  const r = RECIPES.find((x) => x.key === key);
  if (!r || !c) return false;
  return c.join === "all" && c.dir.on && c.dir.want.length === 1 && c.dir.want[0] === r.dir && c.box.on && c.box.bands.length === 1 && c.box.bands[0] === r.band && !c.vol.on && !c.delta.on && c.counter.on;
}

/** 지금 블록과 같은 레시피 (없으면 null) */
export const currentRecipe = (c) => RECIPES.find((r) => isRecipe(c, r.key)) ?? null;

/** 4시간 상태 + 띠 → 그 자리에 맞는 레시피 (없으면 null) */
export const recipeOf = (dir, edge) => RECIPES.find((r) => r.dir === dir && r.band === edge) ?? null;

/**
 * 🧭 4시간 방향 (순수). sw = swingState(4시간봉, 2, {closed: true}) — 끝난 봉의 꼭짓점 마지막 고점 둘 · 저점 둘 + 마지막 끝난 봉 종가(price)
 *  하락 = 고점·저점이 둘 다 낮아짐 + 종가가 마지막 고점 아래 · 하락 중 반등 시작 = 같은 구조 + 종가가 마지막 고점 위
 *  상승 = 둘 다 높아짐 + 종가가 마지막 저점 위 · 상승 중 조정 시작 = 같은 구조 + 종가가 마지막 저점 아래 · 그 밖 = 애매(mixed)
 * @returns "down"|"down_bounce"|"up"|"up_pullback"|"mixed"|null(꼭짓점 모자람)
 */
export function dirState(sw) {
  if (!sw?.highs || sw.highs.length < 2 || sw.lows.length < 2) return null;
  const [h0, h1] = sw.highs;
  const [l0, l1] = sw.lows;
  const p = sw.price;
  if (h1.p < h0.p && l1.p < l0.p) return p > h1.p ? "down_bounce" : "down";
  if (h1.p > h0.p && l1.p > l0.p) return p < l1.p ? "up_pullback" : "up";
  return "mixed";
}

/**
 * 📦 박스 자리 (순수): boxState 결과 → 띠 자리.
 * has = 지금 박스가 있나 (박스 안 · 나감? · 가짜 복귀) — 15분에 있으면 15분만 본다 (자리가 아니어도).
 * 자리 = 박스 안(in) 또는 가짜 이탈 뒤 복귀(fake)이고 마지막 끝난 봉 종가가 위·아래 띠 안. 나감?(out)은 띠 밖이라 아님
 * @returns {has, edge: "top"|"bottom"|null, fake, near(그 띠 끝까지 박스 높이의 몇, 0 = 끝)}
 */
export function boxSpot(r) {
  const has = !!r && (r.kind === "in" || r.kind === "out" || r.kind === "fake");
  if (!has || r.kind === "out" || !r.box) return { has, edge: null, fake: false, near: null };
  const { hi, lo, band } = r.box;
  const c = r.closeL;
  const edge = c >= hi - band ? "top" : c <= lo + band ? "bottom" : null;
  const H = hi - lo;
  return { has, edge, fake: r.kind === "fake", near: edge ? (edge === "top" ? (hi - c) / H : (c - lo) / H) : null };
}

/**
 * 블록 묶기 (순수).
 * p = {dir: dirState, box: boxSpot, vol: {x}|null, delta: {share}|null, bar: 띠 봉 {o, c}}
 * c = 조합 설정 (COMBO_DEF 모양)
 * "모두" = 켠 블록이 다 맞고, 방향이 있는 블록(🧭 · 📦)이 같은 쪽 · "하나라도" = 켠 블록 중 하나라도
 * 자리 방향 = 맞은 📦의 띠 (위 띠 = 숏, 아래 띠 = 롱), 없으면 맞은 🧭의 쪽
 * 🛡 반대 힘 빼기 (걸린 것만): 숏 자리에 띠 봉 n배 이상 + 양봉 + 델타 > 0, 롱 자리에 n배 이상 + 음봉 + 델타 < 0 → 뺀다.
 *   델타가 없으면 거래량 + 봉 색만. 평소를 모르면 못 뺀다 (unknown)
 * @returns {hit, side, checks: {dir?, box?, vol?, delta?: {ok, side?}}, apart(🧭 · 📦 쪽이 달라 빠짐), counter: null|{out, why, noDelta, unknown}, target: "far"|"mid"|null}
 */
export function comboJudge(p, c) {
  const checks = {};
  if (c.dir?.on) {
    const ok = !!p.dir && c.dir.want.includes(p.dir);
    checks.dir = { ok, side: ok ? DIR_SIDE[p.dir] : null };
  }
  if (c.box?.on) {
    const e = p.box?.edge;
    const ok = !!e && c.box.bands.includes(e);
    checks.box = { ok, side: ok ? (e === "top" ? -1 : 1) : null };
  }
  if (c.vol?.on) checks.vol = { ok: p.vol?.x != null && p.vol.x >= c.vol.x };
  if (c.delta?.on) {
    const s = p.delta?.share;
    checks.delta = { ok: s != null && (c.delta.side === "buy" ? s > 0.5 : s < 0.5) };
  }
  const list = Object.values(checks);
  let hit = false;
  let apart = false;
  if (list.length) {
    if (c.join === "any") hit = list.some((x) => x.ok);
    else {
      hit = list.every((x) => x.ok);
      if (hit && checks.dir && checks.box && checks.dir.side !== checks.box.side) {
        hit = false;
        apart = true;
      }
    }
  }
  const side = checks.box?.ok ? checks.box.side : checks.dir?.ok ? checks.dir.side : null;
  const target = checks.dir?.ok && checks.dir.side === side ? (DIR_TREND[p.dir] ? "far" : "mid") : null;
  let counter = null;
  if (hit && c.counter?.on && side) counter = counterForce(p, side, c.vol?.x ?? 1.5);
  return { hit, side, checks, apart, counter, target };
}

/**
 * 🛡 반대 힘 (순수): side 자리에 띠 봉이 반대로 세게 밀었나.
 * @returns {out, why, noDelta, unknown(평소 모름)}
 */
export function counterForce(p, side, n) {
  const x = p.vol?.x;
  const share = p.delta?.share;
  const noDelta = share == null;
  if (x == null) return { out: false, why: null, noDelta, unknown: true };
  const bar = p.bar ?? {};
  const against = side < 0 ? bar.c > bar.o : bar.c < bar.o; // 숏 자리에 양봉 · 롱 자리에 음봉
  const push = noDelta ? true : side < 0 ? share > 0.5 : share < 0.5;
  const out = x >= n && against && push;
  let why = null;
  if (out) {
    const parts = [`띠 봉 거래량 평소의 ${x.toFixed(1)}배`, side < 0 ? "양봉" : "음봉"];
    if (!noDelta) parts.push(`${side < 0 ? "매수" : "매도"} 우세 (매수 ${Math.round(share * 100)}%)`);
    why = `${side < 0 ? "숏" : "롱"} 자리인데 ${side < 0 ? "사는" : "파는"} 힘이 셈: ${parts.join(" + ")}${noDelta ? " · 델타 없음 (봉 색으로만)" : ""}`;
  }
  return { out, why, noDelta, unknown: false };
}

/** 블록 설명 한 줄: "🧭 하락 + 📦 위 띠 + 🛡" · "하나라도: 📊 2배 · ⚖ 매수 우세" */
export function comboText(c) {
  const parts = [];
  if (c.dir.on) parts.push(`🧭 ${c.dir.want.map((d) => DIR_NAME[d]).join("·") || "없음"}`);
  if (c.box.on) parts.push(`📦 ${c.box.bands.map((b) => (b === "top" ? "위 띠" : "아래 띠")).join("·") || "없음"}`);
  if (c.vol.on) parts.push(`📊 ${c.vol.x}배`);
  if (c.delta.on) parts.push(`⚖ ${c.delta.side === "buy" ? "매수 우세" : "매도 우세"}`);
  const join = c.join === "any" ? " 또는 " : " + ";
  const body = parts.join(join) || "블록 없음";
  const r = currentRecipe(c);
  return `${r ? `${r.name} (${body})` : body}${c.counter.on ? " · 🛡 반대 힘 빼기" : ""}`;
}

// ── 얇은 시간 (표시만, 빼지 않음) ──
// 미국 주식 선물은 12월 기준 한국 10시~18시에 미국 본장·프리·애프터가 다 닫혀 거래량 바탕이 작다 → 1.5~3배가 쉽게 뜬다
/**
 * 얇은 시간을 볼 종류 (순수): 국내 종목 선물 → "kr", 본장 주식에 이어진 선물(분할 맞추기와 같은 연결) → 미국 "us" · 국내 "kr", 그 밖(코인·지수·원자재) null
 * @param stock 이어 둔 본장 주식 id (data.linkedStock), 없으면 null
 */
export function thinKindOf(id, stock) {
  if (krxOf(id)) return "kr";
  if (!stock) return null;
  return /\.(KS|KQ)$/.test(stock) ? "kr" : "us";
}

const H = 3600;
const dowOf = (local) => (Math.floor(local / 86400) + 4) % 7; // 0 = 일요일
/**
 * 얇은 시간인가 (순수, 봉 시작 시각 t): 미국 = 뉴욕 04:00~20:00 밖이거나 주말, 국내 = 서울 09:00~15:30 밖이거나 주말. 그 밖 false
 */
export function thinTime(kind, t) {
  let local;
  let open;
  let close;
  if (kind === "us") [local, open, close] = [t + tzOffset("America/New_York", t), 4 * H, 20 * H];
  else if (kind === "kr") [local, open, close] = [t + 9 * H, 9 * H, 15.5 * H];
  else return false;
  const d = dowOf(local);
  const s = ((local % 86400) + 86400) % 86400;
  return d === 0 || d === 6 || s < open || s >= close;
}
