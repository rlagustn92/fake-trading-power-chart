// 봉 마감 타이머 (0.34.0, 사용자 요청 2026-11-30: OKX처럼 봉이 끝나기까지 남은 시간)
// 화면 표시만 한다 (체결·지표·저장과 상관없음). 계산은 순수 함수(시험함) + 앱 전체에 시계 하나(everySecond).
// 거래 시간(장 열림·마감)은 core/session.js tradingSpan

/** ⚙ 설정 → 차트 "봉 마감 타이머" (cfg.chart.bar_timer): 가격 딱지 밑 · 머리 · 머리 + 막대 · 끄기 */
export const CLOCK_MODES = ["tag", "head", "bar", "off"];

/**
 * 분봉: now에 만들어지는 봉 {start, end} (UTC 초).
 * - 장이 있는 시장(span.anchor가 있음): 그날 봉 묶기 기준 시각부터 sec 칸, 장 마감에서 끊는다 (16:00 ET에 끝나는 1시간봉 15:30~16:00)
 * - 24시간 시장(span 무한): 마지막 봉 시작(lastT)부터 sec 칸 → 거래소가 쓰는 칸(UTC 0시, CME 18시 등)과 저절로 맞는다
 */
export function intradaySlot(sec, now, span, lastT) {
  const base = Number.isFinite(span?.anchor) ? span.anchor : lastT;
  if (!sec || base == null || !Number.isFinite(base)) return null;
  const start = base + Math.floor((now - base) / sec) * sec;
  return { start: Math.max(start, span?.open ?? -Infinity), end: Math.min(start + sec, span?.close ?? Infinity) };
}

const p2 = (n) => String(n).padStart(2, "0");

/** 남은 초 → 글자: 1시간 안 "02:10", 하루 안 "3:12:05", 그 위 "3일 14시간", 0 이하(리플레이에서 봉이 막 끝남) "마감" */
export function clockText(left) {
  if (left == null || !Number.isFinite(left)) return "";
  if (left <= 0) return "마감";
  const s = Math.floor(left);
  if (s >= 86400) return `${Math.floor(s / 86400)}일 ${Math.floor((s % 86400) / 3600)}시간`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${p2(m)}:${p2(s % 60)}` : `${p2(m)}:${p2(s % 60)}`;
}

/** 지난 비율 0~1 (막대용) */
export function clockDone(slot, now) {
  const len = slot.end - slot.start;
  if (!(len > 0)) return 1;
  return Math.min(1, Math.max(0, (now - slot.start) / len));
}

// ── 앱 전체 시계 하나: 칸이 8개여도 1초에 한 번만 돈다 (초가 바뀌는 순간에 맞춰서) ──
const subs = new Set();
let timer = 0;
function loop() {
  timer = setTimeout(() => {
    for (const f of subs) {
      try {
        f();
      } catch (e) {
        console.warn("[clock]", e);
      }
    }
    if (subs.size) loop();
    else timer = 0;
  }, 1000 - (Date.now() % 1000) + 15);
}

/** fn을 1초마다 부른다. 돌려받은 함수로 그만 */
export function everySecond(fn) {
  subs.add(fn);
  if (!timer) loop();
  return () => {
    subs.delete(fn);
    if (!subs.size && timer) {
      clearTimeout(timer);
      timer = 0;
    }
  };
}
