/** Which backend the hosted app runs, decided at build time from env. See Root.tsx. */
export type AdapterChoice = "hyperliquid" | "paper" | "mt5" | "binance" | "demo";

/**
 * - `hyperliquid`: real trading through a Hyperliquid wallet.
 * - `paper` (default): live Hyperliquid prices, simulated orders, saved account.
 * - `mt5`: prices from the trader's own MetaTrader 5 terminal (local bridge), paper orders.
 * - `binance`: live Binance crypto prices with the paper engine (example adapter).
 * - `demo`: bundled offline price history, no network.
 */
export function chooseAdapter(env: {
  VITE_ADAPTER?: string;
  VITE_HL_BUILDER_ADDRESS?: string;
}): AdapterChoice {
  const explicit = env.VITE_ADAPTER?.trim().toLowerCase();
  if (explicit === "hyperliquid" || explicit === "paper" || explicit === "mt5" || explicit === "binance" || explicit === "demo") {
    return explicit;
  }
  return env.VITE_HL_BUILDER_ADDRESS?.trim() ? "hyperliquid" : "paper";
}

/** Device setting that lets a paper/demo build switch data source at runtime. */
export const DATA_SOURCE_KEY = "oc:data-source";

export type PaperDataSource = "paper" | "mt5" | "demo";

/**
 * The build's choice, unless it is a no-wallet build (paper or demo) and the
 * user picked the other data source in the app. Real-trading builds ignore it.
 */
export function resolveRuntimeChoice(
  built: AdapterChoice,
  saved: string | null | undefined,
): AdapterChoice {
  if (built !== "paper" && built !== "demo" && built !== "mt5") return built;
  return saved === "demo" || saved === "paper" || saved === "mt5" ? saved : built;
}
