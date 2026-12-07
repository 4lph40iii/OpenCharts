import { useMemo, useState } from "react";
import { Bell, BellRing, RotateCcw, Trash2 } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import {
  conditionFor,
  usePriceAlerts,
  type AlertCondition,
  type PriceAlert,
} from "../../services/alerts/priceAlerts.ts";
import type { Symbol } from "../../services/schemas.ts";
import { toast } from "../../services/toast.ts";
import { getPipDigits } from "./utils.ts";

type Tick = { bid: number; ask: number };

function label(symbols: readonly Symbol[], name: string): string {
  const s = symbols.find((x) => x.name === name);
  return s?.displayName && s.displayName !== name ? s.displayName : name;
}

/**
 * Price-alert manager: create an alert for any symbol, see which are armed and
 * which have fired, re-arm or delete them.
 */
export function AlertsPanel({
  symbols,
  ticks,
  selectedSymbol,
  onSelect,
}: {
  symbols: readonly Symbol[];
  ticks: Record<string, Tick | undefined>;
  selectedSymbol: string;
  onSelect: (symbol: string) => void;
}) {
  const { alerts, add, remove, rearm, clearTriggered } = usePriceAlerts();
  // Follows the chart's symbol until the trader picks another one.
  const [picked, setSymbol] = useState<string | null>(null);
  const symbol = picked ?? selectedSymbol;
  const [price, setPrice] = useState("");
  const [condition, setCondition] = useState<AlertCondition | "auto">("auto");
  const [note, setNote] = useState("");
  const [notifPerm, setNotifPerm] = useState(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  );

  const mid = (name: string) => {
    const t = ticks[name];
    return t ? (t.bid + t.ask) / 2 : null;
  };
  const info = symbols.find((s) => s.name === symbol);
  const digits = getPipDigits(info, symbol);
  const current = mid(symbol);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const target = parseFloat(price);
    if (!symbol || !Number.isFinite(target) || target <= 0) {
      toast.warning("Price alert", "Enter a price above zero");
      return;
    }
    const cond = condition === "auto" ? conditionFor(target, current) : condition;
    add({ symbol, price: target, condition: cond, note });
    toast.success("Alert saved", `${label(symbols, symbol)} ${cond} ${target}`);
    setPrice("");
    setNote("");
    setSymbol(null);
  };

  const armed = alerts.filter((a) => !a.triggeredAt);
  const fired = alerts.filter((a) => a.triggeredAt);
  const sortedSymbols = useMemo(
    () => [...symbols].sort((a, b) => label(symbols, a.name).localeCompare(label(symbols, b.name))),
    [symbols],
  );

  const row = (a: PriceAlert) => {
    const now = mid(a.symbol);
    const d = getPipDigits(symbols.find((s) => s.name === a.symbol), a.symbol);
    const away = now != null ? ((a.price - now) / now) * 100 : null;
    return (
      <li
        key={a.id}
        className={cn(
          "group flex items-start gap-2 px-3 py-1.5 border-b border-border/60 text-xs",
          a.triggeredAt && "opacity-70",
        )}
      >
        {a.triggeredAt ? (
          <BellRing className="h-3.5 w-3.5 mt-0.5 text-warning shrink-0" />
        ) : (
          <Bell className="h-3.5 w-3.5 mt-0.5 text-primary shrink-0" />
        )}
        <button className="flex-1 min-w-0 text-left" onClick={() => onSelect(a.symbol)} title="Show on chart">
          <div className="flex items-baseline gap-1">
            <span className="font-semibold truncate">{label(symbols, a.symbol)}</span>
            <span className="text-muted-foreground">{a.condition === "above" ? "≥" : "≤"}</span>
            <span className="font-mono">{a.price.toFixed(d)}</span>
          </div>
          <div className="text-[10px] text-muted-foreground truncate">
            {a.triggeredAt
              ? `Fired ${new Date(a.triggeredAt).toLocaleString()}${a.triggeredPrice != null ? ` at ${a.triggeredPrice.toFixed(d)}` : ""}`
              : now != null
                ? `Now ${now.toFixed(d)} · ${away! >= 0 ? "+" : ""}${away!.toFixed(2)}% away`
                : "Waiting for price…"}
            {a.note ? ` · ${a.note}` : ""}
          </div>
        </button>
        {a.triggeredAt && (
          <button
            onClick={() => rearm(a.id, now)}
            className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-secondary"
            title="Re-arm"
            aria-label={`Re-arm alert ${a.symbol} ${a.price}`}
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        )}
        <button
          onClick={() => remove(a.id)}
          className="p-0.5 rounded text-muted-foreground hover:text-sell hover:bg-secondary"
          title="Delete"
          aria-label={`Delete alert ${a.symbol} ${a.price}`}
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </li>
    );
  };

  return (
    <div className="flex flex-col h-full" data-testid="alerts-panel">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-secondary">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Price Alerts</h3>
        {notifPerm === "default" && (
          <button
            className="text-[10px] text-primary hover:underline"
            onClick={() => void Notification.requestPermission().then(setNotifPerm)}
            title="Get a system notification when an alert fires while this tab is in the background"
          >
            Enable notifications
          </button>
        )}
      </div>

      <form onSubmit={submit} className="p-3 space-y-2 border-b border-border">
        <select
          aria-label="Alert symbol"
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          className="w-full h-7 text-xs"
        >
          {!symbols.some((s) => s.name === symbol) && <option value={symbol}>{symbol}</option>}
          {sortedSymbols.map((s) => (
            <option key={s.name} value={s.name}>
              {label(symbols, s.name)}
            </option>
          ))}
        </select>
        <div className="flex gap-1">
          <select
            aria-label="Alert condition"
            value={condition}
            onChange={(e) => setCondition(e.target.value as AlertCondition | "auto")}
            className="h-7 text-xs w-[92px]"
          >
            <option value="auto">Crosses</option>
            <option value="above">Above</option>
            <option value="below">Below</option>
          </select>
          <input
            aria-label="Alert price"
            type="number"
            step="any"
            min="0"
            placeholder={current != null ? current.toFixed(digits) : "Price"}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className="flex-1 min-w-0 h-7 text-xs font-mono"
          />
        </div>
        <input
          aria-label="Alert note"
          placeholder="Note (optional)"
          value={note}
          maxLength={120}
          onChange={(e) => setNote(e.target.value)}
          className="w-full h-7 text-xs"
        />
        <button
          type="submit"
          className="w-full h-7 rounded bg-primary text-primary-foreground text-xs font-medium hover:opacity-90"
        >
          Add alert
        </button>
        <p className="text-[10px] text-muted-foreground leading-snug">
          Alerts are saved on this device and fire while the app is open. Tip: right-click the chart to
          drop an alert line at a price.
        </p>
      </form>

      <div className="flex-1 overflow-y-auto">
        {alerts.length === 0 && (
          <p className="p-4 text-center text-xs text-muted-foreground">No alerts yet.</p>
        )}
        {armed.length > 0 && (
          <>
            <div className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
              Active ({armed.length})
            </div>
            <ul>{armed.map(row)}</ul>
          </>
        )}
        {fired.length > 0 && (
          <>
            <div className="flex items-center justify-between px-3 pt-2 pb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
              <span>Triggered ({fired.length})</span>
              <button className="normal-case hover:text-foreground" onClick={clearTriggered}>
                Clear
              </button>
            </div>
            <ul>{fired.map(row)}</ul>
          </>
        )}
      </div>
    </div>
  );
}
