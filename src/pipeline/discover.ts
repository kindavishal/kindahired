import type { DiscoverAnswer, DiscoverCompany } from "../hub/board-index.ts";
import { loadProfile, searchTerms } from "../config.ts";
import { kvGet, kvSet, logEvent } from "../db/index.ts";
import { listCompanies, findCompanyByName } from "./companies.ts";
import type { Fetch } from "./boards.ts";

/**
 * Discover: companies on the hub's shared list of open roles (src/hub/board-index.ts) that have
 * roles matching my target roles, so I can watch the ones I didn't know were hiring. The engine
 * asks the router on the hub, signed with its worker token; the hub matches titles in plain code.
 * Running locally with no hub, Discover is empty and says why.
 */

export type { DiscoverAnswer, DiscoverCompany };

/** One company in my Discover list, with a short code its Watch button uses. */
export interface Discovered extends DiscoverCompany {
  /** Stable number for this board: `c:watch:<key>`. */
  key: number;
  /** Already on my watch list. */
  watching: boolean;
}

export type DiscoverResult =
  | { state: "local" }
  | { state: "no-roles" }
  | { state: "error"; message: string }
  | { state: "ok"; roles: string[]; companies: Discovered[]; listed: number; checkedAt: string | null };

/** Where the router is: JH_ROUTER_URL, else the origin of the Telegram relay (the router itself). */
export function routerBase(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.JH_ROUTER_URL) return env.JH_ROUTER_URL.replace(/\/+$/, "");
  const relay = env.TELEGRAM_API_BASE;
  if (!relay || !/\/relay\/?$/.test(relay)) return null;
  try { return new URL(relay).origin; } catch { return null; }
}

/** The roles Discover matches: my search phrases, else my targets. */
export function discoverRoles(): string[] {
  const terms = searchTerms();
  if (terms.length) return terms;
  try { return loadProfile().targets ?? []; } catch { return []; }
}

const CACHE_MS = 30 * 60_000;
let cache: { key: string; at: number; value: DiscoverResult } | null = null;
/** Forget the cached answer (after a Watch, and in tests). */
export const clearDiscoverCache = () => { cache = null; };

/** Matches from the hub, with my watched companies marked. Cached for half an hour. */
export async function loadDiscover(o: { fetch?: Fetch; env?: NodeJS.ProcessEnv; roles?: string[]; force?: boolean; now?: number } = {}): Promise<DiscoverResult> {
  const env = o.env ?? process.env, now = o.now ?? Date.now();
  const base = routerBase(env), token = env.JH_WORKER_TOKEN ?? "";
  if (!base || !token) return { state: "local" };
  const roles = o.roles ?? discoverRoles();
  if (!roles.length) return { state: "no-roles" };
  const key = `${base}|${roles.join("|")}`;
  if (!o.force && cache && cache.key === key && now - cache.at < CACHE_MS && cache.value.state === "ok") return mark(cache.value);
  const q = new URLSearchParams(roles.map((r) => ["role", r]));
  let value: DiscoverResult;
  try {
    const res = await (o.fetch ?? fetch)(`${base}/engine/discover?${q}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`the hub answered ${res.status}`);
    const a = (await res.json()) as DiscoverAnswer;
    value = { state: "ok", roles: a.roles, listed: a.listed, checkedAt: a.checkedAt, companies: a.companies.map((c) => ({ ...c, key: discoverKey(c), watching: false })) };
  } catch (err) {
    logEvent("discover.failed", null, String(err instanceof Error ? err.message : err).slice(0, 200));
    return { state: "error", message: "The shared list couldn't be read right now. Try again in a few minutes." };
  }
  cache = { key, at: now, value };
  return mark(value);
}

/** Marks the companies I already watch, by board or by name (fresh each time: Watch changes it). */
function mark(v: DiscoverResult): DiscoverResult {
  if (v.state !== "ok") return v;
  const boards = new Set(listCompanies().filter((c) => c.board_type && c.board_slug).map((c) => `${c.board_type}:${c.board_slug!.toLowerCase()}`));
  return {
    ...v,
    companies: v.companies.map((c) => ({ ...c, watching: boards.has(`${c.board.type}:${c.board.slug.toLowerCase()}`) || Boolean(findCompanyByName(c.company)) })),
  };
}

/** A stable short number for a board, so a button can name it within Telegram's 64 bytes. */
export function discoverKey(c: Pick<DiscoverCompany, "company" | "board">): number {
  const id = `discover.key:${c.board.type}:${c.board.slug.toLowerCase()}`;
  const known = Number(kvGet(id));
  if (known) return known;
  const n = Number(kvGet("discover.next") ?? 1);
  kvSet("discover.next", String(n + 1));
  kvSet(id, String(n));
  kvSet(`discover:${n}`, JSON.stringify({ company: c.company, url: c.board.url }));
  return n;
}

/** The company and board link behind a key, or null when it's unknown. */
export function discoverEntry(key: number): { company: string; url: string } | null {
  try { return JSON.parse(kvGet(`discover:${key}`) ?? "null"); } catch { return null; }
}

type AddCompanies = (text: string, via: string) => Promise<{ lines: string[]; ids: number[] }>;

/** Watch: adds the company with its board link, through the same path as adding one by hand. */
export async function watchDiscovered(key: number, addCompanies: AddCompanies | undefined): Promise<{ ok: boolean; text: string; company?: string }> {
  const e = discoverEntry(key);
  if (!e) return { ok: false, text: "That company isn't in Discover any more. Open Discover again." };
  if (!addCompanies) return { ok: false, text: "That couldn't be added right now. Try again in a minute." };
  const r = await addCompanies(`${e.company.replace(/\|/g, " ")} | ${e.url}`, "discover");
  logEvent("discover.watch", r.ids[0] ?? null, e.company);
  return { ok: r.ids.length > 0, text: r.lines.join("\n") || `Watching ${e.company}.`, company: e.company };
}

/** "opened today", "opened 3 days ago", or "" when nobody knows. */
export function openedLabel(days: number | null): string {
  if (days === null) return "";
  return days === 0 ? "opened today" : days === 1 ? "opened yesterday" : `opened ${days} days ago`;
}

