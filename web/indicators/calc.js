// 지표 계산 (순수 함수). 입력: 봉 배열 [{t,o,h,l,c,v}], 출력: 같은 길이 배열(앞부분은 null).
// TradingView Pine 내장 함수와 같은 정의로 계산한다 (SPEC §3.2 검증 기준):
//   ta.sma, ta.ema(첫 값 = SMA), ta.rma(Wilder, 첫 값 = SMA), ta.vwma, ta.stdev(모표준편차), ta.rsi, ta.macd, ta.stoch, ta.atr

/** 이동평균의 "소스" (TradingView source와 같은 이름·계산, FAKE TRADING 0.14.0): 종가(기본)·시가·고가·저가·hl2·hlc3·ohlc4 */
export const SOURCES = [
  ["c", "종가"],
  ["o", "시가"],
  ["h", "고가"],
  ["l", "저가"],
  ["hl2", "(고+저)/2"],
  ["hlc3", "(고+저+종)/3"],
  ["ohlc4", "(시+고+저+종)/4"],
];
export function source(bars, key = "c") {
  if (key === "o" || key === "h" || key === "l") return bars.map((b) => b[key]);
  if (key === "hl2") return bars.map((b) => (b.h + b.l) / 2);
  if (key === "hlc3") return bars.map((b) => (b.h + b.l + b.c) / 3);
  if (key === "ohlc4") return bars.map((b) => (b.o + b.h + b.l + b.c) / 4);
  return bars.map((b) => b.c);
}

export function sma(src, n) {
  const out = new Array(src.length).fill(null);
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < src.length; i++) {
    const x = src[i];
    if (x == null) {
      sum = 0;
      cnt = 0;
      continue;
    }
    sum += x;
    cnt++;
    if (cnt > n) sum -= src[i - n];
    if (cnt >= n) out[i] = sum / n;
  }
  return out;
}

