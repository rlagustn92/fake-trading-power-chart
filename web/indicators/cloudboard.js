// 구름 상황판 = "나뇨띠 지표" (0.28.0). 순수 계산 (tests.js에서 시험), 그리기는 guides.js의 nanyotti.
// 일목 구름을 기준으로 방향·위치·힘을 9줄 표로 보여 주는 우리 추정판.
//   구름 = 트레이딩뷰 기본 일목(9·26·52, 26칸 앞으로), 계산은 마지막으로 끝난 봉 기준("마감 기준"),
//   구름 이격 = (종가 − 가까운 구름 끝) ÷ ATR(14), 큰 시간봉 = 1시간·4시간 구름 위·안·아래,
//   시장 활동 = 거래량 ÷ 앞 20봉 평균, ATR(14) ÷ 바로 앞 50봉 ATR 평균
//   추정 — 이격 큼 기준 2, 매물영역 상자 (줄마다 확인된 것과 추정을 함수 설명에 적었다)

export const ICHI = { conv: 9, base: 26, spanB: 52, disp: 26 };
export const GAP_BIG = 2; // 이격 큼: 구름에서 ATR 이만큼 이상 (추정)

/** n봉 고가·저가의 가운데 (일목의 전환선·기준선·선행스팬B 재료) */
function mids(bars, n) {
  const out = new Array(bars.length).fill(null);
  for (let i = n - 1; i < bars.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = i - n + 1; k <= i; k++) {
      if (bars[k].h > hi) hi = bars[k].h;
      if (bars[k].l < lo) lo = bars[k].l;
    }
    out[i] = (hi + lo) / 2;
  }
  return out;
}

/**
 * 일목 구름: i번 봉 자리에 보이는 선행스팬 A·B. 트레이딩뷰 기본과 같이 26칸 앞으로 민다 = (disp − 1)봉 전에 계산한 값.
 * → {a, b} (봉 수와 같은 길이, 앞부분 null). 미래 봉은 안 본다 (앞으로 민 값이라 늘 지난 봉으로 계산됨)
 */
export function ichimokuCloud(bars, o = ICHI) {
  const conv = mids(bars, o.conv);
  const base = mids(bars, o.base);
  const sb = mids(bars, o.spanB);
  const sh = o.disp - 1;
  const a = new Array(bars.length).fill(null);
  const b = new Array(bars.length).fill(null);
  for (let i = sh; i < bars.length; i++) {
    const j = i - sh;
    if (conv[j] != null && base[j] != null) a[i] = (conv[j] + base[j]) / 2;
    b[i] = sb[j];
  }
  return { a, b };
}

/** 가격이 구름의 어디에: "above" · "below" · "inside" (구름이 아직 없으면 null) */
export function cloudPos(c, a, b) {
  if (c == null || a == null || b == null) return null;
  return c > Math.max(a, b) ? "above" : c < Math.min(a, b) ? "below" : "inside";
}
/** 구름 이격: (종가 − 가까운 구름 끝) ÷ ATR. 위면 +, 아래면 −, 안이면 0 */
export function cloudGap(c, a, b, atr) {
  const p = cloudPos(c, a, b);
  if (!p || !(atr > 0)) return null;
  if (p === "above") return (c - Math.max(a, b)) / atr;
  if (p === "below") return -(Math.min(a, b) - c) / atr;
  return 0;
}
/** 구름의 가까운 끝: 롱(가격이 구름 아래) = 아래 끝 min(A, B), 숏(가격이 구름 위) = 위 끝 max(A, B). 값이 없으면 null */
export function cloudEdge(side, a, b) {
  if (a == null || b == null) return null;
  return side === "long" ? Math.min(a, b) : Math.max(a, b);
}
/**
 * 익절 목표 (0.66.0): 끝난 봉의 구름 이격 g가 GAP_BIG 이상이면 구름 쪽으로 — 가격이 구름 아래면 롱 · 목표 = 구름 아래 끝,
 * 위면 숏 · 목표 = 구름 위 끝. c = 끝난 봉 종가, a · b = 그다음 봉 자리 구름 (앞으로 민 값이라 이미 정해져 있다)
 * → {side, price, pct (종가에서 목표까지 %), edge: "구름 아래 끝" · "구름 위 끝"} · 이격이 작거나 값이 없으면 null
 */
