// 가상 체결 엔진 (기획서 §6·§12): 화면과 무관한 순수 함수. 진짜 주문은 없다 — 모든 체결은 이 계산뿐.
// 시험: tests/tests.js "모의매매 체결 규칙"
// - 한 봉 안에서 익절·손절이 둘 다 닿으면 순서를 모르므로 손절 먼저 (보수적)
// - 지정가 익절은 닿기만 해서는 안 되고 한 틱 넘게 지나가야 체결
// - 시가가 선을 건너뛰면(갭): 손절·청산·돌파(시장가)는 시가로 (불리하게).
//   익절·지정가 대기선(미리 걸어 둔 지정가)은 장중이면 선 가격 그대로 — 거래가 이어지는 동안엔 가격이 선을 지나는 순간
//   걸어 둔 주문이 먼저 체결되니 선보다 좋은 값은 없다. 거래가 끊겼다 다시 시작된 첫 봉(b.brk: 미국 주식 9:30 장 시작·주말 뒤)만 시가로
//   (0.16.0 사용자 결정 "고쳐줘". 전에는 장중에도 늘 시가라 조금 유리하게 계산됐다)
// - 시장가(진입·손절·청산·직접 종료)는 슬리피지 + 시장가 수수료, 익절(지정가)은 지정가 수수료
// - 레버리지·청산 (DATA_RESEARCH §2-6, Hyperliquid 격리 마진): 증거금 × 배율 = 포지션 크기,
//   유지증거금 = 최대 레버리지 초기증거금의 절반 (최대 20배 → 2.5%). 증거금이 유지증거금까지 줄면 강제 청산
// - 분할 매수(같은 방향으로 더 들어가기) → 평단은 수량 가중 평균. 일부 정리 → 그 몫만큼 손익 확정
// - 체결 기록 (0.67.0): open·add·reduce가 p.fills에 {t, kind: "진입"|"추가"|"정리", qty, px, fee}를 하나씩 남긴다 (정리는 net·why도).
//   기록만 할 뿐 평단·수량·손익·청산가 계산은 그대로다. fills가 없는 옛 포지션·기록은 fillsOf가 "평단으로 1건"을 만들어 보여 준다
// - 예약 정리 (0.68.0): p.resv = [{id, px | be: true, dir, pct | qty}]. 가격에 닿으면 그 수량만 시장가로 턴다 (fillsOnBar).
//   resv가 없으면 fillsOnBar는 exitOnBar와 똑같다 (평단·수량·손익이 0.67.0 그대로, 시험 "예약 없음 = 0.67.0")
// - 추가 예약 (0.69.0): p.radd = [{id, px, qty, type: "limit" | "stop"}]. 가격에 닿으면 그 개수를 더 들어간다 (nextAdd · 체결 규칙은 대기선 fillPending 그대로).
//   거래소처럼 걸 때 그만큼 돈을 묶어 둔다 (addCost · lockedOf). 포지션이 끝나면 같이 없어진다
// - 버틴 기록 (0.68.0): p.maxQty(가장 많이 든 개수) · p.worst = {usd, t}(가장 깊었던 평가 손익). 기록만 한다. 옛 포지션은 값이 없어서 "—"

/** 기본값 (trade.xyz 수수료를 가정, 확정 아님 — 설정 cfg.trade에서 바꾼다) */
export const DEFAULTS = {
  start_cash: 10000,
  amount: 5000, // 증거금 (내 돈). 포지션 크기 = 증거금 × 레버리지
  size_mode: "amount", // "amount" = 증거금을 직접 / "qty" = 개수로 (0.70.0, 종목마다 size_qty[종목]) / "risk" = 손절 기준 (손절에 닿으면 계좌의 risk_pct%만 잃게)
  risk_pct: 1,
  pend_pct: 0.3, // 대기선을 처음 놓는 곳: 현재가에서 이만큼(%) 떨어진 곳 (롱은 아래, 숏은 위)
  lev: 1,
  max_lev: 20, // 종목 최대 레버리지 (trade.xyz 주식 토큰: 대형주 20배, 대부분 10배) → 유지증거금을 정한다
  tpsl_on: false, // 들어가자마자 익절·손절선을 켤지. 끔 = 선이 안 보이고, 차트를 오른쪽 클릭해서 꺼낸다 (0.70.0)
  tp_pct: 0.5, // 진입하면 처음 놓는 익절 +0.5%, 손절 −0.25% (손익비 2, 1분봉 단타 기준)
  sl_pct: 0.25,
  fee_taker: 0.09, // %
  fee_maker: 0.03, // %
  slip: 0.01, // % 시장가 체결이 불리하게 밀리는 정도
  fillbox: true, // 0.67.0 포지션이 있으면 차트 위에 체결 창 띄우기 (💰 ⚙에서 끔)
  posbar: true, // 0.69.0 포지션이 있으면 차트 맨 위에 한 줄 (종목 · 배율 · 수량 · 가격들 · 손익). 💰 ⚙에서 끔
  posbar_fold: false, // 그 한 줄을 접었는지 (접으면 차트가 원래 높이로, 머리줄에 [열기]만)
  fillbox_be_fee: true, // 0.68.0 체결 창 본전에 수수료·미끄러짐을 넣을지 (끄면 본전 = 평단). "본전 따라감" 예약도 이 값을 따른다
};

