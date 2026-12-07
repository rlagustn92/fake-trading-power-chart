// 한투(한국투자증권) 실시간 체결로 국내 주식 풋프린트 (0.56.0, 사용자 요청 2026-12-06: "한투 API 붙이는 거까지")
// - Rust(src-tauri/src/kis.rs)가 한투 웹소켓에서 국내주식 실시간체결가를 받아 0.25초마다 보낸다 (키는 Rust 안에만, 주문 · 계좌 주소 없음).
//   0.57.0부터 프리 · 애프터 체결도 온다 (사용자: "프리 애프터도 풋프린트를 받고 싶은 건데").
//   0.57.1: 통합(H0UNCNT0)은 정규장에 넥스트레이드가 섞여 KRX 봉과 달랐다 → Rust가 08:55~15:35 KRX(H0STCNT0), 그 밖은 넥스트레이드(H0NXCNT0)로
//   구독을 바꾸고, 체결마다 거래소 x(0 KRX · 1 넥스트레이드)를 붙인다. 정규장 09:00~15:40은 KRX 체결만, 그 밖은 넥스트레이드 체결만 모은다 (= 분봉과 같은 기준).
//   한투 실시간 구독은 연결 하나에 3종목까지였다 (2026-12-07) → 화면 칸 종목을 먼저 보내고, 넘치면 Rust가 배운 수(cap)를 보여 준다.
// - 한투에는 지난 체결을 주는 곳이 없다 → 앱을 켜 둔 동안 체결을 1분 조각으로 모아 PC(market.db footprint 표, 이름 "KRX:005930")에 쌓는다.
//   끊김 없이 받은 1분만 저장한다. 체결이 없던 거래 시간 1분은 "0|"로 (그날 그 종목 체결을 하나라도 봤을 때만 → 휴일 · 거래정지는 안 씀).
// - 거래 시간 (한국 시각, 2026-12-04 한투 1분봉으로 확인): 넥스트레이드 프리 08:00~08:49 · 정규장 09:00~15:19 ·
//   종가 동시호가 15:30 (한 번) · 넥스트레이드 애프터 15:40~19:59. 넥스트레이드에 없는 종목은 프리 · 애프터가 "0|"로 남는다.
// - 체결 구분 1 = 시장가로 산 체결(매수), 5 = 판 체결(매도). 그 밖(장 시작 · 마감 동시호가 같은 단일가 체결)은 반반으로 나눈다 → 델타 0.
// - 늦게 온 체결 (0.57.0): 이미 닫아 저장한 1분에 오면 더해서 다시 저장한다 (0.56.0은 버려서 09:00~09:02 거래량이 공식 1분봉보다 최대 2.4% 적었다).
// - 모은 1분은 지금 봉을 잇는 데도 쓴다 (krTail → core/data.js): 저장된 한투 1분봉 뒤를 실시간으로.
// - 볼 종목 = 화면 칸 + 관심종목의 국내 주식 (이 순서, 최대 40개 · 한투 한도만큼만 실제로 받음). 평일 07:58~20:02에만 연결한다.
import { invoke, listen, logInfo } from "../platform.js";
import { describe } from "../core/symbols.js";
import { setSourceStatus } from "../sources/status.js";
import * as KS from "../sources/kis.js";
import { encodePiece, decodePiece } from "./footprint.js";

export const KST = 9 * 3600;
/** 거래 시간 [첫 분, 끝 분] (한국 시각 하루 중 분, 끝 포함) */
export const SESSIONS = [
  [8 * 60, 8 * 60 + 49], // 넥스트레이드 프리
  [9 * 60, 15 * 60 + 19], // 정규장 (09:00 봉 = 시가 동시호가 포함)
  [15 * 60 + 30, 15 * 60 + 30], // 종가 동시호가
  [15 * 60 + 40, 19 * 60 + 59], // 넥스트레이드 애프터
];
const DAY_FROM = 8 * 60; // 체결을 받는 시간 08:00 ~ 20:00
const DAY_TO = 20 * 60;
const MAX_CODES = 40;
const KEEP_SEC = 3 * 86400; // 메모리에 두는 1분 조각 (그 전은 PC에서)

