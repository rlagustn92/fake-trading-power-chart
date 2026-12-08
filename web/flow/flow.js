// 진짜 매수·매도 (0.47.0, 사용자 요청 2026-12-05: "매물대도 숫자로 안 나와 있어서 … 매도 매수 숫자와 델타도 보였으면")
// 바이낸스 선물 봉에는 "시장가로 산 양"(테이커 매수 거래량 tb)이 같이 온다 → 매수 = tb, 매도 = 거래량 − tb, 델타 = 매수 − 매도.
// - 코인·선물 차트만. 바이낸스 차트는 그 종목 그대로, OKX·하이퍼리퀴드 차트는 바이낸스의 같은 종목(가격이 5% 안인 것)에서
//   매수 비율(tb ÷ 거래량)만 가져와 그 차트 거래량에 곱한다 → 거래소가 달라도 숫자 단위는 그 차트 거래량과 같다.
// - 차트 저장소(market.db)와 따로 메모리에만 (앱을 다시 켜면 다시 받는다). 보이는 범위 근처만 1,000봉씩(무게 5, 과거 봉 받기 몫 안에서),
//   지금 봉은 차트와 같은 봉 연결로 실시간. 여러 칸·지표가 같은 종목·봉이면 한 번만 받는다.
// - 리플레이 중에는 쓰는 쪽(지표)이 리플레이 시각까지 다 끝난 봉만 쓴다 (만드는 중인 봉의 매수량에는 그 뒤 체결이 섞여 있다).
import * as BN from "../sources/binance.js";
import { TF_SEC } from "../core/bars.js";

/** 바이낸스 봉이 있는 봉 (월봉·년봉은 저장된 일봉을 묶어서 → 매수량을 맞출 봉이 없다) */
export const FLOW_TFS = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"];
const CHUNK = 1000; // 1,000개까지 무게 5 (1,500개는 10)
const MAX_STEPS = 30; // 한 번에 이어 받는 요청 수 (3만 봉 · 무게 150). 더 모자라면 다음에 화면을 움직일 때 이어서
const KEEP = 16; // 아무도 안 쓰는 종목·봉 저장 칸은 이만큼만 남긴다
const MULTS = [1, 1000, 1e6]; // 바이낸스 가격 ÷ 차트 가격 (1000PEPE처럼 묶음으로 파는 종목)

const stores = new Map(); // `${sym}|${tf}` → Store
const resolved = new Map(); // 차트 종목 id → {sym, mult} | {none: 이유}

/** 차트 종목 → 바이낸스에서 찾아볼 이름들. 안 되는 종목이면 {none} */
export function flowCandidates(info) {
  if (!info || info.kind !== "perp" || !info.symbol) return { none: "코인·선물 차트만 돼요 (바이낸스 체결 기준)" };
  if (info.daily === "binance") return { direct: info.symbol };
  let base = null;
  if (info.daily === "okx") base = info.symbol.replace(/-USDT-SWAP$/, "");
  else if (info.daily === "hyperliquid") base = info.symbol.replace(/^[a-z0-9]+:/, "").replace(/^k(?=[A-Z0-9]{2})/, "");
  if (!base || !/^[A-Z0-9]+$/.test(base)) return { none: "바이낸스에 같은 종목이 없어요" };
  return { list: [base, `1000${base}`, `1000000${base}`, `1M${base}`].map((b) => `${b}USDT`) };
}

/** 바이낸스 가격 ÷ 차트 가격이 1·1000·100만 중 하나에 5% 안으로 맞으면 그 배수, 아니면 null */
export function multOf(bnPx, chartPx) {
  if (!(bnPx > 0) || !(chartPx > 0)) return null;
  const r = bnPx / chartPx;
  return MULTS.find((m) => Math.abs(Math.log(r / m)) < 0.05) ?? null;
}

