import type { DatabaseSync } from "node:sqlite";

/**
 * What the operator sent each person from /admin (email or Telegram) and the private note they
 * keep on them, in the router's database. The person page lists the messages; Today says when
 * someone was last written to, so the same nudge isn't sent twice.
 */

export type Channel = "email" | "telegram";

export interface SentMessage {
  id: number;
  person: string;
  channel: Channel;
  subject: string;
  body: string;
  sent_at: number;
  /** 1 when it went out; 0 with `error` when it didn't. */
  ok: number;
  error: string | null;
  /** The template it started from, if any. */
  template: string | null;
  /** 1 when the hub sent it on its own (an automatic nudge). */
  auto?: number;
}

export function initMessages(db: DatabaseSync): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS admin_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person TEXT NOT NULL,
  channel TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  error TEXT,
  template TEXT
);
CREATE INDEX IF NOT EXISTS admin_messages_person ON admin_messages (person, sent_at);
CREATE TABLE IF NOT EXISTS admin_notes (person TEXT PRIMARY KEY, text TEXT NOT NULL, updated_at INTEGER NOT NULL);
`);
  const cols = (db.prepare("PRAGMA table_info(admin_messages)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("auto")) db.exec("ALTER TABLE admin_messages ADD COLUMN auto INTEGER NOT NULL DEFAULT 0");
}

export function logMessage(db: DatabaseSync, m: Omit<SentMessage, "id">): void {
  db.prepare("INSERT INTO admin_messages (person, channel, subject, body, sent_at, ok, error, template, auto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(m.person, m.channel, m.subject, m.body, m.sent_at, m.ok, m.error, m.template, m.auto ?? 0);
}

export function messagesFor(db: DatabaseSync, person: string, limit = 50): SentMessage[] {
  return db.prepare("SELECT * FROM admin_messages WHERE person = ? ORDER BY sent_at DESC, id DESC LIMIT ?").all(person, limit) as unknown as SentMessage[];
}

/** Everything sent from /admin, newest first. */
export function allSent(db: DatabaseSync, limit = 2000): SentMessage[] {
  return db.prepare("SELECT * FROM admin_messages ORDER BY sent_at DESC, id DESC LIMIT ?").all(limit) as unknown as SentMessage[];
}

/** The last message that went out to each person. */
export function lastSent(db: DatabaseSync): Map<string, SentMessage> {
  const rows = db.prepare(`SELECT m.* FROM admin_messages m JOIN (SELECT person, max(sent_at) AS t FROM admin_messages WHERE ok = 1 GROUP BY person) l
    ON m.person = l.person AND m.sent_at = l.t WHERE m.ok = 1`).all() as unknown as SentMessage[];
  return new Map(rows.map((r) => [r.person, r]));
}

/** The same message to the same person on the same channel in the last 10 minutes: a double click. */
export function recentDuplicate(db: DatabaseSync, m: { person: string; channel: Channel; subject: string; body: string }, now = Date.now()): SentMessage | null {
  return (db.prepare("SELECT * FROM admin_messages WHERE person = ? AND channel = ? AND subject = ? AND body = ? AND ok = 1 AND sent_at > ? ORDER BY sent_at DESC LIMIT 1")
    .get(m.person, m.channel, m.subject, m.body, now - 10 * 60_000) as unknown as SentMessage | undefined) ?? null;
}

export function noteOf(db: DatabaseSync, person: string): { text: string; updated_at: number } | null {
  return (db.prepare("SELECT text, updated_at FROM admin_notes WHERE person = ?").get(person) as unknown as { text: string; updated_at: number } | undefined) ?? null;
}

export function saveNote(db: DatabaseSync, person: string, text: string, now = Date.now()): void {
  if (!text.trim()) db.prepare("DELETE FROM admin_notes WHERE person = ?").run(person);
  else db.prepare("INSERT INTO admin_notes (person, text, updated_at) VALUES (?, ?, ?) ON CONFLICT(person) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at").run(person, text.trim(), now);
}