/** 설정(%) → 계산용 비율 */
export function rules(t = {}) {
  const v = { ...DEFAULTS, ...t };
  return { taker: v.fee_taker / 100, maker: v.fee_maker / 100, slip: v.slip / 100, tp: v.tp_pct / 100, sl: v.sl_pct / 100, mmr: 1 / (2 * v.max_lev) };
}

export const roundTick = (p, tick) => {
  const d = Math.max(0, Math.round(-Math.log10(tick)));
  return +(Math.round(p / tick) * tick).toFixed(d);
};
const q3 = (x) => Math.round(x * 1000) / 1000; // 수량은 소수 셋째 자리까지
const floor3 = (x) => Math.floor(x * 1000 + 1e-6) / 1000; // 0.001 단위로 내림 (155 × 0.8 = 124.00000000000001 같은 찌꺼기는 봐준다)

/**
 * 들어가기 → 포지션. price = 지금 가격(마지막 1분봉 종가), margin = 증거금, lev = 레버리지.
 * 시장가는 미끄러짐 + 시장가 수수료. 대기 주문이 체결될 때는 exact(그 가격 그대로) + maker(지정가 수수료)
 * tp·sl을 주면 그 선으로 (대기 주문에서 미리 그어 둔 것), 아니면 처음 선 위치(%)로
 */
export function open({ side, price, margin, lev = 1, t, tick, r, exact = false, maker = false, tp = null, sl = null }) {
  const entry = roundTick(exact ? price : price * (1 + side * r.slip), tick);
  const qty = Math.floor(((margin * lev) / entry) * 1000) / 1000;
  if (!(qty > 0)) return null;
  const p = {
    side,
    qty,
    entry,
    t,
    lev,
    margin: (entry * qty) / lev, // 격리 증거금
    marginIn: (entry * qty) / lev, // 넣은 증거금 합계 (수익률 계산)
    fee: entry * qty * (maker ? r.maker : r.taker), // 아직 손익에 안 넣은 진입 수수료
    adds: 0,
    tp: tp ?? roundTick(entry * (1 + side * r.tp), tick),
    sl: sl ?? roundTick(entry * (1 - side * r.sl), tick),
    hi: entry, // 들고 있는 동안 가장 높이·낮게 간 가격 (거래 뒤 분석 MFE·MAE)
    lo: entry,
    maxQty: qty, // 0.68.0 버틴 기록: 가장 많이 든 개수 · 가장 깊었던 평가 손익 {usd, t} (아직 본 봉이 없으면 null)
    worst: null,
  };
  p.fills = [{ t: t ?? null, kind: "진입", qty, px: entry, fee: p.fee }];
  p.liq = liqPrice(p, r);
  return p;
}

/**
 * 체결 목록 (0.67.0). 포지션이면 p.fills, 거래 기록이면 tr.fills. 없으면(옛 포지션·기록) 평단으로 한 건을 만들어 준다:
 * 포지션 = 진입 1건 (지금 수량 @ 평단), 기록 = 진입 1건 (@ 평단) + 정리 1건 (@ 나간 가격 평균). 만든 줄은 old: true
 */
export function fillsOf(x) {
  if (!x) return [];
  if (Array.isArray(x.fills) && x.fills.length) return x.fills;
  if (x.t0 != null && x.exit != null) {
    return [
      { t: x.t0, kind: "진입", qty: x.qty, px: x.entry, fee: null, old: true },
      { t: x.t1, kind: "정리", qty: x.qty, px: x.exit, fee: null, net: x.net, why: x.why, old: true },
    ];
  }
  return [{ t: x.t ?? null, kind: "진입", qty: x.qty, px: x.entry, fee: x.fee ?? null, old: true }];
}

/** 분할 매수: 같은 방향으로 더 들어가기 (평단 = 수량 가중 평균, 익절·손절선은 그대로) → 더한 수량 (못 하면 0). t = 체결 시각 (기록용) */
export function add(p, { price, margin, lev = p.lev, tick, r, exact = false, maker = false, t = null, why = null }) {
  const fill = roundTick(exact ? price : price * (1 + p.side * r.slip), tick);
  const q = Math.floor(((margin * lev) / fill) * 1000) / 1000;
  if (!(q > 0)) return 0;
  if (!Array.isArray(p.fills)) p.fills = fillsOf(p).map((f) => ({ ...f })); // 옛 포지션: 지금까지를 평단으로 1건 (정리 몫은 이미 빠졌다)
  const qty = q3(p.qty + q);
  p.entry = (p.entry * p.qty + fill * q) / qty;
  p.qty = qty;
  if (p.maxQty != null) p.maxQty = Math.max(p.maxQty, qty); // 옛 포지션(값 없음)은 모르는 채로 둔다
  p.margin += (fill * q) / lev;
  p.marginIn += (fill * q) / lev;
  p.lev = (p.entry * p.qty) / p.margin; // 실제 배율 (같은 배율로 더하면 그대로)
  const fee = fill * q * (maker ? r.maker : r.taker);
  p.fee += fee;
  p.adds = (p.adds ?? 0) + 1;
  p.liq = liqPrice(p, r);
  p.fills.push({ t, kind: "추가", qty: q, px: fill, fee, ...(why ? { why } : {}) });
  return q;
}

