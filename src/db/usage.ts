import type { DatabaseSync } from "node:sqlite";
import { all, db, get, run } from "./index.ts";

/**
 * Which features a person uses, counted per day and channel. Only the feature's name is kept,
 * never which role, page or person it was used on. The dashboard counts here as it serves each
 * request; the desktop app sends its menu clicks in batches (POST /worker/usage); Telegram button taps were already logged as `telegram.button` events (their code, such
 * as `o:build:12`, is the event's ref), so those are read from the event log, which also gives them history.
 */

export type Channel = "dashboard" | "telegram" | "desktop";

/** Every feature that can be counted, so the operator can also see what nobody uses. */
export const FEATURES: Record<string, { label: string; area: string }> = {
  // Pages
  "view.home": { label: "Home", area: "Pages" },
  "view.tasks": { label: "Tasks list", area: "Pages" },
  "view.roles": { label: "Roles list", area: "Pages" },
  "view.role": { label: "Role page", area: "Pages" },
  "view.insights": { label: "What is working", area: "Pages" },
  "view.progress": { label: "Progress", area: "Pages" },
  "view.interviews": { label: "Interviews", area: "Pages" },
  "view.people": { label: "People", area: "Pages" },
  "view.timers": { label: "Timers", area: "Pages" },
  "view.setup": { label: "Setup", area: "Pages" },
  search: { label: "Search", area: "Pages" },
  digest: { label: "Today digest", area: "Pages" },
  // Roles
  "role.add": { label: "Add a role by link", area: "Roles" },
  "role.card": { label: "Open a role summary", area: "Roles" },
  "role.applied": { label: "Mark applied", area: "Roles" },
  "role.drop": { label: "Drop a role", area: "Roles" },
  "role.close": { label: "Close or keep a role", area: "Roles" },
  "role.research": { label: "Research who's hiring", area: "Roles" },
  "role.followup": { label: "Add a follow-up", area: "Roles" },
  // Packs
  "pack.build": { label: "Build pack", area: "Packs" },
  "pack.rebuild": { label: "Rebuild pack", area: "Packs" },
  "pack.fill_in": { label: "Answer pack questions", area: "Packs" },
  "resume.edit": { label: "Edit resume", area: "Packs" },
  "resume.download": { label: "Download resume", area: "Packs" },
  // Actions and outreach
  "action.done": { label: "Mark action done", area: "Actions" },
  "action.snooze": { label: "Snooze action", area: "Actions" },
  "action.drop": { label: "Remove action", area: "Actions" },
  "action.open": { label: "Open action", area: "Actions" },
  "outreach.mark": { label: "Mark note or DM sent", area: "Actions" },
  "people.manage": { label: "Stay-in-touch settings", area: "Actions" },
  // Sources
  "source.add": { label: "Watch a page", area: "Sources" },
  "source.manage": { label: "Manage watched pages", area: "Sources" },
  "company.add": { label: "Watch a company", area: "Sources" },
  "company.manage": { label: "Manage companies", area: "Sources" },
  "x.manage": { label: "X accounts and threads", area: "Sources" },
  // The desktop app's menu
  "desktop.open": { label: "Open the dashboard", area: "Desktop app" },
  "desktop.pause": { label: "Pause preparing", area: "Desktop app" },
  "desktop.resume": { label: "Resume preparing", area: "Desktop app" },
  "desktop.settings": { label: "Desktop settings", area: "Desktop app" },
  // These two keys are historical (the app still sends them for any connection); only the labels are neutral.
  "desktop.check_claude": { label: "Check the AI connection again", area: "Desktop app" },
  "desktop.get_claude": { label: "Get the AI connection set up", area: "Desktop app" },
  "desktop.check_updates": { label: "Check for updates", area: "Desktop app" },
  "desktop.install_update": { label: "Restart to update", area: "Desktop app" },
  "desktop.quit": { label: "Quit the app", area: "Desktop app" },
};

/** The most one batch from the desktop app may add to a feature; more is a bug or abuse. */
const MAX_PER_BATCH = 500;

const SCHEMA = `CREATE TABLE IF NOT EXISTS feature_usage (
  day TEXT NOT NULL, feature TEXT NOT NULL, channel TEXT NOT NULL, n INTEGER NOT NULL,
  PRIMARY KEY (day, feature, channel)
)`;
const ready = new WeakSet<DatabaseSync>();

export function recordUse(feature: string, channel: Channel, now = Date.now(), count = 1): void {
  try {
    const d = db();
    if (!ready.has(d)) { d.exec(SCHEMA); ready.add(d); }
    run(`INSERT INTO feature_usage (day, feature, channel, n) VALUES ($day, $feature, $channel, $count)
      ON CONFLICT (day, feature, channel) DO UPDATE SET n = n + $count`, { day: new Date(now).toISOString().slice(0, 10), feature, channel, count });
  } catch {
    // Counting must never break the request it counts.
  }
}