/** 지수 이동평균: alpha = 2/(n+1), 첫 값은 앞 n개의 SMA */
export function ema(src, n, alpha = 2 / (n + 1)) {
  const out = new Array(src.length).fill(null);
  let prev = null;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < src.length; i++) {
    const x = src[i];
    if (x == null) continue;
    if (prev == null) {
      sum += x;
      cnt++;
      if (cnt === n) {
        prev = sum / n;
        out[i] = prev;
      }
      continue;
    }
    prev = alpha * x + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

/** Wilder 평활 (RSI·ATR): alpha = 1/n */
export const rma = (src, n) => ema(src, n, 1 / n);

/**
 * KAMA (0.56.0): TradingView 기본 지표 "Kaufman's Adaptive Moving Average"와 같은 계산 (기본 종가 · 10 · 2 · 30)
 *   효율 er = |x − x[n]| ÷ (최근 n번의 |봉끼리 변화| 합) — 한 방향으로 곧게 가면 1, 오락가락하면 0에 가깝다
 *   alpha = (er × (2/(fast+1) − 2/(slow+1)) + 2/(slow+1))²,  kama = alpha × x + (1 − alpha) × 앞 kama
 * Pine처럼 첫 봉은 그 가격에서 시작하고, 변화가 n개 모이기 전(또는 변화 합이 0)에는 er = 0(가장 느리게).
 * 시작점의 영향은 봉이 쌓일수록 사라진다 (TradingView와 불러온 봉 수가 다르면 처음 몇백 봉만 조금 다를 수 있다)
 */
export function kama(src, n = 10, fast = 2, slow = 30) {
  const out = new Array(src.length).fill(null);
  const fa = 2 / (fast + 1);
  const sa = 2 / (slow + 1);
  let prev = null;
  for (let i = 0; i < src.length; i++) {
    const x = src[i];
    if (x == null) continue;
    let er = 0;
    if (i >= n && src[i - n] != null) {
      let vol = 0;
      let ok = true;
      for (let k = i - n + 1; k <= i; k++) {
        if (src[k] == null || src[k - 1] == null) ok = false;
        else vol += Math.abs(src[k] - src[k - 1]);
      }
      if (ok && vol !== 0) er = Math.abs(x - src[i - n]) / vol;
    }
    const a = (er * (fa - sa) + sa) ** 2;
    prev = prev == null ? x : a * x + (1 - a) * prev;
    out[i] = prev;
  }
  return out;
}

export function vwma(bars, n) {
  const pv = bars.map((b) => b.c * b.v);
  const v = bars.map((b) => b.v);
  const a = sma(pv, n);
  const b = sma(v, n);
  return a.map((x, i) => (x == null || !b[i] ? null : x / b[i]));
}

/** 모표준편차 (ta.stdev 기본 biased=true) */
export function stdev(src, n) {
  const out = new Array(src.length).fill(null);
  const m = sma(src, n);
  for (let i = n - 1; i < src.length; i++) {
    if (m[i] == null) continue;
    let s = 0;
    for (let k = i - n + 1; k <= i; k++) s += (src[k] - m[i]) ** 2;
    out[i] = Math.sqrt(s / n);
  }
  return out;
}

export function bollinger(bars, n, mult) {
  const c = bars.map((b) => b.c);
  const basis = sma(c, n);
  const dev = stdev(c, n);
  return {
    basis,
    upper: basis.map((x, i) => (x == null ? null : x + mult * dev[i])),
    lower: basis.map((x, i) => (x == null ? null : x - mult * dev[i])),
  };
}

/** 아래 밴드: 보통은 가운데 − k·σ, TradingView vwBB(xinolia) 기본 "deviation band Mode"는 가운데² ÷ (가운데 + k·σ) (비율로 대칭) */
export const bandLower = (basis, dev, k, tv) => (tv ? (basis * basis) / (basis + k * dev) : basis - k * dev);

/**
 * 거래량 가중 볼린저 밴드 (VWBB): 가운데 = VWMA(n), 폭 = 거래량 가중 표준편차 × 배수
 * σ = √( Σ v·(종가 − VWMA)² ÷ Σ v )  — 최근 n봉, 거래가 많았던 봉의 가격이 더 크게 반영된다 (TradingView vwBB와 같은 식)
 * tv = 아래 밴드를 TradingView vwBB 기본 방식으로 · dev = σ (±1σ·±3σ 선 그릴 때)
 */
export function vwbb(bars, n, mult, tv = false) {
  const basis = vwma(bars, n);
  const upper = new Array(bars.length).fill(null);
  const lower = new Array(bars.length).fill(null);
  const dev = new Array(bars.length).fill(null);
  for (let i = n - 1; i < bars.length; i++) {
    const m = basis[i];
    if (m == null) continue;
    let sv = 0;
    let s = 0;
    for (let k = i - n + 1; k <= i; k++) {
      sv += bars[k].v;
      s += bars[k].v * (bars[k].c - m) ** 2;
    }
    if (!sv) continue;
    dev[i] = Math.sqrt(s / sv);
    upper[i] = m + mult * dev[i];
    lower[i] = bandLower(m, dev[i], mult, tv);
  }
  return { basis, upper, lower, dev };
}

export function rsi(bars, n) {
  const up = [null];
  const dn = [null];
  for (let i = 1; i < bars.length; i++) {
    const ch = bars[i].c - bars[i - 1].c;
    up.push(Math.max(ch, 0));
    dn.push(Math.max(-ch, 0));
  }
  const ru = rma(up, n);
  const rd = rma(dn, n);
  return ru.map((u, i) => (u == null || rd[i] == null ? null : rd[i] === 0 ? 100 : u === 0 ? 0 : 100 - 100 / (1 + u / rd[i])));
}

export function macd(bars, fast, slow, signal) {
  const c = bars.map((b) => b.c);
  const f = ema(c, fast);
  const s = ema(c, slow);
  const line = f.map((x, i) => (x == null || s[i] == null ? null : x - s[i]));
  const sig = ema(line, signal);
  return { macd: line, signal: sig, hist: line.map((x, i) => (x == null || sig[i] == null ? null : x - sig[i])) };
}

function highest(src, n, i) {
  let m = -Infinity;
  for (let k = i - n + 1; k <= i; k++) if (src[k] > m) m = src[k];
  return m;
}
function lowest(src, n, i) {
  let m = Infinity;
  for (let k = i - n + 1; k <= i; k++) if (src[k] < m) m = src[k];
  return m;
}

export function stoch(bars, n, smoothK, smoothD) {
  const h = bars.map((b) => b.h);
  const l = bars.map((b) => b.l);
  const raw = bars.map((b, i) => {
    if (i < n - 1) return null;
    const hh = highest(h, n, i);
    const ll = lowest(l, n, i);
    return hh === ll ? null : (100 * (b.c - ll)) / (hh - ll);
  });
  const k = smoothK > 1 ? sma(raw, smoothK) : raw;
  return { k, d: sma(k, smoothD) };
}

/**
 * 오프닝 레인지 (장 시작 N분의 고가·저가): 그 N분이 끝난 뒤 봉부터 그날 내내 같은 값, 그 전에는 빈 값(아직 모름)
 * dayKey(t) = 거래소 날짜, tod(t) = 거래소 현지 하루 중 초, start = 정규장 시작(하루 중 초)
 */
export function openingRange(bars, minutes, dayKey, tod, start) {
  const hi = new Array(bars.length).fill(null);
  const lo = new Array(bars.length).fill(null);
  const end = start + minutes * 60;
  let day = null;
  let h = -Infinity;
  let l = Infinity;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const d = dayKey(b.t);
    if (d !== day) {
      day = d;
      h = -Infinity;
      l = Infinity;
    }
    const s = tod(b.t);
    if (s >= start && s < end) {
      if (b.h > h) h = b.h;
      if (b.l < l) l = b.l;
    } else if (s >= end && h > -Infinity) {
      hi[i] = h;
      lo[i] = l;
    }
  }
  return { hi, lo };
}

