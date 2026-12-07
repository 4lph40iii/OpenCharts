import { create } from "zustand";
import { safeStorage } from "./safe-storage.ts";

/**
 * Linked crosshair for multi-chart layouts: the chart under the mouse
 * publishes the time (and price) it points at, and every other chart moves its
 * crosshair to the bar that contains that time. Charts on the same symbol also
 * share the price; charts on another symbol use their own bar's close.
 */

export interface CrosshairMsg {
  /** Identity of the publishing chart, so it ignores its own message. */
  source: object;
  symbol: string;
  /** Unix seconds, or null when the mouse left the chart. */
  time: number | null;
  price: number;
}

type Listener = (msg: CrosshairMsg) => void;
const listeners = new Set<Listener>();

export function publishCrosshair(msg: CrosshairMsg): void {
  if (!useCrosshairLink.getState().linked) return;
  for (const l of listeners) l(msg);
}

export function subscribeCrosshair(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Index of the last bar whose time is <= `t`, or -1. Bars must be sorted. */
export function barIndexAt(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

const KEY = "oc:crosshair-link";

export const useCrosshairLink = create<{ linked: boolean; toggle: () => void }>((set, get) => ({
  linked: safeStorage.getItem(KEY) !== "0",
  toggle: () => {
    const linked = !get().linked;
    safeStorage.setItem(KEY, linked ? "1" : "0");
    set({ linked });
  },
}));
