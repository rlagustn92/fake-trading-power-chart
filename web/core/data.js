// 데이터 관리자: 저장소 채우기·이어 받기, 현재가, 실시간 갱신을 한곳에서 (SPEC §2.4, §6.1)
// - 같은 것을 동시에 두 번 받지 않는다(진행 중이면 그 약속을 같이 기다림)
// - 방금 받은 것은 다시 받지 않는다(종류별 "신선한 시간")
// - 받은 게 있으면 "bars" 이벤트 → 그 종목을 보는 칸이 다시 읽는다
import { describe } from "./symbols.js";
import { updateDaily } from "./daily.js";
import * as I from "./intraday.js";
import * as S from "../sources/sentiment.js";
import * as A from "../sources/alpaca.js";
import * as Y from "../sources/yahoo.js";
import * as HL from "../sources/hyperliquid.js";
import * as BN from "../sources/binance.js";
import * as OK from "../sources/okx.js";
import * as TS from "../sources/toss.js";
import * as KIS from "../sources/kis.js";
import { recorder as kisRec, krTail, keepTrade as kisKeep } from "../flow/kis.js";
import * as db from "./db.js";
import { isDailyTf, isLongTf, TIMEFRAMES, TF_SEC, splitList } from "./bars.js";
import * as H from "./holes.js";
import * as SP from "./splits.js";
import { stockOf } from "./scan.js";
import { getStockList } from "./stocklist.js";
import { DAY, tzOffset } from "./tz.js";
import { logInfo, listen, invoke, inTauri } from "../platform.js";
import { marketOpen, noteLastBar, krExtOpen } from "./session.js";

const FRESH = { daily: 10 * 60e3, sentiment: 30 * 60e3, intraday: 55e3, yahooIntraday: 60e3, perp: 55e3, splits: 6 * 3600e3, kis: 50e3 };
const KIS_TFS = ["1m", "5m", "1h"]; // 한투 국내 주식이 저장하는 봉 (0.57.0, core/intraday.js ensureKis)
const kstDate = (t) => new Date((t + 9 * 3600) * 1000).toISOString().slice(5, 16).replace("T", " ");
const PERP_TFS = TIMEFRAMES.filter((t) => !isLongTf(t)); // 월봉·년봉은 거래소에서 받지 않고 일봉을 묶는다

