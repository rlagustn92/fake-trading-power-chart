// 🔎 조건 검색 창 (0.39.0 → 0.40.0): 시장(본장 주식 / 24시간 선물·코인) → 대상 → 봉 → 조건 → 찾기. 줄을 누르면 그 종목 차트.
// 계산은 core/scan.js, 순위 목록은 core/ranks.js. 고른 값은 cfg.scan에 남는다 (시장마다 봉·대상 따로). 마지막 결과는 창을 닫았다 열어도 남는다.
import { h, segment } from "./dom.js";
import { displayName, describe } from "../core/symbols.js";
import { localDay } from "../core/tz.js";
import { upColor, downColor } from "../core/colors.js";
import { runScan, condText, withinText, lenName, buildTargets, boxWithinText, wonyWithinText, RANK_NS, SCAN_LENS, SCAN_FAST, SCAN_SLOW, SCAN_TFS, TF_NAME, BOX_MINS, BOX_WITHIN, BOX_OPT, BOX_NARROW, TURN_TFS, TURN_DEF, WONY_TFS, WONY_WINS, WONY_WITHIN, CYC_TFS, CYC_KINDS, CYC_WITHIN, CYC_REGIMES } from "../core/scan.js";
import { CY_NAME, regimeName } from "../indicators/cycle.js";
import { fillCombo, applyRecipe, isRecipe, currentRecipe, recipeOf, RECIPES, DIRS, DIR_NAME, DIR_TREND, BANDS, VOL_XS, DELTA_SIDES, VOL_N } from "../core/combo.js";
import { rules as tradeRules } from "../trade/engine.js";
import { W_DEF, F_DEF } from "../indicators/wonyotti.js";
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
  tradN: 30, // 24시간 순위 목록 몇 위까지 (0.61.0: 30 또는 60, 기본 30 = 예전과 같음)
  coinN: 30,
  boxMin: 20, // 📦 박스 최소 폭 (0.58.0, 20 = 차트 Auto Box 기본값)
  boxWithin: 3,
  wonyTfs: ["5m", "15m"], // 🎢 워뇨띠 (0.59.0): 봉 여러 개 · 급변 기준 (지표 기본 = 1시간만) · 최근 몇 봉
  wonyWins: [1],
  wonyWithin: 5,
  cycTfs: ["15m"], // 🔁 순환매 (0.61.0): 봉 여러 개 · 신호 (기본 = 진입 둘) · 최근 몇 봉 · 장세
  cycKinds: ["inL", "inS"],
  cycWithin: 3,
  cycRegime: "all",
  mine: [],
  tf: { stock: "1D", perp: "4h" },
  lists: { stock: ["watch", "mine", "kospi", "kosdaq", "us"], perp: ["watch", "mine", "tradfi", "coin"] },
};
const MARKETS = [
  ["stock", "📈 본장 주식"],
  ["perp", "🌙 24시간 선물·코인"],
];
const TF_SHORT = { "5m": "5분", "15m": "15분", "4h": "4시간", "1D": "일", "1W": "주", "1M": "월" };
const CONDS = [
  ["ma_up", "▲ 종가 돌파"],
  ["ma_down", "▼ 종가 이탈"],
  ["gc", "✚ 골든크로스"],
  ["dc", "✖ 데드크로스"],
  ["turn", "🕯️ 변곡 캔들"],
  ["box", "📦 박스"],
  ["wony", "🎢 워뇨띠"],
  ["combo", "🧩 조합"],
  ["cycle", "🔁 순환매"],
];
/** 분봉만 보는 조건 → 24시간 쪽만 (워뇨띠 0.59.0 · 조합 0.60.0 · 순환매 0.61.0) */
const PERP_ONLY = new Set(["wony", "combo", "cycle"]);
// 🔁 순환매 결과 (0.61.0): 신호 하나가 한 줄 · 칩 전부 / 롱 / 숏 / 진행 중
const CYC_FILTERS = [
  ["all", "전부"],
  ["long", "▲ 롱"],
  ["short", "▼ 숏"],
  ["run", "⏳ 진행 중"],
];
const CYC_NUM = ["①", "②", "③"];
// 🧩 조합 결과 (0.60.0): 📈 창 '큰 흐름 (이평)'과 같은 말
const MA_WORD = { up: "▲ 롱 쪽", down: "▼ 숏 쪽", mixed: "애매" };
// 🎢 워뇨띠 결과 (0.59.0): 신호 하나가 한 줄 (같은 종목이라도 봉·신호가 다르면 따로)
const WONY_FILTERS = [
  ["all", "전부"],
  ["long", "▲ 롱"],
  ["short", "▼ 숏"],
  ["follow", "▼ 따라 숏"],
  ["run", "⏳ 진행 중"],
];
const FOLLOW_COLOR = "#d77bff"; // 차트 따라 숏 화살표와 같은 보라
const WONY_NAME = { long: "롱 ①", short: "숏 ①", follow: "따라 숏" };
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

/** 🧩 조합을 찾을 수 없는 까닭 (없으면 null) */
function comboProblem(c) {
  if (!["dir", "box", "vol", "delta"].some((k) => c[k].on)) return "블록을 하나 넘게 켜 주세요 (🛡은 빼기만 해요)";
  if (c.dir.on && !c.dir.want.length) return "🧭 4시간 방향을 하나 넘게 골라 주세요";
  if (c.box.on && !c.box.bands.length) return "📦 띠를 하나 넘게 골라 주세요";
  return null;
}

/**
 * @param env {cfg, data, onPick(id, tf), pickSymbol(cb)}  pickSymbol: 종목 고르기 창을 열고 고른 id를 cb로 (내 목록 더하기)
 */
