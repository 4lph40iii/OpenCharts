import type { Bar } from "../../studies/bars.ts";
import { useStudySettings } from "../../studies/settings.ts";
import { emaRejections, type Signal, type SupertrendResult } from "../../studies/signals.ts";
import { type DrawContext, drawSignal, StudyPrimitive, strokeSeries, type StudyContext } from "./base.ts";

/** Supertrend for the side, EMA rejections for the entries. */
export class TrendSignalsStudy extends StudyPrimitive {
  private ema: number[] = [];
  private st: SupertrendResult = { line: [], dir: [] };
  private signals: Signal[] = [];

  constructor(context: StudyContext) {
    super(context, "normal");
  }

  protected compute(bars: readonly Bar[]): void {
    const t = useStudySettings.getState().settings.trend;
    // Ignore the still-forming bar for signals so they do not repaint.
    const closed = bars.slice(0, Math.max(0, bars.length - 1));
    const r = emaRejections(closed, { emaPeriod: t.emaPeriod, stPeriod: t.stPeriod, stMult: t.stMult });
    this.ema = r.ema;
    this.st = r.st;
    this.signals = r.signals;
    const last = r.signals[r.signals.length - 1];
    this.announce(
      useStudySettings.getState().settings.alerts.trend,
      "Trend signal",
      last && { index: last.index, text: `${last.side === "buy" ? "BUY" : "SELL"} at ${last.price}` },
    );
  }

  protected draw(d: DrawContext): void {
    if (d.settings.trend.showLines) {
      strokeSeries(d, this.st.line, (i) => (this.st.dir[i] === 1 ? "rgba(22,163,74,0.8)" : "rgba(220,38,38,0.8)"), {
        width: 1.5,
      });
      strokeSeries(d, this.ema, d.isDark ? "rgba(250,204,21,0.85)" : "rgba(202,138,4,0.9)", { width: 1.2 });
    }
    for (const s of this.signals) {
      const x = d.x(s.index);
      const y = d.y(s.price);
      if (x == null || y == null || x < 0 || x > d.width) continue;
      drawSignal(d.ctx, x, y, s.side, s.side === "buy" ? "BUY" : "SELL", d.isDark);
    }
  }
}
