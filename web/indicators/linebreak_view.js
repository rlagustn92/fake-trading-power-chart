// 삼선전환 + 20일선 · 렌코 · 카기 지표 (0.74.0). 계산은 linebreak.js, 여기는 그리기.
// 캔들은 그대로 두고 아래 창에 하나씩 그린다. 칸 · 선이 생긴 날짜에 맞춰 놓아서 위 캔들과 같은 날이 위아래로 맞는다.
// 롱 · 숏 · 쉼 신호와 지난 신호는 범례 단추로 바로 켜고 끈다 (사용자: "다 켜면 머리 아프다"). 손절 · 익절 자리는 내지 않는다 → signals()에 방향만 (리플레이 ⏩ 다음 신호 · ⏸ 신호는 멈추고, 📝 주문선 놓기는 안 나온다)
import * as LB from "./linebreak.js";
import { Levels, PriceBlocks, KagiLine } from "../ui/primitives.js";
import { upColor, downColor } from "../core/colors.js";

const MUTE = "#8e99a6";
const MA_COLOR = "#f5c542";
const KO = { long: "롱", short: "숏", rest: "쉼" };
const wayKo = (d) => (d > 0 ? "▲ 상승" : d < 0 ? "▼ 하락" : "아직");
const maKo = (s) => (s > 0 ? "오름" : s < 0 ? "내림" : "애매");
const col = (d) => (d > 0 ? upColor() : d < 0 ? downColor() : MUTE);

const sigParams = (on) => [
  { key: "sig", label: "롱 · 숏 · 쉼 신호", def: on, type: "bool", tip: "켜면: 왼쪽 위 딱지(롱 · 숏 · 쉼)와 캔들 위 화살표가 나와요\n끄면: 추세(상승 · 하락)와 뒤집히는 값만 보여요\n왼쪽 위 글자 줄의 단추로도 켜고 꺼요" },
  { key: "past", label: "지난 신호도", def: false, type: "bool", tip: "끄면(기본): 가장 최근에 바뀐 자리 하나만\n켜면: 옛날 신호까지 모두 표시해요 (신호를 켰을 때만)" },
];

/**
 * 세 지표의 공통 뼈대. o = { name(창 · 범례 이름), tag(화살표 앞 글자), prim(이름 → 그림), calc(bars, p, tf) → {dir, turn, data, ...}, note(r, k, ctx) 덧붙일 글, showMa }
 */
