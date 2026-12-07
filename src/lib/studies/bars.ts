/** A candle with volume, time in epoch seconds. Shared by every study. */
export interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** A span of bars [from, to) by index, labelled with its period key. */
export interface Segment {
  key: string;
  from: number;
  to: number;
}

/** Split bars into consecutive runs that share `keyOf(bar)`. */
export function segmentBy(bars: readonly Bar[], keyOf: (b: Bar) => string | null): Segment[] {
  const out: Segment[] = [];
  let cur: Segment | null = null;
  bars.forEach((b, i) => {
    const key = keyOf(b);
    if (key == null) {
      if (cur) {
        out.push(cur);
        cur = null;
      }
      return;
    }
    if (cur && cur.key === key) {
      cur.to = i + 1;
      return;
    }
    if (cur) out.push(cur);
    cur = { key, from: i, to: i + 1 };
  });
  if (cur) out.push(cur);
  return out;
}

export function highLow(bars: readonly Bar[], from = 0, to = bars.length): { high: number; low: number } {
  let high = -Infinity;
  let low = Infinity;
  for (let i = from; i < to; i++) {
    const b = bars[i]!;
    if (b.high > high) high = b.high;
    if (b.low < low) low = b.low;
  }
  return { high, low };
}
