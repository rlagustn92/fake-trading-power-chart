// lightweight-charts에 직접 그리는 것들 (series primitive): 밴드 채우기, 가로 구간선, 매물대.
// 라이브러리에는 이런 그림이 없어서 attachPrimitive로 캔버스에 그린다.
import { upColor, downColor, rgba } from "../core/colors.js";
import { qty, qtySigned } from "./format.js";

function viewOf(draw, zOrder = "bottom") {
  return { zOrder: () => zOrder, renderer: () => ({ draw }) };
}

// 🎯 청산 지도 칸 (0.55.0): 가격축 바로 옆을 그 칸이 쓰는 동안 매물대(VPVR)를 그 폭만큼 왼쪽으로 민다. 끄면 0 → 제자리
const insets = new WeakMap();
export function setRightInset(chart, px) {
  if (!chart) return;
  if (px > 0) insets.set(chart, px);
  else insets.delete(chart);
}
const insetOf = (chart) => (chart && insets.get(chart)) || 0;

class Base {
  attached({ chart, series, requestUpdate }) {
    this.chart = chart;
    this.series = series;
    this.req = requestUpdate;
  }
  detached() {
    this.chart = this.series = this.req = null;
  }
  updateAllViews() {}
  update() {
    this.req?.();
  }
}

/**
 * 오른쪽 눈금에 글자 딱지 하나 (0.30.0 원화 딱지): set(가격, 글자, {back, fore, pane}).
 * 시리즈의 이름표는 눈금의 숫자 모양(달러)을 따라서 다른 글자를 못 쓴다 → 직접 그린다.
 * 라이브러리가 다른 이름표와 안 겹치게 비켜 놓는다 (fixedCoordinate가 없으면). 높이를 0.5px 낮게 둬서 같은 높이의 현재가 딱지 아래로 간다.
 * pane = 차트 오른쪽 끝, 그 높이 바로 위에 쓰는 작은 글자 (가격선 title은 눈금 이름표를 켜야만 보여서 따로 그린다)
 * nudge (0.34.0): 같은 가격의 딱지가 여럿이면 덜 내린 것이 위 → 현재가 · 봉 마감 타이머(0.5) · 원화(0.75) 순서로 쌓인다
 *   (라이브러리는 현재가 딱지보다 아래 좌표의 딱지를 좌표 순서대로 그 밑에 붙인다)
 */
const NO_VIEWS = [];
export class AxisTag extends Base {
  constructor(nudge = 0.5) {
    super();
    this.price = null;
    this.text = "";
    this.opt = { back: "#ffb020", fore: "#0b0d10", pane: "" };
    this.y = null;
    const me = this;
    this._views = [
      {
        coordinate: () => (me.y ?? -1000) + nudge,
        text: () => me.text,
        textColor: () => me.opt.fore,
        backColor: () => me.opt.back,
        visible: () => me.y != null && !!me.text,
        tickVisible: () => false,
      },
    ];
    this._paneViews = [viewOf((t) => this.draw(t), "top")];
  }
  set(price, text, opt = {}) {
    const o = { ...this.opt, ...opt };
    if (price === this.price && text === this.text && o.back === this.opt.back && o.fore === this.opt.fore && o.pane === this.opt.pane) return;
    Object.assign(this, { price, text, opt: o });
    this.update();
  }
  updateAllViews() {
    this.y = this.series && this.price != null ? this.series.priceToCoordinate(this.price) : null;
  }
  priceAxisViews() {
    return this._views;
  }
  paneViews() {
    return this.opt.pane ? this._paneViews : NO_VIEWS;
  }
  draw(target) {
    const y = this.y;
    if (y == null || !this.opt.pane) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.font = '13px "Segoe UI", "Malgun Gothic", sans-serif';
      ctx.fillStyle = this.opt.fore === "#0b0d10" ? this.opt.back : this.opt.fore;
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillText(this.opt.pane, mediaSize.width - 8, y - 3);
    });
  }
}

/** 두 선 사이 칠하기 (볼린저 밴드). data: [{time, up, dn}] (봉 순서와 같은 길이, 빈 값은 null) */
export class BandFill extends Base {
  constructor(color) {
    super();
    this.color = color;
    this.data = [];
    this._views = [viewOf((t) => this.draw(t))];
  }
  setData(d) {
    this.data = d;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    if (!this.chart || !this.data.length) return;
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (!r) return;
    const from = Math.max(0, Math.floor(r.from) - 1);
    const to = Math.min(this.data.length - 1, Math.ceil(r.to) + 1);
    const pts = [];
    for (let i = from; i <= to; i++) {
      const d = this.data[i];
      if (!d || d.up == null || d.dn == null) continue;
      const x = ts.logicalToCoordinate(i);
      const yu = this.series.priceToCoordinate(d.up);
      const yd = this.series.priceToCoordinate(d.dn);
      if (x == null || yu == null || yd == null) continue;
      pts.push([x, yu, yd]);
    }
    if (pts.length < 2) return;
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      ctx.beginPath();
      pts.forEach(([x, yu], k) => (k ? ctx.lineTo(x * hr, yu * vr) : ctx.moveTo(x * hr, yu * vr)));
      for (let k = pts.length - 1; k >= 0; k--) ctx.lineTo(pts[k][0] * hr, pts[k][2] * vr);
      ctx.closePath();
      ctx.fillStyle = this.color;
      ctx.fill();
    });
  }
}

/**
 * 일목 구름 (0.64.0): 선행스팬 A · B 사이를 양운(A ≥ B) · 음운 두 색으로 채운다. 두 선이 엇갈리는 봉 사이에서는 만나는 점을 계산해
 * 색이 끊김 없이 바뀐다. src = {ca, cb (봉마다), fa, fb (마지막 봉 뒤 미래 칸), n (봉 수)} — 배열을 그대로 받아 그릴 때 읽는다 (실시간 틱마다 새로 만들지 않게).
 * 미래 칸 k는 논리 번호 n + k 자리 (logicalToCoordinate는 마지막 봉 뒤도 좌표를 준다).
 * opt: {yang, yin (채우기 색), fill (false면 채우기 없음), lineA · lineB: {color, width} — 미래 칸의 A · B 선 (지금 봉까지는 선 시리즈가 그린다)}
 */
