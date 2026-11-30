import type { DatabaseSync } from "node:sqlite";

/**
 * The operator's switches for /admin, kept in the router's database:
 *   autoNudges   setup and activity nudges send on their own (on unless paused)
 */

export interface AdminSettings {
  autoNudges: boolean;
}

export const DEFAULT_SETTINGS: AdminSettings = { autoNudges: true };

export function initSettings(db: DatabaseSync): void {
  db.exec("CREATE TABLE IF NOT EXISTS admin_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
}

export function readSettings(db: DatabaseSync): AdminSettings {
  const rows = new Map((db.prepare("SELECT key, value FROM admin_settings").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  return { autoNudges: rows.get("autoNudges") !== "off" };
}

export function writeSetting(db: DatabaseSync, key: keyof AdminSettings, value: string | null): void {
  if (value === null) db.prepare("DELETE FROM admin_settings WHERE key = ?").run(key);
  else db.prepare("INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
