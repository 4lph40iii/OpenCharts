import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { chooseAdapter, DATA_SOURCE_KEY, resolveRuntimeChoice } from "../../adapterChoice.ts";
import { isHyperliquidMode } from "../../hyperliquid/ui/mode.ts";
import { safeStorage } from "../../lib/safe-storage.ts";
import { cn } from "../../lib/utils.ts";
import { PAPER_STARTING_BALANCE, resetAccount } from "../../services/demo/engine.ts";
import { toast } from "../../services/toast.ts";

const BUILT = chooseAdapter(import.meta.env);
const CURRENT = resolveRuntimeChoice(BUILT, safeStorage.getItem(DATA_SOURCE_KEY));
/** Only no-wallet builds can switch price source. */
const CAN_SWITCH = BUILT === "paper" || BUILT === "demo" || BUILT === "mt5";

const SOURCE_NOTE: Record<string, string> = {
  mt5:
    "Your own MetaTrader 5 terminal. A small bridge on this PC reads the prices your broker already sends to MT5 and hands them to this page. Nothing is resold or sent through a server of ours, and your broker's data terms apply.",
  paper: "Hyperliquid's public market data: crypto, forex, commodities and stocks, streamed straight to your browser.",
  demo: "Bundled sample prices. Nothing is fetched from the internet.",
};

/**
 * Paper account settings: start over with a fresh balance, and pick the price
 * source (live Hyperliquid prices or the offline demo data).
 */
export function AccountMenu() {
  const [open, setOpen] = useState(false);
  const [balance, setBalance] = useState(String(PAPER_STARTING_BALANCE));
  const [confirming, setConfirming] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) {
        setOpen(false);
        setConfirming(false);
      }
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Real-money mode has no paper account to reset.
  if (isHyperliquidMode()) return null;

  const doReset = () => {
    const n = parseFloat(balance);
    if (!Number.isFinite(n) || n <= 0) {
      toast.warning("Reset account", "Enter a starting balance above zero");
      return;
    }
    resetAccount(n);
    void queryClient.invalidateQueries();
    toast.success("Paper account reset", `New balance ${n.toLocaleString()}. Your journal is kept.`);
    setConfirming(false);
    setOpen(false);
  };

  const switchSource = (source: "paper" | "mt5" | "demo") => {
    if (source === CURRENT) return;
    safeStorage.setItem(DATA_SOURCE_KEY, source);
    window.location.reload();
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        title="Paper account"
        aria-label="Paper account"
        aria-expanded={open}
        className={cn(
          "px-1.5 py-1 rounded text-muted-foreground hover:bg-secondary hover:text-foreground",
          open && "bg-secondary text-foreground",
        )}
      >
        <Wallet className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 z-50 w-72 rounded-md border border-border bg-card p-3 shadow-xl text-xs space-y-3"
        >
          {CAN_SWITCH && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Prices</div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ["mt5", "MT5", "Your MetaTrader 5 broker's prices (needs the bridge on this PC)"],
                    ["paper", "Hyperliquid", "Live Hyperliquid prices: crypto, forex, commodities, stocks"],
                    ["demo", "Offline", "Bundled sample prices; works without internet"],
                  ] as const
                ).map(([key, label, tip]) => (
                  <button
                    key={key}
                    title={tip}
                    onClick={() => switchSource(key)}
                    aria-pressed={CURRENT === key}
                    className={cn(
                      "py-1 rounded border border-border",
                      CURRENT === key ? "bg-primary text-primary-foreground border-primary" : "hover:bg-secondary",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <details className="mt-1.5 text-[10px] text-muted-foreground">
                <summary className="cursor-pointer text-foreground">Where does the data come from?</summary>
                <p className="mt-1 leading-snug">{SOURCE_NOTE[CURRENT] ?? SOURCE_NOTE.demo}</p>
              </details>
              <p className="mt-1 text-[10px] text-muted-foreground">
                Switching reloads the page. The order ticket is always simulated (MT5 and Hyperliquid each keep their own paper account); real MT5 orders only go through the MT5 account panel when the bridge allows it.
              </p>
            </div>
          )}
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Reset account</div>
            <div className="flex gap-1">
              <input
                type="number"
                min="1"
                step="any"
                value={balance}
                onChange={(e) => {
                  setBalance(e.target.value);
                  setConfirming(false);
                }}
                aria-label="Starting balance"
                className="flex-1 min-w-0 h-7 font-mono"
              />
              {confirming ? (
                <button onClick={doReset} className="px-2 rounded bg-sell text-white font-medium">
                  Confirm
                </button>
              ) : (
                <button onClick={() => setConfirming(true)} className="px-2 rounded border border-border hover:bg-secondary">
                  Reset
                </button>
              )}
            </div>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {confirming
                ? "Closes every position and order and sets this balance. The journal is kept."
                : "Start over with a fresh balance."}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