function make(ctx, inst, paintLine, o) {
  const p = inst.params;
  const pane = ctx.newPane();
  // 눈금용 안 보이는 선 (그림은 primitive). 이 선이 있어야 창에 가격 눈금이 생긴다
  const s = ctx.addLine(pane, { color: "rgba(0,0,0,0)", lineVisible: false, pointMarkersVisible: false, priceFormat: { type: "custom", formatter: (v) => ctx.fmt(v), minMove: 1 / 10 ** (ctx.decimals ?? 2) } });
  const pic = o.prim(o.name);
  const lv = new Levels();
  s.attachPrimitive(pic);
  s.attachPrimitive(lv);
  const maLen = p.ma ?? LB.LB_DEF.ma;
  const maName = `${maLen}${ctx.tf === "1D" ? "일" : ctx.tf === "1W" ? "주" : ""}선`;
  const sMa = o.showMa ? ctx.addLine(0, { color: MA_COLOR, lineWidth: 2, title: maName, autoscaleInfoProvider: () => null }) : null;
  let last = [];
  let n = 0; // 끝난 봉 수
  let r = null;
  let M = null;
  let key = "";
  let log = false; // 가격 창이 로그 눈금이면 이 창도 로그 (보조 창은 처음에 늘 일반 눈금이다)
  const f = (v) => (v == null ? "—" : ctx.fmt(v));

  function paintMarks() {
    const list = p.sig ? LB.flips(r.dir, M.side) : [];
    ctx.setMarkers(
      inst.uid,
      (p.past ? list : list.slice(-1)).map((e) => ({
        time: ctx.time(last[e.i].t),
        position: e.d > 0 ? "belowBar" : "aboveBar",
        ...(e.ok ? { shape: e.d > 0 ? "arrowUp" : "arrowDown", color: col(e.d), text: `${o.tag} ${e.d > 0 ? "롱" : "숏"}` } : { shape: "circle", size: 0.5, color: MUTE, text: `${o.tag} 쉼` }),
      }))
    );
  }

  return {
    series: [s, sMa].filter(Boolean),
    prims: [],
    tag: o.short,
    /** 신호를 켰을 때만: 바뀐 봉에서 20 이평도 같은 방향이었던 곳 (쉼은 뺀다) */
    signals: () => (p.sig && r ? LB.flips(r.dir, M.side).filter((e) => e.ok).map((e) => ({ i: e.i, short: e.d < 0 })) : []),
    scaleAware: true, // 일반 ↔ 로그를 바꾸면 바로 다시 그린다 (cell.setView)
    /** 시험용: 지금 그린 것 */
    state: () => ({ n, r, M, pic, lv }),
    render(bars, from) {
      last = bars;
      if (!!ctx.log !== log) {
        log = !!ctx.log;
        s.priceScale().applyOptions({ mode: log ? ctx.LC.PriceScaleMode.Logarithmic : ctx.LC.PriceScaleMode.Normal });
      }
      n = LB.closedBars(bars, ctx.tf, ctx.info, ctx.replaying ? ctx.replayEnd : Date.now() / 1000, !ctx.replaying);
      const k = [n, bars[0]?.t, bars[n - 1]?.t, bars[n - 1]?.c].join("|");
      if (sMa) paintLine(sMa, bars, LB.maSide(bars, maLen).ma, ctx.time, from);
      if (from && r && k === key) return pic.setEnd(bars.length - 1); // 만들어지는 봉만 움직임 → 그림은 그대로
      key = k;
      const done = bars.slice(0, n);
      r = o.calc(done, p, ctx.tf);
      M = LB.maSide(done, maLen);
      // 눈금 선: 봉마다 점이 있어야 창에 눈금이 생긴다
      paintLine(s, bars, bars.map((b) => b.c), ctx.time, 0);
      pic.setData(r.data, bars.length - 1);
      const t = r.turn[n - 1];
      lv.setData(t == null ? [] : [{ from: Math.max(0, n - 1), to: null, price: t, color: "#e8eaed", dash: true, label: `뒤집히는 값 ${f(t)}` }]);
      paintMarks();
    },
    legend(i) {
      const k = Math.min(i, n - 1);
      if (!r || k < 0) return [{ label: o.name, value: "—", color: MUTE }];
      const v = LB.verdict(r.dir, M.side, k);
      const t = r.turn[k];
      const items = [{ label: o.name, value: v.d ? `${wayKo(v.d)} ${v.n}봉째${t == null ? "" : ` · ${f(t)} ${v.d > 0 ? "아래" : "위"}로 끝나면 뒤집힘`}${o.note?.(r, k, f) ?? ""}` : "봉이 더 필요해요", color: col(v.d) }];
      if (p.sig && v.d) {
        const same = v.kind !== "rest";
        const why = !same
          ? `${o.short} ${v.d > 0 ? "상승" : "하락"} · ${maName} ${maKo(v.side)} → ${v.side ? "반대라 따라가지 마세요" : "서로 달라요"}`
          : v.fresh
            ? `방금 바뀜 · ${maName}도 ${maKo(v.side)} → 들어가 볼 자리`
            : `${maName}도 ${maKo(v.side)} · 바뀐 지 ${v.n}봉째라 새로 들어가긴 늦었어요`;
        items.push({ badge: v.kind, label: `${v.kind === "long" ? "▲ " : v.kind === "short" ? "▼ " : ""}${KO[v.kind]}${same && !v.fresh ? " 쪽" : ""}`, value: why });
      }
      items.push({ action: { text: p.sig ? "신호 끄기" : "신호 켜기", tip: p.sig ? "롱 · 숏 · 쉼 딱지와 화살표를 숨겨요 (추세는 남아요)" : `롱 · 숏 · 쉼 딱지와 화살표를 보여요\n방향이 바뀐 봉에서 ${maName}도 같은 방향이면 롱 · 숏, 아니면 쉼`, onclick: () => ctx.setParam(inst, "sig", !p.sig) } });
      if (p.sig) items.push({ action: { text: p.past ? "지난 신호 끄기" : "지난 신호 켜기", tip: p.past ? "가장 최근 신호 하나만 남겨요" : "옛날 신호까지 모두 표시해요", onclick: () => ctx.setParam(inst, "past", !p.past) } });
      return items;
    },
  };
}