export class IchiCloud extends Base {
  constructor() {
    super();
    this.src = null;
    this.opt = {};
    this._views = [viewOf((t) => this.draw(t))];
  }
  setData(src, opt = {}) {
    this.src = src;
    this.opt = opt;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    const S = this.src;
    if (!this.chart || !S || !S.n) return;
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (!r) return;
    const n = S.n;
    const total = n + (S.fa?.length ?? 0);
    const from = Math.max(0, Math.floor(r.from) - 1);
    const to = Math.min(total - 1, Math.ceil(r.to) + 1);
    const pts = []; // 이어진 덩어리마다 [{i, x, ya, yb, up}]
    let run = [];
    for (let i = from; i <= to; i++) {
      const a = i < n ? S.ca[i] : S.fa[i - n];
      const b = i < n ? S.cb[i] : S.fb[i - n];
      const x = a != null && b != null ? ts.logicalToCoordinate(i) : null;
      const ya = x != null ? this.series.priceToCoordinate(a) : null;
      const yb = x != null ? this.series.priceToCoordinate(b) : null;
      if (x == null || ya == null || yb == null) {
        if (run.length) pts.push(run);
        run = [];
        continue;
      }
      run.push({ i, x, ya, yb, up: a >= b });
    }
    if (run.length) pts.push(run);
    const o = this.opt;
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const poly = (top, bot, color) => {
        if (top.length < 2) return;
        ctx.beginPath();
        top.forEach(([x, y], k) => (k ? ctx.lineTo(x * hr, y * vr) : ctx.moveTo(x * hr, y * vr)));
        for (let k = bot.length - 1; k >= 0; k--) ctx.lineTo(bot[k][0] * hr, bot[k][1] * vr);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      };
      if (o.fill !== false) {
        for (const seg of pts) {
          let A = [];
          let B = [];
          let up = seg[0].up;
          for (let k = 0; k < seg.length; k++) {
            const p = seg[k];
            if (k && p.up !== up) {
              // 두 선이 만나는 점 (화면 좌표에서 A − B가 0인 곳)
              const q = seg[k - 1];
              const d0 = q.ya - q.yb;
              const d1 = p.ya - p.yb;
              const t = d0 === d1 ? 0.5 : d0 / (d0 - d1);
              const x = q.x + t * (p.x - q.x);
              const y = q.ya + t * (p.ya - q.ya);
              A.push([x, y]);
              B.push([x, y]);
              poly(A, B, up ? o.yang : o.yin);
              A = [[x, y]];
              B = [[x, y]];
              up = p.up;
            }
            A.push([p.x, p.ya]);
            B.push([p.x, p.yb]);
          }
          poly(A, B, up ? o.yang : o.yin);
        }
      }
      // 미래 칸의 A · B 선 (마지막 진짜 봉에서 이어서)
      for (const [key, line] of [["ya", o.lineA], ["yb", o.lineB]]) {
        if (!line) continue;
        ctx.beginPath();
        let k = 0;
        for (const seg of pts) {
          for (const p of seg) {
            if (p.i < n - 1) continue;
            k ? ctx.lineTo(p.x * hr, p[key] * vr) : ctx.moveTo(p.x * hr, p[key] * vr);
            k++;
          }
        }
        if (k < 2) continue;
        ctx.strokeStyle = line.color;
        ctx.lineWidth = Math.max(1, Math.round((line.width ?? 1) * hr));
        ctx.stroke();
      }
    });
  }
}

/**
 * 가로 구간선 (피벗·전일 고저·삼각수렴 꼭짓점 등).
 * segs: [{from: 봉 번호, to: 봉 번호(없으면 오른쪽 끝까지), price, color, label, dash, nudge}]
 * nudge (0.41.0 워뇨띠 사다리): 같은 끝(x)에 글자가 붙는 nudge 선끼리는 글자가 겹치지 않게 아래로 민다 (선은 제자리)
 */
export class Levels extends Base {
  constructor() {
    super();
    this.segs = [];
    this._views = [viewOf((t) => this.draw(t), "normal")];
  }
  setData(segs) {
    this.segs = segs;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    if (!this.chart || !this.segs.length) return;
    const ts = this.chart.timeScale();
    const width = ts.width();
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      ctx.font = `${Math.round(12 * vr)}px "Segoe UI", "Malgun Gothic", sans-serif`;
      ctx.textBaseline = "bottom";
      const nudged = []; // {x2, y, s}: 다 그은 뒤 글자만 겹치지 않게 놓는다
      for (const s of this.segs) {
        const y = this.series.priceToCoordinate(s.price);
        if (y == null) continue;
        let x1 = ts.logicalToCoordinate(s.from);
        let x2 = s.to == null ? width : ts.logicalToCoordinate(s.to);
        if (x1 == null || x2 == null) continue;
        if (x2 < 0 || x1 > width) continue;
        x1 = Math.max(0, x1);
        x2 = Math.min(width, x2);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = Math.max(1, Math.round((s.width ?? 1) * hr));
        ctx.setLineDash(s.dash ? [6 * hr, 4 * hr] : []);
        ctx.beginPath();
        ctx.moveTo(x1 * hr, Math.round(y * vr) + 0.5);
        ctx.lineTo(x2 * hr, Math.round(y * vr) + 0.5);
        ctx.stroke();
        if (s.label && s.nudge) nudged.push({ x2, y, s });
        else if (s.label) {
          ctx.fillStyle = s.color;
          ctx.textAlign = "right";
          ctx.fillText(s.label, x2 * hr - 4 * hr, y * vr - 2 * vr);
        }
      }
      ctx.setLineDash([]);
      if (nudged.length) {
        const LH = 14; // 글자 한 줄 높이 (css px)
        nudged.sort((a, b) => a.x2 - b.x2 || a.y - b.y);
        for (let k = 1; k < nudged.length; k++) {
          const a = nudged[k - 1];
          const b = nudged[k];
          if (b.x2 === a.x2 && b.y - a.y < LH) b.y = a.y + LH;
        }
        ctx.textAlign = "right";
        for (const { x2, y, s } of nudged) {
          ctx.fillStyle = s.color;
          ctx.fillText(s.label, x2 * hr - 4 * hr, y * vr - 2 * vr);
        }
      }
    });
  }
}

