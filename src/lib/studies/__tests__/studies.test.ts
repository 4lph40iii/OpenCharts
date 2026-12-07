import { describe, expect, it } from "vitest";
import type { Bar } from "../bars.ts";
import { segmentBy } from "../bars.ts";
import { keyLevels } from "../levels.ts";
import { DEFAULT_SESSIONS, inSession, sessionBoxes } from "../sessions.ts";
import { dayKey, nyMinuteOfDay, nyOffsetSec, weekKey } from "../time.ts";
import { computeProfile } from "../volumeProfile.ts";

const bar = (time: number, low: number, high: number, volume = 1, open = low, close = high): Bar => ({
  time,
  open,
  high,
  low,
  close,
  volume,
});
const T = (iso: string) => Date.parse(iso) / 1000;

describe("time", () => {
  it("knows New York's offset across daylight saving", () => {
    expect(nyOffsetSec(T("2026-01-15T12:00:00Z"))).toBe(-5 * 3600);
    expect(nyOffsetSec(T("2026-07-15T12:00:00Z"))).toBe(-4 * 3600);
    expect(nyMinuteOfDay(T("2026-07-15T12:30:00Z"))).toBe(8 * 60 + 30);
  });

  it("rolls the FX day at 17:00 New York", () => {
    // 16:59 and 17:00 NY on a Tuesday in summer (UTC−4).
    expect(dayKey(T("2026-07-14T20:59:00Z"), "ny17")).toBe("2026-07-14");
    expect(dayKey(T("2026-07-14T21:00:00Z"), "ny17")).toBe("2026-07-15");
    expect(dayKey(T("2026-07-14T21:00:00Z"), "utc")).toBe("2026-07-14");
    // Sunday evening opens Monday's week.
    expect(weekKey(T("2026-07-12T22:00:00Z"), "ny17")).toBe("2026-07-13");
  });
});

describe("segmentBy", () => {
  it("groups consecutive bars by key", () => {
    const bars = [1, 2, 3, 4, 5].map((t) => bar(t, 1, 2));
    expect(segmentBy(bars, (b) => (b.time < 3 ? "a" : "b"))).toEqual([
      { key: "a", from: 0, to: 2 },
      { key: "b", from: 2, to: 5 },
    ]);
  });
});

describe("computeProfile", () => {
  it("finds the POC and a 70% value area around it", () => {
    // 10 rows from 0 to 10; heavy volume at 4–6.
    const bars = [bar(0, 0, 10, 10), bar(1, 4, 6, 100), bar(2, 5, 6, 50)];
    const p = computeProfile(bars, 0, 3, { rows: 10 })!;
    expect(p.poc).toBeCloseTo(5.5);
    expect(p.total).toBeCloseTo(160);
    expect(p.val).toBeGreaterThanOrEqual(4);
    expect(p.vah).toBeLessThanOrEqual(7);
    const inVa = p.rows.slice(p.vaFrom, p.vaTo + 1).reduce((s, r) => s + r.value, 0);
    expect(inVa / p.total).toBeGreaterThanOrEqual(0.7);
  });

  it("counts time at price when the feed has no volume", () => {
    const bars = [bar(0, 0, 2, 0), bar(1, 1, 2, 0), bar(2, 1, 2, 0)];
    const p = computeProfile(bars, 0, 3, { rows: 2 })!;
    expect(p.rows.map((r) => r.value)).toEqual([1, 3]);
  });
});

describe("sessionBoxes", () => {
  it("boxes each session with its range and notes when it is taken", () => {
    const start = T("2026-07-14T06:00:00Z"); // 02:00 NY, London open
    const bars: Bar[] = [];
    for (let i = 0; i < 6 * 4; i++) {
      // 15m bars from 02:00 to 08:00 NY
      const t = start + i * 900;
      const p = i < 12 ? 100 + (i % 3) : i === 20 ? 110 : 101;
      bars.push(bar(t, p - 1, p + 1));
    }
    const london = sessionBoxes(bars, DEFAULT_SESSIONS, 900).filter((b) => b.session.id === "london");
    expect(london).toHaveLength(1);
    expect(london[0]!.to - london[0]!.from).toBe(12);
    expect(london[0]!.high).toBe(103);
    expect(london[0]!.highTakenAt).toBe(20);
    expect(london[0]!.lowTakenAt).toBeNull();
  });

  it("handles sessions across midnight and skips daily charts", () => {
    expect(inSession(23 * 60, { start: 22 * 60, end: 2 * 60 })).toBe(true);
    expect(inSession(60, { start: 22 * 60, end: 2 * 60 })).toBe(true);
    expect(inSession(3 * 60, { start: 22 * 60, end: 2 * 60 })).toBe(false);
    expect(sessionBoxes([bar(0, 1, 2)], DEFAULT_SESSIONS, 86400)).toEqual([]);
  });
});

describe("keyLevels", () => {
  it("derives day, week and month levels from daily bars", () => {
    const days = ["2026-06-29", "2026-06-30", "2026-07-01", "2026-07-02"].map((d, i) =>
      bar(T(`${d}T00:00:00Z`), 10 + i, 20 + i, 1, 15 + i, 16 + i),
    );
    const lv = Object.fromEntries(keyLevels(days).map((l) => [l.id, l.price]));
    expect(lv.DO).toBe(18);
    expect(lv.PDH).toBe(22);
    expect(lv.PDL).toBe(12);
    expect(lv.PD50).toBe(17);
    // Week of Jun 29 is still the current week: no previous week.
    expect(lv.WO).toBe(15);
    expect(lv.PWH).toBeUndefined();
    // July started on the 1st.
    expect(lv.MO).toBe(17);
    expect(lv.PMH).toBe(21);
    expect(lv.PML).toBe(10);
  });

  it("keys broker daily bars stamped before UTC midnight to the right day", () => {
    const b1 = bar(T("2026-06-30T22:00:00Z"), 1, 2); // Jul 1 on a UTC+2 server
    const b2 = bar(T("2026-07-01T22:00:00Z"), 3, 4); // Jul 2
    const lv = Object.fromEntries(keyLevels([b1, b2]).map((l) => [l.id, l.price]));
    expect(lv.PDH).toBe(2);
    expect(lv.MO).toBe(1);
  });
});