/** OKX·하이퍼리퀴드 차트: 바이낸스에 이름이 있고, 같은 시각 1분봉 종가가 차트 가격과 맞는 것 */
async function resolve(info, ref) {
  const hit = resolved.get(info.id);
  if (hit) return hit;
  const c = flowCandidates(info);
  let out;
  if (c.none) out = { none: c.none };
  else if (c.direct) out = { sym: c.direct, mult: 1 };
  else {
    const have = await BN.symbols();
    out = { none: "바이낸스에 같은 종목이 없어요" };
    const at = Math.min(Date.now() / 1000, ref.t + ref.sec - 1);
    for (const sym of c.list) {
      if (!have.has(sym)) continue;
      const rows = await BN.klines(sym, "1m", { endSec: at, limit: 1 });
      const m = multOf(rows[rows.length - 1]?.c, ref.c);
      if (m != null) {
        out = { sym, mult: m };
        break;
      }
    }
  }
  resolved.set(info.id, out);
  return out;
}
/** 🔎 조합 검색 ⚖ (0.60.0): 차트 종목 → 바이낸스 같은 종목 {sym, mult} | {none}. ref = {t, sec, c} (그 봉 끝의 1분봉 종가와 견준다) */
export const resolveFlow = resolve;

/** 봉 받은 구간 목록 segs([{lo, hi}], 봉 시작 시각, 정렬) 중 a~b에서 빠진 곳들 (first = 상장 첫 봉, 그 앞은 없음) */
export function gapsOf(segs, sec, a, b, first = -Infinity) {
  let cur = Math.max(a, first);
  const out = [];
  for (const g of segs) {
    if (g.hi + sec <= cur) continue;
    if (g.lo > b) break;
    if (g.lo > cur) out.push({ a: cur, b: g.lo - sec });
    cur = Math.max(cur, g.hi + sec);
  }
  if (cur <= b) out.push({ a: cur, b });
  return out;
}

/** 구간 하나 더하고 겹치거나 붙은 것끼리 합친다 */
export function addSeg(segs, sec, lo, hi) {
  const all = [...segs, { lo, hi }].sort((x, y) => x.lo - y.lo);
  const out = [];
  for (const g of all) {
    const p = out[out.length - 1];
    if (p && g.lo <= p.hi + sec) p.hi = Math.max(p.hi, g.hi);
    else out.push({ ...g });
  }
  return out;
}

