import { describe, expect, it } from "vitest";
import type { JournalEntry } from "../../api/journal.ts";
import { computeStats, filterEntries, journalToCsv, rMultiple } from "../stats.ts";

let n = 0;
function trade(pnl: number | null, extra: Partial<JournalEntry> = {}): JournalEntry {
  n += 1;
  return {
    id: `t${n}`,
    accountId: "a",
    symbolName: "BTC",
    side: "BUY",
    pnl,
    tags: [],
    notes: "",
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
    ...extra,
  };
}

describe("computeStats", () => {
  it("is all zeros with no trades", () => {
    const s = computeStats([]);
    expect(s.trades).toBe(0);
    expect(s.winRate).toBe(0);
    expect(s.profitFactor).toBeNull();
    expect(s.avgR).toBeNull();
  });

  it("ignores manual notes without a P&L", () => {
    expect(computeStats([trade(null), trade(10)]).trades).toBe(1);
  });

  it("computes win rate, profit factor, averages, streaks and drawdown", () => {
    const s = computeStats([trade(100), trade(50), trade(-30), trade(-20), trade(-10), trade(40)]);
    expect(s.trades).toBe(6);
    expect(s.wins).toBe(3);
    expect(s.losses).toBe(3);
    expect(s.winRate).toBe(0.5);
    expect(s.totalPnl).toBe(130);
    expect(s.grossProfit).toBe(190);
    expect(s.grossLoss).toBe(60);
    expect(s.profitFactor).toBeCloseTo(190 / 60);
    expect(s.avgWin).toBeCloseTo(63.33, 2);
    expect(s.avgLoss).toBe(20);
    expect(s.expectancy).toBeCloseTo(21.67, 2);
    expect(s.best).toBe(100);
    expect(s.worst).toBe(-30);
    expect(s.maxWinStreak).toBe(2);
    expect(s.maxLossStreak).toBe(3);
    // Peak 150 after two wins, trough 90 after three losses.
    expect(s.maxDrawdown).toBe(60);
  });

  it("reports an infinite profit factor with only wins", () => {
    expect(computeStats([trade(5), trade(7)]).profitFactor).toBe(Infinity);
  });

  it("orders trades by close time, not list order, for streaks", () => {
    const late = trade(-1, { closedAt: "2026-02-01T00:00:00Z" });
    const early = trade(-1, { closedAt: "2026-01-01T00:00:00Z" });
    const mid = trade(5, { closedAt: "2026-01-15T00:00:00Z" });
    expect(computeStats([late, early, mid]).maxLossStreak).toBe(1);
  });

  it("averages R over trades with a stop and holding time over timed trades", () => {
    const withStop = trade(200, {
      entryPrice: 100,
      stopLoss: 90,
      quantity: 10,
      openedAt: "2026-01-01T00:00:00Z",
      closedAt: "2026-01-01T01:00:00Z",
    });
    expect(rMultiple(withStop)).toBe(2);
    const s = computeStats([withStop, trade(-50)]);
    expect(s.avgR).toBe(2);
    expect(s.rTrades).toBe(1);
    expect(s.avgHoldMs).toBe(3_600_000);
  });

  it("breaks P&L down by symbol, best first", () => {
    const s = computeStats([
      trade(10, { symbolName: "xyz:EUR" }),
      trade(-5, { symbolName: "BTC" }),
      trade(20, { symbolName: "xyz:EUR" }),
    ]);
    expect(s.bySymbol.map((x) => [x.symbol, x.trades, x.pnl])).toEqual([
      ["xyz:EUR", 2, 30],
      ["BTC", 1, -5],
    ]);
  });
});

describe("filterEntries", () => {
  const now = Date.parse("2026-03-10T12:00:00Z");
  const old = trade(1, { closedAt: "2026-01-01T00:00:00Z" });
  const recent = trade(1, { closedAt: "2026-03-09T00:00:00Z", symbolName: "xyz:GOLD" });
  it("filters by period", () => {
    expect(filterEntries([old, recent], { period: "7d", now })).toEqual([recent]);
    expect(filterEntries([old, recent], { period: "all", now })).toHaveLength(2);
  });
  it("filters by symbol", () => {
    expect(filterEntries([old, recent], { symbol: "xyz:GOLD", now })).toEqual([recent]);
  });
});

describe("journalToCsv", () => {
  it("writes a header and one row per entry, newest first", () => {
    const csv = journalToCsv([
      trade(10, { closedAt: "2026-01-01T00:00:00Z" }),
      trade(-4, { closedAt: "2026-01-02T00:00:00Z" }),
    ]);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Closed,Opened,Symbol,Side/);
    expect(lines[1]).toContain(",-4,");
  });
  it("quotes commas and quotes, and defuses spreadsheet formulas", () => {
    const csv = journalToCsv([trade(1, { notes: 'said "hi", left', tags: ["=cmd()"] })]);
    expect(csv).toContain('"said ""hi"", left"');
    expect(csv).toContain("'=cmd()");
  });
});