export function cloudTarget(c, g, a, b) {
  if (g == null || Math.abs(g) < GAP_BIG || !(c > 0)) return null;
  const side = g < 0 ? "long" : "short";
  const price = cloudEdge(side, a, b);
  if (price == null) return null;
  return { side, price, pct: (price / c - 1) * 100, edge: side === "long" ? "구름 아래 끝" : "구름 위 끝" };
}
/**
 * 2번 줄 큰 시간봉 (0.76.0): 차트 봉마다 큰 봉의 구름 위치 → ["above"·"below"·"inside"·null].
 * 쓰는 큰 봉 = 차트 봉이 시작할 때 이미 끝나 있던 마지막 큰 봉 (차트 봉이 들어 있는 큰 봉의 바로 앞 봉).
 * 그 큰 봉의 종가를 그 봉 자리 구름과 견준다. 차트 봉의 종가는 안 본다 → 한 시간(네 시간) 동안 값이 안 바뀐다.
 * hb = 큰 봉, a · b = 큰 봉 구름 (ichimokuCloud), span = 큰 봉 길이(초)
 */
export function htfPos(bars, hb, a, b, span) {
  const out = new Array(bars.length).fill(null);
  let j = -1; // 차트 봉 시작 전에 끝난 마지막 큰 봉
  for (let i = 0; i < bars.length; i++) {
    while (j + 1 < hb.length && hb[j + 1].t + span <= bars[i].t) j++;
    if (j >= 0) out[i] = cloudPos(hb[j].c, a[j], b[j]);
  }
  return out;
}
export const POS_KO = { above: "롱", below: "숏", inside: "중립" };
/** 1번 줄: 현재 추세 */
export const trendText = (p) => (p === "above" ? "롱 우세" : p === "below" ? "숏 우세" : p === "inside" ? "중립" : "—");
/** 4번 줄: 구름 이격 ("위 0.8 ATR" · "아래 7.3 ATR · 이격 큼" · "구름 안") */
export function gapText(g) {
  if (g == null) return "—";
  if (g === 0) return "구름 안";
  const t = `${g > 0 ? "위" : "아래"} ${Math.abs(g).toFixed(1)} ATR`;
  return Math.abs(g) >= GAP_BIG ? `${t} · 이격 큼` : t;
}

/**
 * 6번 줄: 시장 활동 → {vol, atr}. 거래량 = k번 봉 거래량 ÷ 바로 앞 20봉 평균, ATR = ATR(14) ÷ 바로 앞 50봉 ATR 평균 (0.76.0: k번 봉은 평균에서 뺀다)
 * atr = C.atr(bars, 14) 배열, rv = C.rvol(bars, 20) 배열
 */
export function activityAt(atr, rv, k) {
  let sum = 0;
  let n = 0;
  for (let j = k - 50; j < k; j++) {
    if (j < 0 || atr[j] == null) continue;
    sum += atr[j];
    n++;
  }
  return { vol: rv?.[k] ?? null, atr: n === 50 && atr[k] != null ? atr[k] / (sum / 50) : null };
}
export const xText = (v) => (v == null ? "—" : `${v.toFixed(1)}x`);

/** 비트코인 달러 가격인가 (2·4·6·8은 비트코인 백 단위 숫자라서 비트코인에서만) */
export const isBtcUsd = (id) => /BTC/i.test(id ?? "") && !/KRW|EUR|JPY|GBP/i.test(id ?? "");

