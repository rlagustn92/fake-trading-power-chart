// 한투(한국투자증권) 시세 조회 (0.57.0): 국내 주식 1분봉. 0.57.1부터 정규장은 KRX(J), 프리 · 애프터는 넥스트레이드(NX)를 따로 받는다
// (0.57.0 통합 UN은 정규장 봉에 넥스트레이드 체결이 섞여 야후 · 토스 KRX 봉과 거래량 · 종가가 달랐다).
// - 모든 호출은 Rust 관문 `kis_minutes` 하나로만 (src-tauri/src/kis.rs). 키 · 접근 토큰은 Rust 안에만 있고, 주문 · 계좌 주소는 Rust에도 없다.
// - 한투는 1초에 여러 번 부르면 거절한다 (EGW00201, 2026-12-07 0.4초 간격에서 나옴) → 여기서 1초에 한 번씩 줄 세워 부른다.
//   지금 보는 차트 이어 받기(앞줄)가 옛날 받기(뒷줄)보다 먼저 간다.
// - 한 번에 120개, 주는 시각부터 거꾸로 (날짜를 넘어 이어진다). 약 1년 전까지 있다.
import { invoke } from "../platform.js";

const GAP = 1000; // 요청 사이 (ms)
const KST = 9 * 3600;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const key = { saved: null, demo: false, hint: null };
const keySubs = new Set();

/** 키 상태 다시 읽기 (Rust kis_key_status) */
export async function keyStatus() {
  try {
    setKey((await invoke("kis_key_status", {})) ?? { saved: false });
  } catch {
    setKey({ saved: false });
  }
  return { ...key };
}
/** flow/kis.js가 저장 · 지우기 · "no_key"를 알리면 */
export function setKey(s) {
  const was = key.saved;
  key.saved = !!s?.saved;
  key.demo = !!s?.demo;
  key.hint = s?.hint ?? null;
  if (was !== key.saved) for (const fn of keySubs) fn(key.saved, was); // was = null: 켤 때 처음 읽은 것
}
export const hasKey = () => key.saved === true;
export const keyInfo = () => ({ ...key });
export function onKey(fn) {
  keySubs.add(fn);
  return () => keySubs.delete(fn);
}

/** 국내 주식 종목코드 (005930.KS → 005930), 아니면 null */
export function codeOf(info) {
  if (!info || info.kind !== "kr") return null;
  const m = /^([0-9A-Z]{6})\.(KS|KQ)$/.exec(String(info.id ?? ""));
  return m ? m[1] : null;
}
/** 이 차트의 분봉을 한투에서 받나 (국내 주식 + 한투 키) */
export const kisFor = (info) => hasKey() && codeOf(info) != null;

/**
 * 프리 · 애프터 포함으로 보나 (0.57.1, 사용자: "한투면 기본으로 그냥 하게"):
 * 한투로 받는 국내 주식은 `kr_regular_only` (기본 꺼짐 = 넥스트레이드 08:00~20:00 포함),
 * 나머지(미국 주식 등)는 예전대로 `regular_hours_only` (기본 켜짐 = 정규장만)
 */
export function extFor(info, chart = {}) {
  if (kisFor(info)) return !(chart?.kr_regular_only ?? false);
  return !(chart?.regular_hours_only ?? true);
}

/** 유닉스 초 → 한국 날짜 "YYYYMMDD" · 시각 "HHMMSS" */
export function kstStamp(t) {
  const iso = new Date((t + KST) * 1000).toISOString();
  return { ymd: iso.slice(0, 10).replace(/-/g, ""), hms: iso.slice(11, 19).replace(/:/g, "") };
}

// ── 줄 세우기 ──
const lines = [[], []]; // [앞줄(지금 차트), 뒷줄(옛날 받기)]
let running = false;
let lastAt = 0;
let restUntil = 0; // 토큰 1분 한도(EGW00133)면 이때까지 쉰다

/** 분봉 시장 (0.57.1): 정규장은 KRX "J", 프리 · 애프터는 넥스트레이드 "NX" (core/intraday.js kisMarketAt이 고른다) */
export const MARKETS = ["J", "NX"];

/**
 * t(유닉스 초) 시각까지 최신부터 120개 1분봉 → 시간순 [{t,o,h,l,c,v}]. market = "J"(KRX) 또는 "NX"(넥스트레이드).
 * urgent = 앞줄. 초당 한도(EGW00201)는 쉬었다가 3번까지 다시, 토큰 1분 한도(EGW00133)는 1분 쉬고 다시.
 */
export function minutesAt(code, t, { market = "J", urgent = false } = {}) {
  if (!MARKETS.includes(market)) return Promise.reject(new Error(`시장 ${market}?`));
  const { ymd, hms } = kstStamp(t);
  return new Promise((resolve, reject) => {
    lines[urgent ? 0 : 1].push({ code, ymd, hms, market, resolve, reject, tries: 0, urgent });
    pump();
  });
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (lines[0].length || lines[1].length) {
      const line = lines[0].length ? lines[0] : lines[1];
      const job = line.shift();
      const wait = Math.max(lastAt + GAP, restUntil) - Date.now();
      if (wait > 0) await sleep(wait);
      lastAt = Date.now();
      try {
        const rows = await invoke("kis_minutes", { code: job.code, date: job.ymd, hour: job.hms, market: job.market });
        job.resolve(Array.isArray(rows) ? rows : []);
      } catch (e) {
        const msg = String(e?.message ?? e);
        if (/EGW00201/.test(msg) && job.tries < 3) {
          job.tries++;
          lastAt = Date.now() + 1000; // 2초 쉬고
          lines[job.urgent ? 0 : 1].unshift(job);
          continue;
        }
        if (/EGW00133/.test(msg) && job.tries < 2) {
          job.tries++;
          restUntil = Date.now() + 61000;
          lines[job.urgent ? 0 : 1].unshift(job);
          continue;
        }
        if (/^no_key/.test(msg)) setKey({ saved: false });
        job.reject(new Error(msg));
      }
    }
  } finally {
    running = false;
  }
}

/** 기다리는 요청 수 (상태줄 · 시험용) */
export const queued = () => lines[0].length + lines[1].length;