/**
 * 청산가 (격리): 포지션 증거금 + 평가 손익 = 유지증거금(가격 × 수량 × mmr)이 되는 가격
 *   P = (평단 − 방향 × 증거금 / 수량) / (1 − 방향 × mmr)   — DATA_RESEARCH §2-6 공식과 같다
 * 롱 1배처럼 0 아래면 청산 없음(null)
 */
export function liqPrice(p, r) {
  if (!p.margin || !p.qty) return null;
  const v = (p.entry - (p.side * p.margin) / p.qty) / (1 - p.side * r.mmr);
  return v > 0 ? v : null;
}

/**
 * 미리 깔아 둔 진입선(대기 주문)의 종류 — 기획서 §4-2 "선 위치로 자동 판별":
 * 롱은 현재가 아래 = 지정가(내려오면 사기), 위 = 돌파(올라가면 사기). 숏은 반대
 */
export const pendingType = (side, price, cur) => ((side > 0) === (price < cur) ? "limit" : "stop");

/**
 * 대기선을 처음 놓는 가격: 현재가에서 pct% 떨어진 곳 (롱은 아래, 숏은 위).
 * 1달러대 코인처럼 한 칸(0.01)이 0.3%보다 크면 반올림이 지금 가격에 붙으므로, 그때는 한 칸 떼어 놓는다 (0.69.0)
 */
export function startPx(side, c, pct, tick) {
  const p = roundTick(c * (1 - (side * pct) / 100), tick);
  if ((c - p) * side >= tick / 2) return p;
  const q = roundTick(c - side * tick, tick);
  return q > 0 ? q : p;
}

/**
 * 대기 주문이 이 봉에서 체결되나 → {price, maker} | null.  b.brk = 거래가 끊겼다 다시 시작된 첫 봉
 * - 지정가: 한 틱 넘게 지나가야 (익절과 같은 규칙). 시가가 건너뛰면 장중엔 그 지정가, 장 시작 첫 봉(b.brk)만 시가 (더 좋은 값). 지정가 수수료
 * - 돌파(스톱): 닿으면 시장가 → 미끄러짐 + 시장가 수수료, 시가가 건너뛰면 시가로
 */
export function fillPending(o, b, r) {
  const long = o.side > 0;
  if (o.type === "limit") {
    if (long ? b.o < o.price : b.o > o.price) return { price: b.brk ? b.o : o.price, maker: true };
    if (long ? b.l < o.price : b.h > o.price) return { price: o.price, maker: true };
    return null;
  }
  const slip = (p) => p * (1 + o.side * r.slip);
  if (long ? b.o >= o.price : b.o <= o.price) return { price: slip(b.o), maker: false };
  if (long ? b.h >= o.price : b.l <= o.price) return { price: slip(o.price), maker: false };
  return null;
}

/**
 * 손절 기준 수량 (기획서 §12 학습 기능 1): 손절에 닿으면 잃는 돈이 risk가 되는 포지션 크기($).
 * dist = 진입가에서 손절까지 거리(비율). 미끄러짐과 들어갈 때·나갈 때 시장가 수수료까지 넣는다
 */
export const sizeForRisk = (risk, dist, r) => (dist > 0 ? risk / (dist + r.slip + 2 * r.taker) : 0);

/**
 * 거래가 끊겼다 다시 시작된 첫 봉인가 (0.16.0 갭 체결) → b.brk로 넘긴다.
 * 바로 앞 봉(sec초짜리)이 끝난 뒤 30분 넘게 비었거나(미국 주식 9:30 장 시작·주말·데이터 빈 곳),
 * 장이 쉬는 종목(perp=false: 주식 등)의 일·주봉(밤사이 쉼). 앞 봉을 모르면 끊긴 것으로 (예전처럼 시가)
 */
export const BREAK_SEC = 30 * 60;
export const isBreak = (prev, b, sec, perp) => !prev || b.t - (prev.t + sec) > BREAK_SEC || (sec >= 86400 && !perp);

/** 이 봉에서 익절·손절·청산이 걸리는지 → {price, why} | null. bar = {o,h,l,c, brk(거래가 끊겼다 다시 시작된 첫 봉)} */
export function exitOnBar(p, b, r) {
  const long = p.side > 0;
  const stop = (price) => price * (1 - p.side * r.slip); // 손절·청산은 시장가 → 불리하게 밀린다
  // 불리한 쪽 선: 손절과 청산가 중 먼저 닿는 것 (롱은 높은 쪽, 숏은 낮은 쪽)
  let bad = p.sl;
  let badWhy = "sl";
  if (p.liq != null && (bad == null || (long ? p.liq > bad : p.liq < bad))) {
    bad = p.liq;
    badWhy = "liq";
  }
  if (bad != null && (long ? b.o <= bad : b.o >= bad)) return { price: stop(b.o), why: badWhy };
  if (p.tp != null && (long ? b.o > p.tp : b.o < p.tp)) return { price: b.brk ? b.o : p.tp, why: "tp" }; // 장중 갭은 익절가 그대로, 장 시작 첫 봉만 시가
  if (bad != null && (long ? b.l <= bad : b.h >= bad)) return { price: stop(bad), why: badWhy };
  if (p.tp != null && (long ? b.h > p.tp : b.l < p.tp)) return { price: p.tp, why: "tp" };
  return null;
}

