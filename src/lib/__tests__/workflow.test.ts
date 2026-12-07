import { describe, expect, it } from "vitest";
import { barIndexAt } from "../crosshairSync.ts";
import { positionSizing } from "../chart-plugins/drawing-tools/renderers.ts";
import { discordPayload, isDiscordWebhook, seenRecently } from "../../services/alerts/notify.ts";
import { parseFolders } from "../../services/watchlistFolders.ts";
import { parseLayoutState } from "../../pages/trading/useChartLayout.ts";

describe("linked crosshair", () => {
  it("maps a time to the bar that contains it", () => {
    const hourly = [0, 3600, 7200, 10800];
    expect(barIndexAt(hourly, 5000)).toBe(1);
    expect(barIndexAt(hourly, 7200)).toBe(2);
    expect(barIndexAt(hourly, 99999)).toBe(3);
    expect(barIndexAt(hourly, -1)).toBe(-1);
    expect(barIndexAt([], 10)).toBe(-1);
  });
});

describe("position tool sizing", () => {
  it("gives lots for forex and gold, units for crypto", () => {
    // $10,000, 1% risk, EURUSD stop 20 pips, target 40 pips, 100k per lot.
    const fx = positionSizing(10_000, 1, 0.002, 0.004, 100_000)!;
    expect(fx.riskAmt).toBe(100);
    expect(fx.rewardAmt).toBeCloseTo(200);
    expect(fx.units).toBeCloseTo(50_000);
    expect(fx.lots).toBeCloseTo(0.5);
    // Gold: $5 stop, 100 oz per lot -> 20 oz = 0.2 lots.
    expect(positionSizing(10_000, 1, 5, 10, 100)!.lots).toBeCloseTo(0.2);
    // Crypto quoted per coin: no lots.
    const btc = positionSizing(10_000, 2, 1000, 3000, 1)!;
    expect(btc.units).toBeCloseTo(0.2);
    expect(btc.lots).toBeNull();
    expect(btc.rewardAmt).toBeCloseTo(600);
  });
  it("needs equity and a stop", () => {
    expect(positionSizing(0, 1, 1, 1, 1)).toBeNull();
    expect(positionSizing(1000, 1, 0, 1, 1)).toBeNull();
  });
});

describe("alert delivery", () => {
  it("accepts only Discord webhook URLs", () => {
    expect(isDiscordWebhook("https://discord.com/api/webhooks/123456/abc_DEF-9")).toBe(true);
    expect(isDiscordWebhook("https://discordapp.com/api/webhooks/1/x")).toBe(true);
    expect(isDiscordWebhook("https://ptb.discord.com/api/webhooks/1/x")).toBe(true);
    expect(isDiscordWebhook("http://discord.com/api/webhooks/1/x")).toBe(false);
    expect(isDiscordWebhook("https://evil.com/api/webhooks/1/x")).toBe(false);
    expect(isDiscordWebhook("https://discord.com.evil.com/api/webhooks/1/x")).toBe(false);
    expect(isDiscordWebhook("https://discord.com/api/webhooks/1/x?wait=1")).toBe(false);
  });
  it("blocks mentions and caps length", () => {
    const p = discordPayload({ title: "T", body: "@everyone " + "x".repeat(3000) });
    expect(p.allowed_mentions.parse).toEqual([]);
    expect(p.content.length).toBeLessThanOrEqual(1900);
  });
  it("fires the same alert once across charts", () => {
    expect(seenRecently("k1", 1000)).toBe(false);
    expect(seenRecently("k1", 2000)).toBe(true);
    expect(seenRecently("k1", 7000)).toBe(false);
  });
});

describe("watchlist folders", () => {
  it("keeps valid folders and dedupes symbols", () => {
    const f = parseFolders([
      { id: "a", name: " Majors ", symbols: ["EURUSD", "EURUSD", 3, "GBPUSD"] },
      { id: "b", name: "" },
      { name: "no id" },
      null,
    ]);
    expect(f).toEqual([{ id: "a", name: "Majors", symbols: ["EURUSD", "GBPUSD"] }]);
    expect(parseFolders("nope")).toEqual([]);
  });
});

describe("chart layouts", () => {
  it("accepts 6 and 8 charts and fills pane defaults", () => {
    expect(parseLayoutState(JSON.stringify({ layout: 8 })).layout).toBe(8);
    expect(parseLayoutState(JSON.stringify({ layout: 6 })).panes).toHaveLength(7);
    expect(parseLayoutState(JSON.stringify({ layout: 5 })).layout).toBe(1);
  });
});
