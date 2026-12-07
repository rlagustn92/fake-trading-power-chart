// 장이 열려 있는지: Yahoo 분봉 실시간 갱신은 장중에만 1분마다 (SPEC §2.10 장 밖·휴장일에는 멈춘다)
// 휴장일은 "장 시작 20분이 지났는데 그날 봉이 없으면" 쉬는 날로 본다 (휴장일 표를 따로 두지 않는다)
import { DAY, tzOffset } from "./tz.js";

const H = 3600;
const closed = new Set(); // `${id}|${현지 날짜}` 쉬는 날로 판단한 날

function localParts(tz, t) {
  const l = t + tzOffset(tz, t);
  const day = Math.floor(l / DAY);
  return { day, wd: (day + 4) % 7, sec: l - day * DAY };
}

/** [열림, 닫힘] 현지 하루 중 초 (앞뒤로 조금 넉넉히) */
function hours(info) {
  if (info.tz === "Asia/Seoul") return [8.9 * H, 15.75 * H]; // 09:00~15:30 (+동시호가)
  if (info.kind === "yield") return [7.9 * H, 15.2 * H]; // ^TNX 08:20~15:00 ET
  return [9.4 * H, 16.25 * H]; // 미국 지수 09:30~16:00 ET
}

export function marketOpen(info, t = Date.now() / 1000) {
  if (info.kind === "perp") return true;
  if (info.kind === "fx" || info.kind === "future") {
    // 거의 24시간: 금요일 17시(ET) ~ 일요일 18시(ET)만 쉰다
    const { wd, sec } = localParts("America/New_York", t);
    if (wd === 6) return false;
    if (wd === 5 && sec >= 17 * H) return false;
    if (wd === 0 && sec < 18 * H) return false;
    return true;
  }
  const { day, wd, sec } = localParts(info.tz, t);
  if (wd === 0 || wd === 6) return false;
  if (closed.has(`${info.id}|${day}`)) return false;
  const [a, b] = hours(info);
  return sec >= a && sec <= b;
}

/**
 * 봉 마감 타이머 (0.34.0): t에 열려 있는 거래 시간 {open, close, anchor} (UTC 초). 닫혀 있으면 null.
 * - 24시간 시장(무기한선물·야후 코인 -USD): open·close 무한, anchor 없음
 * - 환율·선물: 주말만 쉼 (marketOpen) → 무한
 * - 주식·지수: 정확한 정규장 (미국 09:30~16:00 ET, 프리·애프터 포함이면 04:00~20:00, 국내 09:00~15:30). anchor = 분봉 묶기 기준 시각
 * - 비교 차트·심리 지표: null (타이머 없음)
 */
export function tradingSpan(info, t = Date.now() / 1000, ext = false) {
  if (info.kind === "perp" || info.id?.endsWith("-USD")) return { open: -Infinity, close: Infinity };
  if (info.kind === "fx" || info.kind === "future") return marketOpen(info, t) ? { open: -Infinity, close: Infinity } : null;
  if (info.kind !== "us" && info.kind !== "kr" && info.kind !== "index" && info.kind !== "yield") return null;
  const { day, wd, sec } = localParts(info.tz, t);
  if (wd === 0 || wd === 6 || closed.has(`${info.id}|${day}`)) return null;
  // 국내 주식 프리·애프터 (0.57.0, 한투 분봉): 넥스트레이드 08:00 ~ 20:00. 부르는 쪽이 한투로 받는 종목일 때만 ext를 넘긴다
  const full = ext && (info.kind === "us" || info.kind === "kr");
  const [a, b] = info.tz === "Asia/Seoul" ? (full && info.kind === "kr" ? [8 * H, 20 * H] : [9 * H, 15.5 * H]) : info.kind === "yield" ? [8 * H, 15 * H] : full ? [4 * H, 20 * H] : [9.5 * H, 16 * H];
  if (sec < a || sec >= b) return null;
  const midnight = t - sec;
  return { open: midnight + a, close: midnight + b, anchor: midnight + ((full ? info.extAnchor : info.anchor) ?? a) };
}

/**
 * 국내 주식 프리·애프터까지 열려 있나 (0.57.0, 한투 넥스트레이드): 평일 08:00 ~ 20:00 (앞뒤 1분 넉넉히), 쉬는 날로 본 날은 아니오.
 * 한투로 받는 국내 주식 분봉 칸은 이 시간에 이어 받는다 (marketOpen은 정규장 09:00 ~ 15:45)
 */
export function krExtOpen(info, t = Date.now() / 1000) {
  const { day, wd, sec } = localParts("Asia/Seoul", t);
  if (wd === 0 || wd === 6 || closed.has(`${info.id}|${day}`)) return false;
  return sec >= 7.98 * H && sec <= 20.02 * H;
}

/** 받은 뒤: 장 시작 20분이 지났는데 오늘 봉이 없으면 오늘은 쉬는 날 */
export function noteLastBar(info, lastT, t = Date.now() / 1000) {
  if (info.kind === "fx" || info.kind === "future" || info.kind === "perp" || lastT == null) return;
  const now = localParts(info.tz, t);
  const last = localParts(info.tz, lastT);
  if (last.day < now.day && now.sec > hours(info)[0] + 20 * 60 + 0.1 * H) closed.add(`${info.id}|${now.day}`);
}
