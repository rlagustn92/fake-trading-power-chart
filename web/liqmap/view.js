// 🎯 청산 지도 그림 (0.55.0): 차트 오른쪽 가격축 바로 옆 칸 + 큰 덩어리 점선 · 가격축 딱지 + 실제 청산 점.
//   칸 오른쪽 "앞으로" = 하이퍼리퀴드 실제 포지션의 청산가가 쌓인 양, 왼쪽 "지난" = 바이낸스 · OKX에서 실제로 터진 양
//   위쪽 막대 = 숏이 터질(터진) 자리(양봉 색), 아래쪽 = 롱(음봉 색). 색은 그릴 때마다 봉 색 설정에서 읽는다.
// 봉 뒤(bottom)에 그린다: 마지막 봉이 칸 위에 와도 봉이 가려지지 않게 (VPVR과 같은 층). 글자 · 점만 위(top).
// 칸이 켜져 있는 동안 VPVR은 칸 폭만큼 왼쪽으로 (ui/primitives.js setRightInset)
import { upColor, downColor, rgba } from "../core/colors.js";
import { setRightInset } from "../ui/primitives.js";

export const COL_W = 104;
const FUT_W = 58;
const PAST_W = 40;
const FONT = '"Segoe UI", "Malgun Gothic", sans-serif';

export class LiqView {
  constructor() {
    this.d = null;
    this.chart = this.series = this.req = null;
    this._pane = [
      { zOrder: () => "bottom", renderer: () => ({ draw: (t) => this.drawBack(t) }) },
      { zOrder: () => "top", renderer: () => ({ draw: (t) => this.drawTop(t) }) },
    ];
    this._axis = [];
  }
  attached({ chart, series, requestUpdate }) {
    this.chart = chart;
    this.series = series;
    this.req = requestUpdate;
    setRightInset(chart, COL_W + 6);
  }
  detached() {
    setRightInset(this.chart, 0);
    this.chart = this.series = this.req = null;
  }
  updateAllViews() {
    for (const v of this._axis) v._y = this.series ? this.series.priceToCoordinate(v._px) : null;
  }
  paneViews() {
    return this._pane;
  }
  priceAxisViews() {
    return this._axis;
  }
  /** d = {future, past (ladder), lines: [{px, side, text}], fuel: [{px, side, text}], dots: [{i, side, px, usd}], head: {fut, past}} */
  set(d) {
    this.d = d;
    let fmt = (p) => String(p);
    try {
      const f = this.series?.priceFormatter?.();
      if (f) fmt = (p) => f.format(p);
    } catch {
      /* 기본 */
    }
    this._axis = (d?.lines ?? []).map((ln) => {
      const v = {
        _px: ln.px,
        _y: null,
        coordinate: () => v._y ?? -1000,
        text: () => fmt(ln.px),
        textColor: () => "#0b0d10",
        backColor: () => (ln.side > 0 ? downColor() : upColor()),
        visible: () => v._y != null,
        tickVisible: () => false,
      };
      return v;
    });
    this.updateAllViews();
    this.req?.();
  }
  rowBox(L, k) {
    const y1 = this.series.priceToCoordinate(L.lo + k * L.step);
    const y2 = this.series.priceToCoordinate(L.lo + (k + 1) * L.step);
    if (y1 == null || y2 == null) return null;
    return { top: Math.min(y1, y2), h: Math.max(1, Math.abs(y2 - y1)) };
  }
  drawBars(ctx, L, right, maxW, alpha) {
    if (!L || !(L.max > 0)) return;
    const up = upColor();
    const dn = downColor();
    for (let k = 0; k < L.rows; k++) {
      const v = L.long[k] + L.short[k];
      if (!(v > 0)) continue;
      const r = this.rowBox(L, k);
      if (!r) continue;
      let x = right;
      for (const [amt, col] of [
        [L.long[k], dn],
        [L.short[k], up],
      ]) {
        if (!(amt > 0)) continue;
        const w = Math.max(1, (amt / L.max) * maxW);
        ctx.fillStyle = rgba(col, alpha);
        ctx.fillRect(x - w, r.top + 0.5, w, Math.max(1, r.h - 1));
        x -= w;
      }
    }
  }
  drawBack(target) {
    const d = this.d;
    if (!d || !this.chart || !this.series) return;
    const W = this.chart.timeScale().width();
    const x0 = W - COL_W;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.fillStyle = "rgba(11,13,16,0.42)";
      ctx.fillRect(x0, 0, COL_W, mediaSize.height);
      ctx.strokeStyle = "rgba(160,166,174,0.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x0) + 0.5, 0);
      ctx.lineTo(Math.round(x0) + 0.5, mediaSize.height);
      ctx.stroke();
      this.drawBars(ctx, d.future, W - 2, FUT_W, 0.8);
      this.drawBars(ctx, d.past, W - FUT_W - 4, PAST_W, 0.5);
      // 큰 덩어리: 차트를 가로지르는 점선
      for (const ln of d.lines ?? []) {
        const y = this.series.priceToCoordinate(ln.px);
        if (y == null) continue;
        ctx.strokeStyle = rgba(ln.side > 0 ? downColor() : upColor(), 0.85);
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(W, Math.round(y) + 0.5);
        ctx.stroke();
      }
      // 연료 끝: 회색 짧은 점선
      for (const f of d.fuel ?? []) {
        const y = this.series.priceToCoordinate(f.px);
        if (y == null) continue;
        ctx.strokeStyle = "rgba(200,205,212,0.7)";
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.max(0, x0 - 260), Math.round(y) + 0.5);
        ctx.lineTo(W, Math.round(y) + 0.5);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    });
  }
  drawTop(target) {
    const d = this.d;
    if (!d || !this.chart || !this.series) return;
    const ts = this.chart.timeScale();
    const W = ts.width();
    const x0 = W - COL_W;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      // 실제 청산 점 (봉마다 쪽마다 하나, 크기 = 금액)
      const max = d.maxDot > 0 ? d.maxDot : 0;
      for (const p of d.dots ?? []) {
        const x = ts.logicalToCoordinate(p.i);
        const y = this.series.priceToCoordinate(p.px);
        if (x == null || y == null || x < 0 || x > x0 || !(max > 0)) continue;
        const r = 2 + 7 * Math.sqrt(Math.min(1, p.usd / max));
        const col = p.side > 0 ? downColor() : upColor();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = rgba(col, 0.45);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = rgba(col, 0.95);
        ctx.stroke();
      }
      ctx.font = `11px ${FONT}`;
      ctx.textBaseline = "top";
      ctx.textAlign = "center";
      ctx.fillStyle = "#a7adb5";
      if (d.head?.fut) ctx.fillText(d.head.fut, W - FUT_W / 2 - 1, 4);
      if (d.head?.past) ctx.fillText(d.head.past, W - FUT_W - 4 - PAST_W / 2, 4);
      // 점선 글자: 칸 바로 왼쪽, 선 위에
      ctx.font = `bold 12px ${FONT}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(11,13,16,0.85)";
      const put = (text, y, color) => {
        if (y == null || y < 14 || y > mediaSize.height - 2) return;
        ctx.strokeText(text, x0 - 6, y - 3);
        ctx.fillStyle = color;
        ctx.fillText(text, x0 - 6, y - 3);
      };
      for (const ln of d.lines ?? []) put(ln.text, this.series.priceToCoordinate(ln.px), ln.side > 0 ? downColor() : upColor());
      ctx.font = `12px ${FONT}`;
      for (const f of d.fuel ?? []) put(f.text, this.series.priceToCoordinate(f.px), "#c8cdd4");
    });
  }
}
