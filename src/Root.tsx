import { lazy, Suspense, useEffect, useState } from "react";
import { createDemoAdapter } from "./adapter/demo.ts";
import { OpenChartsProvider } from "./adapter/provider.tsx";
import type { OpenChartsAdapter } from "./adapter/types.ts";
import { chooseAdapter, DATA_SOURCE_KEY, resolveRuntimeChoice } from "./adapterChoice.ts";
import { safeStorage } from "./lib/safe-storage.ts";
import { Terminal } from "./terminal/Terminal.tsx";

/**
 * The hosted app's root.
 *
 * Deliberately what an integrator would write: install an adapter, render the
 * terminal. Everything else — query cache, market-data stream, notifications,
 * error boundary — comes from `<OpenChartsProvider>`.
 *
 * Which backend runs is chosen at build time:
 *  - `VITE_ADAPTER=hyperliquid`, or no `VITE_ADAPTER` with `VITE_HL_BUILDER_ADDRESS`
 *    set: the Hyperliquid broker (live markets, real wallet, real orders).
 *  - `VITE_ADAPTER=binance`: the live-market-data example from examples/binance-adapter.
 *  - `VITE_ADAPTER=paper`, or nothing configured: live Hyperliquid prices with the
 *    paper-trading engine (no wallet). The user can switch to the offline demo.
 *  - `VITE_ADAPTER=demo`: the bundled demo data.
 *
 * The Hyperliquid and Binance code is loaded lazily, so neither reaches the
 * default (demo) bundle.
 */

const choice = resolveRuntimeChoice(
  chooseAdapter(import.meta.env),
  safeStorage.getItem(DATA_SOURCE_KEY),
);

/** Zip of this repository; the bridge lives in bridge/mt5. */
const MT5_BRIDGE_DOWNLOAD = "https://github.com/4lph40iii/OpenCharts/archive/refs/heads/main.zip";

const HyperliquidApp = lazy(() => import("./hyperliquid/ui/HyperliquidApp.tsx"));

function Loading() {
  return (
    <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
      Loading…
    </div>
  );
}

/**
 * Shown when live prices cannot be reached. Usually a browser shield or
 * ad-blocker, a VPN, or a network that blocks api.hyperliquid.xyz.
 */
function LivePricesUnreachable() {
  return (
    <div className="mt-4 max-w-md space-y-2 text-xs text-muted-foreground">
      <p>
        Your browser could not reach the live price server (api.hyperliquid.xyz). This is usually
        caused by Brave Shields or an ad-blocker (turn it off for this site), a VPN, or a network
        that blocks it.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <SourceButton source="mt5" primary>
          Use my MetaTrader 5 prices
        </SourceButton>
        <SourceButton source="demo">Use offline demo prices</SourceButton>
      </div>
      <p>You can switch back to live prices later from the wallet menu at the top right.</p>
    </div>
  );
}

function SourceButton({
  source,
  primary,
  children,
}: {
  source: "paper" | "mt5" | "demo";
  primary?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        safeStorage.setItem(DATA_SOURCE_KEY, source);
        window.location.reload();
      }}
      className={
        primary
          ? "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
          : "rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-secondary"
      }
    >
      {children}
    </button>
  );
}

/** Shown when the MT5 bridge cannot be reached: how to start it. */
function Mt5Setup() {
  return (
    <div className="mt-4 max-w-lg space-y-3 text-left text-xs text-muted-foreground">
      <p className="text-center">
        OpenCharts reads prices from your own MetaTrader 5 through a small helper on this PC. To start it:
      </p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Open MetaTrader 5 and log in to your broker account. Add the symbols you want to Market Watch.</li>
        <li>
          Install{" "}
          <a className="text-primary underline" href="https://www.python.org/downloads/" target="_blank" rel="noreferrer">
            Python
          </a>{" "}
          (tick "Add python.exe to PATH") if you don't have it.
        </li>
        <li>
          Download the{" "}
          <a className="text-primary underline" href={MT5_BRIDGE_DOWNLOAD} target="_blank" rel="noreferrer">
            bridge files
          </a>
          , unzip, and double-click <code className="text-foreground">bridge/mt5/start-bridge.bat</code>. Leave its window open.
        </li>
        <li>Click Retry above. If Chrome asks to access devices on your local network, click Allow.</li>
      </ol>
      <p>
        The bridge only answers on this computer and never sees your password. It is read-only unless you start it
        with --allow-trading; the order ticket here places paper trades.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <SourceButton source="paper">Use Hyperliquid prices</SourceButton>
        <SourceButton source="demo">Use offline demo prices</SourceButton>
      </div>
    </div>
  );
}

function BinanceOrDemo() {
  const lazyChoice = choice === "binance" || choice === "paper" || choice === "mt5";
  const [adapter, setAdapter] = useState<OpenChartsAdapter | null>(() =>
    lazyChoice ? null : createDemoAdapter(),
  );

  useEffect(() => {
    if (!lazyChoice) return;
    const load =
      choice === "paper"
        ? import("./hyperliquid/paperAdapter.ts").then(({ createHyperliquidPaperAdapter }) =>
            createHyperliquidPaperAdapter(),
          )
        : choice === "mt5"
          ? import("./mt5/adapter.ts").then(({ createMt5PaperAdapter }) => createMt5PaperAdapter())
          : import("../examples/binance-adapter/binance-adapter.ts").then(
            ({ createBinancePaperAdapter }) => createBinancePaperAdapter(),
          );
    load.then(setAdapter).catch((err: unknown) => {
      console.error(`[opencharts] failed to load the ${choice} adapter; using the demo`, err);
      setAdapter(createDemoAdapter());
    });
  }, [lazyChoice]);

  if (!adapter) return <Loading />;
  return (
    <OpenChartsProvider
      adapter={adapter}
      bootErrorExtra={
        choice === "paper" ? <LivePricesUnreachable /> : choice === "mt5" ? <Mt5Setup /> : undefined
      }
    >
      <Terminal />
    </OpenChartsProvider>
  );
}

export function Root() {
  if (choice === "hyperliquid") {
    return (
      <Suspense fallback={<Loading />}>
        <HyperliquidApp />
      </Suspense>
    );
  }
  return <BinanceOrDemo />;
}
