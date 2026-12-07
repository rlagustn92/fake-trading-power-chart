// 박스 이탈 순간에 CCI · 모멘텀(하벨 대용) · KAMA가 진짜/가짜, 방향을 가려 주는가
// 미리 정한 규칙 (결과 보고 바꾸지 않음):
//  박스 = 앱 Auto Box scanBoxes (touch 3 = 앱 기본, 나머지 기본값). 이벤트 = 박스 밖 첫 종가 (out).
//  진짜 = 3봉 안에 박스 안으로 안 돌아옴 (앱 정의). 거래 = out 봉 종가에 이탈 방향 진입,
//  손절 = 박스 가운데 닿음, 목표 = 끝 + 박스 높이, 시간 = max(20, 박스 길이)봉, 같은 봉 둘 다 = 손절.
//  수수료 = 왕복 0.12% (시장가 0.05% × 2 + 미끄러짐 0.01% × 2).
//  CCI 20 hlc3 · 하벨 대용 A = (종가 − EMA20) / ATR14 · 대용 B = 10봉 변화 ÷ (1봉 변화 표준편차 × √10, 100봉)
//  KAMA 10·2·30 (트레이딩뷰 기본)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [, , DATA, WEB] = process.argv;
const { scanBoxes } = await import(pathToFileURL(path.join(WEB, "indicators/box.js")).href);

function cci(b, n = 20) {
  const tp = b.map((x) => (x.h + x.l + x.c) / 3), out = new Array(b.length).fill(NaN);
  for (let i = n - 1; i < b.length; i++) {
    let s = 0; for (let k = i - n + 1; k <= i; k++) s += tp[k];
    const m = s / n; let d = 0; for (let k = i - n + 1; k <= i; k++) d += Math.abs(tp[k] - m);
    d /= n; out[i] = d > 0 ? (tp[i] - m) / (0.015 * d) : 0;
  }
  return out;
}
function ema(v, n) { const a = 2 / (n + 1), o = []; let e = v[0]; for (let i = 0; i < v.length; i++) { e = i ? e + a * (v[i] - e) : v[0]; o.push(e); } return o; }
function atrArr(b, n = 14) { const o = []; let a = NaN; for (let i = 0; i < b.length; i++) { const tr = i ? Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c)) : b[i].h - b[i].l; a = i < n ? (i ? (a * i + tr) / (i + 1) : tr) : (a * (n - 1) + tr) / n; o.push(a); } return o; }
function kama(c, n = 10, f = 2, s = 30) {
  const fa = 2 / (f + 1), sa = 2 / (s + 1), o = new Array(c.length).fill(NaN); let k = c[n];
  for (let i = n; i < c.length; i++) {
    let vol = 0; for (let j = i - n + 1; j <= i; j++) vol += Math.abs(c[j] - c[j - 1]);
    const er = vol > 0 ? Math.abs(c[i] - c[i - n]) / vol : 0, sc = (er * (fa - sa) + sa) ** 2;
    k = i === n ? c[i] : k + sc * (c[i] - k); o[i] = k;
  }
  return o;
}
function momZ(c, n = 10, w = 100) {
  const o = new Array(c.length).fill(NaN);
  for (let i = w + 1; i < c.length; i++) {
    let s = 0, s2 = 0; for (let j = i - w + 1; j <= i; j++) { const d = c[j] - c[j - 1]; s += d; s2 += d * d; }
    const sd = Math.sqrt(Math.max(0, s2 / w - (s / w) ** 2)); o[i] = sd > 0 ? (c[i] - c[i - n]) / (sd * Math.sqrt(n)) : 0;
  }
  return o;
}
const FEE = 0.0012;
function trade(b, i, d, box) {
  const H = box.hi - box.lo, mid = (box.hi + box.lo) / 2, entry = b[i].c;
  const goal = d > 0 ? box.hi + H : box.lo - H, risk = Math.abs(entry - mid);
  if (!(risk > 0)) return null;
  const T = Math.max(20, box.end - box.start), feeR = (FEE * entry) / risk;
  for (let k = i + 1; k <= Math.min(b.length - 1, i + T); k++) {
    const x = b[k];
    if (d > 0 ? x.l <= mid : x.h >= mid) { const px = d > 0 ? Math.min(x.o, mid) : Math.max(x.o, mid); return { R: ((px - entry) * d) / risk, feeR, how: "stop" }; }
    if (d > 0 ? x.h >= goal : x.l <= goal) { const px = d > 0 ? Math.max(x.o, goal) : Math.min(x.o, goal); return { R: ((px - entry) * d) / risk, feeR, how: "tp" }; }
  }
  const k = Math.min(b.length - 1, i + T); if (i + T > b.length - 1) return null;
  return { R: ((b[k].c - entry) * d) / risk, feeR, how: "time" };
}

