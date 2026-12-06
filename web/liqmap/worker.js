// 🎯 청산 지도 작업 칸 (Web Worker, 0.55.0) — 소켓은 전부 여기서 (차트 봉 연결 · 🐋 고래 일꾼과 따로)
//   rec: 바이낸스 전 종목 청산(!forceOrder@arr, 소켓 1개) + OKX 전 종목 청산(liquidation-orders SWAP, 소켓 1개) → 2초마다 묶어서 화면으로
//   hl : 하이퍼리퀴드 체결(그 코인 하나) → 체결에 찍힌 주소를 2초마다 묶어서 화면으로 (화면이 주소마다 포지션을 물어본다)
// 거래소 예절은 🐋와 같다: 거래소마다 연결 1개 · 새로 맺기 사이 2초 · 끊기면 1→2→4…60초 · 5분에 12번 넘게 맺으면 쉼
import { parseBinanceLiq, parseOkxLiq, hlTradeUsers } from "./calc.js";

const S = { rec: false, hl: null, ctv: new Map() };
let liqs = [];
const addrs = new Map(); // 주소 → 이번 2초 동안 가장 큰 체결 달러

const SPEC = {
  // 청산이 몇 분씩 없을 때도 살아 있는지 알게 BTC 표시 가격(3초마다)을 같이 받는다 (🐋와 같은 방법). 시세 소켓은 /market/ 길 (앱의 다른 바이낸스 소켓과 같음; /stream만 쓰면 연결은 되는데 글이 안 온다)
  binance: () => ({ url: "wss://fstream.binance.com/market/stream?streams=!forceOrder@arr/btcusdt@markPrice", subs: () => [], silent: 60e3 }),
  okx: () => ({ url: "wss://ws.okx.com/ws/v5/public", subs: () => [JSON.stringify({ op: "subscribe", args: [{ channel: "liquidation-orders", instType: "SWAP" }] })], ping: () => "ping", pingMs: 20e3, silent: 60e3 }),
  hl: (name) => ({
    url: "wss://api.hyperliquid.xyz/ws",
    subs: () => [JSON.stringify({ method: "subscribe", subscription: { type: "trades", coin: name } })],
    ping: () => JSON.stringify({ method: "ping" }),
    pingMs: 30e3,
    silent: 90e3,
  }),
};

class Conn {
  constructor(ex, onData) {
    this.ex = ex;
    this.onData = onData;
    this.ws = null;
    this.key = "";
    this.spec = null;
    this.state = "off";
    this.tries = [];
    this.fail = 0;
    this.timer = 0;
    this.openedAt = 0;
    this.lastMsg = 0;
    this.lastPing = 0;
    this.msgs = 0;
  }
  want(key, spec) {
    if (key === this.key && (this.ws || this.timer)) return;
    this.close();
    this.key = key;
    this.spec = spec;
    this.fail = 0;
    if (spec) this.schedule(0);
  }
  schedule(delay) {
    clearTimeout(this.timer);
    const now = Date.now();
    this.tries = this.tries.filter((t) => now - t < 300e3);
    let wait = delay;
    const last = this.tries[this.tries.length - 1];
    if (last) wait = Math.max(wait, last + 2000 - now);
    if (this.tries.length >= 12) wait = Math.max(wait, this.tries[0] + 300e3 - now);
    this.state = this.tries.length >= 12 ? "rest" : delay > 0 ? "retry" : "wait";
    this.timer = setTimeout(() => {
      this.timer = 0;
      this.open();
    }, Math.max(0, wait));
  }
  open() {
    const spec = this.spec;
    if (!spec) return;
    this.tries.push(Date.now());
    this.state = "connecting";
    let ws;
    try {
      ws = new WebSocket(spec.url);
    } catch {
      return this.retry();
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.openedAt = this.lastMsg = this.lastPing = Date.now();
      this.state = "on";
      try {
        for (const m of spec.subs()) ws.send(m);
      } catch {
        /* 닫히면 onclose가 다시 맺는다 */
      }
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.lastMsg = Date.now();
      this.msgs++;
      try {
        this.onData(e.data, this);
      } catch {
        /* 글 하나가 이상해도 계속 */
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.retry();
    };
    ws.onerror = () => {};
  }
  retry() {
    this.fail = this.openedAt && Date.now() - this.openedAt > 60e3 ? 1 : this.fail + 1;
    this.openedAt = 0;
    this.schedule(Math.min(60e3, 1000 * 2 ** Math.min(this.fail - 1, 6)));
  }
  close() {
    clearTimeout(this.timer);
    this.timer = 0;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* 이미 닫힘 */
      }
    }
    this.state = "off";
    this.key = "";
    this.spec = null;
  }
  tick(now) {
    if (!this.ws || this.state !== "on") return;
    const sp = this.spec;
    if (sp.ping && now - this.lastPing >= sp.pingMs) {
      this.lastPing = now;
      try {
        this.ws.send(sp.ping());
      } catch {
        /* 닫히는 중 */
      }
    }
    if (now - this.lastMsg > sp.silent) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {
        /* 무시 */
      }
      this.retry();
    }
  }
}

const conns = {
  binance: new Conn("binance", (raw) => {
    for (const r of parseBinanceLiq(raw)) liqs.push(r);
  }),
  okx: new Conn("okx", (raw) => {
    for (const r of parseOkxLiq(raw, S.ctv)) liqs.push(r);
  }),
  // 구독하자마자 오는 지난 체결도 쓴다: 주소 찾기에는 지난 체결도 쓸모 있다
  hl: new Conn("hl", (raw) => {
    for (const [a, usd] of hlTradeUsers(raw, S.hl)) if (!(addrs.get(a) >= usd)) addrs.set(a, usd);
  }),
};

function apply() {
  if (S.rec) {
    conns.binance.want("rec", SPEC.binance());
    conns.okx.want("rec", S.ctv.size ? SPEC.okx() : null);
  } else {
    conns.binance.close();
    conns.okx.close();
  }
  if (S.hl) conns.hl.want(`hl|${S.hl}`, SPEC.hl(S.hl));
  else conns.hl.close();
}

let statusAt = 0;
setInterval(() => {
  const now = Date.now();
  for (const c of Object.values(conns)) {
    try {
      c.tick(now);
    } catch {
      /* 그 거래소만 */
    }
  }
  if (liqs.length) {
    postMessage({ type: "liqs", rows: liqs });
    liqs = [];
  }
  if (addrs.size) {
    postMessage({ type: "addrs", list: [...addrs] });
    addrs.clear();
  }
  if (now - statusAt >= 5000) {
    statusAt = now;
    const st = {};
    for (const [k, c] of Object.entries(conns)) {
      st[k] = { state: c.state, msgs: c.msgs };
      c.msgs = 0;
    }
    postMessage({ type: "status", st, at: now });
  }
}, 2000);

onmessage = (e) => {
  const m = e.data ?? {};
  if (m.type !== "set") return;
  if ("rec" in m) S.rec = !!m.rec;
  if ("hl" in m) S.hl = m.hl || null;
  if (m.ctv) S.ctv = new Map(m.ctv);
  apply();
};

postMessage({ type: "ready" });