/** 들고 있는 동안 최고·최저 기록. r을 주면 가장 깊었던 평가 손익도 (0.68.0 버틴 기록) */
export function track(p, b, r = null) {
  if (b.h > p.hi) p.hi = b.h;
  if (b.l < p.lo) p.lo = b.l;
  if (r) trackWorst(p, b, r);
}

/** 그 봉의 불리한 끝(롱 저가, 숏 고가)에서 시장가로 다 털 때의 돈이 지금까지보다 낮으면 {usd, t}로 남긴다 */
export function trackWorst(p, b, r) {
  noteWorst(p, marketExit(p, p.side > 0 ? b.l : b.h, r), "close", r, b.t ?? null);
}
function noteWorst(p, price, why, r, t) {
  if (p.worst === undefined) return; // 0.67.0까지의 옛 포지션: 앞부분을 모르므로 끝까지 "—"
  const usd = netAt(p, price, why, r);
  if (p.worst == null || usd < p.worst.usd) p.worst = { usd, t };
}

const exitFee = (price, qty, why, r) => price * qty * (why === "tp" ? r.maker : r.taker);

/** 이 가격에 다 나가면 손에 쥐는 돈 (들어올 때·나갈 때 수수료 뺀 값, 앞서 일부 정리한 것은 빼고) */
export function netAt(p, price, why, r) {
  return p.side * (price - p.entry) * p.qty - p.fee - exitFee(price, p.qty, why, r);
}

/** 지금 가격으로 직접 종료할 때의 체결 가격 (시장가 → 슬리피지) */
export const marketExit = (p, price, r) => price * (1 - p.side * r.slip);

/**
 * 일부(또는 전부) 정리: 수량 q를 price에 → 그 몫의 손익(수수료 뺀 돈)을 돌려주고 포지션을 줄인다.
 * 진입 수수료·증거금도 그 몫만큼 같이 줄어든다. 다 정리하면 p.qty = 0. t = 체결 시각 (기록용)
 */
export function reduce(p, q, price, why, r, t = null) {
  q = Math.min(q3(q), p.qty);
  if (!(q > 0)) return 0;
  noteWorst(p, price, why, r, t); // 손절·청산 봉은 track이 안 보므로 나간 가격으로 (0.68.0, 기록만)
  const f = q / p.qty;
  const entryFee = p.fee * f;
  const fee = exitFee(price, q, why, r);
  const net = p.side * (price - p.entry) * q - entryFee - fee;
  if (!Array.isArray(p.fills)) p.fills = fillsOf(p).map((x) => ({ ...x })); // 옛 포지션 (정리하기 전 수량으로 1건)
  p.fills.push({ t, kind: "정리", qty: q, px: price, fee, net, why });
  p.fee -= entryFee;
  p.margin -= p.margin * f;
  p.qty = q3(p.qty - q);
  p.realized = (p.realized ?? 0) + net;
  p.fees = (p.fees ?? 0) + entryFee + fee;
  p.closedQty = (p.closedQty ?? 0) + q;
  p.exitValue = (p.exitValue ?? 0) + price * q;
  p.parts = (p.parts ?? 0) + 1;
  if (price > p.hi) p.hi = price;
  if (price < p.lo) p.lo = price;
  return net;
}

/** 다 정리한 포지션 → 거래 기록 한 줄 (일부 정리·분할 매수를 모두 합친 한 번의 매매) */
export function record(p, { why, t, sym }) {
  const pct = (x) => ((p.side * (x - p.entry)) / p.entry) * 100;
  const qty = p.closedQty ?? 0;
  const net = p.realized ?? 0;
  return {
    sym,
    side: p.side,
    qty: q3(qty), // 일부 정리 수량을 더하면 0.10200000000000001처럼 찌꺼기가 남는다 (0.16.0) → 수량 단위(0.001)로
    entry: p.entry,
    exit: qty ? p.exitValue / qty : p.entry, // 나간 가격 평균
    t0: p.t,
    t1: t,
    why,
    fees: p.fees ?? 0,
    net,
    pct: (net / (p.entry * qty)) * 100, // 포지션 크기 대비 % (수수료 뺀 것)
    roe: p.marginIn ? (net / p.marginIn) * 100 : null, // 넣은 증거금 대비 % (레버리지 수익률)
    lev: p.lev,
    adds: p.adds ?? 0,
    parts: p.parts ?? 1,
    mfe: pct(p.side > 0 ? p.hi : p.lo), // 가장 유리했을 때 %
    mae: pct(p.side > 0 ? p.lo : p.hi), // 가장 불리했을 때 %
    rr: rrOf(p),
    armed: !!(p.tpOn && p.slOn), // 0.42.0: 익절·손절선을 둘 다 켠 채 끝났나 (켠 것만 '계획한 손익비'로 센다)
    ...(Array.isArray(p.fills) ? { fills: p.fills.map((f) => ({ ...f })) } : {}), // 0.67.0 체결 목록 (📒 일지에서 펼쳐 봄)
    ...(p.maxQty != null ? { maxQty: p.maxQty } : {}), // 0.68.0 버틴 기록 (옛 포지션에는 없다)
    ...(p.worst ? { worst: { ...p.worst } } : {}),
  };
}

/** 남은 것 전부 나가기 → 거래 기록 (마지막 몫의 손익은 rec.last) */
export function close(p, { price, why, t, sym, r }) {
  const last = reduce(p, p.qty, price, why, r, t);
  return { ...record(p, { why, t, sym }), last };
}

