import type { DatabaseSync } from "node:sqlite";

/**
 * What the operator set aside on /admin's Today queue, kept in the router's database.
 * A snooze hides an item until a time. "Handled" hides it for as long as its reasons stay the
 * same: when something new happens to that person or request, it comes back.
 */

export interface Snooze {
  key: string;
  /** Epoch ms; the item is hidden until then. */
  until: number;
  /** Set for "handled": the reasons it was hidden with. Different reasons bring it back. */
  text: string | null;
}

const HANDLED_FOR = 365 * 24 * 3_600_000;

export function initSnoozes(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS admin_snoozes (key TEXT PRIMARY KEY, until INTEGER NOT NULL, text TEXT)`);
}

export function listSnoozes(db: DatabaseSync, now = Date.now()): Snooze[] {
  return db.prepare("SELECT key, until, text FROM admin_snoozes WHERE until > ?").all(now) as unknown as Snooze[];
}

export function snooze(db: DatabaseSync, key: string, until: number): void {
  db.prepare("INSERT INTO admin_snoozes (key, until, text) VALUES (?, ?, NULL) ON CONFLICT(key) DO UPDATE SET until = excluded.until, text = NULL").run(key, until);
}

export function markHandled(db: DatabaseSync, key: string, text: string, now = Date.now()): void {
  db.prepare("INSERT INTO admin_snoozes (key, until, text) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET until = excluded.until, text = excluded.text").run(key, now + HANDLED_FOR, text);
}

export function unsnooze(db: DatabaseSync, key: string): void {
  db.prepare("DELETE FROM admin_snoozes WHERE key = ?").run(key);
}

/** When "Tomorrow", "In 3 days" and "Next week" end: 9:00 IST, the operator's morning. */
export function snoozeUntil(choice: string, now = Date.now()): number | null {
  const days = choice === "1d" ? 1 : choice === "3d" ? 3 : choice === "7d" ? 7 : null;
  if (days === null) return null;
  const IST = 5.5 * 3_600_000, DAY = 24 * 3_600_000;
  const startOfToday = Math.floor((now + IST) / DAY) * DAY - IST;
  return startOfToday + days * DAY + 9 * 3_600_000;
}
