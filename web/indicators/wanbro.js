// 완브로 인생풀롱 지표 (0.56.0, 사용자: "영상 방식으로 만들고"). 계산만 (순수 함수, 시험: tests/tests.js). 그리기는 guides.js
// 규칙 (RSI 14, Wilder):
//   주봉 프레임 = 가장 최근에 확정된 주봉 RSI 다이버전스. 상승 다이버(가격 저점은 더 낮은데 RSI 바닥은 더 높음) → 상승 프레임,
//     하락 다이버 → 하락 프레임. RSI 꼭짓점 왼쪽 5·오른쪽 5 (오른쪽 5주가 끝나야 확정), 앞 꼭짓점과 60주 안
//   빵덩어리 = 일봉 RSI가 70 이상인 구간에서 처음 80 이상인 날. 그 구간이 시작되기 전 60일 동안 RSI가 70을 넘은 적이 없어야 한다
//   신호등 (마감된 주봉 w · 일봉 d · 4시간봉 h 기준):
//     초록 = 상승 프레임 + 그 다이버 바닥 주 이후 빵덩어리 + 일봉 RSI ≤ 30      ★ = 일봉 종가가 200일선 ±3% 안
//     빵 전 = 상승 프레임 + 빵덩어리 아직 + 일봉 RSI ≤ 30
//     노랑 = 상승 프레임 + 4시간봉 RSI ≤ 30 + 일봉 RSI > 30
//     빨강 = 하락 프레임 + 일봉 RSI ≤ 30
//     회색 = 하락 프레임 + 최근 6개 4시간봉 안에 확정된 4시간봉 상승 다이버
//   풀 TP = 마감 주봉 RSI ≥ 70.  4H 저점 후보 = 노랑으로 시작한 눌림(4H RSI ≤ 30)이 끝날 때까지 일봉 RSI가 30 아래로 안 갔으면 그 구간 최저가
// 미래 봉을 안 본다: 번호 d의 값은 d번 봉까지로만 정한다 (앞 봉만 잘라 다시 계산해도 같다 — 시험)
import * as C from "./calc.js";

export const WB_DEF = { len: 14, os: 30, ob: 70, bread: 80, clean: 60, left: 5, right: 5, maxBars: 60, star: 3, gray: 6 };

/** t 오름차순 봉에서 cut 시각까지 끝난 봉 수 (t + span ≤ cut) */
export function closedCount(bars, span, cut) {
  if (!bars || cut == null) return 0;
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].t + span <= cut) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** 정렬된 배열에서 key(x) ≤ v 인 마지막 번호 (없으면 −1) */
function lastAtOrBefore(arr, v, key = (x) => x) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (key(arr[m]) <= v) lo = m + 1;
    else hi = m;
  }
  return lo - 1;
}

/** 진행 중 값: 끝난 n개 봉 다음에 지금 가격 price로 봉 하나가 더 있다고 보고 잰 RSI (모자라면 null) */
export function formingRsi(bars, n, price, len) {
  if (!bars || n < len + 1 || n > bars.length || price == null || !Number.isFinite(price)) return null;
  const xs = [];
  for (let k = 0; k < n; k++) xs.push({ c: bars[k].c });
  xs.push({ c: price });
  return C.rsi(xs, len)[n];
}

/** RSI 다이버전스 (상승·하락만). conf = 오른쪽 꼭짓점 b + right (그 봉이 끝나야 확정). conf 순서 */
export function rsiDivs(bars, r, o = WB_DEF) {
  return C.divergences(bars, r, { left: o.left, right: o.right, minGap: 0, maxGap: o.maxBars - 1 })
    .filter((d) => d.kind === "bull" || d.kind === "bear")
    .map((d) => ({ kind: d.kind, a: d.a, b: d.b, conf: d.b + o.right }))
    .sort((x, y) => x.conf - y.conf || x.b - y.b);
}

/** w번 주봉까지 끝났을 때의 프레임 = conf ≤ w 인 마지막 다이버 (없으면 null) */
export function frameAt(frames, w) {
  const k = lastAtOrBefore(frames, w, (f) => f.conf);
  return k >= 0 ? frames[k] : null;
}

/** 빵덩어리 날 번호들 (오름차순). r = 일봉 RSI */
export function breadDays(r, o = WB_DEF) {
  const out = [];
  for (let i = o.clean; i < r.length; i++) {
    if (!(r[i] >= o.ob) || r[i - 1] >= o.ob) continue;
    let clean = true;
    for (let k = i - o.clean; k < i; k++) {
      if (r[k] == null || r[k] > o.ob) {
        clean = false;
        break;
      }
    }
    if (!clean) continue;
    for (let k = i; k < r.length && r[k] >= o.ob; k++) {
      if (r[k] >= o.bread) {
        out.push(k);
        break;
      }
    }
  }
  return out;
}