// ── 본전 · 예약 정리 (0.68.0, 순수 함수 · 시험) ──

/**
 * 수수료 포함 본전: 남은 수량을 시장가로 다 털어 손에 쥐는 돈이 0이 되는 지금 가격 P (앞서 확정한 손익은 넣지 않는다, 거래소의 손익분기 가격과 같음).
 * 개당 진입 수수료 efc = fee ÷ qty (지정가로 더한 몫은 싸서 평단 × taker가 아니다), 체결가 X = P × (1 − 방향 × slip):
 *   방향 × (X − 평단) − efc − X × taker = 0  →  X = (방향 × 평단 + efc) ÷ (방향 − taker)
 */
export function breakEven(p, r) {
  if (!(p?.qty > 0)) return null;
  const x = (p.side * p.entry + p.fee / p.qty) / (p.side - r.taker);
  return x / (1 - p.side * r.slip);
}
/** 본전 가격: withFee = 스위치 "수수료 포함" (끄면 평단) */
export const bePrice = (p, r, withFee = true) => (withFee ? breakEven(p, r) : p.entry);

/** 실 레버리지 = 포지션 크기(개수 × 지금 가격) ÷ 내 계좌(잔고 + 평가 손익). 계좌가 0 아래면 null */
export const realLev = (qty, px, equity) => (equity > 0 && px > 0 ? (qty * px) / equity : null);

export const RESV_MAX = 5;
/** 예약의 지금 가격 (본전 따라감이면 지금 본전) */
export const resvPx = (p, x, r, beFee = true) => (x.be ? bePrice(p, r, beFee) : x.px);
/** 예약 하나가 qty개를 들고 있을 때 터는 개수: % = 그 순간 수량의 % (0.001 단위로 내림, 적어도 0.001), 개수 = 그 개수 (많으면 전부) */
export function resvQty(x, qty) {
  if (x.pct != null) return x.pct >= 100 ? qty : Math.min(qty, Math.max(0.001, floor3((qty * x.pct) / 100)));
  return Math.min(q3(x.qty), qty);
}

/**
 * 예약 넣기 전 검사 → {resv} | {why}. o = {be: true | px, pct | qty}, price = 지금 가격
 * why: "px"(가격이 없음) · "qty"(수량이 없음) · "pct"(100% 넘음) · "max"(5개까지) · "wait"(지금 가격을 모름) · "same"(지금 가격과 같음)
 * dir = 넣을 때 그 가격이 지금 가격 아래면 −1(내려와서 닿으면), 위면 +1. 넣은 뒤에는 안 바뀐다 (본전 따라감도)
 */
export function makeResv(p, o, { price, tick, r, beFee = true }) {
  if (!o.be && !(o.px > 0)) return { why: "px" };
  if (o.pct != null ? !(o.pct > 0) : !(o.qty >= 0.001)) return { why: "qty" };
  if (o.pct > 100) return { why: "pct" };
  const list = p.resv ?? [];
  if (list.length >= RESV_MAX) return { why: "max" };
  if (!(price > 0)) return { why: "wait" };
  const x = { id: list.reduce((m, v) => Math.max(m, v.id), 0) + 1 };
  if (o.be) x.be = true;
  else x.px = roundTick(o.px, tick);
  const at = resvPx(p, x, r, beFee);
  if (Math.abs(at - price) < tick / 2) return { why: "same" };
  x.dir = at < price ? -1 : 1;
  if (o.pct != null) x.pct = o.pct;
  else x.qty = floor3(o.qty);
  return { resv: x };
}

/** 이 봉에서 닿은 예약 → [{x, price(체결가)}] 체결 차례대로. 불리한 쪽(롱은 내려와서) 먼저, 같은 쪽은 시가가 이미 넘은 것 → 시가에 가까운 것 */
function resvHits(p, b, r, beFee, badOnly) {
  const hits = [];
  for (const x of p.resv ?? []) {
    const px = resvPx(p, x, r, beFee);
    const bad = p.side * x.dir < 0;
    if (!(px > 0) || (badOnly && !bad)) continue;
    if (!(x.dir < 0 ? b.l <= px : b.h >= px)) continue;
    const gap = x.dir < 0 ? b.o <= px : b.o >= px; // 봉이 이미 넘어서 열렸다 → 시가로
    hits.push({ x, price: marketExit(p, gap ? b.o : px, r), bad, gap, far: Math.abs(px - b.o) });
  }
  return hits.sort((a, c) => c.bad - a.bad || c.gap - a.gap || a.far - c.far);
}

/**
 * 봉 하나 → 이 포지션에 생기는 체결 목록 (차례대로, 포지션은 안 바꾼다): [{why, price, q, all(다 나감), id(예약)}]
 *  1) 손절·청산이 닿으면 그것만 (불리한 쪽 먼저, 전부)  2) 예약 정리 — 시장가라 밀린다  3) 익절선 (남은 전부)
 * p = 꺼진 선을 뺀 포지션 (tp·sl = null). 예약이 없으면 exitOnBar 하나와 똑같다.
 * entry = 이 봉에서 대기선이 체결됐다: 익절은 안 본다 (체결 전에 갔을 수 있다). 예약도 불리한 쪽만,
 * cyc = 그 대기선이 순환매 세트의 추가였다 → 예약은 아예 안 본다 (회의 규칙)
 */
