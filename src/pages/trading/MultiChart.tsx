import { type ReactNode } from "react";
import { Crosshair, Link2, Link2Off } from "lucide-react";
import { useCrosshairLink } from "../../lib/crosshairSync.ts";
import { cn } from "../../lib/utils.ts";
import { useCandles } from "../../services/queries.ts";
import type { Symbol } from "../../services/schemas.ts";
import { useTradingStore } from "../../services/store.tsx";
import { useTerminal } from "../../terminal/use-terminal.ts";
import { ChartPanel } from "./ChartPanel.tsx";
import { TIMEFRAMES, type Timeframe } from "./constants.ts";
import { CHART_LAYOUTS, type ChartLayout, type PaneConfig } from "./useChartLayout.ts";
import { getPipDigits } from "./utils.ts";

/**
 * Multi-chart layouts: the main chart plus up to seven more panes, each with
 * its own timeframe. Panes follow the main symbol ("linked") unless unlinked,
 * in which case they keep a symbol of their own. State: useChartLayout.ts.
 */

// ── Layout picker (toolbar) ────────────────────────────────

const GRID_CLASS: Record<ChartLayout, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  4: "grid-cols-2 grid-rows-2",
  6: "grid-cols-3 grid-rows-2",
  8: "grid-cols-4 grid-rows-2",
};

const LAYOUT_TITLE: Record<ChartLayout, string> = {
  1: "Single chart",
  2: "Two charts side by side",
  4: "Four charts (2×2)",
  6: "Six charts (3×2)",
  8: "Eight charts (4×2)",
};

function LayoutIcon({ n }: { n: ChartLayout }) {
  const cell = "border border-current rounded-[1px]";
  return (
    <span
      className={cn("grid gap-[1px] w-3.5 h-3", GRID_CLASS[n])}
      aria-hidden
    >
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={cell} />
      ))}
    </span>
  );
}

export function LayoutPicker({ layout, onChange }: { layout: ChartLayout; onChange: (l: ChartLayout) => void }) {
  const { linked, toggle } = useCrosshairLink();
  return (
    <div className="hidden md:flex items-center rounded border border-border overflow-hidden" role="group" aria-label="Chart layout">
      {CHART_LAYOUTS.map((n) => (
        <button
          key={n}
          onClick={() => onChange(n)}
          title={LAYOUT_TITLE[n]}
          aria-label={`${n} chart${n > 1 ? "s" : ""}`}
          aria-pressed={layout === n}
          className={cn(
            "px-1.5 py-1 text-muted-foreground",
            layout === n ? "bg-primary/15 text-primary" : "hover:bg-secondary hover:text-foreground",
          )}
        >
          <LayoutIcon n={n} />
        </button>
      ))}
      {layout > 1 && (
        <button
          onClick={toggle}
          title={linked ? "Crosshair linked across charts (click to unlink)" : "Link the crosshair across charts"}
          aria-label="Link crosshair"
          aria-pressed={linked}
          className={cn(
            "px-1.5 py-1 border-l border-border",
            linked ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
          )}
        >
          <Crosshair className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

// ── Grid ───────────────────────────────────────────────────

export function ChartGrid({
  layout,
  panes,
  onPaneChange,
  main,
}: {
  layout: ChartLayout;
  panes: PaneConfig[];
  onPaneChange: (index: number, patch: Partial<PaneConfig>) => void;
  /** The main chart (pane 1). */
  main: ReactNode;
}) {
  const extra = layout - 1;
  return (
    <div className={cn("absolute inset-0 grid gap-px bg-border", GRID_CLASS[layout])}>
      <div className="relative min-w-0 min-h-0 bg-background">{main}</div>
      {panes.slice(0, extra).map((pane, i) => (
        <div key={i} className="relative min-w-0 min-h-0 bg-background">
          <SecondaryChart pane={pane} onChange={(patch) => onPaneChange(i, patch)} />
        </div>
      ))}
    </div>
  );
}

const NOOP = () => {};

/** Candle depth for extra panes: enough history to read the trend, light on memory. */
const PANE_CANDLES = 500;

function SecondaryChart({ pane, onChange }: { pane: PaneConfig; onChange: (patch: Partial<PaneConfig>) => void }) {
  const t = useTerminal();
  const linked = pane.symbol == null;
  const symbol = pane.symbol ?? t.selectedSymbol;
  const { data: candles = [] } = useCandles(symbol, pane.timeframe, PANE_CANDLES);
  const liveCandle = useTradingStore((s) => s.liveCandleUpdates[`${symbol}:${pane.timeframe}`]);
  const tick = useTradingStore((s) => s.ticks[symbol]);
  const symbolInfo = t.symbols.find((s) => s.name === symbol) as Symbol | undefined;

  return (
    <>
      <ChartPanel
        candles={candles}
        selectedSymbol={symbol}
        timeframe={pane.timeframe}
        isDark={t.isDark}
        activeIndicators={t.activeIndicators}
        // Drawings belong to the main symbol, so an unlinked pane shows none.
        drawingTool={linked ? t.drawingTool : "none"}
        drawings={linked ? t.drawings : []}
        onAddDrawing={linked ? t.addDrawing : NOOP}
        onUpdateDrawing={linked ? t.updateDrawing : undefined}
        onRemoveDrawing={linked ? t.removeDrawing : undefined}
        onDrawingComplete={() => t.setDrawingTool("none")}
        onDrawingToolSelect={t.setDrawingTool}
        magnetMode={t.chartPrefs.magnetMode}
        stayInDrawingMode={t.chartPrefs.stayInDrawingMode}
        positions={t.chartPositions}
        orders={t.chartOrders}
        tick={tick}
        liveCandle={liveCandle}
        pipDigits={getPipDigits(symbolInfo, symbol)}
        symbolInfo={symbolInfo}
        onModifyPosition={t.modifyPositionLevels}
        activePlugins={t.activePlugins}
        accountEquity={t.account?.equity ?? t.account?.balance ?? 0}
        accountId={t.activeAccountId}
        onQuickOrder={t.quickOrder}
      />
      <div className="absolute top-10 right-16 z-20 flex items-center gap-1 rounded bg-card/90 border border-border px-1 py-0.5 text-[10px] shadow-sm">
        <select
          aria-label="Pane timeframe"
          value={pane.timeframe}
          onChange={(e) => onChange({ timeframe: e.target.value as Timeframe })}
          className="h-5 py-0 text-[10px] bg-transparent border-0"
        >
          {TIMEFRAMES.map((tf) => (
            <option key={tf} value={tf}>
              {tf}
            </option>
          ))}
        </select>
        {!linked && (
          <select
            aria-label="Pane symbol"
            value={symbol}
            onChange={(e) => onChange({ symbol: e.target.value })}
            className="h-5 py-0 text-[10px] bg-transparent border-0 max-w-[110px]"
          >
            {t.symbols.map((s) => (
              <option key={s.name} value={s.name}>
                {s.displayName && s.displayName !== s.name ? `${s.displayName} (${s.name})` : s.name}
              </option>
            ))}
          </select>
        )}
        <button
          onClick={() => onChange({ symbol: linked ? t.selectedSymbol : null })}
          title={linked ? "Linked to the main chart's symbol. Click to pick another symbol." : "Follow the main chart's symbol again"}
          aria-label={linked ? "Unlink symbol" : "Link symbol"}
          className={cn("p-0.5 rounded hover:bg-secondary", linked ? "text-primary" : "text-muted-foreground")}
        >
          {linked ? <Link2 className="h-3 w-3" /> : <Link2Off className="h-3 w-3" />}
        </button>
      </div>
    </>
  );
}
