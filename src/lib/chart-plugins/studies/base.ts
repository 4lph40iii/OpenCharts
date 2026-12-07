import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type {
  DataChangedScope,
  HistogramData,
  ISeriesApi,
  ISeriesPrimitivePaneRenderer,
  ISeriesPrimitivePaneView,
  SeriesAttachedParameter,
  SeriesPrimitivePaneViewZOrder,
  Time,
} from "lightweight-charts";
import type { Bar } from "../../studies/bars.ts";
import { useStudySettings, type StudySettings } from "../../studies/settings.ts";
import { PluginBase } from "../plugin-base.ts";
import { fireAlert } from "../../../services/alerts/notify.ts";

/** What a study needs from the chart it sits on. */
export interface StudyContext {
  isDark: boolean;
  /** Seconds per bar. */
  barSeconds: number;
  symbolCategory?: string;
  symbol?: string;
  /** The volume histogram, when the chart has one. */
  getVolumeSeries?: () => ISeriesApi<"Histogram"> | null;
  /** Bars of another timeframe for the same symbol (e.g. daily for key levels). */
  loadCandles?: (timeframe: string, limit: number) => Promise<Bar[]>;
}

export interface DrawContext {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  bars: readonly Bar[];
  /** x of bar `i`'s centre, or null when it is off the loaded data. */
  x: (i: number) => number | null;
  y: (price: number) => number | null;
  barSpacing: number;
  isDark: boolean;
  settings: StudySettings;
}

class StudyRenderer implements ISeriesPrimitivePaneRenderer {
  constructor(private readonly study: StudyPrimitive) {}
  draw(target: CanvasRenderingTarget2D): void {
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      this.study.drawWith(context, mediaSize.width, mediaSize.height);
    });
  }
}

class StudyView implements ISeriesPrimitivePaneView {
  constructor(
    private readonly study: StudyPrimitive,
    private readonly z: SeriesPrimitivePaneViewZOrder,
  ) {}
  renderer() {
    return new StudyRenderer(this.study);
  }
  zOrder() {
    return this.z;
  }
}

function tfLabel(sec: number): string {
  if (sec % 604_800 === 0) return `${sec / 604_800}w`;
  if (sec % 86_400 === 0) return `${sec / 86_400}d`;
  if (sec % 3_600 === 0) return `${sec / 3_600}h`;
  if (sec % 60 === 0) return `${sec / 60}m`;
  return `${sec}s`;
}

/**
 * Base for chart studies: reads the candles (and volume) off the series,
 * recomputes when they or the study settings change, and gives subclasses a
 * plain canvas with price/bar → pixel helpers.
 */
export abstract class StudyPrimitive extends PluginBase {
  protected bars: Bar[] = [];
  private readonly views: StudyView[];
  private frame: number | null = null;
  private unsubSettings: (() => void) | null = null;
  private lastSig = "";
  /** Bar time of the newest signal already seen, for signal alerts. */
  private announced: number | null = null;

  constructor(
    protected readonly context: StudyContext,
    z: SeriesPrimitivePaneViewZOrder = "bottom",
  ) {
    super();
    this.views = [new StudyView(this, z)];
  }

  paneViews() {
    return this.views;
  }

  updateAllViews() {}

  attached(p: SeriesAttachedParameter<Time>): void {
    super.attached(p);
    this.unsubSettings = useStudySettings.subscribe(() => this.refresh(true));
    this.onAttached?.();
    this.refresh(true);
  }

