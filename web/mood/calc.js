// 🌡 분위기 카드 계산 (0.62.0, 회의 docs/회의/2026-12-09_1623_분위기카드.md) — 화면 없이 숫자만. 시험: tests.js "분위기 카드"
// 미래 금지: 모든 함수는 기준 시각 T의 "그 전날까지 끝난 것"만 쓴다. 받은 자료 전체를 줘도 안에서 자른다
//   (자르기 전과 후의 결과가 같은지 시험한다). 날짜 D의 일은 D 다음 날부터 보인다 (D < 기준일)
// 신호가 아니다: 롱 · 숏을 말하지 않고 "지금 시장이 어떤 날씨인가"만 계산한다
import { tzOffset, DAY, parseYmd, ymd } from "../core/tz.js";

export const WORDS = ["멸망", "겁", "보통", "들뜸", "광기"];
/** 이보다 오래된 마지막 값은 없는 것으로 (주말 + 연휴를 넘는 구멍) */
export const MAX_AGE = 7 * DAY;
const RANK = { 멸망: 0, 겁: 1, 보통: 2, 들뜸: 3, 광기: 4 };

/** 시각 T(초)의 그 시간대 날짜 값 (UTC 자정 초, 일봉 날짜와 같은 규칙). 이 값보다 앞선 날짜만 "끝난 날" */
export const refDay = (T, tz = "UTC") => Math.floor((T + tzOffset(tz, T)) / DAY) * DAY;

/** 날짜 값이 day보다 앞선 봉만 (bars는 시간 순, t = 날짜 값). lag일만큼 더 앞에서 자른다 */
export function upto(bars, day, lag = 0) {
  const lim = day - lag * DAY;
  let lo = 0;
  let hi = bars?.length ?? 0;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].t < lim) lo = m + 1;
    else hi = m;
  }
  return lo === (bars?.length ?? 0) ? bars ?? [] : bars.slice(0, lo);
}

/** 공포·탐욕 0~100 → 한 단어 (회의 §5-1: 0~10 멸망 · 11~25 겁 · 26~55 보통 · 56~75 들뜸 · 76~ 광기. 경계는 AI가 정함) */
export function fgWord(v) {
  if (v == null || !Number.isFinite(v)) return null;
  const x = Math.round(v);
  return x <= 10 ? "멸망" : x <= 25 ? "겁" : x <= 55 ? "보통" : x <= 75 ? "들뜸" : "광기";
}

/** CNN이 없는 날(2021년 전) VIX만으로: ≥ 40 멸망 · ≥ 30 겁 · 13~30 보통 · < 13 들뜸 */
export function vixWord(vix) {
  if (vix == null || !Number.isFinite(vix)) return null;
  return vix >= 40 ? "멸망" : vix >= 30 ? "겁" : vix >= 13 ? "보통" : "들뜸";
}

/**
 * 맨 위 한 단어. coin = 코인 차트(코인 공포·탐욕), 아니면 주식 차트(CNN + VIX)
 * @returns {{word, basis, by}} word = WORDS 중 하나 또는 "모름", basis = 무엇으로 정했나 (한 줄)
 */
export function moodWord({ coin, fng = null, cnn = null, vix = null }) {
  if (coin) {
    const w = fgWord(fng);
    return w ? { word: w, basis: `코인 공포·탐욕 ${Math.round(fng)}`, by: "fng" } : { word: "모름", basis: "코인 공포·탐욕 없음 (2018-02부터)", by: null };
  }
  if (cnn != null) {
    let w = fgWord(cnn);
    let basis = `CNN 공포·탐욕 ${Math.round(cnn)}`;
    if (vix != null && vix >= 40) {
      if (w !== "멸망") basis += ` · VIX ${vix.toFixed(1)} ≥ 40`;
      w = "멸망";
    } else if (vix != null && vix >= 30 && RANK[w] > RANK["겁"]) {
      w = "겁";
      basis += ` · VIX ${vix.toFixed(1)} ≥ 30`;
    }
    return { word: w, basis, by: "cnn" };
  }
  const w = vixWord(vix);
  return w ? { word: w, basis: `VIX ${vix.toFixed(1)} (CNN 없는 날)`, by: "vix" } : { word: "모름", basis: "VIX · CNN 없음", by: null };
}

