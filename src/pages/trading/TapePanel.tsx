import { useEffect, useState } from "react";
import { bigTradeThreshold } from "../../lib/orderflow.ts";
import { cn } from "../../lib/utils.ts";
import { getPrints, onPrints, orderFlowSource, watchOrderFlow } from "../../services/orderflow/recorder.ts";
import type { Symbol } from "../../services/schemas.ts";
import { getPipDigits } from "./utils.ts";

const ROWS = 300;

function money(v: number): string {
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${v.toFixed(0)}`;
}

/**
 * Time and sales for the chart's symbol: every print, newest first, with
 * big ones highlighted and an option to show only those. On feeds without
 * trades (MT5) it lists price changes with an estimated side.
 */
export function TapePanel({ symbol, symbolInfo }: { symbol: string; symbolInfo?: Symbol }) {
  const [, setTick] = useState(0);
  const [bigOnly, setBigOnly] = useState(false);
  const [minNotional, setMinNotional] = useState("");

  useEffect(() => {
    const release = watchOrderFlow(symbol);
    let pending = false;
    const off = onPrints(symbol, () => {
      if (pending) return;
      pending = true;
      // At most ~4 redraws a second, however fast the tape runs.
      setTimeout(() => {
        pending = false;
        setTick((n) => n + 1);
      }, 250);
    });
    return () => {
      off();
      release();
    };
  }, [symbol]);

  const estimated = orderFlowSource(symbol) === "estimated";
  const prints = getPrints(symbol);
  const digits = getPipDigits(symbolInfo, symbol);
  const contract = symbolInfo?.contractSize && symbolInfo.contractSize > 1 ? symbolInfo.contractSize : 1;
  const notional = (p: { price: number; size: number }) => p.price * p.size * contract;
  const userMin = parseFloat(minNotional);
  const autoBig = bigTradeThreshold(prints, 10);
  const isBig = (p: { price: number; size: number }) =>
    Number.isFinite(userMin) && userMin > 0 ? notional(p) >= userMin : p.size >= autoBig;

  const rows: typeof prints = [];
  for (let i = prints.length - 1; i >= 0 && rows.length < ROWS; i--) {
    const p = prints[i]!;
    if (bigOnly && !isBig(p)) continue;
    (rows as (typeof p)[]).push(p);
  }
  let buys = 0;
  let sells = 0;
  for (const p of prints.slice(-500)) {
    if (p.side === "buy") buys += p.size;
    else sells += p.size;
  }
  const buyPct = buys + sells > 0 ? (buys / (buys + sells)) * 100 : 50;

  return (
    <div className="flex flex-col h-full text-xs" data-testid="tape-panel">
      <div className="px-3 py-2 border-b border-border bg-secondary space-y-1.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Tape · {symbol}</h3>
        {estimated && (
          <p className="text-[10px] text-warning leading-snug">
            This feed has no trades: each price change is shown with an ESTIMATED side (tick rule) and size 1 tick.
          </p>
        )}
        <div className="h-1.5 rounded bg-sell/60 overflow-hidden" title={`Last 500 prints: ${buyPct.toFixed(0)}% buying`}>
          <div className="h-full bg-buy" style={{ width: `${buyPct}%` }} />
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={bigOnly} onChange={(e) => setBigOnly(e.target.checked)} />
            Big only
          </label>
          {!estimated && (
            <input
              aria-label="Big trade minimum (USD)"
              type="number"
              min="0"
              placeholder="Auto ($ min)"
              value={minNotional}
              onChange={(e) => setMinNotional(e.target.value)}
              className="flex-1 min-w-0 h-6 text-[11px]"
            />
          )}
        </div>
      </div>
      <div className="grid grid-cols-[64px_1fr_1fr_1fr] px-3 py-1 text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border">
        <span>Time</span>
        <span className="text-right">Price</span>
        <span className="text-right">{estimated ? "Ticks" : "Size"}</span>
        <span className="text-right">{estimated ? "" : "Value"}</span>
      </div>
      <div className="flex-1 overflow-y-auto font-mono">
        {rows.length === 0 && (
          <p className="p-4 text-center text-muted-foreground font-sans">
            {prints.length === 0 ? "Waiting for trades…" : "No big trades yet."}
          </p>
        )}
        {rows.map((p, i) => {
          const big = isBig(p);
          return (
            <div
              key={`${p.time}-${i}`}
              className={cn(
                "grid grid-cols-[64px_1fr_1fr_1fr] px-3 py-0.5 text-[11px]",
                p.side === "buy" ? "text-buy" : "text-sell",
                big && (p.side === "buy" ? "bg-buy/15 font-semibold" : "bg-sell/15 font-semibold"),
              )}
            >
              <span className="text-muted-foreground">
                {new Date(p.time).toLocaleTimeString([], { hour12: false })}
              </span>
              <span className="text-right">{p.price.toFixed(digits)}</span>
              <span className="text-right">{p.size >= 100 ? p.size.toFixed(0) : +p.size.toPrecision(4)}</span>
              <span className="text-right">{estimated ? "" : money(notional(p))}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