class Store {
  constructor(sym, tf) {
    this.sym = sym;
    this.tf = tf;
    this.sec = TF_SEC[tf];
    this.rows = new Map(); // 봉 시작 t → {t, o, h, l, c, v, tb}
    // 받은 구간이 여럿일 수 있다 (지금 근처 + 리플레이로 간 몇 주 전) → 사이를 다 받지 않는다
    this.segs = [];
    this.first = -Infinity; // 상장 첫 봉 (그 앞은 없음)
    this.want = []; // 부탁받은 범위들 {a, b} (최근 것부터 채운다)
    this.tried = new Map(); // 받으려던 빈 곳의 끝 → 언제 (거래소에 그 봉이 없을 때 같은 곳을 1분 안에 또 받지 않게)
    this.running = false;
    this.retryAt = 0;
    this.err = "";
    this.subs = new Set(); // (full) => … full = 지난 봉이 새로 들어옴, 아니면 지금 봉만 바뀜
    this.off = null;
    this.offTimer = 0;
    this.timer = 0;
    this.full = false;
    this.used = Date.now();
  }
  attach(fn) {
    this.subs.add(fn);
    this.used = Date.now();
    clearTimeout(this.offTimer);
    this.off ??= BN.subscribeFlow(this.sym, this.tf, (r) => this.live(r));
  }
  detach(fn) {
    this.subs.delete(fn);
    this.used = Date.now();
    if (this.subs.size) return;
    // 칸을 바꾸는 사이(지표 다시 만들기)에 끊었다 다시 잇지 않게 조금 기다린다
    this.offTimer = setTimeout(() => {
      if (this.subs.size) return;
      this.off?.();
      this.off = null;
    }, 30e3);
    tidy();
  }
  gaps(a, b) {
    return gapsOf(this.segs, this.sec, a, b, this.first);
  }
  covers(a, b) {
    return !this.gaps(a, b).length;
  }
  recent(b) {
    const t = this.tried.get(b);
    return t != null && Date.now() - t < 60e3;
  }
  need(a, b) {
    if (this.covers(a, b)) return;
    this.want.push({ a, b });
    if (this.want.length > 8) this.want.splice(0, this.want.length - 8);
    this.run();
  }
  async run() {
    if (this.running || Date.now() < this.retryAt) return;
    this.running = true;
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        // 가장 최근에 부탁받은 범위에서 가장 늦은 빈 곳부터: 그 끝에서 1,000봉 거슬러 받기
        let gap = null;
        while (this.want.length && !gap) {
          const w = this.want[this.want.length - 1];
          const gs = this.gaps(w.a, w.b).filter((g) => !this.recent(g.b));
          if (gs.length) gap = gs[gs.length - 1];
          else this.want.pop();
        }
        if (!gap) break;
        const now = Date.now() / 1000;
        this.tried.set(gap.b, Date.now());
        if (this.tried.size > 200) for (const [k, t] of this.tried) if (Date.now() - t > 60e3) this.tried.delete(k);
        const rows = await BN.klines(this.sym, this.tf, { endSec: Math.min(gap.b + this.sec - 1, now), limit: CHUNK, bulk: true, flow: true });
        for (const r of rows) this.rows.set(r.t, r);
        // 1,000개보다 적게 오면 그 앞은 없다 (상장 전)
        if (rows.length < CHUNK) this.first = Math.max(this.first, rows.length ? rows[0].t : gap.b + this.sec);
        if (rows.length) {
          // 다 지난 빈 곳이면 끝까지 받은 셈 (거래소 점검 등으로 빠진 봉이 있어도 다시 받지 않는다)
          const done = gap.b + this.sec <= now;
          this.segs = addSeg(this.segs, this.sec, rows[0].t, done ? Math.max(rows[rows.length - 1].t, gap.b) : rows[rows.length - 1].t);
        }
        this.err = "";
        this.ping(true);
      }
    } catch (e) {
      this.err = String(e?.message ?? e);
      this.retryAt = Date.now() + 15e3;
      setTimeout(() => this.subs.size && this.run(), 15e3 + 100);
      this.ping(true);
    } finally {
      this.running = false;
    }
  }
  live(r) {
    const last = this.segs[this.segs.length - 1];
    if (!last) return; // 처음 받기가 지금 봉까지 받는다
    this.rows.set(r.t, { t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v, tb: r.tb, n: r.n });
    if (r.t >= last.lo && r.t <= last.hi + this.sec) last.hi = Math.max(last.hi, r.t);
    else if (r.t > last.hi + this.sec && r.t - last.hi <= CHUNK * this.sec) {
      // 연결이 끊겼다 이어졌다 → 지금 봉을 새 구간으로 두고 사이를 채운다 (멀리 떨어진 리플레이 구간이면 건드리지 않음)
      this.segs = addSeg(this.segs, this.sec, r.t, r.t);
      this.need(last.hi, r.t);
    }
    this.ping(false);
  }
  ping(full) {
    this.full ||= full;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      const f = this.full;
      this.timer = 0;
      this.full = false;
      for (const fn of this.subs) {
        try {
          fn(f);
        } catch (e) {
          console.warn("[flow] 알림 실패", e);
        }
      }
    }, 200);
  }
}

function storeOf(sym, tf) {
  const key = `${sym}|${tf}`;
  let s = stores.get(key);
  if (!s) stores.set(key, (s = new Store(sym, tf)));
  return s;
}

/** 아무도 안 쓰는 저장 칸이 많으면 오래된 것부터 버린다 */
function tidy() {
  const idle = [...stores.entries()].filter(([, s]) => !s.subs.size).sort((a, b) => a[1].used - b[1].used);
  for (let i = 0; i < idle.length - KEEP; i++) {
    idle[i][1].off?.();
    stores.delete(idle[i][0]);
  }
}

