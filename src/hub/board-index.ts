import type { DatabaseSync } from "node:sqlite";
import { BOARD_LABEL, boardUrl, parseBoard, readBoard, type Board, type BoardType, type Fetch } from "../pipeline/boards.ts";

/**
 * A shared list of open roles, read once a day from a list of companies' public job boards. The
 * landing page matches a visitor's role against it ("open roles like yours, and when each one
 * opened"), and later the app's Discover tab can read it too.
 *
 * Plain code, no AI. It only calls the six job boards' public APIs, for boards on the list.
 *
 * When a role opened: the board's own date when it gives one. Otherwise the day the list first saw
 * the role, but only for roles that appeared after the board's first read; a role that was already
 * up on that first read has no known start.
 */

export interface IndexBoard { type: BoardType; slug: string; company: string }

export interface IndexedRole {
  company: string;
  title: string;
  location: string | null;
  remote: boolean | null;
  url: string;
  board: string;
  /** ISO date the role opened, or null when nobody knows. */
  openedAt: string | null;
  /** Whole days since it opened, or null. */
  daysOpen: number | null;
}

export interface RoleMatches {
  role: string;
  /** How many open roles matched, before the limit. */
  total: number;
  roles: IndexedRole[];
  /** Companies on the list, and when the list was last read (ISO), so the page can say so. */
  companies: number;
  checkedAt: string | null;
}

export function initBoardIndex(db: DatabaseSync) {
  db.exec(`
CREATE TABLE IF NOT EXISTS index_boards (
  type TEXT NOT NULL, slug TEXT NOT NULL, company TEXT NOT NULL,
  added_at INTEGER NOT NULL, read_at INTEGER, ok_at INTEGER, error TEXT,
  PRIMARY KEY (type, slug)
);
CREATE TABLE IF NOT EXISTS index_roles (
  type TEXT NOT NULL, slug TEXT NOT NULL, id TEXT NOT NULL,
  title TEXT NOT NULL, location TEXT, remote INTEGER, url TEXT NOT NULL,
  published_at TEXT, first_seen INTEGER NOT NULL, on_first_read INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER NOT NULL, closed_at INTEGER,
  PRIMARY KEY (type, slug, id)
);
CREATE INDEX IF NOT EXISTS index_roles_open ON index_roles (closed_at);
`);
}

/** "greenhouse:stripe" or any board link → a board. */
export function boardFrom(text: string): Board | null {
  const m = text.trim().match(/^(greenhouse|lever|ashby|workable|smartrecruiters|recruitee):([a-z0-9_.%-]+)$/i);
  return m ? { type: m[1].toLowerCase() as BoardType, slug: m[2] } : parseBoard(text);
}

/** Adds boards that aren't on the list yet. Returns how many were added. */
export function addBoards(db: DatabaseSync, boards: IndexBoard[], now = Date.now()): number {
  const add = db.prepare("INSERT OR IGNORE INTO index_boards (type, slug, company, added_at) VALUES (?, ?, ?, ?)");
  let n = 0;
  for (const b of boards) n += Number(add.run(b.type, b.slug, b.company, now).changes);
  return n;
}

export const listBoards = (db: DatabaseSync) =>
  db.prepare("SELECT type, slug, company, read_at, ok_at, error FROM index_boards ORDER BY company").all() as unknown as
    (IndexBoard & { read_at: number | null; ok_at: number | null; error: string | null })[];

/** Closed roles are kept this long, then dropped. */
const KEEP_CLOSED_MS = 30 * 86_400_000;

/**
 * Reads every board on the list, one at a time with a pause between them, and updates the roles:
 * new ones are added, ones still up are touched, and ones gone from their board are marked closed.
 */
/** When the list was last read in full, or null if never. */
export const lastRefresh = (db: DatabaseSync) =>
  (db.prepare("SELECT max(ok_at) AS at FROM index_boards").get() as { at: number | null }).at;

