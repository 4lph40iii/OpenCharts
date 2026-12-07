/**
 * Calendar helpers for studies. Sessions are defined in New York time (where
 * the FX day rolls at 17:00), so offsets follow US daylight saving.
 */

export type DayStart = "utc" | "ny17";

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const offsetCache = new Map<number, number>();

/** New York's offset from UTC in seconds (e.g. -14400 in summer), cached per hour. */
export function nyOffsetSec(sec: number): number {
  const hourKey = Math.floor(sec / 3600);
  const hit = offsetCache.get(hourKey);
  if (hit != null) return hit;
  const parts = Object.fromEntries(fmt.formatToParts(new Date(hourKey * 3600_000)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!);
  const off = Math.round((asUtc - hourKey * 3600_000) / 1000);
  if (offsetCache.size > 50_000) offsetCache.clear();
  offsetCache.set(hourKey, off);
  return off;
}

/** Minutes since New York midnight. */
export function nyMinuteOfDay(sec: number): number {
  const local = sec + nyOffsetSec(sec);
  return Math.floor((((local % 86400) + 86400) % 86400) / 60);
}

/** Wall-clock New York time as epoch seconds "pretending to be UTC" (for date maths). */
function nyLocal(sec: number): number {
  return sec + nyOffsetSec(sec);
}

function isoDay(localSec: number): string {
  return new Date(localSec * 1000).toISOString().slice(0, 10);
}

/**
 * The trading day a bar belongs to. "utc": calendar day in UTC (crypto).
 * "ny17": the FX day, which starts at 17:00 New York (so Sunday 17:00 opens Monday).
 */
export function dayKey(sec: number, start: DayStart): string {
  if (start === "utc") return isoDay(sec);
  return isoDay(nyLocal(sec) + 7 * 3600);
}

/** ISO-week key (Monday start) of the trading day. */
export function weekKey(sec: number, start: DayStart): string {
  const day = dayKey(sec, start);
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

export function monthKey(sec: number, start: DayStart): string {
  return dayKey(sec, start).slice(0, 7);
}

/** Crypto trades on UTC days; everything else on the FX day. */
export function dayStartFor(category: string | undefined): DayStart {
  return /crypto/i.test(category ?? "") ? "utc" : "ny17";
}
