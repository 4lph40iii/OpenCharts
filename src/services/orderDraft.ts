/**
 * A one-shot hand-off into the order ticket (from the position-size
 * calculator). The ticket reads a pending draft when it mounts and marks it
 * used; the trader still reviews and submits the order.
 */
export interface OrderDraft {
  symbol: string;
  side: "BUY" | "SELL";
  quantity: number;
  stopLoss?: number;
  takeProfit?: number;
  /** Limit price; market order when absent. */
  price?: number;
  seq: number;
}

let draft: OrderDraft | null = null;
let consumed = 0;

export function sendOrderDraft(d: Omit<OrderDraft, "seq">): void {
  draft = { ...d, seq: (draft?.seq ?? 0) + 1 };
}

/** The draft for `symbol` that no ticket has used yet, if any. */
export function pendingOrderDraft(symbol: string): OrderDraft | null {
  return draft && draft.seq > consumed && draft.symbol === symbol ? draft : null;
}

export function consumeOrderDraft(seq: number): void {
  consumed = Math.max(consumed, seq);
}
