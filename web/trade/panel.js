// 💰 모의매매 (기획서 §9 MVP를 §12대로 얇게): 리플레이 + 시장가 롱/숏 + 익절·손절선 끌기 + 자동 체결 + 손익.
// - 진짜 주문은 없다. 거래소 주문 API는 이 앱에 코드도 주소도 없다 (CLAUDE.md 보안 규칙)
// - 체결은 그 종목의 1분봉으로 판단한다 (칸이 5·15분·일봉이어도). 1분봉이 없는 종목만 칸의 봉으로
// - 레버리지(격리 증거금, 청산가선), 분할 매수(같은 방향으로 더), 원하는 양만 정리 (사용자 요청 2026-10-30)
// - 계좌·거래 기록은 이 PC에만: %APPDATA%\fake-trading-power-chart\trades.json
// - 프로필 두 개 (0.35.0, 사용자 결정 2026-11-30 "게임 세이브처럼"): 📡 실시간 · ⏪ 리플레이. 잔고·일지·하던 판이 따로 (books.js).
//   📡 실시간 판은 칸과 상관없이 그 종목 1분봉으로 판단해서 앱을 끄거나 리플레이를 하거나 다른 차트를 봐도 이어 간다.
//   ⏪ 리플레이 판은 끝내거나 앱을 끄면 그 자리에서 멈춰 저장되고 ⏯ 이어하기로 다시 불러온다
import { h, stepper, toggle as onOff } from "../ui/dom.js";
import { confirmBox } from "../ui/dialog.js";
import { num, signed, duration } from "../ui/format.js";
import * as E from "./engine.js";
import * as BK from "./books.js";
import * as HIS from "./history.js";
import { onKey as onKisKey, extFor } from "../sources/kis.js";
import { createOrderLines } from "./orderlines.js";
import { createJournal, statTiles, tradeRow, whenText } from "./journal.js";
import { createFillbox, moneyText, nameOf, niceQty } from "./fillbox.js";
import { createPosbar } from "./posbar.js";
import { loadSeries, liveTail } from "../core/series.js";
import { TF_NAME } from "../core/data.js";
import { describe } from "../core/symbols.js";
import { marketOpen } from "../core/session.js";
import { ymd, DAY } from "../core/tz.js";
import { TF_SEC, isDailyTf, mergeRows, applyLiveQuote } from "../core/bars.js";
import { loadFile, saveFile } from "../platform.js";
import { upColor, downColor, tpColor } from "../core/colors.js";

const FILE = "trades.json";
// 롱(매수)·숏(매도)·익절 색은 차트 봉과 같이 한국식·미국식 설정을 따른다 (core/colors.js, 0.13.0): 한국식 롱 빨강·숏 파랑
const SL_C = "#ff8a3d";
const LIQ_C = "#e040fb"; // 청산가선: 롱 평단선(빨강)과 헷갈리지 않게 자홍색
const WARN_C = "#ffb020"; // 익절해도 손해
const OFF_C = "#8a919b"; // 꺼진 익절·손절선 (회색 점선)
const BE_C = "#7c8591"; // 본전 점선 (흐리게)
const RESV_C = "#c9ced6"; // 예약 정리선
const WHY = { tp: "익절", sl: "손절", close: "종료", end: "리플레이 끝", live: "실시간 끝", liq: "강제 청산", resv: "예약 정리" };
const LEVS = [1, 2, 3, 5, 10, 20];
const M1_LIMIT = 20000;
const HOLE = 30 * 60; // 24시간 종목에서 1분봉 사이가 이만큼 벌어지면 받아 둔 게 끊긴 것
const KEYS = { KeyB: 1, KeyS: -1, KeyX: 0 }; // 한글 입력 상태여도 같은 자리 키로

