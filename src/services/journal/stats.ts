import type { JournalEntry } from "../api/journal.ts";

/**
 * Trade-journal analytics. Pure functions over journal entries so they are
 * easy to test and reuse; only entries with a P&L count as trades.
 */

export type JournalPeriod = "all" | "today" | "7d" | "30d" | "90d";

export const PERIOD_LABELS: Record<JournalPeriod, string> = {
  all: "All time",
  today: "Today",
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
};

/** When the trade happened: its close time, else when it was logged. */
export function entryTime(e: Pick<JournalEntry, "closedAt" | "createdAt">): number {
  const t = Date.parse(e.closedAt ?? e.createdAt);
  return Number.isFinite(t) ? t : 0;
}

export function filterEntries(
  entries: readonly JournalEntry[],
  opts: { period?: JournalPeriod; symbol?: string | null; now?: number } = {},
): JournalEntry[] {
  const now = opts.now ?? Date.now();
  let from = -Infinity;
  if (opts.period === "today") {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    from = d.getTime();
  } else if (opts.period === "7d") from = now - 7 * 86_400_000;
  else if (opts.period === "30d") from = now - 30 * 86_400_000;
  else if (opts.period === "90d") from = now - 90 * 86_400_000;
  return entries.filter(
    (e) => entryTime(e) >= from && (!opts.symbol || e.symbolName === opts.symbol),
  );
}

/** Risk in money at entry: distance to the stop × size. Null without a stop. */
export function riskOf(e: JournalEntry): number | null {
  if (e.stopLoss == null || e.entryPrice == null || e.quantity == null) return null;
  const risk = Math.abs(e.entryPrice - e.stopLoss) * e.quantity * (e.contractSize ?? 1);
  return risk > 0 ? risk : null;
}

/** P&L in multiples of the initial risk (R). Null without a stop. */
export function rMultiple(e: JournalEntry): number | null {
  const risk = riskOf(e);
  return risk == null || e.pnl == null ? null : e.pnl / risk;
}

