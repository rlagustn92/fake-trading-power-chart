// Binance spot klines (public, read-only) → DIR/SYM_TF.json  [[t,o,h,l,c,v],...] (t = open, sec). Forming bar dropped.
import fs from "node:fs";
const DIR = process.argv[2];
fs.mkdirSync(DIR, { recursive: true });
const SYMS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT", "LTCUSDT", "LINKUSDT", "DOGEUSDT", "SOLUSDT", "TRXUSDT"];
const TFS = { "1w": 7 * 864e5, "1d": 864e5, "4h": 4 * 36e5 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const tf of Object.keys(TFS)) {
  for (const s of SYMS) {
    const f = `${DIR}/${s}_${tf}.json`;
    if (fs.existsSync(f)) continue;
    let t = Date.UTC(2017, 0, 1);
    const rows = [];
    for (;;) {
      const u = `https://api.binance.com/api/v3/klines?symbol=${s}&interval=${tf}&startTime=${t}&limit=1000`;
      let r;
      try { r = await fetch(u); } catch (e) { console.log("net", e.message); await sleep(5000); continue; }
      if (r.status === 429 || r.status === 418) { console.log("rate", r.status); await sleep(65000); continue; }
      const j = await r.json();
      if (!Array.isArray(j) || !j.length) break;
      for (const k of j) rows.push([k[0] / 1000, +k[1], +k[2], +k[3], +k[4], +k[5]]);
      t = j[j.length - 1][0] + TFS[tf];
      await sleep(150);
      if (j.length < 1000) break;
    }
    rows.pop();
    fs.writeFileSync(f, JSON.stringify(rows));
    console.log(s, tf, rows.length, new Date(rows[0][0] * 1000).toISOString().slice(0, 10));
  }
}
console.log("DONE");