/** 국내 주식 차트면 종목코드 6자리 (005930.KS → 005930), 아니면 null */
export function krCodeOf(info) {
  if (!info || info.kind !== "kr") return null;
  const m = /^([0-9A-Z]{6})\.(KS|KQ)$/.exec(String(info.id ?? ""));
  return m ? m[1] : null;
}

/** 한국 날짜 번호 (유닉스 초 → 1970-01-01부터 며칠째, 한국 시간) */
export const kstDay = (t) => Math.floor((t + KST) / 86400);
/** 한국 시간 하루 안의 분 (0 ~ 1439) */
export const kstMin = (t) => Math.floor((((t + KST) % 86400) + 86400) % 86400 / 60);
/** 토 · 일 */
export const weekend = (t) => {
  const dow = (kstDay(t) + 4) % 7; // 1970-01-01 = 목요일 → 0 = 일요일
  return dow === 0 || dow === 6;
};
/** 거래 시간 1분인가 (평일 SESSIONS, 시작 시각 mt 초) */
export const sessionMinute = (mt) => {
  if (weekend(mt)) return false;
  const m = kstMin(mt);
  return SESSIONS.some(([a, b]) => m >= a && m <= b);
};
/** 한투에 붙어 있을 시간인가 (평일 07:58 ~ 20:01:59) */
export const connectWindow = (ms) => {
  const t = Math.floor(ms / 1000);
  const m = kstMin(t);
  return !weekend(t) && m >= DAY_FROM - 2 && m < DAY_TO + 2;
};
/** 정규장 [09:00, 15:40) (한국 시각 하루 중 분) = KRX 체결만 쓰는 시간 (core/intraday.js KR_RTH와 같음) */
const RTH_MIN = [9 * 60, 15 * 60 + 40];
/**
 * 모을 체결인가: 평일 08:00 ~ 20:00 시각의 체결.
 * 0.57.1: 정규장 안은 KRX(x 0) 체결만, 그 밖은 넥스트레이드(x 1) 체결만 (분봉도 정규장 KRX · 앞뒤 넥스트레이드). x가 없으면 (예전 형식) 시각만 본다
 */
export const keepTrade = (r) => {
  const m = kstMin(r.t);
  if (weekend(r.t) || m < DAY_FROM || m >= DAY_TO) return false;
  if (r.x == null) return true;
  const rth = m >= RTH_MIN[0] && m < RTH_MIN[1];
  return rth ? r.x === 0 : r.x === 1;
};
const newMin = () => ({ n: 0, p: new Map(), v: 0, saved: false, o: null, h: 0, l: 0, c: 0, vol: 0, ot: 0, ct: 0 });

/**
 * 1분 조각 모으기 (시험에서 시계 · 저장을 바꿔 끼워 쓴다).
 * status({ok, msg, code}) · trades([{c, t, p, q, d, n, k}]) · tick() (1초마다). 끝난 1분은 put(sym, [[mt, 글자]])로 PC에
 */
