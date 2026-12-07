import { describe, expect, it } from "vitest";
import { journalInputFromDeal, type Mt5Deal } from "../account.ts";

const deal: Mt5Deal = {
  position: 900,
  symbol: "XAUUSD",
  side: "buy",
  volume: 0.2,
  entryPrice: 2380,
  exitPrice: 2392.5,
  openedAt: "2026-12-06T18:00:00Z",
  closedAt: "2026-12-06T20:00:00Z",
  profit: 250,
  commission: -7,
  swap: -1.234,
  fee: 0,
  net: 241.766,
  reason: "take-profit",
};

describe("MT5 deal → journal", () => {
  it("logs the net result with a stable id per login and position", () => {
    const e = journalInputFromDeal(deal, "acct-1", 51234567);
    expect(e.id).toBe("mt5-51234567-900");
    expect(e.accountId).toBe("acct-1");
    expect(e.side).toBe("BUY");
    expect(e.quantity).toBe(0.2);
    expect(e.pnl).toBe(241.77);
    expect(e.closeReason).toBe("take-profit");
    expect(e.tags).toEqual(["MT5"]);
    expect(e.notes).toContain("commission -7.00");
  });
  it("marks sells and keeps a short note with no costs", () => {
    const e = journalInputFromDeal({ ...deal, side: "sell", commission: 0, swap: 0, net: 250 }, "a", 1);
    expect(e.side).toBe("SELL");
    expect(e.notes).toBe("MT5 #900");
  });
});