export function trueRange(bars) {
  return bars.map((b, i) => (i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c))));
}

export const atr = (bars, n) => rma(trueRange(bars), n);

/** 상대 거래량 (RVOL): 이 봉 거래량 ÷ 바로 앞 n봉 평균 거래량 (이 봉은 평균에 넣지 않는다) */
export function rvol(bars, n) {
  const out = new Array(bars.length).fill(null);
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    if (i >= n) {
      const avg = sum / n;
      out[i] = avg > 0 ? bars[i].v / avg : null;
      sum -= bars[i - n].v;
    }
    sum += bars[i].v;
  }
  return out;
}

/**
 * 시간대별 상대 거래량 (Relative Volume at Time, 분봉):
 * 오늘 이 시각까지 누적 거래량 ÷ 지난 n일의 "같은 시각까지" 누적 거래량 평균
 * dayKey(t) = 날 번호, tod(t) = 하루 중 몇 초째 (거래소 현지 시각)
 */
export function rvolAtTime(bars, n, dayKey, tod) {
  const out = new Array(bars.length).fill(null);
  const days = []; // 지난 날들 {tods, cums}
  let cur = null;
  for (let i = 0; i < bars.length; i++) {
    const k = dayKey(bars[i].t);
    if (!cur || cur.key !== k) {
      if (cur) days.push(cur);
      cur = { key: k, tods: [], cums: [] };
    }
    const s = tod(bars[i].t);
    const cum = (cur.cums.length ? cur.cums[cur.cums.length - 1] : 0) + bars[i].v;
    cur.tods.push(s);
    cur.cums.push(cum);
    if (days.length < n) continue;
    let total = 0;
    let cnt = 0;
    for (let d = days.length - n; d < days.length; d++) {
      const D = days[d];
      // 그날 s 이하 시각의 마지막 봉까지 누적
      let lo = 0;
      let hi = D.tods.length - 1;
      let j = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (D.tods[mid] <= s) {
          j = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      if (j >= 0) {
        total += D.cums[j];
        cnt++;
      }
    }
    out[i] = cnt && total > 0 ? cum / (total / cnt) : null;
  }
  return out;
}

// ── 같은 시각 봉 거래량 (0.60.0, 🔎 조합 검색 📊와 차트 RVOL "봉 하나"가 같이 쓴다 → 차트와 검색이 같은 숫자) ──
const DAY_S = 86400;
/** UTC 요일로 주말인가 (선물은 하루가 UTC 0시 = 한국 오전 9시에 시작) */
export const isWeekendT = (t) => {
  const d = (Math.floor(t / DAY_S) + 4) % 7; // 1970-01-01 = 목요일
  return d === 0 || d === 6;
};
/** 봉에 주말 거래가 있나 (주말 봉 중 거래량 > 0인 것이 하나라도) */
export const weekendTraded = (bars) => bars.some((b) => b.v > 0 && isWeekendT(b.t));
/** 같은 시각 평균에 쓸 앞 날 수의 끝: 평일 n개를 모으려면 달력으로 n × 7/5일 (10개 → 14일) */
export const sameTimeBack = (n) => Math.ceil(n * 1.4);

/**
 * 봉 하나의 같은 시각 비율 (순수): 이 봉 거래량 ÷ 앞 날들의 같은 시각 봉 거래량 평균.
 * 앞 날 = t − k×1일 (k = 1, 2, … sameTimeBack(n)). 그 시각 봉이 없는 날은 건너뛰고 최근 n개까지 모은다.
 * weekdayOnly = 평일 봉은 평일 봉끼리만 (주식·원자재 선물: 조용한 주말이 평균을 끌어내려 평일이 부풀지 않게). 주말 봉은 모든 날과.
 * idx = Map(봉 시각 → 번호), 없으면 만든다 (여러 봉을 잴 때는 한 번 만들어 넘긴다)
 * @returns {x(배수, 모은 게 min개 미만이거나 평균이 0이면 null), n(모은 개수), avg}
 */
export function sameTimeAt(bars, i, { n = 10, min = 5, weekdayOnly = false, idx = null } = {}) {
  const b = bars[i];
  if (!b) return { x: null, n: 0, avg: null };
  const at = idx ?? new Map(bars.map((x, k) => [x.t, k]));
  const wk = weekdayOnly && !isWeekendT(b.t);
  const back = sameTimeBack(n);
  let sum = 0;
  let cnt = 0;
  for (let k = 1; k <= back && cnt < n; k++) {
    const t = b.t - k * DAY_S;
    const j = at.get(t);
    if (j == null || j >= i) continue;
    if (wk && isWeekendT(t)) continue;
    sum += bars[j].v ?? 0;
    cnt++;
  }
  const avg = cnt ? sum / cnt : null;
  return { x: cnt >= min && avg > 0 ? (b.v ?? 0) / avg : null, n: cnt, avg };
}

/** 봉마다 같은 시각 비율 (차트 RVOL "봉 하나"). 값은 sameTimeAt와 같다 */
export function rvolSameTime(bars, opt = {}) {
  const idx = new Map(bars.map((x, k) => [x.t, k]));
  return bars.map((_, i) => sameTimeAt(bars, i, { ...opt, idx }).x);
}

/** 고점대비 하락률(%): 그때까지 가장 높은 종가 대비 */
export function drawdown(bars) {
  let max = -Infinity;
  return bars.map((b) => {
    if (b.c > max) max = b.c;
    return (b.c / max - 1) * 100;
  });
}

/** 이격도(%): 종가 / 이동평균 − 1 */
export function disparity(bars, n) {
  const m = sma(bars.map((b) => b.c), n);
  return m.map((x, i) => (x == null ? null : (bars[i].c / x - 1) * 100));
}

/**
 * Williams Fractals: 가운데 봉 고가가 양옆 n봉보다 높으면 고점(▼), 저가가 낮으면 저점(▲).
 * 오른쪽 n봉이 생겨야 확정 → 마지막 n봉에는 없다.
 */
export function fractals(bars, n = 2) {
  const up = [];
  const down = [];
  for (let i = n; i < bars.length - n; i++) {
    let hi = true;
    let lo = true;
    for (let k = 1; k <= n && (hi || lo); k++) {
      if (!(bars[i].h > bars[i - k].h && bars[i].h > bars[i + k].h)) hi = false;
      if (!(bars[i].l < bars[i - k].l && bars[i].l < bars[i + k].l)) lo = false;
    }
    if (hi) up.push(i);
    if (lo) down.push(i);
  }
  return { up, down };
}

/**
 * 꼭짓점(피벗) — TradingView ta.pivothigh·ta.pivotlow와 같게: 왼쪽 L개보다 확실히 높고(낮고), 오른쪽 R개보다 높거나 같다(낮거나 같다).
 * 같은 값이 이어지면 왼쪽 것이 꼭짓점. 오른쪽 R개가 생겨야 확정 → 마지막 R개에는 없다. 빈 값(null)이 끼면 꼭짓점 아님.
 */
export function pivots(src, L, R) {
  const hi = [];
  const lo = [];
  for (let i = L; i < src.length - R; i++) {
    const v = src[i];
    if (v == null) continue;
    let isHi = true;
    let isLo = true;
    for (let k = -L; k <= R && (isHi || isLo); k++) {
      if (!k) continue;
      const x = src[i + k];
      if (x == null) isHi = isLo = false;
      else if (k < 0) {
        if (x >= v) isHi = false;
        if (x <= v) isLo = false;
      } else {
        if (x > v) isHi = false;
        if (x < v) isLo = false;
      }
    }
    if (isHi) hi.push(i);
    if (isLo) lo.push(i);
  }
  return { hi, lo };
}

/**
 * 다이버전스 (TradingView "RSI Divergence Indicator"와 같은 규칙): 오실레이터(RSI) 꼭짓점을 바로 앞 같은 쪽 꼭짓점과 비교.
 * 두 꼭짓점 사이 봉 수가 minGap~maxGap일 때만 (TradingView _inRange: 기본 5~60).
 * - bull  상승: 가격 저가는 더 낮은데 RSI 바닥은 더 높다      - hbull 히든 상승: 가격 저가는 더 높은데 RSI 바닥은 더 낮다
 * - bear  하락: 가격 고가는 더 높은데 RSI 꼭대기는 더 낮다    - hbear 히든 하락: 가격 고가는 더 낮은데 RSI 꼭대기는 더 높다
 * 돌려주는 것: [{kind, a, b}] (a·b = 두 꼭짓점 봉 번호, a < b). b 오른쪽에 right개가 생겨야 확정이라 그만큼 늦게 나온다.
 */
export function divergences(bars, osc, { left = 5, right = 5, minGap = 5, maxGap = 60 } = {}) {
  const pv = pivots(osc, left, right);
  const out = [];
  const scan = (idx, key, up) => {
    for (let k = 1; k < idx.length; k++) {
      const a = idx[k - 1];
      const b = idx[k];
      const gap = b - a - 1;
      if (gap < minGap || gap > maxGap) continue;
      const dp = bars[b][key] - bars[a][key];
      const dr = osc[b] - osc[a];
      // 바닥(lo): 가격↓ RSI↑ = 상승, 가격↑ RSI↓ = 히든 상승 / 꼭대기(hi): 가격↑ RSI↓ = 하락, 가격↓ RSI↑ = 히든 하락
      if (up ? dp < 0 && dr > 0 : dp > 0 && dr < 0) out.push({ kind: up ? "bull" : "bear", a, b });
      else if (up ? dp > 0 && dr < 0 : dp < 0 && dr > 0) out.push({ kind: up ? "hbull" : "hbear", a, b });
    }
  };
  scan(pv.lo, "l", true);
  scan(pv.hi, "h", false);
  return out.sort((x, y) => x.b - y.b);
}

/** 52주 고점·저점 (일봉 252개, 주봉 52개) */
export function rollingHighLow(bars, n) {
  const hi = new Array(bars.length).fill(null);
  const lo = new Array(bars.length).fill(null);
  for (let i = 0; i < bars.length; i++) {
    const from = Math.max(0, i - n + 1);
    let h = -Infinity;
    let l = Infinity;
    for (let k = from; k <= i; k++) {
      if (bars[k].h > h) h = bars[k].h;
      if (bars[k].l < l) l = bars[k].l;
    }
    hi[i] = h;
    lo[i] = l;
  }
  return { hi, lo };
}

/**
 * VWAP: 세션(dayKey가 바뀌는 곳)마다 새로 시작. 가격 = (고+저+종)/3.
 * bands: 거래량 가중 표준편차 × 배수
 */
export function vwap(bars, dayKey, mults = []) {
  const v = new Array(bars.length).fill(null);
  const bands = mults.map(() => ({ up: new Array(bars.length).fill(null), dn: new Array(bars.length).fill(null) }));
  let key = null;
  let pv = 0;
  let vol = 0;
  let pv2 = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const k = dayKey(b.t);
    if (k !== key) {
      key = k;
      pv = vol = pv2 = 0;
    }
    const tp = (b.h + b.l + b.c) / 3;
    pv += tp * b.v;
    pv2 += tp * tp * b.v;
    vol += b.v;
    if (!vol) continue;
    const m = pv / vol;
    v[i] = m;
    const sd = Math.sqrt(Math.max(0, pv2 / vol - m * m));
    mults.forEach((x, j) => {
      bands[j].up[i] = m + x * sd;
      bands[j].dn[i] = m - x * sd;
    });
  }
  return { vwap: v, bands };
}