/**
 * 5번 줄 2·4·6·8 (비트코인 3분봉 전용, 0.76.0에서 닿음 · 반응 규칙을 바꿈). 봉마다 차례로 상태를 따라간다.
 * 켜짐: 지금 봉을 포함한 최근 life(10)봉 안에, 봉의 범위가 천 단위를 지나간 봉(저가 < 천 단위 ≤ 고가)이 있을 때.
 *   없으면 "1K 조건 대기". 그런 봉이 여럿이면 가장 최근 봉의 천 단위(T)를 쓴다.
 * 칸: 종가가 T 이상이면 위쪽 2-4 (선 T+200 · T+400), 아래면 아래쪽 6-8 (선 T−200 · T−400).
 * 닿음: 두 선 중 하나에서 종가가 near(1.05) × ATR 안이고, 둘 중 하나:
 *   ① 봉의 저가 ~ 고가가 그 선을 지남 (tol 3달러까지는 닿은 것으로 봄)
 *   ② 꼬리가 선에 short(20달러) 안까지 다가갔다가 종가가 꼬리 끝에서 back(0.28) × ATR 넘게 되돌아옴
 *   크게 지나쳐서 선에서 먼 곳에 마감한 봉은 안 닿은 것.
 * 반응 발생: 닿음 + 같은 칸의 앞 반응에서 rest(6)봉 이상 지남 (2-4와 6-8은 따로 셈). 그 밖의 닿음 = "구간 관찰", 안 닿음 = "구간 반응 대기".
 * atr = C.atr(bars, 14) 배열
 * → 봉마다 {text, T(지금 보는 천 단위 또는 null), band(닿은 칸 2·6 또는 null), react(이 봉이 반응 발생인가)}
 */
export const LADDER = { life: 10, tol: 3, rest: 6, near: 1.05, short: 20, back: 0.28 };
export function ladderRun(bars, atr, o = LADDER) {
  const out = new Array(bars.length);
  let T = null;
  let seen = 0; // T를 마지막으로 지난 봉
  let last = { 2: -Infinity, 6: -Infinity }; // 칸마다 마지막 반응 봉
  for (let k = 0; k < bars.length; k++) {
    const b = bars[k];
    const a = atr[k] ?? 0;
    const t = Math.ceil(b.l / 1000) * 1000;
    if (b.l < t && t <= b.h) {
      if (t !== T) {
        T = t;
        last = { 2: -Infinity, 6: -Infinity };
      }
      seen = k;
    } else if (T != null && k - seen >= o.life) T = null;
    if (T == null) {
      out[k] = { text: "1K 조건 대기", T: null, band: null, react: false };
      continue;
    }
    const up = b.c >= T;
    const band = up ? 2 : 6;
    const sg = up ? 1 : -1;
    const tip = up ? b.h : b.l; // 선 쪽 꼬리 끝
    const touch = [200, 400].some((d) => {
      const line = T + sg * d;
      if (Math.abs(b.c - line) > o.near * a) return false;
      if (b.l - o.tol <= line && line <= b.h + o.tol) return true;
      const gap = sg * (line - tip); // 꼬리 끝에서 선까지 남은 거리
      return gap > 0 && gap <= o.short && sg * (tip - b.c) >= o.back * a;
    });
    if (!touch) {
      out[k] = { text: "구간 반응 대기", T, band: null, react: false };
      continue;
    }
    const react = k - last[band] >= o.rest;
    if (react) last[band] = k;
    out[k] = { text: `${band}-${band + 2} ${react ? "반응 발생" : "구간 관찰"}`, T, band, react };
  }
  return out;
}
/** k번 봉 하나의 2·4·6·8 (시험용. 화면은 ladderRun을 한 번만 돌려 쓴다) */
export const ladderAt = (bars, atr, k) => ladderRun(bars.slice(0, k + 1), atr)[k];

/**
 * 구름 닿음 표시 ✦ ◇ (0.71.0): 봉이 구름 두 선(a · b) 중 하나에 닿거나 가까이 온 봉.
 *   봉 길이 = 고가 − 저가. 선이 봉 안을 지나거나 봉 길이의 tol(2%) 안이면 ✦ (hit), near(30%) 안까지 다가오면 ◇.
 *   위·아래: 선이 고가에 더 가까우면 봉 위(side 1, 올라가서 부딪힌 자리), 저가에 더 가까우면 봉 아래(side −1, 내려와서 부딪힌 자리).
 *   같은 쪽에 앞 봉과 같은 표시가 이어지면 처음 한 번만 낸다 (✦ → ◇처럼 바뀌면 다시 냄).
 * 그 봉까지의 값만 본다 → [{i, side, hit}] (봉 순서)
 */