const lastOf = (bars) => (bars?.length ? bars[bars.length - 1] : null);

/** 마지막 끝난 날 값 {v, t} 또는 null */
export function lastValue(bars, day, lag = 0) {
  const b = lastOf(upto(bars, day, lag));
  return b ? { v: b.c, t: b.t } : null;
}

/** 종가가 n일 단순 평균에서 몇 % (끝난 날 기준). 봉이 모자라면 null */
export function maGap(bars, day, n = 200) {
  const a = upto(bars, day);
  if (a.length < n) return null;
  let s = 0;
  for (let i = a.length - n; i < a.length; i++) s += a[i].c;
  const last = a[a.length - 1];
  return { gap: last.c / (s / n) - 1, ma: s / n, t: last.t };
}

/** 사상 최고(받은 일봉 안의 고가)에서 몇 % */
export function athGap(bars, day) {
  const a = upto(bars, day);
  if (!a.length) return null;
  let hi = a[0];
  for (const b of a) if (b.h > hi.h) hi = b;
  const last = a[a.length - 1];
  return { gap: last.c / hi.h - 1, hi: hi.h, hiT: hi.t, t: last.t };
}

/** 최근 n일(봉 n개) 변화: pts = 차이(금리 %p), 아니면 비율 */
export function change(bars, day, n = 20, { pts = false, lag = 0 } = {}) {
  const a = upto(bars, day, lag);
  if (a.length <= n) return null;
  const last = a[a.length - 1];
  const prev = a[a.length - 1 - n];
  return { v: last.c, d: pts ? last.c - prev.c : last.c / prev.c - 1, t: last.t };
}

/**
 * BTC 펀딩비: 기준일 바로 전 하루(UTC)에 정산된 것 (8시간마다 3번). rows = 바이낸스 fundingRate [{fundingTime ms, fundingRate}]
 * 바이낸스 정산 시각은 몇 ms 늦게 찍히기도 해서 1분 여유. 기준 시각 T보다 뒤의 정산은 안 쓴다
 */
export function fundingDay(rows, day, T) {
  const lo = (day - DAY + 60) * 1000;
  const hi = (day + 60) * 1000;
  const got = (rows ?? []).map((r) => ({ t: +r.fundingTime, r: +r.fundingRate })).filter((x) => x.t > lo && x.t <= hi && x.t <= T * 1000 && Number.isFinite(x.r));
  if (!got.length) return null;
  got.sort((a, b) => a.t - b.t);
  return { last: got[got.length - 1].r, avg: got.reduce((s, x) => s + x.r, 0) / got.length, n: got.length, t: got[got.length - 1].t };
}

/**
 * 일정 (뉴욕 날짜 기준): 다음 FOMC · 지난 FOMC · 다음 CPI
 * fomc = 결정일 날짜 값 목록 (긴급 회의 포함), unscheduled = 긴급 회의 날짜 값 Set (미리 알 수 없으니 "다음"에 안 씀),
 * cancelled = [[원래 날짜, 취소를 안 날]] (2020-03-18 정기 회의는 3/15 긴급 회의로 당겨졌다 → 3/15까지는 다음 회의로 보인다),
 * cpi = 발표일 날짜 값 (표가 있는 해만), cpiFrom = 표가 시작하는 날 (그 전은 "CPI 날짜 없음")
 */
