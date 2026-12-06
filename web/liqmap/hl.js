// 🎯 하이퍼리퀴드 실제 포지션 (0.55.0): "앞으로 터질 자리"의 재료.
// 하이퍼리퀴드는 체결마다 사는 쪽 · 파는 쪽 주소를 공개하고(체결 소켓 users), 주소마다 포지션(평단 · 크기 · 배율 · 청산가)을 물어볼 수 있다
// (clearinghouseState, 2026-12-06 확인). 그래서 체결에서 주소를 모으고 → 그 주소의 포지션을 하나씩 물어서 → 청산가를 가격 칸에 쌓는다.
// 요청 예산: 0.35초에 하나 (1분 약 170번 × 무게 2 = 하이퍼리퀴드 한도 1분 1,200의 약 30%). 창이 켜져 있고 화면이 보일 때만 돈다.
// 한계 (화면에 적는다): 하이퍼리퀴드 몫만 · 아직 못 본 주소가 있다(본 몫 %로 보여 줌) · 교차 마진은 청산가가 계좌 전체로 움직여서 다시 물어본다.
import { postJson, loadFile, saveFile } from "../platform.js";
import * as hub from "./hub.js";
import { hlPosition, pickNext, coverage } from "./calc.js";

const URL_INFO = "https://api.hyperliquid.xyz/info";
const GAP = 350;
const SAVE_FILE = "liqmap_hl.json"; // 포지션이 있던 주소 (다음에 켤 때 먼저 물어본다). 시세 공개 정보라 키 · 개인 정보 없음
const KEEP = 3000;

let names = { at: 0, set: new Set(), ctx: new Map() }; // 이름 목록 · 이름 → {oi(코인), mark, funding(1시간)}

/** 하이퍼리퀴드 종목 이름 · 미결제약정 · 펀딩 (주 거래소 + xyz, 1분 기억) */
export async function hlMarkets(force = false) {
  if (!force && Date.now() - names.at < 60e3) return names;
  const set = new Set();
  const ctx = new Map();
  for (const dex of ["", "xyz"]) {
    try {
      const [meta, ctxs] = await postJson(URL_INFO, dex ? { type: "metaAndAssetCtxs", dex } : { type: "metaAndAssetCtxs" });
      meta.universe.forEach((u, i) => {
        if (u.isDelisted) return;
        set.add(u.name);
        const c = ctxs[i] ?? {};
        ctx.set(u.name, { oi: +c.openInterest, mark: +c.markPx, funding: +c.funding });
      });
    } catch (e) {
      console.warn("[liqmap] 하이퍼리퀴드 목록 실패", dex, e?.message ?? e);
    }
  }
  if (set.size) names = { at: Date.now(), set, ctx };
  return names;
}

export function createHlTracker(onChange) {
  let name = null;
  let dex = "";
  let book = new Map();
  let timer = 0;
  let backoff = 0;
  let unsub = null;
  let saveAt = 0;
  let asked = 0;
  let lastErr = "";
  let changed = false;

  async function loadSaved(nm) {
    const all = (await loadFile(SAVE_FILE)) ?? {};
    const list = all[nm] ?? [];
    for (const [a, usd] of list) if (!book.has(a)) book.set(a, { seen: usd, seenAt: 0, at: 0, pos: null });
  }
  async function save() {
    if (!name) return;
    saveAt = Date.now();
    const all = (await loadFile(SAVE_FILE)) ?? {};
    all[name] = [...book]
      .filter(([, r]) => r.pos)
      .sort((a, b) => b[1].pos.usd - a[1].pos.usd)
      .slice(0, KEEP)
      .map(([a, r]) => [a, Math.round(r.pos.usd)]);
    await saveFile(SAVE_FILE, all);
  }

  async function step() {
    timer = 0;
    if (!name) return;
    if (document.hidden) return (timer = setTimeout(step, 2000));
    const now = Date.now();
    if (backoff > now) return (timer = setTimeout(step, backoff - now));
    const addr = pickNext(book, now);
    if (!addr) return (timer = setTimeout(step, 1000));
    const nm = name;
    const r = book.get(addr);
    try {
      const st = await postJson(URL_INFO, dex ? { type: "clearinghouseState", user: addr, dex } : { type: "clearinghouseState", user: addr });
      if (nm !== name) return;
      r.at = Date.now();
      r.pos = hlPosition(st, name);
      asked++;
      changed = true;
      lastErr = "";
    } catch (e) {
      lastErr = String(e?.message ?? e);
      r.at = Date.now(); // 이 주소만 문제일 수도 있어서 뒤로 보낸다
      backoff = Date.now() + (/429/.test(lastErr) ? 30e3 : 5e3);
    }
    if (Date.now() - saveAt > 120e3) save().catch(() => {});
    timer = setTimeout(step, GAP);
  }

  // 화면 알림은 1초에 한 번만
  const notify = setInterval(() => {
    if (changed && name) {
      changed = false;
      onChange?.();
    }
  }, 1000);

  return {
    /** 코인 바꾸기 (null = 멈춤). nm = 하이퍼리퀴드 이름 (BTC, kPEPE, xyz:TSLA) */
    async set(nm) {
      if (nm === name) return;
      if (name) save().catch(() => {});
      clearTimeout(timer);
      timer = 0;
      unsub?.();
      unsub = null;
      name = nm;
      dex = nm?.includes(":") ? nm.split(":")[0] : "";
      book = new Map();
      asked = 0;
      hub.set({ hl: nm });
      if (!nm) return;
      unsub = hub.on("addrs", (list) => {
        const now = Date.now();
        for (const [a, usd] of list) {
          const r = book.get(a);
          if (r) {
            r.seen = Math.max(r.seen, usd);
            r.seenAt = now;
          } else if (book.size < 30000) book.set(a, { seen: usd, seenAt: now, at: 0, pos: null });
        }
      });
      await loadSaved(nm).catch(() => {});
      if (nm === name) step();
    },
    stop() {
      this.set(null);
      clearInterval(notify);
    },
    /** 포지션 목록 [{szi, entry, liq, lev, cross, usd}] */
    positions() {
      const out = [];
      for (const r of book.values()) if (r.pos) out.push(r.pos);
      return out;
    },
    stats() {
      let checked = 0;
      let queue = 0;
      let withPos = 0;
      let longSz = 0;
      let shortSz = 0;
      let noLiq = 0;
      for (const r of book.values()) {
        if (r.at) checked++;
        else queue++;
        if (r.pos) {
          withPos++;
          if (r.pos.szi > 0) longSz += r.pos.szi;
          else shortSz -= r.pos.szi;
          if (!r.pos.liq) noLiq++;
        }
      }
      const c = names.ctx.get(name) ?? {};
      return { name, addrs: book.size, checked, queue, withPos, noLiq, longSz, shortSz, oi: c.oi, mark: c.mark, funding: c.funding, cover: coverage(longSz, shortSz, c.oi), asked, err: lastErr };
    },
  };
}
