// 완브로 RSI 규칙 검증 (마감된 봉만, 미래 안 봄). node wanbro.mjs <data_spot dir>
import fs from "node:fs";
const DIR = process.argv[2];
const SYMS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT", "LTCUSDT", "LINKUSDT", "DOGEUSDT", "SOLUSDT", "TRXUSDT"];
const SPAN = { "1w": 7 * 86400, "1d": 86400, "4h": 4 * 3600 };
const load = (s, tf) => JSON.parse(fs.readFileSync(`${DIR}/${s}_${tf}.json`)).map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], e: r[0] + SPAN[tf] }));

function rsi(bars, n = 14) {
  const out = new Array(bars.length).fill(null);
  let au = 0, ad = 0;
  for (let i = 1; i < bars.length; i++) {
    const ch = bars[i].c - bars[i - 1].c;
    const u = Math.max(ch, 0), d = Math.max(-ch, 0);
    if (i <= n) { au += u / n; ad += d / n; if (i < n) continue; }
    else { au = (au * (n - 1) + u) / n; ad = (ad * (n - 1) + d) / n; }
    out[i] = ad === 0 ? 100 : au === 0 ? 0 : 100 - 100 / (1 + au / ad);
  }
  return out;
}
function sma(bars, n) {
  const out = new Array(bars.length).fill(null);
  let s = 0;
  for (let i = 0; i < bars.length; i++) { s += bars[i].c; if (i >= n) s -= bars[i - n].c; if (i >= n - 1) out[i] = s / n; }
  return out;
}
// 낮은 주기 봉의 끝(e) 시점에 마감된 높은 주기 봉 index
function lastClosed(hi, ends) {
  const out = []; let k = -1;
  for (const e of ends) { while (k + 1 < hi.length && hi[k + 1].e <= e) k++; out.push(k); }
  return out;
}
function priceDivs(bars, osc, L = 5, R = 5, maxGap = 60) {
  // 가격 피벗 저점(왼쪽 L 엄격, 오른쪽 R ≤) 끼리 비교. 확인 시점 = 피벗 + R
  const piv = [];
  for (let p = L; p + R < bars.length; p++) {
    let ok = osc[p] != null;
    for (let k = 1; k <= L && ok; k++) if (!(bars[p].l < bars[p - k].l)) ok = false;
    for (let k = 1; k <= R && ok; k++) if (!(bars[p].l <= bars[p + k].l)) ok = false;
    if (ok) piv.push(p);
  }
  const out = [];
  for (let k = 1; k < piv.length; k++) {
    const a = piv[k - 1], b = piv[k];
    if (b - a > maxGap) continue;
    if (bars[b].l < bars[a].l && osc[b] > osc[a]) out.push({ a, b, conf: b + R });
  }
  return out;
}
const wState = (W, w) => {
  if (w < 0 || W.ma50[w] == null || W.rsi[w] == null) return null;
  const c = W.bars[w].c;
  if (c > W.ma20[w] && c > W.ma50[w] && W.rsi[w] > 50) return "up";
  if (c < W.ma20[w] && c < W.ma50[w] && W.rsi[w] < 50) return "down";
  return "neutral";
};
const pct = (x) => (x == null ? "  —  " : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const win = (a) => (a.length ? `${Math.round((a.filter((x) => x > 0).length / a.length) * 100)}%` : "—");
const day = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const dh = (sec) => new Date(sec * 1000).toISOString().slice(0, 13).replace("T", " ") + "h";

const out = [];
const P = (...a) => out.push(a.join(" "));

const all = {};
for (const s of SYMS) {
  const Wb = load(s, "1w"), Db = load(s, "1d"), Hb = load(s, "4h");
  const W = { bars: Wb, rsi: rsi(Wb), ma20: sma(Wb, 20), ma50: sma(Wb, 50) };
  const D = { bars: Db, rsi: rsi(Db), ma200: sma(Db, 200) };
  const H = { bars: Hb, rsi: rsi(Hb) };
  D.w = lastClosed(Wb, Db.map((b) => b.e));
  H.w = lastClosed(Wb, Hb.map((b) => b.e));
  H.d = lastClosed(Db, Hb.map((b) => b.e));
  D.ws = D.w.map((w) => wState(W, w));
  H.ws = H.w.map((w) => wState(W, w));
  all[s] = { W, D, H };
}

// ---------- 일봉 이벤트 ----------
const HZ = [7, 30, 90, 180];
function fwdD(D, i) {
  const b = D.bars, e = b[i].c;
  const r = {};
  for (const k of HZ) r[k] = i + k < b.length ? b[i + k].c / e - 1 : null;
  let lo = Infinity, hi = -Infinity;
  for (let k = 1; k <= 90 && i + k < b.length; k++) { lo = Math.min(lo, b[i + k].l); hi = Math.max(hi, b[i + k].h); }
  r.dd90 = lo === Infinity ? null : lo / e - 1;
  lo = Infinity;
  for (let k = 1; k <= 30 && i + k < b.length; k++) lo = Math.min(lo, b[i + k].l);
  r.dd30 = lo === Infinity ? null : lo / e - 1;
  return r;
}
// 주봉 RSI(마감) ≥ 70 까지 들고 가기
function holdTP(S, i) {
  const { W, D } = S;
  const e = D.bars[i].c, t0 = D.bars[i].e;
  let lo = Infinity;
  let w = W.bars.findIndex((x) => x.e > t0);
  if (w < 0) return null;
  for (; w < W.bars.length; w++) {
    lo = Math.min(lo, W.bars[w].l);
    if (W.rsi[w] != null && W.rsi[w] >= 70) return { ret: W.bars[w].c / e - 1, days: Math.round((W.bars[w].e - t0) / 86400), dd: lo / e - 1, done: true, at: day(W.bars[w].e - 1) };
  }
  const last = W.bars[W.bars.length - 1];
  return { ret: last.c / e - 1, days: Math.round((last.e - t0) / 86400), dd: lo / e - 1, done: false, at: "아직" };
}
function summarize(name, evs) {
  const line = [name.padEnd(30), `n=${String(evs.length).padStart(3)}`];
  for (const k of HZ) {
    const a = evs.map((x) => x.f[k]).filter((x) => x != null);
    line.push(`${k}일 중앙 ${pct(med(a))} 평균 ${pct(mean(a))} 오름 ${win(a)}`.padEnd(40));
  }
  const d30 = evs.map((x) => x.f.dd30).filter((x) => x != null);
  line.push(`30일 안 최저 중앙 ${pct(med(d30))}`);
  P(line.join(" | "));
}

const groups = { green: [], red: [], neutralOS: [], baseUp: [], baseDown: [], baseAll: [], bread: [], trap2: [] };
const greenList = [];
const breadList = [];
for (const s of SYMS) {
  const S = all[s], { D } = S;
  for (let i = 1; i < D.bars.length; i++) {
    const ws = D.ws[i], r = D.rsi[i];
    if (ws == null || r == null) continue;
    const f = fwdD(D, i);
    groups.baseAll.push({ s, i, f });
    if (ws === "up") groups.baseUp.push({ s, i, f });
    if (ws === "down") groups.baseDown.push({ s, i, f });
    const was = D.rsi[i - 1] != null && D.rsi[i - 1] <= 30 && D.ws[i - 1] === ws;
    if (r <= 30 && !was) {
      const ev = { s, i, f, ws };
      if (ws === "up") { groups.green.push(ev); greenList.push(ev); }
      else if (ws === "down") groups.red.push(ev);
      else groups.neutralOS.push(ev);
    }
    // 함정2: 주봉 상승 + 일봉 RSI ≥ 80 이틀 연속 (처음 날)
    if (ws === "up" && r >= 80 && D.rsi[i - 1] >= 80 && !(D.rsi[i - 2] >= 80)) groups.trap2.push({ s, i, f });
  }
  // 빵덩어리: 70 이상 구간 시작 s0 전 60일 동안 70 초과 없음 → 그 구간 안에서 80 이상 또는 둘째 날
  for (let s0 = 61; s0 < D.bars.length; s0++) {
    if (!(D.rsi[s0] >= 70) || D.rsi[s0 - 1] >= 70) continue;
    let clean = true;
    for (let k = s0 - 60; k < s0; k++) if (D.rsi[k] == null || D.rsi[k] > 70) clean = false;
    if (!clean) continue;
    for (let k = s0; k < D.bars.length && D.rsi[k] >= 70; k++) {
      if (D.rsi[k] >= 80 || k >= s0 + 1) { const ev = { s, i: k, f: fwdD(D, k), ws: D.ws[k] }; groups.bread.push(ev); breadList.push(ev); break; }
    }
  }
}

P("===== 완브로 RSI 규칙 검증: 바이낸스 현물 10개 코인 (BTC ETH BNB XRP ADA LTC LINK DOGE SOL TRX), 2017~2026-12-05 =====");
P("주봉 상태 = 마감된 주봉 기준 (종가>20·50주선 & 주봉RSI>50 = 상승, 모두 반대 = 하락). 진입 = 신호 난 날 일봉 종가. 수수료 없음.");
P("");
P("--- 일봉 이벤트 (처음 들어간 날) vs 기준 ---");
summarize("초록: 주봉상승+일봉RSI≤30", groups.green);
summarize("빨강: 주봉하락+일봉RSI≤30", groups.red);
summarize("중립+일봉RSI≤30", groups.neutralOS);
summarize("빵덩어리", groups.bread);
summarize("함정2: 주봉상승+80 이틀", groups.trap2);
summarize("기준: 주봉상승 모든 날", groups.baseUp);
summarize("기준: 주봉하락 모든 날", groups.baseDown);
summarize("기준: 모든 날", groups.baseAll);
P("");
for (const only of [["BTCUSDT"], ["BTCUSDT", "ETHUSDT"]]) {
  const f = (g) => g.filter((x) => only.includes(x.s));
  P(`--- ${only.join("+")} 만 ---`);
  summarize("초록", f(groups.green)); summarize("빨강", f(groups.red)); summarize("빵덩어리", f(groups.bread));
  summarize("기준: 주봉상승 모든 날", f(groups.baseUp)); summarize("기준: 모든 날", f(groups.baseAll));
}
P("");
P("--- 초록(인생 풀롱) 하나하나: 진입 → 주봉 RSI(마감) 70 이상에서 익절 ---");
P("코인       날짜        종가        일봉RSI  200일선과  30일 안 최저  90일 뒤   익절일        들고간 날  익절 수익  들고 있는 동안 최저  같은 기간 그냥 보유와 같음");
for (const ev of greenList) {
  const S = all[ev.s], b = S.D.bars[ev.i];
  const h = holdTP(S, ev.i);
  const ma = S.D.ma200[ev.i];
  P(`${ev.s.replace("USDT", "").padEnd(6)} ${day(b.t)} ${String(+b.c.toPrecision(6)).padStart(10)}  ${S.D.rsi[ev.i].toFixed(1).padStart(5)}   ${ma ? pct(b.c / ma - 1).padStart(7) : "   —   "}   ${pct(ev.f.dd30).padStart(7)}   ${pct(ev.f[90]).padStart(7)}   ${h.at.padEnd(11)} ${String(h.days).padStart(5)}일  ${pct(h.ret).padStart(8)}  ${pct(h.dd).padStart(8)}`);
}
// 초록 이벤트를 14일 안 묶음으로
const epi = [];
for (const ev of greenList) {
  const last = epi.length && epi[epi.length - 1];
  if (last && last.s === ev.s && ev.i - last.i <= 14) continue;
  epi.push(ev);
}
P(`묶음(14일 안 같은 코인 = 1번): ${epi.length}번`);
const hold = epi.map((ev) => holdTP(all[ev.s], ev.i)).filter(Boolean);
P(`익절까지: 끝난 것 ${hold.filter((h) => h.done).length}번, 수익 중앙 ${pct(med(hold.filter((h) => h.done).map((h) => h.ret)))}, 들고 간 날 중앙 ${med(hold.filter((h) => h.done).map((h) => h.days))}일, 그동안 최저 중앙 ${pct(med(hold.map((h) => h.dd)))}, 최악 ${pct(Math.min(...hold.map((h) => h.dd)))}`);
const star = epi.filter((ev) => { const S = all[ev.s]; const ma = S.D.ma200[ev.i]; return ma && Math.abs(S.D.bars[ev.i].c / ma - 1) <= 0.03; });
P(`★ 200일선 ±3% 겹친 묶음: ${star.length}번 → ${star.map((ev) => `${ev.s.replace("USDT", "")} ${day(all[ev.s].D.bars[ev.i].t)} 90일 ${pct(ev.f[90])}`).join(", ") || "없음"}`);
P("");
P("--- 빵덩어리 (BTC·ETH) ---");
for (const ev of breadList.filter((x) => x.s === "BTCUSDT" || x.s === "ETHUSDT")) {
  const S = all[ev.s];
  P(`${ev.s.replace("USDT", "").padEnd(4)} ${day(S.D.bars[ev.i].t)} RSI ${S.D.rsi[ev.i].toFixed(1)} 주봉 ${ev.ws}  30일 ${pct(ev.f[30])}  90일 ${pct(ev.f[90])}  180일 ${pct(ev.f[180])}`);
}

// ---------- 4시간봉 이벤트 ----------
P("");
P("--- 4시간봉 이벤트 (진입 = 그 4시간봉 종가) ---");
const H_HZ = [6, 18, 42]; // 1일, 3일, 7일
function fwdH(H, j) {
  const b = H.bars, e = b[j].c, r = {};
  for (const k of H_HZ) r[k] = j + k < b.length ? b[j + k].c / e - 1 : null;
  let hi = -Infinity, lo = Infinity;
  for (let k = 1; k <= 12 && j + k < b.length; k++) { hi = Math.max(hi, b[j + k].h); lo = Math.min(lo, b[j + k].l); }
  r.up2 = hi === -Infinity ? null : hi / e - 1;
  r.dn2 = lo === Infinity ? null : lo / e - 1;
  return r;
}
function sumH(name, evs) {
  const line = [name.padEnd(34), `n=${String(evs.length).padStart(5)}`];
  for (const k of H_HZ) {
    const a = evs.map((x) => x.f[k]).filter((x) => x != null);
    line.push(`${k / 6}일 중앙 ${pct(med(a))} 평균 ${pct(mean(a))} 오름 ${win(a)}`.padEnd(38));
  }
  const u = evs.map((x) => x.f.up2).filter((x) => x != null);
  const d = evs.map((x) => x.f.dn2).filter((x) => x != null);
  line.push(`2일 안 최고 중앙 ${pct(med(u))} 최저 중앙 ${pct(med(d))}`);
  P(line.join(" | "));
}
const hg = { yellow: [], ddm: [], bullUp: [], baseUp: [], baseDown: [] };
const frame = { made: 0, broken: 0, brokenThenD30: 0, notBroken: [] };
for (const s of SYMS) {
  const S = all[s], { H, D } = S;
  const divs = priceDivs(H.bars, H.rsi);
  const confAt = new Map(divs.map((d) => [d.conf, d]));
  let zone = null; // 노랑 눌림 구간
  for (let j = 1; j < H.bars.length; j++) {
    const ws = H.ws[j], r = H.rsi[j], di = H.d[j];
    const dr = di >= 0 ? D.rsi[di] : null;
    if (ws == null || r == null || dr == null) continue;
    const f = fwdH(H, j);
    if (ws === "up") hg.baseUp.push({ f });
    if (ws === "down") hg.baseDown.push({ f });
    const yel = ws === "up" && r <= 30 && dr > 30;
    const prevYel = H.ws[j - 1] === "up" && H.rsi[j - 1] <= 30 && (H.d[j - 1] >= 0 ? D.rsi[H.d[j - 1]] > 30 : false);
    if (yel && !prevYel) hg.yellow.push({ f });
    const dv = confAt.get(j);
    if (dv && ws === "down") hg.ddm.push({ f });
    if (dv && ws === "up") hg.bullUp.push({ f });
    // 4H 프레임 저점: 노랑 시작 ~ 4H RSI 30 위로
    if (yel && !zone) zone = { lo: H.bars[j].l, dmin: dr };
    if (zone) {
      zone.lo = Math.min(zone.lo, H.bars[j].l);
      zone.dmin = Math.min(zone.dmin, dr);
      if (r > 30) {
        if (zone.dmin > 30) {
          frame.made++;
          // 30일(180봉) 안에 그 저점을 저가로 깨는가, 깬 뒤 30일 안에 일봉 RSI ≤ 30 이 오는가
          let brokeAt = -1;
          for (let k = j + 1; k <= j + 180 && k < H.bars.length; k++) if (H.bars[k].l < zone.lo) { brokeAt = k; break; }
          if (brokeAt >= 0) {
            frame.broken++;
            let hit = false;
            for (let k = brokeAt; k <= brokeAt + 180 && k < H.bars.length; k++) { const dd = H.d[k] >= 0 ? D.rsi[H.d[k]] : null; if (dd != null && dd <= 30) { hit = true; break; } }
            if (hit) frame.brokenThenD30++;
          } else if (j + 180 < H.bars.length) frame.notBroken.push(H.bars[j + 180].c / H.bars[j].c - 1);
        }
        zone = null;
      }
    }
  }
}
sumH("노랑: 주봉상승+4H RSI≤30+일봉>30", hg.yellow);
sumH("기준: 주봉상승 모든 4H봉", hg.baseUp);
sumH("회색(똥일멸): 주봉하락+4H 상승다이버", hg.ddm);
sumH("기준: 주봉하락 모든 4H봉", hg.baseDown);
sumH("참고: 주봉상승+4H 상승다이버", hg.bullUp);
P(`4H 프레임 저점 후보선: ${frame.made}번 생김 → 30일 안에 깨짐 ${frame.broken}번 (${Math.round((frame.broken / frame.made) * 100)}%), 깬 뒤 30일 안 일봉 RSI≤30 옴 ${frame.brokenThenD30}번 (${Math.round((frame.brokenThenD30 / Math.max(1, frame.broken)) * 100)}%), 안 깨진 것의 30일 뒤 중앙 ${pct(med(frame.notBroken))}`);

// ---------- 주봉 RSI ≥ 70 (풀 TP) ----------
P("");
P("--- 풀 TP: 주봉 RSI(마감)가 70을 처음 넘은 주의 종가 이후 ---");
const tp = { all: [], btc: [] };
const wbase = [];
for (const s of SYMS) {
  const { W } = all[s];
  for (let w = 1; w < W.bars.length; w++) {
    const f = {};
    for (const k of [4, 13, 26]) f[k] = w + k < W.bars.length ? W.bars[w + k].c / W.bars[w].c - 1 : null;
    if (W.rsi[w] != null) wbase.push({ f });
    if (W.rsi[w] >= 70 && !(W.rsi[w - 1] >= 70)) { tp.all.push({ f, s, w }); if (s === "BTCUSDT") tp.btc.push({ f, s, w }); }
  }
}
const sumW = (name, evs) => P([name.padEnd(30), `n=${evs.length}`, ...[4, 13, 26].map((k) => { const a = evs.map((x) => x.f[k]).filter((x) => x != null); return `${k}주 중앙 ${pct(med(a))} 오름 ${win(a)}`; })].join(" | "));
sumW("주봉 RSI 70 첫 돌파", tp.all);
sumW("기준: 모든 주", wbase);
P("BTC: " + tp.btc.map((x) => `${day(all.BTCUSDT.W.bars[x.w].t)}(13주 ${pct(x.f[13])})`).join(", "));

// ---------- 확인 요청: BTC 2026-11 ----------
P("");
P("--- 확인: BTC 2026-11-01 ~ 2026-12-05 (일봉 마감 기준) ---");
{
  const S = all.BTCUSDT, { D, W } = S;
  for (let i = 0; i < D.bars.length; i++) {
    const b = D.bars[i];
    if (b.t < Date.UTC(2026, 9, 25) / 1000) continue;
    const w = D.w[i];
    const wb = W.bars[w];
    // 그날 4시간봉 RSI 최저
    const hs = S.H.bars.map((h, j) => (h.t >= b.t && h.e <= b.e ? S.H.rsi[j] : null)).filter((x) => x != null);
    P(`${day(b.t)} 종가 ${b.c.toFixed(0).padStart(6)} 일봉RSI ${D.rsi[i].toFixed(1).padStart(4)} 200일선 ${D.ma200[i].toFixed(0)} (${pct(b.c / D.ma200[i] - 1)}) | 마감 주봉 ${day(wb.t)}: 종가 ${wb.c.toFixed(0)} 20주 ${W.ma20[w].toFixed(0)} 50주 ${W.ma50[w].toFixed(0)} 주봉RSI ${W.rsi[w].toFixed(1)} → ${D.ws[i]} | 4H RSI 최저 ${Math.min(...hs).toFixed(1)}`);
  }
  // 진행 중 주봉
  const lw = W.bars.length - 1;
  P(`(마지막 마감 주봉 ${day(W.bars[lw].t)} 종가 ${W.bars[lw].c.toFixed(0)} 주봉RSI ${W.rsi[lw].toFixed(1)})`);
}
fs.writeFileSync(process.argv[3], out.join("\n"));
console.log(out.join("\n"));
