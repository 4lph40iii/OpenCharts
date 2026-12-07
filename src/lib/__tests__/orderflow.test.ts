import { describe, expect, it } from "vitest";
import {
  bigTradeThreshold,
  bucketOf,
  candlesFromPrints,
  cumulativeDelta,
  footprint,
  imbalances,
  niceStep,
  tickRuleSide,
  type TradePrint,
} from "../orderflow.ts";
import { parseHlTrades } from "../../hyperliquid/marketData.ts";

const p = (sec: number, price: number, size: number, side: "buy" | "sell"): TradePrint => ({ time: sec * 1000, price, size, side });

describe("tick rule", () => {
  it("up-tick buys, down-tick sells, unchanged keeps the side", () => {
    expect(tickRuleSide(null, 10, null)).toBe("buy");
    expect(tickRuleSide(10, 11, "sell")).toBe("buy");
    expect(tickRuleSide(11, 10.5, "buy")).toBe("sell");
    expect(tickRuleSide(10.5, 10.5, "sell")).toBe("sell");
  });
});

describe("rows", () => {
  it("buckets prices and picks round row sizes", () => {
    expect(bucketOf(100.26, 0.5)).toBe(100.5);
    expect(bucketOf(100.24, 0.5)).toBe(100);
    expect(bucketOf(1.08534, 0.0001)).toBe(1.0853);
    expect(niceStep(37, 10)).toBe(5);
    expect(niceStep(0.0023, 10)).toBe(0.00025);
    expect(niceStep(10, 10, 2)).toBe(2);
  });
});

describe("footprint", () => {
  const prints = [
    p(0, 100, 2, "buy"),
    p(10, 100, 1, "sell"),
    p(20, 101, 5, "buy"),
    p(61, 101, 3, "sell"),
    p(200, 99, 9, "buy"), // outside the bars
  ];
  it("splits volume by price and side per bar, with delta and POC", () => {
    const fp = footprint(prints, [0, 60], 60, 1);
    const b0 = fp.get(0)!;
    expect(b0.rows).toEqual([
      { price: 101, buy: 5, sell: 0 },
      { price: 100, buy: 2, sell: 1 },
    ]);
    expect(b0.delta).toBe(6);
    expect(b0.poc).toBe(101);
    expect(fp.get(60)!.delta).toBe(-3);
    expect(fp.has(180)).toBe(false);
  });
  it("finds diagonal imbalances", () => {
    const rows = [
      { price: 102, buy: 30, sell: 1 },
      { price: 101, buy: 2, sell: 5 },
      { price: 100, buy: 1, sell: 40 },
    ];
    const imb = imbalances(rows, 3);
    expect([...imb.buy]).toEqual([102]); // 30 vs 5 sold one row lower
    expect([...imb.sell]).toEqual([100]); // 40 vs 2 bought one row higher
  });
  it("accumulates delta across bars and waits for the first print", () => {
    expect(cumulativeDelta(prints, [-60, 0, 60, 120], 60)).toEqual([null, 6, 3, 3]);
  });
});

describe("seconds candles and big trades", () => {
  it("builds OHLCV from prints", () => {
    const c = candlesFromPrints([p(0, 10, 1, "buy"), p(2, 12, 1, "buy"), p(4, 9, 2, "sell"), p(5, 11, 1, "buy")], 5);
    expect(c).toEqual([
      { time: 0, open: 10, high: 12, low: 9, close: 9, volume: 4 },
      { time: 5, open: 11, high: 11, low: 11, close: 11, volume: 1 },
    ]);
  });
  it("calls a print big at 10× the median, and needs enough prints first", () => {
    expect(bigTradeThreshold([p(0, 1, 1, "buy")])).toBe(Infinity);
    const many = Array.from({ length: 50 }, (_, i) => p(i, 1, i % 2 ? 2 : 1, "buy"));
    expect(bigTradeThreshold(many)).toBe(20);
  });
});

describe("Hyperliquid trades", () => {
  it("maps B to buy and A to sell, for the asked coin only", () => {
    const out = parseHlTrades(
      [
        { coin: "BTC", side: "B", px: "60000", sz: "0.5", time: 1 },
        { coin: "BTC", side: "A", px: "59990", sz: "1", time: 2 },
        { coin: "ETH", side: "B", px: "3000", sz: "1", time: 3 },
        { coin: "BTC", side: "X", px: "1", sz: "1", time: 4 },
      ],
      "BTC",
    );
    expect(out).toEqual([
      { time: 1, price: 60000, size: 0.5, side: "buy" },
      { time: 2, price: 59990, size: 1, side: "sell" },
    ]);
    expect(parseHlTrades({}, "BTC")).toEqual([]);
  });
});
