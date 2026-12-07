import { api } from "../api.ts";
import type { CreateJournalEntryInput } from "../api/journal.ts";
import { onTradeClosed, type ClosedTrade } from "../demo/engine.ts";

/** The journal entry an engine close becomes. Pure, for tests. */
export function journalInputFromTrade(trade: ClosedTrade): CreateJournalEntryInput {
  const isLong = trade.side === "LONG" || trade.side === "BUY";
  return {
    // The close record's id is unique per close, so a retried write is a no-op.
    id: `auto-${trade.id}`,
    accountId: trade.accountId ?? "",
    symbolName: trade.symbolName,
    side: isLong ? "BUY" : "SELL",
    quantity: trade.quantity,
    contractSize: trade.contractSize,
    entryPrice: trade.entryPrice,
    exitPrice: trade.exitPrice,
    pnl: trade.realizedPnl,
    stopLoss: trade.stopLoss,
    takeProfit: trade.takeProfit,
    openedAt: trade.openedAt,
    closedAt: trade.closedAt ?? new Date().toISOString(),
    closeReason: trade.closeReason,
    auto: true,
    tags: [],
    notes: "",
  };
}

/**
 * Write every paper-engine close to the trade journal. `onLogged` runs after
 * each write (e.g. to refresh a query). Returns an unsubscribe.
 */
export function startAutoJournal(onLogged?: () => void): () => void {
  return onTradeClosed((trade) => {
    api
      .createJournalEntry(journalInputFromTrade(trade))
      .then(() => onLogged?.())
      .catch((err: unknown) => console.error("[journal] could not log a closed trade", err));
  });
}
