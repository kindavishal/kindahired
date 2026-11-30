import { all, get, kvGet, kvSet, logEvent, nowIso, run } from "../db/index.ts";
import type { Button } from "./telegram.ts";

/**
 * The Android app's alerts. Every message the bot sends goes through send() in telegram.ts; when
 * the person has the app, each one is also kept here, with its buttons (the same codes Telegram
 * carries), and the phone gets a push ping. The ping carries only the alert's id: the phone signs
 * in and fetches the message itself, so job details never pass through Google's servers.
 *
 * Where alerts go is the person's choice, `alerts.channel`:
 *   telegram  only Telegram (the default, and what happens when no phone is registered)
 *   app       only the app
 *   both      both; a button tapped in one clears it in the other
 */

export type Channel = "telegram" | "app" | "both";
export const CHANNELS: Channel[] = ["app", "both", "telegram"];

export interface AppAlert {
  id: number;
  text: string;
  buttons: string | null;
  file_path: string | null;
  silent: number;
  ask: string | null;
  tg_message_id: number | null;
  created_at: string;
  updated_at: string;
  dismissed_at: string | null;
}

export function alertChannel(): Channel {
  const c = kvGet("alerts.channel");
  return c === "app" || c === "both" ? c : "telegram";
}
export function setAlertChannel(c: Channel) {
  kvSet("alerts.channel", c);
  logEvent("alerts.channel", c);
}

/** Alerts are kept for the app when the person chose the app and a phone is registered. */
export const appAlertsOn = () => alertChannel() !== "telegram" && devices().length > 0;
/** Telegram still gets messages: the person chose it, or there's no phone to send them to. */
export const telegramWanted = () => alertChannel() !== "app" || devices().length === 0;

export const devices = () => all<{ token: string; name: string | null; seen_at: string }>("SELECT token, name, seen_at FROM app_devices ORDER BY seen_at DESC");

export function registerDevice(token: string, name: string | null) {
  const t = token.trim();
  if (!t || t.length > 4096) throw new Error("bad token");
  const now = nowIso();
  run(`INSERT INTO app_devices (token, name, created_at, seen_at) VALUES ($t, $n, $now, $now)
       ON CONFLICT(token) DO UPDATE SET name = coalesce(excluded.name, name), seen_at = excluded.seen_at`, { t, n: name?.slice(0, 80) ?? null, now });
}
export const forgetDevice = (token: string) => run("DELETE FROM app_devices WHERE token = $t", { t: token });

/** Keeps a message for the app and pings the phone. Returns the alert's id. */
export function recordAlert(a: { text: string; buttons?: Button[][]; filePath?: string; silent?: boolean; ask?: string; tgMessageId?: number }): number {
  const now = nowIso();
  const r = run(`INSERT INTO app_alerts (text, buttons, file_path, silent, ask, tg_message_id, created_at, updated_at)
                 VALUES ($text, $buttons, $file, $silent, $ask, $tg, $now, $now)`, {
    text: a.text, buttons: a.buttons?.length ? JSON.stringify(a.buttons) : null, file: a.filePath ?? null,
    silent: a.silent ? 1 : 0, ask: a.ask ?? null, tg: a.tgMessageId ?? null, now,
  });
  const id = Number(r.lastInsertRowid);
  void ping({ kind: "alert", id: String(id), silent: a.silent ? "1" : "0" });
  return id;
}

/** The alert for a message id send() returned: negative for app-only, a Telegram id otherwise. */
function alertFor(messageId: number): AppAlert | undefined {
  return messageId < 0
    ? get<AppAlert>("SELECT * FROM app_alerts WHERE id = $id", { id: -messageId })
    : get<AppAlert>("SELECT * FROM app_alerts WHERE tg_message_id = $id ORDER BY id DESC LIMIT 1", { id: messageId });
}

/** editMessage and clearButtons on a message that's also an alert: the phone updates it in place. */
export function updateAlert(messageId: number, change: { text?: string; buttons?: Button[][] | null }) {
  const a = alertFor(messageId);
  if (!a) return;
  run("UPDATE app_alerts SET text = coalesce($text, text), buttons = $buttons, updated_at = $now WHERE id = $id", {
    id: a.id, text: change.text ?? null, now: nowIso(),
    buttons: change.buttons === undefined ? a.buttons : change.buttons?.length ? JSON.stringify(change.buttons) : null,
  });
  void ping({ kind: "update", id: String(a.id), silent: "1" });
}

export const getAlert = (id: number) => get<AppAlert>("SELECT * FROM app_alerts WHERE id = $id", { id });
export const recentAlerts = (sinceId = 0, limit = 50) =>
  all<AppAlert>("SELECT * FROM app_alerts WHERE id > $since AND dismissed_at IS NULL ORDER BY id DESC LIMIT $limit", { since: sinceId, limit });
export const dismissAlert = (id: number) => run("UPDATE app_alerts SET dismissed_at = $now WHERE id = $id", { id, now: nowIso() });

/** Telegram HTML to the plain text a notification shows. */
export function plainText(htmlText: string): string {
  return htmlText
    .replace(/\s*\(tap to expand\)/gi, "") // Telegram's folding hint; a notification expands on its own
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------- Push, through the hub ----------

/** Sends a data-only ping to every registered phone. The hub router holds the Firebase key. */
async function ping(data: Record<string, string>): Promise<void> {
  // A phone without Firebase registers as "poll:…": it checks for alerts itself, so there's nothing to push.
  const tokens = devices().map((d) => d.token).filter((t) => !t.startsWith("poll:"));
  if (!tokens.length || process.env.JH_NO_PUSH || process.env.JH_NO_TELEGRAM) return;
  const base = process.env.TELEGRAM_API_BASE;
  const secret = process.env.TELEGRAM_BOT_TOKEN;
  if (!base || !secret) return; // only engines on the hub can push
  try {
    const res = await fetch(`${base.replace(/\/+$/, "")}/bot${secret}/jhPush`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tokens, data }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: { invalid?: string[] }; description?: string };
    for (const t of body.result?.invalid ?? []) forgetDevice(t);
    if (!body.ok) logEvent("push.failed", data.kind, body.description ?? res.status);
  } catch (err) {
    logEvent("push.failed", data.kind, String(err).slice(0, 200));
  }
}