export function fillsOnBar(p, b, r, { beFee = true, entry = false, cyc = false } = {}) {
  const x = exitOnBar(p, b, r);
  if (x && x.why !== "tp") return [{ ...x, q: p.qty, all: true }];
  const out = [];
  let left = p.qty;
  if (p.resv?.length && !(entry && cyc)) {
    for (const h of resvHits(p, b, r, beFee, entry)) {
      const q = resvQty(h.x, left);
      const all = q >= left - 0.0005;
      out.push({ why: "resv", price: h.price, q: all ? left : q, all, id: h.x.id });
      if (all) return out;
      left = q3(left - q);
    }
  }
  if (x && !entry) out.push({ ...x, q: left, all: true });
  return out;
}

// ── 추가 예약 (0.69.0, 순수 함수 · 시험) ──

/** 추가 예약 하나에 드는 돈 = 증거금 + 들어갈 때 수수료 (돌파는 시장가라 미끄러짐도) */
export function addCost(x, lev, r) {
  const stop = x.type === "stop";
  const size = x.qty * x.px * (stop ? 1 + r.slip : 1);
  return size / lev + size * (stop ? r.taker : r.maker);
}
/** 추가 예약에 묶인 돈 합계 (주문 가능한 돈에서 뺀다 — 거래소와 같다) */
export const lockedOf = (p, r) => (p?.radd ?? []).reduce((a, x) => a + addCost(x, p.lev, r), 0);

/**
 * 추가 예약 넣기 전 검사 → {add} | {why, max}. o = {px, qty}, price = 지금 가격, room = 새로 넣을 수 있는 돈
 * why: "px" · "qty" · "max"(5개까지) · "wait" · "same" · "money"(돈이 모자람, max = 그 가격에서 걸 수 있는 개수)
 * 종류(지정가 · 돌파)는 넣을 때 지금 가격과 견주어 정하고 그 뒤로는 안 바뀐다
 */
export function makeAdd(p, o, { price, tick, r, room }) {
  if (!(o.px > 0)) return { why: "px" };
  if (!(o.qty >= 0.001)) return { why: "qty" };
  const list = p.radd ?? [];
  if (list.length >= RESV_MAX) return { why: "max" };
  if (!(price > 0)) return { why: "wait" };
  const px = roundTick(o.px, tick);
  if (!(px > 0)) return { why: "px" };
  if (Math.abs(px - price) < tick / 2) return { why: "same" };
  const x = { id: list.reduce((m, v) => Math.max(m, v.id), 0) + 1, px, qty: floor3(o.qty), type: pendingType(p.side, px, price) };
  if (addCost(x, p.lev, r) > room + 0.005) return { why: "money", max: floor3(Math.max(0, room) / addCost({ ...x, qty: 1 }, p.lev, r)) };
  return { add: x };
}

/**
 * 이 봉에서 다음에 체결될 추가 예약 → {x, price, maker} | null. 하나 채우고(포지션이 바뀌고) 다시 부른다.
 * 돌파(유리한 쪽) 먼저, 그다음 지정가(불리한 쪽)는 가까운 것부터 → 포지션이 커진 채로 불리한 쪽을 맞게 (보수적).
 * 손절 · 청산가가 그 예약보다 먼저 닿으면 채우지 않는다 (그 전에 포지션이 끝났다). p = 꺼진 선을 뺀 포지션
 */
export function nextAdd(p, b, r) {
  if (!p.radd?.length) return null;
  const long = p.side > 0;
  const far = (a, c) => (long ? a > c : a < c); // a가 c보다 먼저 닿나 (불리한 쪽으로 갈 때)
  const bad = [p.sl, p.liq].filter((v) => v != null).reduce((m, v) => (m == null || far(v, m) ? v : m), null);
  const hit = bad != null && (long ? b.l <= bad : b.h >= bad);
  const gap = bad != null && (long ? b.o <= bad : b.o >= bad); // 시가가 이미 손절을 넘었다 → 돌파까지 갈 수 없다
  const list = [];
  for (const x of p.radd) {
    const f = fillPending({ side: p.side, price: x.px, type: x.type }, b, r);
    if (!f || (x.type === "stop" ? gap : hit && far(bad, x.px))) continue;
    list.push({ x, ...f });
  }
  list.sort((a, c) => (c.x.type === "stop") - (a.x.type === "stop") || ((a.x.type === "stop") === long ? a.x.px - c.x.px : c.x.px - a.x.px));
  return list[0] ?? null;
}

/** 체결될 때 낼 수 있는 만큼으로 줄인 개수 (걸어 둔 뒤에 손실이 나서 돈이 줄었을 때). fee = 수수료 비율 */
export const fitQty = (qty, price, lev, fee, room) => Math.min(qty, floor3(Math.max(0, room + 0.005) / (price / lev + price * fee)));

// ── 체결 창 계산기 (0.67.0, 순수 함수 · 시험) ──
// 실제 털기·더 사기와 같은 식: 털기 = 시장가(미끄러짐) + 시장가 수수료로 reduce, 더 사기 = 시장가로 add (개수 → 증거금)

/** 금액 ↔ 개수: 금액은 포지션 크기 (내 돈으로 넣으면 부르는 쪽이 배율을 곱해서 준다). 개수는 0.001 단위로 내림 */
export const qtyFromUsd = (usd, px) => (usd > 0 && px > 0 ? Math.floor((usd / px) * 1000 + 1e-6) / 1000 : 0);
export const usdFromQty = (q, px) => (q > 0 && px > 0 ? q * px : 0);

