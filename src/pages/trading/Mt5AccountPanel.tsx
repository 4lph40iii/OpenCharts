import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, KeyRound, X } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import { api } from "../../services/api.ts";
import { toast } from "../../services/toast.ts";
import {
  bridgeKey,
  journalInputFromDeal,
  mt5Account,
  setBridgeKey,
  type Mt5Account,
  type Mt5Position,
} from "../../mt5/account.ts";

const fmt = (v: number, d = 2) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

function Stat({ label, value, tone }: { label: string; value: string; tone?: "buy" | "sell" }) {
  return (
    <div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className={cn("font-mono text-xs", tone === "buy" && "text-buy", tone === "sell" && "text-sell")}>{value}</div>
    </div>
  );
}

/** Where the trade goes, said plainly in every confirmation. */
function accountLabel(a: Mt5Account): string {
  return `${a.mode === "real" ? "REAL-MONEY" : a.mode.toUpperCase()} MT5 account ${a.login} (${a.server})`;
}

/**
 * Your MetaTrader 5 account through the local bridge: balance and equity,
 * open positions, closed trades into the journal, and (only when the bridge
 * allows it) market orders with a confirmation each time.
 */
export function Mt5AccountPanel({
  selectedSymbol,
  accountId,
}: {
  selectedSymbol: string;
  /** The OpenCharts account whose journal receives imported trades. */
  accountId: string | null;
}) {
  const qc = useQueryClient();
  const account = useQuery({ queryKey: ["mt5", "account"], queryFn: mt5Account.account, refetchInterval: 2000, retry: false });
  const positions = useQuery({
    queryKey: ["mt5", "positions"],
    queryFn: mt5Account.positions,
    refetchInterval: 2000,
    retry: false,
    enabled: account.isSuccess,
  });
  const [days, setDays] = useState(30);
  const [importing, setImporting] = useState(false);
  const [key, setKey] = useState(bridgeKey);
  const [volume, setVolume] = useState("0.01");
  const [sl, setSl] = useState("");
  const [tp, setTp] = useState("");
  const [busy, setBusy] = useState(false);

  const a = account.data;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["mt5"] });
  };

  const importHistory = async () => {
    if (!a || !accountId) return;
    setImporting(true);
    try {
      const deals = await mt5Account.deals(Date.now() - days * 86_400_000);
      const before = (await api.getJournalEntries(accountId)).entries.map((e) => e.id);
      const known = new Set(before);
      let added = 0;
      for (const d of deals) {
        const input = journalInputFromDeal(d, accountId, a.login);
        if (known.has(input.id!)) continue;
        await api.createJournalEntry(input);
        added++;
      }
      void qc.invalidateQueries({ queryKey: ["journal"] });
      toast.success("MT5 history", added ? `Added ${added} closed trade${added > 1 ? "s" : ""} to the journal` : "The journal is already up to date");
    } catch (e) {
      toast.error("MT5 history", (e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const send = async (side: "buy" | "sell") => {
    if (!a) return;
    const vol = parseFloat(volume);
    const slv = sl ? parseFloat(sl) : null;
    const tpv = tp ? parseFloat(tp) : null;
    if (!Number.isFinite(vol) || vol <= 0) {
      toast.warning("MT5 order", "Enter a volume in lots");
      return;
    }
    const msg =
      `Send a MARKET ${side.toUpperCase()} of ${vol} lots ${selectedSymbol}\n` +
      `${slv ? `Stop loss ${slv}\n` : "No stop loss\n"}${tpv ? `Take profit ${tpv}\n` : ""}\n` +
      `to your ${accountLabel(a)}?` +
      (a.mode === "real" ? "\n\nThis uses REAL MONEY." : "");
    if (!window.confirm(msg)) return;
    setBusy(true);
    try {
      const r = await mt5Account.order({ symbol: selectedSymbol, side, volume: vol, sl: slv, tp: tpv });
      toast.success("MT5 order filled", `${side.toUpperCase()} ${r.volume} ${selectedSymbol} @ ${r.price}`);
      refresh();
    } catch (e) {
      toast.error("MT5 order", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const close = async (p: Mt5Position) => {
    if (!a) return;
    if (!window.confirm(`Close ${p.side.toUpperCase()} ${p.volume} ${p.symbol} (#${p.ticket}) on your ${accountLabel(a)}?`)) return;
    try {
      const r = await mt5Account.close(p.ticket);
      toast.success("MT5 position closed", `${p.symbol} @ ${r.price}`);
      refresh();
    } catch (e) {
      toast.error("MT5 close", (e as Error).message);
    }
  };

  const trading = a?.trading.enabled ?? false;

  return (
    <div className="flex flex-col h-full text-xs" data-testid="mt5-account-panel">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-secondary">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">MT5 account</h3>
        {a && (
          <span
            className={cn(
              "px-1.5 py-0.5 rounded text-[10px] font-semibold",
              a.mode === "real" ? "bg-sell/20 text-sell" : "bg-primary/15 text-primary",
            )}
          >
            {a.mode.toUpperCase()}
          </span>
        )}
      </div>

      {account.isError && (
        <div className="p-3 text-muted-foreground space-y-1">
          <p className="text-sell">{(account.error as Error).message}</p>
          <p>Start the OpenCharts MT5 bridge on this computer (start-bridge.bat) with MetaTrader 5 open and logged in.</p>
        </div>
      )}
      {account.isLoading && <p className="p-3 text-muted-foreground">Connecting to the MT5 bridge…</p>}

      {a && (
        <div className="flex-1 overflow-y-auto">
          <div className="px-3 py-2 border-b border-border">
            <div className="text-[11px] mb-2 truncate">
              {a.name ? `${a.name} · ` : ""}
              {a.login} · {a.company}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Stat label={`Balance (${a.currency})`} value={fmt(a.balance)} />
              <Stat label="Equity" value={fmt(a.equity)} />
              <Stat label="Floating P&L" value={fmt(a.profit)} tone={a.profit >= 0 ? "buy" : "sell"} />
              <Stat label="Margin" value={fmt(a.margin)} />
              <Stat label="Free margin" value={fmt(a.freeMargin)} />
              <Stat label="Leverage" value={`1:${a.leverage}`} />
            </div>
          </div>

          <div className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
            Open positions ({positions.data?.length ?? 0})
          </div>
          <ul>
            {(positions.data ?? []).map((p) => (
              <li key={p.ticket} className="flex items-center gap-2 px-3 py-1.5 border-b border-border/60">
                <span className={cn("font-semibold w-8", p.side === "buy" ? "text-buy" : "text-sell")}>
                  {p.side === "buy" ? "BUY" : "SELL"}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="truncate">
                    {p.symbol} <span className="text-muted-foreground">{p.volume} lots @ {p.priceOpen}</span>
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {p.sl ? `SL ${p.sl} ` : ""}
                    {p.tp ? `TP ${p.tp} ` : ""}#{p.ticket}
                  </div>
                </div>
                <span className={cn("font-mono", p.profit + p.swap >= 0 ? "text-buy" : "text-sell")}>
                  {fmt(p.profit + p.swap)}
                </span>
                {trading && (
                  <button
                    onClick={() => void close(p)}
                    className="p-0.5 rounded text-muted-foreground hover:text-sell hover:bg-secondary"
                    title="Close position"
                    aria-label={`Close MT5 position ${p.ticket}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </li>
            ))}
          </ul>

          <div className="px-3 py-2 border-b border-border space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Journal</div>
            <div className="flex items-center gap-1">
              <select
                aria-label="History range"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="h-7 text-xs"
              >
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 90 days</option>
                <option value={365}>Last year</option>
              </select>
              <button
                onClick={() => void importHistory()}
                disabled={importing || !accountId}
                className="flex-1 h-7 rounded bg-secondary hover:bg-secondary/80 flex items-center justify-center gap-1 disabled:opacity-50"
              >
                <Download className="h-3 w-3" />
                {importing ? "Importing…" : "Import closed trades"}
              </button>
            </div>
            <p className="text-[10px] text-muted-foreground leading-snug">
              Adds your closed MT5 trades (net of commission and swap) to the journal and its stats. Trades already
              imported are skipped.
            </p>
          </div>

          <div className="px-3 py-2 space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Trade on MT5</div>
            {!trading ? (
              <p className="text-[11px] text-muted-foreground leading-snug">
                {a.trading.reason ?? "Trading is off."} Orders in the ticket on the left stay on the OpenCharts paper
                account.
              </p>
            ) : (
              <>
                <div className="flex items-center gap-1">
                  <KeyRound className="h-3 w-3 text-muted-foreground" />
                  <input
                    aria-label="Bridge key"
                    type="password"
                    placeholder="Bridge key from the bridge window"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    onBlur={() => setBridgeKey(key)}
                    className="flex-1 min-w-0 h-7 text-[11px] font-mono"
                  />
                </div>
                <div className="grid grid-cols-3 gap-1">
                  <label className="text-[10px] text-muted-foreground">
                    Lots
                    <input
                      aria-label="MT5 volume (lots)"
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={volume}
                      onChange={(e) => setVolume(e.target.value)}
                      className="w-full h-7 text-xs font-mono"
                    />
                  </label>
                  <label className="text-[10px] text-muted-foreground">
                    Stop loss
                    <input
                      aria-label="MT5 stop loss"
                      type="number"
                      step="any"
                      value={sl}
                      onChange={(e) => setSl(e.target.value)}
                      className="w-full h-7 text-xs font-mono"
                    />
                  </label>
                  <label className="text-[10px] text-muted-foreground">
                    Take profit
                    <input
                      aria-label="MT5 take profit"
                      type="number"
                      step="any"
                      value={tp}
                      onChange={(e) => setTp(e.target.value)}
                      className="w-full h-7 text-xs font-mono"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    disabled={busy || !key}
                    onClick={() => {
                      setBridgeKey(key);
                      void send("buy");
                    }}
                    className="h-8 rounded bg-buy text-white font-semibold disabled:opacity-50"
                  >
                    Buy {selectedSymbol}
                  </button>
                  <button
                    disabled={busy || !key}
                    onClick={() => {
                      setBridgeKey(key);
                      void send("sell");
                    }}
                    className="h-8 rounded bg-sell text-white font-semibold disabled:opacity-50"
                  >
                    Sell {selectedSymbol}
                  </button>
                </div>
                <p className={cn("text-[10px] leading-snug", a.mode === "real" ? "text-sell" : "text-muted-foreground")}>
                  Market orders go straight to your {a.mode === "real" ? "REAL-MONEY" : a.mode} MT5 account after you
                  confirm each one.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
