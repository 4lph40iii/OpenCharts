import { createDemoAdapter } from "../adapter/demo.ts";
import type { OpenChartsAdapter } from "../adapter/types.ts";
import { safeStorage } from "../lib/safe-storage.ts";
import * as engine from "../services/demo/engine.ts";
import { createMt5MarketData, toSymbol, type Mt5Options, type Mt5SymbolSpec } from "./marketData.ts";

export { MT5_PAPER_ADAPTER_NAME as MT5_ADAPTER_NAME } from "../hyperliquid/ui/mode.ts";
import { MT5_PAPER_ADAPTER_NAME as MT5_ADAPTER_NAME } from "../hyperliquid/ui/mode.ts";
/** Its own saved paper account, separate from the Hyperliquid one. */
export const MT5_PAPER_ACCOUNT_KEY = "oc:paper:mt5:account:v1";

/**
 * Your MetaTrader 5 broker's prices with the in-browser paper-trading engine.
 * Read-only towards MT5: orders are simulated here, never sent to the broker.
 */
export function createMt5PaperAdapter(opts: Mt5Options & { persist?: boolean } = {}): OpenChartsAdapter {
  const marketData = createMt5MarketData(opts);
  const paper = createDemoAdapter();
  const specs = new Map<string, ReturnType<typeof toSymbol>>();

  const getSymbols = marketData.getSymbols.bind(marketData);
  marketData.getSymbols = async () => {
    const list = await getSymbols();
    specs.clear();
    for (const s of list) specs.set(s.name, s);
    return list;
  };

  engine.setSymbolResolver((name) => specs.get(name));
  if (opts.persist !== false) engine.enablePersistence(safeStorage, MT5_PAPER_ACCOUNT_KEY);

  marketData.subscribe((event) => {
    if (event.type !== "tick") return;
    engine.mark(event.symbol, (event.bid + event.ask) / 2, event.bid, event.ask);
  });

  return { name: MT5_ADAPTER_NAME, marketData, trading: paper.trading, storage: paper.storage };
}

export type { Mt5SymbolSpec };
