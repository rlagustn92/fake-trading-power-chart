// 🐋 고래 데이터 작업 칸 (Web Worker, 0.44.0) — 거래소 연결·해석·거르기를 화면과 다른 일꾼에서
// 화면(panel.js)에는 걸러진 고래만 0.25초마다 묶어서 보낸다. 화면이 끄면 이 칸을 통째로 없앤다(terminate) → 남는 연결이 없다.
// 차트 봉 연결(sources/*.js)과는 연결도, 일꾼도 따로다.
//
// 거래소 예절 (같은 IP를 쓰는 차트 봉 연결이 막히지 않게):
//   거래소마다 연결 1개 · 새로 맺기 사이 최소 2초 · 끊기면 1→2→4…최대 60초 기다렸다 다시 · 5분에 12번 넘게 맺으면 그 거래소만 쉼
//   60초 동안 아무것도 안 오면 끊고 다시 (핑을 보내니 정상이면 그 안에 답이 온다)
import { plan, parse, addFill, groupRow, EX_KEYS } from "./parse.js";

const OUT_MAX = 200; // 화면이 바빠서 못 가져가면 오래된 줄부터 버린다
const S = { markets: {}, sec: { trades: false, liqs: false }, exOn: {}, min: { trade: Infinity, liq: Infinity } };
let out = { trades: [], liqs: [], dropped: 0 };
let acked = true;

function push(kind, row) {
  const list = out[kind];
  list.push(row);
  if (list.length > OUT_MAX) {
    list.splice(0, list.length - OUT_MAX);
    out.dropped++;
  }
}

class Conn {
  constructor(ex) {
    this.ex = ex;
    this.ws = null;
    this.key = "";
    this.spec = null;
    this.ctx = null;
    this.state = "off"; // off · wait · connecting · on · retry · rest(쉬는 중) · bad(구독 거절)
    this.err = "";
    this.tries = []; // 맺은 시각들 (5분)
    this.fail = 0;
    this.timer = 0;
    this.openedAt = 0;
    this.lastMsg = 0;
    this.lastPing = 0;
    this.group = null;
    this.groupSeen = 0;
    this.msgs = 0;
  }
  want(key, spec, ctx) {
    if (key === this.key && (this.ws || this.timer || this.state === "bad")) return;
    this.close();
    this.key = key;
    this.spec = spec;
    this.ctx = ctx;
    this.err = "";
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
    } catch (e) {
      this.err = String(e?.message ?? e);
      return this.retry();
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.openedAt = this.lastMsg = this.lastPing = Date.now();
      this.state = "on";
      try {
        for (const m of spec.subs(Math.floor(Date.now() / 1000))) ws.send(m);
      } catch {
        /* 닫히면 onclose가 다시 맺는다 */
      }
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.lastMsg = Date.now();
      this.msgs++;
      this.onData(e.data);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.state !== "bad") this.retry();
    };
    ws.onerror = () => {}; // 곧 onclose가 온다
  }
  retry() {
    this.flush();
    // 1분 넘게 잘 붙어 있다 끊긴 것이면 처음부터 짧게, 아니면 점점 길게
    this.fail = this.openedAt && Date.now() - this.openedAt > 60e3 ? 1 : this.fail + 1;
    this.openedAt = 0;
    this.schedule(Math.min(60e3, 1000 * 2 ** Math.min(this.fail - 1, 6)));
  }
  close() {
    clearTimeout(this.timer);
    this.timer = 0;
    const ws = this.ws;
    this.ws = null;
    this.group = null;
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
    if (this.group && now - this.groupSeen > 150) this.flush();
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
    if (now - this.lastMsg > 60e3) {
      this.err = "60초 동안 소식이 없어 다시 연결";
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
  flush() {
    const g = this.group;
    this.group = null;
    if (g && g.usd >= S.min.trade) push("trades", { ex: this.ex, ...groupRow(g) });
  }
  onData(raw) {
    const r = parse(this.ex, raw, this.ctx);
    if (!r) return;
    if (r.err) {
      this.err = r.err;
      if (r.fatal) {
        this.state = "bad"; // 구독을 거절당함 (종목이 없어졌거나 이름이 바뀜) → 다시 맺지 않는다
        const ws = this.ws;
        this.ws = null;
        try {
          ws?.close();
        } catch {
          /* 무시 */
        }
      }
      return;
    }
    const since = this.openedAt - 3000; // 구독 직후 보내 주는 지난 체결(하이퍼리퀴드)은 뺀다
    const now = Date.now();
    for (const f of r.trades) {
      if (f.t < since) continue;
      const [g, done] = addFill(this.group, f);
      this.group = g;
      this.groupSeen = now;
      if (done && done.usd >= S.min.trade) push("trades", { ex: this.ex, ...groupRow(done) });
    }
    for (const l of r.liqs) if (l.t >= this.openedAt - 60e3 && l.usd >= S.min.liq) push("liqs", { ex: this.ex, ...l });
  }
}

const conns = new Map(EX_KEYS.map((ex) => [ex, new Conn(ex)]));

function apply() {
  for (const [ex, c] of conns) {
    const m = S.markets[ex];
    const spec = m && S.exOn[ex] !== false ? plan(ex, m.inst, S.sec) : null;
    const key = spec ? `${m.inst}|${m.mult}|${S.sec.trades ? 1 : 0}${S.sec.liqs ? 1 : 0}` : "";
    if (!spec) c.close();
    else c.want(key, spec, { inst: m.inst, mult: m.mult });
  }
}

function post() {
  if (!acked || (!out.trades.length && !out.liqs.length)) return;
  acked = false;
  postMessage({ type: "rows", ...out });
  out = { trades: [], liqs: [], dropped: 0 };
}

let statusAt = 0;
setInterval(() => {
  const now = Date.now();
  for (const c of conns.values()) {
    try {
      c.tick(now);
    } catch {
      /* 한 거래소 문제는 그 거래소만 */
    }
  }
  post();
  // 2초마다 상태 = "살아 있음" 신호 (화면은 10초 동안 못 받으면 이 칸을 새로 띄운다)
  if (now - statusAt >= 2000) {
    statusAt = now;
    const st = {};
    for (const [ex, c] of conns) {
      st[ex] = { state: c.state, err: c.err, msgs: c.msgs };
      c.msgs = 0;
    }
    postMessage({ type: "status", st, at: now });
  }
}, 250);

onmessage = (e) => {
  const m = e.data ?? {};
  if (m.type === "ack") {
    acked = true;
  } else if (m.type === "set") {
    if (m.markets) S.markets = m.markets;
    if (m.sec) S.sec = m.sec;
    if (m.exOn) S.exOn = m.exOn;
    if (m.min) S.min = m.min;
    apply();
  }
};

postMessage({ type: "ready" });
