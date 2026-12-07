import type { Bar } from "../../studies/bars.ts";
import { useStudySettings } from "../../studies/settings.ts";
import { type DrawContext, StudyPrimitive, type StudyContext } from "./base.ts";

/** Which higher timeframe to show beside a chart of `barSeconds`. */
export function autoHtf(barSeconds: number): string {
  if (barSeconds < 300) return "15m";
  if (barSeconds < 900) return "1h";
  if (barSeconds < 3600) return "4h";
  if (barSeconds < 14400) return "1d";
  return "1w";
}

const SPACE_BARS = 28;

/**
 * The last few candles of a higher timeframe drawn to the right of the chart,
 * so the bigger picture sits next to where you trade.
 */
export class HtfCandlesStudy extends StudyPrimitive {
  private htf: Bar[] = [];
  private tf = "";
  private loadedKey = "";
  private prevOffset: number | null = null;

  constructor(context: StudyContext) {
    super(context, "top");
  }

  protected onAttached(): void {
    const ts = this.chart.timeScale();
    this.prevOffset = ts.options().rightOffset;
    ts.applyOptions({ rightOffset: Math.max(this.prevOffset ?? 0, SPACE_BARS) });
  }
  protected onDetached(): void {
    if (this.prevOffset != null) this.chart.timeScale().applyOptions({ rightOffset: this.prevOffset });
  }

  protected compute(bars: readonly Bar[]): void {
    const s = useStudySettings.getState().settings.htf;
    const tf = s.timeframe === "auto" ? autoHtf(this.context.barSeconds) : s.timeframe;
    const last = bars[bars.length - 1];
    // Refresh the HTF bars once per minute of chart time, or on a timeframe change.
    const key = `${tf}:${last ? Math.floor(last.time / 60) : ""}`;
    if (key !== this.loadedKey && this.context.loadCandles) {
      this.loadedKey = key;
      this.tf = tf;
      this.context
        .loadCandles(tf, Math.max(2, s.count))
        .then((rows) => {
          this.htf = rows.slice(-s.count);
          this.requestUpdate();
        })
        .catch(() => {});
    }
  }

  protected draw(d: DrawContext): void {
    if (!this.htf.length) return;
    const lastX = d.x(d.bars.length - 1);
    if (lastX == null) return;
    const left = lastX + d.barSpacing * 3;
    const avail = d.width - left - 10;
    if (avail < 40) return;
    const slot = Math.min(36, avail / this.htf.length);
    const body = Math.max(4, slot * 0.6);
    const { ctx } = d;
    ctx.font = "9px ui-monospace, monospace";
    ctx.fillStyle = d.isDark ? "rgba(148,163,184,0.9)" : "rgba(71,85,105,0.9)";
    ctx.textBaseline = "top";
    ctx.fillText(this.tf, left, 4);
    this.htf.forEach((c, i) => {
      const cx = left + slot * i + slot / 2;
      const yo = d.y(c.open);
      const yc = d.y(c.close);
      const yh = d.y(c.high);
      const yl = d.y(c.low);
      if (yo == null || yc == null || yh == null || yl == null) return;
      const up = c.close >= c.open;
      const col = up ? "#16a34a" : "#dc2626";
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, yh);
      ctx.lineTo(cx, yl);
      ctx.stroke();
      ctx.fillStyle = up ? "rgba(22,163,74,0.75)" : "rgba(220,38,38,0.75)";
      ctx.fillRect(cx - body / 2, Math.min(yo, yc), body, Math.max(1, Math.abs(yc - yo)));
    });
  }
}