// 되돌림 진입 (나갔다 돌아와 끝을 다시 확인하는 진입을 단순화): out 뒤 10봉 안에 끝 가격에 지정가로 들어감
// 손절 = 가운데, 목표 = 끝 + 높이, 시간은 위와 같음, 수수료 왕복 0.08% (지정가 0.02% + 시장가 0.05% + 미끄러짐 0.01%)
function retest(b, i, d, box) {
  const H = box.hi - box.lo, mid = (box.hi + box.lo) / 2, edge = d > 0 ? box.hi : box.lo;
  const goal = edge + d * H, risk = Math.abs(edge - mid), T = Math.max(20, box.end - box.start);
  let k0 = -1;
  for (let k = i + 1; k <= Math.min(b.length - 1, i + 10); k++) {
    if (d > 0 ? b[k].h >= goal : b[k].l <= goal) return { miss: true, ran: true }; // 안 돌아오고 목표까지
    if (d > 0 ? b[k].l <= edge : b[k].h >= edge) { k0 = k; break; }
  }
  if (k0 < 0) return { miss: true, ran: false };
  const feeR = (0.0008 * edge) / risk;
  for (let k = k0; k <= Math.min(b.length - 1, k0 + T); k++) {
    const x = b[k];
    if (d > 0 ? x.l <= mid : x.h >= mid) return { R: k > k0 ? (((d > 0 ? Math.min(x.o, mid) : Math.max(x.o, mid)) - edge) * d) / risk : -1, feeR };
    if (k > k0 && (d > 0 ? x.h >= goal : x.l <= goal)) return { R: ((d > 0 ? Math.max(x.o, goal) : Math.min(x.o, goal)) - edge) * d / risk, feeR };
  }
  const k = k0 + T; if (k > b.length - 1) return null;
  return { R: ((b[k].c - edge) * d) / risk, feeR };
}

// 가짜 이탈 뒤 반대로 (반전 매매): 안으로 돌아온 봉(back) 종가에 반대 방향 진입,
// 손절 = 밖으로 나갔던 동안의 끝 (+ 없음), 목표 = 반대쪽 띠 안쪽 선, 시간 = max(20, 박스 길이), 수수료 왕복 0.12%
function reversal(b, f, box) {
  const d = f.up ? -1 : 1; // 아래로 가짜 → 롱
  let ext = f.up ? -Infinity : Infinity;
  for (let k = f.i; k <= f.back; k++) ext = f.up ? Math.max(ext, b[k].h) : Math.min(ext, b[k].l);
  const entry = b[f.back].c, stop = ext, goal = d > 0 ? box.hi - box.band : box.lo + box.band;
  const risk = Math.abs(entry - stop);
  if (!(risk > 0) || (goal - entry) * d <= 0) return null;
  const T = Math.max(20, box.end - box.start), feeR = (FEE * entry) / risk, rr = ((goal - entry) * d) / risk;
  for (let k = f.back + 1; k <= Math.min(b.length - 1, f.back + T); k++) {
    const x = b[k];
    if (d > 0 ? x.l <= stop : x.h >= stop) return { R: (((d > 0 ? Math.min(x.o, stop) : Math.max(x.o, stop)) - entry) * d) / risk, feeR, rr, how: "stop" };
    if (d > 0 ? x.h >= goal : x.l <= goal) return { R: (((d > 0 ? Math.max(x.o, goal) : Math.min(x.o, goal)) - entry) * d) / risk, feeR, rr, how: "tp" };
  }
  const k = f.back + T; if (k > b.length - 1) return null;
  return { R: ((b[k].c - entry) * d) / risk, feeR, rr, how: "time" };
}