/**
 * 계산 한 벌. W·D·H = 주봉·일봉·4시간봉 (H는 없어도 된다), sp = {W, D, H} 봉 길이(초).
 * 진행 중인 마지막 봉이 섞여 있어도 된다 — 물을 때 끝난 봉 번호(w, d, h)만 쓴다
 */
export function buildModel({ W, D, H }, sp, o = WB_DEF) {
  const Wr = C.rsi(W, o.len);
  const Dr = C.rsi(D, o.len);
  const Hr = H ? C.rsi(H, o.len) : null;
  const wc = W.map((b) => b.c);
  return {
    W,
    D,
    H: H ?? null,
    sp,
    o,
    Wr,
    Dr,
    Hr,
    w20: C.sma(wc, 20),
    w50: C.sma(wc, 50),
    d200: C.sma(D.map((b) => b.c), 200),
    frames: rsiDivs(W, Wr, o),
    bread: breadDays(Dr, o),
    h4bull: H ? rsiDivs(H, Hr, o).filter((d) => d.kind === "bull") : [],
  };
}

/** cut 시각까지 끝난 주봉·일봉·4시간봉의 마지막 번호 {w, d, h} (없으면 −1) */
export function closedAt(m, cut) {
  return {
    w: closedCount(m.W, m.sp.W, cut) - 1,
    d: closedCount(m.D, m.sp.D, cut) - 1,
    h: m.H ? closedCount(m.H, m.sp.H, cut) - 1 : -1,
  };
}

/** 프레임 f의 바닥(꼭짓점) 주 이후, d번 일봉까지 나온 마지막 빵덩어리 날 (없으면 −1) */
export function breadSince(m, f, d) {
  if (!f || d < 0) return -1;
  const k = lastAtOrBefore(m.bread, d);
  if (k < 0) return -1;
  const day = m.bread[k];
  return m.D[day].t >= m.W[f.b].t ? day : -1;
}

/** 주봉 이평 (명세의 추세): 종가가 20·50주선 위 + 주봉 RSI 50 위 = up, 셋 다 아래 = down, 나머지 = mixed, 모자라면 null */
export function weeklyMa(m, w) {
  if (w < 0 || m.w50[w] == null || m.Wr[w] == null) return null;
  const c = m.W[w].c;
  const a20 = c > m.w20[w];
  const a50 = c > m.w50[w];
  const r50 = m.Wr[w] > 50;
  const kind = a20 && a50 && r50 ? "up" : !a20 && !a50 && !r50 ? "down" : "mixed";
  return { kind, a20, a50, r50 };
}

/** 200일선 거리 (%) — d번 일봉 종가 기준 (모자라면 null) */
export function d200Gap(m, d) {
  if (d < 0 || m.d200[d] == null) return null;
  return (m.D[d].c / m.d200[d] - 1) * 100;
}

/**
 * 신호등 (끝난 주봉 w · 일봉 d · 4시간봉 h). → {kind, frame, bread, star, dr, hr, wr}
 * kind: green · pre(빵 전) · yellow · red · gray · wait(상승 프레임 기다림) · rest(하락 프레임) · none(프레임 없음) · short(봉 모자람)
 */
export function lightAt(m, w, d, h) {
  const o = m.o;
  const dr = d >= 0 ? m.Dr[d] : null;
  const hr = h >= 0 && m.Hr ? m.Hr[h] : null;
  const wr = w >= 0 ? m.Wr[w] : null;
  if (w < 0 || d < 0 || dr == null || wr == null) return { kind: "short", frame: null, bread: -1, star: false, dr, hr, wr };
  const f = frameAt(m.frames, w);
  const bread = f && f.kind === "bull" ? breadSince(m, f, d) : -1;
  const g = d200Gap(m, d);
  const star = g != null && Math.abs(g) <= o.star;
  let kind = "none";
  if (f?.kind === "bull") {
    if (dr <= o.os) kind = bread >= 0 ? "green" : "pre";
    else if (hr != null && hr <= o.os) kind = "yellow";
    else kind = "wait";
  } else if (f?.kind === "bear") {
    if (dr <= o.os) kind = "red";
    else if (h >= 0 && grayAt(m, h)) kind = "gray";
    else kind = "rest";
  }
  return { kind, frame: f, bread, star, dr, hr, wr };
}

/** h번 4시간봉까지 최근 gray(6)개 4시간봉 안에 확정된 4시간봉 상승 다이버가 있나 */
export function grayAt(m, h) {
  const k = lastAtOrBefore(m.h4bull, h, (x) => x.conf);
  return k >= 0 && m.h4bull[k].conf > h - m.o.gray;
}