/**
 * 매물대 (Volume Profile): 오른쪽에 가로 막대 (0.36.0에서 다시 짬).
 * - 보이는 범위: 화면 봉 범위가 바뀔 때마다 calc(from, to)로 다시 계산 (그리는 중이 아니라 범위가 바뀐 때 → 눈금 딱지도 같이 바꿀 수 있다)
 * - 기간 고정 (최근 N일 · 앵커): setFixed(prof, 시작 봉 번호, 글자) → 화면을 움직여도 그대로, 시작 봉에 세로 점선
 * 계산이 바뀔 때마다 onProfile(prof)를 불러서 지표가 look(1·2·3등·빈 구간)과 눈금 딱지를 정한다.
 * look: {split, color, nodes:[{peak, a, z, rank, text}], lvn: "off"|"dim"|"hatch", zones:[{a, z}]}
 * 오름·내림 색은 그릴 때마다 읽는다 (한국식·미국식 설정)
 */
export class VolumeProfile extends Base {
  constructor(calc, onProfile) {
    super();
    this.calc = calc;
    this.onProfile = onProfile;
    this.fixed = false;
    this.prof = null;
    this.key = "";
    this.start = null; // {L, text}
    this.look = { split: true, color: "#ffb020", nodes: [], lvn: "off", zones: [] };
    this.onRange = () => this.recalc(false);
    this._views = [viewOf((t) => this.draw(t), "bottom"), viewOf((t) => this.drawText(t), "top")];
  }
  attached(p) {
    super.attached(p);
    p.chart.timeScale().subscribeVisibleLogicalRangeChange(this.onRange);
  }
  detached() {
    this.chart?.timeScale().unsubscribeVisibleLogicalRangeChange(this.onRange);
    super.detached();
  }
  paneViews() {
    return this._views;
  }
  /** 보이는 범위로 (다시) 계산 */
  showVisible() {
    this.fixed = false;
    this.start = null;
    this.recalc(true);
  }
  /** 기간 고정: 이미 계산한 prof와 시작 봉 */
  setFixed(prof, start) {
    this.fixed = true;
    this.prof = prof;
    this.start = start;
    this.onProfile?.(prof);
    this.update();
  }
  recalc(force) {
    if (this.fixed || !this.chart) return;
    const r = this.chart.timeScale().getVisibleLogicalRange();
    if (!r) return;
    const key = `${Math.floor(r.from)}|${Math.ceil(r.to)}`;
    if (!force && key === this.key) return;
    this.key = key;
    this.prof = this.calc(Math.max(0, Math.floor(r.from)), Math.ceil(r.to));
    this.onProfile?.(this.prof);
    this.update();
  }
  /** 칸 k의 화면 세로 위치 {top, h, mid} (안 보이면 null) */
  rowBox(k) {
    const p = this.prof;
    const y1 = this.series.priceToCoordinate(p.lo + k * p.step);
    const y2 = this.series.priceToCoordinate(p.lo + (k + 1) * p.step);
    if (y1 == null || y2 == null) return null;
    return { top: Math.min(y1, y2), h: Math.abs(y2 - y1) };
  }
  widths() {
    const p = this.prof;
    const max = Math.max(...p.vol);
    const maxW = this.chart.timeScale().width() * 0.28;
    return p.vol.map((v) => (max > 0 ? (v / max) * maxW : 0));
  }
  draw(target) {
    const p = this.prof;
    if (!this.chart || !p || !(Math.max(...p.vol) > 0)) return;
    const ts = this.chart.timeScale();
    const W = ts.width() - insetOf(this.chart);
    const L = this.look;
    const w = this.widths();
    const faint = new Set();
    if (L.lvn !== "off") for (const z of L.zones) for (let k = z.a; k <= z.z; k++) faint.add(k);
    const up = upColor();
    const dn = downColor();
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      // 빈 구간 빗금: 차트 가로 전체에 아주 연하게 (가격이 빨리 지나가기 쉬운 곳)
      if (L.lvn === "hatch") {
        for (const z of L.zones) {
          const a = this.rowBox(z.a);
          const b = this.rowBox(z.z);
          if (!a || !b) continue;
          const top = Math.min(a.top, b.top);
          hatch(ctx, 0, top, W, Math.max(a.top + a.h, b.top + b.h) - top, "rgba(160,166,174,0.22)");
        }
      }
      // 막대: 오른쪽 끝부터 매수(양봉 색) → 매도(음봉 색). 가치 영역(거래량 70%)은 진하게, 밖은 연하게, 빈 구간은 더 연하게
      for (let k = 0; k < p.vol.length; k++) {
        const r = this.rowBox(k);
        if (!r || !(w[k] > 0)) continue;
        const top = r.top + 1;
        const hgt = Math.max(1, r.h - 2);
        const inVa = k >= p.vaLo && k <= p.vaHi;
        if (L.split) {
          const a = faint.has(k) ? 0.12 : inVa ? 0.5 : 0.24;
          const wb = p.vol[k] > 0 ? w[k] * (p.buy[k] / p.vol[k]) : 0;
          ctx.fillStyle = rgba(up, a);
          ctx.fillRect(W - wb, top, wb, hgt);
          ctx.fillStyle = rgba(dn, a);
          ctx.fillRect(W - w[k], top, w[k] - wb, hgt);
        } else {
          ctx.fillStyle = `rgba(160,166,174,${faint.has(k) ? 0.07 : inVa ? 0.3 : 0.14})`;
          ctx.fillRect(W - w[k], top, w[k], hgt);
        }
      }
      const yOf = (k) => this.series.priceToCoordinate(p.lo + (k + 0.5) * p.step);
      // 1·2·3등 덩어리: 테두리 + 봉우리 선 (1등 = 차트 끝까지 굵게, 2·3등 = 막대 근처 점선). 끄면 예전처럼 POC 선만
      if (!L.nodes.length) {
        const y = yOf(p.poc);
        if (y != null) {
          ctx.fillStyle = L.color;
          ctx.fillRect(0, Math.round(y) - 1, W, 2);
        }
      }
      for (const n of L.nodes) {
        const col = n.rank === 1 ? L.color : NODE_GRAY;
        const a = this.rowBox(n.a);
        const b = this.rowBox(n.z);
        const y = yOf(n.peak);
        if (!a || !b || y == null) continue;
        const nodeW = Math.max(...w.slice(n.a, n.z + 1));
        const top = Math.min(a.top, b.top);
        const bot = Math.max(a.top + a.h, b.top + b.h);
        ctx.strokeStyle = rgba(col, 0.9);
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.strokeRect(Math.round(W - nodeW - 3) + 0.5, Math.round(top) + 0.5, Math.round(nodeW + 2), Math.max(1, Math.round(bot - top)));
        ctx.fillStyle = col;
        if (n.rank === 1) ctx.fillRect(0, Math.round(y) - 1, W, 2);
        else {
          ctx.strokeStyle = col;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(W - W * 0.28 - 24, Math.round(y) + 0.5);
          ctx.lineTo(W, Math.round(y) + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      // 기간 고정: 시작 봉 세로 점선
      if (this.start) {
        const x0 = ts.logicalToCoordinate(Math.floor(this.start.L));
        const half = Math.max(1, (ts.options().barSpacing ?? 6) / 2);
        if (x0 != null && x0 >= 0 && x0 <= W) {
          ctx.strokeStyle = rgba(L.color, 0.75);
          ctx.lineWidth = 1;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(Math.round(x0 - half) + 0.5, 0);
          ctx.lineTo(Math.round(x0 - half) + 0.5, mediaSize.height);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    });
  }
  /** 글자 (캔들 위에 보이게 맨 위): 덩어리 이름 "① 지지"는 막대 왼쪽에, 시작 봉 이름은 점선 아래쪽에 (위쪽은 범례 자리) */
  drawText(target) {
    const p = this.prof;
    if (!this.chart || !p || !(Math.max(...p.vol) > 0)) return;
    const ts = this.chart.timeScale();
    const W = ts.width() - insetOf(this.chart);
    const L = this.look;
    const w = this.widths();
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.font = 'bold 12px "Segoe UI", "Malgun Gothic", sans-serif';
      ctx.textBaseline = "bottom";
      ctx.textAlign = "right";
      for (const n of L.nodes) {
        const y = this.series.priceToCoordinate(p.lo + (n.peak + 0.5) * p.step);
        if (y == null || !n.text) continue;
        const nodeW = Math.max(...w.slice(n.a, n.z + 1));
        const x = W - nodeW - 8;
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(11,13,16,0.85)";
        ctx.strokeText(n.text, x, y - 3);
        ctx.fillStyle = n.rank === 1 ? L.color : NODE_GRAY;
        ctx.fillText(n.text, x, y - 3);
      }
      if (this.start?.text) {
        const x0 = ts.logicalToCoordinate(Math.floor(this.start.L));
        const half = Math.max(1, (ts.options().barSpacing ?? 6) / 2);
        if (x0 != null && x0 >= 0 && x0 <= W) {
          ctx.textAlign = "left";
          ctx.textBaseline = "bottom";
          ctx.fillStyle = L.color;
          ctx.fillText(this.start.text, x0 - half + 4, mediaSize.height - 4);
        }
      }
      // 칸 숫자 (0.47.0): 오른쪽 끝에서 왼쪽으로 "델타", "매수 / 매도 ·" (칸 높이 12px 이상만). 매수·매도 색이 꺼져 있으면 거래량만
      const mode = L.numbers ?? "off";
      if (mode !== "off") {
        const up = upColor();
        const dn = downColor();
        ctx.font = '11px "Segoe UI", "Malgun Gothic", sans-serif';
        ctx.textBaseline = "middle";
        ctx.textAlign = "right";
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(11,13,16,0.85)";
        for (let k = 0; k < p.vol.length; k++) {
          if (!(p.vol[k] > 0)) continue;
          const r = this.rowBox(k);
          if (!r || r.h < 12) continue;
          const y = r.top + r.h / 2;
          if (y < 6 || y > mediaSize.height - 6) continue;
          const b = p.buy[k];
          const s = p.vol[k] - b;
          const d = b - s;
          const parts =
            !L.split || mode === "vol" ? [[qty(p.vol[k]), NODE_GRAY]] : mode === "delta" ? [[qtySigned(d), d >= 0 ? up : dn]] : [[qtySigned(d), d >= 0 ? up : dn], [`${qty(b)} / ${qty(s)} ·`, NODE_GRAY]];
          let x = W - 4;
          for (const [text, color] of parts) {
            ctx.strokeText(text, x, y);
            ctx.fillStyle = color;
            ctx.fillText(text, x, y);
            x -= ctx.measureText(text).width + 4;
          }
        }
      }
    });
  }
}
const NODE_GRAY = "#d5d9de";

/** 사각형 안에 빗금 (오른쪽 위로 기운 선, 8px 간격) */
function hatch(ctx, x, y, w, h, color) {
  if (!(w > 0 && h > 0)) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let s = x - h; s < x + w; s += 8) {
    ctx.moveTo(s, y + h);
    ctx.lineTo(s + h, y);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * 자동 삼각수렴 (점선 삼각형 + 꼭짓점 + "자동 · 참고용"). tri = findTriangle 결과.
 * past (0.38.0) = 예전에 찾았던 삼각형들 → 흐린 가는 점선, 꼭짓점·이름 없이 (이탈 화살표는 지표가 표시로 단다)
 */
export class AutoTriangle extends Base {
  constructor(color) {
    super();
    this.color = color;
    this.tri = null;
    this.past = [];
    this.label = "";
    this._views = [viewOf((t) => this.draw(t), "normal")];
  }
  setData(tri, label, past = []) {
    this.tri = tri;
    this.label = label;
    this.past = past;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    if (!this.chart || (!this.tri && !this.past.length)) return;
    const ts = this.chart.timeScale();
    const x0 = ts.logicalToCoordinate(0);
    const x1 = ts.logicalToCoordinate(1);
    if (x0 == null || x1 == null) return;
    const X = (L) => x0 + L * (x1 - x0);
    const Y = (p) => this.series.priceToCoordinate(p);
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      for (const g of this.past) this.paint(ctx, g, X, Y, mediaSize.width, true);
      if (this.tri) this.paint(ctx, this.tri, X, Y, mediaSize.width, false);
    });
  }
  paint(ctx, g, X, Y, W, faded) {
    const end = g.breakout ? Math.max(g.end, g.breakout.i) : g.apexL;
    if (X(end) < -20 || X(g.start) > W + 20) return; // 화면 밖
    const steps = 20;
    const up = [];
    const dn = [];
    for (let k = 0; k <= steps; k++) {
      const L = g.start + ((end - g.start) * k) / steps;
      up.push([X(L), Y(g.upAt(L))]);
      dn.push([X(L), Y(g.dnAt(L))]);
    }
    if ([...up, ...dn].some(([, y]) => y == null)) return;
    ctx.save();
    ctx.globalAlpha = faded ? 0.04 : 0.08;
    ctx.fillStyle = this.color;
    ctx.beginPath();
    [...up, ...[...dn].reverse()].forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.fill();
    ctx.globalAlpha = faded ? 0.45 : 1;
    ctx.strokeStyle = this.color;
    ctx.lineWidth = faded ? 1 : 1.5;
    ctx.setLineDash(faded ? [3, 4] : [6, 4]);
    for (const line of [up, dn]) {
      ctx.beginPath();
      line.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
    ctx.restore();
    if (faded) return;
    const ya = Y(g.apexP);
    if (ya != null && !g.breakout) {
      ctx.fillStyle = this.color;
      ctx.beginPath();
      ctx.arc(X(g.apexL), ya, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = '13px "Segoe UI", "Malgun Gothic", sans-serif';
    ctx.fillStyle = this.color;
    ctx.textBaseline = "bottom";
    ctx.fillText(this.label, up[0][0], Math.min(up[0][1], up[steps][1]) - 6);
  }
}

/**
 * 두 점을 잇는 짧은 선 (다이버전스). 붙은 시리즈의 값 눈금으로 그린다 (RSI 창이면 RSI 값, 가격 창이면 가격).
 * segs: [{a, pa, b, pb, color, dash, label, above}] — a·b는 봉 번호, label은 b 쪽 끝에 작은 이름표
 */
export class Segments extends Base {
  constructor() {
    super();
    this.segs = [];
    this._views = [viewOf((t) => this.draw(t), "normal")];
  }
  setData(segs) {
    this.segs = segs;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    if (!this.chart || !this.segs.length) return;
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (!r) return;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.font = '12px "Segoe UI", "Malgun Gothic", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const s of this.segs) {
        if (s.b < r.from - 1 || s.a > r.to + 1) continue;
        const x1 = ts.logicalToCoordinate(s.a);
        const x2 = ts.logicalToCoordinate(s.b);
        const y1 = this.series.priceToCoordinate(s.pa);
        const y2 = this.series.priceToCoordinate(s.pb);
        if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 2;
        ctx.setLineDash(s.dash ? [6, 4] : []);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        if (!s.label) continue;
        const w = ctx.measureText(s.label).width + 8;
        if (x2 - x1 < w) continue; // 많이 줄여 봐서 선이 이름표보다 짧으면 선만 (이름표끼리 겹쳐서 안 보인다)
        const y = s.above ? y2 - 14 : y2 + 14;
        ctx.fillStyle = s.color;
        ctx.fillRect(x2 - w / 2, y - 8, w, 16);
        ctx.fillStyle = "#fff";
        ctx.fillText(s.label, x2, y + 0.5);
      }
      ctx.setLineDash([]);
    });
  }
}