const ev = [], dirs = [], fk = [];
const SMALL = new Set(["SUIUSDT", "WIFUSDT", "1000PEPEUSDT", "AVAXUSDT", "LINKUSDT", "DOGEUSDT"]);
for (const f of fs.readdirSync(DATA).filter((x) => x.endsWith(".json"))) {
  const [sym, tf] = f.replace(".json", "").split("_");
  const b = JSON.parse(fs.readFileSync(path.join(DATA, f))).map(([t, o, h, l, c, v, tb]) => ({ t, o, h, l, c, v, tb }));
  const dsh = (a, z) => { let s = 0, vv = 0; for (let k = a; k <= z; k++) { s += 2 * b[k].tb - b[k].v; vv += b[k].v; } return vv > 0 ? s / vv : 0; };
  const c = b.map((x) => x.c), S200 = c.map((_, i) => i < 199 ? NaN : c.slice(i - 199, i + 1).reduce((a, z) => a + z, 0) / 200), C = cci(b), E = ema(c, 20), A = atrArr(b), K = kama(c), M = momZ(c);
  const { past, cur } = scanBoxes(b, { touch: 3 });
  const boxes = cur ? [...past, cur] : past;
  for (const box of boxes) {
    const outs = [...box.fakes.map((x) => ({ i: x.i, up: x.up, real: false })), ...(box.breakout ? [{ i: box.breakout.i, up: box.breakout.up, real: true }] : [])].sort((a, z) => a.i - z.i);
    for (const o of outs) {
      const i = o.i, d = o.up ? 1 : -1;
      if (!(i > 120)) continue;
      const vol20 = b.slice(i - 20, i).map((x) => x.v).sort((a, z) => a - z)[10];
      const t = trade(b, i, d, box);
      ev.push({ sym, tf, real: o.real, d, dcci: d * C[i], dz: (d * (c[i] - E[i])) / A[i], dm: d * M[i], kSide: d * (c[i] - K[i]) > 0, kSlope: d * (K[i] - K[i - 10]) > 0, rv: b[i].v / vol20, dd: d * dsh(i, i), withT: d * (c[i] - S200[i]) > 0, kFound: d * (c[box.found] - K[box.found]) > 0, hp: (box.hi - box.lo) / box.lo, t, rt: retest(b, i, d, box) });
    }
    for (const x of box.fakes) {
      if (!(x.i > 120)) continue;
      const d = x.up ? -1 : 1, j = x.back; // d = 반전 방향
      const vol20 = b.slice(x.i - 20, x.i).map((y) => y.v).sort((a, z) => a - z)[10];
      let ext = x.up ? -Infinity : Infinity; for (let k = x.i; k <= j; k++) ext = x.up ? Math.max(ext, b[k].h) : Math.min(ext, b[k].l);
      const depth = Math.abs(ext - (x.up ? box.hi : box.lo)) / A[x.i];
      // 다음 이탈(같은 박스)이 반대쪽인가
      const nexts = [...box.fakes.filter((y) => y.i > j).map((y) => ({ i: y.i, up: y.up, real: false })), ...(box.breakout ? [{ ...box.breakout, real: true }] : [])].sort((a, z) => a.i - z.i);
      const nx = nexts[0];
      fk.push({ sym, tf, small: SMALL.has(sym), d, r: reversal(b, x, box), dd: d * dsh(x.i, j), ccid: d * C[j], kamaBack: d * (c[j] - K[j]) > 0, pierceK: x.up ? ext > K[j] : ext < K[j], rv: b[x.i].v / vol20, depth, hp: (box.hi - box.lo) / box.lo, withT: d * (c[j] - S200[j]) > 0, next: nx ? (nx.up === (d > 0) ? "opp" : "same") : "none", nextReal: nx?.real ?? false });
    }
    if (outs.length) {
      const i0 = outs[0].i, p = i0 - 1, mid = (box.hi + box.lo) / 2, fd = box.found;
      dirs.push({ sym, tf, first: outs[0].up ? 1 : -1, final: box.breakout ? (box.breakout.up ? 1 : -1) : 0, cci: Math.sign(C[p]), kSide: Math.sign(c[p] - K[p]), kSlope: Math.sign(K[p] - K[p - 10]), z: Math.sign(M[p]), near: Math.sign(c[p] - mid), prior: box.prior === "up" ? 1 : box.prior === "down" ? -1 : 0, foundK: Math.sign(c[fd] - K[fd]), foundSlope: Math.sign(K[fd] - K[fd - 10]), foundNear: Math.sign(c[fd] - mid), foundT: Math.sign(c[fd] - S200[fd]) });
    }
  }
}

