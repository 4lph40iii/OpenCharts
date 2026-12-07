import type { MouseEventParams, Time } from "lightweight-charts";
import type { Bar } from "../../studies/bars.ts";
import { useStudySettings } from "../../studies/settings.ts";
import { anchoredVwap, type AnchoredVwap } from "../../studies/signals.ts";
import { dayKey, dayStartFor } from "../../studies/time.ts";
import { type DrawContext, drawTag, StudyPrimitive, strokeSeries, type StudyContext } from "./base.ts";

/**
 * VWAP anchored on a bar you pick (the swing high, the news candle…), with
 * standard-deviation bands. Without a pick it anchors at today's open.
 */
export class AnchoredVwapStudy extends StudyPrimitive {
  private r: AnchoredVwap = { vwap: [], bands: {} };
  private anchorIdx = 0;

  private onClick = (p: MouseEventParams<Time>) => {
    const st = useStudySettings.getState();
    if (!st.settings.avwap.picking || p.time == null || !this.context.symbol) return;
    st.update("avwap", {
      picking: false,
      anchors: { ...st.settings.avwap.anchors, [this.context.symbol]: p.time as number },
    });
  };

  constructor(context: StudyContext) {
    super(context, "normal");
  }

  protected onAttached(): void {
    this.chart.subscribeClick(this.onClick);
  }
  protected onDetached(): void {
    this.chart.unsubscribeClick(this.onClick);
  }

  protected compute(bars: readonly Bar[]): void {
    const anchorTime = this.context.symbol
      ? useStudySettings.getState().settings.avwap.anchors[this.context.symbol]
      : undefined;
    let idx = -1;
    if (anchorTime != null) idx = bars.findIndex((b) => b.time >= anchorTime);
    if (idx < 0) {
      const start = dayStartFor(this.context.symbolCategory);
      const today = bars.length ? dayKey(bars[bars.length - 1]!.time, start) : "";
      idx = bars.findIndex((b) => dayKey(b.time, start) === today);
    }
    this.anchorIdx = Math.max(0, idx);
    this.r = anchoredVwap(bars, this.anchorIdx, [1, 2]);
  }

  protected draw(d: DrawContext): void {
    const s = d.settings.avwap;
    const c = "#a78bfa";
    if (s.band2 && this.r.bands[2]) {
      strokeSeries(d, this.r.bands[2].upper, "rgba(167,139,250,0.35)", { width: 1, dash: [2, 3], from: this.anchorIdx });
      strokeSeries(d, this.r.bands[2].lower, "rgba(167,139,250,0.35)", { width: 1, dash: [2, 3], from: this.anchorIdx });
    }
    if (s.band1 && this.r.bands[1]) {
      strokeSeries(d, this.r.bands[1].upper, "rgba(167,139,250,0.55)", { width: 1, dash: [4, 3], from: this.anchorIdx });
      strokeSeries(d, this.r.bands[1].lower, "rgba(167,139,250,0.55)", { width: 1, dash: [4, 3], from: this.anchorIdx });
    }
    strokeSeries(d, this.r.vwap, c, { width: 2, from: this.anchorIdx });
    const ax = d.x(this.anchorIdx);
    const bar = d.bars[this.anchorIdx];
    const ay = bar ? d.y(bar.low) : null;
    if (ax != null && ay != null) {
      d.ctx.fillStyle = c;
      d.ctx.beginPath();
      d.ctx.arc(ax, ay + 8, 4, 0, Math.PI * 2);
      d.ctx.fill();
      drawTag(d.ctx, "AVWAP", ax + 6, ay + 8, c, d.isDark, "left");
    }
    if (s.picking) drawTag(d.ctx, "Click a candle to anchor the VWAP", d.width / 2 + 100, 14, c, d.isDark);
  }
}