export class KisRecorder {
  constructor({ now = () => Date.now(), put = async () => {}, grace = 3000, margin = 5000, log = null } = {}) {
    this.now = now;
    this.put = put;
    this.log = log; // 하루 한 번 장 구분 기록 (app.log)
    this.diag = null; // {day, b: {"코드 시간대:장구분": [건, 주]}}
    this.grace = grace; // 1분이 끝나고 이만큼 더 기다린 뒤 닫는다 (늦게 오는 체결)
    this.margin = margin; // 구독이 1분 시작보다 이만큼 먼저여야 그 1분을 다 본 것 (PC 시계 차이)
    this.codes = new Map(); // 코드 → {cov, next, mins: Map(mt → {n, p, v, saved}), days: Set, hold: []}
    this.ver = 0;
    this.seen = 0; // 받은 체결 중 가장 늦은 거래소 시각 (초) → PC 시계가 빨라도 1분을 일찍 닫지 않게
    this.out = new Map(); // sym → Map(mt → 글자) 저장 기다림 (같은 1분을 여러 번 고치면 마지막 것만)
    this.saveTimer = 0;
    this.subs = new Set();
  }
  st(code) {
    let s = this.codes.get(code);
    if (!s) this.codes.set(code, (s = { cov: null, next: null, mins: new Map(), days: new Set(), hold: [] }));
    return s;
  }
  /** 연결 상태: 구독 성공(sub) = 그 종목은 지금부터 빠짐없이 받음 · 끊김 = 다시 구독할 때까지 저장 멈춤 */
  status({ ok, msg, code } = {}) {
    if (ok && msg === "sub" && code) {
      const s = this.st(code);
      if (s.cov == null) {
        s.cov = Math.max(this.now(), this.seen * 1000);
        s.next = Math.ceil((s.cov + this.margin) / 60000) * 60;
      }
      return;
    }
    if (ok) return; // connected 등
    if (code) this.stop(this.st(code));
    else for (const s of this.codes.values()) this.stop(s);
  }
  stop(s) {
    s.cov = null;
    s.next = null;
  }
  /** 구독을 뺀 종목 (보는 목록에서 빠짐) */
  drop(codes) {
    for (const c of codes) if (this.codes.has(c)) this.stop(this.codes.get(c));
  }
  trades(list) {
    let any = false;
    for (const r of list ?? []) {
      if (!r || !(r.p > 0) || !(r.q > 0) || !keepTrade(r)) continue;
      if (this.log) this.note(r);
      const s = this.st(r.c);
      if (r.t > this.seen) this.seen = r.t;
      const mt = Math.floor(r.t / 60) * 60;
      let m = s.mins.get(mt);
      if (!m) s.mins.set(mt, (m = newMin()));
      // 봉 (지금 봉 잇기용): 시가 · 종가는 체결 시각(초)으로, 같은 초 안은 받은 순서. 늦게 온 체결이 종가를 바꾸지 않게
      if (m.o == null) (m.o = m.h = m.l = m.c = r.p), (m.ot = m.ct = r.t);
      else {
        if (r.t < m.ot) (m.o = r.p), (m.ot = r.t);
        if (r.t >= m.ct) (m.c = r.p), (m.ct = r.t);
      }
      if (r.p > m.h) m.h = r.p;
      if (r.p < m.l) m.l = r.p;
      m.vol += r.q;
      const b = r.d === 1 ? r.q : r.d === 5 ? 0 : r.q / 2;
      const x = m.p.get(r.p);
      if (x) {
        x[0] += b;
        x[1] += r.q - b;
      } else m.p.set(r.p, [b, r.q - b]);
      m.n += r.n || 1;
      m.v = ++this.ver;
      any = true;
      if (m.saved) this.queue(r.c, mt, m); // 이미 닫아 저장한 1분에 늦게 온 체결 → 더해서 다시 저장 (0.57.0)
      // 그날 첫 체결 → 앞서 체결 없이 닫힌 장중 1분을 "0|"로 저장
      const day = kstDay(mt);
      if (!s.days.has(day)) {
        s.days.add(day);
        const keep = [];
        for (const h of s.hold) if (kstDay(h) === day) this.save(r.c, h, s);
        else keep.push(h);
        s.hold = keep;
      }
    }
    if (any) this.ping();
  }
  /**
   * 장 구분 기록 (0.57.0): 시간대(프리 · 정규 · 종가 · 애프터) × 거래소(K KRX · N 넥스트레이드) · 장 구분 코드별 체결 건수 · 양을 하루 한 번 app.log에.
   * 모은 체결이 분봉(정규장 KRX · 앞뒤 넥스트레이드)과 같은 기준인지 실제 기록으로 맞춰 보려고
   */
  note(r) {
    const day = kstDay(r.t);
    if (this.diag && this.diag.day !== day) this.report();
    if (!this.diag) this.diag = { day, b: {} };
    const m = kstMin(r.t);
    const key = `${r.c} ${m < 540 ? "프리" : m < 920 ? "정규" : m < 940 ? "종가" : "애프터"}:${r.x === 1 ? "N" : r.x === 0 ? "K" : ""}${r.k || "-"}`;
    const x = this.diag.b[key] ?? (Object.keys(this.diag.b).length < 80 ? (this.diag.b[key] = [0, 0]) : null);
    if (x) (x[0] += r.n || 1), (x[1] += r.q);
  }
  report() {
    const d = this.diag;
    this.diag = null;
    if (!d || !this.log) return;
    const ymd = new Date(d.day * 86400e3).toISOString().slice(0, 10);
    const list = Object.entries(d.b).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    if (list.length) this.log(`[kis] ${ymd} 체결 장 구분 (종목 시간대:코드 건/주): ${list.map(([k, [n, v]]) => `${k} ${n}/${Math.round(v)}`).join(" · ")}`);
  }
  /** 1분 mt를 닫고 저장 */
  save(code, mt, s) {
    let m = s.mins.get(mt);
    if (!m) s.mins.set(mt, (m = newMin()));
    if (m.saved) return;
    m.saved = true;
    m.v = ++this.ver;
    this.queue(code, mt, m);
  }
  /** 1분 조각을 PC 저장 줄에 (1.5초 모아서 한 번에) */
  queue(code, mt, m) {
    const sym = `KRX:${code}`;
    if (!this.out.has(sym)) this.out.set(sym, new Map());
    this.out.get(sym).set(mt, encodePiece(m.n, m.p));
    if (!this.saveTimer) this.saveTimer = setTimeout(() => this.flush(), 1500);
  }
  async flush() {
    this.saveTimer = 0;
    const all = [...this.out.entries()].map(([sym, m]) => [sym, [...m.entries()].sort((a, b) => a[0] - b[0])]);
    this.out.clear();
    for (const [sym, rows] of all) {
      try {
        for (let i = 0; i < rows.length; i += 2000) await this.put(sym, rows.slice(i, i + 2000));
      } catch (e) {
        console.warn("[kis] PC에 저장 못 함", e);
      }
    }
  }
  tick() {
    const now = this.now();
    let any = false;
    // 하루 기록은 애프터가 끝나고 (20:03) 한 번
    if (this.diag && (kstDay(now / 1000) !== this.diag.day || kstMin(now / 1000) >= 20 * 60 + 3)) this.report();
    for (const [code, s] of this.codes) {
      if (s.cov != null && s.next != null) {
        // 1분이 끝나고 grace만큼 지났고, 거래소 시각도 그 1분을 지났을 때 (조용하면 15초 뒤)
        while ((s.next + 60) * 1000 + this.grace <= now && (this.seen >= s.next + 60 || (s.next + 60) * 1000 + 15000 <= now)) {
          const mt = s.next;
          s.next += 60;
          const m = s.mins.get(mt);
          if (m?.n) this.save(code, mt, s);
          else if (sessionMinute(mt)) {
            if (s.days.has(kstDay(mt))) this.save(code, mt, s);
            else s.hold.push(mt);
          }
          any = true;
        }
      }
      // 오래된 것 비우기 (저장한 것은 PC에 있다) · 체결 없이 끝난 날의 기다리던 빈 1분은 버린다
      const old = Math.floor(now / 1000) - KEEP_SEC;
      for (const mt of s.mins.keys()) if (mt < old) s.mins.delete(mt);
      s.hold = s.hold.filter((h) => kstDay(h) >= kstDay(Math.floor(now / 1000)));
    }
    if (any) this.ping();
  }
  /** 1분 조각 (메모리): {n, p, saved} 또는 null */
  minute(code, mt) {
    return this.codes.get(code)?.mins.get(mt) ?? null;
  }
  /** 이 1분을 끊김 없이 보는 중인가 (아직 안 끝난 1분) */
  covering(code, mt) {
    const s = this.codes.get(code);
    return !!s && s.cov != null && s.cov + this.margin <= mt * 1000;
  }
  /** [from, to) 안에 v 뒤로 바뀐 1분이 있나 */
  changed(code, from, to, v) {
    const s = this.codes.get(code);
    if (!s) return false;
    for (let mt = from; mt < to; mt += 60) if ((s.mins.get(mt)?.v ?? 0) > v) return true;
    return false;
  }
  on(fn) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
  ping() {
    for (const fn of this.subs) {
      try {
        fn();
      } catch (e) {
        console.warn("[kis] 알림 실패", e);
      }
    }
  }
}

