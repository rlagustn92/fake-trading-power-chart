// 🔎 조건 검색 창 (0.39.0 → 0.40.0): 시장(본장 주식 / 24시간 선물·코인) → 대상 → 봉 → 조건 → 찾기. 줄을 누르면 그 종목 차트.
// 계산은 core/scan.js, 순위 목록은 core/ranks.js. 고른 값은 cfg.scan에 남는다 (시장마다 봉·대상 따로). 마지막 결과는 창을 닫았다 열어도 남는다.
import { h, segment } from "./dom.js";
import { displayName, describe } from "../core/symbols.js";
import { localDay } from "../core/tz.js";
import { upColor, downColor } from "../core/colors.js";
import { runScan, condText, withinText, lenName, buildTargets, boxWithinText, SCAN_LENS, SCAN_FAST, SCAN_SLOW, SCAN_TFS, TF_NAME, BOX_MINS, BOX_WITHIN, BOX_OPT, BOX_NARROW } from "../core/scan.js";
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
/** 실제 시각 → 한국 시각 "12/03 13:15" (24시간 15분봉) */
const kstMin = (t) => {
  const d = new Date((t + 9 * 3600) * 1000);
  return `${d.getUTCMonth() + 1}/${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

const DEF = {
  market: "stock",
  cond: "ma_up",
  len: 20,
  fast: 5,
  slow: 20,
  within: 1,
  usN: 100,
  boxMin: 20, // 📦 박스 최소 폭 (0.58.0, 20 = 차트 Auto Box 기본값)
  boxWithin: 3,
  mine: [],
  tf: { stock: "1D", perp: "4h" },
  lists: { stock: ["watch", "mine", "kospi", "kosdaq", "us"], perp: ["watch", "mine", "tradfi", "coin"] },
};
const MARKETS = [
  ["stock", "📈 본장 주식"],
  ["perp", "🌙 24시간 선물·코인"],
];
const TF_SHORT = { "15m": "15분", "4h": "4시간", "1D": "일", "1W": "주", "1M": "월" };
const CONDS = [
  ["ma_up", "▲ 종가 돌파"],
  ["ma_down", "▼ 종가 이탈"],
  ["gc", "✚ 골든크로스"],
  ["dc", "✖ 데드크로스"],
  ["box", "📦 박스"],
];
// 📦 박스 결과 (0.58.0): 묶음 순서 = 이탈 확정 → 나감? → 가짜 복귀 → 박스 안 끝 근처
const BOX_KIND_ORDER = { brk: 0, out: 1, fake: 2, in: 3 };
const BOX_FILTERS = [
  ["all", "전부"],
  ["brk", "🚀 이탈 확정"],
  ["out", "⚠ 나감?"],
  ["fake", "↩ 가짜 복귀"],
  ["in", "📦 끝 근처"],
];
const FAKE_COLOR = "#a0a6ae"; // 차트 Auto Box의 가짜 이탈 점과 같은 회색
const OUT_COLOR = "#ffb020";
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
    for (const k of ["market", "cond", "len", "fast", "slow", "within", "usN", "boxMin", "boxWithin"]) if (s[k] === undefined) s[k] = DEF[k];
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
  let boxFilter = "all"; // 📦 박스 결과 거르기 칩 (새로 찾으면 전부로)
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
    return { market: o.market, tf: tf(), cond: o.cond, len: o.len, fast: o.fast, slow: o.slow, within: o.within, usN: o.usN, boxMin: o.boxMin, boxWithin: o.boxWithin, lists: [...lists()] };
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
    const lineBtn = (n) => (t === "4h" || t === "15m" ? `${n}선` : lenName(n, t)); // 버튼은 짧게 (봉 줄에 4시간·15분이 보인다)
    findBtn.disabled = busy || badPair || !use.size;
    const box = o.cond === "box";
    // 이평선 조건 줄 (선 · 언제)
    const maRows = () => [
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
    ];
    // 📦 박스 조건 줄 (0.58.0): 최소 폭 · 언제. 나머지 설정은 차트 Auto Box 기본값 그대로 (BOX_OPT)
    const boxRows = () => [
      h(
        "div.set-row",
        h("span.set-label", "최소 폭"),
        segment(BOX_MINS.map((n) => [n, n === 20 ? "20봉 (차트와 같음)" : `${n}봉`]), () => o.boxMin, (v) => set("boxMin", v)),
        h("span.hint", o.boxMin === 20 ? "차트 Auto Box 기본값과 같아요" : "차트 Auto Box(기본 20봉)와 다른 박스가 잡힐 수 있어요")
      ),
      h(
        "div.set-row",
        h("span.set-label", "언제"),
        segment(BOX_WITHIN.map((n) => [n, boxWithinText(n).replace(/ 안$/, "")]), () => o.boxWithin, (v) => set("boxWithin", v)),
        h("span.hint", "나감 · 이탈 확정 · 가짜 복귀를 몇 봉 안까지 볼지 (끝난 봉 기준)")
      ),
    ];
    return h(
      "div.al-form.scan-form",
      h("div.set-row", h("span.set-label", "시장"), segment(MARKETS, () => o.market, (v) => set("market", v)), h("span.hint", m === "stock" ? "정규장 봉 · 장중이면 오늘 봉은 토스 실시간 가격" : "바이낸스 기준 · 안 끝난 봉도 지금 가격으로")),
      h("div.set-row", h("span.set-label", "대상"), toggles(listOpts, (v) => use.has(v), flip)),
      m === "stock" && use.has("us") ? h("div.set-row", h("span.set-label", ""), h("span.hint", "미국은"), segment([[30, "30위"], [50, "50위"], [100, "100위"]], () => o.usN, (v) => set("usN", v)), h("span.hint", "까지")) : null,
      ownNote ? h("div.set-row", h("span.set-label", ""), h("span.hint", ownNote)) : null,
      h("div.set-row", h("span.set-label", "봉"), segment(SCAN_TFS[m].map((x) => [x, TF_SHORT[x]]), () => t, (v) => ((o.tf[m] = v), save(), render()))),
      h("div.set-row", h("span.set-label", "조건"), segment(CONDS, () => o.cond, (v) => set("cond", v))),
      box ? boxRows() : maRows(),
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
      boxFilter = "all";
      prog.textContent = "";
    } catch (e) {
      prog.textContent = `찾기 실패 · ${String(e?.message ?? e)}`;
    } finally {
      busy = false;
      render();
    }
  }

  /** 봉 시작 시각 글자: 15분 "12/03 13:15" · 4시간 "12/03 13시" · 일 "12/03(수)" · 주 "12/01(월) 주" · 월 "12월" */
  const barTime = (t, tf) => (tf === "15m" ? kstMin(t) : tf === "4h" ? kstHour(t) : tf === "1D" ? md(t) : tf === "1W" ? `${md(t)} 주` : month(t));

  /** 넘은 봉: 본장 일봉은 장중 오늘이면 "오늘", 24시간은 지금 봉이면 "지금 봉", 아니면 날짜·시각 */
  function whenText(row) {
    const { r, info } = row;
    const { market: m, tf: t } = last.o;
    if (r.t == null) return "";
    if (m === "perp") {
      if (r.ago === 0) return "지금 봉";
      return barTime(r.t, t);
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

  // ── 📦 박스 결과 (0.58.0) ──
  const BOX_COLOR = "#5ec8d8"; // 차트 Auto Box 색
  const agoText = (ago) => (ago === 0 ? "방금 끝난 봉" : `${ago}봉 전`);
  const pctText = (x, d = 1) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}%`;
  const px = (p) => num(p, p >= 1000 ? 0 : p >= 1 ? 2 : 5);
  /** 끝에서 가까운 정도 (0 = 끝, 0.5 = 가운데) */
  const nearEdge = (r) => Math.min(Math.abs(1 - r.pos), Math.abs(r.pos));
  /** 묶음 순서 → 최근 것 먼저 → 끝에서 가까운 것 먼저 */
  const boxSort = (a, b) => {
    const [x, y] = [a.r, b.r];
    return BOX_KIND_ORDER[x.kind] - BOX_KIND_ORDER[y.kind] || (x.kind === "in" ? nearEdge(x) - nearEdge(y) : x.ago - y.ago || Math.abs(x.dist ?? 0) - Math.abs(y.dist ?? 0));
  };
  /** 상태 배지 [글자, 색] */
  function boxBadge(r) {
    const side = r.up ? "▲ 위" : "▼ 아래";
    if (r.kind === "brk") return [`🚀 ${side} 이탈 확정 · ${agoText(r.ago)}`, r.up ? upColor() : downColor()];
    if (r.kind === "out") return [`⚠ ${side}로 나감? · ${Math.max(1, BOX_OPT.back - r.ago)}봉 더 밖이면 확정`, OUT_COLOR];
    if (r.kind === "fake") return [`↩ 가짜 ${r.up ? "▲" : "▼"} 뒤 복귀 · ${agoText(r.ago)}`, FAKE_COLOR];
    return [`📦 박스 안 · ${r.edge === "top" ? "위" : "아래"} 끝 근처 ${Math.round(r.pos * 100)}%`, BOX_COLOR];
  }
  /** 지금 가격 위치 막대: 가운데 절반 = 박스, 양옆 = 박스 밖 (박스 높이의 절반까지) */
  function gauge(r, col) {
    const p = Math.max(-0.5, Math.min(1.5, r.nowPos));
    const where = r.nowOut ? `박스 ${r.nowOut > 0 ? "위" : "아래"} 끝에서 ${pctText((r.now / (r.nowOut > 0 ? r.box.hi : r.box.lo) - 1) * 100, 2)}` : `박스 안 ${Math.round(r.nowPos * 100)}% (0% = 아래 끝 · 100% = 위 끝)`;
    return h("span.scan-gauge", { "data-tip-text": `지금 가격 ${px(r.now)} · ${where}` }, h("b"), h("i", { style: `left:${25 + p * 50}%;background:${col}` }));
  }
  /** 박스 한 줄 정보: 높이 · 폭 · 오른 뒤/내린 뒤 · 가짜 이탈 · 끝에서 거리 */
  function boxInfo(r) {
    const b = r.box;
    const parts = [`높이 ${b.height.toFixed(b.height < 1 ? 2 : 1)}% · ${b.width}봉`];
    if (b.prior !== "flat") parts.push(b.prior === "up" ? "오른 뒤" : "내린 뒤");
    if (b.fakesUp || b.fakesDn) parts.push(`가짜 이탈 ${[b.fakesUp && `▲${b.fakesUp}`, b.fakesDn && `▼${b.fakesDn}`].filter(Boolean).join(" ")}`);
    if ((r.kind === "brk" || r.kind === "out") && r.dist != null) parts.push(`끝에서 ${pctText(r.dist, 2)}`);
    return parts.join(" · ");
  }
  /** 지금 가격(안 끝난 봉)이 상태와 다른 쪽이면 꼬리표 */
  function boxFlag(r) {
    if (r.kind === "in" || r.kind === "fake") return r.nowOut ? `⚡ 지금 봉이 ${r.nowOut > 0 ? "위" : "아래"}로 나가는 중 (안 끝남)` : "";
    if (r.kind === "brk" || r.kind === "out") {
      if (!r.nowOut) return r.kind === "brk" ? "↩ 지금 가격이 옛 박스 안" : "↩ 지금 봉은 박스 안 (안 끝남)";
      if (r.nowOut > 0 !== r.up) return "↩ 지금 가격이 반대쪽 밖";
    }
    return "";
  }
  /** 말풍선: 언제 나갔고 언제 확정됐는지 + 박스 위·아래 */
  function boxTip(r, tf) {
    const range = `박스 위 ${px(r.box.hi)} · 아래 ${px(r.box.lo)} (${barTime(r.box.start, tf)}부터)`;
    if (r.kind === "brk") return `${barTime(r.outT, tf)} 봉에서 처음 나가 ${BOX_OPT.back + 1}봉 연달아 밖 → ${barTime(r.t, tf)} 봉에서 확정\n${range}`;
    if (r.kind === "out") return `${barTime(r.outT, tf)} 봉 종가가 박스 밖 · ${Math.max(1, BOX_OPT.back - r.ago)}봉 더 밖에서 끝나면 확정, 그 전에 들어오면 가짜 이탈\n(실제 기록: 처음 밖으로 닫힌 것의 약 절반이 3봉 안에 돌아왔어요)\n${range}`;
    if (r.kind === "fake") return `${barTime(r.outT, tf)} 봉에 나갔다가 ${barTime(r.t, tf)} 봉에 돌아옴\n${range}`;
    return range;
  }
  function boxRow(row) {
    const { r } = row;
    const o = last.o;
    const [text, col] = boxBadge(r);
    const flag = boxFlag(r);
    return h(
      "div.scan-row.box",
      { onclick: () => (close(), onPick(row.id, o.tf, { box: { minBars: o.boxMin } })), "data-tip-text": `${boxTip(r, o.tf)}\n누르면 ${describe(row.id).label} ${TF_NAME[o.tf]} 차트로` },
      nameCell(row),
      h("span.scan-badge", { style: `color:${col};border-color:${col}` }, text),
      gauge(r, col),
      h("span.scan-boxinfo", boxInfo(r), flag ? h("span.scan-flag", ` ${flag}`) : null, r.narrow ? h("span.scan-flag", ` ⚠ 높이 ${BOX_NARROW}% 미만 · 수수료 큼`) : null),
      h("span.scan-price", px(r.close))
    );
  }
  function boxMissRow(row) {
    const { r } = row;
    const o = last.o;
    let text;
    if (!r) text = row.err ? `못 읽음 · ${row.err}` : "봉이 모자라요 (40봉 넘게 필요)";
    else if (r.kind === "in") text = `박스 안 가운데 ${Math.round(r.pos * 100)}% · ${boxInfo(r)}`;
    else if (r.lastBrk) text = `지금 박스 없음 · 마지막: ${r.lastBrk.up ? "▲ 위" : "▼ 아래"} 이탈 확정 ${r.lastBrk.ago}봉 전`;
    else text = "지금 박스 없음";
    return h("div.scan-row.miss", { onclick: () => (close(), onPick(row.id, o.tf, { box: { minBars: o.boxMin } })) }, nameCell(row), h("span.hint", text));
  }
  function boxResults(sum) {
    const o = last.o;
    const hits = last.rows.filter((x) => x.r?.hit).sort(boxSort);
    const mids = last.rows.filter((x) => x.r?.mid).sort((a, b) => nearEdge(a.r) - nearEdge(b.r));
    const miss = last.rows.filter((x) => !x.r?.hit && !x.r?.mid);
    const count = (k) => (k === "all" ? hits.length : hits.filter((x) => x.r.kind === k).length);
    const shown = boxFilter === "all" ? hits : hits.filter((x) => x.r.kind === boxFilter);
    return [
      sum(hits.length),
      rankLine(),
      h(
        "p.hint",
        `차트 Auto Box와 같은 계산이에요: 끝난 봉으로만 정하고, 지금 만드는 봉은 ⚡ 꼬리표로만 보여요 (터치 3 · 가짜 이탈 ${BOX_OPT.back}봉 · 최소 폭 ${o.boxMin}봉).` +
          (o.boxMin !== 20 ? ` 차트 Auto Box 기본은 20봉이라 다른 박스가 보일 수 있어요.` : "") +
          ` 막대 = 지금 가격 위치 (가운데 칸이 박스).`
      ),
      hits.length ? h("div.set-row.scan-filter", segment(BOX_FILTERS.map(([k, label]) => [k, `${label} ${count(k)}`]), () => boxFilter, (v) => ((boxFilter = v), render()))) : null,
      ...shown.map(boxRow),
      mids.length ? h("details.scan-miss", h("summary", `박스 안 · 가운데 ${mids.length}개`), ...mids.map(boxMissRow)) : null,
      miss.length ? h("details.scan-miss", h("summary", `박스 없음 · 못 읽음 ${miss.length}개`), ...miss.map(boxMissRow)) : null,
    ];
  }

  function results() {
    if (!last) return [h("p.hint", "조건을 고르고 🔎 찾기를 누르세요. 걸린 종목을 누르면 그 종목 차트가 고른 봉으로 열려요.")];
    if (last.o.cond === "box") {
      const t = `${pad(last.at.getHours())}:${pad(last.at.getMinutes())}`;
      return boxResults((n) => h("div.scan-sum", h("b", n ? `${n}개 걸림` : "걸린 종목 없음"), h("span.hint", ` · ${last.rows.length}개 중 · ${condText(last.o)} · ${t}에 찾음`))).filter(Boolean);
    }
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
