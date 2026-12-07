import type { Bar } from "../../studies/bars.ts";
import { useStudySettings } from "../../studies/settings.ts";
import { rangeFilter, type RangeFilterResult } from "../../studies/signals.ts";
import { type DrawContext, drawSignal, StudyPrimitive, strokeSeries, type StudyContext } from "./base.ts";

/** Range filter line with its bands, signals on a confirmed close, stop on the band edge. */
export class RangeFilterStudy extends StudyPrimitive {
  private r: RangeFilterResult = { filter: [], upper: [], lower: [], dir: [], signals: [] };

  constructor(context: StudyContext) {
    super(context, "normal");
  }

  protected compute(bars: readonly Bar[]): void {
    const s = useStudySettings.getState().settings.range;
    this.r = rangeFilter(bars.slice(0, Math.max(0, bars.length - 1)), s);
    const last = this.r.signals[this.r.signals.length - 1];
    this.announce(
      useStudySettings.getState().settings.alerts.range,
      "Range filter",
      last && {
        index: last.index,
        text: `${last.side === "buy" ? "BUY" : "SELL"} at ${last.price}${last.stop != null ? `, stop ${last.stop}` : ""}`,
      },
    );
  }

  protected draw(d: DrawContext): void {
    const col = (i: number) => (this.r.dir[i] === 1 ? "#16a34a" : this.r.dir[i] === -1 ? "#dc2626" : "#94a3b8");
    strokeSeries(d, this.r.filter, col, { width: 2 });
    strokeSeries(d, this.r.upper, "rgba(148,163,184,0.45)", { width: 1, dash: [2, 3] });
    strokeSeries(d, this.r.lower, "rgba(148,163,184,0.45)", { width: 1, dash: [2, 3] });
    for (const s of this.r.signals) {
      const x = d.x(s.index);
      const bar = d.bars[s.index];
      if (x == null || !bar || x < 0 || x > d.width) continue;
      const y = d.y(s.side === "buy" ? bar.low : bar.high);
      if (y == null) continue;
      drawSignal(d.ctx, x, y, s.side, s.side === "buy" ? "RF BUY" : "RF SELL", d.isDark);
      const ys = s.stop != null ? d.y(s.stop) : null;
      if (ys != null) {
        d.ctx.strokeStyle = "rgba(220,38,38,0.7)";
        d.ctx.setLineDash([3, 2]);
        d.ctx.beginPath();
        d.ctx.moveTo(x - 6, ys);
        d.ctx.lineTo(x + 14, ys);
        d.ctx.stroke();
        d.ctx.setLineDash([]);
      }
    }
  }
}
