/**
 * Order-flow maths on a stream of trade prints: footprint cells (volume at
 * each price, split by aggressor side), bar delta, cumulative volume delta,
 * and candles of a few seconds built from the prints themselves.
 *
 * Sides come from the venue when it reports them (Hyperliquid) or from the
 * tick rule when it does not (MT5 forex/CFDs): a print above the previous
 * price counts as buying, below as selling, unchanged keeps the last side.
 * The tick rule is an estimate and the tools label it as such.
 */

import type { TradePrint } from "../adapter/types.ts";

export type { TradePrint };

/** Side of a print from the tick rule. */
export function tickRuleSide(
  prevPrice: number | null,
  price: number,
  prevSide: "buy" | "sell" | null,
): "buy" | "sell" {
  if (prevPrice == null || price === prevPrice) return prevSide ?? "buy";
  return price > prevPrice ? "buy" : "sell";
}

/** Price row a print falls into, for a row height of `step`. */
export function bucketOf(price: number, step: number): number {
  if (!(step > 0)) return price;
  const v = Math.round(price / step) * step;
  // Trim float noise so equal rows share a key.
  return Number(v.toFixed(10));
}

/** A row height that gives about `rows` rows over `range`, rounded to 1/2/2.5/5 × 10^n, never below `tick`. */
export function niceStep(range: number, rows: number, tick = 0): number {
  if (!(range > 0) || !(rows > 0)) return tick || 1;
  const raw = range / rows;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  const nice = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
  return Math.max(nice * p, tick || 0);
}

export interface FootprintRow {
  price: number;
  buy: number;
  sell: number;
}

export interface FootprintBar {
  /** Bar open, unix seconds. */
  time: number;
  rows: FootprintRow[];
  buy: number;
  sell: number;
  /** buy − sell. */
  delta: number;
  /** Row with the most volume (point of control). */
  poc: number | null;
}

/** Footprint for each bar (bar open times in seconds, sorted) from the prints. */
export function footprint(
  prints: readonly TradePrint[],
  barTimes: readonly number[],
  barSec: number,
  step: number,
): Map<number, FootprintBar> {
  const out = new Map<number, FootprintBar>();
  if (barTimes.length === 0) return out;
  const first = barTimes[0]!;
  const last = barTimes[barTimes.length - 1]! + barSec;
  const cells = new Map<number, Map<number, FootprintRow>>();
  for (const p of prints) {
    const t = p.time / 1000;
    if (t < first || t >= last) continue;
    const bar = Math.floor(t / barSec) * barSec;
    let rows = cells.get(bar);
    if (!rows) cells.set(bar, (rows = new Map()));
    const key = bucketOf(p.price, step);
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { price: key, buy: 0, sell: 0 }));
    row[p.side] += p.size;
  }
  for (const [time, rows] of cells) {
    const list = [...rows.values()].sort((a, b) => b.price - a.price);
    let buy = 0;
    let sell = 0;
    let poc: FootprintRow | null = null;
    for (const r of list) {
      buy += r.buy;
      sell += r.sell;
      if (!poc || r.buy + r.sell > poc.buy + poc.sell) poc = r;
    }
    out.set(time, { time, rows: list, buy, sell, delta: buy - sell, poc: poc?.price ?? null });
  }
  return out;
}

/**
 * Diagonal imbalance, as footprint readers use it: buying at a price against
 * selling one row lower (and selling against buying one row higher) at
 * `ratio` or more.
 */
export function imbalances(rows: readonly FootprintRow[], ratio = 3): { buy: Set<number>; sell: Set<number> } {
  const buy = new Set<number>();
  const sell = new Set<number>();
  // rows are high → low
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const below = rows[i + 1];
    const above = rows[i - 1];
    if (below && r.buy > 0 && r.buy >= ratio * Math.max(below.sell, 1e-12)) buy.add(r.price);
    if (above && r.sell > 0 && r.sell >= ratio * Math.max(above.buy, 1e-12)) sell.add(r.price);
  }
  return { buy, sell };
}

/** Cumulative delta at the close of each bar (null before the first print). */
export function cumulativeDelta(
  prints: readonly TradePrint[],
  barTimes: readonly number[],
  barSec: number,
): (number | null)[] {
  const perBar = new Map<number, number>();
  for (const p of prints) {
    const bar = Math.floor(p.time / 1000 / barSec) * barSec;
    perBar.set(bar, (perBar.get(bar) ?? 0) + (p.side === "buy" ? p.size : -p.size));
  }
  let sum = 0;
  let started = false;
  return barTimes.map((t) => {
    const d = perBar.get(t);
    if (d != null) {
      started = true;
      sum += d;
    }
    return started ? sum : null;
  });
}

export interface SecondCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Candles of `sec` seconds from prints (oldest first). */
export function candlesFromPrints(prints: readonly TradePrint[], sec: number): SecondCandle[] {
  const out: SecondCandle[] = [];
  let cur: SecondCandle | null = null;
  for (const p of prints) {
    const t = Math.floor(p.time / 1000 / sec) * sec;
    if (!cur || t !== cur.time) {
      if (cur && t < cur.time) continue; // out of order
      cur = { time: t, open: p.price, high: p.price, low: p.price, close: p.price, volume: p.size };
      out.push(cur);
    } else {
      cur.high = Math.max(cur.high, p.price);
      cur.low = Math.min(cur.low, p.price);
      cur.close = p.price;
      cur.volume += p.size;
    }
  }
  return out;
}

/** Notional above which a print counts as "big": a multiple of the median print, or a fixed floor. */
export function bigTradeThreshold(prints: readonly TradePrint[], multiple = 10): number {
  if (prints.length < 20) return Infinity;
  const sizes = prints.slice(-2000).map((p) => p.size).sort((a, b) => a - b);
  return sizes[Math.floor(sizes.length / 2)]! * multiple;
}
