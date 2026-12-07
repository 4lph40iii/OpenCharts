import { create } from "zustand";
import { playAlertBeep } from "../../lib/chart-plugins/drawing-tools/line-alerts.ts";
import { safeStorage } from "../../lib/safe-storage.ts";
import { subscribeChannel } from "../demo/bus.ts";
import { toast } from "../toast.ts";

/**
 * Saved price alerts: "tell me when GOLD goes above 2400". They are kept on
 * this device (localStorage), work for any symbol (not only the one on the
 * chart) and fire once: a fired alert stays in the list, marked as triggered,
 * until it is re-armed or deleted.
 *
 * Alerts only fire while the app is open; there is no server to watch prices
 * while it is closed.
 */

export type AlertCondition = "above" | "below";

export interface PriceAlert {
  id: string;
  symbol: string;
  condition: AlertCondition;
  price: number;
  note?: string;
  createdAt: string;
  /** Set when the alert fired; a triggered alert no longer watches. */
  triggeredAt?: string;
  /** Price that set it off. */
  triggeredPrice?: number;
}

export const ALERTS_KEY = "oc:price-alerts:v1";

/** True when `price` meets the alert's condition. */
export function isHit(alert: Pick<PriceAlert, "condition" | "price">, price: number): boolean {
  return alert.condition === "above" ? price >= alert.price : price <= alert.price;
}

/** The condition a new alert at `target` needs, given where price is now. */
export function conditionFor(target: number, current: number | null | undefined): AlertCondition {
  return current != null && Number.isFinite(current) && target < current ? "below" : "above";
}

function load(): PriceAlert[] {
  const raw = safeStorage.getJSON<unknown>(ALERTS_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (a): a is PriceAlert =>
      !!a &&
      typeof a === "object" &&
      typeof (a as PriceAlert).id === "string" &&
      typeof (a as PriceAlert).symbol === "string" &&
      Number.isFinite((a as PriceAlert).price) &&
      ((a as PriceAlert).condition === "above" || (a as PriceAlert).condition === "below"),
  );
}

interface AlertsState {
  alerts: PriceAlert[];
  add: (input: { symbol: string; price: number; condition: AlertCondition; note?: string }) => PriceAlert;
  remove: (id: string) => void;
  /** Watch again after firing (with the condition re-derived from `current`). */
  rearm: (id: string, current?: number | null) => void;
  clearTriggered: () => void;
  /** Mark alerts as fired (used by the watcher). */
  trigger: (ids: string[], price: number) => void;
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export const usePriceAlerts = create<AlertsState>((set, get) => {
  const commit = (alerts: PriceAlert[]) => {
    safeStorage.setJSON(ALERTS_KEY, alerts);
    set({ alerts });
  };
  return {
    alerts: load(),
    add: ({ symbol, price, condition, note }) => {
      const alert: PriceAlert = {
        id: newId(),
        symbol,
        price,
        condition,
        note: note?.trim() || undefined,
        createdAt: new Date().toISOString(),
      };
      commit([alert, ...get().alerts]);
      return alert;
    },
    remove: (id) => commit(get().alerts.filter((a) => a.id !== id)),
    rearm: (id, current) =>
      commit(
        get().alerts.map((a) =>
          a.id === id
            ? {
                ...a,
                condition: current != null ? conditionFor(a.price, current) : a.condition,
                triggeredAt: undefined,
                triggeredPrice: undefined,
              }
            : a,
        ),
      ),
    clearTriggered: () => commit(get().alerts.filter((a) => !a.triggeredAt)),
    trigger: (ids, price) => {
      const at = new Date().toISOString();
      const set_ = new Set(ids);
      commit(
        get().alerts.map((a) => (set_.has(a.id) ? { ...a, triggeredAt: at, triggeredPrice: price } : a)),
      );
    },
  };
});

/** Symbols that have at least one armed alert. */
export function watchedSymbols(alerts: readonly PriceAlert[]): string[] {
  return [...new Set(alerts.filter((a) => !a.triggeredAt).map((a) => a.symbol))];
}

/** Armed alerts on `symbol` that `price` sets off. */
export function alertsHit(alerts: readonly PriceAlert[], symbol: string, price: number): PriceAlert[] {
  return alerts.filter((a) => !a.triggeredAt && a.symbol === symbol && isHit(a, price));
}

function notify(alert: PriceAlert, price: number, digits: number) {
  const title = `${alert.symbol} ${alert.condition === "above" ? "≥" : "≤"} ${alert.price}`;
  const body = `Price ${price.toFixed(digits)}${alert.note ? ` — ${alert.note}` : ""}`;
  toast.info(`Price alert: ${title}`, body);
  playAlertBeep();
  // A system notification too, when the tab is in the background and allowed.
  try {
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "granted" &&
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      new Notification(title, { body, tag: alert.id });
    }
  } catch {
    /* notifications unavailable */
  }
}

/** Decimal places to show for a price, from the alert's own price. */
function digitsFor(price: number): number {
  const s = String(price);
  const dot = s.indexOf(".");
  return Math.min(8, Math.max(2, dot < 0 ? 2 : s.length - dot - 1));
}

/**
 * Watch every live tick and fire alerts whose price is reached. Returns a stop
 * function. Safe to call once per app.
 */
export function startAlertWatcher(): () => void {
  return subscribeChannel("market-data", (event: unknown) => {
    const e = event as { eventType?: string; symbol?: string; bid?: number; ask?: number };
    if (e.eventType !== "MarketTick" || !e.symbol) return;
    const bid = Number(e.bid);
    const ask = Number(e.ask);
    if (!Number.isFinite(bid) || !Number.isFinite(ask)) return;
    const mid = (bid + ask) / 2;
    const state = usePriceAlerts.getState();
    const hit = alertsHit(state.alerts, e.symbol, mid);
    if (hit.length === 0) return;
    state.trigger(
      hit.map((a) => a.id),
      mid,
    );
    for (const a of hit) notify(a, mid, digitsFor(a.price));
  });
}
