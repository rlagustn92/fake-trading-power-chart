// 🔎 조건 검색 창 (0.39.0 → 0.40.0): 시장(본장 주식 / 24시간 선물·코인) → 대상 → 봉 → 조건 → 찾기. 줄을 누르면 그 종목 차트.
// 계산은 core/scan.js, 순위 목록은 core/ranks.js. 고른 값은 cfg.scan에 남는다 (시장마다 봉·대상 따로). 마지막 결과는 창을 닫았다 열어도 남는다.
import { h, segment } from "./dom.js";
import { displayName, describe } from "../core/symbols.js";
import { localDay } from "../core/tz.js";
import { upColor, downColor } from "../core/colors.js";
import { runScan, condText, withinText, lenName, buildTargets, SCAN_LENS, SCAN_FAST, SCAN_SLOW, SCAN_TFS } from "../core/scan.js";
import { RANK_LISTS, srcName } from "../core/ranks.js";
import * as BN from "../sources/binance.js";
import { num } from "./format.js";

const WD = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (n) => String(n).padStart(2, "0");
/** 날짜 값(그날 0시를 UTC로 적은 값) → "12/02(화)" */
const md = (day) => {
  const d = new Date(day * 1000);
  return `${d.getUTCMonth() + 1}/${pad(d.getUTCDate())}(${WD[d.getUTCDay()]})`;
};
const month = (day) => `${new Date(day * 1000).getUTCMonth() + 1}월`;
/** 실제 시각 → 한국 시각 "12/03 13시" (24시간 4시간봉) */
const kstHour = (t) => {
  const d = new Date((t + 9 * 3600) * 1000);
  return `${d.getUTCMonth() + 1}/${pad(d.getUTCDate())} ${d.getUTCHours()}시`;
};

const DEF = {
  market: "stock",
  cond: "ma_up",
  len: 20,
  fast: 5,
  slow: 20,
  within: 1,
  usN: 100,
  mine: [],
  tf: { stock: "1D", perp: "4h" },
  lists: { stock: ["watch", "mine", "kospi", "kosdaq", "us"], perp: ["watch", "mine", "tradfi", "coin"] },
};
const MARKETS = [
  ["stock", "📈 본장 주식"],
  ["perp", "🌙 24시간 선물·코인"],
];
const TF_SHORT = { "4h": "4시간", "1D": "일", "1W": "주", "1M": "월" };
const CONDS = [
  ["ma_up", "▲ 종가 돌파"],
  ["ma_down", "▼ 종가 이탈"],
  ["gc", "✚ 골든크로스"],
  ["dc", "✖ 데드크로스"],
];
const BADGE = { ma_up: ["▲", "돌파"], ma_down: ["▼", "이탈"], gc: ["✚", "골든크로스"], dc: ["✖", "데드크로스"] };
const isUp = (cond) => cond === "ma_up" || cond === "gc";
const isPair = (cond) => cond === "gc" || cond === "dc";

/** 여러 개 고르기 버튼 (segment와 같은 모양) */
function toggles(options, has, flip) {
  const box = h("span.seg");
  const paint = () => box.replaceChildren(...options.map(([v, label]) => h("button", { className: has(v) ? "on" : "", onclick: () => (flip(v), paint()) }, label)));
  paint();
  return box;
}

/**
 * @param env {cfg, data, onPick(id, tf), pickSymbol(cb)}  pickSymbol: 종목 고르기 창을 열고 고른 id를 cb로 (내 목록 더하기)
 */