/**
 * 개수로 첫 진입 (0.70.0): qty개가 그대로 들어가게 할 증거금. exact = 대기선 체결 (그 가격 그대로), 아니면 시장가 (미끄러짐)
 * open()이 (증거금 × 배율 ÷ 체결가)를 0.001 단위로 내림하므로 marginForQty처럼 아주 조금 넉넉히
 */
export function marginForEntry({ side, lev, qty, price, tick, r, exact = false }) {
  return exact ? ((q3(qty) * roundTick(price, tick)) / lev) * (1 + 1e-9) : marginForQty({ side, lev }, qty, price, r, tick);
}

// ── 차트 오른쪽 클릭 메뉴 (0.70.0, 순수 함수 · 시험) ──
/** 가격 px는 익절 자리인가 손절 자리인가. ref = 포지션이면 지금 가격, 대기선이면 진입 가격 */
export const levelAt = (side, px, ref) => (side * (px - ref) > 0 ? "tp" : "sl");
/** 손절을 놓아도 청산이 먼저 되는 가격인가 */
export const pastLiq = (p, px) => p.liq != null && p.side * (px - p.liq) <= 0;

/** 개수 q를 시장가로 더 살 때 넣을 증거금 (그 체결가 × 개수 ÷ 배율, 내림해도 q가 되게 아주 조금 넉넉히) */
export function marginForQty(p, q, px, r, tick) {
  const fill = roundTick(px * (1 + p.side * r.slip), tick);
  return ((q3(q) * fill) / p.lev) * (1 + 1e-9);
}

/**
 * 가격 px에서 q개를 털면 (시장가) → {q, price(체결가), net(확정 손익, 수수료 뺀 것), left(남는 개수), entry(평단 그대로), all}
 * reduce와 같은 식이다. 남는 쪽 청산가도 그대로다 (평단·증거금 ÷ 수량이 안 바뀜)
 */
export function previewReduce(p, q, px, r) {
  q = Math.min(q3(q), p.qty);
  if (!(q > 0) || !(px > 0)) return null;
  const price = marketExit(p, px, r);
  const entryFee = p.fee * (q / p.qty);
  const net = p.side * (price - p.entry) * q - entryFee - price * q * r.taker;
  return { q, price, net, left: q3(p.qty - q), entry: p.entry, all: q >= p.qty - 0.0005 };
}

/**
 * 가격 px에서 q개를 더 사면 (시장가) → {q, price(체결가), entry(새 평단), qty(새 개수), liq(새 청산가), margin(더 드는 증거금), fee}
 * 실제 더 사기와 같은 add를 복사본에 돌린다. limit = 지정가로 (추가 예약: 그 가격 그대로 · 지정가 수수료)
 */
export function previewAdd(p, q, px, r, tick, limit = false) {
  if (!(q3(q) > 0) || !(px > 0)) return null;
  const c = { ...p, fills: [] };
  const price = roundTick(limit ? px : px * (1 + p.side * r.slip), tick);
  const margin = limit ? ((q3(q) * price) / p.lev) * (1 + 1e-9) : marginForQty(p, q, px, r, tick);
  const got = add(c, { price: px, margin, lev: p.lev, tick, r, exact: limit, maker: limit });
  if (!got) return null;
  return { q: got, price, entry: c.entry, qty: c.qty, liq: c.liq, margin: c.margin - p.margin, fee: c.fee - p.fee };
}

/**
 * 평단을 target으로 만들려면 가격 px에서 몇 개를 더 사야 하나: q = 수량 × (평단 − target) ÷ (target − 체결가).
 * r을 주면 체결가 = 시장가(미끄러짐·틱), 아니면 px 그대로. 개수는 0.001 단위로 올림 (평단이 target까지 가게)
 * → {q} | {why: "same"(이미 그 평단) | "cant"(target이 체결가와 평단 사이가 아님)}
 */
export function qtyForAvg(p, target, px, r = null, tick = null) {
  if (!(target > 0) || !(px > 0) || !(p.qty > 0)) return { why: "cant" };
  const fill = r ? roundTick(px * (1 + p.side * r.slip), tick ?? 1e-8) : px;
  if (Math.abs(target - p.entry) < 1e-12) return { why: "same" };
  const lo = Math.min(fill, p.entry);
  const hi = Math.max(fill, p.entry);
  if (!(target > lo && target < hi)) return { why: "cant" };
  const q = (p.qty * (p.entry - target)) / (target - fill);
  return { q: Math.ceil(q * 1000 - 1e-6) / 1000 };
}

/**
 * 가격 px에서 몇 개를 털어야 확정 손익이 want($)가 되나 (시장가 · 수수료 포함).
 * 개당 확정 손익 = 방향 × (체결가 − 평단) − 그 몫의 진입 수수료 − 청산 수수료. 개수는 0.001 단위로 올림
 * → {q, net, per} | {why: "loss"(털수록 손실인데 이익을 원함) | "gain"(털수록 이익인데 손실을 원함) | "zero" | "over"(전부 털어도 모자람, max = 전부 털 때 손익)}
 */