/** The dashboard feature a request is, or null for assets, worker calls and routes not worth counting. */
export function dashboardFeature(method: string, pathname: string): string | null {
  const post = method === "POST";
  if (pathname.startsWith("/worker/")) return null;
  const m = pathname.match(/^\/(a|o|r)\/\d+\/(\w+)$/);
  if (m && post) {
    const [, scope, verb] = m;
    if (scope === "r") return "outreach.mark";
    if (scope === "a") return verb === "opened" ? "action.open" : ["done", "snooze", "drop"].includes(verb) ? `action.${verb}` : null;
    return ({ applied: "role.applied", drop: "role.drop", build: "pack.build", repack: "pack.rebuild", research: "role.research", followup: "role.followup", remind: "role.followup" } as Record<string, string>)[verb] ?? null;
  }
  if (/^\/s\/\d+\//.test(pathname) && post) return "source.manage";
  if (/^\/c\/\d+\//.test(pathname) && post) return "company.manage";
  if (/^\/p\/\d+\//.test(pathname) && post) return "people.manage";
  if (/^\/resume\/\d+\/(edit|save|rebuild)$/.test(pathname)) return "resume.edit";
  if (/^\/resume\/\d+$/.test(pathname)) return "resume.download";
  if (/^\/o\/\d+$/.test(pathname)) return "view.role";
  if (post) return ({ "/sources": "source.add", "/companies": "company.add", "/add": "role.add" } as Record<string, string>)[pathname] ?? null;
  if (pathname.startsWith("/setup")) return "view.setup";
  return ({
    "/": "view.home", "/tasks": "view.tasks", "/list": "view.roles", "/insights": "view.insights", "/progress": "view.progress",
    "/interviews": "view.interviews", "/people": "view.people", "/sources": "source.manage", "/companies": "company.manage",
    "/timers": "view.timers", "/search": "search",
  } as Record<string, string>)[pathname] ?? null;
}

/** The feature a Telegram button code (`scope:verb:id`) is. */
export function buttonFeature(code: string): string | null {
  const [scope, verb] = code.split(":");
  if (scope === "a") return verb === "open" ? "action.open" : ["done", "snooze", "drop"].includes(verb) ? `action.${verb}` : null;
  if (scope === "o") {
    return ({ card: "role.card", build: "pack.build", applied: "role.applied", drop: "role.drop", close: "role.close", keepopen: "role.close", closenote: "role.close" } as Record<string, string>)[verb] ?? "role.card";
  }
  if (scope === "r") return "outreach.mark";
  if (scope === "s") return "source.manage";
  if (scope === "c") return "company.manage";
  if (scope === "w") return "source.add";
  if (scope === "p") return "people.manage";
  if (scope === "x") return "x.manage";
  return null;
}

/** The feature a typed Telegram message is. */
export function telegramTextFeature(text: string, isFillIn: boolean): string | null {
  if (isFillIn) return "pack.fill_in";
  if (text === "/today" || text === "/start") return "digest";
  if (/^\/sources\b/.test(text)) return "source.manage";
  if (/^\/companies\b/.test(text)) return "company.manage";
  if (/^\/company\b/.test(text)) return "company.add";
  if (/^\/watch\b/.test(text)) return "source.add";
  if (/^\/x(un)?(follow)?\b/.test(text)) return "x.manage";
  if (/https?:\/\/\S+/.test(text)) return "role.add";
  return null;
}

/**
 * A batch of menu clicks from the desktop app, as `{ counts: { "desktop.pause": 2 } }`. Only known
 * desktop features are kept. Returns how many clicks were recorded.
 */
export function recordDesktopBatch(body: unknown, now = Date.now()): number {
  const counts = (body as { counts?: unknown } | null)?.counts;
  if (!counts || typeof counts !== "object") return 0;
  let recorded = 0;
  for (const [feature, raw] of Object.entries(counts as Record<string, unknown>)) {
    const n = Math.floor(Number(raw));
    if (!feature.startsWith("desktop.") || !FEATURES[feature] || !Number.isFinite(n) || n < 1) continue;
    const count = Math.min(n, MAX_PER_BATCH);
    recordUse(feature, "desktop", now, count);
    recorded += count;
  }
  return recorded;
}

export interface UsageRow { feature: string; channel: Channel; n: number; last: string }

/** Uses per feature and channel since `since` (an ISO time), with the last day each was used. */
export function usageSince(since: string): UsageRow[] {
  const d = db();
  if (!ready.has(d)) { d.exec(SCHEMA); ready.add(d); }
  const rows = new Map<string, UsageRow>();
  const add = (feature: string | null, channel: Channel, n: number, last: string) => {
    if (!feature) return;
    const key = `${feature}|${channel}`;
    const r = rows.get(key) ?? { feature, channel, n: 0, last };
    r.n += n;
    if (last > r.last) r.last = last;
    rows.set(key, r);
  };
  for (const r of all<{ feature: string; channel: Channel; n: number; last: string }>(
    "SELECT feature, channel, sum(n) AS n, max(day) AS last FROM feature_usage WHERE day >= $day GROUP BY feature, channel", { day: since.slice(0, 10) })) {
    add(r.feature, r.channel, Number(r.n), r.last);
  }
  for (const r of all<{ code: string | null; at: string }>("SELECT coalesce(ref, detail) AS code, at FROM events WHERE kind = 'telegram.button' AND at >= $since", { since })) {
    if (r.code) add(buttonFeature(r.code), "telegram", 1, r.at.slice(0, 10));
  }
  return [...rows.values()];
}

/** For tests. */
export const usageTotal = () => Number(get<{ n: number }>("SELECT coalesce(sum(n), 0) AS n FROM feature_usage")?.n ?? 0);