export const STAR = { near: 0.3, tol: 0.02 };
export function cloudTouch(bars, a, b, o = STAR) {
  const out = [];
  let pu = 0;
  let pd = 0;
  for (let i = 0; i < bars.length; i++) {
    const x = bars[i];
    const r = x.h - x.l;
    let u = 0; // 0 없음 · 1 가까이 · 2 닿음
    let d = 0;
    if (r > 0) {
      for (const v of [a[i], b[i]]) {
        if (v == null) continue;
        const over = v - x.h; // 선이 봉 위에 있으면 +
        const under = x.l - v; // 선이 봉 아래에 있으면 +
        const gap = Math.max(over, under);
        const lv = gap <= o.tol * r ? 2 : gap <= o.near * r ? 1 : 0;
        if (!lv) continue;
        if (Math.abs(over) <= Math.abs(under)) u = Math.max(u, lv);
        else d = Math.max(d, lv);
      }
    }
    if (u && u !== pu) out.push({ i, side: 1, hit: u === 2 });
    if (d && d !== pd) out.push({ i, side: -1, hit: d === 2 });
    pu = u;
    pd = d;
  }
  return out;
}

/**
 * 3번 줄 프랙탈 흐름 (0.76.0에서 쉼 찾기를 바꿈): 봉마다 차례로 상태를 따라간다.
 *   "조건 대기" → 뚜렷한 움직임 뒤 쉼이면 "상승 후 횡보"·"하락 후 횡보"
 *     쉼 = 지금 봉 바로 앞 rest(6)봉의 고가~저가 폭 ≤ restAtr(1.85) × ATR
 *     움직임 = 그 6봉 앞 move(12)봉 동안 종가가 moveAtr(3) × ATR 넘게 움직였고, 곧게 갔고 (간 거리 ÷ 봉마다 움직인 길이 ≥ eff 0.4),
 *       쉬는 동안 그 움직임의 ret(35%)보다 많이 되돌리지 않음. ATR은 움직임이 끝난 봉의 ATR(14)
 *   쉬는 동안 종가가 쉼 6봉의 고가~저가를 움직임과 같은 쪽으로 넘으면 "최근 상방 재개"·"최근 하방 재개", 반대쪽이면 "반대 이탈 · 재검토".
 *   둘 다 hold(6)봉 이어지고 그 뒤 "조건 대기". 쉼을 찾은 봉의 종가가 이미 반대쪽 밖이면 바로 "반대 이탈".
 * atr = C.atr(bars, 14) 배열 → 봉마다 {text, state: wait · rest · opp · resume, dir: 1 · −1 · 0}
 */
export const FRACTAL = { move: 12, moveAtr: 3, rest: 6, restAtr: 1.85, eff: 0.4, ret: 0.35, hold: 6 };
const FR_TEXT = {
  wait: () => "조건 대기",
  rest: (d) => `${d > 0 ? "상승" : "하락"} 후 횡보`,
  resume: (d) => `최근 ${d > 0 ? "상방" : "하방"} 재개`,
  opp: () => "반대 이탈 · 재검토",
};
export function fractalRun(bars, atr, o = FRACTAL) {
  const out = new Array(bars.length);
  let st = "wait";
  let dir = 0;
  let n = 0;
  let rh = 0;
  let rl = 0;
  for (let i = 0; i < bars.length; i++) {
    const c = bars[i].c;
    if (st === "opp" || st === "resume") {
      if (++n >= o.hold) st = "wait";
    } else if (st === "rest" && (c > rh || c < rl)) {
      st = (c > rh ? 1 : -1) === dir ? "resume" : "opp";
      n = 0;
    }
    const p = i - o.rest - 1; // 움직임의 마지막 봉
    const at = atr[p];
    if (st === "wait" && p - o.move >= 1 && at > 0) {
      const mv = bars[p].c - bars[p - o.move].c;
      if (Math.abs(mv) >= o.moveAtr * at) {
        const d = Math.sign(mv);
        let hi = -Infinity;
        let lo = Infinity;
        for (let j = p + 1; j < i; j++) {
          hi = Math.max(hi, bars[j].h);
          lo = Math.min(lo, bars[j].l);
        }
        let path = 0;
        for (let j = p - o.move + 1; j <= p; j++) path += Math.abs(bars[j].c - bars[j - 1].c);
        const back = (d * (bars[p].c - bars[i - 1].c)) / Math.abs(mv);
        if (hi - lo <= o.restAtr * at && Math.abs(mv) >= o.eff * path && back <= o.ret) {
          st = (d > 0 ? c < lo : c > hi) ? "opp" : "rest";
          dir = d;
          rh = hi;
          rl = lo;
          n = 0;
        }
      }
    }
    out[i] = { text: FR_TEXT[st](dir), state: st, dir: st === "wait" ? 0 : dir };
  }
  return out;
}

