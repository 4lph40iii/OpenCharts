import { create } from "zustand";
import { playAlertBeep } from "../../lib/chart-plugins/drawing-tools/line-alerts.ts";
import { safeStorage } from "../../lib/safe-storage.ts";
import { toast } from "../toast.ts";

/**
 * One place every alert goes through (price alerts, alert lines on drawings,
 * study signals): an in-app toast and a beep, a system notification when
 * allowed, and optionally a message to a Discord channel through a webhook
 * the trader pastes in. Everything stays on this device; the webhook URL is
 * stored in localStorage and only ever sent to Discord.
 */

export interface AlertDelivery {
  sound: boolean;
  /** System (Windows/macOS) notification: "background" = only when the tab is hidden. */
  system: "off" | "background" | "always";
  discordWebhook: string;
}

export const DELIVERY_KEY = "oc:alert-delivery:v1";
const DEFAULTS: AlertDelivery = { sound: true, system: "background", discordWebhook: "" };

const DISCORD_WEBHOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;

/** True for a Discord webhook URL (the only kind of URL alerts are sent to). */
export function isDiscordWebhook(url: string): boolean {
  return DISCORD_WEBHOOK.test(url.trim());
}

/** Discord webhooks are allowed by the page's CSP on discord.com only. */
function normaliseWebhook(url: string): string {
  return url.trim().replace(/^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\//, "https://discord.com/");
}

function load(): AlertDelivery {
  const v = safeStorage.getJSON<Partial<AlertDelivery>>(DELIVERY_KEY, {});
  return {
    sound: typeof v.sound === "boolean" ? v.sound : DEFAULTS.sound,
    system: v.system === "off" || v.system === "always" ? v.system : DEFAULTS.system,
    discordWebhook: typeof v.discordWebhook === "string" && isDiscordWebhook(v.discordWebhook) ? v.discordWebhook : "",
  };
}

export const useAlertDelivery = create<AlertDelivery & { update: (patch: Partial<AlertDelivery>) => void }>(
  (set, get) => ({
    ...load(),
    update: (patch) => {
      const { sound, system, discordWebhook } = { ...get(), ...patch };
      const next = { sound, system, discordWebhook };
      safeStorage.setJSON(DELIVERY_KEY, next);
      set(next);
    },
  }),
);

export interface AlertEvent {
  /** Same key within a few seconds = one alert (e.g. the same line on several charts). */
  key: string;
  title: string;
  body: string;
}

const DEDUPE_MS = 5_000;
const recent = new Map<string, number>();

/** Whether `key` already fired within the dedupe window; records it if not. */
export function seenRecently(key: string, now = Date.now()): boolean {
  for (const [k, t] of recent) if (now - t > DEDUPE_MS) recent.delete(k);
  if (recent.has(key)) return true;
  recent.set(key, now);
  return false;
}

/** Message body for Discord: plain text, no mentions. */
export function discordPayload(e: Pick<AlertEvent, "title" | "body">): { content: string; allowed_mentions: { parse: [] } } {
  const content = `**${e.title}**\n${e.body}`.slice(0, 1900);
  return { content, allowed_mentions: { parse: [] } };
}

export async function sendDiscord(webhook: string, e: Pick<AlertEvent, "title" | "body">): Promise<boolean> {
  if (!isDiscordWebhook(webhook)) return false;
  try {
    const res = await fetch(normaliseWebhook(webhook), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(discordPayload(e)),
      referrerPolicy: "no-referrer",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function fireAlert(e: AlertEvent): void {
  if (seenRecently(e.key)) return;
  const d = useAlertDelivery.getState();
  toast.info(e.title, e.body);
  if (d.sound) playAlertBeep();
  try {
    if (
      d.system !== "off" &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted" &&
      (d.system === "always" || (typeof document !== "undefined" && document.visibilityState === "hidden"))
    ) {
      new Notification(e.title, { body: e.body, tag: e.key });
    }
  } catch {
    /* notifications unavailable */
  }
  if (d.discordWebhook) void sendDiscord(d.discordWebhook, e);
}