export function holdMs(e: JournalEntry): number | null {
  if (!e.openedAt || !e.closedAt) return null;
  const ms = Date.parse(e.closedAt) - Date.parse(e.openedAt);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

export interface SymbolStats {
  symbol: string;
  trades: number;
  wins: number;
  winRate: number;
  pnl: number;
}

export interface JournalStats {
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  /** 0–1. */
  winRate: number;
  totalPnl: number;
  grossProfit: number;
  grossLoss: number;
  /** Gross profit / gross loss; Infinity with wins and no losses, null with no trades. */
  profitFactor: number | null;
  avgWin: number;
  avgLoss: number;
  /** Average P&L per trade. */
  expectancy: number;
  best: number;
  worst: number;
  maxWinStreak: number;
  maxLossStreak: number;
  /** Average R over trades that had a stop-loss; null if none did. */
  avgR: number | null;
  rTrades: number;
  avgHoldMs: number | null;
  /** Worst peak-to-trough fall of cumulative P&L (a positive number). */
  maxDrawdown: number;
  bySymbol: SymbolStats[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function computeStats(entries: readonly JournalEntry[]): JournalStats {
  const trades = entries
    .filter((e) => e.pnl != null && Number.isFinite(e.pnl))
    .sort((a, b) => entryTime(a) - entryTime(b));

  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let best = 0;
  let worst = 0;
  let streakW = 0;
  let streakL = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let rSum = 0;
  let rTrades = 0;
  let holdSum = 0;
  let holdN = 0;
  let cum = 0;
  let peak = 0;
  let maxDrawdown = 0;
  const symbols = new Map<string, SymbolStats>();

  trades.forEach((e, i) => {
    const pnl = e.pnl as number;
    if (pnl > 0) {
      wins += 1;
      grossProfit += pnl;
      streakW += 1;
      streakL = 0;
    } else if (pnl < 0) {
      losses += 1;
      grossLoss += -pnl;
      streakL += 1;
      streakW = 0;
    } else {
      breakeven += 1;
      streakW = 0;
      streakL = 0;
    }
    maxWinStreak = Math.max(maxWinStreak, streakW);
    maxLossStreak = Math.max(maxLossStreak, streakL);
    best = i === 0 ? pnl : Math.max(best, pnl);
    worst = i === 0 ? pnl : Math.min(worst, pnl);

    const r = rMultiple(e);
    if (r != null) {
      rSum += r;
      rTrades += 1;
    }
    const hold = holdMs(e);
    if (hold != null) {
      holdSum += hold;
      holdN += 1;
    }

    cum += pnl;
    peak = Math.max(peak, cum);
    maxDrawdown = Math.max(maxDrawdown, peak - cum);

    const name = e.symbolName || "—";
    const s = symbols.get(name) ?? { symbol: name, trades: 0, wins: 0, winRate: 0, pnl: 0 };
    s.trades += 1;
    if (pnl > 0) s.wins += 1;
    s.pnl += pnl;
    symbols.set(name, s);
  });

  const n = trades.length;
  return {
    trades: n,
    wins,
    losses,
    breakeven,
    winRate: n ? wins / n : 0,
    totalPnl: round2(grossProfit - grossLoss),
    grossProfit: round2(grossProfit),
    grossLoss: round2(grossLoss),
    profitFactor: n === 0 ? null : grossLoss === 0 ? (grossProfit > 0 ? Infinity : null) : grossProfit / grossLoss,
    avgWin: wins ? round2(grossProfit / wins) : 0,
    avgLoss: losses ? round2(grossLoss / losses) : 0,
    expectancy: n ? round2((grossProfit - grossLoss) / n) : 0,
    best: round2(best),
    worst: round2(worst),
    maxWinStreak,
    maxLossStreak,
    avgR: rTrades ? rSum / rTrades : null,
    rTrades,
    avgHoldMs: holdN ? holdSum / holdN : null,
    maxDrawdown: round2(maxDrawdown),
    bySymbol: [...symbols.values()]
      .map((s) => ({ ...s, pnl: round2(s.pnl), winRate: s.trades ? s.wins / s.trades : 0 }))
      .sort((a, b) => b.pnl - a.pnl),
  };
}

export function formatDuration(ms: number | null): string {
  if (ms == null) return "—";
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

// ── CSV ────────────────────────────────────────────────────

const CSV_COLUMNS: Array<[string, (e: JournalEntry) => unknown]> = [
  ["Closed", (e) => e.closedAt ?? e.createdAt],
  ["Opened", (e) => e.openedAt ?? ""],
  ["Symbol", (e) => e.symbolName ?? ""],
  ["Side", (e) => e.side ?? ""],
  ["Quantity", (e) => e.quantity ?? ""],
  ["Entry", (e) => e.entryPrice ?? ""],
  ["Exit", (e) => e.exitPrice ?? ""],
  ["Stop loss", (e) => e.stopLoss ?? ""],
  ["Take profit", (e) => e.takeProfit ?? ""],
  ["P&L", (e) => e.pnl ?? ""],
  ["R", (e) => {
    const r = rMultiple(e);
    return r == null ? "" : r.toFixed(2);
  }],
  ["Hold (min)", (e) => {
    const h = holdMs(e);
    return h == null ? "" : Math.round(h / 60_000);
  }],
  ["Exit reason", (e) => e.closeReason ?? ""],
  ["Setup", (e) => e.setupType ?? ""],
  ["Emotion", (e) => e.emotion ?? ""],
  ["Rating", (e) => e.rating ?? ""],
  ["Tags", (e) => e.tags.join("; ")],
  ["Notes", (e) => e.notes],
];

function csvCell(value: unknown): string {
  let s = value == null ? "" : String(value);
  // Spreadsheet apps execute cells starting with these as formulas.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function journalToCsv(entries: readonly JournalEntry[]): string {
  const sorted = [...entries].sort((a, b) => entryTime(b) - entryTime(a));
  const lines = [CSV_COLUMNS.map(([h]) => csvCell(h)).join(",")];
  for (const e of sorted) lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(e))).join(","));
  return lines.join("\r\n") + "\r\n";
}

/** Trigger a browser download of the journal as CSV. */
export function downloadJournalCsv(entries: readonly JournalEntry[], filename?: string): void {
  // BOM so Excel opens UTF-8 correctly.
  const blob = new Blob(["﻿" + journalToCsv(entries)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename ?? `trade-journal-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