export function lineBreakIndicators({ paintLine }) {
  return {
    linebreak: {
      short: "삼선전환",
      pane: "sub",
      noWidth: true,
      params: [
        { key: "lines", label: "몇 줄을 넘으면 뒤집나", def: LB.LB_DEF.lines, min: 2, max: 10, tip: "3 = 삼선전환 (기본). 줄이면 빨리 뒤집히고 헛신호가 늘어요. 지난 기록에서는 3이 가장 나았어요" },
        { key: "ma", label: "같이 볼 이평", def: LB.LB_DEF.ma, min: 5, max: 200, tip: "삼선전환과 한 세트예요. 20 = 일봉에서 20일선" },
        ...sigParams(true),
      ],
      color: "#f5c542",
      make: (ctx, inst) =>
        make(ctx, inst, paintLine, {
          name: `${inst.params.lines === 3 ? "삼" : inst.params.lines}선전환`,
          short: "삼선전환",
          tag: "삼",
          showMa: true,
          prim: (t) => new PriceBlocks(t),
          calc: (bars, p) => {
            const x = LB.lineBreak(bars, p.lines);
            return { ...x, data: x.blocks };
          },
        }),
    },
    renko: {
      short: "렌코",
      pane: "sub",
      noWidth: true,
      params: [{ key: "pct", label: "벽돌 크기 % (0 = 자동)", def: 0, min: 0, max: 50, step: 0.5, tip: "0 = 자동: 요즘 하루(한 봉) 평균 움직임(ATR 14)만큼. 출렁이면 벽돌도 커져요\n숫자를 넣으면 가격의 그 %만큼" }, ...sigParams(false)],
      color: "#5ec8d8",
      make: (ctx, inst) =>
        make(ctx, inst, paintLine, {
          name: "렌코",
          short: "렌코",
          tag: "렌",
          prim: (t) => new PriceBlocks(t),
          calc: (bars, p) => {
            const x = LB.renko(bars, p.pct);
            return { ...x, data: x.blocks };
          },
          note: (r, k, f) => (r.size[k] == null ? "" : ` · 벽돌 ${f(r.size[k])}`),
        }),
    },
    kagi: {
      short: "카기",
      pane: "sub",
      noWidth: true,
      params: [{ key: "pct", label: "되돌림 % (0 = 자동)", def: 0, min: 0, max: 50, step: 0.5, tip: "이만큼 반대로 가면 선이 꺾여요\n0 = 자동: 일봉 이상 4%, 작은 봉은 더 좁게 (4시간 1.6 · 1시간 0.8 · 15분 0.4 · 5분 0.2)" }, ...sigParams(false)],
      color: "#b18cff",
      make: (ctx, inst) => {
        const pct = inst.params.pct > 0 ? inst.params.pct : LB.kagiAuto(ctx.tf);
        return make(ctx, inst, paintLine, {
          name: "카기",
          short: "카기",
          tag: "카",
          prim: (t) => new KagiLine(t),
          calc: (bars) => {
            const x = LB.kagi(bars, pct);
            return { ...x, data: x.moves };
          },
          note: () => ` · 되돌림 ${pct}%`,
        });
      },
    },
  };
}
