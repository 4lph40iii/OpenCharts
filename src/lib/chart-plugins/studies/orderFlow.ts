import {
  bigTradeThreshold,
  cumulativeDelta,
  footprint,
  imbalances,
  niceStep,
  type FootprintBar,
  type TradePrint,
} from "../../orderflow.ts";
import type { Bar } from "../../studies/bars.ts";
import {
  getPrints,
  onPrints,
  orderFlowSource,
  recordingSince,
  watchOrderFlow,
} from "../../../services/orderflow/recorder.ts";
import { type DrawContext, drawTag, StudyPrimitive, type StudyContext } from "./base.ts";

const BUY = "#22c55e";
const SELL = "#ef4444";

function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(0)}k`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  if (a >= 100) return v.toFixed(0);
  if (a >= 1) return v.toFixed(1);
  return v.toPrecision(2);
}

/** Shared plumbing: record the chart's symbol and redraw as prints arrive. */
abstract class OrderFlowStudy extends StudyPrimitive {
  private release: (() => void) | null = null;
  private unlisten: (() => void) | null = null;
  protected prints: readonly TradePrint[] = [];

  constructor(context: StudyContext) {
    super(context, "normal");
  }

  protected onAttached(): void {
    const sym = this.context.symbol;
    if (!sym) return;
    this.release = watchOrderFlow(sym);
    this.unlisten = onPrints(sym, () => this.refresh(true));
  }

  protected onDetached(): void {
    this.unlisten?.();
    this.release?.();
    this.unlisten = this.release = null;
  }

  protected loadPrints(): readonly TradePrint[] {
    return this.context.symbol ? getPrints(this.context.symbol) : [];
  }

  /** "Hyperliquid trades" or "estimated from ticks", plus since when. */
  protected sourceNote(): string {
    const sym = this.context.symbol ?? "";
    const since = recordingSince(sym);
    const at = since ? new Date(since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
    const what = orderFlowSource(sym) === "venue" ? "exchange trades" : "ESTIMATED from ticks (tick rule, tick count)";
    return `${what}${at ? `, since ${at}` : ""}`;
  }
}

/**
 * Footprint: for every bar since recording began, the volume traded at each
 * price split into selling (left) and buying (right), with diagonal
 * imbalances highlighted and the bar's delta underneath. Zoom in to see the
 * cells; zoomed out it shows the delta per bar. Big prints are drawn as
 * bubbles.
 */
export class FootprintStudy extends OrderFlowStudy {
  private fp = new Map<number, FootprintBar>();
  private step = 0;
  private big: TradePrint[] = [];

  protected compute(bars: readonly Bar[]): void {
    this.prints = this.loadPrints();
    if (bars.length === 0 || this.prints.length === 0) {
      this.fp.clear();
      this.big = [];
      return;
    }
    const recent = bars.slice(-60);
    const avgRange = recent.reduce((s, b) => s + (b.high - b.low), 0) / recent.length;
    this.step = niceStep(avgRange, 10);
    const barSec = this.context.barSeconds;
    const firstPrint = this.prints[0]!.time / 1000;
    const times = bars.filter((b) => b.time + barSec > firstPrint).map((b) => b.time);
    this.fp = footprint(this.prints, times, barSec, this.step);
    const threshold = bigTradeThreshold(this.prints, 10);
    this.big = Number.isFinite(threshold) ? this.prints.filter((p) => p.size >= threshold).slice(-200) : [];
  }

  protected draw(d: DrawContext): void {
    const { ctx } = d;
    const index = new Map<number, number>();
    d.bars.forEach((b, i) => index.set(b.time, i));
    const ref = d.bars[d.bars.length - 1]?.close ?? 0;
    const rowPx = Math.abs((d.y(ref) ?? 0) - (d.y(ref + this.step) ?? 0));
    const cells = d.barSpacing >= 56 && rowPx >= 9;
    ctx.save();
    for (const [time, bar] of this.fp) {
      const i = index.get(time);
      if (i == null) continue;
      const x = d.x(i);
      if (x == null || x < -60 || x > d.width + 60) continue;
      const b = d.bars[i]!;
      if (cells) {
        const half = d.barSpacing * 0.45;
        const max = Math.max(...bar.rows.map((r) => Math.max(r.buy, r.sell)), 1e-12);
        const imb = imbalances(bar.rows, 3);
        ctx.font = `${Math.min(11, Math.max(8, rowPx - 2))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.textBaseline = "middle";
        for (const r of bar.rows) {
          const y = d.y(r.price);
          if (y == null) continue;
          const top = y - rowPx / 2;
          ctx.fillStyle = `rgba(239,68,68,${0.08 + 0.4 * (r.sell / max)})`;
          ctx.fillRect(x - half, top, half - 1, rowPx - 1);
          ctx.fillStyle = `rgba(34,197,94,${0.08 + 0.4 * (r.buy / max)})`;
          ctx.fillRect(x + 1, top, half - 1, rowPx - 1);
          if (r.price === bar.poc) {
            ctx.strokeStyle = d.isDark ? "rgba(250,204,21,0.9)" : "rgba(202,138,4,0.9)";
            ctx.lineWidth = 1;
            ctx.strokeRect(x - half, top, half * 2, rowPx - 1);
          }
          ctx.textAlign = "right";
          ctx.fillStyle = imb.sell.has(r.price) ? SELL : d.isDark ? "#e5e7eb" : "#111827";
          ctx.fillText(compact(r.sell), x - 3, y);
          ctx.textAlign = "left";
          ctx.fillStyle = imb.buy.has(r.price) ? BUY : d.isDark ? "#e5e7eb" : "#111827";
          ctx.fillText(compact(r.buy), x + 3, y);
        }
      }
      // Delta under the bar.
      const yLow = d.y(b.low);
      if (yLow != null && d.barSpacing >= 14) {
        ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillStyle = bar.delta >= 0 ? BUY : SELL;
        ctx.fillText(`${bar.delta >= 0 ? "+" : ""}${compact(bar.delta)}`, x, yLow + (cells ? rowPx / 2 + 3 : 4));
      } else if (yLow != null) {
        ctx.fillStyle = bar.delta >= 0 ? BUY : SELL;
        ctx.fillRect(x - 1.5, yLow + 3, 3, 3);
      }
    }
    // Big prints.
    const barSec = this.context.barSeconds;
    const sizes = this.big.map((p) => p.size);
    const minBig = sizes.length ? Math.min(...sizes) : 1;
    for (const p of this.big) {
      const i = index.get(Math.floor(p.time / 1000 / barSec) * barSec);
      if (i == null) continue;
      const x = d.x(i);
      const y = d.y(p.price);
      if (x == null || y == null || x < 0 || x > d.width) continue;
      const r = Math.min(18, 3 + 3 * Math.sqrt(p.size / minBig));
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = p.side === "buy" ? "rgba(34,197,94,0.25)" : "rgba(239,68,68,0.25)";
      ctx.fill();
      ctx.strokeStyle = p.side === "buy" ? BUY : SELL;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    drawTag(ctx, `Footprint: ${this.sourceNote()}`, 44, 52, d.isDark ? "#cbd5e1" : "#334155", d.isDark, "left");
  }
}