/**
 * 7번 줄 관찰 기준: 1시간봉·4시간봉 구름 위치가 같은 방향(둘 다 위 또는 둘 다 아래)이면 "큰 방향 숏 일치"처럼.
 * 지금 차트 봉의 방향은 보지 않는다 (0.30.2: 지금 봉이 롱 우세여도 1H·4H가 숏이면 "큰 방향 숏 일치").
 * 둘 중 하나라도 구름 안이거나 서로 다르면 미일치, 큰 시간봉을 못 보면 데이터 대기
 */
export function alignText(h1, h4) {
  if (h1 == null || h4 == null) return "큰 방향 데이터 대기";
  if (h1 !== "inside" && h1 === h4) return `큰 방향 ${POS_KO[h1]} 일치`;
  return "큰 방향 미일치";
}

/**
 * 8·9번 줄 매물영역 (0.76.0에서 새 규칙, 추정) — 가격이 좁게 모여 움직인 8봉을 상자로 잇달아 찾는다 (3분 차트는 15분봉):
 *   상자 = 끝난 봉 len(8)개의 고가~저가. 폭 ≤ width(4.45) × ATR(28)이고, 첫 시가에서 마지막 종가까지가 폭의 net(0.505) 이하일 때.
 *   상자가 생기면 종가가 상자 밖으로 out(0.1) × ATR(14) 넘게 나갈 때까지 기다리고(그 봉 = 벗어난 봉 k), 그다음 봉에서 끝나는 8봉부터 다시 찾는다.
 *   새 상자 폭의 lap(42%) 이상이 살아 있는 최근 cap(4)개 상자 중 하나와 겹치면 그 새 상자는 버린다 (자리는 차지한다).
 *   벗어난 뒤 종가가 상자 반대쪽 밖으로 나가면 죽는다 (다 뚫린 자리).
 * 앞 봉부터 차례로 세고 그 봉까지만 보므로, n봉까지 자른 결과와 앞부분이 같다. atr14 · atr28 = C.atr(bars, 14 · 28)
 * 확인: 3분봉 753개(2026-11-24 ~ 25, 12-24)의 가까운 영역 중 752개와 맞는다. 다만 숫자를 그 봉들로 골랐고 4시간봉 상자는 3개 중 1개만 맞아서 추정이다.
 * → [{s, e, lo, hi, k(벗어난 봉, 아직이면 봉 수), dead(죽은 봉 번호 + 1, 아직이면 Infinity)}] (버린 상자는 뺌)
 */