/**
 * 가격 상자 (0.28.0 나뇨띠 지표의 매물영역). boxes: [{from: 봉 번호, to: 봉 번호(없으면 오른쪽 끝까지), lo, hi, color, label}]
 * 반투명 칠 + 테두리 + 오른쪽 위 이름표
 */
export class Boxes extends Base {
  constructor() {
    super();
    this.boxes = [];
    this._views = [viewOf((t) => this.draw(t), "bottom")];
  }
  setData(boxes) {
    this.boxes = boxes;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    if (!this.chart || !this.boxes.length) return;
    const ts = this.chart.timeScale();
    const W = ts.width();
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.font = '12px "Segoe UI", "Malgun Gothic", sans-serif';
      ctx.textAlign = "right";
      ctx.textBaseline = "top";
      for (const b of this.boxes) {
        const y1 = this.series.priceToCoordinate(b.hi);
        const y2 = this.series.priceToCoordinate(b.lo);
        let x1 = ts.logicalToCoordinate(b.from);
        let x2 = b.to == null ? W : ts.logicalToCoordinate(b.to);
        if (y1 == null || y2 == null || x1 == null || x2 == null || x2 < 0 || x1 > W) continue;
        x1 = Math.max(0, x1);
        x2 = Math.min(W, x2);
        const top = Math.min(y1, y2);
        const h = Math.max(1, Math.abs(y2 - y1));
        ctx.fillStyle = rgba(b.color, 0.1);
        ctx.fillRect(x1, top, x2 - x1, h);
        ctx.strokeStyle = rgba(b.color, 0.7);
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(x1) + 0.5, Math.round(top) + 0.5, Math.round(x2 - x1), Math.round(h));
        if (b.label && x2 - x1 > 60) {
          ctx.fillStyle = b.color;
          ctx.fillText(b.label, x2 - 4, top + 2);
        }
      }
    });
  }
}