/** 앵커드 VWAP: from 번째 봉부터 */
export function anchoredVwap(bars, from) {
  const out = new Array(bars.length).fill(null);
  let pv = 0;
  let vol = 0;
  for (let i = Math.max(0, from); i < bars.length; i++) {
    const b = bars[i];
    const tp = (b.h + b.l + b.c) / 3;
    pv += tp * b.v;
    vol += b.v;
    out[i] = vol ? pv / vol : tp;
  }
  return out;
}

/** 클래식 피벗: 전날 고·저·종 → P, R1, R2, S1, S2 */
export function pivotLevels(h, l, c) {
  const p = (h + l + c) / 3;
  return { P: p, R1: 2 * p - l, S1: 2 * p - h, R2: p + (h - l), S2: p - (h - l) };
}

/**
 * 거래량 프로파일 (매물대): 보는 봉들의 저가~고가를 rows칸으로 똑같이 나누고 봉마다 거래량을 쌓는다.
 * 0.36.0: 봉 거래량은 그 봉의 저가~고가가 각 칸에 걸친 가격 길이 비율만큼 나눠 담는다 (전에는 걸친 칸에 똑같이).
 *   예) 저가 103.5 · 고가 106.2 · 거래량 900, 한 칸 1 → 103칸 0.5/2.7, 104·105칸 1/2.7, 106칸 0.2/2.7.
 *   고가 = 저가인 봉은 그 칸에 전부. 종가 ≥ 시가 봉의 거래량은 buy(매수)에도 쌓는다 (매도 = vol − buy).
 * @returns {{lo, hi, step, vol:number[], buy:number[], poc:number, vaLo:number, vaHi:number}} 가치 영역 = 거래량 70%
 */
