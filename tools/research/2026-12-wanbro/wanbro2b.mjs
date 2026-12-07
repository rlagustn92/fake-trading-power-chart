// 영상식 "주봉 프레임" = 가장 최근에 확정된 주봉 다이버전스(상다 → 상승, 하다 → 하락) 로 초록/빨강을 다시 셈.
// 빵덩어리 80 만 vs 70 이틀. node wanbro2.mjs <data_spot dir>
import fs from "node:fs";
const DIR = process.argv[2];
const SYMS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT", "LTCUSDT", "LINKUSDT", "DOGEUSDT", "SOLUSDT", "TRXUSDT"];
const SPAN = { "1w": 7 * 86400, "1d": 86400 };
const load = (s, tf) => JSON.parse(fs.readFileSync(`${DIR}/${s}_${tf}.json`)).map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], e: r[0] + SPAN[tf] }));
function rsi(bars, n = 14) {
  const out = new Array(bars.length).fill(null);
  let au = 0, ad = 0;
  for (let i = 1; i < bars.length; i++) {
    const ch = bars[i].c - bars[i - 1].c, u = Math.max(ch, 0), d = Math.max(-ch, 0);
    if (i <= n) { au += u / n; ad += d / n; if (i < n) continue; } else { au = (au * (n - 1) + u) / n; ad = (ad * (n - 1) + d) / n; }
    out[i] = ad === 0 ? 100 : au === 0 ? 0 : 100 - 100 / (1 + au / ad);
  }
  return out;
}
const sma = (bars, n) => { const o = new Array(bars.length).fill(null); let s = 0; for (let i = 0; i < bars.length; i++) { s += bars[i].c; if (i >= n) s -= bars[i - n].c; if (i >= n - 1) o[i] = s / n; } return o; };
// 피벗: by = "price"(가격 꼭짓점) | "rsi"(RSI 꼭짓점, 트레이딩뷰 기본 RSI Divergence 와 같은 방식)
function divs(bars, osc, by, L = 5, R = 5, maxGap = 60) {
  const out = [];
  for (const low of [true, false]) {
    const val = (i) => (by === "price" ? (low ? bars[i].l : bars[i].h) : osc[i]);
    const piv = [];
    for (let p = L; p + R < bars.length; p++) {
      if (osc[p] == null) continue;
      let ok = true;
      for (let k = 1; k <= L && ok; k++) if (low ? !(val(p) < val(p - k)) : !(val(p) > val(p - k))) ok = false;
      for (let k = 1; k <= R && ok; k++) if (low ? !(val(p) <= val(p + k)) : !(val(p) >= val(p + k))) ok = false;
      if (ok) piv.push(p);
    }
    for (let k = 1; k < piv.length; k++) {
      const a = piv[k - 1], b = piv[k];
      if (b - a > maxGap || b - a < 2) continue;
      if (low && bars[b].l < bars[a].l && osc[b] > osc[a]) out.push({ kind: "bull", b, conf: b + R });
      if (!low && bars[b].h > bars[a].h && osc[b] < osc[a]) out.push({ kind: "bear", b, conf: b + R });
    }
  }
  return out.sort((x, y) => x.conf - y.conf);
}
const pct = (x) => (x == null ? "  —  " : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const win = (a) => (a.length ? `${Math.round((a.filter((x) => x > 0).length / a.length) * 100)}%` : "—");
const day = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const out = [];
const P = (...a) => out.push(a.join(" "));
function fwd(b, i) { const e = b[i].c, r = {}; for (const k of [7, 30, 90, 180]) r[k] = i + k < b.length ? b[i + k].c / e - 1 : null; let lo = Infinity; for (let k = 1; k <= 30 && i + k < b.length; k++) lo = Math.min(lo, b[i + k].l); r.dd30 = lo === Infinity ? null : lo / e - 1; return r; }
function sum(name, evs) {
  const line = [name.padEnd(36), `n=${String(evs.length).padStart(4)}`];
  for (const k of [7, 30, 90, 180]) { const a = evs.map((x) => x.f[k]).filter((x) => x != null); line.push(`${k}일 중앙 ${pct(med(a))} 오름 ${win(a)}`.padEnd(26)); }
  line.push(`30일 안 최저 중앙 ${pct(med(evs.map((x) => x.f.dd30).filter((x) => x != null)))}`);
  P(line.join(" | "));
}
const G = {};
const add = (k, v) => (G[k] ||= []).push(v);
const btcList = {};
for (const s of SYMS) {
  const Wb = load(s, "1w"), Db = load(s, "1d");
  const Wr = rsi(Wb), Dr = rsi(Db), ma20 = sma(Wb, 20), ma50 = sma(Wb, 50);
  const frames = {};
  for (const by of ["price", "rsi"]) {
    const dv = divs(Wb, Wr, by);
    // 주봉 w 마감 시점의 프레임 = conf ≤ w 인 마지막 다이버전스 종류
    const fr = new Array(Wb.length).fill(null);
    let k = 0, cur = null;
    for (let w = 0; w < Wb.length; w++) { while (k < dv.length && dv[k].conf <= w) cur = dv[k++].kind; fr[w] = cur; }
    frames[by] = fr;
  }
  const maFrame = Wb.map((b, w) => (ma50[w] == null || Wr[w] == null ? null : b.c > ma20[w] && b.c > ma50[w] && Wr[w] > 50 ? "bull" : b.c < ma20[w] && b.c < ma50[w] && Wr[w] < 50 ? "bear" : "neutral"));
  let w = -1;
  const wOf = Db.map((d) => { while (w + 1 < Wb.length && Wb[w + 1].e <= d.e) w++; return w; });
  for (let i = 1; i < Db.length; i++) {
    const wi = wOf[i];
    if (wi < 0 || Dr[i] == null) continue;
    const f = fwd(Db, i);
    const into30 = Dr[i] <= 30 && !(Dr[i - 1] <= 30);
    const both = maFrame.map((m, k) => (m === "bull" && frames.rsi[k] === "bull" ? "bull" : m === "bear" && frames.rsi[k] === "bear" ? "bear" : null));
    for (const [name, fr] of [["이평(명세)", maFrame], ["둘 다(이평+주봉 다이버 RSI)", both], ["주봉 다이버(가격 꼭짓점)", frames.price], ["주봉 다이버(RSI 꼭짓점)", frames.rsi]]) {
      const st = fr[wi];
      if (!into30 || st == null) continue;
      if (st === "bull") { add(`초록 · ${name}`, { f }); if (s === "BTCUSDT") (btcList[name] ||= []).push(`${day(Db[i].t)}(90일 ${pct(f[90])})`); }
      if (st === "bear") add(`빨강 · ${name}`, { f });
    }
    // 빵덩어리 두 가지 (70 이상 구간 시작 전 60일 깨끗)
    if (Dr[i] >= 70 && !(Dr[i - 1] >= 70) && i > 61) {
      let clean = true;
      for (let k = i - 60; k < i; k++) if (Dr[k] == null || Dr[k] > 70) clean = false;
      if (clean) {
        let hit70 = -1, hit80 = -1;
        for (let k = i; k < Db.length && Dr[k] >= 70; k++) { if (hit70 < 0 && (Dr[k] >= 80 || k >= i + 1)) hit70 = k; if (hit80 < 0 && Dr[k] >= 80) hit80 = k; }
        if (hit70 >= 0) add("빵덩어리 (80 또는 70 이틀, 명세)", { f: fwd(Db, hit70) });
        if (hit80 >= 0) add("빵덩어리 (80 이상만, 영상)", { f: fwd(Db, hit80) });
        if (hit70 >= 0 && hit80 < 0) add("  ㄴ 70 이틀이지만 80은 못 감", { f: fwd(Db, hit70) });
      }
    }
    add("기준: 모든 날", { f });
  }
}
P("===== 주봉 방향을 무엇으로 보나: 10개 코인, 일봉 RSI가 30 아래로 처음 들어간 날 =====");
for (const k of Object.keys(G).filter((k) => k.startsWith("초록"))) sum(k, G[k]);
for (const k of Object.keys(G).filter((k) => k.startsWith("빨강"))) sum(k, G[k]);
P("");
for (const k of Object.keys(G).filter((k) => k.includes("빵덩어리") || k.includes("ㄴ"))) sum(k, G[k]);
sum("기준: 모든 날", G["기준: 모든 날"]);
P("");
for (const [k, v] of Object.entries(btcList)) P(`BTC 초록 · ${k}: ${v.join(", ")}`);
fs.writeFileSync(process.argv[3], out.join("\n"));
console.log(out.join("\n"));