/**
 * 봉 위 · 아래 작은 표시 (0.71.0 나뇨띠 지표). marks: [{i(봉 번호), side(1 위 · −1 아래), kind, hi, lo(그 봉 고가 · 저가), color}] 봉 순서
 * kind: "star" ✦ 채운 별 · "near" ◇ 빈 마름모 · "tick" 봉 쪽을 가리키는 화살표 (0.76.0, 봉 간격이 5px보다 좁으면 짧은 세로선). 같은 봉 같은 쪽에 여럿이면 바깥으로 쌓는다
 * 봉 간격이 좁으면 (4px 미만 = ◇ 빼기, 2px 미만 = 모두 빼기) 안 그린다: 점으로 뭉개져서 안 보인다
 */
export class BarMarks extends Base {
  constructor() {
    super();
    this.marks = [];
    this._views = [viewOf((t) => this.draw(t), "top")];
  }
  setData(marks) {
    this.marks = marks;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    if (!this.chart || !this.marks.length) return;
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    const gap = ts.options().barSpacing;
    if (!r || gap < 2) return;
    const M = this.marks;
    let k = 0;
    let end = M.length;
    while (k < end) {
      const m = (k + end) >> 1;
      if (M[m].i < r.from - 1) k = m + 1;
      else end = m;
    }
    const R = Math.max(3, Math.min(6, gap * 0.8)); // 별 반지름
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.lineWidth = 1;
      let at = -1;
      let off = { 1: 0, "-1": 0 }; // 이 봉에서 이미 쓴 높이
      for (; k < M.length && M[k].i <= r.to + 1; k++) {
        const m = M[k];
        if (m.kind === "near" && gap < 4) continue;
        const x = ts.logicalToCoordinate(m.i);
        const y1 = this.series.priceToCoordinate(m.hi);
        const y2 = this.series.priceToCoordinate(m.lo);
        if (x == null || y1 == null || y2 == null) continue;
        if (m.i !== at) {
          at = m.i;
          off = { 1: 0, "-1": 0 };
        }
        const up = m.side > 0;
        const half = m.kind === "tick" ? 6 : m.kind === "near" ? R * 0.7 : R;
        const d = 5 + off[m.side] + half; // 봉 끝에서 표시 가운데까지
        const y = up ? Math.min(y1, y2) - d : Math.max(y1, y2) + d;
        off[m.side] += half * 2 + 3;
        if (m.kind === "tick") {
          ctx.fillStyle = m.color;
          ctx.fillRect(x - 1, y - half, 2, half * 2);
          if (gap >= 5) {
            const tip = up ? y + half : y - half; // 봉 쪽 끝
            const w = Math.min(4, gap * 0.6);
            ctx.beginPath();
            ctx.moveTo(x, tip + (up ? 1 : -1));
            ctx.lineTo(x - w, tip + (up ? -w : w));
            ctx.lineTo(x + w, tip + (up ? -w : w));
            ctx.closePath();
            ctx.fill();
          }
          continue;
        }
        const q = m.kind === "star" ? half * 0.28 : half / 2; // 별은 허리가 잘록, 마름모는 곧은 변
        ctx.beginPath();
        ctx.moveTo(x, y - half);
        ctx.lineTo(x + q, y - q);
        ctx.lineTo(x + half, y);
        ctx.lineTo(x + q, y + q);
        ctx.lineTo(x, y + half);
        ctx.lineTo(x - q, y + q);
        ctx.lineTo(x - half, y);
        ctx.lineTo(x - q, y - q);
        ctx.closePath();
        if (m.kind === "star") {
          ctx.fillStyle = m.color;
          ctx.fill();
        } else {
          ctx.strokeStyle = m.color;
          ctx.stroke();
        }
      }
    });
  }
}

