// 🎯 청산 지도 연결 담당 (0.55.0): 작업 칸(worker.js) 하나를 띄우고, 실제 청산을 이 PC(market.db liqs 표)에 쌓는다.
// "기록 계속"(cfg.liqmap.record, 기본 켬)이면 앱이 켜져 있는 동안 계속 쌓는다 (소켓 2개로 바이낸스 · OKX 전 종목).
// 차트와는 아무것도 나누지 않는다: 이 폴더를 지우고 main.js · toolbar.js의 고리 두 개를 빼면 기능이 통째로 사라진다.
import { invoke, getJson } from "../platform.js";

const MIN_USD = 100; // 이보다 작은 청산은 쌓지 않는다 (PC 용량)
const listeners = { liqs: new Set(), addrs: new Set(), status: new Set() };
let worker = null;
let want = { rec: false, hl: null };
let lastStatus = { at: 0, st: {} };
let restarts = [];
let ctvAt = 0;
let pruneAt = 0;
let keepDays = 30;
let pending = [];
let flushTimer = 0;

export function on(kind, cb) {
  listeners[kind].add(cb);
  return () => listeners[kind].delete(cb);
}
const emit = (kind, v) => {
  for (const cb of listeners[kind]) {
    try {
      cb(v);
    } catch (e) {
      console.warn("[liqmap]", e);
    }
  }
};

export const status = () => lastStatus;

/** OKX 계약 크기(ctVal): 청산 글의 sz가 계약 수라서 필요하다. 하루 한 번 */
async function loadCtv() {
  if (Date.now() - ctvAt < 24 * 3600e3) return;
  try {
    const j = await getJson("https://www.okx.com/api/v5/public/instruments?instType=SWAP");
    const list = (j?.data ?? []).filter((x) => /-USDT-SWAP$/.test(x.instId) && +x.ctVal > 0).map((x) => [x.instId, +x.ctVal]);
    if (list.length) {
      ctvAt = Date.now();
      worker?.postMessage({ type: "set", ctv: list });
    }
  } catch (e) {
    console.warn("[liqmap] OKX 계약 크기 실패", e?.message ?? e);
  }
}

async function prune() {
  if (Date.now() - pruneAt < 6 * 3600e3) return;
  pruneAt = Date.now();
  try {
    const n = await invoke("liq_prune", { before: Math.round(Date.now() - keepDays * 86400e3) });
    if (n > 0) console.info(`[liqmap] ${keepDays}일 지난 청산 기록 ${n}개 지움`);
  } catch (e) {
    console.warn("[liqmap] 오래된 기록 지우기 실패", e?.message ?? e);
  }
}

function flush() {
  flushTimer = 0;
  const rows = pending;
  pending = [];
  if (!rows.length) return;
  invoke("liq_put", { rows: rows.map((r) => [r.coin, Math.round(r.t), r.ex, r.side, r.px, r.usd]) }).catch((e) => console.warn("[liqmap] 청산 기록 저장 실패", e?.message ?? e));
}

function spawn() {
  const now = Date.now();
  restarts = restarts.filter((t) => now - t < 300e3);
  if (restarts.length >= 4) {
    console.warn("[liqmap] 작업 칸이 5분에 4번 넘게 멈춰서 쉼");
    return;
  }
  restarts.push(now);
  try {
    worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  } catch (e) {
    console.warn("[liqmap] 작업 칸 못 띄움", e);
    worker = null;
    return;
  }
  lastStatus = { at: Date.now(), st: {} };
  worker.onmessage = (e) => {
    const m = e.data ?? {};
    if (m.type === "ready") {
      worker.postMessage({ type: "set", ...want });
      ctvAt = 0;
      loadCtv();
    } else if (m.type === "liqs") {
      const rows = m.rows.filter((r) => r.usd >= MIN_USD && r.t > 0);
      if (!rows.length) return;
      if (want.rec) {
        pending.push(...rows);
        if (!flushTimer) flushTimer = setTimeout(flush, 1500);
      }
      emit("liqs", rows);
    } else if (m.type === "addrs") emit("addrs", m.list);
    else if (m.type === "status") {
      lastStatus = { at: m.at, st: m.st };
      emit("status", lastStatus);
    }
  };
  worker.onerror = (e) => console.warn("[liqmap] 작업 칸 오류", e?.message ?? e);
}

function stopWorker() {
  worker?.terminate();
  worker = null;
}

// 살아 있는지: 상태 글이 5초마다 와야 한다. 30초 넘게 없으면 새로 띄운다
setInterval(() => {
  if (!worker) return;
  if (Date.now() - lastStatus.at > 30e3) {
    stopWorker();
    spawn();
  }
  if (want.rec) {
    loadCtv();
    prune();
  }
}, 10e3);

/** 켜고 끄기: rec = 실제 청산 기록, hl = 하이퍼리퀴드 체결을 볼 코인 이름(없으면 null). 둘 다 꺼지면 작업 칸을 없앤다 */
export function set(patch) {
  want = { ...want, ...patch };
  if (patch.keepDays > 0) keepDays = patch.keepDays;
  delete want.keepDays;
  if (!want.rec && !want.hl) {
    flush();
    return stopWorker();
  }
  if (!worker) return spawn();
  worker.postMessage({ type: "set", rec: want.rec, hl: want.hl });
  if (want.rec) {
    loadCtv();
    prune();
  }
}

export const wants = () => ({ ...want });

/** PC에 쌓인 실제 청산 (코인, 밀리초 from ≤ t < to) → [{t, ex, side, px, usd}] */
export async function records(coin, from, to) {
  flush();
  const rows = await invoke("liq_get", { coin, from: Math.round(from), to: Math.round(to) });
  return rows.map(([t, ex, side, px, usd]) => ({ t, ex, side, px, usd }));
}
