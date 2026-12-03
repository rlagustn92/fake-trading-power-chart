// 🔎 조건 검색 창 (0.39.0): 관심종목 중 "종가가 20일선 위로 돌파" 같은 조건에 걸린 종목만. 줄을 누르면 그 종목 일봉 차트.
// 계산은 core/scan.js. 고른 조건은 cfg.scan에 남는다. 마지막 결과는 창을 닫았다 열어도 남는다.
import { h, segment } from "./dom.js";
import { displayName } from "../core/symbols.js";
import { localDay } from "../core/tz.js";
import { upColor, downColor } from "../core/colors.js";
import { runScan, condText, scanTargets, SCAN_LENS, SCAN_WITHIN } from "../core/scan.js";
import { describe } from "../core/symbols.js";
import * as BN from "../sources/binance.js";
import { num } from "./format.js";

const WD = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (n) => String(n).padStart(2, "0");
/** 날짜 값(현지 자정) → "12/02(화)" */
const md = (day) => {
  const d = new Date(day * 1000);
  return `${d.getUTCMonth() + 1}/${pad(d.getUTCDate())}(${WD[d.getUTCDay()]})`;
};

export function createScanPanel(root, { cfg, data, onPick }) {
  const opt = () => (cfg.scan = { cond: "ma_up", len: 20, within: 1, ...cfg.scan });
  let last = null; // {o, rows, skipped, at}
  let busy = false;
  let bn = null; // 바이낸스 종목표 (24h 주식 선물 → 본장 주식)
  root.addEventListener("pointerdown", (e) => e.target === root && close());

  const body = h("div.set-body");
  const findBtn = h("button.primary.scan-go", { onclick: () => find() }, "🔎 찾기");
  const prog = h("span.hint");
  root.replaceChildren(
    h(
      "div.panel.settings.scan",
      h("div.pick-head", h("h2", "🔎 조건 검색 ", h("span.scan-sub", "본장 일봉 기준")), h("button", { onclick: () => close() }, "닫기")),
      body
    )
  );

  const set = (k, v) => {
    opt()[k] = v;
    cfg.save();
  };

  function form() {
    const { targets, skipped } = scanTargets(cfg.watchlist, bn);
    const swapped = targets.filter((x) => x.from).length;
    const note = [swapped ? `24h 선물 ${swapped}개는 본장 주식으로 봐요` : "", skipped.length ? `코인·지수 선물·환율 ${skipped.length}개는 빼요 (본장 일봉이 없어요)` : ""].filter(Boolean).join(" · ");
    return h(
      "div.al-form.scan-form",
      h("div.set-row", h("span.set-label", "대상"), h("b", `관심종목 · 주식·지수 ${targets.length}개`), note ? h("span.hint", note) : null),
      h("div.set-row", h("span.set-label", "조건"), segment([["ma_up", "▲ 위로 돌파"], ["ma_down", "▼ 아래로 이탈"]], () => opt().cond, (v) => set("cond", v)), h("span.hint", "종가가 이평선을 넘은 날")),
      h("div.set-row", h("span.set-label", "이평선"), segment(SCAN_LENS.map((n) => [n, `${n}일`]), () => opt().len, (v) => set("len", v)), h("span.hint", "단순 이평 (SMA)")),
      h("div.set-row", h("span.set-label", "언제"), segment(SCAN_WITHIN.map(([n, t]) => [n, t.replace(" (마지막 봉)", "")]), () => opt().within, (v) => set("within", v))),
      h("div.set-row", findBtn, prog)
    );
  }

  async function find() {
    if (busy) return;
    busy = true;
    findBtn.disabled = true;
    const o = { ...opt() };
    prog.textContent = "찾는 중…";
    try {
      const res = await runScan(cfg.watchlist, o, {
        data,
        onProgress: (i, n, info) => (prog.textContent = `${i}/${n} ${displayName(info.id)} 확인`),
      });
      last = { o, ...res, at: new Date() };
      prog.textContent = "";
    } catch (e) {
      prog.textContent = `찾기 실패 · ${String(e?.message ?? e)}`;
    } finally {
      busy = false;
      findBtn.disabled = false;
      render();
    }
  }

  /** 돌파한 날: 장중인 오늘 봉이면 "오늘", 아니면 "12/02(화)"
   * (한국 아침에 미국 종목은 뉴욕 날짜로 '오늘'이 어젯밤 장이라 헷갈린다 → 장이 열려 있을 때만 '오늘') */
  function whenText(row) {
    const { r, info } = row;
    if (r.t == null) return "";
    const today = localDay(info.dayTz, Date.now() / 1000);
    return row.live && r.t === today ? "오늘" : md(r.t);
  }

  function hitRow(row) {
    const { r, o } = { ...row, o: last.o };
    const up = o.cond !== "ma_down";
    const col = up ? upColor() : downColor();
    return h(
      "div.scan-row",
      { onclick: () => (close(), onPick(row.id)), "data-tip-text": `누르면 ${describe(row.id).label} 본장 일봉 차트로` },
      h("span.scan-name", displayName(row.id), fromTag(row)),
      h("span.scan-badge", { style: `color:${col};border-color:${col}` }, `${up ? "▲" : "▼"} ${whenText(row)} ${up ? "돌파" : "이탈"}`),
      h("span.scan-dist", `${o.len}일선 ${r.dist >= 0 ? "+" : "−"}${Math.abs(r.dist).toFixed(1)}%`),
      h("span.scan-price", num(r.close, r.close >= 1000 ? 0 : 2)),
      h("span.scan-state", row.live ? "장중" : "")
    );
  }

  function missRow(row) {
    const { r, o } = { ...row, o: last.o };
    let text;
    if (!r) text = row.err ? `못 읽음 · ${row.err}` : `봉이 모자라요 (${o.len}일선을 그릴 만큼 없음)`;
    else {
      const side = r.dist >= 0 ? "위" : "아래";
      text = `지금 ${o.len}일선 ${side} ${r.dist >= 0 ? "+" : "−"}${Math.abs(r.dist).toFixed(1)}%`;
      if (r.back) text += ` · ${whenText(row)} ${o.cond === "ma_down" ? "이탈했다가 다시 위로" : "돌파했다가 다시 아래로"}`;
    }
    return h("div.scan-row.miss", { onclick: () => (close(), onPick(row.id)) }, h("span.scan-name", displayName(row.id), fromTag(row)), h("span.hint", text), h("span.scan-state", row.live ? "장중" : ""));
  }

  /** 관심종목의 24h 선물 대신 본장 주식으로 봤으면 작은 글자로 */
  const fromTag = (row) => (row.from ? h("span.scan-from", ` ← ${describe(row.from).label}`) : null);

  function results() {
    if (!last) return [h("p.hint", "조건을 고르고 🔎 찾기를 누르세요. 걸린 종목을 누르면 그 종목 일봉 차트가 열려요.")];
    const hits = last.rows.filter((x) => x.r?.hit).sort((a, b) => a.r.ago - b.r.ago || Math.abs(a.r.dist) - Math.abs(b.r.dist));
    const miss = last.rows.filter((x) => !x.r?.hit);
    const anyLive = last.rows.some((x) => x.live);
    const t = `${pad(last.at.getHours())}:${pad(last.at.getMinutes())}`;
    return [
      h("div.scan-sum", h("b", hits.length ? `${hits.length}개 걸림` : "걸린 종목 없음"), h("span.hint", ` · ${last.rows.length}개 중 · ${condText(last.o)} · ${t}에 찾음`)),
      anyLive ? h("p.hint", "장중인 종목은 오늘 봉이 아직 안 끝나서 지금 가격 기준이에요. 장이 끝나면 확정돼요.") : null,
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
    get isOpen() {
      return !root.hidden;
    },
  };
}
