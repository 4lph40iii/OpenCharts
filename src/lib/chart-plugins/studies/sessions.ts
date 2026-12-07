import type { Bar } from "../../studies/bars.ts";
import { DEFAULT_SESSIONS, sessionBoxes, type SessionBox } from "../../studies/sessions.ts";
import { useStudySettings } from "../../studies/settings.ts";
import { type DrawContext, drawTag, StudyPrimitive, type StudyContext, withAlpha } from "./base.ts";

/** Asia / London / NY AM / NY PM boxes, with each session's high and low run forward until taken. */
export class SessionsStudy extends StudyPrimitive {
  private boxes: SessionBox[] = [];

  constructor(context: StudyContext) {
    super(context, "bottom");
  }

  protected compute(bars: readonly Bar[]): void {
    const on = useStudySettings.getState().settings.sessions;
    const defs = DEFAULT_SESSIONS.filter((s) => on[s.id as keyof typeof on]);
    this.boxes = sessionBoxes(bars, defs, this.context.barSeconds).slice(-60);
  }

  protected draw(d: DrawContext): void {
    const { ctx } = d;
    const extend = d.settings.sessions.extend;
    ctx.font = "10px ui-sans-serif, system-ui, sans-serif";
    for (const box of this.boxes) {
      const a = d.x(box.from);
      const b = d.x(box.to - 1);
      const yh = d.y(box.high);
      const yl = d.y(box.low);
      if (a == null || b == null || yh == null || yl == null) continue;
      const x0 = a - d.barSpacing / 2;
      const x1 = b + d.barSpacing / 2;
      if (x1 < 0 || x0 > d.width) {
        if (!extend || x0 > d.width) continue;
      }
      const c = box.session.color;
      ctx.fillStyle = withAlpha(c, d.isDark ? 0.1 : 0.08);
      ctx.fillRect(x0, yh, x1 - x0, yl - yh);
      ctx.strokeStyle = withAlpha(c, 0.55);
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 0.5, yh + 0.5, x1 - x0 - 1, yl - yh - 1);
      if (x1 - x0 > 28) {
        ctx.fillStyle = withAlpha(c, 0.9);
        ctx.textBaseline = "bottom";
        ctx.fillText(box.session.label, x0 + 2, yh - 2);
      }
      if (!extend) continue;
      const run = (y: number, takenAt: number | null, tag: string) => {
        const end = takenAt != null ? d.x(takenAt) : d.width;
        if (end == null) return;
        ctx.strokeStyle = withAlpha(c, takenAt != null ? 0.35 : 0.8);
        ctx.setLineDash(takenAt != null ? [2, 3] : []);
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(end, y);
        ctx.stroke();
        ctx.setLineDash([]);
        if (takenAt == null) drawTag(ctx, `${box.session.label} ${tag}`, d.width - 2, y, c, d.isDark);
      };
      run(yh, box.highTakenAt, "H");
      run(yl, box.lowTakenAt, "L");
    }
  }
}
