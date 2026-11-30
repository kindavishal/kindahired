import type { DatabaseSync } from "node:sqlite";

/**
 * The operator's switches for /admin, kept in the router's database:
 *   autoNudges        setup and challenge nudges send on their own (on unless paused)
 *   challengeStart    the day the daily challenge began (YYYY-MM-DD), or null when it isn't running
 *   challengeTarget   roles to apply to each day to count the day as done
 */

export interface AdminSettings {
  autoNudges: boolean;
  challengeStart: string | null;
  challengeTarget: number;
}

export const DEFAULT_SETTINGS: AdminSettings = { autoNudges: true, challengeStart: null, challengeTarget: 1 };

export function initSettings(db: DatabaseSync): void {
  db.exec("CREATE TABLE IF NOT EXISTS admin_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
}

export function readSettings(db: DatabaseSync): AdminSettings {
  const rows = new Map((db.prepare("SELECT key, value FROM admin_settings").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  const target = Number(rows.get("challengeTarget"));
  return {
    autoNudges: rows.get("autoNudges") !== "off",
    challengeStart: /^\d{4}-\d{2}-\d{2}$/.test(rows.get("challengeStart") ?? "") ? rows.get("challengeStart")! : null,
    challengeTarget: Number.isInteger(target) && target >= 1 && target <= 20 ? target : DEFAULT_SETTINGS.challengeTarget,
  };
}

export function writeSetting(db: DatabaseSync, key: keyof AdminSettings, value: string | null): void {
  if (value === null) db.prepare("DELETE FROM admin_settings WHERE key = ?").run(key);
  else db.prepare("INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