  detached(): void {
    this.unsubSettings?.();
    this.unsubSettings = null;
    if (this.frame != null && typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(this.frame);
    this.frame = null;
    this.onDetached?.();
    super.detached();
  }

  protected onAttached?(): void;
  protected onDetached?(): void;

  protected dataUpdated(_scope: DataChangedScope): void {
    this.refresh(false);
  }

  /** Recompute on the next frame (ticks arrive many times a second). */
  protected refresh(force: boolean): void {
    if (force) this.lastSig = "";
    if (this.frame != null) return;
    const run = () => {
      this.frame = null;
      if (!this.hasSeries()) return;
      this.bars = this.readBars();
      const last = this.bars[this.bars.length - 1];
      // Only the developing bar changed? Skip heavy work unless a bar closed.
      const sig = `${this.bars.length}:${last?.time}:${this.studySignature()}`;
      const full = sig !== this.lastSig;
      this.lastSig = sig;
      this.compute(this.bars, full);
      this.requestUpdate();
    };
    if (typeof requestAnimationFrame === "undefined") run();
    else this.frame = requestAnimationFrame(run);
  }

  /**
   * Alert once on a new signal: the first call with data only records the
   * newest signal (so loading the chart does not fire old ones); later, a
   * signal on a newer bar fires an alert when `enabled`.
   */
  protected announce(enabled: boolean, study: string, latest: { index: number; text: string } | undefined): void {
    if (this.bars.length === 0) return;
    const time = latest ? this.bars[latest.index]?.time : undefined;
    if (this.announced === null) {
      this.announced = time ?? 0;
      return;
    }
    if (time == null || time <= this.announced) return;
    this.announced = time;
    // Signals are on closed bars; anything older than the last few is history.
    if (!enabled || latest!.index < this.bars.length - 3) return;
    const sym = this.context.symbol ?? "";
    const tf = tfLabel(this.context.barSeconds);
    fireAlert({
      key: `study:${study}:${sym}:${this.context.barSeconds}:${time}`,
      title: `${study}: ${sym} ${tf}`,
      body: latest!.text,
    });
  }

  private hasSeries(): boolean {
    try {
      return !!this.series;
    } catch {
      return false;
    }
  }

  /** Extra inputs that should force a full recompute (e.g. visible range). */
  protected studySignature(): string {
    return "";
  }

  private readBars(): Bar[] {
    const candles = this.series.data() as Array<{ time: Time; open?: number; high?: number; low?: number; close?: number }>;
    const volSeries = this.context.getVolumeSeries?.();
    const vol = new Map<number, number>();
    if (volSeries) {
      for (const v of volSeries.data() as HistogramData<Time>[]) vol.set(v.time as number, v.value ?? 0);
    }
    const out: Bar[] = [];
    for (const c of candles) {
      if (c.open == null || c.high == null || c.low == null || c.close == null) continue;
      const t = c.time as number;
      out.push({ time: t, open: c.open, high: c.high, low: c.low, close: c.close, volume: vol.get(t) ?? 0 });
    }
    return out;
  }

  /** Called with fresh bars; `full` is false when only the last bar moved. */
  protected abstract compute(bars: readonly Bar[], full: boolean): void;

  protected abstract draw(d: DrawContext): void;

  drawWith(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    if (!this.hasSeries()) return;
    const ts = this.chart.timeScale();
    const bars = this.bars;
    const x = (i: number): number | null => {
      const b = bars[i];
      if (!b) return null;
      const c = ts.timeToCoordinate(b.time as Time);
      return c == null ? null : (c as number);
    };
    const y = (p: number): number | null => {
      const c = this.series.priceToCoordinate(p);
      return c == null ? null : (c as number);
    };
    const spacing = (ts.options().barSpacing as number | undefined) ?? 6;
    ctx.save();
    try {
      this.draw({
        ctx,
        width,
        height,
        bars,
        x,
        y,
        barSpacing: spacing,
        isDark: this.context.isDark,
        settings: useStudySettings.getState().settings,
      });
    } finally {
      ctx.restore();
    }
  }
}

/** Small right-aligned label with a background, for levels. */
export function drawTag(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  isDark: boolean,
  align: "left" | "right" = "right",
): void {
  ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
  const w = ctx.measureText(text).width + 6;
  const left = align === "right" ? x - w : x;
  ctx.fillStyle = isDark ? "rgba(10,12,16,0.75)" : "rgba(255,255,255,0.8)";
  ctx.fillRect(left, y - 7, w, 13);
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + 3, y);
}

export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** A buy (below the bar) or sell (above) marker with a short label. */
export function drawSignal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  side: "buy" | "sell",
  label: string,
  isDark: boolean,
): void {
  const color = side === "buy" ? "#16a34a" : "#dc2626";
  const dir = side === "buy" ? 1 : -1;
  const tip = y + dir * 4;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, tip);
  ctx.lineTo(x - 5, tip + dir * 8);
  ctx.lineTo(x + 5, tip + dir * 8);
  ctx.closePath();
  ctx.fill();
  ctx.font = "bold 9px ui-sans-serif, system-ui, sans-serif";
  const w = ctx.measureText(label).width + 6;
  const ty = tip + dir * 15;
  ctx.fillStyle = color;
  ctx.fillRect(x - w / 2, ty - 6, w, 12);
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(label, x, ty);
  ctx.textAlign = "start";
  void isDark;
}

/** Stroke a series with optional per-point colour, skipping gaps. */
export function strokeSeries(
  d: { ctx: CanvasRenderingContext2D; x: (i: number) => number | null; y: (p: number) => number | null },
  values: readonly number[],
  color: string | ((i: number) => string),
  opts: { width?: number; dash?: number[]; from?: number } = {},
): void {
  const { ctx } = d;
  ctx.lineWidth = opts.width ?? 1.5;
  ctx.setLineDash(opts.dash ?? []);
  let prev: { x: number; y: number; c: string } | null = null;
  for (let i = opts.from ?? 0; i < values.length; i++) {
    const v = values[i]!;
    const x = d.x(i);
    const y = Number.isFinite(v) ? d.y(v) : null;
    if (x == null || y == null) {
      prev = null;
      continue;
    }
    const c = typeof color === "string" ? color : color(i);
    if (prev) {
      ctx.strokeStyle = c;
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    prev = { x, y, c };
  }
  ctx.setLineDash([]);
}