/** 각 일봉 d가 끝날 때까지 끝난 주봉의 마지막 번호 */
export function weekOfDays(m) {
  let w = -1;
  return m.D.map((b) => {
    const end = b.t + m.sp.D;
    while (w + 1 < m.W.length && m.W[w + 1].t + m.sp.W <= end) w++;
    return w;
  });
}

/**
 * 일봉 RSI가 30 아래로 처음 들어간 날마다 (그날 마감 기준): [{d, kind: green|pre|red, first, star}]
 * first = 그 상승 프레임에서 처음 나온 초록 (영상 순서의 '인생 풀롱' 한 번). upto = 끝난 마지막 일봉 번호
 */
export function dailyEvents(m, upto = m.D.length - 1) {
  const wOf = weekOfDays(m);
  const out = [];
  const used = new Set();
  for (let d = 1; d <= upto && d < m.D.length; d++) {
    const r = m.Dr[d];
    if (r == null || !(r <= m.o.os) || m.Dr[d - 1] <= m.o.os) continue;
    const L = lightAt(m, wOf[d], d, -1);
    if (L.kind !== "green" && L.kind !== "pre" && L.kind !== "red") continue;
    const first = L.kind === "green" && !used.has(L.frame);
    if (first) used.add(L.frame);
    out.push({ d, kind: L.kind, first, star: L.star });
  }
  return out;
}

/** 마감 주봉 RSI가 70 위로 올라선 주 번호들 (풀 TP 시작). upto = 끝난 마지막 주봉 번호 */
export function tpWeeks(m, upto = m.W.length - 1) {
  const out = [];
  for (let w = 1; w <= upto && w < m.W.length; w++) if (m.Wr[w] >= m.o.ob && !(m.Wr[w - 1] >= m.o.ob)) out.push(w);
  return out;
}

/** 함정2 (추세 강함 · 숏 금지): 상승 프레임에서 일봉 RSI ≥ 80인 날이 두 번 이어서 마감 (d번까지) */
export function strongAt(m, w, d) {
  const f = frameAt(m.frames, w);
  return f?.kind === "bull" && d >= 1 && m.Dr[d] >= m.o.bread && m.Dr[d - 1] >= m.o.bread;
}

/**
 * 4H 저점 후보 (명세 4): 상승 프레임 + 일봉 RSI > 30 일 때 4시간봉 RSI가 30 아래로 들어간 봉(s)부터 다시 30 위로 올라온 봉(e)까지가 눌림.
 * 그동안(그 4시간봉이 끝날 때까지 끝난 일봉 기준) 일봉 RSI가 30 아래로 안 갔으면 s~e 최저가가 후보 (e가 끝나야 확정).
 * 그 뒤 4시간봉이 후보 아래로 마감하면 깨짐 = 일봉 프레임 열림 (일봉 과매도까지 기다리기).
 * upto = 끝난 마지막 4시간봉 번호. → [{s, e, low(최저가 봉 번호), price, broken(깨진 봉 번호 | −1)}]
 */
export function frameLows(m, upto = (m.H?.length ?? 0) - 1) {
  const H = m.H;
  const Hr = m.Hr;
  if (!H) return [];
  const o = m.o;
  const out = [];
  let w = -1;
  let d = -1;
  const wOf = [];
  const dOf = [];
  for (let k = 0; k < H.length; k++) {
    const end = H[k].t + m.sp.H;
    while (w + 1 < m.W.length && m.W[w + 1].t + m.sp.W <= end) w++;
    while (d + 1 < m.D.length && m.D[d + 1].t + m.sp.D <= end) d++;
    wOf.push(w);
    dOf.push(d);
  }
  let cur = null;
  for (let k = 1; k <= upto && k < H.length; k++) {
    const r = Hr[k];
    if (r == null) continue;
    if (!cur) {
      if (!(r <= o.os) || Hr[k - 1] <= o.os) continue;
      const f = frameAt(m.frames, wOf[k]);
      const dr = dOf[k] >= 0 ? m.Dr[dOf[k]] : null;
      if (f?.kind !== "bull" || dr == null || dr <= o.os) continue;
      cur = { s: k, low: k, price: H[k].l, deep: false };
    }
    if (H[k].l < cur.price) {
      cur.price = H[k].l;
      cur.low = k;
    }
    const dr = dOf[k] >= 0 ? m.Dr[dOf[k]] : null;
    if (dr != null && dr <= o.os) cur.deep = true;
    if (r > o.os) {
      if (!cur.deep) out.push({ s: cur.s, e: k, low: cur.low, price: cur.price, broken: -1 });
      cur = null;
    }
  }
  for (const x of out) {
    for (let k = x.e + 1; k <= upto && k < H.length; k++) {
      if (H[k].c < x.price) {
        x.broken = k;
        break;
      }
    }
  }
  return out;
}
