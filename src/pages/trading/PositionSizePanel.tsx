import { useEffect, useState } from "react";
import { Calculator } from "lucide-react";
import { positionSize } from "../../lib/positionSize.ts";
import { cn, formatCurrency } from "../../lib/utils.ts";
import { sendOrderDraft } from "../../services/orderDraft.ts";
import type { Symbol } from "../../services/schemas.ts";
import { safeStorage } from "../../lib/safe-storage.ts";
import { getPipDigits } from "./utils.ts";

const PREFS_KEY = "oc:sizer:v1";

interface SizerPrefs {
  riskMode: "percent" | "amount";
  risk: string;
}

function readPrefs(): SizerPrefs {
  const p = safeStorage.getJSON<Partial<SizerPrefs>>(PREFS_KEY, {});
  return {
    riskMode: p.riskMode === "amount" ? "amount" : "percent",
    risk: typeof p.risk === "string" && p.risk ? p.risk : "1",
  };
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</span>
      <div className="mt-0.5">{children}</div>
    </label>
  );
}

/**
 * Position-size calculator: pick how much to risk and where the stop goes, get
 * the trade size. "Use in order ticket" fills the order panel with it.
 * Mount it with `key={symbol}` so a new symbol starts with empty prices.
 */
export function PositionSizePanel({
  symbol,
  symbolInfo,
  tick,
  equity,
  onOpenOrderPanel,
}: {
  symbol: string;
  symbolInfo?: Symbol;
  tick?: { bid: number; ask: number };
  equity: number;
  onOpenOrderPanel: () => void;
}) {
  const digits = getPipDigits(symbolInfo, symbol);
  const [prefs, setPrefs] = useState(readPrefs);
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [equityInput, setEquityInput] = useState("");

  useEffect(() => {
    safeStorage.setJSON(PREFS_KEY, prefs);
  }, [prefs]);

  const mid = tick ? (tick.bid + tick.ask) / 2 : null;
  const entryNum = entry ? parseFloat(entry) : (mid ?? NaN);
  const eq = equityInput ? parseFloat(equityInput) : equity;
  const result = positionSize({
    equity: eq,
    riskMode: prefs.riskMode,
    risk: parseFloat(prefs.risk),
    entry: entryNum,
    stop: parseFloat(stop),
    takeProfit: takeProfit ? parseFloat(takeProfit) : null,
    contractSize: symbolInfo?.contractSize,
    maxLeverage: symbolInfo?.maxLeverage,
  });

  const useInTicket = () => {
    if (!result) return;
    sendOrderDraft({
      symbol,
      side: result.side,
      quantity: result.quantity,
      stopLoss: parseFloat(stop),
      takeProfit: result.rr != null ? parseFloat(takeProfit) : undefined,
      price: entry ? entryNum : undefined,
    });
    onOpenOrderPanel();
  };

  const unit = symbolInfo && symbolInfo.contractSize !== 1 ? "lots" : "units";
  const row = (k: string, v: React.ReactNode, cls?: string) => (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{k}</span>
      <span className={cn("font-mono", cls)}>{v}</span>
    </div>
  );

  return (
    <div className="flex flex-col h-full" data-testid="position-size-panel">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-secondary">
        <h3 className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Calculator className="h-3 w-3" /> Position Size
        </h3>
        <span className="text-xs font-semibold">{symbolInfo?.displayName || symbol}</span>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
        <Field label="Account equity">
          <input
            type="number"
            min="0"
            step="any"
            value={equityInput}
            placeholder={equity.toFixed(2)}
            onChange={(e) => setEquityInput(e.target.value)}
            className="w-full h-7 font-mono"
            aria-label="Account equity"
          />
        </Field>
        <Field label="Risk per trade">
          <div className="flex gap-1">
            <input
              type="number"
              min="0"
              step="any"
              value={prefs.risk}
              onChange={(e) => setPrefs((p) => ({ ...p, risk: e.target.value }))}
              className="flex-1 min-w-0 h-7 font-mono"
              aria-label="Risk"
            />
            <div className="flex rounded border border-border overflow-hidden">
              {(["percent", "amount"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPrefs((p) => ({ ...p, riskMode: m }))}
                  className={cn(
                    "px-2 text-[11px]",
                    prefs.riskMode === m ? "bg-primary text-primary-foreground" : "hover:bg-secondary",
                  )}
                  aria-pressed={prefs.riskMode === m}
                >
                  {m === "percent" ? "%" : "$"}
                </button>
              ))}
            </div>
          </div>
          {prefs.riskMode === "percent" && (
            <div className="flex gap-1 mt-1">
              {["0.25", "0.5", "1", "2"].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setPrefs((p) => ({ ...p, risk: r }))}
                  className={cn(
                    "flex-1 text-[10px] py-0.5 rounded border border-border",
                    prefs.risk === r ? "bg-secondary" : "hover:bg-secondary/50",
                  )}
                >
                  {r}%
                </button>
              ))}
            </div>
          )}
        </Field>
        <Field label="Entry (blank = market)">
          <input
            type="number"
            min="0"
            step="any"
            value={entry}
            placeholder={mid != null ? mid.toFixed(digits) : "Price"}
            onChange={(e) => setEntry(e.target.value)}
            className="w-full h-7 font-mono"
            aria-label="Entry price"
          />
        </Field>
        <Field label="Stop loss">
          <input
            type="number"
            min="0"
            step="any"
            value={stop}
            placeholder="Below entry = long, above = short"
            onChange={(e) => setStop(e.target.value)}
            className="w-full h-7 font-mono"
            aria-label="Stop loss price"
          />
        </Field>
        <Field label="Take profit (optional)">
          <input
            type="number"
            min="0"
            step="any"
            value={takeProfit}
            onChange={(e) => setTakeProfit(e.target.value)}
            className="w-full h-7 font-mono"
            aria-label="Take profit price"
          />
        </Field>

        <div className="rounded border border-border bg-secondary/40 p-2 space-y-1" aria-live="polite">
          {result ? (
            <>
              <div className="flex items-baseline justify-between">
                <span className={cn("font-semibold", result.side === "BUY" ? "text-buy" : "text-sell")}>
                  {result.side === "BUY" ? "Long" : "Short"}
                </span>
                <span className="font-mono text-base font-semibold" data-testid="sizer-quantity">
                  {result.quantity} <span className="text-[10px] text-muted-foreground">{unit}</span>
                </span>
              </div>
              {row("Risk", formatCurrency(result.riskAmount), "text-sell")}
              {row("Stop distance", `${result.stopDistance.toFixed(digits)} (${result.stopPercent.toFixed(2)}%)`)}
              {row("Position value", formatCurrency(result.notional))}
              {result.margin != null && row(`Margin @ ${symbolInfo?.maxLeverage}x`, formatCurrency(result.margin))}
              {row("Leverage on equity", `${result.leverage.toFixed(2)}x`, result.leverage > 10 ? "text-warning" : undefined)}
              {result.rr != null && row("Reward", `${formatCurrency(result.rewardAmount!)} (${result.rr.toFixed(2)}R)`, "text-buy")}
            </>
          ) : (
            <p className="text-muted-foreground">Enter a stop-loss price to get a size.</p>
          )}
        </div>

        <button
          type="button"
          disabled={!result}
          onClick={useInTicket}
          className="w-full h-8 rounded bg-primary text-primary-foreground font-medium disabled:opacity-40 hover:opacity-90"
        >
          Use in order ticket
        </button>
      </div>
    </div>
  );
}