/**
 * 한투 체결로 모은 최근 1분봉 (지금 봉 잇기용, core/data.js): 빠짐없이 본 1분만, 최근 10분 → 시간순 [{t,o,h,l,c,v}].
 * 시가 · 종가는 0.25초 묶음 안에서 받은 순서라 공식 1분봉과 조금 다를 수 있다 → 저장된 한투 1분봉 뒤(아직 안 받은 1분)에만 쓴다
 */
export function krTail(rec, code, nowMs = Date.now()) {
  const s = code ? rec.codes.get(code) : null;
  if (!s) return [];
  const from = Math.floor(nowMs / 60000) * 60 - 600;
  const out = [];
  for (const [mt, m] of s.mins) if (mt >= from && m.o != null && (m.saved || rec.covering(code, mt))) out.push({ t: mt, o: m.o, h: m.h, l: m.l, c: m.c, v: m.vol });
  return out.sort((a, b) => a.t - b.t);
}

// ── 앱 전체에 하나: Rust 연결 · 거래 시간에만 구독 ──
export const recorder = new KisRecorder({ put: (sym, rows) => invoke("fp_put", { sym, rows }), log: (s) => logInfo(s) });
// cap = 한투가 받아 주는 실시간 종목 수 (넘쳐 본 뒤에만 안다, 0.57.1)
const conn = { key: null, ok: null, msg: "", codes: [], sent: "", demo: false, cap: null };
let started = false;

