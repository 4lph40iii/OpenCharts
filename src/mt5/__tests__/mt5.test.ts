import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCandlesUrl, createMt5MarketData, Mt5BridgeError, toSymbol } from "../marketData.ts";
import { resolveRuntimeChoice } from "../../adapterChoice.ts";
import { buildCsp } from "../../hyperliquid/compliance/csp.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("toSymbol", () => {
  it("uses the account-currency value per point as contract size", () => {
    const s = toSymbol({
      name: "USDJPY",
      description: "US Dollar vs Yen",
      category: "Forex",
      digits: 3,
      tickSize: 0.001,
      tickValue: 0.66,
      contractSize: 100_000,
      valuePerPoint: 660,
    });
    expect(s.contractSize).toBe(660);
    expect(s.tickSize).toBe(0.001);
    expect(s.displayName).toBe("USDJPY · US Dollar vs Yen");
    expect(s.category).toBe("Forex");
    expect(s.isActive).toBe(true);
  });

  it("falls back to digits and contract size, and marks disabled symbols", () => {
    const s = toSymbol({ name: "XAUUSD", digits: 2, contractSize: 100, tradeMode: 0 });
    expect(s.tickSize).toBeCloseTo(0.01);
    expect(s.contractSize).toBe(100);
    expect(s.isActive).toBe(false);
  });
});

describe("buildCandlesUrl", () => {
  it("passes symbol, timeframe, a capped limit and the end time", () => {
    const url = new URL(
      buildCandlesUrl("http://127.0.0.1:8765", { symbol: "EURUSD", timeframe: "15m", limit: 99_999, toMs: 1_700_000_000_123.4 }),
    );
    expect(url.pathname).toBe("/candles");
    expect(url.searchParams.get("symbol")).toBe("EURUSD");
    expect(url.searchParams.get("timeframe")).toBe("15m");
    expect(url.searchParams.get("limit")).toBe("5000");
    expect(url.searchParams.get("to")).toBe("1700000000123");
  });
});

describe("createMt5MarketData", () => {
  afterEach(() => vi.useRealTimers());

  it("explains how to start the bridge when it is not running", async () => {
    const md = createMt5MarketData({ fetchImpl: () => Promise.reject(new TypeError("Failed to fetch")) });
    await expect(md.getSymbols()).rejects.toBeInstanceOf(Mt5BridgeError);
    await expect(md.getSymbols()).rejects.toThrow(/start-bridge\.bat/);
  });

  it("reports an empty Market Watch", async () => {
    const md = createMt5MarketData({ fetchImpl: () => Promise.resolve(jsonResponse([])) });
    await expect(md.getSymbols()).rejects.toThrow(/Market Watch is empty/);
  });

  it("surfaces bridge errors", async () => {
    const md = createMt5MarketData({ fetchImpl: () => Promise.resolve(jsonResponse({ error: "Cannot reach MetaTrader 5" }, 503)) });
    await expect(md.getCandles({ symbol: "EURUSD", timeframe: "1h" })).rejects.toThrow(/Cannot reach MetaTrader 5/);
  });

  it("drops candles outside the requested window", async () => {
    const rows = [100, 200, 300].map((t) => ({ time: t, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
    const md = createMt5MarketData({ fetchImpl: () => Promise.resolve(jsonResponse(rows)) });
    const out = await md.getCandles({ symbol: "EURUSD", timeframe: "1m", fromMs: 150_000, toMs: 300_000 });
    expect(out.map((c) => c.time)).toEqual([200]);
  });

  it("polls ticks, emits only changes, and tracks the connection", async () => {
    vi.useFakeTimers();
    const frames = [
      [{ symbol: "EURUSD", bid: 1.1, ask: 1.1002 }],
      [{ symbol: "EURUSD", bid: 1.1, ask: 1.1002 }],
      [{ symbol: "EURUSD", bid: 1.1001, ask: 1.1003 }],
    ];
    let i = 0;
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse(frames[Math.min(i++, frames.length - 1)])));
    const md = createMt5MarketData({ fetchImpl, pollMs: 100 });
    const states: string[] = [];
    md.onConnectionChange?.((s) => states.push(s));
    const ticks: number[] = [];
    md.subscribe((e) => e.type === "tick" && ticks.push(e.bid));
    md.connect?.();
    await vi.advanceTimersByTimeAsync(350);
    md.disconnect?.();
    expect(ticks).toEqual([1.1, 1.1001]);
    expect(states).toEqual(["disconnected", "connecting", "connected", "disconnected"]);
    expect(await md.getQuote?.("EURUSD")).toMatchObject({ bid: 1.1001, ask: 1.1003 });
  });
});

describe("MT5 as a data source", () => {
  it("can be picked at runtime in no-wallet builds only", () => {
    expect(resolveRuntimeChoice("paper", "mt5")).toBe("mt5");
    expect(resolveRuntimeChoice("mt5", "paper")).toBe("paper");
    expect(resolveRuntimeChoice("hyperliquid", "mt5")).toBe("hyperliquid");
  });

  it("is allowed by the CSP on loopback only", () => {
    const csp = buildCsp();
    expect(csp).toContain("http://127.0.0.1:8765");
    expect(csp).not.toMatch(/connect-src[^;]*http:\/\/(?!127\.0\.0\.1|localhost)/);
  });
});
