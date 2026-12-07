import { getAdapter } from "../adapter/registry.ts";
import { uid } from "../lib/uid.ts";
import { publish } from "./demo/bus.ts";

/**
 * Session replay.
 *
 * The replay UI drives its own clock (useReplayPlayback runs a rAF loop over
 * the tick buffer); this module supplies the buffer and owns the transport
 * state, broadcasting `ReplayStateChanged` so the store and HUD stay in sync.
 *
 * The buffer comes from the installed adapter's `getCandles`, so replay works
 * against any backend rather than needing one of its own. A "session" starts
 * at midnight (local) on the chosen date and plays forward toward the present
 * on the chosen timeframe, with some earlier bars shown for context.
 */

export type ReplaySessionPayload = {
  replaySession: {
    id: string;
    status: string;
    speed: number;
    cursorTimestamp: string | null;
    sessionDate: string;
  };
  tickBuffer: Array<{ t: number; o: number; h: number; l: number; c: number; v: number }>;
  tradeEvents: Array<{
    id: string;
    type: "entry" | "exit" | "violation";
    timestamp: string;
    symbolName: string | null;
    side: string | null;
    price: number | null;
    pnl: number | null;
    ruleCode?: string;
  }>;
  meta: {
    primarySymbol: string | null;
    sessionDate: string;
    tickCount: number;
    timeframe: string;
    /** Where playback starts (epoch ms): the chosen date, after the context bars. */
    startMs: number | null;
  };
};

type SessionState = {
  id: string;
  status: "IDLE" | "PLAYING" | "PAUSED" | "STOPPED";
  speed: number;
  cursorTimestamp: number | null;
  sessionDate: string;
};

let session: SessionState | null = null;

/** Symbol to play back when the caller does not name one. */
const DEFAULT_SYMBOL = "BTCUSD";

/** Bars played forward from the chosen date (capped at the present). */
const SESSION_BAR_LIMIT = 1500;

/**
 * Bars shown before the chosen date so the chart has context. Starting at a
 * single candle leaves the chart auto-fitting it across the whole pane.
 */
const WARMUP_BARS = 100;

/** Minimum bars on screen when playback begins. */
const MIN_CONTEXT_BARS = 30;

export const REPLAY_TIMEFRAME_MS: Readonly<Record<string, number>> = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 3_600_000,
  "4h": 4 * 3_600_000,
  "1d": 86_400_000,
  "1w": 7 * 86_400_000,
};

export function timeframeMs(timeframe: string): number {
  return REPLAY_TIMEFRAME_MS[timeframe] ?? 60_000;
}

function emit(action: string, opts: { speed?: number; cursorTimestamp?: number } = {}): void {
  publish("market-data", { eventType: "ReplayStateChanged", action, ...opts });
}

/** Fetch window: context bars before midnight on `sessionDate`, then up to the limit or now. */
export function sessionWindow(
  sessionDate: string,
  timeframe: string,
  now: number = Date.now(),
): { fromMs: number; startMs: number; toMs: number } {
  const tf = timeframeMs(timeframe);
  const startMs = new Date(`${sessionDate}T00:00:00`).getTime();
  return {
    fromMs: startMs - WARMUP_BARS * tf,
    startMs,
    toMs: Math.min(now, startMs + SESSION_BAR_LIMIT * tf),
  };
}

