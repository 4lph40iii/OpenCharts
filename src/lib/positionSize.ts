/**
 * Position sizing from risk: "I want to lose at most 1% of my account if the
 * stop is hit — how big can the trade be?"
 *
 *   quantity = money at risk / (|entry − stop| × contract size)
 *
 * Works for any market priced per unit (crypto coins, forex, gold, indices):
 * the stop is a price, not pips, so there is no per-market pip table.
 */

export interface PositionSizeInput {
  /** Account equity (or balance) the risk is a share of. */
  equity: number;
  /** "percent": `risk` is a % of equity. "amount": `risk` is money. */
  riskMode: "percent" | "amount";
  risk: number;
  entry: number;
  stop: number;
  takeProfit?: number | null;
  /** Units per lot; 1 for markets quoted per coin/unit. */
  contractSize?: number;
  /** Max leverage, to show the margin the trade needs. */
  maxLeverage?: number;
}

export interface PositionSizeResult {
  /** Which way the stop implies: stop below entry → long. */
  side: "BUY" | "SELL";
  riskAmount: number;
  stopDistance: number;
  /** Stop distance as % of entry. */
  stopPercent: number;
  /** Rounded down so the risk never exceeds the budget. */
  quantity: number;
  notional: number;
  /** Margin at max leverage, when known. */
  margin: number | null;
  /** Notional / equity. */
  leverage: number;
  rewardAmount: number | null;
  /** Reward-to-risk ratio from the take-profit, when it is on the right side. */
  rr: number | null;
}

/** Round down to four significant figures (at least 1e-8). */
export function floorSignificant(n: number, digits = 4): number {
  if (!(n > 0) || !Number.isFinite(n)) return 0;
  const step = Math.max(1e-8, 10 ** (Math.floor(Math.log10(n)) - (digits - 1)));
  // The epsilon keeps 0.30000000000000004-style noise from flooring a step away.
  const floored = Math.floor(n / step + 1e-9) * step;
  return Number(floored.toPrecision(digits));
}

/** Null when the inputs cannot give a size (missing prices, stop at entry, no risk). */
export function positionSize(input: PositionSizeInput): PositionSizeResult | null {
  const { equity, riskMode, risk, entry, stop } = input;
  const contractSize = input.contractSize && input.contractSize > 0 ? input.contractSize : 1;
  if (![equity, risk, entry, stop].every(Number.isFinite)) return null;
  if (entry <= 0 || stop <= 0 || risk <= 0) return null;
  const stopDistance = Math.abs(entry - stop);
  if (stopDistance === 0) return null;

  const riskAmount = riskMode === "percent" ? (equity * risk) / 100 : risk;
  if (!(riskAmount > 0)) return null;

  const side = stop < entry ? "BUY" : "SELL";
  const quantity = floorSignificant(riskAmount / (stopDistance * contractSize));
  if (quantity <= 0) return null;
  const notional = quantity * contractSize * entry;

  let rewardAmount: number | null = null;
  let rr: number | null = null;
  const tp = input.takeProfit;
  if (tp != null && Number.isFinite(tp) && tp > 0) {
    const gain = side === "BUY" ? tp - entry : entry - tp;
    if (gain > 0) {
      rewardAmount = gain * quantity * contractSize;
      rr = gain / stopDistance;
    }
  }

  return {
    side,
    riskAmount,
    stopDistance,
    stopPercent: (stopDistance / entry) * 100,
    quantity,
    notional,
    margin: input.maxLeverage && input.maxLeverage > 0 ? notional / input.maxLeverage : null,
    leverage: equity > 0 ? notional / equity : 0,
    rewardAmount,
    rr,
  };
}