// 키 상태는 sources/kis.js와 같이 바꾼다 (0.57.0: 국내 분봉을 한투에서 받을지가 이것으로 정해진다)
export async function keyStatus() {
  try {
    const s = (await invoke("kis_key_status", {})) ?? { saved: false };
    conn.key = !!s.saved;
    conn.demo = !!s.demo;
    KS.setKey(s);
    return s;
  } catch {
    conn.key = false;
    KS.setKey({ saved: false });
    return { saved: false };
  }
}
export async function saveKey(appkey, appsecret, demo) {
  const s = await invoke("kis_save_key", { appkey, appsecret, demo: !!demo });
  conn.key = !!s?.saved;
  conn.sent = ""; // 다음 1초에 다시 구독
  KS.setKey(s);
  return s;
}
export async function deleteKey() {
  await invoke("kis_delete_key", {});
  conn.key = false;
  conn.sent = "";
  conn.ok = null;
  KS.setKey({ saved: false });
  recorder.status({ ok: false, msg: "idle" });
  setSourceStatus("한투", "wait");
}
export const hasKey = () => conn.key === true;
/** 화면에 보일 연결 상태 {key, ok, msg, codes, live, cap, open}: codes = 보내는 종목 수, live = 실제로 받는 수 (한도 안) */
export const kisState = () => ({
  key: conn.key,
  ok: conn.ok,
  msg: conn.msg,
  codes: conn.codes.length,
  live: conn.cap != null ? Math.min(conn.cap, conn.codes.length) : conn.codes.length,
  cap: conn.cap,
  open: connectWindow(Date.now()),
});
/** 이 종목 체결을 실시간으로 받나 (한도 밖이면 false) */
export const kisLive = (code) => conn.codes.includes(code) && (conn.cap == null || conn.codes.indexOf(code) < conn.cap);

