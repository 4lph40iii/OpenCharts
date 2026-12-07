import { useMemo, useState } from "react";
import { BarChart3, BookOpen, Download, List, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn, formatCurrency } from "@/lib/utils";
import { formatPrice } from "../../hyperliquid/ui/format.ts";
import type {
  CreateJournalEntryInput,
  JournalEntry,
  UpdateJournalEntryInput,
} from "../../services/api/journal.ts";
import {
  computeStats,
  downloadJournalCsv,
  entryTime,
  filterEntries,
  formatDuration,
  holdMs,
  PERIOD_LABELS,
  rMultiple,
  type JournalPeriod,
} from "../../services/journal/stats.ts";

const EMOTIONS = ["Calm", "Confident", "Anxious", "Greedy", "Fearful", "FOMO", "Revenge", "Bored"] as const;
const SETUPS = ["Breakout", "Pullback", "Reversal", "Range", "Trend", "News", "Scalp", "Other"] as const;
const REASON_LABEL: Record<string, string> = {
  manual: "Manual",
  "stop-loss": "Stop-loss",
  "take-profit": "Take-profit",
};

interface TradeJournalPanelProps {
  entries: JournalEntry[];
  isLoading: boolean;
  accountId: string | null;
  onCreateEntry: (data: CreateJournalEntryInput) => void;
  onUpdateEntry: (id: string, data: UpdateJournalEntryInput) => void;
  onDeleteEntry: (id: string) => void;
}

type View = "trades" | "stats";

function signed(n: number): string {
  if (n === 0) return formatCurrency(0);
  return `${n > 0 ? "+" : ""}${formatCurrency(n)}`;
}

