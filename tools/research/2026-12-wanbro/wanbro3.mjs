// BTC 주봉 다이버전스 목록(2024~) + 주봉 다이버 프레임 초록의 연도별 분포
import fs from "node:fs";
const src = fs.readFileSync(new URL("./wanbro2.mjs", import.meta.url), "utf8");
const DIR = process.argv[2];
const SPAN = { "1w": 7 * 86400, "1d": 86400 };
const load = (s, tf) => JSON.parse(fs.readFileSync(`${DIR}/${s}_${tf}.json`)).map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], e: r[0] + SPAN[tf] }));
const { rsi, divs } = new Function(src.slice(src.indexOf("function rsi"), src.indexOf("const pct")) + "; return { rsi, divs };")();
const day = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const Wb = load("BTCUSDT", "1w"), Wr = rsi(Wb);
for (const by of ["rsi", "price"]) {
  const dv = divs(Wb, Wr, by).filter((d) => Wb[d.b].t > Date.UTC(2023, 0, 1) / 1000);
  console.log(by, dv.map((d) => `${d.kind} 꼭짓점 ${day(Wb[d.b].t)} 확정 ${day(Wb[d.conf].e)}`).join(" | "));
}