/**
 * 지표 하나가 쓰는 손잡이. onChange(full): 받은 봉이 바뀌면 (0.2초에 한 번까지)
 *   state: "wait" 찾는 중·받는 중 · "ok" · "none" 안 되는 종목·봉 · "error" 못 받음(15초 뒤 다시)
 *   share(t): 그 봉의 매수 비율 0~1 (모르면 null) · rows(a, b): a ≤ t < b 봉들 (가격은 차트 가격으로) + 다 있는지
 *   need(a, b, ref): 봉 시작 a~b가 필요 (ref = 차트 봉 {t, c, sec}: OKX·하이퍼리퀴드는 처음에 가격으로 같은 종목인지 본다)
 */
export function openFlow(info, tf, onChange) {
  const listen = (full) => onChange?.(full);
  let store = null;
  let pending = null; // 종목 찾는 동안 들어온 need
  let finding = false;
  let gone = false;
  const h = {
    tf,
    sym: null,
    mult: 1,
    why: "",
    get state() {
      if (h.why) return "none";
      if (!store) return "wait";
      if (store.err && !store.segs.length) return "error";
      return store.segs.length ? "ok" : "wait";
    },
    get error() {
      return store?.err ?? "";
    },
    /** 출처 한 줄 (범례) */
    get source() {
      if (!h.sym) return "";
      return info.daily === "binance" ? "바이낸스 체결" : `바이낸스 ${h.sym.replace(/USDT$/, "")} 매수 비율`;
    },
    /** 그 봉 (바이낸스 값 그대로: 가격은 바이낸스 단위, n = 체결 수) */
    row(t) {
      return store?.rows.get(t) ?? null;
    },
    share(t) {
      const r = store?.rows.get(t);
      return r && r.v > 0 ? Math.min(1, Math.max(0, r.tb / r.v)) : null;
    },
    rows(a, b) {
      if (!store?.segs.length) return { list: [], complete: false };
      const s = store.sec;
      const base = store.segs[0].lo; // 봉 시작 시각 눈금 (주봉은 월요일이라 0에서 세지 않는다)
      const end = Math.min(b, store.segs[store.segs.length - 1].hi + s);
      const list = [];
      for (let t = base + Math.ceil((a - base) / s) * s; t < end; t += s) {
        const r = store.rows.get(t);
        if (r) list.push(h.mult === 1 ? r : { ...r, o: r.o / h.mult, h: r.h / h.mult, l: r.l / h.mult, c: r.c / h.mult });
      }
      return { list, complete: store.covers(a, Math.min(b, Date.now() / 1000) - 1) };
    },
    need(a, b, ref) {
      if (gone || h.why) return;
      if (store) return store.need(a, b);
      pending = { a: Math.min(pending?.a ?? a, a), b: Math.max(pending?.b ?? b, b) };
      if (finding) return;
      finding = true;
      resolve(info, ref)
        .then((r) => {
          finding = false;
          if (gone) return;
          if (r.none) {
            h.why = r.none;
            return listen(true);
          }
          h.sym = r.sym;
          h.mult = r.mult;
          store = storeOf(r.sym, tf);
          store.attach(listen);
          const p = pending;
          pending = null;
          store.need(p.a, p.b);
          listen(true);
        })
        .catch((e) => {
          finding = false;
          console.warn("[flow] 바이낸스 종목 찾기 실패", e?.message ?? e); // 다음 need 때 다시 (기억하지 않음)
        });
    },
    dispose() {
      gone = true;
      store?.detach(listen);
    },
  };
  if (!FLOW_TFS.includes(tf)) h.why = "월봉·년봉은 안 돼요";
  else {
    const c = flowCandidates(info);
    if (c.none) h.why = c.none;
  }
  return h;
}

/** 매물대 칸마다 매수 비율을 낼 작은 봉: 기간 span(초)이 max개 봉 안에 드는 가장 작은 봉 (차트 봉보다 크지 않게) */
export function subTfFor(span, chartTf, max = 3000) {
  const list = ["1m", "5m", "15m", "1h", "4h", "1D", "1W"].filter((t) => TF_SEC[t] <= (TF_SEC[chartTf] ?? Infinity));
  for (const t of list) if (span / TF_SEC[t] <= max) return t;
  return list[list.length - 1] ?? "1D";
}
