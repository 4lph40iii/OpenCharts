import type { Bar } from "./bars.ts";

/**
 * Indicator and signal maths for the chart studies. Arrays line up with the
 * input bars; NaN where there is not enough history yet.
 */

export function emaOf(values: readonly number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  const k = 2 / (period + 1);
  let prev = NaN;
  let seed = 0;
  let n = 0;
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    if (Number.isNaN(prev)) {
      seed += v;
      n += 1;
      if (n === period) {
        prev = seed / period;
        out[i] = prev;
      }
      return;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  });
  return out;
}

export function smaOf(values: readonly number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  let n = 0;
  const q: number[] = [];
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    q.push(v);
    sum += v;
    n += 1;
    if (q.length > period) sum -= q.shift()!;
    if (n >= period) out[i] = sum / period;
  });
  return out;
}

/** Wilder's average true range. */
export function atrOf(bars: readonly Bar[], period = 14): number[] {
  const out = new Array<number>(bars.length).fill(NaN);
  let prev = NaN;
  let sum = 0;
  bars.forEach((b, i) => {
    const pc = i > 0 ? bars[i - 1]!.close : b.close;
    const tr = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    if (i < period) {
      sum += tr;
      if (i === period - 1) {
        prev = sum / period;
        out[i] = prev;
      }
      return;
    }
    prev = (prev * (period - 1) + tr) / period;
    out[i] = prev;
  });
  return out;
}

