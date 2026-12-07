import { createDemoAdapter } from "../adapter/demo.ts";
import type { OpenChartsAdapter } from "../adapter/types.ts";
import { safeStorage } from "../lib/safe-storage.ts";
import * as engine from "../services/demo/engine.ts";
import { createHyperliquidMarketData, type HyperliquidMarketDataOptions } from "./marketData.ts";
import { marketToSymbol } from "./symbols.ts";
import { HL_PAPER_ADAPTER_NAME } from "./ui/mode.ts";

/** Where the paper account is saved between visits. */
export const PAPER_ACCOUNT_KEY = "oc:paper:account:v1";

/**
 * Live Hyperliquid prices (crypto, forex, commodities, stocks) with the
 * in-browser paper-trading engine behind them.
 *
 * No wallet, no keys and no real orders: market data comes from Hyperliquid's
 * public API, and every order is simulated locally. The account (balance,
 * positions, orders, history) is saved to localStorage so it survives reloads.
 */
export function createHyperliquidPaperAdapter(
  opts: { marketData?: HyperliquidMarketDataOptions; persist?: boolean } = {},
): OpenChartsAdapter {
  const marketData = createHyperliquidMarketData(opts.marketData);
  const paper = createDemoAdapter();

  // Let the engine price and size any market Hyperliquid lists.
  engine.setSymbolResolver((name) => {
    const market = marketData.registry.bySymbol(name);
    if (!market) return undefined;
    const mid = engine.getLastPrice(name);
    return marketToSymbol(market, mid > 0 ? mid : undefined);
  });

  if (opts.persist !== false) engine.enablePersistence(safeStorage, PAPER_ACCOUNT_KEY);

  // Every live tick marks positions, fills resting orders and fires SL/TP.
  marketData.subscribe((event) => {
    if (event.type !== "tick") return;
    engine.mark(event.symbol, (event.bid + event.ask) / 2, event.bid, event.ask);
  });

  return {
    name: HL_PAPER_ADAPTER_NAME,
    // `registry` and `info` stay on the object: the watchlist and depth ladder read them.
    marketData,
    trading: paper.trading,
    storage: paper.storage,
  };
}
