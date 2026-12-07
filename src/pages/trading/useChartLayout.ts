import { useCallback, useState } from "react";
import { safeStorage } from "../../lib/safe-storage.ts";
import { TIMEFRAMES, type Timeframe } from "./constants.ts";

/** Which charts are on screen, saved per device. */
export type ChartLayout = 1 | 2 | 4 | 6 | 8;
export const CHART_LAYOUTS: readonly ChartLayout[] = [1, 2, 4, 6, 8];

export interface PaneConfig {
  timeframe: Timeframe;
  /** null = linked to the main chart's symbol. */
  symbol: string | null;
}

export interface LayoutState {
  layout: ChartLayout;
  /** Settings for panes 2–8 (pane 1 is the main chart). */
  panes: PaneConfig[];
}

const STORAGE_KEY = "oc:chart-layout:v1";
const DEFAULT_PANES: PaneConfig[] = [
  { timeframe: "1h", symbol: null },
  { timeframe: "4h", symbol: null },
  { timeframe: "1d", symbol: null },
  { timeframe: "5m", symbol: null },
  { timeframe: "15m", symbol: null },
  { timeframe: "30m", symbol: null },
  { timeframe: "1w", symbol: null },
];

export function parseLayoutState(raw: string | null): LayoutState {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<LayoutState>) : null;
    const layout = CHART_LAYOUTS.includes(v?.layout as ChartLayout) ? (v!.layout as ChartLayout) : 1;
    const panes = DEFAULT_PANES.map((d, i) => {
      const p = v?.panes?.[i];
      return {
        timeframe: p && (TIMEFRAMES as readonly string[]).includes(p.timeframe) ? p.timeframe : d.timeframe,
        symbol: typeof p?.symbol === "string" && p.symbol ? p.symbol : null,
      };
    });
    return { layout, panes };
  } catch {
    return { layout: 1, panes: DEFAULT_PANES.map((p) => ({ ...p })) };
  }
}

export function useChartLayout() {
  const [state, setState] = useState<LayoutState>(() => parseLayoutState(safeStorage.getItem(STORAGE_KEY)));
  const update = useCallback((fn: (s: LayoutState) => LayoutState) => {
    setState((prev) => {
      const next = fn(prev);
      safeStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  const setLayout = useCallback((layout: ChartLayout) => update((s) => ({ ...s, layout })), [update]);
  const setPane = useCallback(
    (index: number, patch: Partial<PaneConfig>) =>
      update((s) => ({ ...s, panes: s.panes.map((p, i) => (i === index ? { ...p, ...patch } : p)) })),
    [update],
  );
  return { ...state, setLayout, setPane };
}

