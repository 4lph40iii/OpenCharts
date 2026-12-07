import { useState } from "react";
import { Play, Pause, Square } from "lucide-react";
import { cn, toLocalDateString } from "../../lib/utils.ts";
import { useTradingStore } from "../../services/store.tsx";
import { api } from "../../services/api.ts";
import { safeSession } from "../../lib/safe-storage.ts";
import { toast } from "../../services/toast.ts";
import type { Timeframe } from "./constants.ts";

const SPEED_OPTIONS = [0.5, 1, 2, 5, 10] as const;
type Speed = (typeof SPEED_OPTIONS)[number];

function formatReplayTime(epochMs: number): string {
  const d = new Date(epochMs);
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const time = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${date} ${time}`;
}

export function ReplayHUD({
  accountId,
  symbol,
  timeframe,
}: {
  accountId: string;
  /** Charted symbol and timeframe: what the replay plays. */
  symbol: string;
  timeframe: string;
}) {
  const { isReplaying, replayPaused, replaySpeed, replayCursorTimestamp, setReplaySessionDate } =
    useTradingStore();

  const storageKey = `replay_session_date_${accountId}`;
  const [sessionDate, setSessionDate] = useState<string>(
    () => safeSession.getItem(storageKey) ?? toLocalDateString(),
  );

  const handleDateChange = (date: string) => {
    setSessionDate(date);
    safeSession.setItem(storageKey, date);
  };

  const [starting, setStarting] = useState(false);
  const handleStart = () => {
    if (starting) return;
    setStarting(true);
    useTradingStore.setState({ replayTimeframe: timeframe as Timeframe });
    setReplaySessionDate(sessionDate);
    api
      .replayStart(accountId, sessionDate, replaySpeed, symbol, timeframe)
      .catch((err: unknown) => {
        toast.error(
          "Replay unavailable",
          err instanceof Error ? err.message : "Could not load history for this date",
        );
      })
      .finally(() => setStarting(false));
  };

  const handlePause = () => {
    api.replayPause(accountId, sessionDate).catch(() => null);
  };

  const handleResume = () => {
    api.replayResume(accountId, sessionDate).catch(() => null);
  };

  const handleStop = () => {
    api.replayStop(accountId, sessionDate).catch(() => null);
  };

  const handleSpeed = (speed: Speed) => {
    // Before a replay starts, just remember the choice for when it does.
    if (!isReplaying) {
      useTradingStore.setState({ replaySpeed: speed });
      return;
    }
    api.replaySetSpeed(accountId, sessionDate, speed).catch(() => null);
  };

  return (
    <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-orange-500/10 border border-orange-500/30 shrink-0">
      <span className="text-orange-500 text-[10px] font-bold tracking-wider uppercase hidden sm:inline">
        Replay
      </span>

      {!isReplaying ? (
        <input
          type="date"
          value={sessionDate}
          onChange={(e) => handleDateChange(e.target.value)}
          max={toLocalDateString()}
          className="text-[11px] bg-transparent border border-border rounded px-1 py-0 text-foreground w-[7.5rem] tabular-nums"
        />
      ) : (
        replayCursorTimestamp != null && (
          <span className="text-[11px] font-mono text-orange-400 tabular-nums">
            {formatReplayTime(replayCursorTimestamp)}
          </span>
        )
      )}

      {!isReplaying ? (
        <button
          onClick={handleStart}
          disabled={starting}
          title={`Start Replay: play ${symbol} on ${timeframe} from this date`}
          aria-label="Start Replay"
          className="p-0.5 rounded hover:bg-orange-500/20 text-orange-500 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
        </button>
      ) : replayPaused ? (
        <button
          onClick={handleResume}
          title="Resume"
          className="p-0.5 rounded hover:bg-orange-500/20 text-orange-500"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
        </button>
      ) : (
        <button
          onClick={handlePause}
          title="Pause"
          className="p-0.5 rounded hover:bg-orange-500/20 text-orange-500"
        >
          <Pause className="h-3.5 w-3.5 fill-current" />
        </button>
      )}

      {isReplaying && (
        <button
          onClick={handleStop}
          title="Stop Replay"
          className="p-0.5 rounded hover:bg-red-500/20 text-red-400"
        >
          <Square className="h-3.5 w-3.5 fill-current" />
        </button>
      )}

      <div className="flex items-center gap-0.5">
        {SPEED_OPTIONS.map((s) => (
          <button
            key={s}
            onClick={() => handleSpeed(s)}
            title={`${s} bar${s === 1 ? "" : "s"} per second`}
            className={cn(
              "px-1 py-0.5 rounded text-[10px] font-medium transition-all",
              replaySpeed === s
                ? "bg-orange-500 text-white"
                : "text-muted-foreground hover:bg-orange-500/20 hover:text-orange-500",
            )}
          >
            {s}x
          </button>
        ))}
      </div>
    </div>
  );
}