export function qtyForPnl(p, want, px, r) {
  if (!(p.qty > 0) || !(px > 0) || !Number.isFinite(want) || want === 0) return { why: "zero" };
  const price = marketExit(p, px, r);
  const per = p.side * (price - p.entry) - p.fee / p.qty - price * r.taker;
  const max = per * p.qty;
  if (per === 0) return { why: "zero", per, max };
  if (want > 0 && per < 0) return { why: "loss", per, max };
  if (want < 0 && per > 0) return { why: "gain", per, max };
  const q = Math.ceil((want / per) * 1000 - 1e-6) / 1000;
  if (q > p.qty + 1e-9) return { why: "over", per, max };
  return { q, per, net: previewReduce(p, q, px, r).net };
}

/** 손익비 = 익절까지 거리 ÷ 손절까지 거리. 아직 안 꺼낸 선(tpHid·slHid, 0.70.0)이 있으면 계획이 없는 것 → null */
export function rrOf(p) {
  if (p.tp == null || p.sl == null || p.tpHid || p.slHid) return null;
  const risk = Math.abs(p.entry - p.sl);
  return risk ? Math.abs(p.tp - p.entry) / risk : null;
}

/**
 * 손익비를 돈으로 읽기 (0.42.0, 사용자 "손익비 표시"): 익절·손절에서 다 나갈 때 수수료·미끄러짐까지 뺀 돈으로
 *  win = 익절에서 남는 돈 · loss = 손절(시장가 → 미끄러짐)에서 잃는 돈
 *  need = 본전 승률 = loss ÷ (win + loss): 이보다 자주 이겨야 남는다 (수수료가 없으면 1 ÷ (1 + 손익비))
 *  cost = 손절 손실 중 수수료·미끄러짐 몫 (0~1). 손절이 좁을수록 커진다
 * → null | {rr(가격 거리), net(수수료 뺀 손익비), need, cost, win, loss}. 손절해도 이익이면 need = 0, 익절해도 손해면 need = 1
 */
export function rrRead(p, r) {
  const rr = rrOf(p);
  if (rr == null || !(p.qty > 0)) return null;
  const win = netAt(p, p.tp, "tp", r);
  const loss = -netAt(p, p.sl * (1 - p.side * r.slip), "sl", r);
  if (!(loss > 0)) return { rr, net: null, need: 0, cost: null, win, loss };
  const bare = Math.max(0, p.side * (p.entry - p.sl) * p.qty); // 수수료·미끄러짐 없이 가격만으로 잃는 돈
  const cost = Math.min(1, Math.max(0, (loss - bare) / loss));
  if (!(win > 0)) return { rr, net: win / loss, need: 1, cost, win, loss };
  return { rr, net: win / loss, need: loss / (win + loss), cost, win, loss };
}

/**
 * 익절·손절 가격 바꾸기 (끌기·숫자 입력). 현재가를 넘어가면 바로 체결되므로 현재가 한 틱 앞에서 멈춘다.
 * 롱 익절·숏 손절은 현재가 위, 롱 손절·숏 익절은 현재가 아래.
 */
export function clampLevel(key, raw, p, cur, tick) {
  if (!Number.isFinite(raw)) return p[key];
  const above = (key === "tp") === p.side > 0;
  const v = roundTick(raw, tick);
  return above ? Math.max(v, roundTick(cur + tick, tick)) : Math.min(v, roundTick(cur - tick, tick));
}

/**
 * 통계: 거래 수, 승률, 합계, 평균 이익·손실, 손익비(평균), 최대 낙폭(누적 손익 기준)
 * need (0.42.0) = 본전 승률 = 1 ÷ (1 + 평균 이익 ÷ 손실): 승률이 이보다 높으면 합계가 +, 낮으면 − (수수료 뺀 실제 손익이라 수수료도 들어 있다).
 *   이긴 거래와 진 거래가 다 있어야 계산 (아니면 null)
 * planRR (0.42.0) = 익절·손절선을 둘 다 켜고 끝낸 거래의 선 손익비 가운데 값 (planN개), 없으면 null
 */
export function stats(trades) {
  const n = trades.length;
  const wins = trades.filter((x) => x.net > 0);
  const losses = trades.filter((x) => x.net <= 0);
  const sum = (a) => a.reduce((s, x) => s + x.net, 0);
  let eq = 0;
  let peak = 0;
  let dd = 0;
  for (const x of [...trades].sort((a, b) => a.t1 - b.t1)) {
    eq += x.net;
    peak = Math.max(peak, eq);
    dd = Math.min(dd, eq - peak);
  }
  const avgWin = wins.length ? sum(wins) / wins.length : 0;
  const avgLoss = losses.length ? sum(losses) / losses.length : 0;
  const payoff = avgLoss ? avgWin / -avgLoss : null;
  // 이긴 거래와 (0보다 크게) 진 거래가 다 있어야 평균 이익 ÷ 손실을 알 수 있다 — 한쪽만 있으면 없음
  const need = wins.length && avgLoss < 0 ? 1 / (1 + payoff) : null;
  const plans = trades.filter((x) => x.armed && x.rr > 0).map((x) => x.rr).sort((a, b) => a - b);
  const mid = plans.length >> 1;
  const planRR = !plans.length ? null : plans.length % 2 ? plans[mid] : (plans[mid - 1] + plans[mid]) / 2;
  return { n, wins: wins.length, winRate: n ? wins.length / n : 0, net: sum(trades), avgWin, avgLoss, payoff, need, planRR, planN: plans.length, maxDD: dd };
}