/**
 * Cumulative volume delta in its own strip above the volume bars: the running
 * total of buying minus selling since recording began.
 */
export class CvdStudy extends OrderFlowStudy {
  private cvd: (number | null)[] = [];

  protected compute(bars: readonly Bar[]): void {
    this.prints = this.loadPrints();
    this.cvd = cumulativeDelta(
      this.prints,
      bars.map((b) => b.time),
      this.context.barSeconds,
    );
  }

  protected draw(d: DrawContext): void {
    const { ctx } = d;
    const top = d.height * 0.64;
    const bottom = d.height * 0.83;
    const visible: Array<[number, number]> = [];
    for (let i = 0; i < this.cvd.length; i++) {
      const v = this.cvd[i];
      if (v == null) continue;
      const x = d.x(i);
      if (x == null || x < -10 || x > d.width + 10) continue;
      visible.push([x, v]);
    }
    ctx.save();
    ctx.fillStyle = d.isDark ? "rgba(15,17,22,0.55)" : "rgba(248,250,252,0.7)";
    ctx.fillRect(0, top, d.width, bottom - top);
    if (visible.length >= 1) {
      const vals = visible.map(([, v]) => v);
      let lo = Math.min(...vals, 0);
      let hi = Math.max(...vals, 0);
      if (hi === lo) {
        hi += 1;
        lo -= 1;
      }
      const yOf = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top - 6) - 3;
      const y0 = yOf(0);
      ctx.strokeStyle = d.isDark ? "rgba(148,163,184,0.35)" : "rgba(100,116,139,0.35)";
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.lineTo(d.width, y0);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1.5;
      for (let k = 1; k < visible.length; k++) {
        const [x0, v0] = visible[k - 1]!;
        const [x1, v1] = visible[k]!;
        ctx.strokeStyle = v1 >= v0 ? BUY : SELL;
        ctx.beginPath();
        ctx.moveTo(x0, yOf(v0));
        ctx.lineTo(x1, yOf(v1));
        ctx.stroke();
      }
      const last = vals[vals.length - 1]!;
      drawTag(ctx, `CVD ${last >= 0 ? "+" : ""}${compact(last)}`, d.width - 4, top + 9, last >= 0 ? BUY : SELL, d.isDark, "right");
    }
    drawTag(
      ctx,
      visible.length ? `CVD: ${this.sourceNote()}` : `CVD: waiting for trades (${this.sourceNote()})`,
      44,
      top + 9,
      d.isDark ? "#cbd5e1" : "#334155",
      d.isDark,
      "left",
    );
    ctx.restore();
  }
}
