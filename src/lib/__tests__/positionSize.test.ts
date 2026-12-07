import { describe, expect, it } from "vitest";
import { floorSignificant, positionSize } from "../positionSize.ts";

describe("positionSize", () => {
  it("sizes a long from % risk and a stop price", () => {
    const r = positionSize({ equity: 10_000, riskMode: "percent", risk: 1, entry: 100, stop: 95 })!;
    expect(r.side).toBe("BUY");
    expect(r.riskAmount).toBe(100);
    expect(r.quantity).toBe(20);
    expect(r.notional).toBe(2000);
    expect(r.stopPercent).toBe(5);
    expect(r.leverage).toBeCloseTo(0.2);
  });

  it("sizes a short from a money risk, with contract size and reward", () => {
    const r = positionSize({
      equity: 5000,
      riskMode: "amount",
      risk: 50,
      entry: 2400,
      stop: 2410,
      takeProfit: 2370,
      contractSize: 1,
      maxLeverage: 20,
    })!;
    expect(r.side).toBe("SELL");
    expect(r.quantity).toBe(5);
    expect(r.rr).toBe(3);
    expect(r.rewardAmount).toBe(150);
    expect(r.margin).toBe(600);
  });

  it("never rounds risk above the budget", () => {
    const r = positionSize({ equity: 1000, riskMode: "percent", risk: 1, entry: 1.0857, stop: 1.0843 })!;
    expect(r.quantity * r.stopDistance).toBeLessThanOrEqual(10 + 1e-9);
    expect(r.quantity).toBeGreaterThan(7000);
  });

  it("ignores a take-profit on the wrong side", () => {
    const r = positionSize({ equity: 1000, riskMode: "amount", risk: 10, entry: 10, stop: 9, takeProfit: 8 })!;
    expect(r.rr).toBeNull();
  });

  it("returns null for unusable inputs", () => {
    expect(positionSize({ equity: 1000, riskMode: "percent", risk: 1, entry: 10, stop: 10 })).toBeNull();
    expect(positionSize({ equity: 1000, riskMode: "percent", risk: 0, entry: 10, stop: 9 })).toBeNull();
    expect(positionSize({ equity: 1000, riskMode: "percent", risk: 1, entry: NaN, stop: 9 })).toBeNull();
  });
});

describe("floorSignificant", () => {
  it("rounds down to four significant figures", () => {
    expect(floorSignificant(7142.857)).toBe(7142);
    expect(floorSignificant(0.0123456)).toBe(0.01234);
    expect(floorSignificant(0.3)).toBe(0.3);
    expect(floorSignificant(0)).toBe(0);
  });
});
