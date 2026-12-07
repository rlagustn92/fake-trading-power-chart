import { pathToFileURL } from "node:url";
const C = await import(pathToFileURL(process.argv[2] + "/indicators/calc.js").href);
const r = await fetch("https://api.binance.com/api/v3/klines?symbol=NEARUSDT&interval=4h&limit=1000");
const j = await r.json();
const rows = j.map((k) => ({ t: k[0] / 1000, c: +k[4] }));
const i = rows.findIndex((x) => x.t === Date.UTC(2026, 11, 6, 12) / 1000);
const src = rows.slice(0, i + 1).map((x) => x.c);
src[i] = 2.916; // 스크린샷 순간의 종가
const k = C.kama(src, 10, 2, 30);
console.log("bar", new Date(rows[i].t * 1000).toISOString(), "KAMA(2.916) =", k[i].toFixed(4), "prev bar", k[i - 1].toFixed(4), "bars", src.length);
// 시작점 영향: 뒤 500봉만으로
const k2 = C.kama(src.slice(-500), 10, 2, 30);
console.log("500봉만으로:", k2[k2.length - 1].toFixed(4));
