// Binance USDT-M perp klines (public, read-only) → scratch data/SYM_TF.json  [[t,o,h,l,c,v,takerBuyVol],...]
import fs from "node:fs";
const DIR = process.argv[2];
fs.mkdirSync(DIR, { recursive: true });
const SYMS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "DOGEUSDT", "LINKUSDT", "AVAXUSDT", "SUIUSDT", "WIFUSDT", "1000PEPEUSDT"];
const PLAN = { "15m": 2 * 365, "1h": 4 * 365 }; // days back
const MS = { "15m": 9e5, "1h": 36e5 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = Date.now();
for (const tf of Object.keys(PLAN)) {
  for (const s of SYMS) {
    const f = `${DIR}/${s}_${tf}.json`;
    if (fs.existsSync(f)) continue;
    let t = now - PLAN[tf] * 864e5;
    const rows = [];
    while (t < now) {
      const u = `https://fapi.binance.com/fapi/v1/klines?symbol=${s}&interval=${tf}&startTime=${t}&limit=1000`;
      let r;
      try { r = await fetch(u); } catch (e) { console.log("net", e.message); await sleep(5000); continue; }
      if (r.status === 429 || r.status === 418) { console.log("rate", r.status); await sleep(65000); continue; }
      const j = await r.json();
      if (!Array.isArray(j) || !j.length) break;
      for (const k of j) rows.push([k[0] / 1000, +k[1], +k[2], +k[3], +k[4], +k[5], +k[9]]);
      t = j[j.length - 1][0] + MS[tf];
      await sleep(200);
      if (j.length < 1000) break;
    }
    rows.pop(); // forming bar
    fs.writeFileSync(f, JSON.stringify(rows));
    console.log(s, tf, rows.length);
  }
}
console.log("DONE");