/** A loss shown as a negative amount, without "-$0.00". */
function negative(n: number): string {
  return n ? formatCurrency(-n) : formatCurrency(0);
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function TradeJournalPanel({
  entries,
  isLoading,
  accountId,
  onCreateEntry,
  onUpdateEntry,
  onDeleteEntry,
}: TradeJournalPanelProps) {
  const [view, setView] = useState<View>("trades");
  const [period, setPeriod] = useState<JournalPeriod>("all");
  const [symbol, setSymbol] = useState<string>("");
  const [editing, setEditing] = useState<JournalEntry | "new" | null>(null);

  const symbols = useMemo(
    () => [...new Set(entries.map((e) => e.symbolName).filter((s): s is string => !!s))].sort(),
    [entries],
  );
  const filtered = useMemo(
    () =>
      filterEntries(entries, { period, symbol: symbol || null }).sort(
        (a, b) => entryTime(b) - entryTime(a),
      ),
    [entries, period, symbol],
  );
  const stats = useMemo(() => computeStats(filtered), [filtered]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
        Loading journal...
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-secondary flex-wrap">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 mr-1">
          <BookOpen className="h-3 w-3" />
          Journal
        </h3>
        <div className="flex rounded border border-border overflow-hidden" role="tablist">
          {(
            [
              ["trades", "Trades", List],
              ["stats", "Stats", BarChart3],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              role="tab"
              aria-selected={view === key}
              onClick={() => setView(key)}
              className={cn(
                "flex items-center gap-1 px-2 py-0.5 text-[10px]",
                view === key ? "bg-primary text-primary-foreground" : "hover:bg-background",
              )}
            >
              <Icon className="h-3 w-3" /> {label}
            </button>
          ))}
        </div>
        <select
          aria-label="Period"
          value={period}
          onChange={(e) => setPeriod(e.target.value as JournalPeriod)}
          className="text-[10px] h-6 py-0"
        >
          {(Object.keys(PERIOD_LABELS) as JournalPeriod[]).map((p) => (
            <option key={p} value={p}>
              {PERIOD_LABELS[p]}
            </option>
          ))}
        </select>
        <select
          aria-label="Symbol"
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          className="text-[10px] h-6 py-0 max-w-[120px]"
        >
          <option value="">All symbols</option>
          {symbols.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <span className="text-[10px] text-muted-foreground">
          {stats.trades} trades ·{" "}
          <span className={stats.totalPnl >= 0 ? "text-buy" : "text-sell"}>{signed(stats.totalPnl)}</span>
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={() => downloadJournalCsv(filtered)}
            disabled={filtered.length === 0}
            className="flex items-center gap-1 px-2 py-0.5 text-[10px] rounded border border-border hover:bg-background disabled:opacity-40"
            title="Download the entries shown as a CSV spreadsheet"
          >
            <Download className="h-3 w-3" /> Export CSV
          </button>
          <button
            onClick={() => setEditing("new")}
            className="flex items-center gap-1 px-2 py-0.5 text-[10px] rounded bg-primary/10 text-primary hover:bg-primary/20"
          >
            <Plus className="h-3 w-3" /> Manual entry
          </button>
        </div>
      </div>

      {editing && (
        <EntryForm
          key={editing === "new" ? "new" : editing.id}
          entry={editing === "new" ? null : editing}
          onCancel={() => setEditing(null)}
          onSave={(data) => {
            if (editing === "new") {
              if (accountId) onCreateEntry({ ...data, accountId } as CreateJournalEntryInput);
            } else {
              onUpdateEntry(editing.id, data);
            }
            setEditing(null);
          }}
        />
      )}

      <div className="flex-1 overflow-auto">
        {view === "stats" ? (
          <StatsView stats={stats} />
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-1 py-6">
            <BookOpen className="h-7 w-7 opacity-30" />
            <span>No trades in this period yet</span>
            <span className="text-[10px]">
              Every trade you close is logged here automatically. Click the pencil to add notes.
            </span>
          </div>
        ) : (
          <table className="w-full">
            <thead className="sticky top-0 bg-card text-[10px] uppercase tracking-wider text-muted-foreground">
              <tr className="border-b border-border">
                {["Closed", "Symbol", "Side", "Qty", "Entry", "Exit", "P&L", "R", "Hold", "Exit by", "Setup / notes", ""].map(
                  (h) => (
                    <th key={h} className="px-2 py-1 text-left font-medium whitespace-nowrap">
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/30">
              {filtered.map((e) => {
                const r = rMultiple(e);
                return (
                  <tr key={e.id} className="hover:bg-secondary/30 group align-top">
                    <td className="px-2 py-1 whitespace-nowrap text-muted-foreground">
                      {shortDate(e.closedAt ?? e.createdAt)}
                    </td>
                    <td className="px-2 py-1 font-semibold whitespace-nowrap">{e.symbolName ?? "—"}</td>
                    <td className={cn("px-2 py-1", e.side === "BUY" ? "text-buy" : "text-sell")}>
                      {e.side === "BUY" ? "Long" : e.side === "SELL" ? "Short" : "—"}
                    </td>
                    <td className="px-2 py-1 font-mono">{e.quantity ?? "—"}</td>
                    <td className="px-2 py-1 font-mono">{formatPrice(e.entryPrice)}</td>
                    <td className="px-2 py-1 font-mono">{formatPrice(e.exitPrice)}</td>
                    <td
                      className={cn(
                        "px-2 py-1 font-mono font-semibold whitespace-nowrap",
                        e.pnl == null ? "" : e.pnl >= 0 ? "text-buy" : "text-sell",
                      )}
                    >
                      {e.pnl == null ? "—" : signed(e.pnl)}
                    </td>
                    <td className="px-2 py-1 font-mono">{r == null ? "—" : `${r.toFixed(2)}R`}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{formatDuration(holdMs(e))}</td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      {e.closeReason ? (REASON_LABEL[e.closeReason] ?? e.closeReason) : e.auto ? "—" : "Manual entry"}
                    </td>
                    <td className="px-2 py-1 max-w-[320px]">
                      <div className="flex flex-wrap items-center gap-1">
                        {e.setupType && (
                          <span className="px-1 rounded bg-primary/10 text-primary text-[9px]">{e.setupType}</span>
                        )}
                        {e.emotion && (
                          <span className="px-1 rounded bg-accent/10 text-accent text-[9px]">{e.emotion}</span>
                        )}
                        {e.rating ? <span className="text-yellow-400 text-[10px]">{"★".repeat(e.rating)}</span> : null}
                        {e.tags.map((t) => (
                          <span key={t} className="px-1 rounded bg-secondary text-[9px] text-muted-foreground">
                            {t}
                          </span>
                        ))}
                      </div>
                      {e.notes && <p className="text-[11px] text-foreground/80 truncate" title={e.notes}>{e.notes}</p>}
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      <button
                        onClick={() => setEditing(e)}
                        className="p-0.5 rounded hover:bg-secondary"
                        aria-label="Edit notes"
                        title="Add setup, emotion, rating and notes"
                      >
                        <Pencil className="h-3 w-3 text-muted-foreground" />
                      </button>
                      <button
                        onClick={() => {
                          if (window.confirm("Delete this journal entry?")) onDeleteEntry(e.id);
                        }}
                        className="p-0.5 rounded hover:bg-destructive/20 opacity-0 group-hover:opacity-100"
                        aria-label="Delete entry"
                      >
                        <Trash2 className="h-3 w-3 text-destructive" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ── Stats view ─────────────────────────────────────────────

function Tile({ label, value, tone }: { label: string; value: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded border border-border/60 bg-secondary/40 px-2.5 py-1.5 min-w-0">
      <div className="text-[9px] uppercase tracking-wider text-muted-foreground truncate">{label}</div>
      <div
        className={cn(
          "font-mono text-sm font-semibold truncate",
          tone === "good" && "text-buy",
          tone === "bad" && "text-sell",
        )}
      >
        {value}
      </div>
    </div>
  );
}

function StatsView({ stats: s }: { stats: ReturnType<typeof computeStats> }) {
  if (s.trades === 0) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground py-6">
        Close some trades to see your statistics.
      </div>
    );
  }
  const pf =
    s.profitFactor == null ? "—" : s.profitFactor === Infinity ? "∞" : s.profitFactor.toFixed(2);
  const tone = (n: number) => (n > 0 ? "good" : n < 0 ? "bad" : undefined);
  return (
    <div className="p-2 flex gap-3 flex-col lg:flex-row">
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-1.5 flex-1 content-start">
        <Tile label="Net P&L" value={signed(s.totalPnl)} tone={tone(s.totalPnl)} />
        <Tile label={`Win rate (${s.wins}W / ${s.losses}L)`} value={`${(s.winRate * 100).toFixed(1)}%`} />
        <Tile label="Profit factor" value={pf} tone={s.profitFactor != null ? tone(s.profitFactor - 1) : undefined} />
        <Tile label="Expectancy / trade" value={signed(s.expectancy)} tone={tone(s.expectancy)} />
        <Tile label="Avg win" value={formatCurrency(s.avgWin)} tone={s.avgWin ? "good" : undefined} />
        <Tile label="Avg loss" value={negative(s.avgLoss)} tone={s.avgLoss ? "bad" : undefined} />
        <Tile label="Best trade" value={signed(s.best)} tone={tone(s.best)} />
        <Tile label="Worst trade" value={signed(s.worst)} tone={tone(s.worst)} />
        <Tile
          label={`Avg R (${s.rTrades} with stop)`}
          value={s.avgR == null ? "—" : `${s.avgR.toFixed(2)}R`}
          tone={s.avgR != null ? tone(s.avgR) : undefined}
        />
        <Tile label="Max drawdown" value={negative(s.maxDrawdown)} tone={s.maxDrawdown ? "bad" : undefined} />
        <Tile label="Streaks (win / loss)" value={`${s.maxWinStreak} / ${s.maxLossStreak}`} />
        <Tile label="Avg hold time" value={formatDuration(s.avgHoldMs)} />
      </div>
      <div className="lg:w-[300px] shrink-0">
        <div className="text-[9px] uppercase tracking-wider text-muted-foreground mb-1">By symbol</div>
        <table className="w-full">
          <thead className="text-[9px] uppercase text-muted-foreground">
            <tr>
              <th className="text-left font-medium py-0.5">Symbol</th>
              <th className="text-right font-medium">Trades</th>
              <th className="text-right font-medium">Win %</th>
              <th className="text-right font-medium">P&L</th>
            </tr>
          </thead>
          <tbody>
            {s.bySymbol.map((row) => (
              <tr key={row.symbol} className="border-t border-border/30">
                <td className="py-0.5 font-semibold">{row.symbol}</td>
                <td className="text-right font-mono">{row.trades}</td>
                <td className="text-right font-mono">{(row.winRate * 100).toFixed(0)}%</td>
                <td className={cn("text-right font-mono", row.pnl >= 0 ? "text-buy" : "text-sell")}>
                  {signed(row.pnl)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Add / edit form ────────────────────────────────────────

function EntryForm({
  entry,
  onSave,
  onCancel,
}: {
  entry: JournalEntry | null;
  onSave: (data: Partial<CreateJournalEntryInput> & UpdateJournalEntryInput) => void;
  onCancel: () => void;
}) {
  const isNew = entry == null;
  const [symbolName, setSymbolName] = useState("");
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [entryPrice, setEntryPrice] = useState("");
  const [exitPrice, setExitPrice] = useState("");
  const [pnl, setPnl] = useState("");
  const [setupType, setSetupType] = useState(entry?.setupType ?? "");
  const [emotion, setEmotion] = useState(entry?.emotion ?? "");
  const [rating, setRating] = useState(entry?.rating ?? 0);
  const [tags, setTags] = useState(entry?.tags.join(", ") ?? "");
  const [notes, setNotes] = useState(entry?.notes ?? "");

  const save = () => {
    const base: UpdateJournalEntryInput = {
      setupType,
      emotion,
      rating,
      tags: tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      notes,
    };
    if (!isNew) return onSave(base);
    const num = (v: string) => (v.trim() ? Number(v) : undefined);
    onSave({
      ...base,
      symbolName: symbolName.trim() || undefined,
      side,
      entryPrice: num(entryPrice),
      exitPrice: num(exitPrice),
      pnl: num(pnl),
    });
  };

  const chip = (active: boolean) =>
    cn(
      "px-1.5 py-0.5 rounded text-[10px] border",
      active ? "bg-primary text-primary-foreground border-primary" : "border-border hover:bg-secondary",
    );

  return (
    <div className="px-3 py-2 border-b border-border/50 bg-secondary/30 space-y-2">
      <div className="text-[10px] text-muted-foreground">
        {isNew
          ? "Manual entry (for trades made elsewhere)"
          : `${entry.symbolName ?? ""} ${entry.side === "BUY" ? "long" : "short"} · ${
              entry.pnl != null ? signed(entry.pnl) : ""
            } · ${shortDate(entry.closedAt ?? entry.createdAt)}`}
      </div>
      {isNew && (
        <div className="grid grid-cols-5 gap-1">
          <input value={symbolName} onChange={(e) => setSymbolName(e.target.value)} placeholder="Symbol" aria-label="Symbol" />
          <select value={side} onChange={(e) => setSide(e.target.value as "BUY" | "SELL")} aria-label="Side">
            <option value="BUY">Long</option>
            <option value="SELL">Short</option>
          </select>
          <input type="number" value={entryPrice} onChange={(e) => setEntryPrice(e.target.value)} placeholder="Entry" aria-label="Entry price" />
          <input type="number" value={exitPrice} onChange={(e) => setExitPrice(e.target.value)} placeholder="Exit" aria-label="Exit price" />
          <input type="number" value={pnl} onChange={(e) => setPnl(e.target.value)} placeholder="P&L" aria-label="P&L" />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[10px] text-muted-foreground w-12">Setup</span>
        {SETUPS.map((s) => (
          <button key={s} onClick={() => setSetupType(setupType === s ? "" : s)} className={chip(setupType === s)}>
            {s}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[10px] text-muted-foreground w-12">Emotion</span>
        {EMOTIONS.map((em) => (
          <button key={em} onClick={() => setEmotion(emotion === em ? "" : em)} className={chip(emotion === em)}>
            {em}
          </button>
        ))}
        <span className="text-[10px] text-muted-foreground ml-3">Rating</span>
        {[1, 2, 3, 4, 5].map((r) => (
          <button
            key={r}
            onClick={() => setRating(rating === r ? 0 : r)}
            aria-label={`${r} star${r > 1 ? "s" : ""}`}
            className={r <= rating ? "text-yellow-400" : "text-muted-foreground/30"}
          >
            <Star className="h-3.5 w-3.5" fill={r <= rating ? "currentColor" : "none"} />
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1">
        <input
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder="Tags, comma-separated (e.g. London open, A+)"
          aria-label="Tags"
        />
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="What happened? What did you learn?"
          aria-label="Notes"
          className="col-span-2 min-h-[34px] resize-y"
        />
      </div>
      <div className="flex gap-1">
        <Button size="sm" variant="outline" className="text-[10px] h-6" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" className="text-[10px] h-6" onClick={save}>
          {isNew ? "Save entry" : "Save notes"}
        </Button>
      </div>
    </div>
  );
}