export const ZONE = { len: 8, width: 4.45, net: 0.505, out: 0.1, lap: 0.42, wait: 12, cap: 4 };
export function zoneBoxes(bars, atr14, atr28, o = ZONE) {
  const kept = [];
  const N = bars.length;
  let i = o.len - 1;
  while (i < N) {
    const s = i - o.len + 1;
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = s; j <= i; j++) {
      lo = Math.min(lo, bars[j].l);
      hi = Math.max(hi, bars[j].h);
    }
    if (!(atr28[i] > 0) || !(hi > lo) || hi - lo > o.width * atr28[i] || Math.abs(bars[i].c - bars[s].o) > o.net * (hi - lo)) {
      i++;
      continue;
    }
    const near = [];
    for (let q = kept.length - 1; q >= 0 && near.length < o.cap; q--) if (kept[q].dead > i) near.push(kept[q]);
    const drop = near.some((z) => (Math.min(z.hi, hi) - Math.max(z.lo, lo)) / (hi - lo) >= o.lap);
    let k = i + 1;
    while (k < N && bars[k].c <= hi + o.out * atr14[k] && bars[k].c >= lo - o.out * atr14[k]) k++;
    if (!drop) {
      let dead = Infinity;
      if (k < N) {
        const up = bars[k].c > hi;
        for (let j = k + 1; j < N; j++) {
          if (up ? bars[j].c < lo : bars[j].c > hi) {
            dead = j + 1;
            break;
          }
        }
      }
      kept.push({ s, e: i, lo, hi, k, dead });
    }
    i = k + 1;
  }
  return kept;
}
/**
 * 끝난 매물영역 봉이 n개일 때 보이는 상자 (boxes = zoneBoxes(bars, …)): 안 죽었고, 벗어난 봉 뒤로 wait(12)봉이 더 끝난 상자 중 최근 cap(4)개.
 * → {count, list: [{s, e, lo, hi}]} (오래된 것부터)
 */
export function liveZones(boxes, n, o = ZONE) {
  const list = [];
  for (let q = boxes.length - 1; q >= 0 && list.length < o.cap; q--) {
    const z = boxes[q];
    if (z.k + 1 + o.wait <= n && z.dead > n) list.unshift(z);
  }
  return { count: list.length, list };
}
/** 가장 가까운 상자와 가격의 위치 (거리가 같으면 먼저 생긴 상자) → {z, where: "안"·"아래"·"위"} 또는 null */
export function nearestZone(zones, c) {
  let best = null;
  for (const z of zones) {
    const d = c >= z.lo && c <= z.hi ? 0 : Math.min(Math.abs(c - z.lo), Math.abs(c - z.hi));
    if (!best || d < best.d) best = { z, d };
  }
  if (!best) return null;
  return { z: best.z, where: best.d === 0 ? "안" : c < best.z.lo ? "아래" : "위" };
}

/**
 * 한 줄 요약 (가이드, 사용자: "1~9번을 어떻게 해석할지 몰라"): 방향 · 위치 · 주의를 쉬운 말로. 사라·팔아라가 아니라 상황 요약.
 * s = {now, h1, h4, gap, ladder, near, fr, act}
 */
export function summaryOf(s) {
  const big = s.h4 ?? s.h1;
  const dirTxt = big === "above" ? "큰 흐름 오름" : big === "below" ? "큰 흐름 내림" : big === "inside" ? "큰 흐름 옆으로" : "큰 흐름 모름";
  const parts = [dirTxt];
  if (s.now === "inside") parts.push("지금은 구름 안(방향 없음)");
  else if (s.now && big && s.now !== big && big !== "inside") parts.push(s.now === "above" ? "지금은 반등 중" : "지금은 눌림 중");
  if (s.gap != null && Math.abs(s.gap) >= GAP_BIG) parts.push(s.gap > 0 ? "너무 올라옴 · 따라 사지 말기" : "너무 내려옴 · 따라 팔지 말기");
  if (s.ladder && /반응 발생/.test(s.ladder)) parts.push("둥근 숫자 칸에서 튕김");
  if (s.near) parts.push(s.near.where === "안" ? "걸린 가격대 안" : s.near.where === "아래" ? `위에 막힐 자리 ${s.near.price}` : `아래 받칠 자리 ${s.near.price}`);
  if (s.fr && /반대/.test(s.fr)) parts.push("예상과 반대로 깨짐 · 다시 보기");
  if (s.align === false) parts.push("방향 엇갈림 · 크게 걸지 말기");
  return parts.join(" · ");
}
