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
      <button
        type="button"
        onClick={() => {
          safeStorage.setItem(DATA_SOURCE_KEY, "demo");
          window.location.reload();
        }}
        className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
      >
        Use offline demo prices instead
      </button>
      <p>You can switch back to live prices later from the wallet menu at the top right.</p>
    </div>
  );
}

function BinanceOrDemo() {
  const lazyChoice = choice === "binance" || choice === "paper";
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
      bootErrorExtra={choice === "paper" ? <LivePricesUnreachable /> : undefined}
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
