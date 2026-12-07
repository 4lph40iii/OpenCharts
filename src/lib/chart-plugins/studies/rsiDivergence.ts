import type { Bar } from "../../studies/bars.ts";
import { useStudySettings } from "../../studies/settings.ts";
import { type Divergence, rsiDivergences, rsiOf } from "../../studies/signals.ts";
import { type DrawContext, drawTag, StudyPrimitive, type StudyContext } from "./base.ts";

/** RSI(14) divergences drawn on the price chart between the two swing points. */
export class RsiDivergenceStudy extends StudyPrimitive {
  private divs: Divergence[] = [];

  constructor(context: StudyContext) {
    super(context, "normal");
  }

  protected compute(bars: readonly Bar[]): void {
    this.divs = rsiDivergences(bars, rsiOf(bars, 14)).slice(-30);
    const last = this.divs[this.divs.length - 1];
    this.announce(
      useStudySettings.getState().settings.alerts.rsiDiv,
      "RSI divergence",
      last && { index: last.to, text: `${last.kind === "bull" ? "Bullish" : "Bearish"} divergence at ${last.priceTo}` },
    );
  }

  protected draw(d: DrawContext): void {
    const { ctx } = d;
    for (const v of this.divs) {
      const x0 = d.x(v.from);
      const x1 = d.x(v.to);
      const y0 = d.y(v.priceFrom);
      const y1 = d.y(v.priceTo);
      if (x0 == null || x1 == null || y0 == null || y1 == null || x1 < 0) continue;
      const c = v.kind === "bull" ? "#22c55e" : "#ef4444";
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      drawTag(ctx, v.kind === "bull" ? "Bull div" : "Bear div", x1 + 4, y1 + (v.kind === "bull" ? 10 : -10), c, d.isDark, "left");
    }
  }
}
