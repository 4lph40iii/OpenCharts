import { beforeEach, describe, expect, it, vi } from "vitest";
import { publish } from "../../demo/bus.ts";
import {
  ALERTS_KEY,
  alertsHit,
  conditionFor,
  isHit,
  startAlertWatcher,
  usePriceAlerts,
  type PriceAlert,
} from "../priceAlerts.ts";

vi.mock("../../../lib/chart-plugins/drawing-tools/line-alerts.ts", () => ({ playAlertBeep: vi.fn() }));

const tick = (symbol: string, price: number) =>
  publish("market-data", { eventType: "MarketTick", symbol, bid: price, ask: price, occurredAt: Date.now() });

describe("price alerts", () => {
  beforeEach(() => {
    localStorage.clear();
    usePriceAlerts.setState({ alerts: [] });
  });

  it("picks the condition from where price is now", () => {
    expect(conditionFor(110, 100)).toBe("above");
    expect(conditionFor(90, 100)).toBe("below");
    expect(conditionFor(90, null)).toBe("above");
    expect(isHit({ condition: "above", price: 10 }, 10)).toBe(true);
    expect(isHit({ condition: "below", price: 10 }, 10.1)).toBe(false);
  });

  it("saves alerts to storage", () => {
    usePriceAlerts.getState().add({ symbol: "xyz:GOLD", price: 2400, condition: "above", note: " breakout " });
    const saved = JSON.parse(localStorage.getItem(ALERTS_KEY)!);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ symbol: "xyz:GOLD", price: 2400, note: "breakout" });
  });

  it("fires once when a live tick reaches the price, for any symbol", () => {
    const { add } = usePriceAlerts.getState();
    add({ symbol: "BTC", price: 100_000, condition: "above" });
    add({ symbol: "xyz:EUR", price: 1.05, condition: "below" });
    const stop = startAlertWatcher();
    try {
      tick("BTC", 99_000);
      expect(usePriceAlerts.getState().alerts.every((a) => !a.triggeredAt)).toBe(true);
      tick("BTC", 100_500);
      tick("BTC", 101_000);
      tick("xyz:EUR", 1.06);
      const [eur, btc] = usePriceAlerts.getState().alerts as [PriceAlert, PriceAlert];
      expect(btc.triggeredAt).toBeTruthy();
      expect(btc.triggeredPrice).toBe(100_500);
      expect(eur.triggeredAt).toBeUndefined();
    } finally {
      stop();
    }
  });

  it("re-arms with a fresh condition and clears fired alerts", () => {
    const { add } = usePriceAlerts.getState();
    const a = add({ symbol: "BTC", price: 50, condition: "above" });
    usePriceAlerts.getState().trigger([a.id], 51);
    expect(alertsHit(usePriceAlerts.getState().alerts, "BTC", 60)).toHaveLength(0);
    usePriceAlerts.getState().rearm(a.id, 60);
    expect(usePriceAlerts.getState().alerts[0]!.condition).toBe("below");
    usePriceAlerts.getState().trigger([a.id], 49);
    usePriceAlerts.getState().clearTriggered();
    expect(usePriceAlerts.getState().alerts).toHaveLength(0);
  });
});
