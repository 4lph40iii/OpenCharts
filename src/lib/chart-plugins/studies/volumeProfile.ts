import type { LogicalRange } from "lightweight-charts";
import { type Bar, segmentBy, type Segment } from "../../studies/bars.ts";
import { sessionBoxes } from "../../studies/sessions.ts";
import { dayKey, dayStartFor, weekKey } from "../../studies/time.ts";
import { useStudySettings } from "../../studies/settings.ts";
import { computeProfile, type Profile } from "../../studies/volumeProfile.ts";
import { type DrawContext, drawTag, StudyPrimitive, type StudyContext } from "./base.ts";

const MAX_PROFILES = 20;

interface Item {
  seg: Segment;
  profile: Profile;
}

/**
 * Volume (or TPO) profile per session, day or week, or one for the visible
 * range, with value area, POC and the previous period's levels carried over.
 */
export class VolumeProfileStudy extends StudyPrimitive {
  private items: Item[] = [];
  private visible: { from: number; to: number } | null = null;
  private onRange = (r: LogicalRange | null) => {
    const next = r ? { from: Math.max(0, Math.floor(r.from)), to: Math.ceil(r.to) + 1 } : null;
    if (next?.from === this.visible?.from && next?.to === this.visible?.to) return;
    this.visible = next;
    if (this.settings().period === "visible") this.refresh(true);
  };

  constructor(context: StudyContext) {
    super(context, "bottom");
  }

  private settings() {
    return useStudySettings.getState().settings.profile;
  }

  protected onAttached(): void {
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(this.onRange);
    this.onRange(this.chart.timeScale().getVisibleLogicalRange());
  }
  protected onDetached(): void {
    this.chart.timeScale().unsubscribeVisibleLogicalRangeChange(this.onRange);
  }

  protected studySignature(): string {
    return this.settings().period === "visible" ? `${this.visible?.from}-${this.visible?.to}` : "";
  }

  protected compute(bars: readonly Bar[]): void {
    const s = this.settings();
    const opts = { rows: s.rows, valueArea: s.valueArea, mode: s.mode };
    let segs: Segment[];
    if (s.period === "visible") {
      const from = Math.min(bars.length, this.visible?.from ?? 0);
      const to = Math.min(bars.length, this.visible?.to ?? bars.length);
      segs = to > from ? [{ key: "visible", from, to }] : [];
    } else if (s.period === "session") {
      segs = sessionBoxes(bars, undefined, this.context.barSeconds).map((b) => ({
        key: `${b.session.id}:${b.from}`,
        from: b.from,
        to: b.to,
      }));
    } else {
      // A daily profile on a daily chart is one bar; step up to weekly there.
      const period = s.period === "day" && this.context.barSeconds >= 86400 ? "week" : s.period;
      const start = dayStartFor(this.context.symbolCategory);
      segs = segmentBy(bars, (b) => (period === "week" ? weekKey(b.time, start) : dayKey(b.time, start)));
    }
    this.items = segs
      .slice(-MAX_PROFILES)
      .map((seg) => ({ seg, profile: computeProfile(bars, seg.from, seg.to, opts) }))
      .filter((it): it is Item => it.profile != null);
  }

  protected draw(d: DrawContext): void {
    const s = d.settings.profile;
    const { ctx } = d;
    const accent = d.isDark ? "96,165,250" : "37,99,235";
    const grey = d.isDark ? "148,163,184" : "100,116,139";
    const pocColor = "#f59e0b";

    this.items.forEach((it, idx) => {
      const { seg, profile: p } = it;
      let x0: number;
      let x1: number;
      let maxW: number;
      let fromRight = false;
      if (s.period === "visible") {
        x1 = d.width;
        x0 = 0;
        maxW = d.width * 0.25;
        fromRight = true;
      } else {
        const a = d.x(seg.from);
        const b = d.x(seg.to - 1);
        if (a == null || b == null) return;
        x0 = a - d.barSpacing / 2;
        x1 = b + d.barSpacing / 2;
        if (x1 < 0 || x0 > d.width) return;
        maxW = Math.max(8, (x1 - x0) * 0.3);
      }
      const maxV = p.rows[p.pocIndex]?.value || 1;

      p.rows.forEach((r, i) => {
        const yt = d.y(r.high);
        const yb = d.y(r.low);
        if (yt == null || yb == null) return;
        const w = (r.value / maxV) * maxW;
        const inVa = i >= p.vaFrom && i <= p.vaTo;
        ctx.fillStyle =
          i === p.pocIndex ? "rgba(245,158,11,0.55)" : `rgba(${inVa ? accent : grey},${inVa ? 0.32 : 0.18})`;
        const h = Math.max(1, yb - yt - 1);
        ctx.fillRect(fromRight ? x1 - w : x0, yt, w, h);
      });

      const line = (price: number, color: string, dash: number[], label?: string) => {
        const y = d.y(price);
        if (y == null) return;
        ctx.strokeStyle = color;
        ctx.setLineDash(dash);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.max(0, x0), y);
        ctx.lineTo(Math.min(d.width, x1), y);
        ctx.stroke();
        ctx.setLineDash([]);
        if (label) drawTag(ctx, label, Math.min(d.width, x1) - 2, y, color, d.isDark);
      };
      const isLast = idx === this.items.length - 1;
      line(p.poc, pocColor, [], isLast ? "POC" : undefined);
      line(p.vah, `rgba(${accent},0.9)`, [4, 3], isLast ? "VAH" : undefined);
      line(p.val, `rgba(${accent},0.9)`, [4, 3], isLast ? "VAL" : undefined);

      // Yesterday's (last period's) value area as a zone over today.
      const prev = this.items[idx - 1];
      if (s.showPrevious && s.period !== "visible" && prev) {
        const yh = d.y(prev.profile.vah);
        const yl = d.y(prev.profile.val);
        if (yh != null && yl != null) {
          ctx.fillStyle = `rgba(${grey},0.07)`;
          ctx.fillRect(Math.max(0, x0), yh, Math.min(d.width, x1) - Math.max(0, x0), yl - yh);
        }
        const pc = d.isDark ? "rgba(203,213,225,0.7)" : "rgba(71,85,105,0.8)";
        line(prev.profile.vah, pc, [2, 4], isLast ? "pVAH" : undefined);
        line(prev.profile.poc, "rgba(245,158,11,0.6)", [2, 4], isLast ? "pPOC" : undefined);
        line(prev.profile.val, pc, [2, 4], isLast ? "pVAL" : undefined);
      }
    });
  }
}