/**
 * 자동 박스 (0.49.0). cur = 지금 박스 (위·아래 띠 · 터치 점 · 안쪽 매물대 · 이름표), past = 지난 박스 (흐린 점선)
 * 박스: {start, hi, lo, band, touches: [{i, side, p}], toIdx(오른쪽 끝 봉 번호)} · prof = 박스 안 매물대 {lo, step, vol, buy, poc}
 */
export class AutoBoxes extends Base {
  constructor(color) {
    super();
    this.color = color;
    this.cur = null;
    this.past = [];
    this.prof = null;
    this.label = "";
    this._views = [viewOf((t) => this.draw(t), "bottom")];
  }
  setData(cur, past, prof, label) {
    this.cur = cur;
    this.past = past;
    this.prof = prof;
    this.label = label;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    if (!this.chart || (!this.cur && !this.past.length)) return;
    const ts = this.chart.timeScale();
    const x0 = ts.logicalToCoordinate(0);
    const x1 = ts.logicalToCoordinate(1);
    if (x0 == null || x1 == null) return;
    const X = (L) => x0 + L * (x1 - x0);
    const Y = (p) => this.series.priceToCoordinate(p);
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      for (const b of this.past) this.paint(ctx, b, X, Y, mediaSize.width, true);
      if (this.cur) this.paint(ctx, this.cur, X, Y, mediaSize.width, false);
    });
  }
  paint(ctx, b, X, Y, W, faded) {
    const xa = X(b.start - 0.5);
    const xb = X(b.toIdx + 0.5);
    if (xb < -10 || xa > W + 10) return; // 화면 밖
    const yt = Y(b.hi);
    const yb = Y(b.lo);
    if (yt == null || yb == null) return;
    const top = Math.min(yt, yb);
    const h = Math.max(1, Math.abs(yb - yt));
    ctx.save();
    ctx.fillStyle = rgba(this.color, faded ? 0.035 : 0.05);
    ctx.fillRect(xa, top, xb - xa, h);
    if (!faded) {
      // 위·아래 띠 = 터치로 세는 범위
      const y1 = Y(b.hi - b.band);
      const y2 = Y(b.lo + b.band);
      ctx.fillStyle = rgba(this.color, 0.09);
      if (y1 != null) ctx.fillRect(xa, top, xb - xa, Math.abs(y1 - yt));
      if (y2 != null) ctx.fillRect(xa, Math.min(y2, yb), xb - xa, Math.abs(yb - y2));
      this.paintProfile(ctx, xa, xb, Y);
    }
    ctx.strokeStyle = rgba(this.color, faded ? 0.45 : 0.9);
    ctx.lineWidth = faded ? 1 : 1.5;
    ctx.setLineDash(faded ? [3, 4] : []);
    ctx.strokeRect(Math.round(xa) + 0.5, Math.round(top) + 0.5, Math.round(xb - xa), Math.round(h));
    ctx.setLineDash([]);
    if (!faded) {
      // 터치한 꼭짓점
      ctx.fillStyle = this.color;
      for (const t of b.touches) {
        const y = Y(t.p);
        if (y == null) continue;
        ctx.beginPath();
        ctx.arc(X(t.i), y + (t.side > 0 ? -4 : 4), 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (this.label) {
        ctx.font = '12px "Segoe UI", "Malgun Gothic", sans-serif';
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(11,13,16,0.85)";
        const lx = Math.max(xa, 4) + 2;
        ctx.strokeText(this.label, lx, top - 4);
        ctx.fillText(this.label, lx, top - 4);
      }
    }
    ctx.restore();
  }
  /** 박스 왼쪽에 박스 안 매물대 (매수 · 매도 색), 노란 점선 = POC */
  paintProfile(ctx, xa, xb, Y) {
    const P = this.prof;
    if (!P) return;
    const vmax = Math.max(...P.vol);
    if (!(vmax > 0)) return;
    const maxW = Math.min(0.3 * (xb - xa), 140);
    const up = upColor();
    const dn = downColor();
    for (let k = 0; k < P.vol.length; k++) {
      const y1 = Y(P.lo + (k + 1) * P.step);
      const y2 = Y(P.lo + k * P.step);
      if (y1 == null || y2 == null || !(P.vol[k] > 0)) continue;
      const y = Math.min(y1, y2) + 0.5;
      const hh = Math.max(1, Math.abs(y2 - y1) - 1);
      const w = (P.vol[k] / vmax) * maxW;
      const wb = (P.buy[k] / P.vol[k]) * w;
      ctx.fillStyle = rgba(up, 0.28);
      ctx.fillRect(xa + 1, y, wb, hh);
      ctx.fillStyle = rgba(dn, 0.28);
      ctx.fillRect(xa + 1 + wb, y, w - wb, hh);
    }
    const yp = Y(P.lo + (P.poc + 0.5) * P.step);
    if (yp == null) return;
    ctx.strokeStyle = "rgba(255,176,32,0.8)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(xa, yp);
    ctx.lineTo(xb, yp);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/** 배경 띠 (심리 지표 단계 색 띠, 장 밖 시간). bands: [{lo, hi, color}] 가격 구간 또는 [{from, to, color}] 봉 구간 */
export class Bands extends Base {
  constructor() {
    super();
    this.price = [];
    this.time = [];
    this._views = [viewOf((t) => this.draw(t), "bottom")];
  }
  setPriceBands(b) {
    this.price = b;
    this.update();
  }
  setTimeBands(b) {
    this.time = b;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    if (!this.chart) return;
    const ts = this.chart.timeScale();
    const W = ts.width();
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr, bitmapSize }) => {
      for (const b of this.price) {
        const y1 = this.series.priceToCoordinate(b.hi);
        const y2 = this.series.priceToCoordinate(b.lo);
        if (y1 == null || y2 == null) continue;
        ctx.fillStyle = b.color;
        ctx.fillRect(0, Math.min(y1, y2) * vr, W * hr, Math.abs(y2 - y1) * vr);
      }
      const r = ts.getVisibleLogicalRange();
      if (!r) return;
      const half = Math.max(1, (ts.options().barSpacing ?? 6) / 2);
      for (const b of this.time) {
        if (b.to < r.from - 1 || b.from > r.to + 1) continue;
        const x1 = ts.logicalToCoordinate(b.from);
        const x2 = ts.logicalToCoordinate(b.to);
        if (x1 == null || x2 == null) continue;
        ctx.fillStyle = b.color;
        if (b.line) ctx.fillRect(Math.round((x1 - half) * hr), 0, Math.max(1, Math.round(hr)), bitmapSize.height);
        else ctx.fillRect((x1 - half) * hr, 0, (x2 - x1 + 2 * half) * hr, bitmapSize.height);
      }
    });
  }
}