export function createData(cfg) {
  const bus = new EventTarget();
  const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
  const on = (type, fn) => {
    const h = (e) => fn(e.detail);
    bus.addEventListener(type, h);
    return () => bus.removeEventListener(type, h);
  };

  // ── 상태줄용 작업 목록 ──
  const jobs = new Map();
  let jobSeq = 0;
  let lastUpdate = 0;
  const emitJobs = () => emit("jobs", [...jobs.values()]);
  function job(text) {
    const id = ++jobSeq;
    jobs.set(id, text);
    emitJobs();
    return {
      set: (t) => {
        jobs.set(id, t);
        emitJobs();
      },
      done: () => {
        jobs.delete(id);
        emitJobs();
      },
    };
  }

  // ── 저장소 채우기 ──
  const fresh = new Map(); // key → 마지막으로 받은 시각
  const inflight = new Map(); // key → Promise
  let needKeyShown = false;

  const failed = new Set(); // 마지막 받기가 실패한 key (실시간 저장 문지기가 본다)

  function run(key, freshMs, force, work) {
    if (inflight.has(key)) return inflight.get(key);
    if (!force && Date.now() - (fresh.get(key) ?? 0) < freshMs) return Promise.resolve(0);
    const p = (async () => {
      try {
        const n = await work();
        fresh.set(key, Date.now());
        failed.delete(key);
        lastUpdate = Date.now();
        emit("updated", lastUpdate);
        return n;
      } catch (e) {
        fresh.set(key, Date.now() - freshMs + 15e3); // 실패하면 15초 뒤에 다시
        failed.add(key);
        console.warn(`[data] ${key}`, e?.message ?? e);
        emit("error", { key, error: String(e?.message ?? e) });
        return 0;
      }
    })().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  const label = (info) => info.label;

  // ── 무기한선물 빈 곳 (0.31.0) ──
  // 24시간 시장이라 봉 사이가 벌어지면 빠진 것. 차트가 처음 읽는 만큼(최근 HOLE_WINDOW봉)에서 찾아 그 사이만 거래소에서 다시 받는다.
  // 거래소에도 봉이 없는 곳(점검·거래 없음)은 meta `종목|봉|empty_holes`에 앞 봉 시각을 적어 두고 다시 묻지 않는다 (표시도 안 함)
  const HOLE_WINDOW = 4000;
  const holeStates = new Map(); // key → {state: "filling"|"done"|"failed"|"ok", missing, holes, added, at}
  const emptyHoles = new Map(); // key → Set(앞 봉 t)
  async function knownEmpty(key) {
    if (!emptyHoles.has(key)) emptyHoles.set(key, new Set((await db.metaGet(`${key}|empty_holes`).catch(() => null)) ?? []));
    return emptyHoles.get(key);
  }
  function setHoleState(info, tf, st) {
    const key = `${info.id}|${tf}`;
    const prev = holeStates.get(key);
    if (st.state === "ok" && (!prev || prev.state === "ok")) return; // 아무 일 없음
    holeStates.set(key, { ...st, at: Date.now() });
    emit("holes", { id: info.id, tf, ...st });
  }
  async function repairHoles(info, tf, j = null, given = null) {
    const sec = TF_SEC[tf];
    if (!sec || isLongTf(tf)) return 0;
    const key = `${info.id}|${tf}`;
    const empty = await knownEmpty(key);
    // given = 칸이 보고 있는 빈 곳 (리플레이·과거 구간처럼 최근 봉 밖일 수 있다), 없으면 최근 봉에서 찾는다.
    // given은 저장소에서 다시 본다 (방금 이어 받기가 이미 메웠을 수 있다)
    let found = [];
    if (given) for (const [a, b] of given) found.push(...H.findHoles(await db.getBars(info.id, tf, { after: a, before: b + 1, limit: 200000 }), sec));
    else found = H.findHoles(await db.getBars(info.id, tf, { limit: HOLE_WINDOW }), sec);
    const holes = found.filter(([a]) => !empty.has(a));
    if (!holes.length) {
      setHoleState(info, tf, { state: "ok" });
      return 0;
    }
    const missing = holes.reduce((s, h) => s + H.missingOf(h, sec), 0);
    setHoleState(info, tf, { state: "filling", missing, holes: holes.length });
    j?.set(`빈 곳 메우는 중 ${label(info)} ${tfName(tf)} · ${missing}봉`);
    try {
      const r = await I.fillPerpHoles(info, tf, holes);
      if (r.empty.length) {
        for (const [a] of r.empty) empty.add(a);
        await db.metaSet(`${key}|empty_holes`, [...empty].slice(-500));
      }
      logInfo(`[data] ${info.id} ${tf} 빈 곳 ${holes.length}군데 · ${r.added}봉 메움${r.empty.length ? ` · 거래소에도 없음 ${r.empty.length}군데` : ""}`);
      setHoleState(info, tf, { state: "done", added: r.added });
      if (r.added) emit("bars", { id: info.id, tf, filled: true });
      return r.added;
    } catch (e) {
      console.warn("[data] 빈 곳 메우기", key, e?.message ?? e);
      setHoleState(info, tf, { state: "failed", missing, holes: holes.length });
      return 0;
    }
  }
  /** 실시간 저장 문지기가 부르는 이어 받기 → 성공했나 */
  async function catchUpPerp(info, tf) {
    await ensure(info, tf, { force: true });
    return !failed.has(`${info.id}|${tf}`);
  }
  /**
   * 빈 곳 다시 받기 (칸의 딱지·오른쪽 클릭). recheck = 거래소에 없다고 적어 둔 곳도 다시 물어봄.
   * holes = 칸이 보고 있는 빈 곳 → 이어 받기·최근 봉 확인 뒤에 그 곳들도 받는다. 반환: 새로 들어온 봉 수
   */
  async function repairNow(info, tf, { recheck = false, holes = null } = {}) {
    if (isLongTf(tf)) tf = "1D";
    const key = `${info.id}|${tf}`;
    if (recheck) {
      emptyHoles.delete(key);
      await db.metaSet(`${key}|empty_holes`, null);
    }
    let n = await ensure(info, tf, { force: true });
    if (holes?.length) {
      const j = job(`빈 곳 메우는 중 ${label(info)} ${tfName(tf)}`);
      try {
        n += await repairHoles(info, tf, j, holes);
      } finally {
        j.done();
      }
    }
    return n;
  }
  /** 칸이 그릴 때 쓰는 것: 지금 빈 곳 상태 · 거래소에도 없다고 적어 둔 곳 (아직 안 읽었으면 빈 Set) */
  const holeState = (id, tf) => holeStates.get(`${id}|${tf}`) ?? null;
  const exchangeEmpty = (id, tf) => emptyHoles.get(`${id}|${tf}`) ?? new Set();

  // ── 분할 (0.43.0, core/splits.js) ──
  const repaired = new Set(); // Yahoo 분봉 고치기를 이번에 본 것 (`종목|봉`)
  on("splits", ({ id }) => {
    for (const k of [...repaired]) if (k.startsWith(`${id}|`)) repaired.delete(k); // 새 기록이 왔다 → 다음 받기 때 다시 본다
  });

  /** 본장 주식: 분할 기록(Yahoo 일봉과 같이 온다)을 6시간에 한 번 최신으로. 새 분할이 오면 일봉 받기가 "splits"를 알린다 */
  function splitCheck(info) {
    if (!info.splits || info.daily !== "yahoo") return Promise.resolve(0);
    return run(`${info.id}|splitcheck`, FRESH.splits, false, () => ensure(info, "1D"));
  }

  /**
   * 24h 주식 선물 → 본장 주식 id: 바이낸스 미국 주식 선물, 국내 종목 선물 (stockOf),
   * 하이퍼리퀴드·OKX 미국 주식 선물 (0.43.1, 이름이 미국 종목 목록에 있을 때 — check: 가격도 맞춰 본다)
   */
  async function stockFor(info) {
    const bn = info.id.startsWith("bn:") ? await BN.symbols().catch(() => new Map()) : null;
    const stock = stockOf(info.id, bn);
    if (stock) return { stock, since: bn?.get(info.symbol)?.since ?? null, check: false };
    const ok = info.id.startsWith("ok:") ? (await OK.symbols().catch(() => new Map())).get(info.symbol) : null;
    const t = SP.usTickerOf(info.id, ok);
    if (!t) return { stock: null };
    const us = (await getStockList().catch(() => [])).find((x) => x.id === t && !x.builtin && x.market !== "KOSPI" && x.market !== "KOSDAQ");
    return us ? { stock: t, since: ok?.listTime ? Math.floor(ok.listTime / 1000) : null, check: true } : { stock: null };
  }

  /**
   * 이름만 같은 다른 것인가: 주식 마지막 일봉 종가(실제 거래가)와 그날 미국 정규장 마감(20·21시 UTC, 서머타임) 앞뒤 선물 1시간봉 종가.
   * 같은 때끼리 봐야 ±5%로 가를 수 있다 (선물 일봉 종가는 마감 3~4시간 뒤라 더 벌어진다)
   */
  const notSame = new Set(); // 가격이 달라 안 이은 선물 (로그를 한 번만)
  async function samePriceAsStock(info, stock) {
    const last = (await db.range(stock, "1D"))?.last;
    if (last == null) return false;
    const s = (await db.getBars(stock, "1D", { after: last - 1, limit: 1 }))[0];
    const hours = await I.perpPage(info)("1h", last + 13 * 3600, last + 22 * 3600).catch(() => []);
    return hours.some((b) => SP.samePrice(b.c, s?.c));
  }

  /**
   * 24h 주식 선물 분할: 본장 주식의 분할 기록 + 거래소에서 실제로 끊긴 시각 → meta `종목|splits`.
   * 6시간에 한 번 (force면 바로). 바뀌면 "splits" → 그 종목 칸이 다시 읽는다. 반환: 저장된 것 {stock, list} | null
   */
  async function perpSplits(info, { force = false } = {}) {
    if (info.kind !== "perp") return null;
    await run(`${info.id}|splits`, FRESH.splits, force, () => refreshPerpSplits(info));
    return SP.planOf(info.id);
  }
  async function refreshPerpSplits(info) {
    const { stock, since, check } = await stockFor(info);
    if (!stock) return 0;
    await ensure(describe(stock), "1D"); // 분할 기록 (Yahoo, 10분 안에 받았으면 그대로)
    const old = await SP.planOf(info.id);
    if (check && !(await samePriceAsStock(info, stock))) {
      if (!notSame.has(info.id)) logInfo(`[splits] ${info.id} ↔ ${stock} 가격이 달라 다른 것으로 봄 (분할 안 맞춤)`);
      notSame.add(info.id);
      // 전에 이어 둔 것이면 끊는다 (나누던 봉이 있었으면 칸이 다시 읽는다)
      if (old?.stock) {
        await SP.savePlan(info.id, null);
        if (old.list?.length) emit("splits", { id: info.id });
      }
      return 0;
    }
    notSame.delete(info.id);
    const nowSec = Math.floor(Date.now() / 1000);
    const page = I.perpPage(info);
    // 상장일: 바이낸스·OKX는 목록에, 하이퍼리퀴드는 저장된 일봉 또는 거래소 일봉의 첫 봉 (그 앞 분할은 볼 봉이 없다)
    let listed = since ?? (await db.range(info.id, "1D"))?.first ?? null;
    if (listed == null) listed = (await page("1D", nowSec - 5 * 365 * DAY, nowSec).catch(() => []))[0]?.t ?? null;
    const weekRow = (await db.getBars(info.id, "1W", { limit: 1 }).catch(() => []))[0];
    const weekOff = weekRow ? ((weekRow.t % (7 * DAY)) + 7 * DAY) % (7 * DAY) : 4 * DAY;
    const list = [];
    for (const s of splitList(await db.getEvents(stock))) {
      if (listed != null && s.t < listed - 2 * DAY) continue; // 선물이 생기기 전 분할 (그 앞 봉이 없다)
      const prev = old?.list?.find((e) => e.day === s.t && Math.abs(e.r - s.r) < 1e-9);
      if (prev && !SP.needsRedo(prev, nowSec)) {
        list.push(prev);
        continue;
      }
      const e = await SP.locateCut(page, s, { now: nowSec, tfs: PERP_TFS, weekOff });
      logInfo(`[splits] ${info.id} ← ${stock} ${s.r >= 1 ? `${+s.r.toFixed(3)}:1` : `1:${+(1 / s.r).toFixed(3)}`} ${e.T != null ? `끊긴 시각 ${new Date(e.T * 1000).toISOString().slice(0, 16)}Z` : "거래소에서 끊긴 곳을 못 찾음"}`);
      list.push(e);
    }
    const same = JSON.stringify(list) === JSON.stringify(old?.list ?? []);
    if (same && old?.stock === stock) return 0;
    await SP.savePlan(info.id, { v: 1, stock, list });
    if (!same) emit("splits", { id: info.id });
    return list.length;
  }

  /** 주식·원자재 같은 24h 선물인가 (칸의 "분할 같은 끊김" 경고는 이것만 본다 — 코인은 하루에 2배·반토막도 난다) */
  async function tradfiPerp(info) {
    if (info?.kind !== "perp") return false;
    if (info.id.startsWith("hl:")) return info.symbol.includes(":"); // HIP-3 거래소 (xyz:SNDK 등)
    if (info.id.startsWith("ok:")) return ["3", "4"].includes(String((await OK.symbols().catch(() => new Map())).get(info.symbol)?.cat)); // 주식·원자재
    if (!info.id.startsWith("bn:")) return false;
    const x = (await BN.symbols().catch(() => new Map())).get(info.symbol);
    return x?.type === "TRADIFI_PERPETUAL" || x?.underlying === "EQUITY";
  }

  /** 24h 주식 선물에 이어 둔 본장 주식 id (분할 맞추기와 같은 연결: 바이낸스 미국 주식 · 국내 종목 · 가격이 맞는 하이퍼리퀴드·OKX), 없으면 null. 0.60.0 '얇은 시간' */
  async function linkedStock(info) {
    if (info?.kind !== "perp") return null;
    return (await perpSplits(info).catch(() => null))?.stock ?? null;
  }

  /** 🔎 조건 검색이 거래소에서 바로 받은 24h 선물 봉도 차트와 같이 맞춘다 */
  async function adjustPerpBars(info, tf, rows) {
    const plan = await perpSplits(info).catch(() => null);
    return SP.adjustPerp(rows, plan?.list, tf);
  }

  /** 이 칸이 그릴 데이터를 저장소에 준비 (없으면 받고, 오래됐으면 이어 받기) */
  function ensure(info, tf, { force = false, front = false } = {}) {
    if (isLongTf(tf)) tf = "1D"; // 월봉·년봉 = 일봉을 묶은 것
    if (info.kind === "ratio") return Promise.all(info.partInfos.map((p) => ensure(p, tf, { force, front }))).then((ns) => ns.reduce((a, b) => a + b, 0));
    if (info.kind === "perp") {
      perpSplits(info).catch(() => {}); // 0.43.0: 24h 주식 선물이면 본장 주식의 분할을 확인 (6시간에 한 번, 바뀌면 "splits" → 칸이 다시 읽음)
      const key = `${info.id}|${tf}`;
      return run(key, FRESH.perp, force, async () => {
        const j = job(`받는 중 ${label(info)} ${tfName(tf)}`);
        try {
          const n = await I.ensurePerp(info, tf);
          if (n) emit("bars", { id: info.id, tf });
          // 이어 받은 뒤 최근 봉에 빈 곳이 있으면 그 사이만 다시 받는다 (0.31.0). 지표의 큰 시간봉도 이 길로 온다 (cell.js fetchHtf)
          return n + (await repairHoles(info, tf, j));
        } finally {
          j.done();
        }
      });
    }
    if (isDailyTf(tf)) {
      const key = `${info.id}|1D`;
      if (info.daily === "cboe") {
        return run("cboe", FRESH.sentiment, force, async () => {
          const j = job("받는 중 풋/콜 비율 (CBOE)");
          const tell = () => ["cboe:PC_TOTAL", "cboe:PC_EQUITY", "cboe:PC_INDEX"].forEach((id) => emit("bars", { id, tf: "1D" }));
          try {
            return await S.updateCboe(tell);
          } finally {
            j.done();
            tell();
          }
        });
      }
      if (info.daily === "cnn") {
        return run(key, FRESH.sentiment, force, async () => {
          const r = await S.updateCnn();
          emit("bars", { id: info.id, tf: "1D" });
          return r.rows;
        });
      }
      return run(key, FRESH.daily, force, async () => {
        const j = job(`받는 중 ${label(info)} 일봉`);
        try {
          const r = await updateDaily(info, { front });
          emit("bars", { id: info.id, tf: "1D" });
          if (r.meta) emit("meta", { id: info.id, meta: r.meta });
          if (r.splitsAdded) emit("splits", { id: info.id }); // 0.43.0: 이 종목 분봉 차트도 다시 맞춘다
          return r.added;
        } finally {
          j.done();
        }
      });
    }
    // 한투 국내 주식 (0.57.0): 키 상태를 아직 안 읽었으면 읽고 나서 (켜자마자 야후로 받아 한투 봉을 덮지 않게)
    if (info.kind === "kr" && KIS.keyInfo().saved == null) return KIS.keyStatus().then(() => ensure(info, tf, { force, front }));
    if (info.kind === "kr" && KIS.kisFor(info) && I.baseTf(info, tf)) return ensureKr(info, tf, force);
    const base = I.baseTf(info, tf);
    if (!base) return Promise.resolve(0);
    const key = `${info.id}|${base}`;
    // 0.43.0: 분봉을 보기 전에 분할 기록부터 (일봉을 한 번도 안 연 종목은 기록이 없어서 SNDK 4시간봉이 분할 전 가격 그대로였다).
    // Yahoo 분봉은 받을 때 이 기록으로 실제 가격으로 바꾸므로 기다렸다가 받는다
    const splitsReady = splitCheck(info);
    if (info.intraday === "alpaca") {
      if (!A.hasKey()) {
        if (!needKeyShown) emit("need-key", info.id);
        needKeyShown = true;
        return Promise.resolve(0);
      }
      return run(key, FRESH.intraday, force, async () => {
        const j = job(`받는 중 ${label(info)} ${tfName(base)}`);
        try {
          let shown = 0;
          const n = await I.ensureAlpaca(info, base, cfg, (frac) => {
            const pct = Math.max(0, Math.min(99, Math.round(frac * 100)));
            j.set(`받는 중 ${label(info)} ${tfName(base)} ${pct}%`);
            // 차트 다시 그리기는 2초에 한 번만 (동시에 여러 덩어리를 받아서 자주 온다)
            if (Date.now() - shown > 2000) {
              shown = Date.now();
              emit("bars", { id: info.id, tf: base, partial: true });
            }
          });
          if (n) emit("bars", { id: info.id, tf: base });
          return n;
        } finally {
          j.done();
        }
      });
    }
    if (info.intraday === "yahoo") {
      return run(key, FRESH.yahooIntraday, force, async () => {
        await splitsReady;
        if (!repaired.has(key)) {
          repaired.add(key);
          if (await I.repairYahooSplits(info, base).catch((e) => (console.warn("[data] 분할 고치기", key, e?.message ?? e), 0))) emit("splits", { id: info.id });
        }
        const n = await I.ensureYahooIntraday(info, base);
        if (n) emit("bars", { id: info.id, tf: base });
        noteLastBar(info, (await db.range(info.id, base))?.last);
        return n;
      });
    }
    return Promise.resolve(0);
  }

  /**
   * 한투 국내 주식 분봉 (0.57.0): 봉 종류와 상관없이 1분봉 한 줄로 받아 5분 · 1시간봉을 만든다 (core/intraday.js ensureKis).
   * 처음 여는 종목은 최근 10일을 받는 동안 2초마다 다시 그리고, 그 앞은 야후 정규장 분봉으로 한 번 채운다.
   * 한투가 안 되면(키 오류 등) 이번만 야후로 받는다 (차트가 멈추지 않게)
   */
  let kisFallbackLog = 0;
  function ensureKr(info, tf, force) {
    return run(`${info.id}|kis`, FRESH.kis, force, async () => {
      const j = job(`받는 중 ${label(info)} 분봉 (한투)`);
      let shown = 0;
      const tell = (filled) => KIS_TFS.forEach((b) => emit("bars", { id: info.id, tf: b, ...(filled ? { filled: true } : {}) }));
      try {
        const r = await I.ensureKis(info, {
          onPage: ({ oldest, first }) => {
            if (!first) return;
            j.set(`받는 중 ${label(info)} 분봉 (한투) · ${kstDate(oldest)}까지`);
            if (Date.now() - shown > 2000) {
              shown = Date.now();
              tell(true);
            }
          },
        });
        if (r.n) tell(r.wide);
        const seeded = await I.seedYahooBeforeKis(info);
        if (seeded) tell(true);
        noteLastBar(info, (await db.range(info.id, "1m"))?.last);
        return r.n + seeded;
      } catch (e) {
        const msg = String(e?.message ?? e);
        if (/EGW00201|EGW00133/.test(msg)) throw e; // 잠깐 한도 → 15초 뒤 다시
        if (Date.now() - kisFallbackLog > 10 * 60e3) {
          kisFallbackLog = Date.now();
          console.warn(`[kis] ${info.id} 한투 분봉을 못 받아 야후로 대신 받아요: ${msg}`);
        }
        const base = I.BASE_TF.yahoo[tf];
        const n = base ? await I.ensureYahooIntraday(info, base).catch(() => 0) : 0;
        if (n) emit("bars", { id: info.id, tf: base });
        throw e;
      } finally {
        j.done();
      }
    });
  }

  // ── 켤 때 이어 받기 (SPEC §2.4: 이틀 뒤에 켜면 빠진 이틀치만) ──
  async function catchUpAll(ids) {
    const infos = [...new Set(ids)].map(describe);
    const j = job("이어 받는 중…");
    try {
      let i = 0;
      for (const info of infos) {
        j.set(`이어 받는 중 ${++i}/${infos.length} · ${info.label}`);
        // 풋/콜은 처음 채우기가 몇 분 걸려서 기다리지 않는다 (따로 줄 서서 받는다)
        if (info.kind === "sentiment") ensure(info, "1D");
        else await ensure(info, "1D");
      }
      // 분봉: 이미 받아 둔 것만 이어서 (처음 받기는 그 차트를 열 때나 "관심종목 전체 받기")
      const us = infos.filter((x) => x.intraday === "alpaca");
      if (A.hasKey() && us.length) {
        for (const tf of ["5m", "1m"]) {
          const changed = await I.catchUpAlpacaMany(us, tf).catch((e) => (console.warn("[alpaca] 이어 받기", e.message), []));
          for (const id of changed) emit("bars", { id, tf });
        }
      }
      // 예전에 받다가 끊긴 미국 분봉(끝부분·과거 채우기·빈 곳)은 뒤에서 조용히 이어 받기 (QA #12: SPY 5분봉이 2023-03에서 멈춰 있던 일)
      if (A.hasKey() && us.length) setTimeout(() => resumeUnfinished(us), 5000);
      for (const info of infos) {
        if (info.kind === "kr" && KIS.kisFor(info)) {
          if (await db.range(info.id, "1m")) await ensure(info, "1m"); // 한투: 한 줄로 1분 · 5분 · 1시간봉
        } else if (info.intraday === "yahoo") {
          for (const tf of ["1h", "5m", "1m"]) if (await db.range(info.id, tf)) await ensure(info, tf);
        } else if (info.kind === "perp") {
          for (const tf of PERP_TFS) if (tf !== "1D" && (await db.range(info.id, tf))) await ensure(info, tf);
        }
      }
    } finally {
      j.done();
    }
  }

  /** 이미 받기 시작한 미국 분봉만 (새로 큰 받기를 시작하지는 않는다). ensureAlpaca가 끝부분·과거·빈 곳을 알아서 채운다 */
  async function resumeUnfinished(infos) {
    for (const info of infos) {
      for (const tf of ["5m", "1m"]) {
        if (!(await db.range(info.id, tf))) continue;
        try {
          await ensure(info, tf);
        } catch (e) {
          console.warn("[alpaca] 이어 받기", info.id, tf, e.message);
        }
      }
    }
  }

  /** 설정 → 저장된 데이터의 "빈 곳 채우기": 빈 곳 다시 찾기 표시를 지우고 다시 받기 */
  async function fillGaps(id, tf) {
    await db.metaSet(`${id}|${tf}|holes`, null);
    return ensure(describe(id), tf, { force: true });
  }

  /** "관심종목 전체 받기": 분봉까지 전부 (중간에 꺼도 다음에 이어서) */
  async function downloadAll(ids, onProgress = () => {}) {
    const infos = [...new Set(ids)].map(describe).filter((x) => x.kind !== "sentiment" && x.kind !== "ratio");
    let i = 0;
    for (const info of infos) {
      onProgress(++i, infos.length, info);
      await ensure(info, "1D", { force: true });
      if (info.intraday === "alpaca") {
        await ensure(info, "5m", { force: true });
        await ensure(info, "1m", { force: true });
      } else if (info.kind === "kr" && KIS.kisFor(info)) {
        await ensure(info, "1m", { force: true });
      } else if (info.intraday === "yahoo") {
        for (const tf of ["1h", "5m", "1m"]) await ensure(info, tf, { force: true });
      } else if (info.kind === "perp") {
        for (const tf of PERP_TFS) await ensure(info, tf, { force: true });
      }
    }
  }

  // ── 실시간 (보이는 칸) ──
  const live = new Map(); // key → {info, tf, cbs:Set, off}
  const tails = new Map(); // id → IEX 1분봉 (알파카)
  let tailLogAt = 0;

  /** 칸이 보는 동안 갱신 받기 → 해제 함수. cb({type:"bar", row}) | cb({type:"tail", rows}) */
  function subscribeLive(info, tf, cb) {
    const key = `${info.id}|${tf}`;
    let s = live.get(key);
    if (!s) {
      s = { info, tf, cbs: new Set(), off: null };
      // 월봉·년봉 무기한선물은 거래소 봉 스트림이 없다 → 현재가(quote)로 마지막 봉을 고친다 (cell.js withLiveDaily)
      // 저장은 이어 받기가 끝난 뒤에만 (0.31.0, catchUp): 알림이 켜 둔 구독이 지금 봉을 먼저 써서 그 앞이 빈 곳으로 남았다
      if (info.kind === "perp" && !isLongTf(tf)) s.off = I.subscribePerp(info, tf, (row) => s.cbs.forEach((f) => f({ type: "bar", row })), { catchUp: () => catchUpPerp(info, tf) });
      live.set(key, s);
    }
    s.cbs.add(cb);
    updateStream();
    return () => {
      s.cbs.delete(cb);
      if (!s.cbs.size) {
        s.off?.();
        live.delete(key);
        updateStream();
      }
    };
  }

  // ── 알파카 실시간 체결 (웹소켓, Rust alpaca_stream.rs): 보이는 미국 분봉 칸 먼저, 그다음 관심종목 (최대 30개) ──
  let streamOn = false;
  let streamSig = null;
  function updateStream() {
    if (!inTauri || !A.hasKey()) return;
    const charts = [...live.values()].filter((s) => s.info.intraday === "alpaca").map((s) => s.info.id);
    const ids = [...new Set([...charts, ...[...watch].filter((id) => describe(id).intraday === "alpaca")])].slice(0, 30);
    const sig = ids.join(",");
    if (sig === streamSig) return;
    streamSig = sig;
    invoke("alpaca_stream_set", { symbols: ids.map((id) => id.replace(/-/g, ".")) }).catch((e) => console.warn("[alpaca] stream", e?.message ?? e));
  }
  listen("alpaca-stream", (st) => {
    if (st.ok !== streamOn || !st.ok) logInfo(`[alpaca] 실시간 체결 ${st.ok ? "연결됨" : `끊김 (${st.msg})`}`);
    streamOn = !!st.ok;
  });
  listen("alpaca-trades", (ticks) => {
    for (const k of ticks) {
      const id = k.s.replace(/\./g, "-");
      const old = quotes.get(id);
      const ts = Date.parse(String(k.t).replace(/(\.\d{3})\d+/, "$1")) / 1000;
      setQuote(id, { price: k.p, prevClose: old?.prevClose ?? null, ts: Number.isFinite(ts) ? ts : Date.now() / 1000, live: true, hi: k.hi, lo: k.lo, dayOpen: old?.dayOpen });
    }
  });

  // 15초마다: 보이는 칸의 데이터를 이어 받기 (신선한 시간 안이면 아무것도 안 함)
  // Yahoo 분봉(국내·지수·환율·선물)은 장중에만 1분마다 — 장 밖·휴장일에는 멈춘다
  setInterval(() => {
    for (const s of live.values()) {
      if (s.info.kind === "perp") continue;
      // 한투 국내 주식 (0.57.0): 프리 08:00 ~ 애프터 20:00에 1분마다
      const kis = s.info.kind === "kr" && KIS.kisFor(s.info);
      if (s.info.intraday === "yahoo" && !isDailyTf(s.tf) && !(kis ? krExtOpen(s.info) : marketOpen(s.info))) continue;
      ensure(s.info, s.tf);
    }
  }, 15e3);

  // 무기한선물: 관심종목에 있는 것은 1시간마다 받아 둔 봉 전부 이어서 (1분봉은 거래소가 3.5일치만 줌, SPEC §2.9)
  setInterval(async () => {
    for (const id of watch) {
      const info = describe(id);
      if (info.kind !== "perp") continue;
      for (const tf of PERP_TFS) if (await db.range(id, tf)) ensure(info, tf);
    }
  }, 60 * 60e3);

  // 알파카 최근 15분 (IEX): 보이는 미국 분봉 칸만, 5초마다 한 번에
  async function pollTail() {
    const ids = [...new Set([...live.values()].filter((s) => s.info.intraday === "alpaca" && !isDailyTf(s.tf)).map((s) => s.info.id))];
    if (ids.length && A.hasKey()) {
      try {
        const m = await I.alpacaTail(ids);
        // 10분에 한 번 기록: 실시간 꼬리가 들어오는지 (문제 생기면 app.log로 확인)
        if (Date.now() - tailLogAt > 10 * 60e3) {
          tailLogAt = Date.now();
          logInfo(`[alpaca] 실시간(IEX) ${[...m].map(([id, r]) => `${id} ${r.length}봉${r.length ? ` ~${new Date(r[r.length - 1].t * 1000).toTimeString().slice(0, 5)}` : ""}`).join(", ")}`);
        }
        for (const [id, rows] of m) {
          tails.set(id, rows);
          for (const s of live.values()) if (s.info.id === id && !isDailyTf(s.tf)) s.cbs.forEach((f) => f({ type: "tail", rows }));
        }
      } catch (e) {
        console.warn("[alpaca] tail", e.message);
      }
    }
    setTimeout(pollTail, (cfg.alpaca.poll_sec ?? 5) * 1000);
  }
  setTimeout(pollTail, 3000);

  // ── 현재가 ──
  const quotes = new Map(); // id → {price, prevClose, ts}
  let watch = new Set();
  const quoteOffs = new Map(); // 무기한선물 구독 해제
  let idle = 0;
  let lastSig = "";

  function setQuote(id, q) {
    if (!q || !(q.price > 0)) return;
    const old = quotes.get(id);
    // 현재가 1순위는 토스: 토스 값이 15초 안에 왔으면 다른 곳(알파카·Yahoo) 값은 전일 종가만 받는다.
    // 한투 실시간 체결(0.57.0)은 토스와 같은 1순위 (체결마다 와서 더 빠르다)
    if (old?.src === "Toss" && q.src !== "Toss" && q.src !== "KIS" && Date.now() / 1000 - old.ts < 15) {
      if (q.prevClose && q.prevClose !== old.prevClose) {
        quotes.set(id, { ...old, prevClose: q.prevClose, dayOpen: q.dayOpen ?? old.dayOpen });
        emit("quote", { id, q: quotes.get(id) });
      }
      return;
    }
    // (한투 체결 시각은 체결된 때, 토스는 받은 때라 한투가 조금 이르게 찍힌다 → 한투가 토스를 이어받을 때는 시각을 안 따진다)
    if (old?.live && q.live && q.ts < old.ts && !(q.src === "KIS" && old.src !== "KIS")) {
      // 1초 조회 값이 스트림의 마지막 체결보다 오래됐으면 가격은 그대로 두고 전일 종가만 받는다
      if (q.prevClose && q.prevClose !== old.prevClose) {
        quotes.set(id, { ...old, prevClose: q.prevClose, dayOpen: q.dayOpen ?? old.dayOpen });
        emit("quote", { id, q: quotes.get(id) });
      }
      return;
    }
    quotes.set(id, q);
    if (old && old.price === q.price && old.prevClose === q.prevClose && !(q.ts - old.ts >= 60)) return;
    emit("quote", { id, q });
  }

  /** 관심종목 + 보이는 칸 = 현재가를 받을 종목 */
  function setWatch(ids) {
    watch = new Set(ids);
    queueMicrotask(updateStream);
    for (const [id, off] of quoteOffs) {
      if (!watch.has(id)) {
        off();
        quoteOffs.delete(id);
      }
    }
    for (const id of watch) {
      const info = describe(id);
      if (info.kind === "perp" && !quoteOffs.has(id)) {
        const f = (q) => setQuote(id, q);
        quoteOffs.set(id, info.daily === "hyperliquid" ? HL.subscribeQuote(info.symbol, f) : info.daily === "okx" ? OK.subscribeQuote(info.symbol, f) : BN.subscribeQuote(info.symbol, f));
      } else if (info.kind === "sentiment" || info.kind === "ratio") {
        quoteFromStore(info);
      }
    }
  }

  /** 실시간 값이 없는 종목(심리 지표)은 저장된 마지막 두 값 */
  async function quoteFromStore(info) {
    if (info.kind === "ratio") return;
    const rows = await db.getBars(info.id, "1D", { limit: 2 });
    if (rows.length) setQuote(info.id, { price: rows[rows.length - 1].c, prevClose: rows[rows.length - 2]?.c ?? null, ts: rows[rows.length - 1].t, daily: true });
  }
  on("bars", ({ id }) => {
    const info = describe(id);
    if (info.kind === "sentiment" && watch.has(id)) quoteFromStore(info);
  });

  async function pollYahooQuotes() {
    const ids = [...watch].filter((id) => {
      const k = describe(id).kind;
      if (k === "perp" || k === "sentiment" || k === "ratio") return false;
      return !(k === "us" && A.hasKey()); // 알파카 키가 있으면 미국 종목은 알파카로
    });
    if (ids.length) {
      const m = await Y.spark(ids.map((id) => describe(id).yahoo)).catch(() => new Map());
      let sig = "";
      for (const id of ids) {
        const q = m.get(describe(id).yahoo);
        if (!q) continue;
        sig += `${id}${q.price}|`;
        const old = quotes.get(id);
        if (old?.src === "Toss" && Date.now() / 1000 - old.ts < 30) {
          if (q.prevClose && q.prevClose !== old.prevClose) setQuote(id, { ...old, prevClose: q.prevClose });
          continue;
        }
        setQuote(id, q);
      }
      idle = sig === lastSig ? idle + 1 : 0;
      lastSig = sig;
    }
    // 값이 1분 넘게 그대로면(장 마감·주말) 2분에 한 번만
    const sec = idle >= 4 ? 120 : cfg.data.quote_poll_sec ?? 15;
    setTimeout(pollYahooQuotes, sec * 1000);
  }
  setTimeout(pollYahooQuotes, 500);

  async function pollAlpacaQuotes() {
    const ids = [...watch].filter((id) => describe(id).kind === "us");
    if (ids.length && A.hasKey()) {
      try {
        const m = await A.snapshots(ids.map((id) => id.replace(/-/g, ".")));
        for (const id of ids) setQuote(id, m.get(id.replace(/-/g, ".")));
      } catch (e) {
        console.warn("[alpaca] snapshots", e.message);
      }
    }
    // 미국 분봉 차트가 보이면 1초마다 (봉이 1초마다 움직인다), 아니면 5초마다
    const fast = !streamOn && [...live.values()].some((s) => s.info.intraday === "alpaca" && !isDailyTf(s.tf));
    setTimeout(pollAlpacaQuotes, fast ? (cfg.alpaca.fast_poll_sec ?? 1) * 1000 : (cfg.alpaca.poll_sec ?? 5) * 1000);
  }
  setTimeout(pollAlpacaQuotes, 1000);

  // ── 한투 실시간 체결 (0.57.0, flow/kis.js가 연결): 국내 주식 현재가 + 보이는 국내 분봉 칸의 지금 봉 ──
  // 정규장은 KRX, 앞뒤는 넥스트레이드 체결이라 (0.57.1) 프리 08:00 ~ 애프터 20:00에도 움직인다. 토스는 정규장만 본다
  const kisLast = new Map(); // 종목 id → 마지막으로 한투 체결을 받은 때 (ms)
  function krIdOf(code) {
    for (const id of watch) if (id.startsWith(`${code}.`)) return id;
    for (const s of live.values()) if (s.info.id.startsWith(`${code}.`)) return s.info.id;
    return null;
  }
  listen("kis-trades", (list) => {
    const by = new Map(); // 코드 → {p: 마지막 가격, t, hi, lo}
    for (const r of list ?? []) {
      if (!(r?.p > 0) || !r.c || !kisKeep(r)) continue; // 정규장은 KRX 체결만, 앞뒤는 넥스트레이드만 (0.57.1, 봉과 같은 기준)
      const x = by.get(r.c);
      if (!x) by.set(r.c, { p: r.p, t: r.t, hi: r.p, lo: r.p });
      else {
        if (r.t >= x.t) (x.p = r.p), (x.t = r.t);
        x.hi = Math.max(x.hi, r.p);
        x.lo = Math.min(x.lo, r.p);
      }
    }
    for (const [code, x] of by) {
      const id = krIdOf(code);
      if (!id) continue;
      kisLast.set(id, Date.now());
      const old = quotes.get(id);
      setQuote(id, { price: x.p, prevClose: old?.prevClose ?? null, ts: x.t, live: true, src: "KIS", hi: x.hi, lo: x.lo, dayOpen: old?.dayOpen });
    }
  });
  const kisStreaming = (id) => Date.now() - (kisLast.get(id) ?? 0) < 10e3;
  // 보이는 국내 분봉 칸: 한투 체결로 모은 1분봉 (빠짐없이 본 1분만) → 저장된 마지막 봉 뒤를 잇는다
  setInterval(() => {
    for (const s of live.values()) {
      if (s.info.kind !== "kr" || isDailyTf(s.tf) || !KIS.kisFor(s.info)) continue;
      const rows = krTail(kisRec, KIS.codeOf(s.info), Date.now());
      if (rows.length) s.cbs.forEach((f) => f({ type: "tail", rows }));
    }
  }, 3000);

  // ── 토스 (국내 실시간, Market Board와 같은 키·토큰): 장중에만 2초마다 현재가, 보이는 국내 분봉 칸은 5초마다 최근 1분봉 ──
  let tossTailAt = 0;
  // 토스는 미국 주식을 한국 낮(주간거래)·프리·정규·애프터까지 거의 하루 종일 준다 → 미국 평일(뉴욕 일 20시 ~ 금 20시)에 받는다
  function usTossHours(t = Date.now() / 1000) {
    const l = t + tzOffset("America/New_York", t);
    const day = Math.floor(l / DAY);
    const wd = (day + 4) % 7;
    const hr = (l - day * DAY) / 3600;
    return wd === 6 ? false : wd === 0 ? hr >= 20 : wd === 5 ? hr < 20 : true;
  }
  const tossNow = (id) => {
    const info = describe(id);
    return info.kind === "us" ? usTossHours() : TS.tossable(id) && marketOpen(info);
  };
  let tossTimer = null;
  const schedToss = (ms) => {
    clearTimeout(tossTimer);
    tossTimer = setTimeout(pollToss, ms);
  };
  async function pollToss() {
    let wait = 2000;
    try {
      // 대기 중에도 부른다: Rust가 네트워크 없이 바로 'standby'를 돌려주거나,
      // 같은 PC의 Market Board가 토큰을 새로 받아 뒀으면 그걸로 바꿔 대기를 푼다 (0.39.0 전에는 대기면 아예 안 불러서 안 풀렸다)
      if (TS.hasKey()) {
        const shown = [...live.values()].map((s) => s.info.id);
        const ids = [...new Set([...watch, ...shown])].filter(tossNow);
        // 분봉 차트가 보이면 1초마다 (봉이 1초마다 움직인다)
        if ([...live.values()].some((s) => !isDailyTf(s.tf) && ids.includes(s.info.id))) wait = 1000;
        if (ids.length) {
          const m = await TS.prices(ids);
          for (const [id, q] of m) {
            if (kisStreaming(id)) continue; // 한투 체결이 들어오는 중이면 그쪽이 더 빠르다 (0.57.0)
            const old = quotes.get(id);
            setQuote(id, { price: q.price, prevClose: old?.prevClose ?? null, ts: q.ts, live: true, src: "Toss" });
          }
        } else wait = 30000; // 장 밖: 30초마다 장이 열렸는지만 본다
        if (Date.now() - tossTailAt > 5000) {
          tossTailAt = Date.now();
          for (const s of live.values()) {
            if (s.info.kind !== "kr" || isDailyTf(s.tf) || !marketOpen(s.info)) continue;
            if (KIS.kisFor(s.info) && kisRec.covering(KIS.codeOf(s.info), Math.floor(Date.now() / 60000) * 60)) continue; // 한투 체결로 잇는 중
            // 정규장 09:00~15:30만 (넥스트레이드 프리·애프터 체결은 빼고 — 저장된 Yahoo 분봉과 같은 시간대)
            const rows = (await TS.candles1m(s.info.id, 60)).filter((k) => {
              const l = (k.t + 9 * 3600) % 86400;
              return l >= 9 * 3600 && l < 15.5 * 3600;
            });
            if (rows.length) s.cbs.forEach((f) => f({ type: "tail", rows }));
          }
        }
      } else wait = 60000;
    } catch (e) {
      if (String(e.message).startsWith("standby")) wait = 60000; // 다른 PC가 쓰는 중: 1분마다 돌아왔는지만
      else {
        console.warn("[toss]", e.message);
        wait = 10000;
      }
    }
    schedToss(wait);
  }
  TS.keyStatus().then(() => schedToss(800));

  /** 이 PC에서 쓰기 (0.39.0): 토큰을 새로 받고 바로 시세를 다시 받는다 */
  async function takeToss() {
    const k = await TS.take();
    schedToss(0);
    return k;
  }

  logInfo("data manager ready");
  return {
    on,
    restartStream: () => ((streamSig = null), updateStream()),
    tossKey: () => TS.keyStatus(),
    takeToss,
    fillGaps,
    ensure,
    repairNow, // 0.31.0 선물 빈 곳 다시 받기
    perpSplits, // 0.43.0 24h 주식 선물 분할
    adjustPerpBars,
    tradfiPerp,
    linkedStock,
    holeState,
    exchangeEmpty,
    catchUpAll,
    downloadAll,
    subscribeLive,
    setWatch,
    job, // 모의매매: 차트를 뒤로 밀어 옛날 봉을 받을 때 아래 상태줄에 "받는 중" (main.js fetchOlder)
    quote: (id) => quotes.get(id),
    tail: (id) => tails.get(id),
    get lastUpdate() {
      return lastUpdate;
    },
    get busy() {
      return jobs.size > 0;
    },
  };
}

export const TF_NAME = { "1m": "1분", "3m": "3분", "5m": "5분", "15m": "15분", "30m": "30분", "1h": "1시간", "4h": "4시간", "1D": "일", "1W": "주", "1M": "월", "1Y": "년" };
const tfName = (tf) => `${TF_NAME[tf]}봉`;