const pct = (x) => (100 * x).toFixed(1) + "%";
const ci = (p, n) => "±" + (196 * Math.sqrt((p * (1 - p)) / n)).toFixed(1);
function stat(name, rows) {
  const n = rows.length; if (!n) return console.log(name.padEnd(34), "n=0");
  const real = rows.filter((r) => r.real).length / n, tr = rows.filter((r) => r.t);
  const tp = tr.filter((r) => r.t.how === "tp").length / tr.length;
  const g = tr.reduce((s, r) => s + r.t.R, 0) / tr.length, net = tr.reduce((s, r) => s + r.t.R - r.t.feeR, 0) / tr.length;
  const rt = rows.filter((r) => r.rt), filled = rt.filter((r) => !r.rt.miss && r.rt.R != null), ran = rt.filter((r) => r.rt.miss && r.rt.ran).length / rt.length;
  const rn = filled.reduce((s, r) => s + r.rt.R - r.rt.feeR, 0) / filled.length;
  console.log(name.padEnd(34), `n=${String(n).padStart(5)}  진짜 ${pct(real)} ${ci(real, n)}  목표 ${pct(tp)}  종가진입 ${g.toFixed(3)}R → 수수료 뒤 ${net.toFixed(3)}R | 되돌림 진입 ${pct(filled.length / n)} 체결, 수수료 뒤 ${rn.toFixed(3)}R, 안 오고 목표 ${pct(ran)}`);
}
const groups = { 전체: () => true };
for (const tf of ["15m", "1h"]) groups[tf] = (r) => r.tf === tf;
groups["작은 알트 15m"] = (r) => r.tf === "15m" && SMALL.has(r.sym);
const ONLY = process.argv[4]; // "fake" = 가짜 부분만
for (const [gname, gf] of Object.entries(groups)) {
  const R = ev.filter(gf);
  console.log(`\n=== 이탈 순간 (${gname}) ===`);
  stat("모두", R);
  stat("CCI 이탈쪽 +100 넘음", R.filter((r) => r.dcci >= 100));
  stat("CCI 이탈쪽 +200 넘음", R.filter((r) => r.dcci >= 200));
  stat("CCI +100 못 넘음", R.filter((r) => r.dcci < 100));
  stat("하벨대용A ≥ 2 (EMA20서 2ATR)", R.filter((r) => r.dz >= 2));
  stat("하벨대용A < 1", R.filter((r) => r.dz < 1));
  stat("하벨대용B ≥ 2.5 (모멘텀 극단)", R.filter((r) => r.dm >= 2.5));
  stat("하벨대용B < 1.5", R.filter((r) => r.dm < 1.5));
  stat("KAMA 이탈쪽에 있음", R.filter((r) => r.kSide));
  stat("KAMA 반대쪽", R.filter((r) => !r.kSide));
  stat("KAMA 기울기 이탈쪽", R.filter((r) => r.kSlope));
  stat("KAMA 기울기 반대", R.filter((r) => !r.kSlope));
  stat("거래량 평소 2배 이상", R.filter((r) => r.rv >= 2));
  stat("거래량 평소 2배 미만", R.filter((r) => r.rv < 2));
  stat("델타 이탈쪽 (매수>매도 위로 등)", R.filter((r) => r.dd > 0));
  stat("델타 반대 (위로 나갔는데 매도 우위)", R.filter((r) => r.dd <= 0));
  stat("델타 이탈쪽 +20% 넘음", R.filter((r) => r.dd >= 0.2));
  stat("큰 흐름(200봉 평균)과 같은 쪽", R.filter((r) => r.withT));
  stat("큰 흐름 거슬러", R.filter((r) => !r.withT));
  for (const [a, z] of [[0, 0.01], [0.01, 0.02], [0.02, 0.04], [0.04, 9]]) stat(`박스 높이 ${a * 100}~${z * 100}%`, R.filter((r) => r.hp >= a && r.hp < z));
  stat("박스 찾을 때 KAMA쪽으로 나감", R.filter((r) => r.kFound));
  stat("박스 찾을 때 KAMA 반대로 나감", R.filter((r) => !r.kFound));
  stat("KAMA쪽 + 큰 흐름 같은 쪽", R.filter((r) => r.kFound && r.withT));
  stat("큰 흐름 같은 쪽 + CCI +100", R.filter((r) => r.withT && r.dcci >= 100));
  stat("큰 흐름 거슬러 + CCI +100", R.filter((r) => !r.withT && r.dcci >= 100));
}