export function scheduleAt(nyDay, { fomc = [], unscheduled = new Set(), cancelled = [], cpi = [], cpiFrom = Infinity } = {}) {
  const plan = fomc.filter((d) => !unscheduled.has(d)).concat(cancelled.filter(([d, gone]) => nyDay <= gone).map(([d]) => d));
  const next = plan.filter((d) => d >= nyDay).sort((a, b) => a - b)[0] ?? null;
  const held = fomc.filter((d) => d < nyDay).sort((a, b) => b - a)[0] ?? null;
  const cpiNext = nyDay >= cpiFrom ? cpi.filter((d) => d >= nyDay).sort((a, b) => a - b)[0] ?? null : null;
  const days = (d) => Math.round((d - nyDay) / DAY);
  return {
    next: next == null ? null : { d: next, days: days(next) },
    last: held == null ? null : { d: held, ago: -days(held), urgent: unscheduled.has(held) },
    cpi: cpiNext == null ? null : { d: cpiNext, days: days(cpiNext) },
  };
}

// ── 사건 표 ──
const KIND_AFTER_END = new Set(["코인", "반도체·AI"]); // 꼭지 · 바닥을 지나야 아는 띠: 끝 날짜가 지나야 보인다 (회의 §5-3)
const noParen = (s) => s.replace(/\s*\([^)]*\)/g, "").trim();
const md = (dayT) => {
  const s = ymd(dayT);
  return `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
};
const since = (a, ref) => {
  const d = Math.round((ref - a) / DAY);
  return d < 60 ? `${d}일째` : `${Math.floor(d / 30.44)}개월째`;
};

/**
 * 기준일 ref(UTC 날짜 값)에 보이는 사건. 날짜 D의 일은 D < ref일 때만 (D 다음 날부터)
 * - 자동 묶음(E): 진행 중(끝 ≥ ref)이면 종류 + 지난 큰 날만, 제목은 끝 날짜가 지나야
 * - 손 사건(M): in이 가리키는 묶음이 보이면 그 줄에 합친다 (끝난 묶음은 제목이 이미 그 일을 말해서 숨김)
 * - 배경(B): 연준 · 관세 · 전쟁 · 정치 띠는 시작 다음 날부터 끝 날짜까지 (괄호 · 끝 날짜를 숨기고 n개월째),
 *   코인 · 반도체 띠는 끝이 빈 띠만 live일 때. 끝난 띠는 안 보인다 (끝 날짜가 뒤에 가서야 아는 날이라서)
 * @returns {{recent: [{id, d, text, kind, c, on, tip}], bands: [{id, text, kind, c, on, tip}]}}
 */
export function eventsAt(list, ref, { days = 30, live = false } = {}) {
  const P = (s) => (s ? parseYmd(s) : null);
  const byId = new Map(list.map((x) => [x.id, x]));
  const shown = new Map();
  const recent = [];
  const bands = [];
  const autoLine = (e) => {
    const a = P(e.a);
    const b = P(e.b);
    if (!(a < ref)) return null;
    const on = b >= ref;
    const mv = (e.mv ?? []).filter((m) => P(m.d) < ref);
    if (on) {
      const last = mv.length ? P(mv[mv.length - 1].d) : a;
      const moves = mv.slice(-3).map((m) => `${m.s} ${m.t} (${md(P(m.d))})`);
      return { id: e.id, d: last, kind: e.k, c: e.c, on: true, text: `${e.k} · ${moves.length ? moves.join(" · ") : "진행 중"}`, sub: [], tip: `${md(a)}부터 진행 중인 큰 움직임 · 제목은 끝난 뒤에 보여요` };
    }
    if (ref - b > days * DAY) return null;
    const span = e.a === e.b ? md(b) : `${md(a)}~${md(b)}`;
    return { id: e.id, d: b, kind: e.k, c: e.c, on: false, text: e.t, span, sub: [], tip: (e.mv ?? []).map((m) => `${m.s} ${m.t} (${md(P(m.d))})`).join(" · ") };
  };
  for (const x of list) {
    if (x.id[0] !== "E") continue;
    const line = autoLine(x);
    if (line) {
      shown.set(x.id, line);
      recent.push(line);
    }
  }
  for (const x of list) {
    if (x.id[0] !== "M") continue;
    const d = P(x.a);
    if (!(d < ref)) continue;
    const host = x.in ? shown.get(x.in) ?? (byId.get(x.in) && P(byId.get(x.in).a) < ref ? "hidden" : null) : null;
    if (host === "hidden") continue; // 묶음은 보였지만 30일이 지나 목록에서 빠짐 → 손 사건도 같이
    if (host) {
      if (host.on) {
        host.sub.push(`${x.t} (${md(d)})`);
        host.d = Math.max(host.d, d);
      }
      continue;
    }
    if (ref - d > days * DAY) continue;
    recent.push({ id: x.id, d, kind: x.k, c: x.c, on: false, text: x.t, span: md(d), sub: [], tip: "" });
  }
  // 끝난 띠는 보이지 않는다: "금리 인상기 · 7/26 끝"을 다음 날 보여 주면 마지막 인상이었다는 걸(그때는 몰랐던 걸) 알려 주는 셈이다.
  // 코인 · 반도체 띠는 꼭지 · 바닥이 끝 날짜라 더 그렇다 → 끝이 빈 띠만, 지금 기준(live)에서만 (리플레이에선 BTC "최고에서 −n%"가 대신)
  for (const x of list) {
    if (x.id[0] !== "B") continue;
    const a = P(x.a);
    const b = P(x.b);
    if (!(a < ref)) continue;
    if (KIND_AFTER_END.has(x.k)) {
      if (b == null && live) bands.push({ id: x.id, kind: x.k, c: x.c, on: true, text: `${noParen(x.t)} · ${since(a, ref)}`, tip: x.t });
      continue;
    }
    if (b == null || b >= ref) bands.push({ id: x.id, kind: x.k, c: x.c, on: true, text: `${noParen(x.t)} · ${since(a, ref)}`, tip: `${ymd(a)}부터` });
  }
  for (const l of recent) if (l.sub.length) l.text += ` · ${l.sub.join(" · ")}`;
  recent.sort((p, q) => q.d - p.d || (p.id < q.id ? 1 : -1));
  bands.sort((p, q) => Number(q.on) - Number(p.on));
  return { recent, bands };
}

/** 카드 전체를 한 번에 (패널 · 시험이 같이 쓴다). S = {id: 일봉 배열}, fng = 코인 공포·탐욕 일봉, funding = 바이낸스 정산 rows */
export function moodAt(T, { coin = false, live = false, S = {}, fng = [], funding = null, events = [], sched = {} } = {}) {
  const utc = refDay(T, "UTC");
  const ny = refDay(T, "America/New_York");
  // 받은 자료에 구멍이 있으면 (풋콜은 2019-10 ~ 받는 중인 날 사이가 비어 있기도 하다) 몇 달 전 값을 "그날 값"처럼 쓰지 않는다
  const fresh = (x, day) => (x && day - x.t <= MAX_AGE ? x : null);
  const v = (id, day, lag = 0) => fresh(lastValue(S[id], day, lag), day);
  const vix = v("^VIX", ny);
  const cnn = v("cnn:FEAR_GREED", ny);
  const f = fresh(lastValue(fng, utc), utc);
  return {
    T,
    utc,
    ny,
    coin,
    word: moodWord({ coin, fng: f?.v ?? null, cnn: cnn?.v ?? null, vix: vix?.v ?? null }),
    fng: f,
    funding: funding ? fundingDay(funding, utc, T) : null,
    btc: { ma: fresh(maGap(S["BTC-USD"], utc), utc), ath: fresh(athGap(S["BTC-USD"], utc), utc) },
    qqq: { ma: fresh(maGap(S.QQQ, ny), ny) },
    tnx: fresh(change(S["^TNX"], ny, 20, { pts: true }), ny),
    dxy: fresh(change(S["DX-Y.NYB"], ny, 20, { lag: 1 }), ny), // 야후 달러 지수는 장 시작일(전날 저녁)로 찍히는 날이 있어 하루 더 앞에서 자른다
    vix,
    pc: v("cboe:PC_EQUITY", ny),
    cnn,
    sched: scheduleAt(ny, sched),
    events: eventsAt(events, utc, { live }),
  };
}