export function rsiOf(bars: readonly Bar[], period = 14): number[] {
  const out = new Array<number>(bars.length).fill(NaN);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < bars.length; i++) {
    const ch = bars[i]!.close - bars[i - 1]!.close;
    const g = Math.max(0, ch);
    const l = Math.max(0, -ch);
    if (i <= period) {
      gain += g;
      loss += l;
      if (i === period) {
        gain /= period;
        loss /= period;
        out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      }
      continue;
    }
    gain = (gain * (period - 1) + g) / period;
    loss = (loss * (period - 1) + l) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export interface Signal {
  index: number;
  side: "buy" | "sell";
  price: number;
  /** Suggested stop for the setup, when the study has one. */
  stop?: number;
  note?: string;
}

// ── Supertrend + EMA rejection ─────────────────────────────

export interface SupertrendResult {
  line: number[];
  /** 1 = up (price above), -1 = down. */
  dir: number[];
}

export function supertrend(bars: readonly Bar[], period = 10, mult = 3): SupertrendResult {
  const atr = atrOf(bars, period);
  const line = new Array<number>(bars.length).fill(NaN);
  const dir = new Array<number>(bars.length).fill(0);
  let upper = NaN;
  let lower = NaN;
  let d = 1;
  bars.forEach((b, i) => {
    const a = atr[i]!;
    if (!Number.isFinite(a)) return;
    const hl2 = (b.high + b.low) / 2;
    const bu = hl2 + mult * a;
    const bl = hl2 - mult * a;
    const pc = i > 0 ? bars[i - 1]!.close : b.close;
    upper = Number.isNaN(upper) || bu < upper || pc > upper ? bu : upper;
    lower = Number.isNaN(lower) || bl > lower || pc < lower ? bl : lower;
    if (d === 1 && b.close < lower) d = -1;
    else if (d === -1 && b.close > upper) d = 1;
    dir[i] = d;
    line[i] = d === 1 ? lower : upper;
  });
  return { line, dir };
}

/**
 * Supertrend picks the side; a signal prints when a candle pokes through the
 * EMA against that side and closes back on the trend side of it.
 */
export function emaRejections(
  bars: readonly Bar[],
  opts: { emaPeriod?: number; stPeriod?: number; stMult?: number } = {},
): { ema: number[]; st: SupertrendResult; signals: Signal[] } {
  const ema = emaOf(
    bars.map((b) => b.close),
    opts.emaPeriod ?? 21,
  );
  const st = supertrend(bars, opts.stPeriod ?? 10, opts.stMult ?? 3);
  const signals: Signal[] = [];
  let lastSide: Signal["side"] | null = null;
  let lastIdx = -Infinity;
  bars.forEach((b, i) => {
    const e = ema[i]!;
    const d = st.dir[i]!;
    if (!Number.isFinite(e) || d === 0) return;
    const bullish = b.close > b.open;
    const bearish = b.close < b.open;
    let side: Signal["side"] | null = null;
    if (d === 1 && b.low <= e && b.close > e && bullish) side = "buy";
    if (d === -1 && b.high >= e && b.close < e && bearish) side = "sell";
    if (!side) return;
    // One print per touch: skip repeats on the next couple of bars.
    if (side === lastSide && i - lastIdx < 3) return;
    lastSide = side;
    lastIdx = i;
    signals.push({ index: i, side, price: side === "buy" ? b.low : b.high, stop: st.line[i] });
  });
  return { ema, st, signals };
}

// ── Range filter ───────────────────────────────────────────

export interface RangeFilterResult {
  filter: number[];
  upper: number[];
  lower: number[];
  dir: number[];
  signals: Signal[];
}

/**
 * A filter line that moves only when price closes beyond it by more than a
 * smoothed average range, so wicks do not flip it. Signals print on a close
 * that turns it, and are skipped when price has already run more than
 * `maxRunAtr` ATRs from the filter (the move is gone). Stops sit on the band edge.
 */
export function rangeFilter(
  bars: readonly Bar[],
  opts: { period?: number; mult?: number; maxRunAtr?: number } = {},
): RangeFilterResult {
  const period = opts.period ?? 50;
  const mult = opts.mult ?? 2.5;
  const maxRun = opts.maxRunAtr ?? 1.5;
  const closes = bars.map((b) => b.close);
  const absCh = closes.map((c, i) => (i === 0 ? NaN : Math.abs(c - closes[i - 1]!)));
  const avg = emaOf(absCh, period);
  const smooth = emaOf(avg, period * 2 - 1).map((v) => v * mult);
  const atr = atrOf(bars, 14);
  const n = bars.length;
  const filter = new Array<number>(n).fill(NaN);
  const upper = new Array<number>(n).fill(NaN);
  const lower = new Array<number>(n).fill(NaN);
  const dir = new Array<number>(n).fill(0);
  const signals: Signal[] = [];
  let f = NaN;
  let d = 0;
  for (let i = 0; i < n; i++) {
    const r = smooth[i]!;
    const c = closes[i]!;
    if (!Number.isFinite(r)) continue;
    if (Number.isNaN(f)) f = c;
    const prevF = f;
    if (c - r > f) f = c - r;
    else if (c + r < f) f = c + r;
    const prevD = d;
    if (f > prevF) d = 1;
    else if (f < prevF) d = -1;
    filter[i] = f;
    upper[i] = f + r;
    lower[i] = f - r;
    dir[i] = d;
    if (prevD !== 0 && d !== prevD) {
      const run = Math.abs(c - f);
      const a = atr[i]!;
      if (Number.isFinite(a) && run > maxRun * a) continue;
      signals.push({
        index: i,
        side: d === 1 ? "buy" : "sell",
        price: c,
        stop: d === 1 ? lower[i] : upper[i],
      });
    }
  }
  return { filter, upper, lower, dir, signals };
}

// ── Pivots and RSI divergence ──────────────────────────────

/** Indexes of swing highs/lows: the extreme of `left` bars before and `right` after. */
export function pivots(values: readonly number[], left: number, right: number, kind: "high" | "low"): number[] {
  const out: number[] = [];
  for (let i = left; i < values.length - right; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    let ok = true;
    for (let j = i - left; j <= i + right && ok; j++) {
      if (j === i) continue;
      const w = values[j]!;
      if (kind === "high" ? w > v || (j < i && w === v) : w < v || (j < i && w === v)) ok = false;
    }
    if (ok) out.push(i);
  }
  return out;
}

export interface Divergence {
  kind: "bull" | "bear";
  from: number;
  to: number;
  priceFrom: number;
  priceTo: number;
}

/**
 * Regular divergences: price makes a lower low while RSI makes a higher low
 * (bullish), or a higher high with a lower RSI high (bearish).
 */
export function rsiDivergences(
  bars: readonly Bar[],
  rsi: readonly number[],
  opts: { left?: number; right?: number; maxGap?: number } = {},
): Divergence[] {
  const left = opts.left ?? 5;
  const right = opts.right ?? 3;
  const maxGap = opts.maxGap ?? 60;
  const out: Divergence[] = [];
  const lows = pivots(
    bars.map((b) => b.low),
    left,
    right,
    "low",
  ).filter((i) => Number.isFinite(rsi[i]!));
  const highs = pivots(
    bars.map((b) => b.high),
    left,
    right,
    "high",
  ).filter((i) => Number.isFinite(rsi[i]!));
  for (let k = 1; k < lows.length; k++) {
    const a = lows[k - 1]!;
    const b = lows[k]!;
    if (b - a > maxGap) continue;
    if (bars[b]!.low < bars[a]!.low && rsi[b]! > rsi[a]!)
      out.push({ kind: "bull", from: a, to: b, priceFrom: bars[a]!.low, priceTo: bars[b]!.low });
  }
  for (let k = 1; k < highs.length; k++) {
    const a = highs[k - 1]!;
    const b = highs[k]!;
    if (b - a > maxGap) continue;
    if (bars[b]!.high > bars[a]!.high && rsi[b]! < rsi[a]!)
      out.push({ kind: "bear", from: a, to: b, priceFrom: bars[a]!.high, priceTo: bars[b]!.high });
  }
  return out.sort((x, y) => x.to - y.to);
}

/**
 * Support and resistance on the RSI itself: RSI swing highs and lows,
 * clustered within `tolerance` points, strongest (most touches) first.
 */
export function rsiLevels(rsi: readonly number[], opts: { left?: number; tolerance?: number; max?: number } = {}): number[] {
  const left = opts.left ?? 5;
  const tol = opts.tolerance ?? 2;
  const pts = [...pivots(rsi, left, left, "high"), ...pivots(rsi, left, left, "low")].map((i) => rsi[i]!);
  const clusters: Array<{ sum: number; n: number }> = [];
  for (const v of pts.sort((a, b) => a - b)) {
    const c = clusters[clusters.length - 1];
    if (c && Math.abs(c.sum / c.n - v) <= tol) {
      c.sum += v;
      c.n += 1;
    } else clusters.push({ sum: v, n: 1 });
  }
  return clusters
    .filter((c) => c.n >= 2)
    .sort((a, b) => b.n - a.n)
    .slice(0, opts.max ?? 4)
    .map((c) => Math.round((c.sum / c.n) * 10) / 10);
}

// ── Anchored VWAP ──────────────────────────────────────────

export interface AnchoredVwap {
  vwap: number[];
  /** Standard-deviation bands, keyed by multiplier. */
  bands: Record<number, { upper: number[]; lower: number[] }>;
}

export function anchoredVwap(bars: readonly Bar[], anchor: number, mults: readonly number[] = [1, 2]): AnchoredVwap {
  const n = bars.length;
  const vwap = new Array<number>(n).fill(NaN);
  const bands: AnchoredVwap["bands"] = {};
  for (const m of mults) bands[m] = { upper: new Array<number>(n).fill(NaN), lower: new Array<number>(n).fill(NaN) };
  let pv = 0;
  let v = 0;
  let p2v = 0;
  const anyVolume = bars.some((b, i) => i >= anchor && b.volume > 0);
  for (let i = Math.max(0, anchor); i < n; i++) {
    const b = bars[i]!;
    const tp = (b.high + b.low + b.close) / 3;
    const w = anyVolume ? b.volume : 1;
    pv += tp * w;
    v += w;
    p2v += tp * tp * w;
    if (v <= 0) continue;
    const mean = pv / v;
    const sd = Math.sqrt(Math.max(0, p2v / v - mean * mean));
    vwap[i] = mean;
    for (const m of mults) {
      bands[m]!.upper[i] = mean + m * sd;
      bands[m]!.lower[i] = mean - m * sd;
    }
  }
  return { vwap, bands };
}