console.log("\n\n######## 가짜 이탈 뒤 반대로 (안으로 돌아온 봉 종가 진입 · 손절 = 나갔던 끝 · 목표 = 반대쪽 띠) ########");
function fstat(name, rows) {
  const n = rows.length; if (!n) return console.log(name.padEnd(36), "n=0");
  const opp = rows.filter((r) => r.next === "opp").length / n, oppReal = rows.filter((r) => r.next === "opp" && r.nextReal).length / n;
  const sameReal = rows.filter((r) => r.next === "same" && r.nextReal).length / n;
  const tr = rows.filter((r) => r.r), tp = tr.filter((r) => r.r.how === "tp").length / tr.length;
  const g = tr.reduce((s, r) => s + r.r.R, 0) / tr.length, net = tr.reduce((s, r) => s + r.r.R - r.r.feeR, 0) / tr.length;
  const rr = tr.map((r) => r.r.rr).sort((a, z) => a - z)[tr.length >> 1];
  console.log(name.padEnd(36), `n=${String(n).padStart(5)} 다음이탈 반대쪽 ${pct(opp)} (진짜 ${pct(oppReal)}) · 같은쪽 진짜 ${pct(sameReal)} | 목표 ${pct(tp)} ${ci(tp, tr.length)} 손익비 중간 ${rr?.toFixed(2)} 평균 ${g.toFixed(3)}R 수수료 뒤 ${net.toFixed(3)}R`);
}
const fg = { 전체: () => true, "15m": (r) => r.tf === "15m", "1h": (r) => r.tf === "1h", "작은 알트 15m": (r) => r.tf === "15m" && r.small, "큰 코인 15m": (r) => r.tf === "15m" && !r.small };
for (const [gname, gf] of Object.entries(fg)) {
  const R = fk.filter(gf);
  console.log(`\n=== 가짜 이탈 (${gname}) ===`);
  fstat("모두", R);
  fstat("아래로 가짜 → 롱", R.filter((r) => r.d > 0));
  fstat("위로 가짜 → 숏", R.filter((r) => r.d < 0));
  fstat("나간 동안 델타가 반전쪽 (흡수?)", R.filter((r) => r.dd > 0));
  fstat("나간 동안 델타가 이탈쪽", R.filter((r) => r.dd <= 0));
  fstat("델타 반전쪽 +10% 넘음", R.filter((r) => r.dd >= 0.1));
  fstat("돌아온 봉 CCI 반전쪽 (≥0)", R.filter((r) => r.ccid >= 0));
  fstat("돌아온 봉 CCI 이탈쪽 (<0)", R.filter((r) => r.ccid < 0));
  fstat("KAMA 뚫고 내려갔다(올랐다) 옴", R.filter((r) => r.pierceK));
  fstat("돌아온 봉이 KAMA 반전쪽", R.filter((r) => r.kamaBack));
  fstat("돌아온 봉이 KAMA 이탈쪽", R.filter((r) => !r.kamaBack));
  fstat("나간 봉 거래량 평소 2배 이상", R.filter((r) => r.rv >= 2));
  fstat("나간 봉 거래량 2배 미만", R.filter((r) => r.rv < 2));
  fstat("깊게 나감 (끝에서 0.5ATR 넘게)", R.filter((r) => r.depth >= 0.5));
  fstat("얕게 나감 (0.5ATR 미만)", R.filter((r) => r.depth < 0.5));
  for (const [a, z] of [[0, 0.01], [0.01, 0.02], [0.02, 0.04], [0.04, 9]]) fstat(`박스 높이 ${a * 100}~${z * 100}%`, R.filter((r) => r.hp >= a && r.hp < z));
  fstat("반전 방향이 큰 흐름과 같음", R.filter((r) => r.withT));
  fstat("반전 방향이 큰 흐름 거스름", R.filter((r) => !r.withT));
}
if (ONLY === "fake") process.exit(0);

