// 💰 모의매매 프로필 두 개 (0.35.0, 사용자 결정 2026-11-30): 📡 실시간 · ⏪ 리플레이 — 잔고·일지·하던 판이 따로 (게임 세이브 두 개).
// 화면과 무관한 순수 함수만. 시험: tests/tests.js "모의매매 프로필"
//
// trades.json 모양 (v2). 파일 하나라서 백업·가져오기(BACKUP_FILES)가 그대로 두 프로필을 같이 옮긴다
//   { v: 2, start, cash, trades, paused, live: { start, cash, trades, ses } }
//   - 바깥 start·cash·trades = ⏪ 리플레이 프로필 (옛 버전도 이것만 읽는다)
//   - paused = 멈춘 리플레이 판 {sym, label, tf, endT, pos, pend, ses, sesLabel, marks, d, price, at}
//   - live = 📡 실시간 프로필, live.ses = 이어 가는 실시간 판 {sym, label, tf, d, id, sesLabel, pos, pend, price, snap, marks, at}
import { isBreak } from "./engine.js";

const arr = (x) => (Array.isArray(x) ? x : []);
const netOf = (list) => list.reduce((a, t) => a + (Number(t?.net) || 0), 0);

/**
 * 저장 파일 → 두 프로필. 옛 파일(v 없음)은 일지의 live 표시대로 나눈다:
 * 실시간 잔고 = 시작 자금 + 실시간 기록 손익 (+ 들고 있던 실시간 포지션에서 일부 정리한 몫), 리플레이 잔고 = 옛 잔고 − 같은 값.
 * 옛 livePos(📡로 들고 있다가 앱을 끈 포지션)는 정리하지 않고 실시간 판으로 살린다.
 * profile = 처음 보여 줄 프로필 (옛 파일에서 옮길 때만, 아니면 null = 설정 그대로)
 */
export function readBooks(saved, startCash) {
  const s = saved && typeof saved === "object" ? saved : {};
  if (s.v === 2) {
    const lv = s.live ?? {};
    const lstart = lv.start ?? startCash;
    return {
      replay: { start: s.start ?? startCash, cash: s.cash ?? s.start ?? startCash, trades: arr(s.trades) },
      live: { start: lstart, cash: lv.cash ?? lstart, trades: arr(lv.trades) },
      paused: s.paused ?? null,
      liveSes: lv.ses?.sym ? lv.ses : null,
      migrated: false,
      profile: null,
    };
  }
  const all = arr(s.trades);
  const liveTr = all.filter((t) => t?.live);
  const repTr = all.filter((t) => !t?.live);
  const start = s.start ?? startCash;
  const o = s.livePos?.pos ? s.livePos : null;
  const liveNet = netOf(liveTr) + (Number(o?.pos?.realized) || 0);
  const liveSes = o
    ? {
        sym: o.sym,
        label: o.label,
        tf: o.tf,
        d: o.d,
        id: o.ses ?? null,
        sesLabel: o.sesLabel,
        pos: o.pos,
        pend: null,
        price: o.price,
        // 마지막으로 본 시각(초)의 1분봉에서 그 가격을 본 것으로 → 다음에 켤 때 그 뒤 1분봉부터 판단
        snap: Number.isFinite(o.at) && Number.isFinite(o.price) ? { t: Math.floor(o.at / 60) * 60, h: o.price, l: o.price, c: o.price } : null,
        marks: [],
        at: o.at,
      }
    : null;
  return {
    replay: { start, cash: (s.cash ?? start) - liveNet, trades: repTr },
    live: { start, cash: start + liveNet, trades: liveTr },
    paused: null,
    liveSes,
    migrated: !!saved,
    profile: saved ? (o ? "live" : "replay") : null,
  };
}

/** 두 프로필 → 저장 파일 (v2) */
export function writeBooks({ replay, live, paused = null, liveSes = null }) {
  const out = { v: 2, start: replay.start, cash: replay.cash, trades: replay.trades, live: { start: live.start, cash: live.cash, trades: live.trades } };
  if (paused) out.paused = paused;
  if (liveSes) out.live.ses = liveSes;
  return out;
}

/**
 * 실시간 판단할 봉들 (📡, 칸과 상관없이 그 종목 봉으로). snap = 지난번에 본 봉 {t, h, l, c}.
 * - snap과 같은 봉: 그때보다 새로 나간 고가·저가만 (시가 = 그때 본 가격). 그사이 움직임이 없으면 건너뜀
 * - 그 뒤 봉: 하나씩 순서대로 (오래 비웠어도 익절·손절 순서가 맞게). brk = 거래가 끊겼다 다시 시작된 첫 봉 (E.isBreak, 갭 체결)
 * - snap보다 앞 봉은 이미 본 것 → 뺀다
 * → {steps: [{t,o,h,l,c,brk,end}], snap: 새로 본 마지막 봉}. snap이 없으면 기준만 잡는다 (steps 없음)
 */
export function stepsFrom(snap, bars, sec, perp) {
  const last = bars.length ? bars[bars.length - 1] : null;
  if (!snap) return { steps: [], snap: last ? { t: last.t, h: last.h, l: last.l, c: last.c } : null };
  const steps = [];
  let prev = snap;
  for (const x of bars) {
    if (x.t < snap.t) continue;
    if (x.t === snap.t) {
      const up = x.h > snap.h;
      const dn = x.l < snap.l;
      if (up || dn || x.c !== snap.c) steps.push({ t: x.t, o: snap.c, h: Math.max(snap.c, x.c, up ? x.h : -Infinity), l: Math.min(snap.c, x.c, dn ? x.l : Infinity), c: x.c, brk: false, end: x.t + sec });
    } else steps.push({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, brk: isBreak(prev, x, sec, perp), end: x.t + sec });
    prev = x;
  }
  const newSnap = last && last.t >= snap.t ? { t: last.t, h: last.h, l: last.l, c: last.c } : snap;
  return { steps, snap: newSnap };
}

/** 1분봉이 빈 구간 [from, to)을 덮는 더 큰 봉들 (from·to = 초) */
export function pickCover(bars, sec, from, to) {
  return bars.filter((b) => b.t + sec > from && b.t < to);
}

/**
 * 더 큰 봉으로 판단 (1분봉 빈 곳). 첫 봉이 이미 본 1분(snap) 앞에서 시작하면 시가 = 그때 본 가격 (앞부분은 겹쳐 본다).
 * 새 snap = 마지막 큰 봉이 끝나기 직전 1분 (종가 그대로) → 그 뒤 1분봉은 stepsFrom으로 이어 간다
 */
export function coverSteps(snap, bars, sec, perp) {
  const steps = [];
  let prev = { t: snap.t + 60 - sec };
  bars.forEach((x, k) => {
    const overlap = k === 0 && x.t <= snap.t;
    steps.push(overlap ? { t: x.t, o: snap.c, h: Math.max(x.h, snap.c), l: Math.min(x.l, snap.c), c: x.c, brk: false, end: x.t + sec } : { t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, brk: isBreak(prev, x, sec, perp), end: x.t + sec });
    prev = x;
  });
  const last = bars[bars.length - 1];
  return { steps, snap: last ? { t: last.t + sec - 60, h: last.c, l: last.c, c: last.c } : snap };
}
