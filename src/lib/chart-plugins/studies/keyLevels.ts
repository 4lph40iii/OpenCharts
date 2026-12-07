import type { Bar } from "../../studies/bars.ts";
import { keyLevels, type KeyLevel } from "../../studies/levels.ts";
import { useStudySettings } from "../../studies/settings.ts";
import { type DrawContext, drawTag, StudyPrimitive, type StudyContext } from "./base.ts";

const COLORS: Record<KeyLevel["group"], string> = { day: "#38bdf8", week: "#f59e0b", month: "#e879f9" };

/** Day / week / month opens and the previous period's high, low and 50%, from daily bars. */
export class KeyLevelsStudy extends StudyPrimitive {
  private daily: Bar[] = [];
  private levels: KeyLevel[] = [];
  private loadedFor = "";
  private loading = false;

  constructor(context: StudyContext) {
    super(context, "normal");
  }

  protected compute(bars: readonly Bar[]): void {
    const last = bars[bars.length - 1];
    // Reload daily bars when a new day starts on the chart.
    const dayTag = last ? String(Math.floor(last.time / 86400)) : "";
    if (dayTag !== this.loadedFor && !this.loading && this.context.loadCandles) {
      this.loading = true;
      this.loadedFor = dayTag;
      this.context
        .loadCandles("1d", 70)
        .then((daily) => {
          this.daily = daily;
          this.refresh(true);
        })
        .catch(() => {
          /* levels stay hidden without daily data */
        })
        .finally(() => {
          this.loading = false;
        });
    }
    const on = useStudySettings.getState().settings.levels;
    const groups = (["day", "week", "month"] as const).filter((g) => on[g]);
    this.levels = this.daily.length ? keyLevels(this.daily, { groups }) : [];
  }

  protected draw(d: DrawContext): void {
    const { ctx } = d;
    const first = d.bars[0];
    // Stack tags that land on the same price.
    const used: number[] = [];
    for (const lv of this.levels) {
      const y = d.y(lv.price);
      if (y == null || y < 0 || y > d.height) continue;
      let startIdx = d.bars.findIndex((b) => b.time >= lv.since);
      if (startIdx < 0) startIdx = d.bars.length - 1;
      const sx = first && lv.since <= first.time ? 0 : (d.x(startIdx) ?? 0);
      const color = COLORS[lv.group];
      ctx.strokeStyle = color;
      ctx.globalAlpha = lv.id.endsWith("50") ? 0.5 : 0.8;
      ctx.setLineDash(lv.id.endsWith("O") ? [6, 3] : lv.id.endsWith("50") ? [2, 3] : []);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, y);
      ctx.lineTo(d.width, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      let ty = y;
      while (used.some((u) => Math.abs(u - ty) < 12)) ty -= 12;
      used.push(ty);
      drawTag(ctx, lv.id, d.width - 70, ty, color, d.isDark);
    }
  }
}