/** 앱 시작 때 한 번: getIds() = 볼 종목 id 목록 (관심종목 + 화면 칸) */
export function startKis(getIds) {
  if (started) return;
  started = true;
  listen("kis-trades", (list) => recorder.trades(list));
  listen("kis-stream", (st) => {
    recorder.status(st ?? {});
    if (st?.msg === "limit") {
      // 한투 구독 한도 (0.57.1): 오류가 아니다. 앞(화면 칸)부터 그 수만큼만 받는다
      if (conn.cap !== st.cap) logInfo(`[kis] 실시간 구독 한도 ${st.cap}종목 (보내는 ${conn.codes.length}종목 중 앞에서부터)`);
      conn.cap = st.cap ?? conn.cap;
      return;
    }
    if (st?.code) {
      // unsub = Rust가 푼 구독 (한도 밖으로 밀림 · 08:55 / 15:35 거래소 바꾸기): 위 recorder.status가 그 종목 저장을 멈췄다
      if (!st.ok && st.msg !== "unsub") console.warn(`[kis] ${st.code} 구독 못 함: ${st.msg}`);
      return;
    }
    conn.ok = !!st?.ok;
    conn.msg = String(st?.msg ?? "");
    if (st?.msg === "no_key") (conn.key = false), KS.setKey({ saved: false });
    // 장 밖(idle) = 노랑 "쉬는 중" (undefined면 상태줄이 빨강으로 그린다)
    if (conn.key) setSourceStatus("한투", st?.msg === "idle" ? "wait" : conn.ok);
    if (!st?.ok && st?.msg && st.msg !== "idle" && st.msg !== "no_key") console.warn(`[kis] ${st.msg}`);
  });
  keyStatus();
  setInterval(() => {
    recorder.tick();
    let codes = [];
    if (conn.key && connectWindow(Date.now())) {
      const ids = (() => {
        try {
          return getIds() ?? [];
        } catch {
          return [];
        }
      })();
      codes = [...new Set(ids.map((id) => krCodeOf(describe(id))).filter(Boolean))].slice(0, MAX_CODES);
    }
    const key = codes.join(",");
    if (key === conn.sent) return;
    const gone = conn.codes.filter((c) => !codes.includes(c));
    recorder.drop(gone);
    conn.codes = codes;
    conn.sent = key;
    invoke("kis_stream_set", { codes }).catch((e) => console.warn("[kis] 구독 바꾸기 실패", e));
  }, 1000);
}

/**
 * 풋프린트 지표가 쓰는 손잡이 (flow/footprint.js openFootprint와 같은 모양): 봉 = PC에 모은 1분 조각 + 지금 모으는 1분 조각.
 * 상태: "ok" 다 있음 · "live" 지금 봉(빠짐없이 모으는 중) · "part" 일부만 (앱을 껐던 사이 · 중간에 켬) · "checking" PC에서 찾는 중 · "none" 없음
 * keep(mt) = 이 1분을 봉에 넣나 (0.57.0: 정규장만 보는 차트는 프리 · 애프터 1분을 뺀다 → 봉과 같은 시간만)
 */
