import { getAdapter } from "../../adapter/registry.ts";
import { candlesFromPrints, tickRuleSide, type TradePrint } from "../../lib/orderflow.ts";
import { subscribeChannel } from "../demo/bus.ts";
import { useTradingStore } from "../store.tsx";

/**
 * Records trade prints per symbol for the order-flow tools (footprint, CVD,
 * tape, seconds candles). With a venue trade feed (Hyperliquid) the sides are
 * real. Otherwise every price change in the tick stream becomes a print of
 * size 1 with its side from the tick rule: an estimate of who was
 * aggressive, and a count of ticks rather than traded volume.
 *
 * Nothing is stored: the record starts when a symbol is first watched and
 * keeps the last few hours in memory.
 */

export type OrderFlowSource = "venue" | "estimated";

const MAX_PRINTS = 60_000;
const MAX_AGE_MS = 6 * 3600_000;

/** Timeframes built here from the prints rather than fetched. */
export const SECOND_TIMEFRAMES = ["1s", "5s", "15s", "30s"] as const;
export type SecondTimeframe = (typeof SECOND_TIMEFRAMES)[number];
export function isSecondTimeframe(tf: string): tf is SecondTimeframe {
  return (SECOND_TIMEFRAMES as readonly string[]).includes(tf);
}
export const secondsOf = (tf: SecondTimeframe): number => Number(tf.slice(0, -1));

interface Recording {
  prints: TradePrint[];
  source: OrderFlowSource;
  refs: number;
  stop: () => void;
  listeners: Set<(added: readonly TradePrint[]) => void>;
  startedAt: number;
}

const recordings = new Map<string, Recording>();

function append(rec: Recording, symbol: string, added: TradePrint[]) {
  if (added.length === 0) return;
  rec.prints.push(...added);
  const cutoff = Date.now() - MAX_AGE_MS;
  let drop = Math.max(0, rec.prints.length - MAX_PRINTS);
  while (drop < rec.prints.length && rec.prints[drop]!.time < cutoff) drop++;
  if (drop > 0) rec.prints.splice(0, drop);
  for (const l of rec.listeners) l(added);
  scheduleSecondCandles(symbol);
}

function begin(symbol: string): Recording {
  const md = getAdapter().marketData;
  const rec: Recording = {
    prints: [],
    source: md.subscribeTrades ? "venue" : "estimated",
    refs: 0,
    stop: () => {},
    listeners: new Set(),
    startedAt: Date.now(),
  };
  if (md.subscribeTrades) {
    rec.stop = md.subscribeTrades(symbol, (trades) => append(rec, symbol, trades));
  } else {
    let prev: number | null = null;
    let side: "buy" | "sell" | null = null;
    rec.stop = subscribeChannel("market-data", (event: unknown) => {
      const e = event as { eventType?: string; symbol?: string; bid?: number; ask?: number; occurredAt?: string | number };
      if (e.eventType !== "MarketTick" || e.symbol !== symbol) return;
      const mid = (Number(e.bid) + Number(e.ask)) / 2;
      if (!Number.isFinite(mid) || mid <= 0 || mid === prev) return;
      side = tickRuleSide(prev, mid, side);
      prev = mid;
      const t = typeof e.occurredAt === "number" ? e.occurredAt : Date.parse(String(e.occurredAt ?? ""));
      append(rec, symbol, [{ time: Number.isFinite(t) ? t : Date.now(), price: mid, size: 1, side }]);
    });
  }
  return rec;
}

/** Start (or share) the recording for `symbol`. Returns a release function. */
export function watchOrderFlow(symbol: string): () => void {
  let rec = recordings.get(symbol);
  if (!rec) {
    rec = begin(symbol);
    recordings.set(symbol, rec);
  }
  rec.refs++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const r = recordings.get(symbol);
    if (!r) return;
    r.refs--;
    // Keep a symbol's record for a while after the last viewer leaves, so
    // flipping between charts does not lose it.
    if (r.refs <= 0) {
      setTimeout(() => {
        const again = recordings.get(symbol);
        if (again === r && r.refs <= 0) {
          r.stop();
          recordings.delete(symbol);
        }
      }, 10 * 60_000);
    }
  };
}

export function getPrints(symbol: string): readonly TradePrint[] {
  return recordings.get(symbol)?.prints ?? [];
}

export function orderFlowSource(symbol: string): OrderFlowSource {
  return recordings.get(symbol)?.source ?? (getAdapter().marketData.subscribeTrades ? "venue" : "estimated");
}

export function recordingSince(symbol: string): number | null {
  return recordings.get(symbol)?.startedAt ?? null;
}

/** Called with each batch of new prints for `symbol`. */
export function onPrints(symbol: string, fn: (added: readonly TradePrint[]) => void): () => void {
  const rec = recordings.get(symbol);
  if (!rec) return () => {};
  rec.listeners.add(fn);
  return () => {
    rec.listeners.delete(fn);
  };
}

// ── Seconds candles ────────────────────────────────────────

const pendingCandles = new Set<string>();
let candleFrame: number | null = null;

function scheduleSecondCandles(symbol: string) {
  pendingCandles.add(symbol);
  if (candleFrame != null) return;
  const run = () => {
    candleFrame = null;
    const store = useTradingStore.getState();
    for (const sym of pendingCandles) {
      const prints = getPrints(sym);
      const last = prints[prints.length - 1];
      if (!last) continue;
      for (const tf of SECOND_TIMEFRAMES) {
        const sec = secondsOf(tf);
        const start = Math.floor(last.time / 1000 / sec) * sec * 1000;
        // Only the prints of the current bar.
        let i = prints.length - 1;
        while (i > 0 && prints[i - 1]!.time >= start) i--;
        const bar = candlesFromPrints(prints.slice(i), sec).pop();
        if (bar) store.updateCandleFromWs(sym, tf, { ...bar, timestamp: bar.time });
      }
    }
    pendingCandles.clear();
  };
  if (typeof requestAnimationFrame === "undefined") run();
  else candleFrame = requestAnimationFrame(run);
}

/** History for a seconds chart: the bars recorded so far (oldest first). */
export function secondCandles(symbol: string, tf: SecondTimeframe, limit?: number, toMs?: number) {
  let prints = getPrints(symbol);
  if (toMs != null) prints = prints.filter((p) => p.time < toMs);
  const bars = candlesFromPrints(prints, secondsOf(tf));
  return limit ? bars.slice(-limit) : bars;
}