export async function refreshIndex(db: DatabaseSync, o: { fetch?: Fetch; now?: () => number; pauseMs?: number; log?: (m: string) => void } = {}) {
  const now = o.now ?? Date.now, log = o.log ?? (() => {});
  const boards = db.prepare("SELECT type, slug, company, ok_at FROM index_boards").all() as unknown as (IndexBoard & { ok_at: number | null })[];
  let read = 0, failed = 0, added = 0, closed = 0;
  const upsert = db.prepare(`INSERT INTO index_roles (type, slug, id, title, location, remote, url, published_at, first_seen, on_first_read, last_seen)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (type, slug, id) DO UPDATE SET title = excluded.title, location = excluded.location, remote = excluded.remote,
      url = excluded.url, published_at = coalesce(excluded.published_at, index_roles.published_at), last_seen = excluded.last_seen, closed_at = NULL`);
  for (const [i, b] of boards.entries()) {
    if (i > 0 && o.pauseMs) await new Promise((r) => setTimeout(r, o.pauseMs));
    const t = now();
    let r: Awaited<ReturnType<typeof readBoard>> | undefined;
    try { r = await readBoard(b, o.fetch); } catch (err) {
      failed++;
      db.prepare("UPDATE index_boards SET read_at = ?, error = ? WHERE type = ? AND slug = ?").run(t, String(err instanceof Error ? err.message : err).slice(0, 200), b.type, b.slug);
      continue;
    }
    if (!r) {
      failed++;
      db.prepare("UPDATE index_boards SET read_at = ?, error = ? WHERE type = ? AND slug = ?").run(t, "The board isn't there any more", b.type, b.slug);
      continue;
    }
    read++;
    const firstRead = b.ok_at === null ? 1 : 0;
    const before = Number((db.prepare("SELECT count(*) AS n FROM index_roles WHERE type = ? AND slug = ?").get(b.type, b.slug) as { n: number }).n);
    db.exec("BEGIN");
    try {
      for (const p of r.postings) {
        if (!p.id || !p.title || !p.url) continue;
        upsert.run(b.type, b.slug, p.id, p.title.trim().slice(0, 300), p.location?.slice(0, 200) ?? null, p.remote === null ? null : Number(p.remote), p.url, p.publishedAt, t, firstRead, t);
      }
      closed += Number(db.prepare("UPDATE index_roles SET closed_at = ? WHERE type = ? AND slug = ? AND closed_at IS NULL AND last_seen < ?").run(t, b.type, b.slug, t).changes);
      db.prepare("UPDATE index_boards SET read_at = ?, ok_at = ?, error = NULL WHERE type = ? AND slug = ?").run(t, t, b.type, b.slug);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    added += Math.max(0, Number((db.prepare("SELECT count(*) AS n FROM index_roles WHERE type = ? AND slug = ?").get(b.type, b.slug) as { n: number }).n) - before);
  }
  db.prepare("DELETE FROM index_roles WHERE closed_at IS NOT NULL AND closed_at < ?").run(now() - KEEP_CLOSED_MS);
  const summary = { boards: boards.length, read, failed, added, closed };
  log(`board index: read ${read} of ${boards.length} boards, ${added} new roles, ${closed} closed${failed ? `, ${failed} couldn't be read` : ""}`);
  return summary;
}

// ---------- Matching a role ----------

/** Words too broad to match a title on their own ("Senior Manager"). Same idea as the engine's title check. */
const GENERIC = new Set([
  "developer", "developers", "engineer", "engineering", "manager", "management", "lead", "leader", "senior", "head", "junior",
  "role", "roles", "program", "programs", "programme", "team", "specialist", "associate", "executive", "director", "vp",
  "principal", "staff", "experience", "based", "led", "marketing", "operations", "strategy", "global", "remote",
  "technical", "product", "business", "content", "growth", "and", "the", "for", "of", "with",
]);
const EARLY = /\b(?:intern|internship|apprentice|apprenticeship|trainee|fresher|new grad)\b/i;
/** Level words: "Senior Developer Advocate" should still find "Developer Advocate". */
const LEVEL = new Set(["senior", "junior", "lead", "leader", "head", "principal", "staff", "director", "vp", "associate", "sr", "jr", "chief", "global", "remote", "based", "and", "the", "for", "of", "with"]);

const expand = (s: string) => s.toLowerCase()
  .replace(/\bdev ?rel\b/g, "developer relations").replace(/\bdx\b/g, "developer experience").replace(/\bgtm\b/g, "go-to-market")
  .replace(/\bsde\b|\bswe\b/g, "software engineer").replace(/\bsre\b/g, "site reliability engineer")
  .replace(/\bux\b/g, "user experience").replace(/\bui\b/g, "user interface").replace(/&/g, " and ")
  .replace(/[^a-z0-9+#]+/g, " ").replace(/\s+/g, " ").trim();
const stem = (w: string) => w.replace(/(?:acy|ate|ates|ating|ation|ations|ions|ion|ers|er|s)$/i, "");
const words = (s: string) => s.split(" ").filter((w) => w.length >= 3 && !GENERIC.has(w)).map(stem);
const allWords = (s: string) => s.split(" ").filter((w) => w.length >= 2 && !LEVEL.has(w)).map(stem);

/**
 * How well a title matches a role someone typed: 2 when the title holds the whole role ("Senior
 * Developer Advocate" for "developer advocate"), 1 when it holds every word of it apart from level
 * words like "senior" ("Advocate, Developer Relations"), 0 otherwise. A role made only of broad
 * words ("Product Manager") needs the whole phrase. Early-career roles only match when asked for.
 */
export function titleMatch(role: string, title: string): 0 | 1 | 2 {
  const q = expand(role), t = expand(title);
  if (!q || !t) return 0;
  if (EARLY.test(t) && !EARLY.test(q)) return 0;
  if (` ${t} `.includes(` ${q} `)) return 2;
  if (!words(q).length) return 0;
  const have = new Set(allWords(t));
  return allWords(q).every((w) => have.has(w)) ? 1 : 0;
}

/** Open roles that match, best match first, then the newest. */
export function findRoles(db: DatabaseSync, role: string, o: { limit?: number; now?: number } = {}): RoleMatches {
  const now = o.now ?? Date.now(), limit = o.limit ?? 6;
  const rows = db.prepare(`SELECT r.type, r.slug, r.title, r.location, r.remote, r.url, r.published_at, r.first_seen, r.on_first_read, b.company
    FROM index_roles r JOIN index_boards b ON b.type = r.type AND b.slug = r.slug WHERE r.closed_at IS NULL`).all() as unknown as {
      type: BoardType; slug: string; title: string; location: string | null; remote: number | null; url: string;
      published_at: string | null; first_seen: number; on_first_read: number; company: string;
    }[];
  const hits = rows.map((r) => ({ r, score: titleMatch(role, r.title) })).filter((h) => h.score > 0).map(({ r, score }) => {
    const opened = r.published_at ?? (r.on_first_read ? null : new Date(r.first_seen).toISOString());
    const days = opened ? Math.max(0, Math.floor((now - Date.parse(opened)) / 86_400_000)) : null;
    const out: IndexedRole = {
      company: r.company, title: r.title, location: r.location, remote: r.remote === null ? null : r.remote === 1, url: r.url,
      board: BOARD_LABEL[r.type], openedAt: opened, daysOpen: days,
    };
    return { out, score };
  });
  // Best match first; within that, roles with a known date (newest first) before ones without.
  hits.sort((a, b) => b.score - a.score || (a.out.daysOpen ?? 1e9) - (b.out.daysOpen ?? 1e9));
  // At most two roles from one company, so one big board doesn't fill the list.
  const per = new Map<string, number>(), picked: IndexedRole[] = [];
  for (const h of hits) {
    const n = per.get(h.out.company) ?? 0;
    if (n >= 2) continue;
    per.set(h.out.company, n + 1);
    picked.push(h.out);
    if (picked.length >= limit) break;
  }
  const meta = db.prepare("SELECT count(*) AS n, max(ok_at) AS at FROM index_boards").get() as { n: number; at: number | null };
  return { role, total: hits.length, roles: picked, companies: Number(meta.n), checkedAt: meta.at ? new Date(meta.at).toISOString() : null };
}

// ---------- Discover: one person's roles, grouped by company ----------

/** A company on the shared list with open roles matching someone's target roles. */
export interface DiscoverCompany {
  company: string;
  board: { type: BoardType; slug: string; url: string; label: string };
  /** How many open roles there matched. */
  total: number;
  /** The newest matching roles (ones with a known date first). */
  roles: (IndexedRole & { matched: string })[];
  /** Days since the newest matching role opened, or null when none has a date. */
  newestDays: number | null;
}

export interface DiscoverAnswer {
  roles: string[];
  companies: DiscoverCompany[];
  /** Companies on the list, and when it was last read (ISO). */
  listed: number;
  checkedAt: string | null;
}

/**
 * Open roles on the shared list that match any of a person's target roles, grouped by company:
 * companies with the most recently opened match first. Plain title matching, as findRoles.
 */
export function discoverFor(db: DatabaseSync, roles: string[], o: { now?: number; companies?: number; perCompany?: number } = {}): DiscoverAnswer {
  const now = o.now ?? Date.now(), maxCompanies = o.companies ?? 30, per = o.perCompany ?? 3;
  const wanted = [...new Set(roles.map((r) => r.trim().replace(/\s+/g, " ").slice(0, 80)).filter((r) => r.length >= 2))].slice(0, 20);
  const meta = db.prepare("SELECT count(*) AS n, max(ok_at) AS at FROM index_boards").get() as { n: number; at: number | null };
  const out: DiscoverAnswer = { roles: wanted, companies: [], listed: Number(meta.n), checkedAt: meta.at ? new Date(meta.at).toISOString() : null };
  if (!wanted.length) return out;
  const rows = db.prepare(`SELECT r.type, r.slug, r.title, r.location, r.remote, r.url, r.published_at, r.first_seen, r.on_first_read, b.company
    FROM index_roles r JOIN index_boards b ON b.type = r.type AND b.slug = r.slug WHERE r.closed_at IS NULL`).all() as unknown as {
      type: BoardType; slug: string; title: string; location: string | null; remote: number | null; url: string;
      published_at: string | null; first_seen: number; on_first_read: number; company: string;
    }[];
  const groups = new Map<string, DiscoverCompany>();
  for (const r of rows) {
    const matched = wanted.find((w) => titleMatch(w, r.title) > 0);
    if (!matched) continue;
    const opened = r.published_at ?? (r.on_first_read ? null : new Date(r.first_seen).toISOString());
    const days = opened ? Math.max(0, Math.floor((now - Date.parse(opened)) / 86_400_000)) : null;
    const key = `${r.type}:${r.slug}`;
    let g = groups.get(key);
    if (!g) {
      const board = { type: r.type, slug: r.slug };
      g = { company: r.company, board: { ...board, url: boardUrl(board), label: BOARD_LABEL[r.type] }, total: 0, roles: [], newestDays: null };
      groups.set(key, g);
    }
    g.total++;
    g.roles.push({
      company: r.company, title: r.title, location: r.location, remote: r.remote === null ? null : r.remote === 1, url: r.url,
      board: BOARD_LABEL[r.type], openedAt: opened, daysOpen: days, matched,
    });
  }
  const byNewest = (a: number | null, b: number | null) => (a ?? 1e9) - (b ?? 1e9);
  for (const g of groups.values()) {
    g.roles.sort((a, b) => byNewest(a.daysOpen, b.daysOpen) || a.title.localeCompare(b.title));
    g.roles = g.roles.slice(0, per);
    g.newestDays = g.roles[0]?.daysOpen ?? null;
  }
  out.companies = [...groups.values()]
    .sort((a, b) => byNewest(a.newestDays, b.newestDays) || b.total - a.total || a.company.localeCompare(b.company))
    .slice(0, maxCompanies);
  return out;
}

/** Small guard for the public route: answers cached briefly, and a cap per address per minute. */
export function rolesService(db: DatabaseSync, opts: { perMinute?: number; cacheMs?: number } = {}) {
  const perMinute = opts.perMinute ?? 20, cacheMs = opts.cacheMs ?? 5 * 60_000;
  const cache = new Map<string, { at: number; value: RoleMatches }>();
  const hits = new Map<string, number[]>();
  return {
    ask(role: string, ip: string, now = Date.now()): RoleMatches | "slow down" | "bad role" {
      const key = role.trim().replace(/\s+/g, " ").slice(0, 80);
      if (key.length < 2) return "bad role";
      const cached = cache.get(key.toLowerCase());
      if (cached && now - cached.at < cacheMs) return cached.value;
      const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= perMinute) return "slow down";
      hits.set(ip, [...recent, now]);
      if (hits.size > 5000) hits.delete(hits.keys().next().value!);
      const value = findRoles(db, key, { now });
      if (cache.size > 500) cache.delete(cache.keys().next().value!);
      cache.set(key.toLowerCase(), { at: now, value });
      return value;
    },
  };
}

