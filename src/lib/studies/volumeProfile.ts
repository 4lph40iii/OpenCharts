import { type Bar, highLow } from "./bars.ts";

/**
 * Volume profile: how much traded at each price over a span of bars.
 *
 * Each bar's volume is spread evenly over the rows its high–low range covers.
 * "tpo" mode counts time at price instead (each bar adds 1 to every row it
 * touches): a market profile, and the fallback for feeds without volume.
 */

export type ProfileMode = "volume" | "tpo";

export interface ProfileRow {
  low: number;
  high: number;
  value: number;
}

export interface Profile {
  rows: ProfileRow[];
  total: number;
  /** Price of the busiest row's middle. */
  poc: number;
  pocIndex: number;
  vah: number;
  val: number;
  /** Row indexes inside the value area, inclusive. */
  vaFrom: number;
  vaTo: number;
  high: number;
  low: number;
}

export interface ProfileOptions {
  rows?: number;
  /** Share of the total the value area holds, 0–1. Default 0.7. */
  valueArea?: number;
  mode?: ProfileMode;
}

export function computeProfile(bars: readonly Bar[], from = 0, to = bars.length, opts: ProfileOptions = {}): Profile | null {
  if (to - from <= 0) return null;
  const { high, low } = highLow(bars, from, to);
  if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
  const n = Math.max(1, Math.floor(opts.rows ?? 30));
  const span = high - low;
  const step = span > 0 ? span / n : 1;
  const rows: ProfileRow[] = Array.from({ length: span > 0 ? n : 1 }, (_, i) => ({
    low: low + i * step,
    high: low + (i + 1) * step,
    value: 0,
  }));
  let mode = opts.mode ?? "volume";
  if (mode === "volume") {
    let any = false;
    for (let i = from; i < to; i++) if (bars[i]!.volume > 0) any = true;
    if (!any) mode = "tpo";
  }

  for (let i = from; i < to; i++) {
    const b = bars[i]!;
    const lo = span > 0 ? Math.min(rows.length - 1, Math.max(0, Math.floor((b.low - low) / step))) : 0;
    const hi = span > 0 ? Math.min(rows.length - 1, Math.max(0, Math.floor((b.high - low) / step - 1e-9))) : 0;
    const count = Math.max(1, hi - lo + 1);
    const add = mode === "tpo" ? 1 : b.volume / count;
    for (let r = lo; r <= Math.max(lo, hi); r++) rows[r]!.value += add;
  }

  let pocIndex = 0;
  let total = 0;
  rows.forEach((r, i) => {
    total += r.value;
    if (r.value > rows[pocIndex]!.value) pocIndex = i;
  });

  // Value area: grow from the POC towards the busier neighbour.
  const target = total * Math.min(1, Math.max(0, opts.valueArea ?? 0.7));
  let vaFrom = pocIndex;
  let vaTo = pocIndex;
  let inVa = rows[pocIndex]!.value;
  while (inVa < target && (vaFrom > 0 || vaTo < rows.length - 1)) {
    const up = vaTo < rows.length - 1 ? rows[vaTo + 1]!.value : -1;
    const down = vaFrom > 0 ? rows[vaFrom - 1]!.value : -1;
    if (up >= down) {
      vaTo += 1;
      inVa += up;
    } else {
      vaFrom -= 1;
      inVa += down;
    }
  }

  const poc = (rows[pocIndex]!.low + rows[pocIndex]!.high) / 2;
  return {
    rows,
    total,
    poc,
    pocIndex,
    vah: rows[vaTo]!.high,
    val: rows[vaFrom]!.low,
    vaFrom,
    vaTo,
    high,
    low,
  };
}

/**
 * High- and low-volume nodes: rows that are local peaks / troughs, ignoring
 * small wiggles (must differ from neighbours by `minRatio` of the POC).
 */
export function volumeNodes(p: Profile, minRatio = 0.1): { hvn: number[]; lvn: number[] } {
  const maxV = p.rows[p.pocIndex]?.value ?? 0;
  const hvn: number[] = [];
  const lvn: number[] = [];
  for (let i = 1; i < p.rows.length - 1; i++) {
    const v = p.rows[i]!.value;
    const a = p.rows[i - 1]!.value;
    const b = p.rows[i + 1]!.value;
    const mid = (p.rows[i]!.low + p.rows[i]!.high) / 2;
    if (i !== p.pocIndex && v > a && v > b && v - Math.max(a, b) > maxV * minRatio) hvn.push(mid);
    if (v < a && v < b && Math.min(a, b) - v > maxV * minRatio) lvn.push(mid);
  }
  return { hvn, lvn };
}
