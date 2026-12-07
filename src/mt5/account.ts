import { safeStorage } from "../lib/safe-storage.ts";
import type { CreateJournalEntryInput } from "../services/api/journal.ts";
import { Mt5BridgeError, mt5BridgeUrl } from "./marketData.ts";

/**
 * Your real MT5 account through the local bridge: balance and equity, open
 * positions and closed trades (for the journal). Placing and closing orders
 * works only when the bridge was started with --allow-trading (demo accounts
 * unless --allow-real-account) and with the key it prints, pasted here once.
 */

export interface Mt5Account {
  login: number;
  name?: string;
  server: string;
  company: string;
  currency: string;
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  marginLevel: number;
  leverage: number;
  profit: number;
  mode: "demo" | "contest" | "real" | string;
  trading: { enabled: boolean; reason: string | null };
}

export interface Mt5Position {
  ticket: number;
  symbol: string;
  side: "buy" | "sell";
  volume: number;
  priceOpen: number;
  priceCurrent: number;
  sl: number | null;
  tp: number | null;
  profit: number;
  swap: number;
  openedAt: string;
  comment?: string;
}

export interface Mt5Deal {
  position: number;
  symbol: string;
  side: "buy" | "sell";
  volume: number;
  entryPrice: number;
  exitPrice: number;
  openedAt: string;
  closedAt: string;
  profit: number;
  commission: number;
  swap: number;
  fee: number;
  /** Profit after commission, swap and fees, in the account currency. */
  net: number;
  reason: "stop-loss" | "take-profit" | "manual" | string;
}

export const MT5_BRIDGE_KEY = "oc:mt5-bridge-key";

export function bridgeKey(): string {
  return safeStorage.getItem(MT5_BRIDGE_KEY)?.trim() ?? "";
}

export function setBridgeKey(key: string): void {
  safeStorage.setItem(MT5_BRIDGE_KEY, key.trim());
}

async function call<T>(path: string, init?: RequestInit, fetchImpl: typeof fetch = fetch): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(`${mt5BridgeUrl()}${path}`, { cache: "no-store", ...init });
  } catch {
    throw new Mt5BridgeError("The MT5 bridge is not running on this computer.");
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Mt5BridgeError(body.error ?? `MT5 bridge error ${res.status}`);
  return body as T;
}

export const mt5Account = {
  account: () => call<Mt5Account>("/account"),
  positions: () => call<Mt5Position[]>("/positions"),
  /** Closed trades since `fromMs` (default: 90 days). */
  deals: (fromMs?: number) => call<Mt5Deal[]>(`/deals${fromMs != null ? `?from=${Math.floor(fromMs)}` : ""}`),
  order: (o: { symbol: string; side: "buy" | "sell"; volume: number; sl?: number | null; tp?: number | null }) =>
    call<{ ok: true; price: number; volume: number }>("/order", post(o)),
  close: (ticket: number) => call<{ ok: true; price: number }>("/close", post({ ticket })),
};

function post(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Bridge-Key": bridgeKey() },
    body: JSON.stringify(body),
  };
}

/** Journal entry for a closed MT5 trade. The id is stable, so importing twice adds nothing. */
export function journalInputFromDeal(
  deal: Mt5Deal,
  accountId: string,
  login: number | string,
): CreateJournalEntryInput {
  return {
    id: `mt5-${login}-${deal.position}`,
    accountId,
    positionId: String(deal.position),
    symbolName: deal.symbol,
    side: deal.side === "buy" ? "BUY" : "SELL",
    quantity: deal.volume,
    entryPrice: deal.entryPrice,
    exitPrice: deal.exitPrice,
    pnl: Math.round(deal.net * 100) / 100,
    openedAt: deal.openedAt,
    closedAt: deal.closedAt,
    closeReason: deal.reason,
    auto: true,
    tags: ["MT5"],
    notes:
      deal.commission || deal.swap || deal.fee
        ? `MT5 #${deal.position}: gross ${deal.profit.toFixed(2)}, commission ${deal.commission.toFixed(2)}, swap ${deal.swap.toFixed(2)}${deal.fee ? `, fees ${deal.fee.toFixed(2)}` : ""}`
        : `MT5 #${deal.position}`,
  };
}
