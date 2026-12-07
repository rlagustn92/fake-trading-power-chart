// 영상 순서 그대로: ① 주봉 상승 다이버(확정) → ② 그 바닥 이후 빵덩어리(일봉 RSI ≥ 80, 그 전 60일 동안 70 초과 없음)
// → ③ ①②가 다 보인 뒤 첫 일봉 RSI ≤ 30 (마지막 기회 = 프레임당 한 번) → ④ 마감 주봉 RSI ≥ 70 익절. 손절 없음.
// 비교: 같은 프레임의 아무 날, 이평 프레임. node wanbro4.mjs <data_spot>
import fs from "node:fs";
const src = fs.readFileSync(new URL("./wanbro2.mjs", import.meta.url), "utf8");
const { rsi, divs } = new Function(src.slice(src.indexOf("function rsi"), src.indexOf("const pct")) + "; return { rsi, divs };")();
const DIR = process.argv[2];
const SYMS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT", "LTCUSDT", "LINKUSDT", "DOGEUSDT", "SOLUSDT", "TRXUSDT"];
const SPAN = { "1w": 7 * 86400, "1d": 86400 };
const load = (s, tf) => JSON.parse(fs.readFileSync(`${DIR}/${s}_${tf}.json`)).map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], e: r[0] + SPAN[tf] }));
const sma = (bars, n) => { const o = new Array(bars.length).fill(null); let s = 0; for (let i = 0; i < bars.length; i++) { s += bars[i].c; if (i >= n) s -= bars[i - n].c; if (i >= n - 1) o[i] = s / n; } return o; };
const pct = (x) => (x == null ? "—" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);
const med = (a) => { a = a.filter((x) => x != null); if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const win = (a) => { a = a.filter((x) => x != null); return a.length ? `${Math.round((a.filter((x) => x > 0).length / a.length) * 100)}%` : "—"; };
const day = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const out = [];
const P = (...a) => out.push(a.join(" "));
const fwd = (b, i, k) => (i + k < b.length ? b[i + k].c / b[i].c - 1 : null);
const rows = { seq: [], seqStar: [], simple: [], baseDiv: [], baseMA: [], ma: [] };
const list = [];
for (const s of SYMS) {
  const Wb = load(s, "1w"), Db = load(s, "1d");
  const Wr = rsi(Wb), Dr = rsi(Db), ma20 = sma(Wb, 20), ma50 = sma(Wb, 50), d200 = sma(Db, 200);
  const dv = divs(Wb, Wr, "rsi");
  let w = -1;
  const wOf = Db.map((d) => { while (w + 1 < Wb.length && Wb[w + 1].e <= d.e) w++; return w; });
  // 빵덩어리 날 (80 처음 닿은 날, 그 70 구간 전 60일 깨끗)
  const bread = new Set();
  for (let i = 61; i < Db.length; i++) {
    if (!(Dr[i] >= 70) || Dr[i - 1] >= 70) continue;
    let clean = true;
    for (let k = i - 60; k < i; k++) if (Dr[k] == null || Dr[k] > 70) clean = false;
    if (!clean) continue;
    for (let k = i; k < Db.length && Dr[k] >= 70; k++) if (Dr[k] >= 80) { bread.add(k); break; }
  }
  const hold = (i) => {
    let lo = Infinity;
    for (let x = wOf[i] + 1; x < Wb.length; x++) {
      lo = Math.min(lo, Wb[x].l);
      if (Wr[x] >= 70) return { ret: Wb[x].c / Db[i].c - 1, days: Math.round((Wb[x].e - Db[i].e) / 86400), dd: lo / Db[i].c - 1, at: day(Wb[x].e - 1) };
    }
    const L = Wb[Wb.length - 1];
    return { ret: L.c / Db[i].c - 1, days: Math.round((L.e - Db[i].e) / 86400), dd: lo / Db[i].c - 1, at: "아직" };
  };
  let cur = null, k = 0, used = false, breadSeen = -1;
  for (let i = 1; i < Db.length; i++) {
    const wi = wOf[i];
    if (wi < 0 || Dr[i] == null) continue;
    while (k < dv.length && dv[k].conf <= wi) { cur = dv[k++]; used = false; breadSeen = -1; }
    const f = { 30: fwd(Db, i, 30), 90: fwd(Db, i, 90), 180: fwd(Db, i, 180) };
    const maUp = ma50[wi] != null && Wb[wi].c > ma20[wi] && Wb[wi].c > ma50[wi] && Wr[wi] > 50;
    if (maUp) rows.baseMA.push(f);
    const into30 = Dr[i] <= 30 && !(Dr[i - 1] <= 30);
    if (maUp && into30) rows.ma.push(f);
    if (!cur || cur.kind !== "bull") continue;
    rows.baseDiv.push(f);
    if (into30) rows.simple.push(f);
    // 그 다이버 바닥 주 이후의 빵덩어리
    if (breadSeen < 0) for (let b = i; b >= 0 && Db[b].t >= Wb[cur.b].t; b--) if (bread.has(b)) { breadSeen = b; break; }
    if (breadSeen >= 0 && into30 && !used) {
      used = true;
      const h = hold(i);
      const star = d200[i] && Math.abs(Db[i].c / d200[i] - 1) <= 0.03;
      rows.seq.push({ ...f, h });
      if (star) rows.seqStar.push({ ...f, h });
      list.push(`${s.replace("USDT", "").padEnd(5)} 주봉상다 바닥 ${day(Wb[cur.b].t)} · 빵덩어리 ${day(Db[breadSeen].t)} · 풀롱 ${day(Db[i].t)} 종가 ${+Db[i].c.toPrecision(5)} RSI ${Dr[i].toFixed(1)}${star ? " ★200일" : ""} | 90일 ${pct(f[90])} | 익절 ${h.at} ${h.days}일 ${pct(h.ret)} · 그사이 최저 ${pct(h.dd)}`);
    }
  }
}
const line = (name, a) => P(`${name.padEnd(34)} n=${String(a.length).padStart(5)} | 30일 ${pct(med(a.map((x) => x[30])))} (${win(a.map((x) => x[30]))}) | 90일 ${pct(med(a.map((x) => x[90])))} (${win(a.map((x) => x[90]))}) | 180일 ${pct(med(a.map((x) => x[180])))} (${win(a.map((x) => x[180]))})`);
P("===== 영상 순서 그대로 (주봉 다이버 = RSI 꼭짓점 왼5·오5, 60주 안) · 10개 코인 바이낸스 현물 · 중앙값 (오른 비율) =====");
line("③ 영상 순서 풀롱 (프레임당 첫 번)", rows.seq);
line("   그중 ★ 200일선 ±3%", rows.seqStar);
line("주봉상다 프레임 + 일봉 30 (빵 없이)", rows.simple);
line("기준: 주봉상다 프레임의 아무 날", rows.baseDiv);
line("이평 프레임 + 일봉 30 (명세)", rows.ma);
line("기준: 이평 상승의 아무 날", rows.baseMA);
const hs = rows.seq.map((x) => x.h).filter((h) => h.at !== "아직");
P(`영상 순서 풀롱 → 주봉 RSI 70 익절: 끝난 ${hs.length}번 중앙 ${pct(med(hs.map((h) => h.ret)))}, ${med(hs.map((h) => h.days))}일, 그사이 최저 중앙 ${pct(med(rows.seq.map((x) => x.h.dd)))}, 최악 ${pct(Math.min(...rows.seq.map((x) => x.h.dd)))}`);
P("");
for (const l of list) P(l);
fs.writeFileSync(process.argv[3], out.join("\n"));
console.log(out.join("\n"));