console.log("\n=== 이탈 전에 방향 맞히기 (박스 안 마지막 봉 기준, 첫 이탈 방향) ===");
function acc(name, key, target = "first") {
  for (const tf of ["all", "15m", "1h"]) {
    const R = dirs.filter((r) => (tf === "all" || r.tf === tf) && r[key] !== 0 && r[target] !== 0);
    const hit = R.filter((r) => r[key] === r[target]).length / R.length;
    process.stdout.write(`${tf}: ${pct(hit)} ${ci(hit, R.length)} (n=${R.length})   `);
  }
  console.log(" ←", name);
}
acc("CCI 부호", "cci"); acc("KAMA 위/아래", "kSide"); acc("KAMA 기울기", "kSlope"); acc("모멘텀 부호(대용B)", "z"); acc("가까운 끝 (가격이 가운데 위/아래)", "near"); acc("오기 전 흐름 (오른 뒤/내린 뒤)", "prior");
console.log("\n=== 진짜 돌파 방향 (박스 찾을 때 KAMA 기준) ===");
acc("박스 찾을 때 KAMA 위/아래", "foundK", "final"); acc("박스 찾을 때 KAMA 기울기", "foundSlope", "final");
for (const s of [1, -1]) {
  const R = dirs.filter((r) => r.foundK === s && r.final !== 0), dn = R.filter((r) => r.final < 0).length / R.length;
  console.log(`박스 찾을 때 KAMA ${s > 0 ? "위" : "아래"}: 아래로 진짜 돌파 ${pct(dn)} ${ci(dn, R.length)} (n=${R.length})`);
}
acc("박스 찾을 때 가격이 박스 가운데 위/아래", "foundNear", "final"); acc("박스 찾을 때 200봉 평균 위/아래", "foundT", "final");
for (const k of [1, -1]) for (const nr of [1, -1]) { const R = dirs.filter((r) => r.foundK === k && r.foundNear === nr && r.final !== 0), dn = R.filter((r) => r.final < 0).length / R.length; console.log(`KAMA ${k > 0 ? "위" : "아래"} · 가격 박스 ${nr > 0 ? "위쪽" : "아래쪽"}: 아래로 진짜 돌파 ${pct(dn)} ${ci(dn, R.length)} (n=${R.length})`); }
const fin = dirs.filter((r) => r.final !== 0), dnAll = fin.filter((r) => r.final < 0).length / fin.length;
console.log(`(기준: 전체 아래로 진짜 돌파 ${pct(dnAll)}, n=${fin.length})`);