export function volumeProfile(bars, rows = 24, valueArea = 0.7) {
  if (!bars.length) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bars) {
    if (b.l < lo) lo = b.l;
    if (b.h > hi) hi = b.h;
  }
  if (!(hi > lo)) return null;
  const step = (hi - lo) / rows;
  const vol = new Array(rows).fill(0);
  const buy = new Array(rows).fill(0);
  const cellOf = (p) => Math.max(0, Math.min(rows - 1, Math.floor((p - lo) / step)));
  for (const b of bars) {
    if (!b.v) continue;
    const up = b.c >= b.o;
    const a = cellOf(b.l);
    const z = cellOf(b.h);
    const span = b.h - b.l;
    for (let k = a; k <= z; k++) {
      // 걸친 길이 / 봉 길이 (한 칸 안에 다 들어가거나 고가 = 저가면 전부)
      const part = a === z || !(span > 0) ? 1 : Math.max(0, Math.min(b.h, lo + (k + 1) * step) - Math.max(b.l, lo + k * step)) / span;
      vol[k] += b.v * part;
      if (up) buy[k] += b.v * part;
    }
  }
  let poc = 0;
  for (let k = 1; k < rows; k++) if (vol[k] > vol[poc]) poc = k;
  const total = vol.reduce((s, x) => s + x, 0);
  let a = poc;
  let z = poc;
  let acc = vol[poc];
  while (acc < total * valueArea && (a > 0 || z < rows - 1)) {
    const below = a > 0 ? vol[a - 1] : -1;
    const above = z < rows - 1 ? vol[z + 1] : -1;
    if (above >= below) acc += vol[++z];
    else acc += vol[--a];
  }
  return { lo, hi, step, vol, buy, poc, vaLo: a, vaHi: z };
}