/**
 * 무기한선물 봉의 빈 곳 (0.31.0): 빈 곳 앞 봉(from)과 뒤 봉(to) 사이에 노란 띠·점선 + 위에 글자 ("빈 곳 21시간").
 * 봉은 번호로 줄 서서 빈 곳이 화면에서 티가 안 난다 (시간 눈금만 건너뜀) → 따로 표시한다. list: [{from, to, label}]
 */
export class HoleMarks extends Base {
  constructor() {
    super();
    this.list = [];
    this._views = [viewOf((t) => this.draw(t), "bottom")];
  }
  setData(list) {
    this.list = list;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  draw(target) {
    if (!this.chart || !this.list.length) return;
    const ts = this.chart.timeScale();
    const W = ts.width();
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const H = mediaSize.height;
      ctx.font = '12px "Segoe UI", "Malgun Gothic", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (const m of this.list) {
        const x1 = ts.logicalToCoordinate(m.from);
        const x2 = ts.logicalToCoordinate(m.to);
        if (x1 == null || x2 == null || x2 < 0 || x1 > W) continue;
        ctx.fillStyle = "rgba(255, 176, 32, 0.14)";
        ctx.fillRect(x1, 0, Math.max(2, x2 - x1), H);
        ctx.strokeStyle = "rgba(255, 176, 32, 0.85)";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        for (const x of [x1, x2]) {
          ctx.beginPath();
          ctx.moveTo(Math.round(x) + 0.5, 0);
          ctx.lineTo(Math.round(x) + 0.5, H);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.fillStyle = "#ffb020";
        ctx.fillText(m.label, (x1 + x2) / 2, 6);
      }
    });
  }
}

/**
 * 시간 없는 차트의 칸 (0.74.0 삼선전환 줄 · 렌코 벽돌). blocks: [{i(생긴 봉), lo, hi, d(1 오름 · −1 내림)}] 봉 순서.
 * 칸은 생긴 봉부터 다음 칸이 생기기 앞 봉까지 넓어진다 (같은 봉에 여럿이면 위아래로 쌓임) → 날짜가 위 캔들과 맞는다.
 * end = 마지막 봉 번호 (마지막 칸의 오른쪽 끝), title = 창 왼쪽 위 이름
 */
