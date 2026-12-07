import type { Bar } from "./bars.ts";
import { dayKey, nyMinuteOfDay } from "./time.ts";

/**
 * Trading sessions ("killzones"), in New York time. Each occurrence becomes a
 * box with its own high and low; those levels are extended forward until price
 * trades through them.
 */

export interface SessionDef {
  id: string;
  label: string;
  /** Minutes after New York midnight; `end` may be smaller (crosses midnight). */
  start: number;
  end: number;
  color: string;
}

export const DEFAULT_SESSIONS: readonly SessionDef[] = [
  { id: "asia", label: "Asia", start: 20 * 60, end: 24 * 60, color: "#a855f7" },
  { id: "london", label: "London", start: 2 * 60, end: 5 * 60, color: "#3b82f6" },
  { id: "nyam", label: "NY AM", start: 8 * 60 + 30, end: 11 * 60, color: "#f59e0b" },
  { id: "nypm", label: "NY PM", start: 13 * 60 + 30, end: 16 * 60, color: "#10b981" },
];

export function inSession(minute: number, s: Pick<SessionDef, "start" | "end">): boolean {
  return s.start <= s.end ? minute >= s.start && minute < s.end : minute >= s.start || minute < s.end;
}

export interface SessionBox {
  session: SessionDef;
  from: number;
  /** Exclusive bar index. */
  to: number;
  high: number;
  low: number;
  /** Bar index where price first traded above the high after the session, or null. */
  highTakenAt: number | null;
  lowTakenAt: number | null;
}

export function sessionBoxes(
  bars: readonly Bar[],
  sessions: readonly SessionDef[] = DEFAULT_SESSIONS,
  barSeconds = 60,
): SessionBox[] {
  // A session box only makes sense below the daily timeframe.
  if (barSeconds >= 4 * 3600) return [];
  const out: SessionBox[] = [];
  for (const s of sessions) {
    let cur: SessionBox | null = null;
    let curDay = "";
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i]!;
      const inside = inSession(nyMinuteOfDay(b.time), s);
      // Sessions that cross midnight belong to the day they started on.
      const day = dayKey(b.time, "ny17");
      if (inside && cur && (day === curDay || s.start > s.end)) {
        cur.to = i + 1;
        cur.high = Math.max(cur.high, b.high);
        cur.low = Math.min(cur.low, b.low);
        continue;
      }
      if (cur) {
        out.push(cur);
        cur = null;
      }
      if (inside) {
        cur = { session: s, from: i, to: i + 1, high: b.high, low: b.low, highTakenAt: null, lowTakenAt: null };
        curDay = day;
      }
    }
    if (cur) out.push(cur);
  }
  for (const box of out) {
    for (let i = box.to; i < bars.length; i++) {
      const b = bars[i]!;
      if (box.highTakenAt == null && b.high > box.high) box.highTakenAt = i;
      if (box.lowTakenAt == null && b.low < box.low) box.lowTakenAt = i;
      if (box.highTakenAt != null && box.lowTakenAt != null) break;
    }
  }
  return out.sort((a, b) => a.from - b.from);
}
