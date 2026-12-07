import type {
  CandleRequest,
  ConnectionState,
  MarketDataSource,
  MarketEvent,
  Quote,
  Unsubscribe,
} from "../adapter/types.ts";
import { safeStorage } from "../lib/safe-storage.ts";
import type { Candle, Symbol } from "../services/schemas.ts";

/**
 * Prices from the trader's own MetaTrader 5 terminal.
 *
 * The browser cannot talk to MT5 directly, so a small read-only bridge
 * (bridge/mt5/opencharts_mt5_bridge.py) runs on the same PC and answers on
 * 127.0.0.1. This source asks it for the Market Watch symbols, their bars, and
 * polls their bid/ask a few times a second. Nothing goes through a server of
 * ours: the data stays between the browser, the bridge and the broker's feed.
 */

export const MT5_BRIDGE_URL_KEY = "oc:mt5-bridge-url";
export const DEFAULT_MT5_BRIDGE_URL = "http://127.0.0.1:8765";

export function mt5BridgeUrl(): string {
  const saved = safeStorage.getItem(MT5_BRIDGE_URL_KEY)?.trim();
  return (saved || DEFAULT_MT5_BRIDGE_URL).replace(/\/+$/, "");
}

export interface Mt5SymbolSpec {
  name: string;
  description?: string;
  category?: string;
  digits?: number;
  tickSize?: number;
  tickValue?: number;
  contractSize?: number;
  /** Account-currency value of a 1.0 price move on one lot. */
  valuePerPoint?: number;
  volumeMin?: number;
  volumeStep?: number;
  /** MT5 SYMBOL_TRADE_MODE; 0 = trading disabled. */
  tradeMode?: number;
}

export interface Mt5Status {
  bridge: string;
  connected: boolean;
  account: { login: number; server: string; company: string; currency: string } | null;
  serverOffsetSec?: number;
}

/** MT5 spec → OpenCharts symbol. */
export function toSymbol(s: Mt5SymbolSpec): Symbol {
  const tickSize = s.tickSize && s.tickSize > 0 ? s.tickSize : s.digits != null ? 10 ** -s.digits : 0.00001;
  // contractSize drives paper P&L: (exit − entry) × lots × contractSize.
  // valuePerPoint keeps that in the account currency (e.g. for USDJPY).
  const contractSize =
    s.valuePerPoint && Number.isFinite(s.valuePerPoint) && s.valuePerPoint > 0
      ? s.valuePerPoint
      : s.contractSize && s.contractSize > 0
        ? s.contractSize
        : 1;
  return {
    id: s.name,
    name: s.name,
    displayName: s.description && s.description !== s.name ? `${s.name} · ${s.description}` : s.name,
    category: s.category || "Other",
    contractSize,
    tickSize,
    tickValue: s.tickValue ?? tickSize * contractSize,
    marginPercent: 1,
    maxLeverage: 100,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: s.tradeMode !== 0,
  };
}

export function buildCandlesUrl(base: string, req: CandleRequest): string {
  const p = new URLSearchParams({
    symbol: req.symbol,
    timeframe: req.timeframe,
    limit: String(Math.min(5000, Math.max(1, Math.floor(req.limit ?? 500)))),
  });
  if (req.toMs != null) p.set("to", String(Math.floor(req.toMs)));
  return `${base}/candles?${p.toString()}`;
}

export class Mt5BridgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Mt5BridgeError";
  }
}

export interface Mt5Options {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Tick poll interval, ms. */
  pollMs?: number;
}

export function createMt5MarketData(opts: Mt5Options = {}): MarketDataSource & {
  getStatus(): Promise<Mt5Status>;
} {
  const base = (opts.baseUrl ?? mt5BridgeUrl()).replace(/\/+$/, "");
  const doFetch = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const pollMs = opts.pollMs ?? 400;
  const handlers = new Set<(e: MarketEvent) => void>();
  const stateListeners = new Set<(s: ConnectionState) => void>();
  const last = new Map<string, { bid: number; ask: number }>();
  let state: ConnectionState = "disconnected";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let failures = 0;

  const setState = (next: ConnectionState) => {
    if (next === state) return;
    state = next;
    for (const l of [...stateListeners]) {
      try {
        l(next);
      } catch (err) {
        console.error("[mt5] connection listener threw", err);
      }
    }
  };

  const emit = (e: MarketEvent) => {
    for (const h of [...handlers]) {
      try {
        h(e);
      } catch (err) {
        console.error("[mt5] subscriber threw", err);
      }
    }
  };

  async function get<T>(path: string): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(path.startsWith("http") ? path : `${base}${path}`, { cache: "no-store" });
    } catch {
      throw new Mt5BridgeError(
        `Cannot reach the MT5 bridge at ${base}. Start it on this PC (bridge/mt5/start-bridge.bat) with MetaTrader 5 open and logged in.`,
      );
    }
    const body = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const msg = (body as { error?: string } | null)?.error ?? `${res.status} ${res.statusText}`;
      throw new Mt5BridgeError(`MT5 bridge: ${msg}`);
    }
    return body as T;
  }

  const poll = async () => {
    if (!running) return;
    try {
      const ticks = await get<Array<{ symbol: string; bid: number; ask: number; time?: number }>>("/ticks");
      failures = 0;
      setState("connected");
      for (const t of ticks) {
        if (!(t.bid > 0 && t.ask > 0)) continue;
        const prev = last.get(t.symbol);
        if (prev && prev.bid === t.bid && prev.ask === t.ask) continue;
        last.set(t.symbol, { bid: t.bid, ask: t.ask });
        emit({ type: "tick", symbol: t.symbol, bid: t.bid, ask: t.ask, timestamp: Date.now() });
      }
    } catch {
      failures += 1;
      setState("reconnecting");
    }
    if (running) timer = setTimeout(() => void poll(), failures ? Math.min(10_000, pollMs * 2 ** failures) : pollMs);
  };

  return {
    getStatus: () => get<Mt5Status>("/status"),

    getSymbols: async () => {
      const specs = await get<Mt5SymbolSpec[]>("/symbols");
      if (!Array.isArray(specs) || specs.length === 0) {
        throw new Mt5BridgeError("MT5 Market Watch is empty. Right-click Market Watch in MT5 → Show All (or add the symbols you trade).");
      }
      return specs.map(toSymbol);
    },

    getCandles: async (req: CandleRequest): Promise<Candle[]> => {
      const rows = await get<Candle[]>(buildCandlesUrl(base, req));
      if (!Array.isArray(rows)) return [];
      return rows.filter(
        (c) =>
          Number.isFinite(c.close) &&
          (req.fromMs == null || c.time * 1000 >= req.fromMs) &&
          (req.toMs == null || c.time * 1000 < req.toMs),
      );
    },

    getQuote: async (symbol: string): Promise<Quote | null> => {
      const q = last.get(symbol);
      return q ? { symbol, bid: q.bid, ask: q.ask, timestamp: Date.now() } : null;
    },

    subscribe: (h): Unsubscribe => {
      handlers.add(h);
      return () => {
        handlers.delete(h);
      };
    },

    connect: () => {
      if (running) return;
      running = true;
      setState("connecting");
      void poll();
    },

    disconnect: () => {
      running = false;
      if (timer) clearTimeout(timer);
      timer = null;
      setState("disconnected");
    },

    getConnectionState: () => state,

    onConnectionChange: (l) => {
      stateListeners.add(l);
      l(state);
      return () => {
        stateListeners.delete(l);
      };
    },
  };
}
