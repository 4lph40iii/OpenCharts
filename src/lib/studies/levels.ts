import type { Bar } from "./bars.ts";
import { dayKey, monthKey, weekKey } from "./time.ts";

/**
 * Key reference levels from daily bars: today's/this week's/this month's open,
 * the previous period's high, low and 50%.
 */

export interface KeyLevel {
  id: string;
  label: string;
  price: number;
  /** Epoch seconds the level starts from (the current period's start). */
  since: number;
  group: "day" | "week" | "month";
}

interface Agg {
  key: string;
  start: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

function aggregate(daily: readonly Bar[], keyOf: (t: number) => string): Agg[] {
  const out: Agg[] = [];
  for (const b of daily) {
    const key = keyOf(b.time);
    const last = out[out.length - 1];
    if (last && last.key === key) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
    } else {
      out.push({ key, start: b.time, open: b.open, high: b.high, low: b.low, close: b.close });
    }
  }
  return out;
}

export function keyLevels(
  daily: readonly Bar[],
  opts: { groups?: ReadonlyArray<KeyLevel["group"]> } = {},
): KeyLevel[] {
  const groups = new Set(opts.groups ?? ["day", "week", "month"]);
  // Daily bars are one per trading day, stamped near its start (UTC midnight,
  // or e.g. 22:00 UTC for a broker on UTC+2). +12h lands safely inside the day.
  const mid = (t: number) => t + 12 * 3600;
  const days = aggregate(daily, (t) => dayKey(mid(t), "utc"));
  const weeks = aggregate(daily, (t) => weekKey(mid(t), "utc"));
  const months = aggregate(daily, (t) => monthKey(mid(t), "utc"));
  const out: KeyLevel[] = [];
  const add = (group: KeyLevel["group"], periods: Agg[], tag: string, name: string) => {
    if (!groups.has(group)) return;
    const cur = periods[periods.length - 1];
    const prev = periods[periods.length - 2];
    if (cur) out.push({ id: `${tag}O`, label: `${name} open`, price: cur.open, since: cur.start, group });
    if (prev && cur) {
      out.push({ id: `P${tag}H`, label: `Prev ${name.toLowerCase()} high`, price: prev.high, since: cur.start, group });
      out.push({ id: `P${tag}L`, label: `Prev ${name.toLowerCase()} low`, price: prev.low, since: cur.start, group });
      out.push({
        id: `P${tag}50`,
        label: `Prev ${name.toLowerCase()} 50%`,
        price: (prev.high + prev.low) / 2,
        since: cur.start,
        group,
      });
    }
  };
  add("day", days, "D", "Day");
  add("week", weeks, "W", "Week");
  add("month", months, "M", "Month");
  return out;
}