export function createScanPanel(root, { cfg, data, onPick, pickSymbol }) {
  /** cfg.scan을 그 자리에서 채운다 (늘 같은 객체 → 화면에서 잡아 둔 값을 고쳐도 저장된다). 0.39.0 값 {cond, len, within}은 그대로 이어 쓴다 */
  const opt = () => {
    if (!cfg.scan || typeof cfg.scan !== "object") cfg.scan = {};
    const s = cfg.scan;
    for (const k of ["market", "cond", "len", "fast", "slow", "within", "usN", "boxMin", "boxWithin", "wonyWithin", "cycWithin", "cycRegime"]) if (s[k] === undefined) s[k] = DEF[k];
    for (const k of ["tradN", "coinN"]) if (!RANK_NS.includes(s[k])) s[k] = DEF[k]; // 30 또는 60만 (0.61.0)
    for (const k of ["wonyTfs", "wonyWins", "cycTfs", "cycKinds"]) if (!Array.isArray(s[k])) s[k] = [...DEF[k]];
    fillCombo(s); // 🧩 조합 블록 (0.60.0, 마지막으로 쓴 조합)
    if (PERP_ONLY.has(s.cond)) s.market = "perp"; // 워뇨띠 · 조합은 24시간 쪽만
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
  let wonyFilter = "all"; // 🎢 워뇨띠 결과 거르기 칩
  let cycFilter = "all"; // 🔁 순환매 결과 거르기 칩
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
  /** 지금 조건에서 고를 수 있는 봉 (🕯 변곡 캔들은 일봉 · 주봉만, 저장된 4시간봉 같은 값은 안 건드린다) */
  const tfList = () => (opt().cond === "turn" ? TURN_TFS : SCAN_TFS[opt().market]);
  const tf = () => {
    const o = opt();
    const t = o.tf[o.market];
    return tfList().includes(t) ? t : tfList()[0];
  };
  const lists = () => new Set(opt().lists[market()] ?? []);
  /** 지금 고른 값 (찾기에 넘기는 모양) */
  const current = () => {
    const o = opt();
    return {
      market: o.market,
      tf: tf(),
      cond: o.cond,
      len: o.len,
      fast: o.fast,
      slow: o.slow,
      within: o.within,
      usN: o.usN,
      tradN: o.tradN,
      coinN: o.coinN,
      boxMin: o.boxMin,
      boxWithin: o.boxWithin,
      wonyTfs: [...o.wonyTfs],
      wonyWins: [...o.wonyWins],
      wonyWithin: o.wonyWithin,
      cycTfs: [...o.cycTfs],
      cycKinds: [...o.cycKinds],
      cycWithin: o.cycWithin,
      cycRegime: o.cycRegime,
      combo: JSON.parse(JSON.stringify(o.combo)),
      fees: tradeRules(cfg.trade ?? {}), // 박스 손익비 · 본전 승률 (💰 모의매매 수수료 설정, 차트 Auto Box와 같음)
      lists: [...lists()],
    };
  };
  /** 시장 바꾸기: 본장으로 가면 워뇨띠·조합은 이평 돌파로 (분봉이라 24시간 쪽만) */
  const setMarket = (v) => {
    const o = opt();
    if (v === "stock" && PERP_ONLY.has(o.cond)) o.cond = "ma_up";
    set("market", v);
  };
  /** 조건 바꾸기: 워뇨띠·조합을 고르면 24시간 쪽으로 */
  const setCond = (v) => {
    if (PERP_ONLY.has(v)) opt().market = "perp";
    set("cond", v);
  };
  /** 여러 개 고르기 값 켜고 끄기 (워뇨띠 봉·급변 기준) */
  const flipIn = (k, v, all) => {
    const o = opt();
    const has = new Set(o[k]);
    has.has(v) ? has.delete(v) : has.add(v);
    o[k] = all.filter((x) => has.has(x));
    save();
    render();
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
        : [["watch", "관심종목"], ["mine", "내 목록"], ["tradfi", `주식·원자재 선물 ${o.tradN}`], ["coin", `코인 선물 ${o.coinN}`]];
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
    const wony = o.cond === "wony";
    const combo = o.cond === "combo";
    const cyc = o.cond === "cycle";
    findBtn.disabled = busy || badPair || !use.size || (wony && (!o.wonyTfs.length || !o.wonyWins.length)) || (combo && !!comboProblem(o.combo)) || (cyc && (!o.cycTfs.length || !o.cycKinds.length));
    const box = o.cond === "box";
    const turn = o.cond === "turn";
    // 🕯 변곡 캔들 줄 (0.73.0): 고를 것은 위의 봉(일 · 주)뿐, 여기는 설명 한 줄 (사용자: "너무 복잡한데")
    const turnRows = () => [h("div.set-row", h("span.set-label", ""), h("span.hint", `최근 ${TURN_DEF[t].n}${t === "1W" ? "주" : "일"} 최고가 · 최저가를 찍은 몸통 작은 봉 (긴 꼬리 · 도지) · 최근 ${TURN_DEF[t].within}봉 안 · 끝난 봉만`))];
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
    // 🎢 워뇨띠 조건 줄 (0.59.0): 봉 (5·15분, 여러 개) · 급변 기준 (1·4·24시간, 여러 개) · 언제. 나머지는 지표 기본값 그대로
    const wonyRows = () => [
      h(
        "div.set-row",
        h("span.set-label", "봉"),
        toggles(WONY_TFS.map((x) => [x, TF_SHORT[x]]), (v) => o.wonyTfs.includes(v), (v) => flipIn("wonyTfs", v, WONY_TFS)),
        h("span.hint", o.wonyTfs.length ? "여러 개 고르면 다 봐요 · 워뇨띠 지표는 1·3·5·15분봉에서만 화살표가 나와요" : "⚠ 봉을 하나 넘게 골라 주세요")
      ),
      h(
        "div.set-row",
        h("span.set-label", "급변 기준"),
        toggles(WONY_WINS.map((w) => [w, `${w}시간`]), (v) => o.wonyWins.includes(v), (v) => flipIn("wonyWins", v, WONY_WINS)),
        h("span.hint", o.wonyWins.length ? `켠 것 중 하나라도 평소의 ${W_DEF.k}배 넘게 쏠리면 (지표의 '급변 기준'과 같아요 · 지표 기본은 1시간만)` : "⚠ 하나 넘게 골라 주세요")
      ),
      h(
        "div.set-row",
        h("span.set-label", "언제"),
        segment(WONY_WITHIN.map((n) => [n, wonyWithinText(n).replace(/ 안$/, "")]), () => o.wonyWithin, (v) => set("wonyWithin", v)),
        h("span.hint", "신호는 끝난 봉에서만 떠요 (지금 만드는 봉은 안 봐요)")
      ),
    ];
    // 🧩 조합 줄 (0.60.0): 레시피 4개 · 묶기 · 블록 다섯 (켬/끔 + 고르기). 값은 cfg.scan.combo에 그대로 (마지막 조합이 남는다)
    const comboRows = () => {
      const cb = o.combo;
      const upd = () => {
        cb.recipe = currentRecipe(cb)?.key ?? null;
        save();
        render();
      };
      const flipArr = (arr, v, all) => {
        const has = new Set(arr);
        has.has(v) ? has.delete(v) : has.add(v);
        return all.filter((x) => has.has(x));
      };
      const blk = (k, label, ctl, hint) =>
        h(
          `div.set-row.combo-blk${cb[k].on ? "" : ".off"}`,
          h("span.set-label", label),
          h(`button.combo-on${cb[k].on ? ".on" : ""}`, { onclick: () => ((cb[k].on = !cb[k].on), upd()) }, cb[k].on ? "켬" : "끔"),
          ctl,
          hint ? h("span.hint", hint) : null
        );
      const problem = comboProblem(cb);
      return [
        h(
          "div.set-row.combo-recipes",
          h("span.set-label", "레시피"),
          ...RECIPES.map((r) =>
            h(
              `button${isRecipe(cb, r.key) ? ".on" : ""}`,
              {
                onclick: () => {
                  applyRecipe(cb, r.key);
                  save();
                  render();
                  find();
                },
                "data-tip-text": `🧭 ${DIR_NAME[r.dir]} + 📦 ${r.band === "top" ? "위 띠" : "아래 띠"} + 🛡 반대 힘 빼기\n목표: ${DIR_TREND[r.dir] ? "반대 띠까지 (흐름을 따르는 자리)" : "박스 가운데까지만 (흐름을 거스르는 자리)"}\n누르면 블록이 맞춰지고 바로 찾아요`,
              },
              r.name
            )
          ),
          h("span.hint", "누르면 바로 찾아요")
        ),
        h("div.set-row", h("span.set-label", "묶기"), segment([["all", "모두 맞음"], ["any", "하나라도"]], () => cb.join, (v) => ((cb.join = v), upd())), h("span.hint", cb.join === "all" ? "켠 블록이 다 맞아야 · 🧭와 📦는 같은 쪽(숏·롱)이어야 맞음" : "켠 블록 중 하나라도 맞으면")),
        blk("dir", "🧭 4시간 방향", toggles(DIRS, (v) => cb.dir.want.includes(v), (v) => ((cb.dir.want = flipArr(cb.dir.want, v, DIRS.map((d) => d[0]))), upd())), "끝난 4시간봉의 고점·저점 둘씩 (📈 큰 흐름 창과 같은 꼭짓점)"),
        blk(
          "box",
          "📦 박스 자리",
          [toggles(BANDS, (v) => cb.box.bands.includes(v), (v) => ((cb.box.bands = flipArr(cb.box.bands, v, BANDS.map((b) => b[0]))), upd())), segment(BOX_MINS.map((n) => [n, n === 20 ? "20봉 (차트)" : `${n}봉`]), () => cb.box.minBars, (v) => ((cb.box.minBars = v), upd()))],
          "15분봉 박스 (없으면 5분) · 끝난 봉 종가가 그 띠 안"
        ),
        blk("vol", "📊 띠 봉 거래량", segment(VOL_XS.map((x) => [x, `${x}배`]), () => cb.vol.x, (v) => ((cb.vol.x = v), upd())), `띠 봉 ÷ 앞 날들의 같은 시각 봉 평균 (최근 ${VOL_N}개) · 🛡도 이 배수`),
        blk("delta", "⚖ 델타", segment(DELTA_SIDES, () => cb.delta.side, (v) => ((cb.delta.side = v), upd())), "띠 봉의 시장가 매수 비중 (바이낸스 체결)"),
        blk("counter", "🛡 반대 힘 빼기", null, `숏 자리에 띠 봉 ${cb.vol.x}배 이상 + 양봉 + 매수 우세면 뺌 (롱은 반대) · 뺀 것은 따로 보여요`),
        problem ? h("div.set-row", h("span.set-label", ""), h("span.hint.scan-flag", `⚠ ${problem}`)) : null,
      ];
    };
    // 🔁 순환매 줄 (0.61.0): 봉 (5·15분·4시간, 여러 개) · 신호 (여러 개) · 언제 · 장세. 나머지는 지표 기본값 그대로
    const cycRows = () => [
      h(
        "div.set-row",
        h("span.set-label", "봉"),
        toggles(CYC_TFS.map((x) => [x, TF_SHORT[x]]), (v) => o.cycTfs.includes(v), (v) => flipIn("cycTfs", v, CYC_TFS)),
        h("span.hint", o.cycTfs.length ? "여러 개 고르면 다 봐요 · 채점은 15분봉으로 했어요" : "⚠ 봉을 하나 넘게 골라 주세요")
      ),
      h(
        "div.set-row",
        h("span.set-label", "신호"),
        toggles(CYC_KINDS.map((k) => [k, `${k === "inL" || k === "prepL" ? "▲" : "▼"} ${CY_NAME[k]}`]), (v) => o.cycKinds.includes(v), (v) => flipIn("cycKinds", v, CYC_KINDS)),
        h("span.hint", o.cycKinds.length ? "큰 준비는 준비에 들어가요 (줄에 '큰')" : "⚠ 하나 넘게 골라 주세요")
      ),
      h(
        "div.set-row",
        h("span.set-label", "언제"),
        segment(CYC_WITHIN.map((n) => [n, boxWithinText(n).replace(/ 안$/, "")]), () => o.cycWithin, (v) => set("cycWithin", v)),
        h("span.hint", "신호는 끝난 봉에서만 떠요 (지금 만드는 봉은 안 봐요)")
      ),
      h(
        "div.set-row",
        h("span.set-label", "장세"),
        segment(CYC_REGIMES.map((k) => [k, k === "all" ? "전체" : `${regimeName(k)}만`]), () => o.cycRegime, (v) => set("cycRegime", v)),
        h("span.hint", "일봉 EMA50·200 · 전날까지 끝난 일봉 · 다른 장세는 접어서 따로 보여요")
      ),
    ];
    // 24시간 순위 목록 30위 · 60위 (0.61.0): 켠 목록만 단추. 60위 + 워뇨띠·조합이면 첫 검색이 길다는 안내
    const perpRankRow = () => {
      if (m !== "perp" || !(use.has("tradfi") || use.has("coin"))) return null;
      const seg = (k) => segment(RANK_NS.map((n) => [n, `${n}위`]), () => o[k], (v) => set(k, v));
      const slow = (wony || combo) && ((use.has("tradfi") && o.tradN === 60) || (use.has("coin") && o.coinN === 60));
      return h(
        "div.set-row",
        h("span.set-label", ""),
        ...(use.has("tradfi") ? [h("span.hint", "주식·원자재 선물은"), seg("tradN"), h("span.hint", "까지")] : []),
        ...(use.has("coin") ? [h("span.hint", "코인 선물은"), seg("coinN"), h("span.hint", "까지")] : []),
        slow ? h("span.hint.scan-flag", "처음 찾기는 2~3분 걸릴 수 있어요 (바이낸스 한도의 절반을 지켜요) · 1시간 안에 다시 찾으면 빨라요") : null
      );
    };
    return h(
      "div.al-form.scan-form",
      h(
        "div.set-row",
        h("span.set-label", "시장"),
        segment(MARKETS, () => o.market, (v) => setMarket(v)),
        h("span.hint", wony ? "워뇨띠는 분봉이라 24시간 선물·코인에서만 찾아요" : cyc ? "순환매는 분봉이라 24시간 선물·코인에서만 찾아요" : combo ? "조합은 4시간·15분·5분봉이라 24시간 선물·코인에서만 찾아요" : turn ? (m === "stock" ? "정규장 봉 · 끝난 봉만" : "바이낸스 기준 · 끝난 봉만 (한국 시각 오전 9시에 하루가 끝나요)") : m === "stock" ? "정규장 봉 · 장중이면 오늘 봉은 토스 실시간 가격" : "바이낸스 기준 · 안 끝난 봉도 지금 가격으로")
      ),
      h("div.set-row", h("span.set-label", "대상"), toggles(listOpts, (v) => use.has(v), flip)),
      m === "stock" && use.has("us") ? h("div.set-row", h("span.set-label", ""), h("span.hint", "미국은"), segment([[30, "30위"], [50, "50위"], [100, "100위"]], () => o.usN, (v) => set("usN", v)), h("span.hint", "까지")) : null,
      perpRankRow(),
      ownNote ? h("div.set-row", h("span.set-label", ""), h("span.hint", ownNote)) : null,
      wony || combo || cyc ? null : h("div.set-row", h("span.set-label", "봉"), segment(tfList().map((x) => [x, TF_SHORT[x]]), () => t, (v) => ((o.tf[m] = v), save(), render()))),
      h("div.set-row", h("span.set-label", "조건"), segment(CONDS, () => o.cond, (v) => setCond(v))),
      wony ? wonyRows() : combo ? comboRows() : cyc ? cycRows() : box ? boxRows() : turn ? turnRows() : maRows(),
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
      wonyFilter = "all";
      cycFilter = "all";
      prog.textContent = "";
    } catch (e) {
      prog.textContent = `찾기 실패 · ${String(e?.message ?? e)}`;
    } finally {
      busy = false;
      render();
    }
  }

  /** 봉 시작 시각 글자: 15분 "12/03 13:15" · 4시간 "12/03 13시" · 일 "12/03(수)" · 주 "12/01(월) 주" · 월 "12월" */
  const barTime = (t, tf) => (tf === "5m" || tf === "15m" ? kstMin(t) : tf === "4h" ? kstHour(t) : tf === "1D" ? md(t) : tf === "1W" ? `${md(t)} 주` : month(t));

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
        // 저장된 목록이 고른 개수보다 짧으면 (예전에 30위로 받아 둔 것) 그만큼만 본다 (0.61.0)
        const short = x.got != null && x.got < x.n ? ` · 저장된 목록 ${x.got}개뿐` : "";
        return `${name} · 저장된 목록 (${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())})${short}`;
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

  // ── 🕯 변곡 캔들 결과 (0.73.0): 꼬리가 긴 순서, 작은 캔들 그림 + 꼬리 끝 가격 ──
  /** 언제: 일봉 "12/18(금)" · 주봉 "이번 주 · 지난주 · 2주 전" */
  function turnWhen(row, t) {
    if (last.o.tf !== "1W") return md(t);
    const today = localDay(row.info.dayTz, Date.now() / 1000);
    const w = Math.floor((today - t) / (7 * 86400));
    return w <= 0 ? "이번 주" : w === 1 ? "지난주" : `${w}주 전`;
  }
  const turnSide = (x) => (x.side === "top" ? "▼ 꼭대기" : "▲ 바닥");
  /** 그 봉을 작게 그린 그림 (가는 선 = 꼬리, 굵은 칸 = 몸통, 색 = 차트 캔들 색) */
  function miniCandle(b) {
    const y = (p) => ((b.h - p) / (b.h - b.l)) * 100;
    const [a, z] = [y(Math.max(b.o, b.c)), y(Math.min(b.o, b.c))];
    return h("span.scan-candle", { style: `color:${b.c >= b.o ? upColor() : downColor()}` }, h("b"), h("i", { style: `top:${a}%;height:max(2px, ${z - a}%)` }));
  }
  function turnRow(row) {
    const { r } = row;
    const o = last.o;
    const top = r.side === "top";
    const col = top ? downColor() : upColor();
    return h(
      "div.scan-row.turn",
      {
        onclick: () => (close(), onPick(row.id, o.tf)),
        "data-tip-text": `${barTime(r.t, o.tf)} 봉 · 시 ${px(r.bar.o)} 고 ${px(r.bar.h)} 저 ${px(r.bar.l)} 종 ${px(r.bar.c)}\n${top ? "윗꼬리" : "아랫꼬리"} ${Math.round(r.tail * 100)}% · 몸통 ${Math.round(r.body * 100)}% (봉 전체 길이에서)\n누르면 ${describe(row.id).label} ${TF_NAME[o.tf]} 차트로`,
      },
      nameCell(row),
      h("span.scan-badge", { style: `color:${col};border-color:${col}` }, `${turnSide(r)} · ${turnWhen(row, r.t)}`),
      miniCandle(r.bar),
      h("span.scan-tip", h("b", `꼬리 끝 ${px(r.tip)}`), h("span.hint", ` 지금보다 ${pctText(r.dist)}`)),
      h("span.scan-price", px(r.close))
    );
  }
  function turnMissRow(row) {
    const { r } = row;
    const o = last.o;
    let text;
    if (!r) text = row.err ? `못 읽음 · ${row.err}` : `봉이 모자라요 (끝난 봉 ${TURN_DEF[o.tf].n}개 필요)`;
    else if (r.broken) text = `${turnSide(r.broken)} · ${turnWhen(row, r.broken.t)} · 꼬리 끝 ${px(r.broken.tip)} 깨짐`;
    else text = `최근 ${TURN_DEF[o.tf].within}봉 안에 없음`;
    return h("div.scan-row.miss", { onclick: () => (close(), onPick(row.id, o.tf)) }, nameCell(row), h("span.hint", text));
  }
  function turnResults(sum) {
    const hits = last.rows.filter((x) => x.r?.hit).sort((a, b) => b.r.tail - a.r.tail);
    const miss = last.rows.filter((x) => !x.r?.hit).sort((a, b) => !!b.r?.broken - !!a.r?.broken);
    const late = last.rows.filter((x) => x.late).length;
    return [
      sum(hits.length),
      rankLine(),
      h("p.hint", "꼬리가 긴 순서예요. 꼬리 끝 가격이 이미 깨진 종목은 뺐어요. 볼 종목을 골라 주는 검색이지 롱 · 숏 신호가 아니에요 (지난 기록으로 세어 보니 이 모양만으로는 방향이 반반이었어요)."),
      late ? h("p.hint", `⏳ ${late}개는 방금 끝난 장의 봉이 아직 안 와서 그 전 봉까지만 봤어요 (미국 주식은 장이 끝나고 몇 시간 걸려요).`) : null,
      ...hits.map(turnRow),
      miss.length ? h("details.scan-miss", h("summary", `안 걸린 종목 ${miss.length}개`), ...miss.map(turnMissRow)) : null,
    ];
  }

  // ── 🎢 워뇨띠 결과 (0.59.0) ──
  const leftText = (sec) => {
    const m = Math.max(0, Math.round(sec / 60));
    return m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}` : `${m}분`;
  };
  /** 지난 시간: "40분" · "3시간 20분" · "3일" (이틀 넘으면 일) */
  const sinceText = (sec) => (sec >= 48 * 3600 ? `${Math.round(sec / 86400)}일` : leftText(sec));
  const wonyColor = (s) => (s.kind === "follow" ? FOLLOW_COLOR : s.short ? downColor() : upColor());
  /** "▲ 롱 ① · 5분 · 2봉 전" (급변 기준이 1시간만이 아니면 맞은 기준 "롱 ① 4h", 같은 쏠림의 다음 자리면 "추가") */
  function wonyBadge(s, only1) {
    const win = only1 || s.kind === "follow" ? "" : ` ${s.hits.map((x) => x.w).join("·")}h`;
    return `${s.short ? "▼" : "▲"} ${WONY_NAME[s.kind]}${win}${s.add ? " 추가" : ""} · ${TF_SHORT[s.tf]} · ${agoText(s.ago)}`;
  }
  /** 맞은 기준: "1시간 −2.10% (평소의 2.4배) · 거래량 평소의 3.1배" */
  function wonyInfo(s) {
    const parts = s.hits.map((x) => `${x.w}시간 ${pctText(x.ch, 2)} (평소의 ${x.x.toFixed(1)}배)`);
    if (s.vx != null) parts.push(`거래량 평소의 ${s.vx.toFixed(1)}배`);
    if (s.withFollow) parts.push("같은 봉에 따라 숏도");
    return parts.join(" · ");
  }
  /** 진행: "진행 중 · 2칸 찼음 · 1시간 20분 남음" · "○ 익절로 끝" · "✕ 손절로 끝" · "⏱ 시간 정리로 끝 (+0.05%)" */
  function wonyStatus(s) {
    if (!s.end) return [`⏳ 진행 중 · ${s.kind === "follow" ? "" : `${s.stage}칸 찼음 · `}${leftText(s.left)} 남음`, "run"];
    const where = s.endAgo < 0 ? "지금 봉에서 " : "";
    if (s.end.kind === "tp") return [`○ ${where}익절로 끝`, "done"];
    if (s.end.kind === "sl") return [`✕ ${where}손절로 끝`, "done"];
    return [`⏱ 시간 정리로 끝 (${pctText(s.end.full, 2)})`, "done"];
  }
  function wonyTip(s) {
    const tp = s.tp != null ? ` · 익절 ${px(s.tp)}` : "";
    const plan = s.kind === "follow" ? `진입 ${px(s.entry)} (1칸) · 손절 ${px(s.stop)} (최근 1시간 고점)` : `① ${px(s.entry)} · 손절 ${px(s.stop)}${tp}`;
    return `${barTime(s.t, s.tf)} 봉(한국 시각)이 끝날 때 신호\n${plan}`;
  }
  function wonyRow({ row, s }) {
    const o = last.o;
    const col = wonyColor(s);
    const only1 = o.wonyWins.length === 1 && o.wonyWins[0] === 1;
    const [state, cls] = wonyStatus(s);
    return h(
      "div.scan-row.box",
      { onclick: () => (close(), onPick(row.id, s.tf, { wony: { wins: o.wonyWins }, range: "1D" })), "data-tip-text": `${wonyTip(s)}\n누르면 ${describe(row.id).label} ${TF_NAME[s.tf] ?? s.tf} 차트로` },
      nameCell(row),
      h("span.scan-badge", { style: `color:${col};border-color:${col}` }, wonyBadge(s, only1)),
      h("span.scan-wstate." + cls, state),
      h("span.scan-boxinfo", wonyInfo(s), row.warn ? h("span.scan-flag", ` ⚠ ${row.warn}`) : null),
      h("span.scan-price", { "data-tip-text": s.kind === "follow" ? "지금 가격 · 진입가 대비" : "지금 가격 · ① 진입가 대비" }, `${px(row.r.byTf[s.tf]?.close ?? s.entry)} (${s.kind === "follow" ? "진입" : "①"}${pctText(s.nowPct, 2)})`)
    );
  }
  /** 신호 없는 종목: 가장 가까운 봉의 지금 상태 "5분 · 지금 1시간 −1.2% (평소의 1.6배, 2배면 신호) · 마지막 신호 ▲ 롱 ① 3시간 전" */
  function wonyMissRow(row) {
    const o = last.o;
    const r = row.r;
    let text;
    if (!r) text = row.err ? `못 읽음 · ${row.err}` : "봉이 모자라요";
    else if (!r.best) text = "지금 움직임을 못 쟀어요 (봉이 모자라요)";
    else {
      const { tf, check: c, last: ls } = r.best;
      const k = W_DEF.k;
      text = `${TF_SHORT[tf]} · 지금 ${c.w}시간 ${pctText(c.ch, 2)} (평소의 ${c.x.toFixed(1)}배${c.x >= k ? " ✓" : `, ${k}배면`})`;
      // 쏠림은 넘었는데 신호가 아니면 무엇이 모자란지 (차트 범례 '기다리는 중'과 같은 ✓✗)
      if (c.x >= k) {
        const top = c.short;
        text += ` · 1시간 ${top ? "꼭대기" : "바닥"} ${c.edge1 ? "✓" : "✗"} · 하루 범위 ${top ? "위" : "아래"} ${W_DEF.edge}% 안 ${c.edge24 ? "✓" : `✗ (지금 ${Math.round((top ? 1 - c.pos : c.pos) * 100)}%)`}`;
        if (c.edge1 && c.edge24) text += " · 이어지는 쏠림이라 새 신호 아님 (30분 안에 같은 쪽이 맞았음)";
      }
      if (ls) text += ` · 마지막 신호 ${ls.kind === "long" ? "▲" : "▼"} ${WONY_NAME[ls.kind]} ${sinceText(last.at.getTime() / 1000 - (ls.t + (tf === "5m" ? 300 : 900)))} 전`;
    }
    if (row.warn) text += ` · ⚠ ${row.warn}`;
    const tf0 = r?.best?.tf ?? o.wonyTfs[0] ?? "5m";
    return h("div.scan-row.miss", { onclick: () => (close(), onPick(row.id, tf0, { wony: { wins: o.wonyWins }, range: "1D" })) }, nameCell(row), h("span.hint", text));
  }
  function wonyResults(sum) {
    const o = last.o;
    const sigs = [];
    for (const row of last.rows) for (const s of row.r?.sigs ?? []) sigs.push({ row, s });
    sigs.sort((a, b) => b.s.endT - a.s.endT || (b.s.hits[0]?.x ?? 0) - (a.s.hits[0]?.x ?? 0));
    const pick = (k) => (k === "all" ? sigs : k === "run" ? sigs.filter((x) => !x.s.end) : sigs.filter((x) => x.s.kind === k));
    const shown = pick(wonyFilter);
    const miss = last.rows.filter((x) => !x.r?.hit).sort((a, b) => (b.r?.best?.check.x ?? -1) - (a.r?.best?.check.x ?? -1));
    const nSym = last.rows.filter((x) => x.r?.hit).length;
    const short1h = last.rows.some((x) => Object.values(x.r?.byTf ?? {}).some((y) => y?.h1Short));
    return [
      sum(nSym, sigs.length),
      rankLine(),
      h(
        "p.hint",
        `차트 워뇨띠 지표와 같은 계산이에요 (기본값: 평소의 ${W_DEF.k}배 · 1시간 바닥(숏은 꼭대기) · 하루 범위 끝 ${W_DEF.edge}% · 사다리 1:2:3 ${W_DEF.gap}% 간격 · 익절 평단 +${W_DEF.tp}% · 손절 ${W_DEF.sl}% · ${W_DEF.hold}시간 정리 · 따라 숏 ${F_DEF.hold}시간). ` +
          `끝난 봉에서만 찾아요. 위에서부터 최근 신호예요. 지난 시험에서는 아무 때나 들어간 것보다 낫지 않았어요 — 표시일 뿐, 판단은 직접.`
      ),
      short1h ? h("p.hint", "⚠ 1시간봉이 모자란 종목이 있어요 (24시간 기준은 31일, 따라 숏은 16일치 필요) — 그 종목은 4·24시간 기준·따라 숏이 덜 나올 수 있어요.") : null,
      sigs.length ? h("div.set-row.scan-filter", segment(WONY_FILTERS.map(([k, label]) => [k, `${label} ${pick(k).length}`]), () => wonyFilter, (v) => ((wonyFilter = v), render()))) : null,
      ...shown.map(wonyRow),
      miss.length ? h("details.scan-miss", h("summary", `신호 없음 · 못 읽음 ${miss.length}개 (지금 평소의 몇 배인지 큰 순)`), ...miss.map(wonyMissRow)) : null,
    ];
  }

  // ── 🔁 순환매 결과 (0.61.0) ──
  const isPrepKind = (k) => k === "prepL" || k === "prepS";
  const regColor = (r) => (r === "bull" ? upColor() : r === "bear" ? downColor() : r === "turn" ? "#f5c542" : "#a0a6ae");
  /** "▲ 롱 진입 · 15분 · 2봉 전" (· 큰) */
  const cycBadge = (s) => `${s.side > 0 ? "▲" : "▼"} ${CY_NAME[s.kind]} · ${TF_SHORT[s.tf]} · ${agoText(s.ago)}${s.big ? " · 큰" : ""}`;
  /** 상태 [글자, class]: "① 들어감 · 평단 대비 +0.3%" · "○ 익절" · 준비면 "양봉 기다림 (4봉 남음)" */
  function cycStatus(s) {
    if (isPrepKind(s.kind)) {
      if (s.entered != null) return [`→ 진입 떴음 (${agoText(s.entered)})`, "done"];
      return s.left > 0 ? [`⏳ ${s.side > 0 ? "양봉" : "음봉"} 기다림 · ${s.left}봉 남음`, "run"] : ["진입 없이 지나감", "done"];
    }
    if (s.stage == null) return ["계획 없음 (ATR 모름)", "done"];
    if (s.why == null) return [`⏳ ${s.stage === 1 ? "① 들어감" : `${CYC_NUM[s.stage - 1]} 참`} · 평단 대비 ${pctText(s.avgPct, 2)}`, "run"];
    const where = s.endAgo === 0 ? "" : ` (${agoText(s.endAgo)})`;
    if (s.why === "tp") return [`○ 익절${where}`, "done"];
    if (s.why === "sl") return [`✕ 손절${where}`, "done"];
    return [`⏱ 시간 정리${where}`, "done"];
  }
  const cycRunning = (s) => (isPrepKind(s.kind) ? s.entered == null && s.left > 0 : s.stage != null && s.why == null);
  function cycTip(s) {
    const when = `${barTime(s.t, s.tf)} 봉(한국 시각)이 끝날 때 신호`;
    if (isPrepKind(s.kind)) return `${when}\n준비는 진입이 아니에요: 과열됐으니 따라가지 말고 ${s.side > 0 ? "양봉" : "음봉"}을 기다리세요 (6봉 안)`;
    if (s.stage == null) return when;
    return `${when}\n① ${px(s.e0)} · ② ${px(s.adds[0])} · ③ ${px(s.adds[1])} (같은 크기) · 손절 ${px(s.stop)} · 익절 ${px(s.tp)} (평단 + 0.5 ATR)`;
  }
  function cycRow({ row, s }) {
    const col = s.side > 0 ? upColor() : downColor();
    const rc = regColor(row.r.regime);
    const [state, cls] = cycStatus(s);
    const base = isPrepKind(s.kind) ? "준비" : "①";
    return h(
      "div.scan-row.box",
      { onclick: () => (close(), onPick(row.id, s.tf, { cycle: true })), "data-tip-text": `${cycTip(s)}\n누르면 ${describe(row.id).label} ${TF_NAME[s.tf] ?? s.tf} 차트로` },
      nameCell(row),
      h("span.scan-badge", { style: `color:${col};border-color:${col}` }, cycBadge(s)),
      h("span.scan-badge", { style: `color:${rc};border-color:${rc}`, "data-tip-text": "장세 (일봉 EMA50·200 · 전날까지 끝난 일봉)" }, regimeName(row.r.regime)),
      h("span.scan-wstate." + cls, state),
      row.warn ? h("span.scan-boxinfo", h("span.scan-flag", `⚠ ${row.warn}`)) : null,
      h("span.scan-price", { "data-tip-text": `지금 가격 · ${base} 가격 대비` }, `${px(row.r.byTf[s.tf]?.close ?? s.e0)} (${base}${pctText(s.nowPct, 2)})`)
    );
  }
  /** 신호 없는 종목: "장세 강세 · 마지막 신호 ▲ 롱 진입 15분 12봉 전" */
  function cycMissRow(row) {
    const o = last.o;
    const r = row.r;
    let text;
    if (!r) text = row.err ? `못 읽음 · ${row.err}` : "봉이 모자라요";
    else {
      const ls = r.last;
      text = `장세 ${regimeName(r.regime)}${r.regime == null && r.dcount < 200 ? ` (일봉 ${r.dcount}개뿐)` : ""} · ${ls ? `마지막 신호 ${CY_NAME[ls.kind]}${ls.big ? " (큰)" : ""} ${TF_SHORT[ls.tf]} ${agoText(ls.ago)}` : "받은 봉 안에 고른 신호 없음"}`;
    }
    if (row.warn) text += ` · ⚠ ${row.warn}`;
    const tf0 = r?.last?.tf ?? o.cycTfs[0] ?? "15m";
    return h("div.scan-row.miss", { onclick: () => (close(), onPick(row.id, tf0, { cycle: true })) }, nameCell(row), h("span.hint", text));
  }
  function cycResults(sum) {
    const sigs = [];
    const outs = [];
    for (const row of last.rows) for (const s of row.r?.sigs ?? []) (row.r.hit ? sigs : outs).push({ row, s });
    const byNew = (a, b) => b.s.endT - a.s.endT;
    sigs.sort(byNew);
    outs.sort(byNew);
    const pick = (k) => (k === "all" ? sigs : k === "run" ? sigs.filter((x) => cycRunning(x.s)) : sigs.filter((x) => (k === "long" ? x.s.side > 0 : x.s.side < 0)));
    const shown = pick(cycFilter);
    const nSym = last.rows.filter((x) => x.r?.hit).length;
    const nOut = last.rows.filter((x) => x.r?.out).length;
    const miss = last.rows.filter((x) => !x.r?.hit && !x.r?.out);
    return [
      sum(nSym, sigs.length),
      rankLine(),
      h(
        "p.hint",
        "차트 순환매 세트 지표와 같은 계산이에요 (끝난 봉만 · 장세는 전날까지 끝난 일봉 EMA50·200 · 3분할 ① 지금 · ② −1 ATR · ③ −2 ATR · 손절 −3.5 ATR · 익절 평단 + 0.5 ATR · 100봉). " +
          "위에서부터 최근 신호예요. 수수료를 빼면 대부분 마이너스인 연습판이에요 — 표시일 뿐, 판단은 직접."
      ),
      sigs.length ? h("div.set-row.scan-filter", segment(CYC_FILTERS.map(([k, label]) => [k, `${label} ${pick(k).length}`]), () => cycFilter, (v) => ((cycFilter = v), render()))) : null,
      ...shown.map(cycRow),
      nOut ? h("details.scan-miss", h("summary", `장세가 달라 뺀 ${nOut}개`), ...outs.map(cycRow)) : null,
      miss.length ? h("details.scan-miss", h("summary", `신호 없음 · 못 읽음 ${miss.length}개`), ...miss.map(cycMissRow)) : null,
    ];
  }

  // ── 🧩 조합 결과 (0.60.0) ──
  const TF_KO = { "5m": "5분", "15m": "15분" };
  /** 띠 끝까지 (0 = 끝). 자리가 아니면 뒤로 */
  const nearOf = (r) => r?.spot?.near ?? 9;
  /** [글자, 색]: "▼ 숏 자리 · 하락장 숏" */
  function comboBadge(r) {
    const s = r.judge?.side;
    const rec = recipeOf(r.dir, r.spot?.edge);
    const word = s < 0 ? "▼ 숏 자리" : s > 0 ? "▲ 롱 자리" : "● 맞음";
    return [rec && r.judge?.checks.box?.ok ? `${word} · ${rec.name}` : word, s < 0 ? downColor() : s > 0 ? upColor() : BOX_COLOR];
  }
  /** "4H 하락 · 이평 ▼ 숏 쪽" */
  const dirText = (r) => `4H ${r.dir ? DIR_NAME[r.dir] : "꼭짓점 모자람"}${r.ma ? ` · 이평 ${MA_WORD[r.ma]}` : ""}`;
  /** "15분 박스 높이 0.82% · 34봉 · 위 띠 · 끝까지 높이의 6% · 가짜 이탈 뒤" */
  function comboBoxText(r) {
    if (!r.st && !r.tf) return "";
    const tfN = TF_KO[r.tf] ?? "15분";
    if (!r.spot?.has) return r.no5 ? "15분·5분 모두 지금 박스 없음" : `${tfN} 지금 박스 없음`;
    const b = r.st.box;
    const parts = [`${tfN} 박스 높이 ${b.height.toFixed(b.height < 1 ? 2 : 1)}% · ${b.width}봉`];
    if (r.spot.edge) parts.push(`${r.spot.edge === "top" ? "위" : "아래"} 띠 · 끝까지 높이의 ${Math.round(r.spot.near * 100)}%`);
    else if (r.st.kind === "out") parts.push(`${r.st.up ? "위" : "아래"}로 나감? (띠 밖)`);
    else parts.push(`박스 안 가운데 ${Math.round(r.st.pos * 100)}%`);
    if (r.spot.fake) parts.push("가짜 이탈 뒤");
    return parts.join(" · ");
  }
  /** "거래량 같은 시각 평소의 1.8배 · 매수 62%" */
  function comboFlowText(r) {
    if (!r.bar) return "";
    const v = r.vol?.x != null ? `거래량 같은 시각 평소의 ${r.vol.x.toFixed(1)}배` : `거래량 평소 모름 (같은 시각 봉 ${r.vol?.n ?? 0}개뿐)`;
    return `${v} · ${r.delta ? `매수 ${Math.round(r.delta.share * 100)}%` : "델타 없음"}`;
  }
  /** 손익비 (띠 안쪽 선에 지정가, 수수료 포함 · 차트 Auto Box와 같은 셈): "▼ 띠 123.4에서 · 손절 130.2 · 목표 반대 띠 118.0 · 손익비 2.1 · 본전 승률 38%" */
  function comboRR(r) {
    const q = r.rr;
    if (!q || !r.spot?.edge) return "";
    const L = q.band;
    const pc = (x) => `${Math.round(x * 100)}%`;
    const n1 = (x) => x.toFixed(x < 10 ? 1 : 0);
    const rec = recipeOf(r.dir, r.spot.edge);
    const t = r.judge?.target ?? (rec ? (DIR_TREND[rec.dir] ? "far" : "mid") : null);
    const far = `반대 띠 ${px(q.t2)} · 손익비 ${n1(L.rr2)} · 본전 승률 ${pc(L.need2)}`;
    const mid = `가운데 ${px(q.t1)} · 손익비 ${n1(L.rr1)} · 본전 승률 ${pc(L.need1)}`;
    const tgt = t === "far" ? far : t === "mid" ? `${mid} (가운데까지만)` : `${mid} / ${far}`;
    return `${q.side > 0 ? "▲" : "▼"} 띠 ${px(L.entry)}에서 · 손절 ${px(q.stop)} · 목표 ${tgt}`;
  }
  /** 말풍선: 4시간 꼭짓점 · 띠 봉 · 같은 시각 평균 · 얇은 시간 */
  function comboTip(row) {
    const r = row.r;
    const lines = [];
    if (r.sw) {
      const [h0, h1] = r.sw.highs;
      const [l0, l1] = r.sw.lows;
      lines.push(`4시간 꼭짓점: 고점 ${px(h0.p)} → ${px(h1.p)} · 저점 ${px(l0.p)} → ${px(l1.p)} · 마지막 끝난 4시간봉 종가 ${px(r.sw.price)}`);
    }
    if (r.bar) {
      lines.push(`띠 봉 = ${barTime(r.bar.t, r.tf)} ${TF_NAME[r.tf]} (마지막 끝난 봉, 한국 시각) · 시가 ${px(r.bar.o)} → 종가 ${px(r.bar.c)} ${r.bar.c >= r.bar.o ? "양봉" : "음봉"}`);
      if (r.vol) lines.push(`거래량: 앞 날들의 같은 시각 봉 ${r.vol.n}개 평균과 비교${r.tradfi ? ` · 주식·원자재 선물이라 평일 봉끼리 (${r.weekend ? "주말에도 거래돼요" : "주말 거래 없음"})` : ""}`);
      if (r.thin) lines.push("얇은 시간: 그 나라 본장이 닫힌 시간(미국 04~20시 ET 밖 · 국내 09:00~15:30 밖) 또는 주말 → 거래량 바탕이 작아 배수가 쉽게 커요");
      if (r.delta) lines.push(`매수 비중: ${r.delta.src} 시장가 매수 ÷ 거래량`);
    }
    if (r.st?.box) lines.push(`박스 위 ${px(r.st.box.hi)} · 아래 ${px(r.st.box.lo)} (${barTime(r.st.box.start, r.tf)}부터)`);
    lines.push(`누르면 ${describe(row.id).label} ${TF_NAME[r.tf ?? "15m"]} 차트로`);
    return lines.join("\n");
  }
  /** 박스 봉으로 연다: 15분 = 5일, 5분 = 박스가 오늘(UTC 0시 = 한국 9시) 시작이면 1일 아니면 2일 */
  function comboPick(row) {
    const r = row.r;
    const tf = r?.tf ?? "15m";
    const today = Math.floor(Date.now() / 86400000) * 86400;
    const range = tf === "5m" ? ((r.st?.box?.start ?? 0) >= today ? "1D" : "2D") : "5D";
    close();
    onPick(row.id, tf, { combo: { minBars: last.o.combo.box.minBars }, range });
  }
  /** 걸린 줄 (뺀 줄은 out = 🛡 까닭) */
  function comboRow(row, out = false) {
    const { r } = row;
    const [text, col] = comboBadge(r);
    const flag = r.st ? boxFlag(r.st) : "";
    const rr = comboRR(r);
    const flow = comboFlowText(r);
    const cn = r.judge?.counter;
    return h(
      `div.scan-row.box.combo${out ? ".out" : ""}`,
      { onclick: () => comboPick(row), "data-tip-text": comboTip(row) },
      nameCell(row),
      h("span.scan-badge", { style: `color:${col};border-color:${col}` }, text),
      r.st?.box ? gauge(r.st, col) : null,
      h("span.scan-price", px(r.close)),
      h(
        "div.combo-lines",
        out && cn?.why ? h("span.scan-flag", `🛡 ${cn.why}`) : null,
        h("span", [dirText(r), comboBoxText(r)].filter(Boolean).join(" · "), flag ? h("span.scan-flag", ` ${flag}`) : null, r.st?.narrow ? h("span.scan-flag", ` ⚠ 높이 ${BOX_NARROW}% 미만 · 수수료 큼`) : null),
        flow ? h("span", flow, r.thin ? h("span.scan-flag", " · 얇은 시간") : null, !out && cn?.noDelta && !cn.unknown ? h("span.hint", " · 🛡 델타 없음 (봉 색으로만)") : null, cn?.unknown ? h("span.hint", " · 🛡 평소를 몰라 못 걸렀어요") : null) : null,
        rr ? h("span", rr) : null
      )
    );
  }
  /** 안 맞은 줄: 블록마다 ✓ ✗ */
  function comboMissRow(row) {
    const r = row.r;
    let text;
    if (!r) text = row.err ? `못 읽음 · ${row.err}` : "봉이 모자라요";
    else if (r.skip === "dir") text = `${dirText(r)} → 🧭가 안 맞아 15·5분은 안 봤어요`;
    else {
      const c = r.judge?.checks ?? {};
      const mk = (x) => (x.ok ? "✓" : "✗");
      const parts = [];
      if (c.dir) parts.push(`🧭 ${r.dir ? DIR_NAME[r.dir] : "꼭짓점 모자람"} ${mk(c.dir)}`);
      if (c.box) parts.push(`📦 ${comboBoxText(r) || "박스 없음"} ${mk(c.box)}`);
      if (c.vol) parts.push(`📊 ${r.vol?.x != null ? `${r.vol.x.toFixed(1)}배` : "평소 모름"} ${mk(c.vol)}`);
      if (c.delta) parts.push(`⚖ ${r.delta ? `매수 ${Math.round(r.delta.share * 100)}%` : "델타 없음"} ${mk(c.delta)}`);
      if (r.judge?.apart) parts.push("🧭와 📦가 다른 쪽 (숏·롱)");
      text = parts.join(" · ");
    }
    return h("div.scan-row.miss", { onclick: () => comboPick(row), "data-tip-text": r ? comboTip(row) : "" }, nameCell(row), h("span.hint", text));
  }
  function comboResults(sum) {
    const ok = last.rows.filter((x) => x.r?.judge?.hit && !x.r.judge.counter?.out).sort((a, b) => nearOf(a.r) - nearOf(b.r));
    const out = last.rows.filter((x) => x.r?.judge?.counter?.out).sort((a, b) => nearOf(a.r) - nearOf(b.r));
    const miss = last.rows.filter((x) => !x.r?.judge?.hit);
    return [
      sum(ok.length),
      rankLine(),
      h(
        "p.hint",
        "근거 몇 개를 겹쳐 나쁜 자리를 덜 고르게 돕는 보조바퀴예요. 시험으로 확인한 이기는 법이 아니에요 (지난 시험: 거래량 2배·델타를 붙여도 박스 돌파·가짜 이탈 매매가 돈이 되지 않았어요). " +
          "끝난 봉으로만 정하고 지금 만드는 봉은 ⚡ 꼬리표로만 보여요. 띠 끝에 가까운 순이에요. 손익비는 띠 안쪽 선에 지정가로 들어가고 수수료를 넣은 값 (차트 Auto Box와 같은 셈)."
      ),
      ...ok.map((row) => comboRow(row)),
      out.length ? h("details.scan-miss", h("summary", `🛡 반대 힘으로 뺀 ${out.length}개 (왜 뺐는지 보기)`), ...out.map((row) => comboRow(row, true))) : null,
      miss.length ? h("details.scan-miss", h("summary", `안 맞음 · 못 읽음 ${miss.length}개`), ...miss.map(comboMissRow)) : null,
    ];
  }

  function results() {
    if (!last) return [h("p.hint", "조건을 고르고 🔎 찾기를 누르세요. 걸린 종목을 누르면 그 종목 차트가 고른 봉으로 열려요.")];
    if (last.o.cond === "combo") {
      const t = `${pad(last.at.getHours())}:${pad(last.at.getMinutes())}`;
      return comboResults((n) => h("div.scan-sum", h("b", n ? `${n}개 걸림` : "걸린 종목 없음"), h("span.hint", ` · ${last.rows.length}개 중 · ${condText(last.o)} · ${t}에 찾음`))).filter(Boolean);
    }
    if (last.o.cond === "cycle") {
      const t = `${pad(last.at.getHours())}:${pad(last.at.getMinutes())}`;
      return cycResults((nSym, nSig) => h("div.scan-sum", h("b", nSym ? `${nSym}개 걸림 · 신호 ${nSig}개` : "걸린 종목 없음"), h("span.hint", ` · ${last.rows.length}개 중 · ${condText(last.o)} · ${t}에 찾음`))).filter(Boolean);
    }
    if (last.o.cond === "wony") {
      const t = `${pad(last.at.getHours())}:${pad(last.at.getMinutes())}`;
      return wonyResults((nSym, nSig) => h("div.scan-sum", h("b", nSym ? `${nSym}개 걸림 · 신호 ${nSig}개` : "걸린 종목 없음"), h("span.hint", ` · ${last.rows.length}개 중 · ${condText(last.o)} · ${t}에 찾음`))).filter(Boolean);
    }
    if (last.o.cond === "turn") {
      const t = `${pad(last.at.getHours())}:${pad(last.at.getMinutes())}`;
      return turnResults((n) => h("div.scan-sum", h("b", n ? `${n}개 걸림` : "걸린 종목 없음"), h("span.hint", ` · ${last.rows.length}개 중 · ${condText(last.o)} · ${t}에 찾음`))).filter(Boolean);
    }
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