export class PriceBlocks extends Base {
  constructor(title = "") {
    super();
    this.title = title;
    this.blocks = [];
    this.ends = [];
    this.end = -1;
    this._views = [viewOf((t) => this.draw(t), "normal")];
  }
  setData(blocks, end) {
    this.blocks = blocks;
    this.end = end;
    this.ends = new Array(blocks.length);
    let next = null; // 다음 칸이 생긴 봉
    for (let k = blocks.length - 1; k >= 0; k--) {
      if (k + 1 < blocks.length && blocks[k + 1].i !== blocks[k].i) next = blocks[k + 1].i;
      this.ends[k] = next == null ? null : next - 1;
    }
    this.update();
  }
  /** 봉이 늘었는데 새 칸은 없을 때 (만들어지는 봉까지 마지막 칸을 늘인다) */
  setEnd(end) {
    if (end === this.end) return;
    this.end = end;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  /** 보이는 첫 칸 */
  first(from) {
    let a = 0;
    let z = this.blocks.length;
    while (a < z) {
      const m = (a + z) >> 1;
      if ((this.ends[m] ?? this.end) < from) a = m + 1;
      else z = m;
    }
    return a;
  }
  autoscaleInfo(from, to) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = this.first(from); k < this.blocks.length && this.blocks[k].i <= to; k++) {
      lo = Math.min(lo, this.blocks[k].lo);
      hi = Math.max(hi, this.blocks[k].hi);
    }
    return hi > lo ? { priceRange: { minValue: lo, maxValue: hi } } : null;
  }
  draw(target) {
    if (!this.chart) return;
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (!r) return;
    const half = ts.options().barSpacing / 2;
    const [up, dn] = [upColor(), downColor()];
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      for (let k = this.first(r.from - 1); k < this.blocks.length && this.blocks[k].i <= r.to + 1; k++) {
        const b = this.blocks[k];
        const x1 = ts.logicalToCoordinate(b.i);
        const x2 = ts.logicalToCoordinate(this.ends[k] ?? this.end);
        const y1 = this.series.priceToCoordinate(b.hi);
        const y2 = this.series.priceToCoordinate(b.lo);
        if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
        const L = Math.round((x1 - half) * hr);
        const T = Math.round(y1 * vr);
        const w = Math.max(1, Math.round((x2 + half) * hr) - L);
        const h = Math.max(1, Math.round(y2 * vr) - T);
        const col = b.d > 0 ? up : dn;
        ctx.fillStyle = rgba(col, 0.55);
        ctx.fillRect(L, T, w, h);
        if (w < 4 || h < 4) continue; // 많이 줄여 봤을 때는 칠만
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(1, Math.round(hr));
        ctx.strokeRect(L + 0.5, T + 0.5, w - 1, h - 1);
      }
    });
    paneTitle(target, this.title);
  }
}

/**
 * 카기 선 (0.74.0). moves: linebreak.js kagi()의 moves (봉 i에서 a → b, cut에서 굵기 s0 → s1), 그 사이는 가로로 잇는다 (계단 모양이라 날짜가 위 캔들과 맞는다).
 * 굵은 선 = 양(오름 색) · 가는 선 = 음(내림 색) · 아직 안 정해진 앞부분은 회색
 */
export class KagiLine extends Base {
  constructor(title = "") {
    super();
    this.title = title;
    this.moves = [];
    this.end = -1;
    this._views = [viewOf((t) => this.draw(t), "normal")];
  }
  setData(moves, end) {
    this.moves = moves;
    this.end = end;
    this.update();
  }
  setEnd(end) {
    if (end === this.end) return;
    this.end = end;
    this.update();
  }
  paneViews() {
    return this._views;
  }
  /** from 앞의 마지막 움직임 (그 가로선이 화면 왼쪽 끝에 걸친다) */
  first(from) {
    let a = 0;
    let z = this.moves.length;
    while (a < z) {
      const m = (a + z) >> 1;
      if (this.moves[m].i < from) a = m + 1;
      else z = m;
    }
    return Math.max(0, a - 1);
  }
  autoscaleInfo(from, to) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = this.first(from); k < this.moves.length && this.moves[k].i <= to; k++) {
      const m = this.moves[k];
      lo = Math.min(lo, m.b, m.i >= from ? m.a : m.b);
      hi = Math.max(hi, m.b, m.i >= from ? m.a : m.b);
    }
    return hi > lo ? { priceRange: { minValue: lo, maxValue: hi } } : null;
  }
  draw(target) {
    if (!this.chart) return;
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (!r) return;
    const col = { 1: upColor(), "-1": downColor(), 0: "#8e99a6" };
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.lineCap = "square";
      const line = (x1, y1, x2, y2, s) => {
        ctx.strokeStyle = col[s];
        ctx.lineWidth = s > 0 ? 4 : 1.5;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      };
      const Y = (v) => this.series.priceToCoordinate(v);
      for (let k = this.first(r.from - 1); k < this.moves.length && this.moves[k].i <= r.to + 1; k++) {
        const m = this.moves[k];
        const x = ts.logicalToCoordinate(m.i);
        const x2 = ts.logicalToCoordinate(this.moves[k + 1]?.i ?? this.end);
        const ya = Y(m.a);
        const yb = Y(m.b);
        if (x == null || x2 == null || ya == null || yb == null) continue;
        const yc = m.cut == null ? null : Y(m.cut);
        if (yc == null) line(x, ya, x, yb, m.s1);
        else {
          line(x, ya, x, yc, m.s0);
          line(x, yc, x, yb, m.s1);
        }
        if (x2 > x) line(x, yb, x2, yb, m.s1);
      }
    });
    paneTitle(target, this.title);
  }
}

/** 보조 창 왼쪽 위 이름 (창이 여러 개일 때 무엇인지 알아보게) */
function paneTitle(target, text) {
  if (!text) return;
  target.useMediaCoordinateSpace(({ context: ctx }) => {
    ctx.font = '600 13px "Segoe UI", "Malgun Gothic", sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const w = ctx.measureText(text).width;
    ctx.fillStyle = "rgba(14,17,21,0.75)";
    ctx.fillRect(4, 4, w + 10, 20);
    ctx.fillStyle = "#c9ced6";
    ctx.fillText(text, 9, 7);
  });
}