/**
 * 매물대에 진짜 매수·매도 넣기 (0.47.0): 작은 봉(바이낸스, tb = 시장가 매수량)을 매물대와 같은 칸 나누기로 쌓아
 * 칸마다 매수 비율(매수 ÷ 거래량)을 구하고, 그 칸 거래량(차트 봉으로 쌓은 것)에 곱한다 → 막대 길이는 그대로, 색 나눔만 진짜.
 * 작은 봉이 안 닿은 칸은 기간 전체 비율. 작은 봉 가격은 차트 가격 단위로 (flow.js가 1000PEPE 같은 배수를 나눠 둠)
 * @returns 새 prof ({...prof, buy, real: true, buyAll}) · 작은 봉이 없으면 null
 */
export function profileRealBuy(prof, sub) {
  if (!prof || !sub?.length) return null;
  const rows = prof.vol.length;
  const v = new Array(rows).fill(0);
  const b = new Array(rows).fill(0);
  let V = 0;
  let B = 0;
  const cellOf = (p) => Math.max(0, Math.min(rows - 1, Math.floor((p - prof.lo) / prof.step)));
  for (const r of sub) {
    if (!(r.v > 0)) continue;
    V += r.v;
    B += r.tb;
    const a = cellOf(r.l);
    const z = cellOf(r.h);
    const span = r.h - r.l;
    for (let k = a; k <= z; k++) {
      const part = a === z || !(span > 0) ? 1 : Math.max(0, Math.min(r.h, prof.lo + (k + 1) * prof.step) - Math.max(r.l, prof.lo + k * prof.step)) / span;
      v[k] += r.v * part;
      b[k] += r.tb * part;
    }
  }
  if (!(V > 0)) return null;
  const all = B / V;
  const buy = prof.vol.map((x, k) => x * (v[k] > 0 ? b[k] / v[k] : all));
  return { ...prof, buy, real: true, buyAll: all };
}

/**
 * 매물대 덩어리 1·2·3등 (0.36.0). 볼록 튀어나온 봉우리 단위로 묶는다 — 칸은 보통 모두 거래량이 있어서 "붙은 칸"으로 묶으면 전체가 한 덩어리가 된다.
 * - 봉우리 = 양옆 칸보다 큰 칸. 높은 봉우리부터 보고, 이미 고른 봉우리와의 사이가 이 봉우리 높이의 dip 배 이하로 꺼져 있어야 따로 센다
 *   (아니면 큰 덩어리의 일부). dip 0.7 = 30% 넘게 꺼져야 따로 (제가 정한 값, 설정에서 바꿈)
 * - 등수 = 봉우리 칸의 거래량 → 1등은 늘 POC
 * - 덩어리 범위(a~z, 테두리) = 봉우리에서 양옆으로 봉우리 높이의 70% 넘는 칸까지, 이웃 덩어리와의 가장 꺼진 칸은 넘지 않음
 *   (절반으로 잡으면 거래량이 넓게 고르게 퍼진 날 덩어리 하나가 거의 전체를 덮었다)
 * @returns {{peak, a, z, vol}[]} 등수 순서, 최대 n개
 */
export function profileNodes(vol, dip = 0.7, n = 3) {
  const rows = vol.length;
  const peaks = [];
  for (let k = 0; k < rows; k++) {
    if (!(vol[k] > 0)) continue;
    const left = k > 0 ? vol[k - 1] : -1;
    const right = k < rows - 1 ? vol[k + 1] : -1;
    if (vol[k] > left && vol[k] >= right) peaks.push(k);
  }
  peaks.sort((x, y) => vol[y] - vol[x] || x - y);
  const minBetween = (x, y) => {
    let m = Infinity;
    for (let k = Math.min(x, y); k <= Math.max(x, y); k++) m = Math.min(m, vol[k]);
    return m;
  };
  const picked = [];
  for (const p of peaks) {
    if (picked.every((q) => minBetween(p, q) <= vol[p] * dip)) picked.push(p);
    if (picked.length >= n) break;
  }
  const byPos = [...picked].sort((x, y) => x - y);
  const valley = (x, y) => {
    let at = x;
    for (let k = x; k <= y; k++) if (vol[k] < vol[at]) at = k;
    return at;
  };
  return picked.map((p) => {
    const i = byPos.indexOf(p);
    const leftStop = i > 0 ? valley(byPos[i - 1], p) : -1; // 이 칸은 넘지 않는다 (이웃 덩어리 쪽)
    const rightStop = i < byPos.length - 1 ? valley(p, byPos[i + 1]) : rows;
    const core = vol[p] * 0.7;
    let a = p;
    let z = p;
    while (a - 1 > leftStop && vol[a - 1] >= core) a--;
    while (z + 1 < rightStop && vol[z + 1] >= core) z++;
    return { peak: p, a, z, vol: vol[p] };
  });
}