export function openKisFootprint(code, tf, sec, onChange, rec = recorder, read = (a) => invoke("fp_get", a), { keep = () => true } = {}) {
  const sym = `KRX:${code}`;
  const pc = new Map(); // mt → {n, prices} (PC에 저장된 것)
  const asked = new Map(); // 봉 t → "checking" | "done"
  const cache = new Map(); // 봉 t → {pv, rv, c}
  let pv = 0;
  let timer = 0;
  const ping = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      onChange?.();
    }, 250);
  };
  const off = rec.on(ping);
  async function load(ts) {
    const list = ts.filter((t) => !asked.has(t)).sort((a, b) => a - b);
    if (!list.length) return;
    for (const t of list) asked.set(t, "checking");
    for (let i = 0; i < list.length; ) {
      let j = i;
      while (j + 1 < list.length && list[j + 1] + sec - list[i] <= 20000 * 60) j++;
      try {
        const rows = (await read({ sym, from: list[i], to: list[j] + sec })) ?? [];
        for (const [t, d] of rows) {
          const x = decodePiece(d);
          if (x) pc.set(t, x);
        }
      } catch (e) {
        console.warn("[kis] PC에서 못 읽음", e);
      }
      for (let k = i; k <= j; k++) asked.set(list[k], "done");
      i = j + 1;
    }
    pv++;
    ping();
  }
  /** 봉 t를 1분 조각에서 다시 묶기 (바뀐 게 없으면 그대로) */
  function build(t) {
    const hit = cache.get(t);
    if (hit && hit.pv === pv && !rec.changed(code, t, t + sec, hit.rv)) return hit.c;
    const rv = rec.ver;
    const c = hit?.c ?? { t, prices: new Map(), count: 0, ver: 0, bin: null, have: 0, need: 0, fromDb: 0 };
    c.prices = new Map();
    c.count = c.have = c.need = c.fromDb = 0;
    const nowS = Date.now() / 1000;
    for (let mt = t; mt < t + sec; mt += 60) {
      if (!keep(mt)) continue;
      const mem = rec.minute(code, mt);
      const x = mem?.saved || (mem && mt + 60 > nowS - 5) ? mem : pc.get(mt) ? { n: pc.get(mt).n, p: pc.get(mt).prices, pc: true } : mem;
      const ended = mt + 60 <= nowS;
      const counted = sessionMinute(mt) || (x && x.n > 0);
      if (counted && ended) c.need++;
      if (!x) continue;
      if (x.pc) {
        c.fromDb++;
        if (ended) c.have++;
      } else if (x.saved && ended) c.have++;
      c.count += x.n;
      for (const [p, bs] of x.p) {
        const y = c.prices.get(p);
        if (y) {
          y[0] += bs[0];
          y[1] += bs[1];
        } else c.prices.set(p, [bs[0], bs[1]]);
      }
    }
    c.ver++;
    cache.set(t, { pv, rv, c });
    return c;
  }
  const nowMinute = () => Math.floor(Date.now() / 60000) * 60;
  return {
    store: null,
    setLimit() {},
    want(list) {
      load(list.map((x) => x.t));
    },
    grab(t) {
      load([t]);
    },
    candle: (t) => build(t),
    fromDb: (t) => build(t).fromDb > 0,
    est: () => null,
    state(t) {
      const c = build(t);
      const nowS = Date.now() / 1000;
      if (!c.count) return asked.get(t) === "checking" ? "checking" : "none";
      if (t + sec <= nowS) return c.have >= c.need ? "ok" : "part";
      // 지금 봉: 지난 1분은 다 있고 지금 1분을 빠짐없이 보는 중
      const mt = nowMinute();
      return c.have >= c.need && (!sessionMinute(mt) || rec.covering(code, mt)) ? "live" : "part";
    },
    fail: () => "",
    arch: () => null,
    old: () => false,
    progress(t) {
      const c = build(t);
      return c.need ? Math.min(1, c.have / c.need) : 1;
    },
    get error() {
      return "";
    },
    get queued() {
      return false;
    },
    usedPerMin: () => 0,
    dispose() {
      clearTimeout(timer);
      off();
    },
  };
}
