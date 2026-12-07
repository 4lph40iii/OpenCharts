import { getAdapter, hasAdapter } from "../../adapter/registry.ts";
import type { HyperliquidTrading } from "../trading.ts";
import type { InfoClient } from "../info.ts";
import type { MarketRegistry } from "../types.ts";

/**
 * Whether the terminal is currently running against the Hyperliquid adapter.
 *
 * Shared panels (order ticket, watchlist, tables, banners) use this to pick the
 * Hyperliquid variant. It deliberately imports only the adapter registry (and a
 * TYPE from trading.ts), so referencing it from shared code never drags the
 * Hyperliquid runtime into the default demo bundle.
 */
export const HYPERLIQUID_ADAPTER_NAME = "hyperliquid";

/** Live Hyperliquid prices traded on the in-browser paper engine (no wallet). */
export const HL_PAPER_ADAPTER_NAME = "hyperliquid-paper";

/** Real Hyperliquid trading (wallet, agent key, real orders). */
export function isHyperliquidMode(): boolean {
  return hasAdapter() && getAdapter().name === HYPERLIQUID_ADAPTER_NAME;
}

/** Paper trading on live Hyperliquid prices. */
export function isHlPaperMode(): boolean {
  return hasAdapter() && getAdapter().name === HL_PAPER_ADAPTER_NAME;
}

/**
 * Whether market data comes from Hyperliquid, in either real or paper mode.
 * Market-data panels (watchlist, depth, market-hours notice) key off this;
 * anything about wallets, real orders or leverage keys off isHyperliquidMode().
 */
export function isHlMarketData(): boolean {
  return isHyperliquidMode() || isHlPaperMode();
}

/** The Hyperliquid trading gateway (with leverage controls), or null in other modes. */
export function getHlTrading(): HyperliquidTrading | null {
  if (!isHyperliquidMode()) return null;
  const t = getAdapter().trading;
  return t && "setLeverage" in t && "getLeverage" in t ? (t as HyperliquidTrading) : null;
}

/** The loaded market registry, or null outside Hyperliquid mode. */
export function getHlRegistry(): MarketRegistry | null {
  if (!isHlMarketData()) return null;
  const md = getAdapter().marketData as { registry?: MarketRegistry };
  return md.registry ?? null;
}

/** The REST info client used for market data, or null outside Hyperliquid mode. */
export function getHlInfo(): InfoClient | null {
  if (!isHlMarketData()) return null;
  const md = getAdapter().marketData as { info?: InfoClient };
  return md.info ?? null;
}

/** Paper trading on the trader's own MetaTrader 5 prices (see src/mt5). */
export const MT5_PAPER_ADAPTER_NAME = "mt5-paper";

export function isMt5Mode(): boolean {
  return hasAdapter() && getAdapter().name === MT5_PAPER_ADAPTER_NAME;
}

/**
 * Real prices (Hyperliquid or MT5). Panels built on bundled sample data
 * (news, economic calendar, simulated depth) hide themselves in this case.
 */
export function isLiveMarketData(): boolean {
  return isHlMarketData() || isMt5Mode();
}