/**
 * 빈 구간 (LVN, 0.36.0): 거래량이 칸 평균의 frac배 미만인 칸 중, 그 칸보다 아래와 위에 모두 평균 이상인 칸이 있는 것만 (두 매물대 사이).
 * 맨 위·맨 아래 칸은 꼬리만 닿아서 늘 적으니 빼려는 것. 붙은 칸은 한 구간으로. @returns {{a, z}[]}
 */
export function lowVolumeZones(vol, frac = 0.3) {
  const rows = vol.length;
  if (!rows) return [];
  const mean = vol.reduce((s, x) => s + x, 0) / rows;
  if (!(mean > 0)) return [];
  let first = -1;
  let last = -1;
  for (let k = 0; k < rows; k++) {
    if (vol[k] >= mean) {
      if (first < 0) first = k;
      last = k;
    }
  }
  const out = [];
  for (let k = first + 1; k < last; k++) {
    if (!(vol[k] < mean * frac)) continue;
    const prev = out[out.length - 1];
    if (prev && prev.z === k - 1) prev.z = k;
    else out.push({ a: k, z: k });
  }
  return out;
}

/**
 * 덩어리가 지금 가격 아래(지지)·위(저항)·같은 높이(지금 여기). 봉우리 칸(①②③ 선이 있는 칸)의 가격 범위로 본다 —
 * 덩어리 전체 범위로 보면 넓은 덩어리에서 선과 한참 떨어져도 "지금 여기"가 됐다
 */
export function nodeSide(prof, node, price) {
  const lo = prof.lo + node.peak * prof.step;
  const hi = lo + prof.step;
  return price > hi ? "support" : price < lo ? "resist" : "inside";
}

/** 최근 sec초 안의 봉이 시작하는 번호 (마지막 봉 시각 − sec 보다 뒤에 시작한 첫 봉) */
export function recentStart(bars, sec) {
  if (!bars.length) return 0;
  const from = bars[bars.length - 1].t - sec;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].t > from) hi = m;
    else lo = m + 1;
  }
  return lo;
}

/**
 * 위·아래 길 (0.37.0): 지금 가격에서 위로 d, 아래로 d 안에 쌓인 거래량. 봉 거래량은 매물대와 같이 저가~고가에 걸친 길이 비율로 나눈다
 * (고가 = 저가인 봉은 그 가격이 들어간 쪽에 전부). @returns {{up, down}}
 */
export function pathVolume(bars, price, d) {
  let up = 0;
  let down = 0;
  for (const b of bars) {
    if (!b.v) continue;
    const span = b.h - b.l;
    if (!(span > 0)) {
      if (b.l >= price && b.l < price + d) up += b.v;
      else if (b.l < price && b.l >= price - d) down += b.v;
      continue;
    }
    up += (b.v * Math.max(0, Math.min(b.h, price + d) - Math.max(b.l, price))) / span;
    down += (b.v * Math.max(0, Math.min(b.h, price) - Math.max(b.l, price - d))) / span;
  }
  return { up, down };
}

/** 위가 아래의 ratio배 이상 = "short"(위 막힘 · 아래 빈 길), 아래가 위의 ratio배 이상 = "long", 그 사이 = "even", 둘 다 0 = null */
export function pathSide(up, down, ratio = 2) {
  if (!(up + down > 0)) return null;
  if (up >= down * ratio) return "short";
  if (down >= up * ratio) return "long";
  return "even";
}

/**
 * 위·아래 벽 (0.37.0): 지금 가격 칸에서 위·아래로 가며 처음 나오는 '칸 평균보다 두꺼운 칸'.
 * 위 벽 = 그 칸의 아래 끝, 아래 벽 = 그 칸의 위 끝 (가격이 거기서부터 두꺼운 거래량에 닿는다). 없으면 null
 */
export function profileWalls(prof, price) {
  const { lo, step, vol } = prof;
  const rows = vol.length;
  const mean = vol.reduce((s, x) => s + x, 0) / rows;
  if (!(mean > 0)) return { up: null, down: null };
  const cur = Math.floor((price - lo) / step);
  let up = null;
  let down = null;
  for (let k = Math.max(cur + 1, 0); k < rows; k++) {
    if (vol[k] >= mean) {
      up = lo + k * step;
      break;
    }
  }
  for (let k = Math.min(cur - 1, rows - 1); k >= 0; k--) {
    if (vol[k] >= mean) {
      down = lo + (k + 1) * step;
      break;
    }
  }
  return { up, down };
}