export function createScanPanel(root, { cfg, data, onPick, pickSymbol }) {
  /** cfg.scan을 그 자리에서 채운다 (늘 같은 객체 → 화면에서 잡아 둔 값을 고쳐도 저장된다). 0.39.0 값 {cond, len, within}은 그대로 이어 쓴다 */
  const opt = () => {
    if (!cfg.scan || typeof cfg.scan !== "object") cfg.scan = {};
    const s = cfg.scan;
    for (const k of ["market", "cond", "len", "fast", "slow", "within", "usN"]) if (s[k] === undefined) s[k] = DEF[k];
    if (!s.tf || typeof s.tf !== "object") s.tf = {};
    if (!s.lists || typeof s.lists !== "object" || Array.isArray(s.lists)) s.lists = {};
    for (const m of ["stock", "perp"]) {
      if (!s.tf[m]) s.tf[m] = DEF.tf[m];
      if (!Array.isArray(s.lists[m])) s.lists[m] = [...DEF.lists[m]];
    }
    if (!Array.isArray(s.mine)) s.mine = [];
    return s;
  };
  let last = null; // {o, rows, skipped, ranks, at}
  let busy = false;
  let bn = null; // 바이낸스 종목표 (24h 주식 선물 → 본장 주식)
  root.addEventListener("pointerdown", (e) => e.target === root && close());

  const body = h("div.set-body");
  const findBtn = h("button.primary.scan-go", { onclick: () => find() }, "🔎 찾기");
  const prog = h("span.hint");
  root.replaceChildren(h("div.panel.settings.scan", h("div.pick-head", h("h2", "🔎 조건 검색"), h("button", { onclick: () => close() }, "닫기")), body));

  const save = () => cfg.save();
  /** 값을 바꾸고 화면을 다시 그린다 (봉에 따라 선 이름·기간 글자가 바뀐다) */
  const set = (k, v) => {
    opt()[k] = v;
    save();
    render();
  };
  const market = () => opt().market;
  const tf = () => {
    const o = opt();
    const t = o.tf[o.market];
    return SCAN_TFS[o.market].includes(t) ? t : SCAN_TFS[o.market][0];
  };
  const lists = () => new Set(opt().lists[market()] ?? []);
  /** 지금 고른 값 (찾기에 넘기는 모양) */
  const current = () => {
    const o = opt();
    return { market: o.market, tf: tf(), cond: o.cond, len: o.len, fast: o.fast, slow: o.slow, within: o.within, usN: o.usN, lists: [...lists()] };
  };

  function addMine(id) {
    const o = opt();
    if (!id || o.mine.includes(id)) return;
    o.mine.push(id);
    save();
    if (!root.hidden) render();
  }

  function form() {
    const o = opt();
    const m = o.market;
    const t = tf();
    const use = lists();
    const pair = isPair(o.cond);
    const listOpts =
      m === "stock"
        ? [["watch", "관심종목"], ["mine", "내 목록"], ["kospi", "코스피 30"], ["kosdaq", "코스닥 30"], ["us", `미국 ${o.usN}`]]
        : [["watch", "관심종목"], ["mine", "내 목록"], ["tradfi", "주식·원자재 선물 30"], ["coin", "코인 선물 30"]];
    const flip = (v) => {
      const s = lists();
      s.has(v) ? s.delete(v) : s.add(v);
      o.lists[m] = [...s];
      save();
      render();
    };
    // 관심종목·내 목록 중 이 시장에서 보는 것 (순위 목록은 찾을 때 받는다)
    const own = buildTargets(m, { watch: use.has("watch") ? cfg.watchlist : [], mine: use.has("mine") ? o.mine : [] }, bn);
    const swapped = own.targets.filter((x) => x.from).length;
    const ownNote = [
      use.has("watch") || use.has("mine") ? `관심·내 목록 중 ${own.targets.length}개` : "",
      swapped ? `24h 선물 ${swapped}개는 본장 주식으로` : "",
      own.skipped.length ? `${own.skipped.length}개는 ${m === "stock" ? "코인·환율이라 24시간 쪽에서" : "주식·지수라 본장 쪽에서"}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const badPair = pair && o.fast >= o.slow;
    const lineBtn = (n) => (t === "4h" ? `${n}선` : lenName(n, t)); // 버튼은 짧게 (봉 줄에 4시간이 보인다)
    findBtn.disabled = busy || badPair || !use.size;
    return h(
      "div.al-form.scan-form",
      h("div.set-row", h("span.set-label", "시장"), segment(MARKETS, () => o.market, (v) => set("market", v)), h("span.hint", m === "stock" ? "정규장 봉 · 장중이면 오늘 봉은 토스 실시간 가격" : "바이낸스 기준 · 안 끝난 봉도 지금 가격으로")),
      h("div.set-row", h("span.set-label", "대상"), toggles(listOpts, (v) => use.has(v), flip)),
      m === "stock" && use.has("us") ? h("div.set-row", h("span.set-label", ""), h("span.hint", "미국은"), segment([[30, "30위"], [50, "50위"], [100, "100위"]], () => o.usN, (v) => set("usN", v)), h("span.hint", "까지")) : null,
      ownNote ? h("div.set-row", h("span.set-label", ""), h("span.hint", ownNote)) : null,
      h("div.set-row", h("span.set-label", "봉"), segment(SCAN_TFS[m].map((x) => [x, TF_SHORT[x]]), () => t, (v) => ((o.tf[m] = v), save(), render()))),
      h("div.set-row", h("span.set-label", "조건"), segment(CONDS, () => o.cond, (v) => set("cond", v))),
      pair
        ? h(
            "div.set-row",
            h("span.set-label", "선"),
            segment(SCAN_FAST.map((n) => [n, String(n)]), () => o.fast, (v) => set("fast", v)),
            h("span.hint", "×"),
            segment(SCAN_SLOW.map((n) => [n, lineBtn(n)]), () => o.slow, (v) => set("slow", v)),
            h("span.hint", badPair ? "⚠ 짧은 선이 긴 선보다 짧아야 해요" : "짧은 선 × 긴 선 (단순 이평)")
          )
        : h("div.set-row", h("span.set-label", "이평선"), segment(SCAN_LENS.map((n) => [n, lineBtn(n)]), () => o.len, (v) => set("len", v)), h("span.hint", "단순 이평 (SMA)")),
      h("div.set-row", h("span.set-label", "언제"), segment([1, 3, 5, 10].map((n) => [n, withinText(n, t, m).replace(" (마지막 봉)", "").replace(/ 안$/, "")]), () => o.within, (v) => set("within", v))),
      h(
        "div.set-row.scan-mine",
        h("span.set-label", "내 목록"),
        ...o.mine.map((id) =>
          h(
            "span.scan-chip",
            displayName(id),
            h("button", { title: "빼기", onclick: () => ((o.mine = o.mine.filter((x) => x !== id)), save(), render()) }, "×")
          )
        ),
        h("button", { onclick: () => pickSymbol?.((id) => addMine(id)) }, "＋ 더하기"),
        o.mine.length ? null : h("span.hint", "관심종목에 안 넣고 검색에만 쓸 종목 (주식은 본장, 선물·코인은 24시간 쪽에서)")
      ),
      h("div.set-row", findBtn, prog)
    );
  }

  async function find() {
    if (busy) return;
    const o = current();
    if (isPair(o.cond) && o.fast >= o.slow) return;
    busy = true;
    findBtn.disabled = true;
    prog.textContent = "찾는 중…";
    try {
      const res = await runScan(o, { data, watch: cfg.watchlist, mine: opt().mine, onProgress: (i, n, text) => (prog.textContent = text) });
      last = { o, ...res, at: new Date() };
      prog.textContent = "";
    } catch (e) {
      prog.textContent = `찾기 실패 · ${String(e?.message ?? e)}`;
    } finally {
      busy = false;
      render();
    }
  }

  /** 넘은 봉: 본장 일봉은 장중 오늘이면 "오늘", 24시간은 지금 봉이면 "지금 봉", 아니면 날짜·시각 */
  function whenText(row) {
    const { r, info } = row;
    const { market: m, tf: t } = last.o;
    if (r.t == null) return "";
    if (m === "perp") {
      if (r.ago === 0) return "지금 봉";
      return t === "4h" ? kstHour(r.t) : t === "1D" ? md(r.t) : t === "1W" ? `${md(r.t)} 주` : month(r.t);
    }
    if (t === "1W") return row.live && r.ago === 0 ? "이번 주" : `${md(r.t)} 주`;
    if (t === "1M") return row.live && r.ago === 0 ? "이번 달" : month(r.t);
    const today = localDay(info.dayTz, Date.now() / 1000);
    return row.live && r.t === today ? "오늘" : md(r.t);
  }

  const distText = (r, o) => {
    const sign = `${r.dist >= 0 ? "+" : "−"}${Math.abs(r.dist).toFixed(1)}%`;
    return isPair(o.cond) ? `두 선 간격 ${sign}` : `${lenName(o.len, o.tf)} ${sign}`;
  };

  /** 이름 + 꼬리표 (관심 · 코스피 3위) + 선물 대신 본 주식이면 "← NVDA 24h" */
  function nameCell(row) {
    // 선물·코인은 "CRCL 24h"만 ("· Binance 무기한선물"까지 붙으면 꼬리표가 밀려난다)
    const dn = row.info?.kind === "perp" ? describe(row.id).label : displayName(row.id);
    const label = row.name && dn === describe(row.id).label && row.name !== dn ? `${row.name} ${dn}` : dn;
    return h("span.scan-name", label, row.from ? h("span.scan-from", ` ← ${describe(row.from).label}`) : null, row.tags?.length ? h("span.scan-tags", ` ${row.tags.join(" · ")}`) : null);
  }

  function hitRow(row) {
    const { r } = row;
    const o = last.o;
    const col = isUp(o.cond) ? upColor() : downColor();
    const [mark, word] = BADGE[o.cond];
    return h(
      "div.scan-row",
      { onclick: () => (close(), onPick(row.id, o.tf)), "data-tip-text": `누르면 ${describe(row.id).label} ${condText(o).split(" · ")[0]} 차트로` },
      nameCell(row),
      h("span.scan-badge", { style: `color:${col};border-color:${col}` }, `${mark} ${whenText(row)} ${word}`),
      h("span.scan-dist", distText(r, o)),
      h("span.scan-price", num(r.close, r.close >= 1000 ? 0 : r.close >= 1 ? 2 : 5)),
      h("span.scan-state", o.market === "stock" && row.live ? "장중" : "")
    );
  }

  function missRow(row) {
    const { r } = row;
    const o = last.o;
    let text;
    if (!r) text = row.err ? `못 읽음 · ${row.err}` : `봉이 모자라요 (${isPair(o.cond) ? lenName(o.slow, o.tf) : lenName(o.len, o.tf)}을 그릴 만큼 없음)`;
    else if (isPair(o.cond)) {
      text = `지금 짧은 선이 긴 선 ${r.dist >= 0 ? "위" : "아래"} ${distText(r, o)}`;
      if (r.back) text += ` · ${whenText(row)} ${o.cond === "dc" ? "데드크로스 뒤 다시 위로" : "골든크로스 뒤 다시 아래로"}`;
    } else {
      text = `지금 ${lenName(o.len, o.tf)} ${r.dist >= 0 ? "위" : "아래"} ${r.dist >= 0 ? "+" : "−"}${Math.abs(r.dist).toFixed(1)}%`;
      if (r.back) text += ` · ${whenText(row)} ${o.cond === "ma_down" ? "이탈했다가 다시 위로" : "돌파했다가 다시 아래로"}`;
    }
    return h("div.scan-row.miss", { onclick: () => (close(), onPick(row.id, o.tf)) }, nameCell(row), h("span.hint", text), h("span.scan-state", o.market === "stock" && row.live ? "장중" : ""));
  }

  /** 순위 목록을 어디서 받았는지 한 줄: "코스피 시총 30 · 네이버 · 미국 시총 100 · 토스 계산 (네이버 막힘)" */
  function rankLine() {
    const parts = (last.ranks ?? []).map((x) => {
      const name = `${RANK_LISTS[x.key].label} ${x.n}`;
      if (x.err) return `${name} · 못 받음 (${x.err})`;
      if (x.src === "saved") {
        const d = new Date(x.at * 1000);
        return `${name} · 저장된 목록 (${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())})`;
      }
      return `${name} · ${srcName(x.src)}${x.errs?.length ? " (네이버 막힘)" : ""}`;
    });
    return parts.length ? h("p.hint", `대상 목록: ${parts.join(" · ")}`) : null;
  }

  function results() {
    if (!last) return [h("p.hint", "조건을 고르고 🔎 찾기를 누르세요. 걸린 종목을 누르면 그 종목 차트가 고른 봉으로 열려요.")];
    const hits = last.rows.filter((x) => x.r?.hit).sort((a, b) => a.r.ago - b.r.ago || Math.abs(a.r.dist) - Math.abs(b.r.dist));
    const miss = last.rows.filter((x) => !x.r?.hit);
    const anyLive = last.o.market === "stock" && last.rows.some((x) => x.live);
    const t = `${pad(last.at.getHours())}:${pad(last.at.getMinutes())}`;
    return [
      h("div.scan-sum", h("b", hits.length ? `${hits.length}개 걸림` : "걸린 종목 없음"), h("span.hint", ` · ${last.rows.length}개 중 · ${condText(last.o)} · ${t}에 찾음`)),
      rankLine(),
      anyLive ? h("p.hint", "장중인 종목은 오늘 봉이 아직 안 끝나서 지금 가격 기준이에요. 장이 끝나면 확정돼요.") : null,
      last.o.market === "perp" ? h("p.hint", "24시간 시장이라 마지막 봉은 아직 안 끝난 지금 봉이에요 (지금 가격 기준). 봉이 끝나기 전에 신호가 사라질 수 있어요.") : null,
      ...hits.map(hitRow),
      miss.length ? h("details.scan-miss", h("summary", `안 걸린 종목 ${miss.length}개`), ...miss.map(missRow)) : null,
    ].filter(Boolean);
  }

  function render() {
    body.replaceChildren(form(), ...results());
  }

  function open() {
    render();
    root.hidden = false;
    if (!bn)
      BN.symbols()
        .catch(() => new Map())
        .then((m) => {
          bn = m;
          if (!root.hidden && !busy) render();
        });
  }
  function close() {
    root.hidden = true;
  }

  return {
    open,
    close,
    addMine,
    get isOpen() {
      return !root.hidden;
    },
  };
}