export async function getSession(
  sessionDate: string,
  symbol: string = DEFAULT_SYMBOL,
  accountId?: string,
  timeframe: string = "1m",
): Promise<ReplaySessionPayload> {
  const adapter = getAdapter();
  const { fromMs, startMs, toMs } = sessionWindow(sessionDate, timeframe);

  const bars = Number.isFinite(startMs)
    ? await adapter.marketData.getCandles({
        symbol,
        timeframe,
        limit: WARMUP_BARS + SESSION_BAR_LIMIT,
        fromMs,
        toMs,
      })
    : [];

  const tickBuffer = bars
    .filter((c) => {
      const ms = c.time * 1000;
      return ms >= fromMs && ms < toMs;
    })
    .sort((a, b) => a.time - b.time)
    .map((c) => ({
      t: c.time * 1000,
      o: c.open,
      h: c.high,
      l: c.low,
      c: c.close,
      v: c.volume ?? 0,
    }));
  // Nothing on or after the chosen date means there is nothing to play.
  let startIdx = tickBuffer.findIndex((b) => b.t >= startMs);
  const playable = startIdx >= 0;
  // Without earlier history to show, still start a few bars in.
  if (playable && startIdx < MIN_CONTEXT_BARS) startIdx = Math.min(MIN_CONTEXT_BARS, tickBuffer.length - 1);
  const endMs = toMs;

  // Trades closed inside the replayed window become markers on the chart.
  let tradeEvents: ReplaySessionPayload["tradeEvents"] = [];
  if (adapter.trading && accountId) {
    try {
      const closed = await adapter.trading.getClosedPositions(accountId);
      tradeEvents = closed.data
        .filter((p) => {
          if (!p.closedAt) return false;
          const closedMs = Date.parse(p.closedAt);
          return Number.isFinite(closedMs) && closedMs >= fromMs && closedMs <= endMs;
        })
        .map((p) => ({
          id: p.id,
          type: "exit" as const,
          timestamp: p.closedAt as string,
          symbolName: p.symbolName,
          side: p.side,
          price: p.exitPrice,
          pnl: p.realizedPnl,
        }));
    } catch {
      // Markers are a nicety — a gateway that cannot list closed trades still
      // gets a working replay.
    }
  }

  return {
    replaySession: {
      id: session?.id ?? uid(),
      status: session?.status ?? "IDLE",
      speed: session?.speed ?? 1,
      cursorTimestamp:
        session?.cursorTimestamp != null ? new Date(session.cursorTimestamp).toISOString() : null,
      sessionDate,
    },
    tickBuffer: playable ? tickBuffer : [],
    tradeEvents,
    meta: {
      primarySymbol: symbol,
      sessionDate,
      tickCount: playable ? tickBuffer.length : 0,
      timeframe,
      startMs: playable ? tickBuffer[startIdx]!.t : null,
    },
  };
}

export async function start(
  sessionDate: string,
  speed = 1,
  symbol: string = DEFAULT_SYMBOL,
  accountId?: string,
  timeframe: string = "1m",
): Promise<{ speed: number; seed: null; tickCount: number }> {
  const payload = await getSession(sessionDate, symbol, accountId, timeframe);
  const first = payload.meta.startMs;

  session = { id: uid(), status: "PLAYING", speed, cursorTimestamp: first, sessionDate };
  emit("started", { speed, ...(first != null ? { cursorTimestamp: first } : {}) });
  return { speed, seed: null, tickCount: payload.meta.tickCount };
}

export function pause(): void {
  if (!session) return;
  session.status = "PAUSED";
  emit("paused");
}

export function resume(): void {
  if (!session) return;
  session.status = "PLAYING";
  emit("resumed");
}

export function stop(): void {
  if (session) session.status = "STOPPED";
  session = null;
  emit("stopped");
}

export function setSpeed(speed: number): { speed: number } {
  if (session) session.speed = speed;
  emit("speed", { speed });
  return { speed };
}

export function seek(timestamp: string | number): { cursorTimestamp: string } {
  const ms = typeof timestamp === "number" ? timestamp : Date.parse(timestamp);
  if (session && Number.isFinite(ms)) session.cursorTimestamp = ms;
  emit("seek", { cursorTimestamp: ms });
  return { cursorTimestamp: new Date(ms).toISOString() };
}

/** Cursor persistence — in-memory only; a reload starts the session fresh. */
export function patchSession(patch: { sessionDate?: string; cursorTimestamp?: number }): void {
  if (!session) return;
  if (patch.cursorTimestamp != null) session.cursorTimestamp = patch.cursorTimestamp;
  if (patch.sessionDate) session.sessionDate = patch.sessionDate;
}

/** Test seam. */
export function __resetReplay(): void {
  session = null;
}