export async function createTrading(root, { cfg, grid, replay, data, toast, onToggle, journalRoot, onLiveSym }) {
  cfg.trade = { ...E.DEFAULTS, ...(cfg.trade ?? {}) };
  const T = cfg.trade;
  const got = BK.readBooks(await loadFile(FILE), T.start_cash);
  if (got.profile) T.profile = got.profile; // 옛 파일에서 옮겼다: 📡로 들고 있던 게 있으면 실시간부터 보여 준다
  // 프로필 두 개. 모듈 변수 acct·ses·pos·pend = 지금 보이는 프로필 (다른 프로필은 books에 넣어 둔다)
  // ses: 리플레이 = {cell, info, endT, m1, m1More, i(다음에 볼 1분봉), lastBarT, marks} · 실시간 = {live, info, tf, d, cell(그 종목을 보여 주는 칸|null), snap, price, …}
  const books = {
    replay: { acct: got.replay, ses: null, pos: null, pend: null, paused: got.paused },
    live: { acct: got.live, ses: null, pos: null, pend: null },
  };
  // 지난 실시간 판 되살리기. 무엇이 잘못돼도 앱이 안 뜨면 안 되므로 실패하면 판만 버리고 기록에 남긴다
  if (got.liveSes)
    try {
      Object.assign(books.live, { ses: restoreLive(got.liveSes), pos: got.liveSes.pos ?? null, pend: got.liveSes.pend ?? null });
    } catch (e) {
      console.warn("[trade] 지난 실시간 판을 되살리지 못했어요", e);
    }
  let book = T.profile === "live" ? "live" : "replay";
  let acct = null;
  let ses = null;
  let pos = null;
  let pend = null; // 미리 깔아 둔 진입선 {side, price, type: "limit"|"stop", tp, sl, add(들고 있는 쪽으로 더)}
  loadBook(book);
  let bg = 0; // 보이지 않는 프로필(📡 실시간)을 잠깐 꺼내 계산하는 중 → 화면은 그리지 않는다
  let isOpen = false;
  let dl = null; // 과거 봉 받는 중 {stop}
  const R = () => E.rules(T);

  /** 지금 보이는 프로필의 값을 books에 넣어 둔다 */
  function stash() {
    Object.assign(books[book], { acct, ses, pos, pend });
  }
  function loadBook(name) {
    book = name;
    ({ acct, ses, pos, pend } = books[name]);
  }
  /** 그 프로필의 최신 값 (보이는 프로필이면 모듈 변수에서) */
  function bookOf(name) {
    if (name === book) stash();
    return books[name];
  }
  /** 다른 프로필을 잠깐 꺼내 fn을 돌린다 (동기 함수만). 그동안은 화면을 그리지 않고, 알림 앞에 "📡 실시간 ·"을 붙인다 */
  function inBook(name, fn) {
    if (name === book) return fn();
    stash();
    const back = book;
    loadBook(name);
    bg++;
    try {
      return fn();
    } finally {
      stash();
      loadBook(back);
      bg--;
    }
  }
  /** 체결 알림: 실시간이 뒤에서 체결되면 어느 판인지 붙인다 */
  const say = (msg, ms) => toast(bg ? `📡 실시간 · ${msg}` : msg, ms);

  const lines = createOrderLines({ list: lineList, onDrag: (key, price) => setLevel(key, price), onToggle: (key) => toggleLine(key), onDrop: (key, moved) => dropLine(key, moved) });
  const journal = createJournal(journalRoot, { getTrades: () => acct.trades, getTitle: () => (book === "live" ? "📡 실시간" : "⏪ 리플레이"), onReview: (tr) => review(tr), onChange: () => (save(), (listKey = ""), paint()), toast });
  let reviewCell = null; // 복기 표시(들어간 곳·나온 곳)를 붙인 칸
  // 🧾 체결 창 (0.67.0 · 0.68.0): 보이는 프로필에 포지션이 있으면 매매하는 칸 위에 뜬다 (💰 창이 닫혀 있어도). 털기·더 사기는 💰 창과 같은 길
  const boxState = () => ({ pos, cell: ses?.cell ?? null, info: ses?.info ?? null, price: cur(), now: ses?.endT ?? null, d: decimals(), tick: tick(), r: R(), room: avail(), cash: acct.cash });
  const posbar = createPosbar({ T, state: boxState, save: () => cfg.save() }); // 차트 맨 위 포지션 한 줄 (0.69.0)
  const fillbox = createFillbox({
    T,
    save: () => cfg.save(),
    toast,
    state: boxState,
    reduce: (q) => closePart(q),
    add: (q) => pos && enter(pos.side, { qty: q }),
    addResv: (o) => addResv(o),
    delResv: (id) => delResv(id),
    addMore: (o) => addMore(o),
    delMore: (id) => delMore(id),
    repaint: () => paint(),
  });
  /** 체결 창의 "수수료 포함" 스위치: 본전 · 본전 따라감 예약에 수수료를 넣나 */
  const beFee = () => T.fillbox_be_fee !== false;

  // ── 계산 도우미 ──
  const decimals = () => ses?.cell?.decimals ?? ses?.d ?? 2;
  const tick = () => 1 / 10 ** decimals();
  const px = (v) => num(v, decimals());
  const usd = (n) => `${n >= 0 ? "+" : "−"}$${num(Math.abs(n), 2)}`;
  const cls = (n) => (n > 0 ? "up" : n < 0 ? "down" : "flat");
  const levText = (v) => `${Number((v ?? 1).toFixed(2))}배`; // 소수점 두 자리까지 (3.75배, 10배)
  /** 수량 + 단위: "124 BTC" · "30 주" (체결 창과 같은 이름) */
  const qtyNum = (q) => Number((+q).toFixed(3)).toLocaleString("en-US", { maximumFractionDigits: 3 });
  const qtyShort = (q) => (q >= 1000 ? num(Math.round(q), 0) : qtyNum(q)); // 차트 이름표: 1,000개부터 소수를 뗀다
  const qtyUnit = (q) => `${qtyNum(q)} ${nameOf(ses?.info).unit}`;

  /** 지금 가격 = 지금 시각까지 끝난 마지막 1분봉 종가 (없으면 칸의 마지막 봉) */
  function cur() {
    if (!ses) return null;
    if (ses.live) return ses.price ?? null; // 📡 실시간: 마지막으로 본 가격 (종목을 바꿔도 그 종목 가격으로 정리)
    // 1분봉이 지금 시각 가까이까지 있을 때만 그 값. 1분봉 빈 곳에 들어와 있으면 칸에 보이는 가격
    // (0.11.1: 빈 곳에서 며칠 전 1분봉 값을 써서 대기선이 차트 한참 위에 깔렸다)
    if (ses.m1 && ses.i > 0 && ses.endT - (ses.m1[ses.i - 1].t + 60) <= HOLE) return ses.m1[ses.i - 1].c;
    const b = ses.cell.bars;
    return b.length ? b[b.length - 1].c : null;
  }
  const openNet = () => (pos && cur() != null ? E.netAt(pos, E.marketExit(pos, cur(), R()), "close", R()) : 0);
  /** 새로 넣을 수 있는 돈 = 잔고 − 지금 포지션에 묶인 증거금 − 추가 예약에 묶인 돈 (0.69.0, 거래소처럼 걸 때 묶는다) */
  const avail = () => acct.cash - (pos?.margin ?? 0) - E.lockedOf(pos, R());
  /** 지금 익절선에서 나가도 수수료 때문에 손해인가 */
  const tpLossNow = () => !!pos && pos.tp != null && !pos.tpHid && E.netAt(pos, pos.tp, "tp", R()) < 0;

  /**
   * 익절·손절선 (0.70.0, 사용자: "바로 나오는 게 아니라 우측 클릭으로 꺼내고, 그걸 다시 우측 클릭해야 작동, 그전까지는 선을 왔다 갔다 하며 고민"):
   *  ① 들어가면 안 보인다 (tpHid·slHid) → ② 차트 빈 곳을 오른쪽 클릭하면 그 가격에 꺼진 채로 나온다 (putLine) → 끌면서 고민
   *  → ③ 선을 오른쪽 클릭하면 켜진다 (toggleLine). 꺼진 선 · 안 꺼낸 선은 체결되지 않는다.
   * 청산가는 늘 켜져 있다. 체결 판단에 넘기는 포지션 = 켜진 선만 남긴 것
   */
  const armed = (p) => ({ ...p, tp: p.tpOn && !p.tpHid ? p.tp : null, sl: p.slOn && !p.slHid ? p.sl : null });
  /**
   * 새로 들어갈 때 선의 처음 모습. 설정 "켜 두기"면 둘 다 켜서 보인다.
   * 수량이 손절 기준이면 손절선만 꺼진 채로 보인다 (그 거리로 수량을 정했으므로)
   */
  const freshLines = () => (T.tpsl_on ? { tpOn: true, slOn: true } : { tpOn: false, slOn: false, tpHid: true, ...(T.size_mode === "risk" ? {} : { slHid: true }) });
  /** 가격 at에서 손절선까지 거리 (손절 기준 수량). 손절선을 안 꺼냈으면 처음 손절 위치(%) */
  const slDist = (o, at) => (o && !o.slHid ? Math.abs(at - o.sl) / at : R().sl);
  /** 선의 주인: tp·sl = 포지션, ptp·psl = 대기선 */
  const ownerOf = (key) => (key === "tp" || key === "sl" ? pos : key === "ptp" || key === "psl" ? (pend?.tp != null ? pend : null) : null);

  /** 익절·손절선을 raw 가격에 꺼낸다 (꺼진 채로). 이미 나와 있으면 그리로 옮기기만. raw 없음 = 처음 선 위치 */
  function putLine(key, raw = null) {
    const o = ownerOf(key);
    if (!o || (raw != null && !Number.isFinite(raw))) return paint();
    if (cur() == null) return toast("아직 가격을 받는 중이에요 · 잠깐 뒤에 다시 눌러 주세요");
    const k = key.slice(-2);
    const fresh = !!o[`${k}Hid`];
    if (fresh) {
      delete o[`${k}Hid`];
      o[`${k}On`] = !!T.tpsl_on;
    }
    setLevel(key, raw ?? o[k]);
    save();
    if (fresh && !o[`${k}On`]) toast(`${k === "tp" ? "익절" : "손절"}선을 꺼냈어요 · 아직 꺼져 있어서 닿아도 정리되지 않아요\n끌어서 자리를 잡고, 선을 오른쪽 클릭하면 켜져요`, 4500);
  }
  /** 익절·손절선 치우기 (꺼지고 안 보인다) */
  function hideLine(key) {
    const o = ownerOf(key);
    if (!o) return;
    const k = key.slice(-2);
    o[`${k}On`] = false;
    o[`${k}Hid`] = true;
    toast(`${k === "tp" ? "익절" : "손절"}선을 지웠어요`, 2000);
    save();
    paint();
  }

  function toggleLine(key) {
    if (key === "pend") return pend && (pend.hold ? armPend() : holdPend());
    const target = ownerOf(key);
    if (!target) return;
    const k = key.endsWith("tp") ? "tpOn" : "slOn";
    target[k] = !target[k];
    const name = k === "tpOn" ? "익절" : "손절";
    const c = cur();
    // 켰는데 가격이 이미 그 선을 지나 있으면 다음 봉에 바로 정리된다 → 알려 준다
    const crossed = target === pos && target[k] && c != null && (k === "tpOn" ? pos.side * (c - pos.tp) >= 0 : pos.side * (c - pos.sl) <= 0);
    toast(target[k] ? `${name}선 켬 — 가격이 닿으면 정리돼요${crossed ? "\n⚠ 이미 선을 지나 있어서 다음 봉에 바로 정리돼요" : ""}` : `${name}선 끔 — 닿아도 정리되지 않아요`, 3000);
    save();
    paint();
  }

  /**
   * 대기선 켜기 · 끄기 (0.69.0). 새로 깐 대기선은 "준비 중"(pend.hold)이라 닿아도 체결되지 않고, 오른쪽 클릭해야 켜진다
   * (사용자: 움직이는 차트에서 깔면 현재가 바로 옆에 생겨서 옮기기도 전에 체결돼 버린다). 끄는 동안에도 체결하지 않는다 (judge).
   * 0.70.0: 0.69.0에서는 끌어다 놓기만 해도 켜졌지만, 익절·손절선과 같은 규칙으로 (끌기 = 옮기기만, 켜기는 오른쪽 클릭)
   * 지정가 · 돌파는 켜는 순간의 지금 가격으로 정한다
   */
  function armPend() {
    const c = cur();
    if (!pend || c == null) return;
    delete pend.hold;
    // 준비 중에는 대기선 한 줄만 보인다 (0.69.0). 처음부터 켜 두는 설정이거나 손절 기준 수량이면 그 선은 이때 나온다
    if (pend.tpOn) delete pend.tpHid;
    if (pend.slOn || T.size_mode === "risk") delete pend.slHid;
    pend.type = E.pendingType(pend.side, pend.price, c);
    const way = pend.price > c ? "올라가면" : "내려오면";
    toast(`${pend.side > 0 ? "롱" : "숏"}${pend.add ? " 추가" : ""} 대기선 켬 · ${px(pend.price)}까지 ${way} ${pend.type === "limit" ? "지정가로" : "시장가로 (돌파)"} 들어가요`, 3500);
    save();
    paint();
  }
  function holdPend() {
    pend.hold = true;
    toast("대기선 끔 — 닿아도 들어가지 않아요 · 다시 오른쪽 클릭하면 켜져요", 3000);
    save();
    paint();
  }
  /** 끌던 선을 놓았다. 켜진 대기선은 옮긴 자리에서 지정가 · 돌파를 다시 정하고 알려 준다. 준비 중이면 옮기기만 (0.70.0) */
  function dropLine(key, moved) {
    if (key === "pend" && moved && pend && !pend.hold) return armPend();
    // 안 움직이고 놓았어도, 잡고 있는 사이 가격이 선을 지나갔으면 방향을 다시 정한다 (지나간 가격에 체결되지 않게)
    if (key === "pend" && pend && !pend.hold && cur() != null) pend.type = E.pendingType(pend.side, pend.price, cur());
    save();
  }

  /**
   * 넣을 증거금. 금액 기준이면 적어 둔 증거금, 개수 기준이면 그 개수에 드는 만큼 (at의 가격으로),
   * 손절 기준이면 "손절(dist)에 닿을 때 계좌의 risk_pct%만 잃는" 크기 ÷ 배율.
   * at = {side, price, exact}: 들어갈 방향 · 가격, exact = 대기선 체결 (그 가격 그대로)
   * 모자라면 주문 가능한 만큼으로 줄인다 → {margin, risk, capped}
   */
  function plannedMargin(lev, dist, at) {
    const r = R();
    const room = avail() / (1 + lev * r.taker); // 증거금 + 들어갈 때 수수료까지 낼 수 있는 만큼
    if (T.size_mode === "qty") {
      const q = sizeQty();
      if (!(q > 0) || !(at?.price > 0)) return { margin: 0, capped: false };
      const want = E.marginForEntry({ ...at, lev, qty: q, tick: tick(), r });
      return { margin: Math.min(want, room), capped: want > room };
    }
    if (T.size_mode !== "risk") return { margin: Math.min(T.amount, room), capped: T.amount > room };
    const risk = (acct.cash * T.risk_pct) / 100;
    const want = E.sizeForRisk(risk, dist, r) / lev;
    return { margin: Math.min(want, room), risk, capped: want > room };
  }
  // ── 개수로 들어가기 (0.70.0, 사용자: "첫 모의매매 시작할 때 개수로 살 수 있나") ──
  /** 수량을 정할 종목 · 가격: 하던 판의 것, 시작 전이면 고른 칸의 것 */
  const sizeInfo = () => ses?.info ?? grid.current?.info ?? null;
  const sizePrice = () => (ses ? cur() : (grid.current?.bars?.at(-1)?.c ?? null));
  function setSizeQty(q) {
    const id = sizeInfo()?.id;
    if (id && q >= 0.001) {
      T.size_qty = { ...(T.size_qty ?? {}), [id]: Math.floor(q * 1000 + 1e-6) / 1000 };
      cfg.save();
    }
    return T.size_qty?.[id] ?? null;
  }
  /** 이 종목에 적어 둔 개수 (ETH 10개가 BTC 10개로 들어가지 않게 종목마다). 처음이면 "내 돈" 크기와 비슷한 깔끔한 개수로 정해 둔다 */
  function sizeQty() {
    const id = sizeInfo()?.id;
    const had = id ? T.size_qty?.[id] : null;
    if (had >= 0.001) return had;
    const c = sizePrice();
    return id && c > 0 ? setSizeQty(niceQty((T.amount * (pos?.lev ?? T.lev)) / c)) : null;
  }
  /** 개수 칸을 주문 가능한 돈의 p(0~1)만큼으로 */
  function setQtyPart(p) {
    const c = sizePrice();
    if (!(c > 0)) return toast("아직 가격을 받는 중이에요 · 잠깐 뒤에 다시 눌러 주세요");
    const r = R();
    const lev = pos?.lev ?? T.lev;
    const q = E.qtyFromUsd(((Math.max(0, avail()) * p) / (1 + lev * r.taker)) * lev, E.roundTick(c * (1 + r.slip), tick()));
    if (!(q >= 0.001)) return toast("주문 가능한 돈이 모자라요");
    setSizeQty(q);
    paint();
  }

  /** 개수로 더 사기 (0.67.0 체결 창): 그 개수에 드는 증거금. 모자라면 주문 가능한 만큼으로 줄인다 → {margin, capped} */
  function qtyMargin(q, price) {
    const r = R();
    const want = E.marginForQty(pos, q, price, r, tick());
    const room = avail() / (1 + pos.lev * r.taker);
    return { margin: Math.min(want, room), capped: want > room };
  }

  // ── 리플레이에 붙기 (ui/replay.js가 부른다) ──
  /** 시작 전 (replay가 기다린다): Binance 종목은 그 시각 앞 하루 ~ 뒤 사흘 1분봉이 없으면 받아 온다 → 차트를 뒤로 밀어 고른 옛날 구간도 1분봉으로 체결 */
  async function prepare(cell, t) {
    if (!HIS.canBackfill(cell.info) || isDailyTf(cell.tf)) return;
    const slow = setTimeout(() => toast("그때 1분봉을 받는 중… (1~2초)", 2500), 300);
    try {
      await HIS.ensureMinutes(cell.info, t - DAY, t + 3 * DAY);
    } catch (e) {
      console.warn("[trade] 1분봉 받기 실패", e);
    } finally {
      clearTimeout(slow);
    }
  }

  /** 리플레이가 시작됐다 → ⏪ 리플레이 프로필로. ⏯ 이어하기면 멈춘 판을 되살리고, 새로 시작이면 멈춘 판은 그 가격으로 정리 */
  function onBegin(cell, endT) {
    if (book !== "replay") showBook("replay", true);
    if (ses) onStop(ses.cell, ses.endT);
    if (reviewCell === cell) reviewCell = null; // 복기 표시는 이 판의 표시로 바뀐다
    const p = resuming && resuming.sym === cell.info.id ? resuming : null;
    resuming = null;
    const old = books.replay.paused;
    books.replay.paused = null;
    if (old && old !== p) settlePaused(old);
    const bars = cell.bars;
    // id·이름 = 일지의 "연습 판" (🎲·📍 시작 한 번이 한 판, 이어하기는 같은 판)
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, "0");
    ses = { id: p?.ses ?? Date.now(), label: p?.sesLabel ?? `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())} · ${cell.info.label.replace(/ 24h$/, "")} ${TF_NAME[cell.tf]}봉`, cell, info: cell.info, endT, m1: null, m1More: false, i: 0, lastBarT: bars.length ? bars[bars.length - 1].t : -Infinity, marks: p?.marks ?? [], loading: false };
    pos = p?.pos ?? null;
    pend = p?.pend ?? null;
    if (!pos && !pend) memoIn.value = "";
    lines.attach(cell);
    loadM1(ses);
    if (p) toast(`⏯ 지난 리플레이 판을 이어서 해요${pos ? ` · ${pos.side > 0 ? "롱" : "숏"} ${qtyUnit(pos.qty)} 들고 있음` : ""}${pend ? " · 대기선 있음" : ""}`, 4000);
    save();
    paint();
  }

  function onStep(cell, endT) {
    if (!ses || ses.cell !== cell) return;
    ses.endT = endT;
    for (const b of newBars(endT)) if (judge(b, endT)) break;
    lines.resumeScale();
    paint();
    // 앱을 꺼도 이어할 수 있게 지금 판을 가끔 저장 (들고 있으면 5초, 아니면 30초마다)
    if (Date.now() - lastFlush > (pos || pend ? 5000 : 30000)) save();
  }

  /** 봉 하나로 체결 판단 (리플레이 1분봉 · 실시간 움직임). 다 나갔으면 true */
  function judge(b, endT) {
    // 1) 미리 깔아 둔 진입선이 체결되나. 체결된 봉에서는 손절·청산과 불리한 쪽 예약만 본다 (그 봉 안에서 들어간 뒤 익절까지 갔는지는 모르므로 보수적으로).
    //    순환매 세트의 추가 대기선이었으면 그 봉에서는 예약 정리를 아예 안 본다 (0.68.0 회의 규칙)
    //    준비 중(hold)이거나 지금 끌고 있는 대기선은 안 본다 (0.69.0)
    let at = b; // 손절·예약을 볼 봉 (대기선이 체결됐으면 체결가부터)
    let entry = false;
    let cyc = false;
    if (pend && !pend.hold && (bg || lines.dragKey !== "pend")) {
      const f = E.fillPending(pend, b, R());
      if (f) {
        cyc = !!pend.cycAdd;
        fillPend(f, b);
        if (!pos) return false;
        entry = true;
        at = { o: f.price, h: b.h, l: b.l, c: b.c };
      }
    }
    if (!pos) return false;
    // 2) 추가 예약 (0.69.0): 닿은 것을 하나씩 채운다. 채운 봉은 대기선이 체결된 봉과 같은 보수 규칙 (익절·유리한 예약은 다음 봉부터)
    for (let x = E.nextAdd(armed(pos), b, R()); x; x = E.nextAdd(armed(pos), b, R())) {
      fillMore(x, b, endT);
      entry = true;
    }
    // 3) 들고 있는 포지션: 손절·청산 → 예약 정리 → 익절 (순서는 E.fillsOnBar)
    if (applyFills(E.fillsOnBar(armed(pos), at, R(), { beFee: beFee(), entry, cyc }), b, endT)) return true;
    if (entry) E.trackWorst(pos, b, R());
    else E.track(pos, b, R());
    return false;
  }

  /** 추가 예약 하나 체결 (0.69.0). 걸어 둔 뒤에 손실이 나서 돈이 줄었으면 되는 만큼만 */
  function fillMore({ x, price, maker }, b, endT) {
    const r = R();
    pos.radd = pos.radd.filter((v) => v !== x);
    ses.resvN = (ses.resvN ?? 0) + 1; // ⏩가 체결을 알아챈다 (예약 정리와 같이)
    save();
    const at = E.roundTick(price, tick());
    const q = E.fitQty(x.qty, at, pos.lev, maker ? r.maker : r.taker, acct.cash - pos.margin);
    const got = q >= 0.001 ? E.add(pos, { price: at, exact: true, maker, margin: ((q * at) / pos.lev) * (1 + 1e-9), tick: tick(), r, t: ses.m1 ? b.t + 60 : endT, why: "resv" }) : 0;
    if (!got) return say("추가 예약에 닿았지만 넣을 돈이 없어서 취소했어요", 4000);
    ses.marks.push({ t: b.t, kind: "add", side: pos.side });
    say(`추가 예약 체결: ${qtyUnit(got)} · ${px(at)} · 새 평단 ${px(pos.entry)}${got < x.qty - 0.0005 ? "\n⚠ 돈이 모자라서 개수를 줄였어요" : ""}`, 5000);
  }

  /** 이 봉의 체결 목록(E.fillsOnBar)을 차례대로 반영. 다 나갔으면 true */
  function applyFills(list, b, endT) {
    const t = ses.m1 ? b.t + 60 : endT;
    for (const x of list) {
      if (x.why === "resv") {
        const r = pos.resv?.find((v) => v.id === x.id);
        pos.resv = pos.resv?.filter((v) => v !== r);
        ses.resvN = (ses.resvN ?? 0) + 1; // ⏩ 다음 신호가 "체결됐다"를 알아챈다 (stake)
        if (!x.all) {
          takePart(x.q, x.price, "resv", t, b.t);
          continue;
        }
      }
      exit(x.price, x.why, t, b.t);
      return true;
    }
    return false;
  }

  /** 일부 정리 하나를 계좌·표시에 반영 (직접 털기 · 예약 정리) → 확정 손익. t = 체결 시각, markT = 차트에 표시할 시각 */
  function takePart(q, price, why, t, markT) {
    const r = R();
    const net = E.reduce(pos, q, price, why, r, t);
    pos.liq = E.liqPrice(pos, r);
    acct.cash += net;
    ses.marks.push({ t: markT, kind: "part", side: pos.side, why });
    save();
    if (why === "resv") say(`예약 정리: ${qtyUnit(q)} 털었어요 · ${px(price)} · 확정 ${usd(net)}`, 5000);
    return net;
  }

  /**
   * 리플레이가 끝났다 (✕·Esc·새로 시작·📡 탭·칸이 없어짐). 0.35.0부터 정리하지 않고 그 자리에서 멈춰 저장한다
   * (사용자: "끄면 그냥 끄고 다음번에 불러오고 싶으면 불러오는 거") → ⏪ 리플레이의 ⏯ 이어하기
   */
  function onStop(cell, endT) {
    inBook("replay", () => {
      if (!ses) return;
      ses.endT = endT ?? ses.endT;
      books.replay.paused = pauseSnap();
      if (pos || pend) toast(`⏸ 리플레이 판을 저장했어요${pos ? ` (${pos.side > 0 ? "롱" : "숏"} 들고 있음)` : " (대기선 있음)"}\n💰 ⏪ 리플레이에서 ⏯ 이어하기로 그대로 이어서 해요`, 6000);
      try {
        ses.cell.setTradeMarkers([]);
      } catch {}
      ses = null;
      pos = null;
      pend = null;
    });
    if (book === "replay") lines.detach();
    save();
    paint();
  }

  /** 지금 리플레이 판 → 저장할 멈춘 판 (replay 프로필 안에서 부른다) */
  function pauseSnap() {
    const c = cur();
    return { sym: ses.info.id, label: ses.info.label, tf: ses.cell.tf, endT: ses.endT, pos: pos && structuredClone(pos), pend: pend && structuredClone(pend), ses: ses.id, sesLabel: ses.label, marks: ses.marks.slice(-200), d: decimals(), price: c ?? pos?.entry ?? null, at: Date.now() };
  }

  /** 멈춘 판을 멈춘 시각 가격으로 정리 → 일지 (새 리플레이를 시작하거나 ■ 정리). 대기선은 없어진다 */
  function settlePaused(p) {
    if (!p?.pos) return;
    inBook("replay", () => {
      try {
        const r = R();
        const price = E.marketExit(p.pos, p.price ?? p.pos.entry, r);
        const tr = E.close(p.pos, { price, why: "end", t: p.endT, sym: p.sym, r });
        acct.cash += tr.last;
        delete tr.last;
        Object.assign(tr, { label: p.label, tf: p.tf, d: p.d ?? 2, ses: p.ses, sesLabel: p.sesLabel, at: Date.now() });
        if (p.pos.memo) tr.memo = p.pos.memo;
        acct.trades.unshift(tr);
        if (acct.trades.length > 3000) acct.trades.length = 3000;
        toast(`지난 리플레이 판 정리 · ${num(price, p.d ?? 2)} · ${usd(tr.net)}`, 4000);
      } catch (e) {
        console.warn("[trade] 멈춘 판 정리 실패", e);
      }
    });
    save();
  }

  // ── ⏯ 멈춘 리플레이 판 이어하기 ──
  let resuming = null; // 이어하기로 시작하는 중인 멈춘 판 (onBegin이 받아 간다)
  async function resumePaused() {
    const p = books.replay.paused;
    if (!p) return;
    if (book !== "replay") showBook("replay");
    if (replay.active) replay.stop(); // 시작점 고르는 중이었으면 그만
    if (!grid.current) return toast("칸을 먼저 골라 주세요");
    if (grid.current.cc.symbol !== p.sym) grid.setSymbol(p.sym, true);
    const c = grid.current;
    if (!c?.info) return;
    if (p.tf && c.tf !== p.tf && c.info.tfs.includes(p.tf)) c.setTimeframe(p.tf);
    toast("⏯ 지난 리플레이 판을 불러오는 중…", 2500);
    await Promise.race([c.whenReady?.() ?? null, new Promise((r) => setTimeout(r, 15000))]);
    if (books.replay.paused !== p || grid.current !== c) return;
    resuming = p;
    const ok = await replay.resumeAt(c, p.endT);
    if (resuming === p) resuming = null; // 시작하지 못했다 (멈춘 판은 그대로 남는다)
    if (!ok) toast("그 시각의 봉을 읽지 못했어요 · 다시 눌러 주세요");
  }

  async function discardPaused() {
    const p = books.replay.paused;
    if (!p) return;
    if (p.pos && !(await confirmBox("멈춘 판을 정리할까요?", `들고 있는 ${p.label.replace(/ 24h$/, "")} ${p.pos.side > 0 ? "롱" : "숏"}을 멈춘 시각 가격(${num(p.price ?? p.pos.entry, p.d ?? 2)})으로 정리해서 일지에 남겨요.${p.pend ? " 깔아 둔 대기선은 없어져요." : ""}`, { ok: "정리" }))) return;
    if (books.replay.paused !== p) return;
    books.replay.paused = null;
    settlePaused(p);
    save();
    paint();
  }

  // ── 📡 실시간 모의매매 (사용자 요청 2026-10-30, 기획서 5단계를 얇게) ──
  // 지금 가격으로 사고판다. 진짜 주문은 없다.
  // 0.35.0: 칸이 아니라 그 종목의 1분봉(거래소 웹소켓·저장소·알파카 꼬리·현재가)을 1초마다 보고, 지난번 본 뒤 움직인 만큼을
  // 봉 하나씩 리플레이와 같은 규칙(judge)으로 체결한다 (books.stepsFrom). 그래서 다른 차트를 보거나 리플레이를 해도 계속 지켜보고,
  // 앱을 끄면 판(포지션·대기선·지난번 본 봉)을 저장했다가 다음에 켤 때 비운 동안의 1분봉으로 따진 뒤 이어 간다 (진짜 거래소처럼).
  // 시세가 오는 종목: 바이낸스·OKX·하이퍼리퀴드(24시간), 장중 국내(토스)·미국(알파카) 주식. 장이 닫히면 가격이 안 움직인다
  let liveTimer = 0;
  let liveSub = null; // {id, off} 그 종목 1분봉 실시간 받기 (data.subscribeLive)
  let liveFeed = new Map(); // 선물: 웹소켓으로 막 온 1분봉 (t → 봉, 저장소에 쓰이기 전일 수 있다)

  /** 저장해 둔 실시간 판 → 판 (앱을 켤 때) */
  function restoreLive(o) {
    return { id: o.id ?? Date.now(), live: true, label: o.sesLabel ?? `${String(o.label ?? o.sym).replace(/ 24h$/, "")} 실시간`, info: describe(o.sym), tf: o.tf ?? "1m", d: o.d ?? 2, cell: null, endT: Date.now() / 1000, m1: null, i: 0, lastBarT: Infinity, marks: Array.isArray(o.marks) ? o.marks : [], price: o.price ?? null, snap: o.snap ?? null, movedAt: Date.now(), restored: true };
  }

  async function startLive(force = false) {
    const L = bookOf("live");
    let cell = grid.current;
    if (!cell?.cc.symbol) return toast("먼저 차트에서 종목을 고르세요");
    if (!cell.info.tfs.includes("1m")) return toast("이 종목은 1분봉이 없어서 실시간 모의매매를 못 해요 (지수·심리 지표 등)", 5000);
    if (L.ses && L.ses.info.id === cell.info.id) {
      showBook("live");
      return toast("이미 이 종목으로 📡 실시간 모의매매 중이에요");
    }
    // 다른 종목 실시간 판에 들고 있거나 대기선을 깔아 뒀으면 먼저 묻는다
    if (!force && L.ses && (L.pos || L.pend)) {
      const what = [L.pos ? `들고 있는 ${L.ses.info.label.replace(/ 24h$/, "")} ${L.pos.side > 0 ? "롱" : "숏"}은 지금 가격으로 정리돼서 일지에 남아요.` : "", L.pend ? "깔아 둔 대기선은 없어져요." : ""];
      if (!(await confirmBox("⚠ 실시간 판이 있어요", `${cell.info.label.replace(/ 24h$/, "")}(으)로 새로 시작하면 지금 📡 실시간 판이 끝나요. ${what.filter(Boolean).join(" ")}`, { ok: "그래도 할게요", danger: true }))) return;
    }
    showBook("live"); // 리플레이가 돌고 있었으면 그 판은 멈춰서 저장된다
    if (L.ses) endLive();
    cell = grid.current;
    if (!cell?.cc.symbol) return;
    if (cell.windowed) cell.goNow(); // 과거 구간을 보고 있었으면 지금으로 (실시간 갱신이 멈춰 있다)
    const bars = cell.bars;
    if (reviewCell === cell) reviewCell = null;
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, "0");
    ses = { id: Date.now(), live: true, label: `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())} · ${cell.info.label.replace(/ 24h$/, "")} 실시간`, info: cell.info, tf: cell.tf, d: cell.decimals ?? 2, cell: null, endT: Date.now() / 1000, m1: null, i: 0, lastBarT: Infinity, marks: [], price: bars.length ? bars[bars.length - 1].c : null, snap: null, movedAt: Date.now() };
    pos = null;
    pend = null;
    memoIn.value = "";
    syncLiveSub();
    bindLiveCell(true);
    save();
    paint();
    toast("📡 실시간 모의매매 시작 · 지금 가격으로 사고팔아요 (진짜 주문 없음)\n앱을 꺼도, 리플레이를 해도, 다른 차트를 봐도 그대로 이어져요 · 끝내려면 💰 창 위 ■ 끝내기", 6000);
  }

  /** 실시간 판 끝내기 (■ 끝내기): 들고 있던 것은 지금 가격으로 정리, 대기선은 없어진다 */
  function endLive(msg) {
    inBook("live", () => {
      if (!ses) return;
      pend = null;
      if (pos) exit(E.marketExit(pos, cur() ?? pos.entry, R()), "live", ses.endT, ses.endT);
      try {
        ses.cell?.setTradeMarkers([]);
      } catch {}
      ses = null;
    });
    if (book === "live") lines.detach();
    syncLiveSub();
    save();
    paint();
    if (msg) toast(msg, 5000);
  }
  const stopLive = (msg) => endLive(msg);

  /** 실시간 판이 있으면 그 종목 1분봉을 받고(구독) 1초 확인을 돌린다. 없으면 끊는다. 종목은 현재가 목록에도 넣는다 (main.js updateWatch) */
  function syncLiveSub() {
    const s = bookOf("live").ses;
    const id = s?.info.id ?? null;
    if (liveSub?.id !== id) {
      try {
        liveSub?.off?.();
      } catch {}
      liveSub = null;
      liveFeed = new Map();
      if (s && data) liveSub = { id, off: data.subscribeLive(s.info, "1m", onFeed) };
      onLiveSym?.();
    }
    if (s && !liveTimer) liveTimer = setTimeout(liveLoop, s.restored ? 2500 : 300); // 켤 때는 화면이 뜬 뒤에 (알림이 보이게)
  }
  function onFeed(ev) {
    if (ev?.type !== "bar" || !ev.row) return;
    liveFeed.set(ev.row.t, ev.row);
    if (liveFeed.size > 30) liveFeed.delete(Math.min(...liveFeed.keys()));
  }

  /** 1초마다 (setTimeout으로 이어 걸어서 받는 동안 겹치지 않게) */
  async function liveLoop() {
    liveTimer = 0;
    const s = bookOf("live").ses;
    if (!s) return;
    try {
      await liveStep(s);
    } catch (e) {
      console.warn("[trade] 실시간 확인 실패", e);
    }
    if (bookOf("live").ses === s && !liveTimer) liveTimer = setTimeout(liveLoop, 1000);
  }

  const liveOpts = (info) => ({ basis: cfg.chart.price_basis ?? "split", ext: extFor(info, cfg.chart) });

  /**
   * 그 종목 1분봉 from(초)부터 지금까지: 저장소 + 선물 웹소켓 봉 + 알파카 실시간 꼬리 + 현재가(지금 만들어지는 봉).
   * 현재가 덧씌우기는 cell.js withLiveIntraday와 같은 규칙 (실시간 시세만, 정규장만 볼 때 장 밖 시세는 빼고, 선물은 새 칸이면 거래소 봉을 기다림)
   */
  async function liveBars(s, from) {
    const info = s.info;
    const { basis, ext } = liveOpts(info);
    const res = await loadSeries(info, "1m", { basis, ext, after: from, limit: M1_LIMIT });
    let bars = res.bars.filter((b) => b.t >= from);
    const feed = [...liveFeed.values()].filter((r) => r.t >= from).sort((a, b) => a.t - b.t);
    if (feed.length && liveSub?.id === info.id) bars = mergeRows(bars, feed);
    const tail = info.intraday === "alpaca" ? data?.tail(info.id) : null;
    if (tail?.length) {
      const extra = await liveTail(info, "1m", tail, { basis, ext, splits: res.splits ?? [], fromT: bars.length ? bars[bars.length - 1].t : from });
      bars = mergeRows(bars, extra.filter((b) => b.t >= from));
    }
    const q = data?.quote(info.id);
    if (bars.length && q?.live && q.ts && (ext || marketOpen(info, q.ts)) && !(info.kind === "perp" && q.ts >= bars[bars.length - 1].t + 60)) bars = applyLiveQuote(bars, q, 60, info.tz, (ext ? info.extAnchor : info.anchor) ?? 0);
    return bars;
  }

  async function liveStep(s) {
    const now = Date.now() / 1000;
    const slept = s.loopAt && Date.now() - s.loopAt > 60e3; // 절전에서 깨어났다
    s.loopAt = Date.now();
    if (!s.snap) {
      // 처음: 기준만 잡는다 (그 전 움직임으로 체결하지 않게)
      const bars = await liveBars(s, now - 3600);
      if (bookOf("live").ses !== s || !bars.length) return;
      const b = bars[bars.length - 1];
      s.restored = false;
      return runLive(s, [], { t: b.t, h: b.h, l: b.l, c: b.c }, now);
    }
    if (s.restored || slept) return catchUp(s, now);
    const bars = await liveBars(s, s.snap.t);
    if (bookOf("live").ses !== s) return;
    const perp = s.info.kind === "perp";
    if (perp) {
      // 24시간 종목인데 1분봉이 2개 넘게 빠졌다 (연결 끊김 등) → 받아서 채운 뒤에 판단 (30초 안에 못 채우면 그냥 지나간다).
      // 1개는 거래가 없던 1분일 수 있다 (하이퍼리퀴드 한산한 코인은 거래 없는 분에 봉을 안 준다)
      const next = bars.find((b) => b.t > s.snap.t);
      if (next && next.t - (s.snap.t + 60) >= 120) {
        s.holeAt ??= Date.now();
        if (Date.now() - s.holeAt < 30e3) {
          if (Date.now() > (s.fillAt ?? 0)) {
            s.fillAt = Date.now() + 10e3;
            await fetchMinutes(s.info, s.snap.t, now);
          }
          return;
        }
      }
      s.holeAt = null;
    }
    const r = BK.stepsFrom(s.snap, bars, 60, perp);
    runLive(s, r.steps, r.snap, now);
  }

  /** 그 사이 1분봉을 거래소에서 받아 저장소에 (바이낸스·OKX는 그 구간을, 나머지는 이어 받기) */
  async function fetchMinutes(info, from, to) {
    try {
      if (HIS.canBackfill(info)) await HIS.ensureMinutes(info, from, to);
      else await data?.ensure(info, "1m", { force: true });
    } catch (e) {
      console.warn("[trade] 실시간 1분봉 받기 실패", e);
    }
  }

  /**
   * 켤 때·절전에서 깨어났을 때: 지난번 본 봉 뒤 ~ 지금을 1분봉으로 하나씩 따진다 (익절·손절·청산·대기선).
   * 1분봉이 30분 넘게 빈 구간(거래소가 며칠치만 주는 종목 등)은 그 구간을 덮는 더 큰 봉(5분 → 15분 → 1시간 → 4시간 → 일봉)으로 먼저
   */
  async function catchUp(s, now) {
    s.restored = false;
    const info = s.info;
    const from = s.snap.t;
    const away = now - (from + 60);
    const L0 = bookOf("live");
    const had = !!(L0.pos || L0.pend);
    if (had && away > 120) toast(`📡 지난 실시간 판을 이어서 해요 · ${info.label.replace(/ 24h$/, "")}\n비운 ${duration(away)} 동안의 1분봉으로 익절·손절·대기선을 확인하는 중…`, 6000);
    if (away > 120) await fetchMinutes(info, from, now);
    if (bookOf("live").ses !== s) return;
    const bars = await liveBars(s, from);
    const perp = info.kind === "perp";
    const steps = [];
    let snap = s.snap;
    const next = bars.find((b) => b.t > from);
    const upto = next?.t ?? now;
    if (upto - (from + 60) > HOLE) {
      const { basis, ext } = liveOpts(info);
      for (const tf of ["5m", "15m", "1h", "4h", "1D"]) {
        if (!info.tfs.includes(tf)) continue;
        const sec = TF_SEC[tf];
        if (perp && data) await data.ensure(info, tf, { force: true }).catch(() => {});
        const res = await loadSeries(info, tf, { basis, ext, after: from - sec, limit: M1_LIMIT }).catch(() => null);
        const cover = BK.pickCover(res?.bars ?? [], sec, from + 60, upto);
        if (!cover.length || cover[0].t > from + 60 + Math.max(HOLE, sec)) continue; // 멈춘 곳까지 닿지 않는다
        const c = BK.coverSteps(snap, cover, sec, perp);
        steps.push(...c.steps);
        snap = c.snap;
        break;
      }
    }
    if (bookOf("live").ses !== s) return;
    const r = BK.stepsFrom(snap, bars, 60, perp);
    runLive(s, [...steps, ...r.steps], r.snap ?? snap, now);
    const L = bookOf("live");
    if (had && away > 120 && L.ses === s && L.pos) toast(`📡 비운 동안 확인했어요 · ${L.pos.side > 0 ? "롱" : "숏"} 그대로 들고 있어요${L.pend ? " · 대기선도 그대로" : ""}`, 5000);
  }

  /** 판단할 봉들로 체결 → 새 기준 · 화면 · 저장 */
  function runLive(s, steps, snap, now) {
    if (steps.length)
      inBook("live", () => {
        for (const b of steps) {
          if (!pos && !pend) break;
          judge(b, Math.min(now, b.end));
        }
      });
    if (snap) {
      if (s.price != null && snap.c !== s.price) s.movedAt = Date.now();
      s.snap = snap;
      s.price = snap.c;
    }
    s.endT = now;
    bindLiveCell();
    if (book === "live") {
      lines.resumeScale();
      paint();
    } else paintTabs();
    const L = bookOf("live");
    if ((L.pos || L.pend) && Date.now() - lastFlush > 5000) save(); // 들고 있는 동안은 5초마다 저장 (앱을 꺼도 이어지게)
  }

  /** 실시간 종목을 보여 주는 칸 (리플레이 중이 아닌, 복기 칸이 아닌 칸. 고른 칸 먼저) → 선·표시를 그 칸에 */
  function liveCellFor(s) {
    const ok = (c) => !!c && c.info?.id === s.info.id && !c.replaying && c !== reviewCell;
    return ok(grid.current) ? grid.current : grid.cells.find(ok) ?? null;
  }
  function bindLiveCell(force = false) {
    const s = bookOf("live").ses;
    if (!s) return;
    const c = liveCellFor(s);
    if (c?.bars?.length && c.decimals != null) s.d = c.decimals; // 소수 자리 (칸이 없을 때·저장용). 봉을 읽는 중이면 옛 종목 값일 수 있어 봉이 있을 때만
    if (c === s.cell && !force) return;
    if (s.cell && s.cell !== c && book === "live")
      try {
        s.cell.setTradeMarkers([]);
      } catch {}
    s.cell = c;
    if (book === "live") (c ? lines.attach(c) : lines.detach(), paint());
  }
  /** 📡 판인데 지금 칸이 다른 종목 → 새로 들어가기·대기선은 그 종목 차트에서 (정리는 어디서든) */
  function liveElsewhere() {
    if (!ses?.live || grid.current?.info?.id === ses.info.id) return false;
    toast(`지금 차트는 ${grid.current?.info?.label ?? "다른 종목"}이에요 · 📡 실시간 판은 ${ses.info.label.replace(/ 24h$/, "")}이라서 그 차트에서 주문해요\n(정리·전부 종료는 여기서도 돼요)`, 5000);
    return true;
  }

  /** 칸의 차트 시리즈가 새로 만들어졌다 (봉·차트 종류 바꿈) → 선을 새 시리즈에 */
  function onMain(cell) {
    if (reviewCell === cell) {
      reviewCell = null; // 종목·봉을 바꾸면 복기 표시는 지운다 (그 시각의 봉이 없을 수 있다)
      cell.setTradeMarkers([]);
    }
    // 📡 실시간: 그 칸이 다른 종목으로 바뀌었거나 그 종목이 새로 떴을 수 있다 → 선을 붙일 칸을 다시 고른다
    if (bookOf("live").ses) bindLiveCell(ses?.live && ses.cell === cell);
    if (ses?.cell !== cell) return;
    cell.setTradeMarkers([]);
    lines.attach(cell);
  }
  /** 리플레이가 (봉을 바꿔) 다시 그려졌다 → 표시 다시 */
  function onReplayStart(cell) {
    if (ses?.cell === cell) paint();
  }

  /** 체결 판단용 1분봉 (칸의 봉과 따로). 지금 시각 조금 앞부터 */
  async function loadM1(s) {
    if (!s.info.tfs.includes("1m")) return;
    try {
      // 칸의 마지막 봉부터 읽는다: 그 봉을 이루는 1분봉이 없으면 그때 1분봉이 없는 것 (미국 주식은 최근 12개월뿐)
      // → 칸의 봉으로 체결 (1분봉이 한참 뒤부터 있으면 그때까지 익절·손절을 못 보던 것을 막는다)
      const bars = s.cell.bars;
      const from = Math.min(s.endT - 6 * 3600, bars.length ? bars[bars.length - 1].t : s.endT);
      const res = await loadSeries(s.info, "1m", { basis: s.cell.cc.basis ?? cfg.chart.price_basis ?? "split", ext: extFor(s.info, cfg.chart), after: from, limit: M1_LIMIT });
      if (ses !== s || !res.bars.length) return;
      const tfSec = TF_SEC[s.cell.tf] ?? DAY;
      if (bars.length && res.bars[0].t > bars[bars.length - 1].t + tfSec) return;
      s.m1 = res.bars;
      s.m1More = !!res.moreNewer;
      s.i = firstEndingAfter(s.m1, s.endT);
      paint();
    } catch (e) {
      console.warn("[trade] 1분봉 읽기 실패", e);
    }
  }

  async function moreM1(s) {
    if (!s.m1 || s.loading || s.m1.length - s.i > 600) return;
    // 저장된 1분봉 끝에 왔으면 Binance 종목은 그 뒤 사흘을 더 받아 온다 (옛날 구간에서 시작한 판)
    const pull = !s.m1More && HIS.canBackfill(s.info) && Date.now() > (s.retryAt ?? 0);
    if (!s.m1More && !pull) return;
    s.loading = true;
    try {
      const last = s.m1[s.m1.length - 1].t;
      if (pull) await HIS.ensureMinutes(s.info, last + 60, last + 3 * DAY).catch((e) => console.warn("[trade] 1분봉 더 받기 실패", e));
      if (ses !== s) return;
      const res = await loadSeries(s.info, "1m", { basis: s.cell.cc.basis ?? cfg.chart.price_basis ?? "split", ext: extFor(s.info, cfg.chart), after: last + 1, limit: M1_LIMIT });
      if (ses !== s) return;
      const more = res.bars.filter((b) => b.t > last);
      s.m1 = s.m1.concat(more);
      s.m1More = !!res.moreNewer && more.length > 0;
      if (!more.length) s.retryAt = Date.now() + 15000; // 지금까지 왔거나 받지 못했다 → 잠깐 뒤에 다시
    } catch (e) {
      console.warn("[trade] 1분봉 더 읽기 실패", e);
    } finally {
      s.loading = false;
    }
  }

  /**
   * 리플레이 시각이 저장된 1분봉의 빈 곳에 들어왔다 (사용자 2026-11-01: BTC 옛날 구간에서 대기선이 하나도 체결 안 됨).
   * 옛날 구간은 시작 앞뒤 며칠만 받아 두므로 읽은 1분봉이 "2019-11-16~20 → 바로 2026" 처럼 이어져 있었고,
   * 그 뒤로는 체결을 보지 못했다(뒤에 2026 봉이 많이 남아 "더 받기"도 안 함). → 그 사이를 받아 다시 읽는다
   */
  async function fillHole(s) {
    if (s.loading || Date.now() < (s.retryAt ?? 0)) return;
    s.loading = true;
    const lastT = s.m1[s.i - 1].t;
    try {
      if (HIS.canBackfill(s.info)) await HIS.ensureMinutes(s.info, lastT + 60, Math.max(s.endT + DAY, lastT + 3 * DAY)).catch((e) => console.warn("[trade] 1분봉 빈 곳 받기 실패", e));
      if (ses !== s) return;
      const res = await loadSeries(s.info, "1m", { basis: s.cell.cc.basis ?? cfg.chart.price_basis ?? "split", ext: extFor(s.info, cfg.chart), after: lastT + 1, limit: M1_LIMIT });
      if (ses !== s) return;
      const more = res.bars.filter((b) => b.t > lastT);
      s.m1 = s.m1.slice(0, s.i).concat(more); // 이미 본 봉은 그대로, 그 뒤만 새로
      s.m1More = !!res.moreNewer;
      // 거래소에도 그 사이 봉이 없으면(점검 등) 잠깐 뒤에 다시
      if (!more.length || more[0].t - lastT > HOLE + 60) s.retryAt = Date.now() + 15000;
    } catch (e) {
      console.warn("[trade] 1분봉 빈 곳 읽기 실패", e);
    } finally {
      s.loading = false;
    }
  }

  /** 지난번 뒤로 새로 끝난 봉들 (1분봉, 없으면 칸의 봉) */
  function newBars(endT) {
    const s = ses;
    const out = [];
    if (s.m1) {
      while (s.i < s.m1.length && s.m1[s.i].t + 60 <= endT) out.push(markBreak(s.m1, s.i++, 60, s.info));
      // 빈 곳 안에 들어와 있거나(봉 단위로 지나온 경우), 바로 앞이 빈 곳(리플레이 칸이 받는 동안 제자리)이면 받아서 다시 읽는다
      const inside = s.i > 0 && endT - (s.m1[s.i - 1].t + 60) > HOLE;
      const ahead = s.i > 0 && s.i < s.m1.length && s.m1[s.i].t - endT > HOLE;
      if (s.info.kind === "perp" && (inside || ahead)) fillHole(s);
      else moreM1(s);
    } else {
      const list = s.cell.bars;
      const sec = TF_SEC[s.cell.tf] ?? DAY;
      for (let k = 0; k < list.length; k++) if (list[k].t > s.lastBarT) out.push(markBreak(list, k, sec, s.info));
      if (out.length) s.lastBarT = out[out.length - 1].t;
    }
    return out;
  }

  /**
   * 체결 판단에 넘길 봉 + brk(거래가 끊겼다 다시 시작된 첫 봉, E.isBreak) — 0.16.0 갭 체결, 사용자 결정:
   * 장중 갭이면 익절·지정가는 선 가격, 이런 봉만 시가로. 저장된 봉은 건드리지 않고 복사해서 표시만 붙인다
   */
  function markBreak(list, k, sec, info) {
    return { ...list[k], brk: E.isBreak(list[k - 1], list[k], sec, info.kind === "perp") };
  }

  // ── 매매 ──
  /**
   * 매수·매도: 포지션이 없으면 새로, 같은 방향이면 분할 매수(더 들어가기).
   * qty를 주면 (0.67.0 체결 창 "더 사기") 그 개수를 증거금으로 바꿔(체결가 × 개수 ÷ 지금 배율) 같은 길로 넣는다
   */
  function enter(side, { qty = null } = {}) {
    if (!ses) return toast(book === "live" ? "📡 실시간을 켜야 매매할 수 있어요\n💰 창의 📡 지금 차트로 시작" : "리플레이를 켜야 매매할 수 있어요\n💰 창의 🎲 아무 때나 시작 · 📍 시작점 고르기 (지금 가격으로는 📡 실시간 탭)", 5000);
    if (liveElsewhere()) return;
    if (pos && pos.side !== side) return toast(`${pos.side > 0 ? "롱" : "숏"}을 들고 있어요 · 줄이려면 아래 정리 버튼 (X = 전부)`, 4000);
    if (qty != null && !pos) return toast("들고 있는 포지션이 없어요");
    if (qty != null && !(qty >= 0.001)) return toast("더 살 개수를 넣어 주세요");
    const price = cur();
    if (price == null) return qty != null ? toast("아직 가격을 받는 중이에요 · 잠깐 뒤에 다시 눌러 주세요") : undefined;
    const r = R();
    const lev = pos ? pos.lev : T.lev;
    // 손절까지 거리: 새로 들어가면 처음 손절 위치(%), 더 들어가면 지금 가격에서 손절선까지
    const { margin, capped } = qty != null ? qtyMargin(qty, price) : plannedMargin(lev, slDist(pos, price), { side, price });
    const byQty = qty != null || T.size_mode === "qty";
    if (margin < 1 && !capped && byQty) return toast("개수가 너무 적어요 · 내 돈 $1어치부터 들어갈 수 있어요", 3500);
    if (margin < 1) return toast(pos ? "더 넣을 돈이 없어요 (증거금이 다 묶였어요)" : "잔고가 없어요 · ↺ 계좌 처음부터");
    if (capped && (byQty || T.size_mode === "risk")) toast(byQty ? "주문 가능한 돈이 모자라서 개수를 줄였어요 (레버리지를 올리면 계획대로 들어가요)" : "주문 가능한 돈이 모자라서 수량을 줄였어요 (레버리지를 올리면 계획대로 들어가요)", 4000);
    if (pos) {
      const q = E.add(pos, { price, margin, lev, tick: tick(), r, t: ses.endT });
      if (!q) return toast("주문 금액이 너무 작아요");
      ses.marks.push({ t: ses.endT - 1, kind: "add", side });
      toast(`${side > 0 ? "추가 매수" : "추가 매도"} ${qtyUnit(q)} · 평단 ${px(pos.entry)}${pos.liq ? ` · 청산가 ${px(pos.liq)}` : ""}`, 3000);
    } else {
      pos = E.open({ side, price, margin, lev, t: ses.endT, tick: tick(), r });
      if (!pos) return toast("주문 금액이 너무 작아요");
      Object.assign(pos, freshLines()); // 처음엔 안 보인다 (설정에서 바꿈)
      ses.marks.push({ t: ses.endT - 1, kind: "in", side });
      if (!T.tpsl_on && !capped) toast(`${side > 0 ? "롱" : "숏"} ${qtyUnit(pos.qty)} ${px(pos.entry)}\n익절·손절선은 차트에서 원하는 가격을 오른쪽 클릭해서 꺼내요`, 4000);
    }
    save(); // 리플레이를 멈춘 채 들어가고 바로 앱을 꺼도 남게 (0.68.0: 전에는 다음 봉으로 넘어가야 저장됐다)
    paint();
  }

  function closeNow() {
    if (!pos || !ses) return;
    if (cur() == null) return toast("아직 가격을 받는 중이에요 · 잠깐 뒤에 다시 눌러 주세요");
    exit(E.marketExit(pos, cur(), R()), "close", ses.endT, ses.endT - 1);
  }

  /**
   * 원하는 가격에 미리 진입선 깔기 (기획서 §4-2): 처음엔 현재가에서 pend_pct% 떨어진 곳(롱은 아래, 숏은 위 = 지정가).
   * at을 주면 그 가격에 (0.70.0 차트 오른쪽 클릭). 깔면 "준비 중"이고, 선을 오른쪽 클릭해야 켜진다 (armPend).
   * 켤 때의 자리가 현재가 위인지 아래인지에 따라 지정가 · 돌파로 정해진다.
   * 포지션이 없으면 그 진입의 익절·손절 선도 정해 두되 안 보인다 (오른쪽 클릭으로 꺼냄). 들고 있는 쪽이면 "추가 대기"(지정가 분할 매수)
   */
  function placePending(side, at = null) {
    if (!ses) return toast("리플레이나 📡 실시간을 켜야 선을 깔 수 있어요");
    if (liveElsewhere()) return;
    if (pos && pos.side !== side) return toast(`${pos.side > 0 ? "롱" : "숏"}을 들고 있어서 반대쪽 대기선은 못 깔아요`);
    const c = cur();
    if (c == null) return;
    const r = R();
    const k = tick();
    const price = at != null ? E.roundTick(at, k) : E.startPx(side, c, T.pend_pct, k);
    pend = { side, price, type: E.pendingType(side, price, c), add: !!pos, hold: true, tpOn: !!T.tpsl_on, slOn: !!T.tpsl_on, tpHid: true, slHid: true };
    if (!pos) {
      pend.tp = E.roundTick(price * (1 + side * r.tp), k);
      pend.sl = E.roundTick(price * (1 - side * r.sl), k);
    }
    toast(`${side > 0 ? "롱" : "숏"} 대기선을 준비했어요 · 끌어서 자리를 잡고, 선을 오른쪽 클릭하면 켜져요\n켜지기 전에는 가격이 닿아도 들어가지 않아요`, 4500);
    save(); // 멈춘 채 깔고 · 옮기고 · 취소하고 바로 앱을 꺼도 그대로 남게 (0.68.1, enter와 같은 까닭)
    paint();
  }

  /**
   * 신호로 주문선 놓기 (0.23.0, 사용자: 자동 멈춤에서 바로): 매매 방식 지표 신호의 진입·손절·익절 가격에 대기선을 깐다.
   * 롱·숏은 신호 방향. 깐 뒤에는 보통 대기선과 같다 (끌어서 옮기기·오른쪽 클릭으로 끄기·취소). 수량은 체결 때 지금 설정(금액·손절 기준)대로.
   * 익절·손절선은 내가 직접 고른 계획이라 켠 채로 깐다
   */
  function placePlan(pl) {
    if (!ses) return toast("리플레이나 📡 실시간을 켜야 선을 깔 수 있어요");
    if (liveElsewhere()) return;
    const side = pl.side > 0 ? 1 : -1;
    if (pos) return toast(`${pos.side > 0 ? "롱" : "숏"}을 들고 있어서 새 신호 주문선은 못 깔아요 · 정리한 뒤에 다시 눌러 주세요`, 4000);
    const c = cur();
    if (c == null) return;
    const k = tick();
    const price = E.roundTick(pl.entry, k);
    pend = { side, price, type: E.pendingType(side, price, c), add: false, tpOn: true, slOn: true, sl: E.roundTick(pl.stop, k), tp: pl.tp != null ? E.roundTick(pl.tp, k) : null, tag: pl.tag };
    // 🔁 순환매 세트 (0.61.0): ① 다음 칸(②③) 가격과 익절 거리(0.5 ATR) → ①이 차면 ② 대기선을 이어 깐다 (fillPend)
    if (pl.adds?.length && pl.tpDist > 0) pend.cyc = { adds: pl.adds.map((x) => E.roundTick(x, k)), tpDist: pl.tpDist };
    if (pend.tp == null) {
      // 신호에 익절가가 없으면 보통 대기선처럼 안 보이게 둔다 (오른쪽 클릭으로 꺼냄)
      pend.tp = E.roundTick(price * (1 + side * R().tp), k);
      pend.tpOn = false;
      pend.tpHid = true;
    }
    toast(`${pl.tag} ${side > 0 ? "롱" : "숏"} 주문선을 깔았어요 · 진입 ${px(price)} · 손절 ${px(pend.sl)}${!pend.tpHid ? ` · 익절 ${px(pend.tp)}` : ""}\n선을 끌어 옮기거나 💰 창에서 취소할 수 있어요`, 5000);
    save();
    paint();
  }

  function cancelPending() {
    if (!pend) return;
    // 순환매 이어 깐 대기선을 취소하면 이어 깔기도 멈춘다 (0.61.0)
    if (pend.cycAdd && pos?.cyc) pos.cyc.stop = true;
    pend = null;
    save(); // 안 하면 취소한 대기선이 파일에 남아 앱을 다시 켤 때 살아난다 (📡 실시간은 꺼진 사이에 체결될 수도 있었다)
    paint();
  }

  /** 대기선 체결 → 새 포지션 또는 분할 매수 */
  function fillPend(f, b) {
    const o = pend;
    pend = null;
    save(); // 0.3초 뒤에 쓰므로 아래에서 바뀐 것까지 담긴다
    const r = R();
    if (o.add && !pos) return; // 그사이 포지션이 정리됐다
    const lev = pos ? pos.lev : T.lev;
    const { margin, capped } = plannedMargin(lev, slDist(pos ?? o, o.price), { side: o.side, price: f.price, exact: true });
    if (margin < 1) return say(T.size_mode === "qty" && !capped ? "대기선에 닿았지만 개수가 너무 적어서 취소했어요" : "대기선에 닿았지만 넣을 돈이 없어서 취소했어요", 4000);
    const less = capped && T.size_mode === "qty" ? "\n⚠ 돈이 모자라서 개수를 줄였어요" : "";
    const name = o.type === "limit" ? "지정가" : "돌파";
    if (pos) {
      const q = E.add(pos, { price: f.price, exact: true, maker: f.maker, margin, lev, tick: tick(), r, t: b.t });
      if (!q) return;
      ses.marks.push({ t: b.t, kind: "add", side: pos.side });
      say(`${name} 추가 체결 ${px(f.price)} · ${qtyUnit(q)} · 평단 ${px(pos.entry)}${less}`, 3500);
      // 순환매 (0.61.0): 익절선을 새 평단 + 0.5 ATR로 옮기고, 남은 칸(③)이 있으면 이어 깐다
      if (o.cycAdd && pos.cyc) {
        pos.tp = E.roundTick(pos.entry + pos.side * pos.cyc.tpDist, tick());
        pos.cyc.next = (pos.cyc.next ?? 0) + 1;
        if (cycNext()) say("익절선을 새 평단 쪽으로 옮기고 ③ 대기선을 이어 깔았어요", 4000);
      }
    } else {
      pos = E.open({ side: o.side, price: f.price, exact: true, maker: f.maker, margin, lev, t: b.t, tick: tick(), r, tp: o.tp, sl: o.sl });
      if (!pos) return;
      // 대기선에서 켜 둔 것은 켜진 채로, 안 꺼낸 것은 안 보이는 채로
      for (const k of ["tp", "sl"]) {
        pos[`${k}On`] = !!o[`${k}On`] && !o[`${k}Hid`];
        if (o[`${k}Hid`]) pos[`${k}Hid`] = true;
      }
      if (o.tag) pos.tag = o.tag; // 신호 이름표는 기록에도 남긴다 (exit → tr.tag, 0.61.0)
      ses.marks.push({ t: b.t, kind: "in", side: o.side });
      say(`${name} ${o.side > 0 ? "롱" : "숏"} 체결 ${px(f.price)} · ${qtyUnit(pos.qty)}${less}`, 3500);
      if (o.cyc) {
        pos.cyc = { adds: o.cyc.adds, tpDist: o.cyc.tpDist, next: 0, stop: false };
        if (cycNext()) say("② 대기선을 이어 깔았어요 · 취소하면 이어 깔기도 멈춰요", 4500);
      }
    }
  }

  /** 순환매 이어 깔기 (0.61.0): 들고 있는 포지션의 다음 칸 대기선 (대기선은 한 번에 하나). 깔았으면 true */
  function cycNext() {
    const cy = pos?.cyc;
    if (!cy || cy.stop || pend) return false;
    const price = cy.adds[cy.next];
    if (price == null) return false;
    const c = cur() ?? price;
    pend = { side: pos.side, price, type: E.pendingType(pos.side, price, c), add: true, tpOn: pos.tpOn, slOn: pos.slOn, tag: pos.tag, cycAdd: true };
    return true;
  }

  /** 원하는 양만 정리 (수량. 남는 게 없으면 전부 종료) */
  function closePart(q) {
    if (!pos || !ses) return;
    q = Math.floor(q * 1000) / 1000;
    if (!(q > 0)) return toast("정리할 수량을 넣어 주세요");
    if (q >= pos.qty - 0.0005) return closeNow();
    if (cur() == null) return toast("아직 가격을 받는 중이에요 · 잠깐 뒤에 다시 눌러 주세요");
    const price = E.marketExit(pos, cur(), R());
    const net = takePart(q, price, "close", ses.endT, ses.endT - 1);
    toast(`일부 정리 ${qtyUnit(q)} ${px(price)} · ${usd(net)} · 남은 ${qtyUnit(pos.qty)}`, 3500);
    paint();
  }

  /**
   * 예약 정리 넣기 (0.68.0 체결 창): {be: true | px, pct | qty} → {resv} | {why} (E.makeResv).
   * 가격에 닿으면 그 수량만 시장가로 턴다 (judge). 포지션과 같이 저장되고 포지션이 끝나면 없어진다
   */
  function addResv(o) {
    if (!pos || !ses) return { why: "wait" };
    const g = E.makeResv(pos, o, { price: cur(), tick: tick(), r: R(), beFee: beFee() });
    if (!g.resv) return g;
    pos.resv = [...(pos.resv ?? []), g.resv];
    save();
    const x = g.resv;
    toast(`예약했어요 · ${x.be ? "본전 " : ""}${px(E.resvPx(pos, x, R(), beFee()))}${x.dir < 0 ? "까지 내려오면" : "까지 올라가면"} ${x.pct != null ? `${x.pct}%` : qtyUnit(x.qty)} 털어요`, 3500);
    paint();
    return g;
  }
  /** 추가 예약 넣기 (0.69.0 체결 창): {px, qty} → {add} | {why, max} (E.makeAdd). 닿으면 그 개수를 더 들어간다 (judge → fillMore) */
  function addMore(o) {
    if (!pos || !ses) return { why: "wait" };
    const c = cur();
    const g = E.makeAdd(pos, o, { price: c, tick: tick(), r: R(), room: avail() });
    if (!g.add) return g;
    pos.radd = [...(pos.radd ?? []), g.add];
    save();
    toast(`예약했어요 · ${px(g.add.px)}까지 ${g.add.px > c ? "올라가면" : "내려오면"} ${qtyUnit(g.add.qty)} ${pos.side > 0 ? "롱" : "숏"} 추가`, 3500);
    paint();
    return g;
  }
  function delMore(id) {
    if (!pos?.radd) return;
    pos.radd = pos.radd.filter((x) => x.id !== id);
    save();
    paint();
  }
  function delResv(id) {
    if (!pos?.resv) return;
    pos.resv = pos.resv.filter((x) => x.id !== id);
    save();
    paint();
  }

  /** 다 나가기: 계좌에 반영하고 기록 (markT = 차트에 표시할 시각) */
  function exit(price, why, t, markT) {
    const tr = E.close(pos, { price, why, t, sym: ses.info.id, r: R() });
    acct.cash += tr.last; // 앞서 일부 정리한 몫은 그때 이미 넣었다
    delete tr.last;
    tr.label = ses.info.label;
    tr.tf = ses.cell?.tf ?? ses.tf;
    tr.d = decimals();
    tr.ses = ses.id; // 일지의 연습 판
    tr.sesLabel = ses.label;
    if (ses.live) tr.live = true;
    tr.at = Date.now();
   if (pos.memo) tr.memo = pos.memo; // 들고 있는 동안 적은 메모 (왜 들어갔나)
    if (pos.tag) tr.tag = pos.tag; // 신호 이름표 (순) 롱 진입 …): 📒 일지 이름표 · 거르기 · 순환매 표 '내 기록' (0.61.0)
    acct.trades.unshift(tr);
    if (acct.trades.length > 3000) acct.trades.length = 3000;
    ses.marks.push({ t: markT, kind: "out", side: pos.side, why });
    pos = null;
    if (pend?.add) pend = null; // 추가 대기선은 포지션과 같이 없어진다
    if (!bg) memoIn.value = ""; // 메모 칸은 보이는 프로필 것
    save();
    say(`${WHY[why]} ${px(price)} · ${usd(tr.net)}${tr.lev > 1.001 && tr.roe != null ? ` (증거금 대비 ${signed(tr.roe, 1)}%)` : ` (${signed(tr.pct, 2)}%)`}`, why === "liq" ? 6000 : 3500);
    paint();
  }

  function setLevel(key, raw) {
    const c = cur();
    if (c == null || !Number.isFinite(raw)) return;
    const k = tick();
    if (key === "pend" && pend) {
      // 대기선을 옮기면 같이 깐 익절·손절도 같은 만큼 따라간다 (거리 유지). 현재가 위·아래로 지정가 ↔ 돌파
      const p = E.roundTick(raw, k);
      const d = p - pend.price;
      pend.price = p;
      if (pend.tp != null) pend.tp = E.roundTick(pend.tp + d, k);
      if (pend.sl != null) pend.sl = E.roundTick(pend.sl + d, k);
      pend.type = E.pendingType(pend.side, p, c);
      return paint();
    }
    if ((key === "ptp" || key === "psl") && pend) {
      // 대기선 기준으로 익절은 이익 쪽, 손절은 손해 쪽에만
      const real = key === "ptp" ? "tp" : "sl";
      pend[real] = E.clampLevel(real, raw, pend, pend.price, k);
      return paint();
    }
    if (!pos || !(key in pos)) return;
    pos[key] = E.clampLevel(key, raw, pos, c, k);
    paint();
  }

  // 저장: 300ms 안에 한 번, 파일 하나(trades.json)에 두 프로필을 통째로. 쓸 때 두 프로필의 지금 판(포지션·대기선·멈춘 시각)을
  // 같이 찍어서 잔고·기록·포지션이 늘 같은 순간의 것이 된다 (앱이 언제 꺼져도 두 번 세거나 빠지지 않게)
  let saveTimer = 0;
  let lastFlush = 0;
  const save = () => {
    if (!saveTimer) saveTimer = setTimeout(flush, 300);
  };
  function flush() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    lastFlush = Date.now();
    stash();
    const RB = books.replay;
    const paused = RB.ses ? inBook("replay", pauseSnap) : RB.paused;
    saveFile(FILE, BK.writeBooks({ replay: RB.acct, live: books.live.acct, paused, liveSes: liveSnap() }));
  }
  /** 저장할 실시간 판 */
  function liveSnap() {
    const L = books.live;
    const s = L.ses;
    if (!s) return null;
    return { sym: s.info.id, label: s.info.label, tf: s.tf, d: s.d, id: s.id, sesLabel: s.label, pos: L.pos, pend: L.pend, price: s.price, snap: s.snap, marks: s.marks.slice(-200), at: s.endT };
  }

  // ── 차트 위 선·표시 ──
  /**
   * 익절선 이름표 꼬리 (0.42.0, 사용자 "손익비 표시"): " 손익비 2.0 · 본전 승률 37%".
   * 본전 승률은 수수료·미끄러짐까지 넣은 값 (E.rrRead) — 이보다 자주 이겨야 남는다
   */
  function rrTail(p) {
    const x = E.rrRead(p, R());
    if (!x) return "";
    const need = x.need > 0 && x.need < 1 ? ` · 본전 승률 ${Math.round(x.need * 100)}%` : "";
    return ` 손익비 ${x.rr.toFixed(1)}${need}`;
  }

  function lineList() {
    if (!ses) return [];
    return [...posLines(), ...pendLines()];
  }

  /** 미리 깐 진입선 (+ 포지션이 없으면 그 진입의 익절·손절 선). 이름표 돈은 지금 정한 크기로 들어갔을 때 */
  function pendLines() {
    if (!pend) return [];
    const r = R();
    const o = pend;
    const name = `${o.side > 0 ? "롱" : "숏"}${o.add ? " 추가" : ""} 대기 · ${o.type === "limit" ? "지정가" : "돌파"}`;
    const lev = pos ? pos.lev : T.lev;
    const margin = pendMargin(o);
    const label = o.hold ? `${o.side > 0 ? "롱" : "숏"}${o.add ? " 추가" : ""} 대기 준비 중 · 오른쪽 클릭하면 켜짐` : `${name} · 내 돈 $${num(margin, 0)}${lev > 1.001 ? ` (${levText(lev)})` : ""}`;
    const out = [{ key: "pend", price: o.price, color: o.hold ? OFF_C : o.side > 0 ? upColor() : downColor(), style: o.hold ? 1 : 3, drag: true, toggle: true, text: label }];
    // 대기 익절·손절은 꺼낸 것만 (0.70.0)
    if (!o.add && o.tp != null && !(o.tpHid && o.slHid)) {
      const sim = pendSim(o);
      if (sim && !o.tpHid)
        out.push({ key: "ptp", price: o.tp, color: o.tpOn ? tpColor() : OFF_C, style: o.tpOn ? 3 : 1, drag: true, toggle: true, text: `대기 익절${o.tpOn ? "" : " 꺼짐"} ${usd(E.netAt(sim, o.tp, "tp", r))}${o.tpOn ? rrTail(sim) : rrTail(sim).split(" · ")[0]}` });
      if (sim && !o.slHid)
        out.push({ key: "psl", price: o.sl, color: o.slOn ? SL_C : OFF_C, style: o.slOn ? 3 : 1, drag: true, toggle: true, text: `대기 손절${o.slOn ? "" : " 꺼짐"} ${usd(E.netAt(sim, o.sl * (1 - o.side * r.slip), "sl", r))}` });
    }
    return out;
  }
  /** 대기선이 체결되면 넣을 증거금 · 그때의 포지션 (이름표와 오른쪽 클릭 메뉴의 돈) */
  const pendMargin = (o) => plannedMargin(pos?.lev ?? T.lev, slDist(pos ?? o, o.price), { side: o.side, price: o.price, exact: true }).margin;
  function pendSim(o) {
    const sim = E.open({ side: o.side, price: o.price, exact: true, maker: o.type === "limit", margin: pendMargin(o), lev: pos?.lev ?? T.lev, t: 0, tick: tick(), r: R(), tp: o.tp, sl: o.sl });
    return sim && Object.assign(sim, { tpHid: o.tpHid, slHid: o.slHid });
  }

  /**
   * 차트 빈 곳을 오른쪽 클릭했을 때의 매매 줄 (0.70.0, main.js onCellMenu가 📋 위에 붙인다). 매매하는 칸에서만, 아니면 빈 목록.
   *  포지션 · 대기선이 있으면: 그 가격이 이익 쪽이면 익절선, 손해 쪽이면 손절선 꺼내기(옮기기) + 나와 있는 선 지우기
   *  아무것도 없으면: 그 가격에 롱 · 숏 대기선. 모두 꺼진 채로 나오고, 선을 오른쪽 클릭해야 켜진다
   */
  function menuItems(cell, e) {
    if (ses?.live) bindLiveCell(); // 방금 고른 칸에 같은 종목이 떠 있으면 그 칸으로 (1초마다 하던 것을 바로)
    if (!ses || ses.cell !== cell) return [];
    const raw = lines.priceAt(e);
    const c = cur();
    if (raw == null || c == null) return [];
    const r = R();
    const k = tick();
    const at = E.roundTick(raw, k);
    if (!(at > 0)) return [];
    const onPend = !pos && pend?.tp != null;
    if (!pos && !pend) {
      const way = (side) => (E.pendingType(side, at, c) === "limit" ? "지정가" : "돌파");
      return [
        { label: `▲ 여기에 롱 대기선 · ${px(at)}`, sub: way(1), onclick: () => placePending(1, at) },
        { label: `▼ 여기에 숏 대기선 · ${px(at)}`, sub: way(-1), onclick: () => placePending(-1, at) },
      ];
    }
    const out = [];
    const o = pos ?? (onPend ? pend : null);
    const sim = pos ?? (onPend ? pendSim(pend) : null);
    if (o && sim) {
      const pre = onPend ? "p" : "";
      const ref = onPend ? pend.price : c;
      const kind = E.levelAt(o.side, at, ref);
      const p = E.clampLevel(kind, at, o, ref, k);
      const name = kind === "tp" ? "💵 %익절선" : "🛑 %손절선";
      if (kind === "sl" && E.pastLiq(sim, p)) out.push({ label: "🛑 여기는 손절선을 못 놓아요", sub: `청산 ${px(sim.liq)}이 먼저예요`, disabled: true });
      else {
        const net = kind === "tp" ? E.netAt(sim, p, "tp", r) : E.netAt(sim, p * (1 - o.side * r.slip), "sl", r);
        out.push({ label: `${o[`${kind}Hid`] ? name.replace("%", "여기에 ") + " 꺼내기" : name.replace("%", "") + " 여기로 옮기기"} · ${px(p)}`, sub: usd(net), onclick: () => putLine(pre + kind, p) });
      }
      if (!o.slHid) out.push({ label: "✕ 손절선 지우기", onclick: () => hideLine(`${pre}sl`) });
      if (!o.tpHid) out.push({ label: "✕ 익절선 지우기", onclick: () => hideLine(`${pre}tp`) });
    }
    if (pend) out.push({ label: "✕ 대기선 취소", onclick: () => cancelPending() });
    return out;
  }

  function posLines() {
    if (!pos) return [];
    const r = R();
    const c = cur();
    const mv = (p) => `${signed(((pos.side * (p - pos.entry)) / pos.entry) * 100, 2)}%`;
    const rrTxt = rrTail(pos);
    const rrShort = rrTxt.split(" · ")[0]; // 꺼진 선은 짧게: 본전 승률은 💰 창에 있다 (0.69.0, 사용자: 정신없다)
    const lev = pos.lev > 1.001 ? ` ${levText(pos.lev)}` : "";
    // 가격은 눈금 쪽 꼬리표에 보이므로 이름표에는 "그 가격에 나가면 얼마" (수수료 뺀 돈)와 평단에서 몇 % 떨어졌나.
    // 꺼진 선에도 돈·%·손익비를 다 보여 준다 (0.8.1 사용자 요청: 선이 처음에 꺼진 채로 바뀐 뒤 손익비가 안 보였다)
    const tpMoney = `${usd(E.netAt(pos, pos.tp, "tp", r))} (${mv(pos.tp)})`;
    const slMoney = `${usd(E.netAt(pos, pos.sl * (1 - pos.side * r.slip), "sl", r))} (${mv(pos.sl)})`;
    const out = [
      { key: "entry", price: pos.entry, color: pos.side > 0 ? upColor() : downColor(), style: 0, text: `${pos.side > 0 ? "롱" : "숏"}${lev} 평단 ${usd(openNet())}` },
      // 익절선이 평단에 너무 붙어 수수료가 더 크면(분할 매수 뒤에 잘 생긴다) 노란색으로 알려 준다. 꺼진 선은 회색 점선
      !pos.tpOn
        ? { key: "tp", price: pos.tp, color: OFF_C, style: 1, drag: true, toggle: true, text: `익절 꺼짐 ${tpMoney}${rrShort}` }
        : tpLossNow()
          ? { key: "tp", price: pos.tp, color: WARN_C, style: 2, drag: true, toggle: true, text: `익절 ${usd(E.netAt(pos, pos.tp, "tp", r))} ⚠ 익절해도 손해` }
          : { key: "tp", price: pos.tp, color: tpColor(), style: 2, drag: true, toggle: true, text: `익절 ${tpMoney}${rrTxt}` },
      pos.slOn
        ? { key: "sl", price: pos.sl, color: SL_C, style: 2, drag: true, toggle: true, text: `손절 ${slMoney}` }
        : { key: "sl", price: pos.sl, color: OFF_C, style: 1, drag: true, toggle: true, text: `손절 꺼짐 ${slMoney}` },
    ];
    // 청산가선: 멀리 있으면 그 선 때문에 차트가 납작해지지 않게 눈금 범위에는 가까울 때(3% 안)만 넣는다
    // 예약 정리 (0.68.0): 예약마다 점선 하나. 끌기 없음 (넣고 지우는 것은 체결 창에서). 돈은 체결 창 목록에 있으니 이름표는 짧게
    for (const x of pos.resv ?? []) {
      out.push({ key: `resv${x.id}`, price: E.resvPx(pos, x, r, beFee()), color: RESV_C, style: 2, width: 1, small: true, text: `예약 정리 ${x.be ? "본전 " : ""}${x.pct != null ? `${x.pct}%` : qtyShort(E.resvQty(x, pos.qty))}` });
    }
    // 추가 예약 (0.69.0): 정리 예약과 같은 점선
    for (const x of pos.radd ?? []) out.push({ key: `radd${x.id}`, price: x.px, color: RESV_C, style: 2, width: 1, small: true, text: `예약 추가 ${qtyShort(x.qty)}` });
    // 본전 (흐린 점선, 체결 창이 켜져 있을 때만). 본전 따라감 예약이 있으면 같은 자리라 그 선만 둔다
    if (T.fillbox !== false && !pos.resv?.some((x) => x.be)) out.push({ key: "be", price: E.bePrice(pos, r, beFee()), color: BE_C, style: 1, width: 1, scale: false, axis: false, small: true, text: "본전" });
    for (const k of ["tp", "sl"]) if (pos[`${k}Hid`]) out.splice(out.findIndex((x) => x.key === k), 1); // 안 꺼낸 선 (0.70.0)
    if (pos.liq != null) out.push({ key: "liq", price: pos.liq, color: LIQ_C, style: 1, scale: c != null && Math.abs(pos.liq / c - 1) < 0.03, text: `청산 ${usd(E.netAt(pos, pos.liq * (1 - pos.side * r.slip), "liq", r))} (${mv(pos.liq)})` });
    return out;
  }

  function paintMarkers() {
    const c = ses?.cell;
    if (!c) return;
    const bars = c.bars;
    const out = [];
    for (const m of ses.marks) {
      const i = lastAtOrBefore(bars, m.t);
      if (i < 0) continue;
      const time = c.time(bars[i].t);
      if (m.kind === "in" || m.kind === "add") out.push({ time, position: m.side > 0 ? "belowBar" : "aboveBar", shape: m.side > 0 ? "arrowUp" : "arrowDown", color: m.side > 0 ? upColor() : downColor(), text: m.kind === "add" ? "추가" : m.side > 0 ? "롱" : "숏" });
      else if (m.kind === "part") out.push({ time, position: m.side > 0 ? "aboveBar" : "belowBar", shape: "circle", color: "#c9ced6", text: m.why === "resv" ? "예약" : "일부" });
      else out.push({ time, position: m.side > 0 ? "aboveBar" : "belowBar", shape: "circle", color: m.why === "tp" ? tpColor() : m.why === "sl" ? SL_C : m.why === "liq" ? LIQ_C : "#c9ced6", text: WHY[m.why] });
    }
    c.setTradeMarkers(out);
  }

  // ── 화면 ──
  const field = (o = {}) => h("input.tr-in", { type: "text", inputMode: "decimal", spellcheck: false, autocomplete: "off", ...o });
  const stopKeys = (el) => el.addEventListener("keydown", (e) => {
    e.stopPropagation(); // 숫자를 칠 때 차트 단축키가 먹지 않게
    if (e.key === "Enter") el.blur();
  });
  const row = (label, ...v) => h("div.tr-row", h("span.tr-label", label), ...v);
  const lockEl = h("span.tr-num"); // 추가 예약에 묶인 돈 (있을 때만, 0.69.0)
  const lockRow = row("예약에 묶인 돈", lockEl);

  // 프로필 탭 (0.35.0): 📡 실시간 · ⏪ 리플레이 — 잔고·일지·하던 판이 따로
  const tabLive = h("button.tr-tab", { onclick: () => showBook("live"), "data-tip-text": "📡 지금 가격으로 연습하는 계좌\n앱을 꺼도, 리플레이를 해도, 다른 차트를 봐도 들고 있는 건 그대로 이어져요" });
  const tabReplay = h("button.tr-tab", { onclick: () => showBook("replay"), "data-tip-text": "⏪ 과거 차트를 다시 틀어 놓고 연습하는 계좌\n끝내거나 앱을 끄면 판이 그 자리에서 멈춰 저장돼요 (⏯ 이어하기)" });
  const tabs = h("div.tr-tabs", tabLive, tabReplay);
  const sesText = h("span");
  const liveStopBtn = h("button.tr-mini", { onclick: () => stopLive(), "data-tip-text": "실시간 모의매매 끝내기\n들고 있는 것은 지금 가격으로 정리되고 대기선은 없어져요" }, "■ 끝내기");
  const sesLine = h("div.tr-ses", sesText, " ", liveStopBtn);
  // 0.31.0: 매매하는 칸(없으면 고른 칸)의 선물 차트에 빈 곳이 남아 있으면 경고만 (주문은 막지 않는다)
  const holeWarn = h("div.tr-hole", { hidden: true });
  const chartText = h("div.tr-cov");
  const chartBtns = h("div.tr-btns");
  const covText = h("div.tr-cov");
  const dlProg = h("div.tr-prog");
  const dlBtns = h("div.tr-btns");
  // ⏸ 멈춘 리플레이 판 (⏯ 이어하기 · ■ 정리)
  const pausedCard = h("div.tr-card.tr-paused", { hidden: true });
  const startBox = h(
    "div.tr-start",
    pausedCard,
    h("p.tr-hint", "과거 차트를 다시 틀어 놓고 연습해요. 미래 봉은 가려져 있어요."),
    h("button.primary.tr-go", { onclick: () => replay.startRandom() }, "🎲 아무 때나 시작"),
    h("button.tr-go2", { onclick: () => replay.start() }, "📍 차트에서 시작점 고르기"),
    h("div.tr-data", h("b", "차트 봉 (5분·15분·30분·1시간·4시간)"), chartText, chartBtns, h("b", "과거 1분봉"), covText, dlBtns, dlProg)
  );
  const liveBox = h(
    "div.tr-start",
    h("p.tr-hint", "지금 보고 있는 차트의 실시간 가격으로 연습해요 (진짜 주문 없음). 앱을 꺼도, 리플레이를 해도, 다른 차트를 봐도 들고 있는 것과 대기선은 그대로 이어져요. 다시 켜면 비운 동안의 1분봉으로 익절·손절을 따져요."),
    h("button.primary.tr-go", { onclick: () => startLive(), "data-tip-text": "바이낸스·OKX·하이퍼리퀴드 종목은 24시간, 국내·미국 주식은 장중에만 가격이 움직여요" }, "📡 지금 차트로 시작")
  );
  const acctCap = h("span");

  const cashEl = h("span.tr-num");
  const usedEl = h("span.tr-num");
  const upnlEl = h("span.tr-num");
  const eqEl = h("span.tr-num.tr-big");
  const levSeg = h("span.tr-levs");
  // 원하는 배율을 직접 (사용자 요청 2026-10-30: 소수점 두 자리까지, 예 3.75)
  const levIn = field({ onchange: () => setLev(parseFloat(String(levIn.value).replace(/[^0-9.]/g, ""))), "data-tip-text": "원하는 배율을 직접 넣어요 (소수점 두 자리까지, 예: 3.75)\n1배부터 ⚙ 최대 레버리지까지" });
  stopKeys(levIn);
  const amtIn = field({ onchange: () => setAmount(parseFloat(String(amtIn.value).replace(/[,$]/g, ""))) });
  stopKeys(amtIn);
  const pctBtns = [0.25, 0.5, 1].map((p) => h("button.tr-pct", { onclick: () => setAmount(Math.floor(avail() * p)), "data-tip-text": `주문 가능한 돈의 ${p * 100}%` }, `${p * 100}%`));
  // 개수로 (0.70.0)
  const qtyIn = field({ onchange: () => (setSizeQty(parseFloat(String(qtyIn.value).replace(/,/g, ""))), paint()), "data-tip-text": "들어갈 개수예요 (소수점 셋째 자리까지). 종목마다 따로 기억해요" });
  stopKeys(qtyIn);
  const qtyUnitEl = h("span.tr-label");
  const qtyPctBtns = [0.25, 0.5, 1].map((p) => h("button.tr-pct", { onclick: () => setQtyPart(p), "data-tip-text": `주문 가능한 돈의 ${p * 100}%로 살 수 있는 개수` }, `${p * 100}%`));
  const qtyRow = h("div.tr-amt", h("span.tr-label", "개수"), qtyIn, qtyUnitEl, ...qtyPctBtns);
  const partUnitEl = h("span.tr-label", "주");
  const sizeEl = h("div.tr-size");
  // 수량 정하기: 증거금을 직접 / 손절 기준 (손절에 닿으면 계좌의 몇 %만 잃을지 → 수량이 저절로)
  const modeSeg = h("span.tr-mode");
  const amtRow = h("div.tr-amt", h("span.tr-label", "내 돈 $"), amtIn, ...pctBtns);
  const riskSeg = h("span.tr-levs");
  const riskRow = h("div.tr-amt", h("span.tr-label", "한 번에 잃을 돈"), riskSeg, h("span.tr-label", "(계좌의)"));
  // 미리 선 깔기 (지정가·돌파 대기 주문)
  const pendLongBtn = h("button.tr-part", { onclick: () => placePending(1), "data-tip-text": "원하는 가격에 롱 진입선을 미리 깔아요\n현재가 아래 = 지정가(내려오면 사기), 위 = 돌파(올라가면 사기)\n차트에서 끌어 자리를 잡고, 선을 오른쪽 클릭하면 켜져요\n차트 빈 곳을 오른쪽 클릭하면 그 가격에 바로 깔 수도 있어요" }, "롱 대기선");
  const pendShortBtn = h("button.tr-part", { onclick: () => placePending(-1), "data-tip-text": "원하는 가격에 숏 진입선을 미리 깔아요\n현재가 위 = 지정가(올라오면 팔기), 아래 = 돌파(내려가면 팔기)\n차트에서 끌어 자리를 잡고, 선을 오른쪽 클릭하면 켜져요\n차트 빈 곳을 오른쪽 클릭하면 그 가격에 바로 깔 수도 있어요" }, "숏 대기선");
  const pendCancelBtn = h("button.tr-part", { onclick: () => cancelPending() }, "대기 취소");
  const pendInfo = h("div.tr-size");
  const buyBtn = h("button.tr-buy", { onclick: () => enter(1), "data-tip-text": "지금 가격으로 사기 (B)\n오르면 이익 · 롱을 들고 있으면 더 사기(분할 매수)" }, "매수 (롱)");
  const sellBtn = h("button.tr-sell", { onclick: () => enter(-1), "data-tip-text": "지금 가격으로 팔기 (S)\n내리면 이익 · 숏을 들고 있으면 더 팔기(분할 매도)" }, "매도 (숏)");
  // 원하는 양만 정리: 25·50·75% 버튼은 바로, 수량을 쳐서 [정리]
  const partBtns = [0.25, 0.5, 0.75].map((p) => h("button.tr-part", { onclick: () => pos && closePart(pos.qty * p), "data-tip-text": `들고 있는 수량의 ${p * 100}%를 지금 가격으로 정리` }, `${p * 100}%`));
  const flatBtn = h("button.tr-flat", { onclick: () => closeNow(), "data-tip-text": "남은 것 전부 지금 가격으로 정리 (X)" }, "전부 종료");
  const partIn = field({ placeholder: "수량" });
  stopKeys(partIn);
  partIn.addEventListener("keydown", (e) => e.key === "Enter" && partGo());
  const partGo = () => {
    const q = parseFloat(String(partIn.value).replace(/,/g, ""));
    if (!Number.isFinite(q)) return toast("정리할 수량을 넣어 주세요");
    closePart(q);
    partIn.value = "";
  };
  const partOk = h("button.tr-part", { onclick: () => partGo() }, "정리");
  const sideEl = h("span.tr-num");
  const entryEl = h("span.tr-num");
  const marginEl = h("span.tr-num");
  const liqEl = h("span.tr-num.liq");
  const pnlEl = h("span.tr-num");
  const heldEl = h("span.tr-num");
  const rrEl = h("span.tr-num");
  const needEl = h("span.tr-num"); // 0.42.0 본전 승률 · 손절 손실 중 수수료 몫
  const riskEl = h("span.tr-num");
  // 메모: 들고 있는 동안 "왜 들어갔나"를 적어 두면 거래 기록에 같이 남는다 (일지에서 고칠 수 있다)
  const memoIn = h("input.tr-memo", { type: "text", placeholder: "메모 — 왜 들어갔나 (기록에 남아요)", spellcheck: false, autocomplete: "off", maxLength: 200, oninput: () => pos && (pos.memo = memoIn.value.trim()), onchange: () => pos && save() });
  memoIn.addEventListener("keydown", (e) => {
    e.stopPropagation(); // 글자를 칠 때 B·S·X 매매 단축키·종목 찾기가 먹지 않게
    if (e.key === "Enter") memoIn.blur();
  });
  const tpTog = h("button.tr-tog", { onclick: () => (pos?.tpHid ? putLine("tp") : toggleLine("tp")), "data-tip-text": "익절선 꺼내기 · 켜기 · 끄기 (차트에서 오른쪽 클릭해도 돼요)\n꺼져 있으면 가격이 닿아도 정리되지 않아요" });
  const slTog = h("button.tr-tog", { onclick: () => (pos?.slHid ? putLine("sl") : toggleLine("sl")), "data-tip-text": "손절선 꺼내기 · 켜기 · 끄기 (차트에서 오른쪽 클릭해도 돼요)\n꺼져 있으면 가격이 닿아도 정리되지 않아요" });
  const tpIn = field({ onchange: () => putLine("tp", parseFloat(tpIn.value)) });
  const slIn = field({ onchange: () => putLine("sl", parseFloat(slIn.value)) });
  stopKeys(tpIn);
  stopKeys(slIn);
  const tpWarnEl = h("div.tr-warn", { hidden: true }, "⚠ 지금 익절선은 평단에 너무 가까워서 익절해도 수수료 때문에 손해예요. 익절선을 조금 더 멀리 끌어 주세요.");
  // 거래 기록 (시안 A): 숫자 칸 4개 + 최근 5개 두 줄 카드 + 📒 전체 일지
  const RECENT = 5;
  const tilesBox = h("div");
  const listEl = h("div.tr-list");
  const journalBtn = h("button.tr-journal", { onclick: () => journal.open(), "data-tip-text": "누적 손익 곡선 · 모든 거래 표 · 종목·방향·연습 판별로 걸러 보기" }, "📒 전체 일지 열기");
  let listKey = "";

  const setNum = (key, v) => {
    T[key] = v;
    if (key === "max_lev") {
      T.lev = Math.min(T.lev, v);
      if (pos) pos.liq = E.liqPrice(pos, R()); // 유지증거금이 바뀌면 청산가도
    }
    cfg.save();
    paint();
  };
  const settings = h(
    "details.tr-set",
    h("summary", "⚙ 수수료 · 처음 선 위치 · 최대 레버리지 · 포지션 한 줄 · 체결 창"),
    row("포지션 한 줄 띄우기", onOff(() => T.posbar !== false, (v) => setNum("posbar", v), "켜 두기")),
    h("p.tr-hint", "켬(기본): 포지션이 있으면 차트 맨 위에 종목·배율·수량·지금 가격·평단·본전·청산가·손익이 한 줄로 나와요. 줄 오른쪽 [접기]를 누르면 차트가 원래 크기로 돌아오고, 종목 이름 옆 [열기]로 다시 펴요."),
    row("체결 창 띄우기", onOff(() => T.fillbox !== false, (v) => setNum("fillbox", v), "켜 두기")),
    h("p.tr-hint", "켬(기본): 포지션이 있으면 매매하는 차트 왼쪽 위에 체결 창이 떠요. 손익·평단·본전(수수료 포함)을 보고, 지금 가격으로 더 들어가거나 털고, 가격에 닿으면 일부만 터는 예약을 걸 수 있어요. 줄을 누르면 레버리지·버틴 기록·체결 내역·계산기가 펼쳐져요. 제목줄을 끌어 옮기고, 두 번 누르면 제자리로 가요."),
    row("익절·손절선 처음에", onOff(() => !!T.tpsl_on, (v) => setNum("tpsl_on", v), "켜 두기")),
    h("p.tr-hint", "끔(기본): 들어가도 선이 안 나와요. 차트에서 원하는 가격을 오른쪽 클릭하면 회색 점선으로 나오고(닿아도 정리되지 않아요), 끌어서 자리를 잡은 뒤 선을 오른쪽 클릭하면 켜져요. 켬: 들어가자마자 두 선이 켜진 채로 나와요."),
    row("최대 레버리지", stepper(() => T.max_lev, (v) => setNum("max_lev", v), { step: 1, min: 1, max: 50, fmt: (v) => `${v}배`, parse: parseFloat })),
    h("p.tr-hint", "그 종목의 최대 배율이에요 (trade.xyz 주식: 대형주 20배, 대부분 10배). 청산 기준(유지증거금)이 최대 배율 증거금의 절반이라 20배면 2.5%, 10배면 5%."),
    row("처음 익절", stepper(() => T.tp_pct, (v) => setNum("tp_pct", v), { step: 0.05, min: 0.05, max: 20, fmt: (v) => `${v}%`, parse: parseFloat })),
    row("처음 손절", stepper(() => T.sl_pct, (v) => setNum("sl_pct", v), { step: 0.05, min: 0.05, max: 20, fmt: (v) => `${v}%`, parse: parseFloat })),
    row("시장가 수수료", stepper(() => T.fee_taker, (v) => setNum("fee_taker", v), { step: 0.01, min: 0, max: 1, fmt: (v) => `${v}%`, parse: parseFloat })),
    row("지정가 수수료", stepper(() => T.fee_maker, (v) => setNum("fee_maker", v), { step: 0.01, min: -0.1, max: 1, fmt: (v) => `${v}%`, parse: parseFloat })),
    row("미끄러짐", stepper(() => T.slip, (v) => setNum("slip", v), { step: 0.01, min: 0, max: 1, fmt: (v) => `${v}%`, parse: parseFloat })),
    row("시작 자금", stepper(() => T.start_cash, (v) => setNum("start_cash", v), { step: 1000, min: 100, max: 10000000, fmt: (v) => `$${num(v, 0)}`, parse: parseFloat })),
    h("p.tr-hint", "기본값은 trade.xyz(Hyperliquid 주식 토큰) 수수료를 가정한 값이에요. 미끄러짐 = 시장가로 사고팔 때 불리하게 밀리는 정도. 시작 자금은 '↺ 계좌 처음부터'를 누를 때 들어가요.")
  );

  root.replaceChildren(
    h("div.tr-head", h("b.tr-title", "💰 모의매매"), h("span.tr-sub", "가상 돈 · 진짜 주문 없음"), h("div.grow"), h("button.icon", { onclick: () => toggle(false), "data-tip-text": "모의매매 창 닫기" }, "✕")),
    tabs,
    sesLine,
    holeWarn,
    startBox,
    liveBox,
    h("div.tr-card", h("div.tr-cap", acctCap, " ", h("button.tr-mini", { onclick: () => resetAccount(), "data-tip-text": "이 계좌(지금 탭)의 잔고와 거래 기록만 처음으로\n다른 탭 계좌는 그대로예요" }, "↺ 처음부터")), row("잔고", cashEl), row("묶인 내 돈", usedEl), lockRow, row("평가 손익", upnlEl), row("합계", eqEl)),
    h("div.tr-lev", h("span.tr-label", "레버리지"), levSeg, h("span.tr-levc", levIn, "배")),
    h("div.tr-lev", h("span.tr-label", "수량 정하기"), modeSeg),
    amtRow,
    qtyRow,
    riskRow,
    sizeEl,
    h("div.tr-buysell", buyBtn, sellBtn),
    h("div.tr-close", h("span.tr-label", "미리 깔기"), pendLongBtn, pendShortBtn, pendCancelBtn),
    pendInfo,
    h("div.tr-close", h("span.tr-label", "정리"), ...partBtns, flatBtn),
    h("div.tr-close", h("span.tr-label", "원하는 양"), partIn, partUnitEl, partOk),
    h("div.tr-card", h("div.tr-cap", "포지션"), row("방향 · 수량", sideEl), row("평단", entryEl), row("내 돈 (증거금)", marginEl), row(h("span.liq", "청산가"), liqEl), row("지금 손익", pnlEl), row(h("span.tp", "익절 가격"), h("span.tr-lv", tpIn, tpTog)), tpWarnEl, row(h("span.sl", "손절 가격"), h("span.tr-lv", slIn, slTog)), row("손절에 닿으면", riskEl), row(h("span", { "data-tip-text": "익절까지 거리 ÷ 손절까지 거리\n'수수료 빼면' = 익절에서 남는 돈 ÷ 손절에서 잃는 돈 (수수료·미끄러짐까지)" }, "손익비"), rrEl), row(h("span", { "data-tip-text": "이 익절·손절이면 몇 % 넘게 이겨야 본전인지\n= 손절에서 잃는 돈 ÷ (익절에서 남는 돈 + 손절에서 잃는 돈), 수수료·미끄러짐까지 넣은 값\n예: 손익비 2면 약 33% · 1이면 50% · 0.2면 83%\n'수수료 몫' = 손절에서 잃는 돈 중 수수료·미끄러짐\n손절이 좁으면 이 몫이 커져서 본전 승률이 올라가요" }, "본전 승률"), needEl), row("들고 있은 시간", heldEl), memoIn),
    h("p.tr-hint", h("b.tp", "익절선"), "과 ", h("b.sl", "손절선"), "은 차트에서 ", h("b", "원하는 가격을 오른쪽 클릭"), "해서 꺼내요 (회색 점선 = 꺼짐). ", h("b", "선이나 이름표를 마우스로 잡고 위아래로 끌어"), " 자리를 잡고, ", h("b", "선을 오른쪽 클릭"), "하면 켜져요 (켜진 선만 닿으면 정리돼요). 위 칸에 숫자를 넣어도 돼요. 들고 있는 쪽 버튼을 한 번 더 누르면 ", h("b", "분할 매수"), "(평단이 바뀌어요). ", h("b", "미리 깔기"), "는 원하는 가격에 진입선을 그어 두면 가격이 닿을 때 들어가요 (점선, 끌어서 옮김). 레버리지를 쓰면 ", h("b.liq", "청산가선"), "(자홍색)이 생기고, 가격이 닿으면 강제로 정리돼 증거금의 큰 부분을 잃어요 (20배면 약 절반, 10배면 약 ¾). 단축키: B 매수 · S 매도 · X 전부 종료 · Space 재생 · → 한 칸"),
    h("div.tr-card", h("div.tr-cap", "거래 기록"), tilesBox, listEl, journalBtn),
    settings,
    h("p.tr-hint", "체결 규칙: 그 종목 1분봉으로 판단 · 한 봉에서 익절·손절이 둘 다 닿으면 손절 먼저 · 익절(지정가)은 한 틱 넘게 지나가야 · 시가가 선을 건너뛰면 시가로 · 시장가는 미끄러짐 + 시장가 수수료 · 청산은 격리 증거금 기준 (Hyperliquid 방식)")
  );

  /** 배율 정하기: 버튼 또는 직접 입력 (소수점 두 자리로 반올림, 1배 ~ 최대 레버리지) */
  function setLev(v) {
    if (pos) {
      toast("포지션을 들고 있는 동안에는 배율을 못 바꿔요");
      return paint();
    }
    if (!Number.isFinite(v)) return paint();
    v = Math.round(v * 100) / 100;
    if (v < 1) {
      toast("레버리지는 1배부터예요");
      v = 1;
    } else if (v > T.max_lev) {
      toast(`최대 레버리지가 ${T.max_lev}배라서 ${T.max_lev}배로 했어요 · 더 높이려면 아래 ⚙에서 최대 레버리지를 올리세요`, 5000);
      v = T.max_lev;
    }
    T.lev = v;
    cfg.save();
    paint();
  }

  function setMode(k, v) {
    T[k] = v;
    cfg.save();
    paint();
  }

  function setAmount(v) {
    if (!Number.isFinite(v) || v <= 0) return paint();
    T.amount = Math.round(v);
    cfg.save();
    paint();
  }

  async function resetAccount() {
    const name = book === "live" ? "📡 실시간" : "⏪ 리플레이";
    const paused = book === "replay" && books.replay.paused;
    if (!(await confirmBox(`${name} 계좌를 처음부터 할까요?`, `잔고가 $${num(T.start_cash, 0)}로 돌아가고 거래 기록 ${acct.trades.length}개가 지워져요.${paused ? " 멈춘 리플레이 판도 지워져요." : ""} 다른 탭 계좌는 그대로예요.`, { ok: "처음부터", danger: true }))) return;
    pos = null;
    if (ses) ses.marks = [];
    if (book === "replay") books.replay.paused = null;
    acct = { start: T.start_cash, cash: T.start_cash, trades: [] };
    listKey = "";
    save();
    paint();
    journal.render();
  }

  /**
   * 보이는 프로필 바꾸기 (탭). 📡로 가면 돌던 리플레이는 멈춰서 저장된다 (리플레이가 돌면 늘 ⏪가 보인다).
   * fromReplay = 리플레이가 막 시작돼서 ⏪로 오는 길 (onBegin)
   */
  function showBook(name, fromReplay = false) {
    if (name === book) return paint();
    if (name === "live" && replay.active) replay.stop(); // → onStop: 판을 멈춰 저장
    stash();
    try {
      ses?.cell?.setTradeMarkers([]);
    } catch {}
    lines.detach();
    loadBook(name);
    T.profile = name;
    cfg.save();
    if (ses?.live) bindLiveCell(true);
    else if (ses?.cell) lines.attach(ses.cell);
    listKey = "";
    if (!fromReplay) paint();
    paintData();
  }

  /** 탭 글자: 📡 들고 있으면 ● 방향·평가 손익 · ⏪ 도는 판 ▶ / 멈춘 판에 걸린 것 ⏸ */
  function paintTabs() {
    if (bg) return;
    const L = bookOf("live");
    const RB = bookOf("replay");
    tabLive.classList.toggle("on", book === "live");
    tabReplay.classList.toggle("on", book === "replay");
    // 이름은 크게, 상태는 그 아래 작게 (창 폭 360px에 한 줄로는 넘친다)
    let ls = "";
    if (L.pos) {
      const u = inBook("live", openNet);
      ls = `● ${L.pos.side > 0 ? "롱" : "숏"} ${usd(u)}`;
      tabLive.dataset.pnl = u > 0 ? "up" : u < 0 ? "down" : "";
    } else {
      ls = L.ses ? (L.pend ? "● 대기선" : `● ${L.ses.info.label.replace(/ 24h$/, "")}`) : "";
      tabLive.dataset.pnl = "";
    }
    const P = RB.paused;
    const rs = RB.ses ? "▶ 하는 중" : P && (P.pos || P.pend) ? "⏸ 멈춘 판" : P ? "⏸" : "";
    const key = `${book}|${ls}|${rs}`;
    if (tabs.dataset.k === key) return;
    tabs.dataset.k = key;
    tabLive.replaceChildren(h("span.tr-tabname", "📡 실시간"), h("small.tr-tabsub", ls));
    tabReplay.replaceChildren(h("span.tr-tabname", "⏪ 리플레이"), h("small.tr-tabsub", rs));
  }

  /** ⏸ 멈춘 리플레이 판 카드 (바뀔 때만 다시 만든다) */
  let pausedKey = "";
  function paintPaused() {
    const p = book === "replay" && !ses ? books.replay.paused : null;
    pausedCard.hidden = !p;
    const key = p ? `${p.at}|${p.pos?.qty ?? 0}|${!!p.pend}|${T.slip}|${T.fee_taker}` : "";
    if (key === pausedKey) return;
    pausedKey = key;
    if (!p) return pausedCard.replaceChildren();
    const d = new Date(p.endT * 1000);
    const p2 = (n) => String(n).padStart(2, "0");
    const when = isDailyTf(p.tf) ? `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}` : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    let held = "들고 있는 것 없음";
    let heldCls = "";
    if (p.pos) {
      const r = R();
      const u = E.netAt(p.pos, E.marketExit(p.pos, p.price ?? p.pos.entry, r), "close", r);
      held = `${p.pos.side > 0 ? "롱" : "숏"} ${levText(p.pos.lev)} · ${qtyNum(p.pos.qty)} ${nameOf(describe(p.sym)).unit} · 평가 ${usd(u)}${p.pend ? " · 대기선 있음" : ""}`;
      heldCls = cls(u);
    } else if (p.pend) held = `${p.pend.side > 0 ? "롱" : "숏"} 대기선 ${num(p.pend.price, p.d ?? 2)}`;
    pausedCard.replaceChildren(
      h("div.tr-cap", "⏸ 멈춘 판"),
      h("div.tr-row", h("span.tr-label", "판"), h("span.tr-num", p.sesLabel ?? p.label)),
      h("div.tr-row", h("span.tr-label", "멈춘 시각"), h("span.tr-num", `${when} (${TF_NAME[p.tf] ?? p.tf}봉)`)),
      h("div.tr-row", h("span.tr-label", "포지션"), h(`span.tr-num${heldCls ? `.${heldCls}` : ""}`, held)),
      h("div.tr-btns", h("button.primary", { onclick: () => resumePaused(), "data-tip-text": "그 종목·그 봉·그 시각으로 가서 들고 있던 것과 대기선을 그대로 되살려요" }, "⏯ 이어하기"), h("button", { onclick: () => discardPaused(), "data-tip-text": p.pos ? "멈춘 시각 가격으로 정리해서 일지에 남겨요" : "멈춘 판을 지워요" }, p.pos ? "■ 정리" : "지우기")),
      h("p.tr-hint", "새로 시작(🎲·📍)하면 이 판은 멈춘 시각 가격으로 정리돼요.")
    );
  }

  function paint() {
    if (bg) return; // 뒤에서 📡 실시간을 계산하는 중 (보이는 건 다른 프로필)
    if (ses) {
      paintMarkers();
      lines.refresh();
    }
    posbar.paint();
    fillbox.paint(); // 💰 창이 닫혀 있어도 (차트를 넓게 쓰면서 매매)
    if (!isOpen) return;
    paintTabs();
    paintPaused();
    acctCap.textContent = book === "live" ? "계좌 · 📡 실시간" : "계좌 · ⏪ 리플레이";
    const c = cur();
    const u = openNet();
    const nh = (ses?.cell ?? grid.current)?.holes ?? 0;
    holeWarn.hidden = !nh;
    holeWarn.textContent = nh ? `⚠ 이 차트에 빈 곳(노란 띠)이 ${nh}군데 있어요 · 이평선·지표가 틀릴 수 있어요 (주문은 그대로 돼요)` : "";
    startBox.hidden = book !== "replay" || !!ses;
    liveBox.hidden = book !== "live" || !!ses;
    sesLine.hidden = !ses;
    liveStopBtn.hidden = !ses?.live;
    if (ses?.live) {
      // 가격이 한참 안 움직이면 알려 준다 (장이 닫혔거나 실시간 시세가 없는 종목)
      const still = Math.round((Date.now() - ses.movedAt) / 1000);
      const away = !ses.cell ? ` · 차트에 ${ses.info.label.replace(/ 24h$/, "")}을(를) 띄우면 선이 보여요` : "";
      sesText.textContent = `📡 ${ses.info.label} 실시간${c != null ? ` · 현재가 ${px(c)}` : " · 가격 기다리는 중"}${still >= 60 ? ` · ${still >= 120 ? `${Math.floor(still / 60)}분` : `${still}초`}째 가격 그대로 (장이 닫혔거나 실시간 시세가 없어요)` : ""}${away}`;
    } else if (ses) sesText.textContent = `▶ ${ses.info.label} · ${TF_NAME[ses.cell.tf]}봉 리플레이 중${ses.m1 ? "" : " (1분봉 없음 → 봉으로 체결)"}${c != null ? ` · 현재가 ${px(c)}` : ""}`;
    cashEl.textContent = `$${num(acct.cash, 2)}`;
    usedEl.textContent = pos ? `$${num(pos.margin, 2)} (주문 가능 $${num(Math.max(0, avail()), 0)})` : "—";
    const lock = E.lockedOf(pos, R());
    lockRow.style.display = lock ? "" : "none";
    lockEl.textContent = `$${num(lock, 2)}`;
    upnlEl.textContent = pos ? usd(u) : "—";
    upnlEl.className = `tr-num ${cls(u)}`;
    const eq = acct.cash + u;
    eqEl.textContent = `$${num(eq, 2)} (${signed((eq / acct.start - 1) * 100, 2)}%)`;
    eqEl.className = `tr-num tr-big ${cls(eq - acct.start)}`;
    // 레버리지: 포지션을 들고 있으면 그 배율로 고정 (최대 레버리지보다 큰 것은 못 고름)
    const levNow = Number((pos ? pos.lev : T.lev).toFixed(2));
    levIn.disabled = !!pos;
    if (document.activeElement !== levIn) levIn.value = String(levNow);
    const levKey = `${levNow}|${T.max_lev}|${!!pos}`;
    if (levSeg.dataset.k !== levKey) {
      // 바뀔 때만 다시 만든다 (재생 중 매 칸마다 만들면 누르는 사이에 버튼이 바뀌어 안 눌린다)
      levSeg.dataset.k = levKey;
      levSeg.replaceChildren(...LEVS.filter((v) => v <= T.max_lev).map((v) => h(`button.tr-levb${v === levNow ? ".on" : ""}`, { onclick: () => setLev(v), disabled: !!pos && v !== levNow }, `${v}배`)));
    }
    if (document.activeElement !== amtIn) amtIn.value = num(T.amount, 0);
    const lev = pos ? pos.lev : T.lev;
    // 수량 정하기 (바뀔 때만 버튼을 다시 만든다)
    const modeKey = `${T.size_mode}|${T.risk_pct}`;
    if (modeSeg.dataset.k !== modeKey) {
      modeSeg.dataset.k = modeKey;
      modeSeg.replaceChildren(
        h(`button.tr-levb${T.size_mode !== "risk" && T.size_mode !== "qty" ? ".on" : ""}`, { onclick: () => setMode("size_mode", "amount"), "data-tip-text": "넣을 내 돈(증거금)을 직접 정해요" }, "내 돈으로"),
        h(`button.tr-levb${T.size_mode === "qty" ? ".on" : ""}`, { onclick: () => setMode("size_mode", "qty"), "data-tip-text": "들어갈 개수를 직접 정해요 (예: 10 ETH)\n종목마다 따로 기억해요" }, "개수로"),
        h(`button.tr-levb${T.size_mode === "risk" ? ".on" : ""}`, { onclick: () => setMode("size_mode", "risk"), "data-tip-text": "손절에 닿으면 계좌의 몇 %만 잃을지 정하면 수량이 저절로 정해져요\n손절이 가까우면 크게, 멀면 작게 들어가요" }, "손절 기준")
      );
      riskSeg.replaceChildren(...[0.5, 1, 2, 3].map((v) => h(`button.tr-levb${v === T.risk_pct ? ".on" : ""}`, { onclick: () => setMode("risk_pct", v) }, `${v}%`)));
    }
    amtRow.hidden = T.size_mode === "risk" || T.size_mode === "qty";
    qtyRow.hidden = T.size_mode !== "qty";
    riskRow.hidden = T.size_mode !== "risk";
    const unit = nameOf(sizeInfo()).unit;
    const sc = sizePrice();
    partUnitEl.textContent = unit;
    if (T.size_mode === "qty") {
      const q = sizeQty();
      qtyUnitEl.textContent = unit;
      if (document.activeElement !== qtyIn) qtyIn.value = q ? qtyNum(q) : "";
      const pm = plannedMargin(lev, 0, { side: pos?.side ?? 1, price: sc });
      sizeEl.textContent = !q || !(sc > 0) ? "가격을 받으면 드는 돈이 나와요" : `${qtyNum(q)} ${unit} = ${moneyText(q, sc, lev).join(" · ")}${pm.capped ? " · ⚠ 돈이 모자라 줄어요 (레버리지를 올리면 계획대로)" : ""}`;
    } else if (T.size_mode === "risk") {
      // 새로 들어갈 때: 처음 손절 위치(%) 기준. 들고 있으면: 지금 가격에서 손절선까지 (분할 매수할 때)
      const r = R();
      const dist = c != null ? slDist(pos, c) : r.sl;
      const pm = plannedMargin(lev, dist);
      sizeEl.textContent = `손절(${signed(-dist * 100, 2)}%)에 닿으면 −$${num(pm.risk, 2)} (계좌의 ${T.risk_pct}%) → 포지션 $${num(pm.margin * lev, 0)} · 증거금 $${num(pm.margin, 0)} (${levText(lev)})${pm.capped ? " · ⚠ 돈이 모자라 줄어요 (레버리지를 올리면 계획대로)" : ""}`;
    } else sizeEl.textContent = `내 돈 $${num(T.amount, 0)} × ${levText(lev)} = 포지션 크기 $${num(T.amount * lev, 0)}${sc > 0 ? ` · 약 ${num((T.amount * lev) / sc, 3)} ${unit}` : ""}`;
    // 미리 깔기
    pendLongBtn.disabled = !ses || (pos && pos.side < 0);
    pendShortBtn.disabled = !ses || (pos && pos.side > 0);
    pendCancelBtn.disabled = !pend;
    pendInfo.hidden = !pend;
    if (pend?.hold) pendInfo.textContent = "준비 중이에요 · 차트의 회색 선을 끌어 자리를 잡고, 선을 오른쪽 클릭하면 켜져요";
    else if (pend && c != null) pendInfo.textContent = `${pend.side > 0 ? "롱" : "숏"}${pend.add ? " 추가" : ""} 대기 ${px(pend.price)} (현재가 ${signed((pend.price / c - 1) * 100, 2)}%) · ${pend.type === "limit" ? "지정가: 가격이 선을 넘어오면 들어가요 (지정가 수수료)" : "돌파: 가격이 선에 닿으면 시장가로 들어가요"}`;
    // 들고 있는 쪽 버튼 = 분할 매수, 반대쪽은 막는다 (줄이기는 정리 버튼으로)
    buyBtn.textContent = pos?.side > 0 ? "추가 매수 (롱)" : "매수 (롱)";
    sellBtn.textContent = pos?.side < 0 ? "추가 매도 (숏)" : "매도 (숏)";
    buyBtn.disabled = pos?.side < 0;
    sellBtn.disabled = pos?.side > 0;
    for (const b of [...partBtns, flatBtn, partOk]) b.disabled = !pos;
    partIn.disabled = !pos;
    partIn.placeholder = pos ? `최대 ${pos.qty}` : "수량";
    sideEl.textContent = pos ? `${pos.side > 0 ? "롱" : "숏"} ${levText(pos.lev)} · ${qtyUnit(pos.qty)}${pos.adds ? ` (추가 ${pos.adds}번)` : ""}` : "없음";
    sideEl.className = `tr-num ${pos ? (pos.side > 0 ? "up" : "down") : ""}`;
    entryEl.textContent = pos ? px(pos.entry) : "—";
    marginEl.textContent = pos ? `$${num(pos.margin, 2)}` : "—";
    liqEl.textContent = pos ? (pos.liq != null && c != null ? `${px(pos.liq)} (${signed((pos.liq / c - 1) * 100, 1)}%)` : "없음 (1배 롱)") : "—";
    // 지금 손익: 돈 + 증거금 대비 % (레버리지를 쓰면 이 %가 크게 움직인다)
    pnlEl.textContent = pos && c != null ? `${usd(u)} (${signed((u / pos.margin) * 100, 2)}%)` : "—";
    pnlEl.className = `tr-num ${cls(u)}`;
    // 손익비 (가격 거리) + 수수료 뺀 손익비 · 본전 승률 · 손절 손실 중 수수료 몫 (0.42.0)
    const rx = pos ? E.rrRead(pos, R()) : null;
    rrEl.textContent = rx ? `${rx.rr.toFixed(2)}${rx.net != null && rx.need > 0 && rx.need < 1 ? ` · 수수료 빼면 ${rx.net.toFixed(2)}` : ""}` : "—";
    needEl.textContent = !rx ? "—" : rx.need <= 0 ? "손절해도 이익이에요" : rx.need >= 1 ? "익절해도 손해예요 (수수료)" : `${Math.round(rx.need * 100)}% · 수수료 몫 ${Math.round(rx.cost * 100)}%`;
    needEl.style.color = rx && rx.need >= 1 ? WARN_C : "";
    // 손절에 닿으면 잃는 돈 (계좌 대비 %) — 손절선을 끌면 바로 바뀐다
    if (pos?.slHid) {
      riskEl.textContent = "손절선 없음";
      riskEl.className = "tr-num";
    } else if (pos) {
      const r = R();
      const lossAtSl = E.netAt(pos, pos.sl * (1 - pos.side * r.slip), "sl", r);
      riskEl.textContent = `${usd(lossAtSl)} (계좌의 ${signed((lossAtSl / acct.cash) * 100, 2)}%)${pos.slOn ? "" : " · 손절 꺼짐"}`;
      riskEl.className = `tr-num ${cls(lossAtSl)}`;
    } else riskEl.textContent = "—";
    for (const [b, k] of [[tpTog, "tpOn"], [slTog, "slOn"]]) {
      b.disabled = !pos;
      b.textContent = pos?.[k] ? "켜짐" : pos?.[k.replace("On", "Hid")] ? "꺼내기" : "꺼짐";
      b.classList.toggle("on", !!pos?.[k]);
    }
    memoIn.disabled = !pos;
    if (document.activeElement !== memoIn) memoIn.value = pos?.memo ?? "";
    heldEl.textContent = pos && ses ? duration(Math.max(0, ses.endT - pos.t)) : "—";
    for (const [el, key] of [[tpIn, "tp"], [slIn, "sl"]]) {
      el.disabled = !pos;
      const hid = !!pos?.[`${key}Hid`];
      el.placeholder = hid ? "없음" : "";
      if (document.activeElement !== el) el.value = pos && !hid ? px(pos[key]).replace(/,/g, "") : "";
    }
    tpWarnEl.hidden = !tpLossNow();
    // 거래 기록은 거래가 바뀔 때만 다시 그린다 (재생 중 매 칸마다 그리면 누르는 사이에 바뀐다)
    const key = `${acct.trades.length}|${acct.trades[0]?.at ?? acct.trades[0]?.t1 ?? ""}`;
    if (key !== listKey) {
      listKey = key;
      tilesBox.replaceChildren(statTiles(acct.trades));
      listEl.replaceChildren(...(acct.trades.length ? acct.trades.slice(0, RECENT).map((tr) => tradeRow(tr, { onclick: () => review(tr) })) : [h("p.tr-hint", "아직 거래가 없어요")]));
      journalBtn.textContent = `📒 전체 일지 열기 (${acct.trades.length}번)`;
      journal.render();
    }
  }

  /**
   * 복기: 그 거래의 종목·봉으로 가서 들어간 날짜로 이동하고, 들어간 곳(화살표)·나온 곳(점)을 표시한다.
   * 리플레이 중이면 판을 멈춰 저장하고 간다
   */
  async function review(tr) {
    // 0.35.0: 리플레이 판은 멈춰서 저장되고(⏯ 이어하기), 📡 실시간 판은 칸과 상관없이 계속 간다 → 들고 있어도 복기할 수 있다
    if (replay.active) replay.stop();
    journal.close();
    if (grid.current?.cc.symbol !== tr.sym) grid.setSymbol(tr.sym);
    const c = grid.current;
    if (!c) return;
    const tf = tr.tf && c.info.tfs.includes(tr.tf) ? tr.tf : c.tf;
    const [date, time] = whenText(tr, tr.t0).split(" ");
    const r = await c.goToDate(date, time, tf, "local");
    if (!r?.ok || grid.current !== c) return toast("그 날짜의 봉을 읽지 못했어요");
    const bars = c.bars;
    const i0 = lastAtOrBefore(bars, tr.t0);
    const i1 = lastAtOrBefore(bars, tr.t1 - 1);
    const mk = [];
    if (i0 >= 0) mk.push({ time: c.time(bars[i0].t), position: tr.side > 0 ? "belowBar" : "aboveBar", shape: tr.side > 0 ? "arrowUp" : "arrowDown", color: tr.side > 0 ? upColor() : downColor(), text: `${tr.side > 0 ? "롱" : "숏"} ${px2(tr.entry, tr.d)}` });
    if (i1 >= 0) mk.push({ time: c.time(bars[i1].t), position: tr.side > 0 ? "aboveBar" : "belowBar", shape: "circle", color: tr.why === "tp" ? tpColor() : tr.why === "sl" ? SL_C : tr.why === "liq" ? LIQ_C : "#c9ced6", text: `${WHY[tr.why] ?? tr.why} ${usd(tr.net)}` });
    c.setTradeMarkers(mk);
    reviewCell = c;
    toast(`복기: ${tr.label ?? tr.sym} ${date} · 화살표 = 들어간 곳, 점 = 나온 곳\n여기서 🎲 대신 📍로 이 근처부터 다시 연습할 수도 있어요`, 7000);
  }
  const px2 = (v, d = 2) => num(v, d);

  /** 지금 칸 종목의 차트 봉·1분봉이 얼마나 있나 + 받기 버튼 */
  async function paintData() {
    if (!isOpen) return;
    if (!ses) paint();
    const c = grid.current;
    const info = c?.cc.symbol ? c.info : null;
    if (!info) {
      chartText.textContent = "종목을 먼저 고르세요";
      chartBtns.replaceChildren();
      covText.textContent = "";
      dlBtns.replaceChildren();
      return;
    }
    const [ch, cov] = await Promise.all([HIS.chartCoverage(info).catch(() => null), HIS.coverage(info).catch(() => null)]);
    chartText.textContent = !ch ? "" : ch.first == null ? "5분봉: 아직 없어요" : `5분봉 ${ymd(ch.first)}부터 (${spanText(ch.years)}${ch.all ? (ch.src === "toss" ? " · 토스에 있는 만큼 전부" : ch.src === "kis" ? (HIS.canToss(info) ? " · 한투·토스에 있는 만큼 전부" : " · 한투에 있는 만큼 전부 (약 1년)") : " · 상장일부터 전부") : ""})`;
    covText.textContent = cov ? `${info.label}: ${ymd(cov.first)} ~ ${ymd(cov.last)} (${Math.floor(cov.days)}일${cov.all ? (info.kind === "kr" ? " · 받을 수 있는 만큼 전부" : " · 상장일부터 전부") : ""})` : `${info.label}: 아직 없어요`;
    if (dl) return;
    if (dlProg.dataset.sym !== info.id) dlProg.textContent = ""; // 다른 종목의 "다 받았어요"는 지운다
    paintChart(info, ch);
    // 국내 주식 + 한투 (0.57.0): 위 "차트 봉 받기"가 한투 1분봉(약 1년, 프리·애프터 포함)부터 받고, 더 옛날은 토스로
    if (ch?.src === "kis") {
      dlBtns.replaceChildren(h("span.tr-hint", `위 차트 봉을 받으면 1분봉도 같이 받아요 (한투 약 1년${HIS.canToss(info) ? " · 그보다 옛날은 토스, 약 4년 전까지" : ""}).`));
      return;
    }
    // 국내 주식 + 토스: 위 "차트 봉 받기"가 토스 1분봉으로 1분·5분·1시간봉을 같이 받는다
    if (HIS.canToss(info)) {
      dlBtns.replaceChildren(h("span.tr-hint", "위 차트 봉을 받으면 1분봉도 같이 받아요 (토스, 약 4년 전까지)."));
      return;
    }
    if (info.kind === "kr") {
      dlBtns.replaceChildren(h("span.tr-hint", "지금은 야후 1분봉 30일치뿐이에요. ⚙ 설정 → 데이터에 한투 키를 넣으면 약 1년치(프리·애프터 포함), 토스 키를 넣으면 약 4년치를 받을 수 있어요."));
      return;
    }
    if (!HIS.canBackfill(info)) {
      dlBtns.replaceChildren(h("span.tr-hint", info.kind === "perp" ? "Hyperliquid는 최근 3.5일치만 줘요. Binance·OKX 종목은 상장일부터 받을 수 있어요." : "원본 앱과 같은 방법으로 받아요 (미국 주식 1분봉은 알파카 키 → 최근 12개월)."));
      return;
    }
    const btn = (label, days, tip) => h("button", { onclick: () => download(info, { days }), "data-tip-text": tip }, label);
    // OKX는 한 번에 100봉씩이라 바이낸스(1,000봉)보다 오래 걸린다 (한도의 절반, 1초 5번 → 1분봉 하루치 약 3초)
    if (info.daily === "okx")
      return dlBtns.replaceChildren(btn("30일 받기", 30, "최근 30일 1분봉 (OKX는 약 2분)"), btn("90일", 90, "최근 90일 1분봉 (OKX는 약 6분)"), btn("상장일부터", null, "상장일부터 전부 (OKX 주식 선물은 15분쯤, BTC처럼 오래된 코인은 몇 시간)\n리플레이는 필요한 1분봉을 알아서 받아서 꼭 받을 필요는 없어요"));
    dlBtns.replaceChildren(btn("30일 받기", 30, "최근 30일 1분봉 (약 15초)"), btn("90일", 90, "최근 90일 1분봉 (약 40초)"), btn("상장일부터", null, "상장일부터 전부 (최근 상장 종목 1~2분, BTC처럼 오래된 종목은 15분쯤·200MB 넘게)\n리플레이는 필요한 1분봉을 알아서 받아서 꼭 받을 필요는 없어요"));
  }

  const spanText = (years) => (years < 1 ? `${Math.max(1, Math.round(years * 365))}일` : `약 ${years.toFixed(1)}년`);

  /** 차트 봉 2년씩 받기 버튼 (사용자 요청 2026-10-30: 뒤로 당기고 당기는 대신 한 번에 2년치, 또 누르면 2년 더) */
  function paintChart(info, ch) {
    if (!ch) {
      const why =
        info.intraday === "alpaca"
          ? "미국 주식 5분봉은 알파카 키가 있으면 2016년부터 저절로 받아요 (15분·1시간·4시간봉은 5분봉으로 그려요)."
          : info.kind === "kr"
            ? "야후는 5분봉 60일·1시간봉 2년까지만 줘요. ⚙ 설정 → 데이터에 토스 키를 넣으면 2년씩 더 받을 수 있어요."
            : info.kind === "perp"
              ? "Hyperliquid는 봉마다 최근 5,000개뿐이에요. Binance·OKX 종목은 2년씩 받을 수 있어요."
              : "이 종목은 무료 데이터(야후)가 주는 만큼만 있어요 (5분봉 60일·1시간봉 2년).";
      return chartBtns.replaceChildren(h("span.tr-hint", why));
    }
    if (ch.all) return chartBtns.replaceChildren(h("span.tr-hint", "더 옛날 봉은 없어요."));
    // 한투 (0.57.0): 한투 1년치를 먼저 → 다 받은 뒤에는 토스로 2년씩 (토스 키가 있으면)
    if (ch.src === "kis" && !ch.kisDone) return chartBtns.replaceChildren(h("button", { onclick: () => download(info, { src: "chart", years: 1 }) }, "📥 한투 1년치 받기"), h("p.tr-hint", kisHint(info, ch)));
    const step = HIS.CHART_STEP;
    const until = ymd(Math.floor(Date.now() / 1000) - ch.next * HIS.YEAR);
    chartBtns.replaceChildren(
      h("button", { onclick: () => download(info, { src: "chart", years: ch.next }) }, ch.next <= step ? `📥 ${step}년치 받기` : `📥 ${step}년 더 받기 (${ch.next}년치까지)`),
      h("p.tr-hint", `누르면 ${until}까지 · ${ch.src === "toss" || ch.src === "kis" ? "토스, 약 3~5분" : "약 2~3분"} · 누를 때마다 ${step}년씩 더`)
    );
  }

  /** 한투 국내 주식: 한투는 1초에 한 번 · 약 1년까지라 걸리는 시간을 먼저 알린다 */
  function kisHint(info, ch) {
    const now = Math.floor(Date.now() / 1000);
    const left = Math.max(1, 365 - (now - (ch.kisFrom ?? now)) / DAY); // 한투로 더 받을 날 수
    const min = Math.max(1, Math.round((left * (5 / 7) * 7) / 60)); // 거래일 하루 약 7번 (0.57.1: KRX 정규장 약 4번 + 넥스트레이드 프리·애프터 약 3번, 쪽 끝이 날을 넘어 조금 버림)
    const toss = HIS.canToss(info) ? ` · 그보다 옛날은 다음에 토스로` : "";
    return `누르면 한투 1분봉을 1년 전까지 (정규장 KRX · 프리·애프터 넥스트레이드) · 1초에 한 번이라 약 ${min}분 · 멈췄다 이어 받기 돼요${toss}`;
  }

  /** 받기: src "binance" = 1분봉(과 다른 봉) days일 전까지 · "chart" = 차트 봉 years년 전까지 (국내는 토스로) */
  async function download(info, { days = null, years = null, src = "binance" } = {}) {
    if (dl) return;
    dl = { stop: false };
    (src === "chart" ? chartBtns : dlBtns).replaceChildren(h("button", { onclick: () => dl && (dl.stop = true) }, "멈추기"));
    dlProg.textContent = "받는 중…";
    dlProg.dataset.sym = info.id;
    try {
      const opts = { onProgress: (f, text) => (dlProg.textContent = `${Math.round(f * 100)}% · ${text}`), stop: () => dl?.stop };
      const n = src === "chart" ? await HIS.backfillChart(info, { ...opts, years }) : await HIS.backfill(info, { ...opts, days });
      dlProg.textContent = dl.stop ? "멈췄어요 (다음에 이어서 받아요)" : `다 받았어요 ✓ ${num(n, 0)}봉`;
      // 그 종목 차트를 다시 읽어 받은 만큼 뒤로 보이게
      for (const c of grid.cells) if (c.cc.symbol === info.id && !c.replaying) c.reload?.();
      if (!dl.stop) toast(src === "chart" ? `${info.label.replace(/ 24h$/, "")} 차트 봉을 ${years}년 전까지 받았어요 · 차트를 뒤로 밀어 보세요` : "다 받았어요 · 🎲 아무 때나 시작을 눌러 보세요", 6000);
    } catch (e) {
      dlProg.textContent = `받지 못했어요 (${e?.message ?? e})`;
    } finally {
      dl = null;
      paintData();
    }
  }

  function toggle(on = !isOpen) {
    isOpen = on;
    root.hidden = !on;
    T.panel = on;
    cfg.save();
    onToggle?.(on);
    if (on) {
      paint();
      paintData();
    }
  }

  if (T.panel) toggle(true);
  else root.hidden = true;
  // 한투 키 상태를 알게 되면 (켤 때 · 넣거나 지울 때) 국내 주식 받기 안내를 다시 (0.57.0)
  onKisKey(() => isOpen && paintData());
  if (got.migrated) save(); // 옛 파일(한 계좌) → 프로필 두 개로 나눠 저장
  syncLiveSub(); // 지난번 실시간 판이 있으면 비운 동안을 따진 뒤 이어 간다

  /** 차트 봉 2년(더) 받기 (차트를 뒤로 당길 때 뜨는 알림의 버튼) → 💰 창을 열고 진행을 보여 준다 */
  async function downloadChart(info) {
    if (dl) return toast("다른 봉을 받는 중이에요 · 💰 창에서 진행을 볼 수 있어요");
    const ch = await HIS.chartCoverage(info).catch(() => null);
    if (!ch)
      return toast(
        info.intraday === "alpaca"
          ? "미국 주식 5분봉은 알파카 키가 있으면 처음 열 때 2016년부터 저절로 받아요"
          : info.kind === "kr"
            ? "한투·토스 키가 없거나 다른 PC가 토스를 쓰는 중이에요 (야후는 5분봉 60일·1시간봉 2년까지만 줘요)"
            : "이 종목은 더 받을 수 없어요 (무료 데이터가 주는 만큼만 있어요)",
        6000
      );
    if (ch.all) return toast("더 옛날 봉은 없어요 (이미 다 받았어요)");
    toggle(true);
    download(info, { src: "chart", years: ch.next });
  }

  return {
    toggle,
    get isOpen() {
      return isOpen;
    },
    prepare,
    startLive,
    stopLive,
    get live() {
      return !!bookOf("live").ses;
    },
    /** 📡 실시간 판 종목 (main.js updateWatch: 칸에 없어도 현재가가 계속 오게) */
    get liveSymbol() {
      return bookOf("live").ses?.info.id ?? null;
    },
    /** 보이는 프로필의 지금 판: 매매하는 칸·들고 있는 것·대기선 (replay.js ⏩ 다음 신호가 체결을 알아챈다) */
    get stake() {
      if (!ses) return null;
      return { resvN: ses.resvN ?? 0, cell: ses.cell, live: !!ses.live, holding: pos ? `${ses.info.label.replace(/ 24h$/, "")} ${pos.side > 0 ? "롱" : "숏"}` : null, pending: !!pend };
    },
    /**
     * 리플레이를 새로 시작하기 전 (🎲·📍, main.js confirmEnd "new"): 도는 판이나 멈춘 판에 포지션·대기선이 있으면 묻는다.
     * 새로 시작하면 그 판은 그때 가격으로 정리된다 (onBegin). true = 바로 해도 됨, false = 물어봤고 "새로 시작"이면 proceed()
     */
    confirmNewReplay(proceed) {
      const RB = bookOf("replay");
      const w = RB.ses ? { label: RB.ses.info.label, pos: RB.pos, pend: RB.pend, run: true } : RB.paused ? { label: RB.paused.label, pos: RB.paused.pos, pend: RB.paused.pend, run: false } : null;
      if (!w || !(w.pos || w.pend)) return true;
      const text = [`새로 시작하면 ${w.run ? "지금" : "멈춰 둔"} 리플레이 판이 끝나요.`, w.pos ? `들고 있는 ${String(w.label).replace(/ 24h$/, "")} ${w.pos.side > 0 ? "롱" : "숏"}은 그때 가격으로 정리돼서 일지에 남아요.` : "", w.pend ? "깔아 둔 대기선은 없어져요." : "", w.run ? "" : "이어서 하려면 취소하고 💰 ⏪ 리플레이의 ⏯ 이어하기를 누르세요."];
      confirmBox("⚠ 리플레이 판이 남아 있어요", text.filter(Boolean).join(" "), { ok: "새로 시작", danger: true }).then((ok) => ok && proceed());
      return false;
    },
    showBook,
    get profile() {
      return book;
    },
    downloadChart,
    get downloading() {
      return !!dl;
    },
    onBegin,
    onStep,
    onStop,
    onMain,
    onReplayStart,
    menuItems,
    paintData,
    /** 칸의 선물 빈 곳이 생기거나 없어졌다 (0.31.0) → 경고 줄 */
    onHoles: () => paint(),
    /** 봉 색(한국식·미국식)을 바꾼 뒤 선·표시·일지를 새 색으로 (0.13.0) */
    repaint() {
      paint();
      journal.render();
    },
    journal,
    review,
    /** 단축키 B 매수 · S 매도 · X 종료 (창이 열려 있고 리플레이 중일 때만. 아니면 글자 → 종목 찾기 그대로) → 처리했으면 true */
    handleKey(e) {
      if (!isOpen || !ses || e.ctrlKey || e.altKey || e.metaKey || !(e.code in KEYS)) return false;
      e.preventDefault();
      const k = KEYS[e.code];
      if (k) enter(k);
      else closeNow();
      return true;
    },
    // 시험·확인용
    get pos() {
      return pos;
    },
    get account() {
      return acct;
    },
    get session() {
      return ses;
    },
    enter,
    closeNow,
    closePart,
    addResv,
    delResv,
    fillbox,
    setLevel,
    placePlan,
    /** 이름표가 prefix로 시작하는 거래의 성적 (0.61.0 순환매 표 '내 기록'): 지금 💰 창이 보여 주는 프로필 → {n, win(0~1), avg, need} */
    statsByTag(prefix) {
      const list = (acct?.trades ?? []).filter((tr) => tr.tag?.startsWith(prefix));
      if (!list.length) return { n: 0, win: null, avg: null, need: null };
      const st = E.stats(list);
      return { n: st.n, win: st.winRate, avg: st.net / st.n, need: st.need };
    },
    lines,
  };
}

/** 정렬된 1분봉에서 t + 60 > endT인 첫 위치 (지금 시각 뒤에 끝나는 첫 봉) */
function firstEndingAfter(m1, endT) {
  let lo = 0;
  let hi = m1.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (m1[mid].t + 60 <= endT) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** bars에서 t 이하인 마지막 봉 위치 (없으면 -1) */
function lastAtOrBefore(bars, t) {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
