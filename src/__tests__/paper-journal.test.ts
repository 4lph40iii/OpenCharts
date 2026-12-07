import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/services/api";
import { __resetBus } from "@/services/demo/bus";
import * as engine from "@/services/demo/engine";
import { startAutoJournal } from "@/services/journal/autoJournal";
import { safeStorage } from "@/lib/safe-storage";

const KEY = "oc:test:paper";

beforeEach(() => {
  engine.__resetForTests();
  __resetBus();
  safeStorage.removeItem("oc_journal_entries");
  safeStorage.removeItem(KEY);
});
afterEach(() => vi.useRealTimers());

function accountId() {
  return engine.getAccount().id;
}

describe("auto journal", () => {
  it("logs a stop-loss close with its risk, reason and P&L", async () => {
    const logged = vi.fn();
    const stop = startAutoJournal(logged);
    engine.mark("BTCUSD", 100);
    engine.placeOrder({
      accountId: accountId(),
      symbol: "BTCUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 2,
      stopLoss: 90,
    });
    engine.mark("BTCUSD", 89);
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
    stop();

    const { entries } = await api.getJournalEntries(accountId());
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      symbolName: "BTCUSD",
      side: "BUY",
      quantity: 2,
      entryPrice: 100,
      exitPrice: 89,
      pnl: -22,
      stopLoss: 90,
      closeReason: "stop-loss",
      auto: true,
    });
  });

  it("logs each partial close once and a manual close as manual", async () => {
    const logged = vi.fn();
    const stop = startAutoJournal(logged);
    engine.mark("ETHUSD", 50);
    engine.placeOrder({ accountId: accountId(), symbol: "ETHUSD", side: "SELL", type: "MARKET", quantity: 4 });
    const id = engine.getPositions()[0]!.id;
    engine.mark("ETHUSD", 40);
    engine.closePosition(id, 1);
    engine.closePosition(id);
    await vi.waitFor(() => expect(logged).toHaveBeenCalledTimes(2));
    stop();
    const { entries } = await api.getJournalEntries(accountId());
    expect(entries.map((e) => [e.quantity, e.pnl, e.closeReason, e.side])).toEqual([
      [3, 30, "manual", "SELL"],
      [1, 10, "manual", "SELL"],
    ]);
  });
});

describe("paper account persistence", () => {
  it("saves after a trade and restores into a fresh engine", async () => {
    vi.useFakeTimers();
    engine.enablePersistence(safeStorage, KEY);
    engine.mark("BTCUSD", 100);
    engine.placeOrder({ accountId: accountId(), symbol: "BTCUSD", side: "BUY", type: "MARKET", quantity: 1, takeProfit: 120 });
    vi.advanceTimersByTime(600);
    const saved = JSON.parse(safeStorage.getItem(KEY)!);
    expect(saved.positions).toHaveLength(1);

    engine.__resetForTests();
    expect(engine.getPositions()).toHaveLength(0);
    engine.enablePersistence(safeStorage, KEY);
    expect(engine.getPositions()).toHaveLength(1);
    expect(engine.getPositions()[0]).toMatchObject({ symbolName: "BTCUSD", takeProfit: 120 });
    expect(engine.getAccount().margin).toBe(1);
  });

  it("ignores a corrupt or foreign snapshot", () => {
    safeStorage.setItem(KEY, "{not json");
    engine.enablePersistence(safeStorage, KEY);
    expect(engine.getAccount().balance).toBe(100_000);
    expect(engine.restore({ v: 99 })).toBe(false);
  });

  it("reset wipes the account to a chosen balance", () => {
    engine.mark("BTCUSD", 100);
    engine.placeOrder({ accountId: accountId(), symbol: "BTCUSD", side: "BUY", type: "MARKET", quantity: 1 });
    engine.resetAccount(5_000);
    expect(engine.getPositions()).toHaveLength(0);
    expect(engine.getAccount()).toMatchObject({ balance: 5_000, equity: 5_000, freeMargin: 5_000 });
  });
});

describe("symbol resolver", () => {
  it("trades a market the demo does not list, at its own leverage", () => {
    engine.setSymbolResolver((name) =>
      name === "xyz:GOLD"
        ? {
            id: name, name, displayName: "Gold", category: "Commodities", contractSize: 1,
            tickSize: 0.1, tickValue: 0.1, marginPercent: 5, maxLeverage: 20, commission: 0,
            swapLong: 0, swapShort: 0, tradingHoursStart: null, tradingHoursEnd: null, isActive: true,
          }
        : undefined,
    );
    engine.mark("xyz:GOLD", 2000);
    engine.placeOrder({ accountId: accountId(), symbol: "xyz:GOLD", side: "BUY", type: "MARKET", quantity: 1 });
    expect(engine.getPositions()[0]!.margin).toBe(100);
    expect(() =>
      engine.placeOrder({ accountId: accountId(), symbol: "BTCUSD", side: "BUY", type: "MARKET", quantity: 1 }),
    ).toThrow(/Unknown symbol/);
  });
});

describe("spread", () => {
  it("buys at the ask and sells back at the bid when the feed has a quote", () => {
    engine.mark("BTCUSD", 100, 99, 101);
    engine.placeOrder({ accountId: accountId(), symbol: "BTCUSD", side: "BUY", type: "MARKET", quantity: 1 });
    const pos = engine.getPositions()[0]!;
    expect(pos.entryPrice).toBe(101);
    engine.closePosition(pos.id);
    expect(engine.getClosedPositions()[0]).toMatchObject({ exitPrice: 99, realizedPnl: -2 });
  });
  it("falls back to the mid without a quote", () => {
    engine.mark("BTCUSD", 100);
    engine.placeOrder({ accountId: accountId(), symbol: "BTCUSD", side: "SELL", type: "MARKET", quantity: 1 });
    expect(engine.getPositions()[0]!.entryPrice).toBe(100);
  });
});