/**
 * 위·아래 길 채점 (0.37.0): 지난 봉마다 그때까지의 봉으로 '위·아래 길'을 다시 판정해 보고, 맞았는지 센다.
 * - 판정: 봉 i 종가 c에서 위로 d, 아래로 d (d = 그 봉 ATR × dist) 안 거래량 → pathSide
 * - 창: win.count = 봉 i까지 count봉 · win.sec = 봉 i 시각 − sec보다 뒤 · win.from = 그 번호부터 (앵커). 창이 다 차야 판정 (minBars봉 이상)
 * - 시험: 롱 쪽·숏 쪽이 나온 봉의 종가에서 시작, 다음 봉부터 hold봉 안에 ±(그 봉 ATR × target) 중 판정 쪽이 먼저 닿으면 맞음, 반대쪽이 먼저면 틀림.
 *   한 봉에서 둘 다 닿음(어느 쪽이 먼저인지 모름)·hold봉 안에 둘 다 안 닿음(안 움직임)은 세지 않는다.
 *   시험 중에는 새로 판정하지 않는다 (같은 흐름을 여러 번 세지 않기). 끝난 봉의 종가에서 다시 판정
 * - 거래량은 촘촘한 가격 칸(평균 ATR의 1/4)에 굴려 가며 넣고 뺀다 (봉마다 처음부터 다시 세면 1분봉 10일 = 14,400봉 × 봉 수라 너무 느림)
 * - 미래 봉을 쓰지 않는다: 판정은 봉 i까지, 결과는 i+1부터
 * @returns {{long: {n, win}, short: {n, win}}}
 */
export function pathScore(bars, atrs, { win = { count: 200 }, dist = 2, ratio = 2, hold = 20, target = 1, minBars = 20 } = {}) {
  const N = bars.length;
  const out = { long: { n: 0, win: 0 }, short: { n: 0, win: 0 } };
  const first = Math.max(0, win.from ?? 0);
  if (N - first < minBars + 1) return out;
  let gLo = Infinity;
  let gHi = -Infinity;
  let aSum = 0;
  let aCnt = 0;
  for (let i = first; i < N; i++) {
    const b = bars[i];
    if (b.l < gLo) gLo = b.l;
    if (b.h > gHi) gHi = b.h;
    if (atrs[i] > 0) {
      aSum += atrs[i];
      aCnt++;
    }
  }
  if (!(gHi > gLo) || !aCnt) return out;
  const g = Math.max(aSum / aCnt / 4, (gHi - gLo) / 20000);
  const cells = Math.floor((gHi - gLo) / g) + 1;
  const grid = new Float64Array(cells);
  let tot = 0;
  const cellOf = (p) => Math.max(0, Math.min(cells - 1, Math.floor((p - gLo) / g)));
  const put = (b, sign) => {
    if (!b.v) return;
    tot += sign * b.v;
    const a = cellOf(b.l);
    const z = cellOf(b.h);
    const span = b.h - b.l;
    for (let k = a; k <= z; k++) {
      const part = a === z || !(span > 0) ? 1 : Math.max(0, Math.min(b.h, gLo + (k + 1) * g) - Math.max(b.l, gLo + k * g)) / span;
      grid[k] += sign * b.v * part;
    }
  };
  const sum = (x, y) => {
    let s = 0;
    for (let k = cellOf(x); k <= cellOf(y); k++) {
      const lo = gLo + k * g;
      s += (grid[k] * Math.max(0, Math.min(y, lo + g) - Math.max(x, lo))) / g;
    }
    return s > tot * 1e-9 ? s : 0; // 넣고 뺀 뒤 남는 아주 작은 찌꺼기는 0
  };
  let w0 = first;
  let test = null;
  for (let i = first; i < N; i++) {
    const b = bars[i];
    put(b, 1);
    if (win.count) while (i - w0 + 1 > win.count) put(bars[w0++], -1);
    else if (win.sec) while (w0 < i && bars[w0].t <= b.t - win.sec) put(bars[w0++], -1);
    if (test) {
      const upHit = b.h >= test.c + test.T;
      const dnHit = b.l <= test.c - test.T;
      if (upHit || dnHit) {
        if (!(upHit && dnHit)) {
          const s = out[test.side];
          s.n++;
          if ((test.side === "long") === upHit) s.win++;
        }
        test = null;
      } else if (i - test.i >= hold) test = null;
    }
    const n = i - w0 + 1;
    const full = win.count ? n >= win.count : win.sec ? w0 > first || bars[first].t <= b.t - win.sec : true;
    if (test || !full || n < minBars || !(atrs[i] > 0)) continue;
    const d = atrs[i] * dist;
    const side = pathSide(sum(b.c, b.c + d), sum(b.c - d, b.c), ratio);
    if (side === "long" || side === "short") test = { i, c: b.c, T: atrs[i] * target, side };
  }
  return out;
}
