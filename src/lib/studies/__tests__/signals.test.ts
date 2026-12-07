import { describe, expect, it } from "vitest";
import type { Bar } from "../bars.ts";
import {
  anchoredVwap,
  atrOf,
  emaOf,
  emaRejections,
  pivots,
  rangeFilter,
  rsiDivergences,
  rsiLevels,
  rsiOf,
  supertrend,
} from "../signals.ts";

const mk = (closes: number[], spread = 1): Bar[] =>
  closes.map((c, i) => ({
    time: i * 60,
    open: i ? closes[i - 1]! : c,
    high: Math.max(c, i ? closes[i - 1]! : c) + spread,
    low: Math.min(c, i ? closes[i - 1]! : c) - spread,
    close: c,
    volume: 10,
  }));

describe("basic indicators", () => {
  it("seeds the EMA with an SMA", () => {
    const e = emaOf([1, 2, 3, 4], 3);
    expect(e[1]).toBeNaN();
    expect(e[2]).toBe(2);
    expect(e[3]).toBe(3);
  });
  it("computes ATR and RSI in range", () => {
    const bars = mk(Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i / 3) * 5));
    const a = atrOf(bars, 14);
    expect(a[12]).toBeNaN();
    expect(a[20]).toBeGreaterThan(0);
    const r = rsiOf(bars, 14);
    expect(r.filter(Number.isFinite).every((v) => v >= 0 && v <= 100)).toBe(true);
    expect(rsiOf(mk(Array.from({ length: 20 }, (_, i) => i)), 14)[19]).toBe(100);
  });
});

describe("supertrend", () => {
  it("flips down after a sustained fall", () => {
    const up = Array.from({ length: 30 }, (_, i) => 100 + i);
    const down = Array.from({ length: 30 }, (_, i) => 129 - i * 3);
    const st = supertrend(mk([...up, ...down]), 10, 3);
    expect(st.dir[25]).toBe(1);
    expect(st.dir[59]).toBe(-1);
    expect(st.line[25]).toBeLessThan(125);
  });
});

describe("emaRejections", () => {
  it("prints a buy when an uptrend candle wicks through the EMA and closes above", () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 + i * 0.5);
    const bars = mk(closes, 0.2);
    const { ema } = emaRejections(bars, { emaPeriod: 10 });
    const i = 35;
    const e = ema[i]!;
    bars[i] = { ...bars[i]!, open: e + 0.1, low: e - 0.5, close: e + 0.6, high: e + 0.7 };
    const { signals } = emaRejections(bars, { emaPeriod: 10 });
    expect(signals.some((s) => s.index === i && s.side === "buy")).toBe(true);
    expect(signals.every((s) => s.side === "buy")).toBe(true);
  });
});

describe("rangeFilter", () => {
  it("turns with the trend and puts the stop on the band edge", () => {
    const flat = Array.from({ length: 120 }, (_, i) => 100 + Math.sin(i) * 0.2);
    const up = Array.from({ length: 60 }, (_, i) => 100 + i * 0.4);
    const rf = rangeFilter(mk([...flat, ...up], 0.1), { period: 10, mult: 2, maxRunAtr: 99 });
    const buy = rf.signals.find((s) => s.side === "buy" && s.index >= 120);
    expect(buy).toBeDefined();
    expect(buy!.stop).toBeCloseTo(rf.lower[buy!.index]!);
    expect(rf.dir[179]).toBe(1);
  });
  it("skips signals when price already ran far from the filter", () => {
    const flat = Array.from({ length: 120 }, () => 100);
    const jump = [...flat, 140, 141, 142];
    const rf = rangeFilter(mk(jump, 0.1), { period: 10, mult: 2, maxRunAtr: 0.5 });
    expect(rf.signals.filter((s) => s.index >= 120)).toHaveLength(0);
  });
});

describe("pivots, divergences and RSI levels", () => {
  it("finds swing points", () => {
    expect(pivots([1, 3, 1, 0, 2, 5, 2], 1, 1, "high")).toEqual([1, 5]);
    expect(pivots([1, 3, 1, 0, 2, 5, 2], 1, 1, "low")).toEqual([3]);
  });
  it("detects a bullish divergence", () => {
    const bars = mk(Array.from({ length: 30 }, () => 100));
    bars[10] = { ...bars[10]!, low: 90 };
    bars[20] = { ...bars[20]!, low: 88 };
    const rsi = bars.map(() => 50);
    rsi[10] = 25;
    rsi[20] = 32;
    const d = rsiDivergences(bars, rsi, { left: 3, right: 3 });
    expect(d).toEqual([{ kind: "bull", from: 10, to: 20, priceFrom: 90, priceTo: 88 }]);
  });
  it("clusters repeated RSI turning points into levels", () => {
    const rsi = [50, 60, 70, 60, 50, 40, 30, 40, 50, 60, 71, 60, 50, 40, 31, 40, 50];
    const lv = rsiLevels(rsi, { left: 2, tolerance: 2 });
    expect(lv).toEqual(expect.arrayContaining([70.5, 30.5]));
  });
});

describe("anchoredVwap", () => {
  it("starts at the anchor and brackets price with bands", () => {
    const bars = mk([10, 11, 12, 13, 14]);
    const a = anchoredVwap(bars, 2, [1]);
    expect(a.vwap[1]).toBeNaN();
    expect(a.vwap[2]).toBeCloseTo((bars[2]!.high + bars[2]!.low + bars[2]!.close) / 3);
    expect(a.bands[1]!.upper[4]!).toBeGreaterThan(a.vwap[4]!);
    expect(a.bands[1]!.lower[4]!).toBeLessThan(a.vwap[4]!);
  });
});
