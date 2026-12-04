import type { AccessRequest } from "./early-access.ts";
import type { Step } from "./provision.ts";
import type { EngineStats, Lifecycle, Outcome, SourceKind } from "../worker/stats.ts";
import { FEATURES, type Channel } from "../db/usage.ts";
import { TABLE_CSS, TABLE_JS } from "../web/table-tools.ts";
import { links, type Links } from "./emails.ts";
import type { Snooze } from "./admin-snooze.ts";
import { notesFor, todayItems, todayView, type NoteKey } from "./admin-today.ts";
import type { SentMessage } from "./admin-messages.ts";
import { personView, stageOf } from "./admin-person.ts";
import { TEMPLATES, segments, setupNudges, templateOf } from "./admin-nudges.ts";
import { BULK_MAX, composeView, messagesView, type ComposeGroup } from "./admin-bulk.ts";
import { activityLine, activityNudges, activityRows, activityView, type ActivityRow } from "./admin-activity.ts";
import { DEFAULT_SETTINGS, type AdminSettings } from "./admin-settings.ts";
import { adminSearch, resultsHtml, searchView, SEARCH_DIALOG, SEARCH_JS, type Answer, type SearchContext } from "./admin-search.ts";
import { NUDGE_RULES, type ActivityVars } from "./admin-nudges.ts";

/**
 * The operator's /admin pages, served by the router behind the gateway's sign-in, with a sidebar
 * like the dashboard's:
 *   Today     /admin            one ranked queue of what to do now, each with its button (admin-today.ts)
 *   People    /admin/people     everyone on the hub with the counts their engine reports
 *   Access    /admin/access     requests waiting, failed setups, waiting for room, approved
 *   Insights  /admin/insights   sign-ups, activation, the job lifecycle and feature usage
 * `adminInsights` computes every number once; the pages and /admin/insights.json read from it.
 */

export interface PersonRow {
  id: string;
  email: string;
  telegram: boolean;
  /** Telegram updates the router queued for them in the last day. */
  telegram24h?: number;
  /** From their engine's /worker/status; null when the engine didn't answer. */
  app: { lastSeen: string | null; queued: number } | null;
  /** From their engine's /worker/stats; null when the engine didn't answer or is too old to have it. */
  stats?: EngineStats | null;
}

type Health = "online" | "offline" | "setup" | "down";
type Level = "high" | "medium" | "low";

export type Issue =
  | "request-waiting" | "setup-failed" | "room"
  | "engine-down" | "no-app" | "offline" | "jobs-failing" | "packs-failed" | "sources-failing" | "overdue" | "no-roles" | "no-telegram";
export interface Attention {
  level: Level; who: string; text: string; issue: Issue;
  /** What it is about: an early-access request, or a person on the hub. */
  request?: number; person?: string;
  /** Orders items within a level; bigger first. */
  weight: number;
}
export interface FunnelStep { label: string; count: number; hint: string }
export interface PersonInsight extends PersonRow { health: Health; lastActive: string | null; issues: number }

export interface Insights {
  generatedAt: string;
  totals: {
    people: number; onlineNow: number; activeThisWeek: number; pending: number; oldestPendingHours: number | null;
    rolesThisWeek: number; packsThisWeek: number; appliedThisWeek: number; interviewing: number; offers: number;
    outreachSent: number; outreachReplied: number; openActions: number; overdueActions: number;
    jobsDone24h: number; jobsFailed24h: number;
    /** Declined requests: people waiting for room. */
    waitingForRoom: number;
    /** Seats this hub has free (capacity.ts), when known. */
    seatsLeft: number | null;
  };
  signups: {
    /** Oldest day first, UTC dates. */
    days: { date: string; requests: number; approved: number }[];
    last30d: number; prev30d: number; approvalRate: number | null; medianDecisionHours: number | null; verifiedShare: number | null;
    /** The roles people typed on the landing page, most asked first (last 90 days). */
    wanted: { role: string; count: number }[];
  };
  funnel: FunnelStep[];
  attention: Attention[];
  people: PersonInsight[];
  lifecycle: LifecycleInsight;
  usage: UsageInsight;
}

export interface Timing { label: string; median: number | null; p75: number | null; count: number }
export interface LifecycleInsight {
  /** Engines that reported lifecycle numbers. */
  reporting: number;
  stages: { label: string; count: number }[];
  ends: { rejected: number; dropped: number; skipped: number };
  timings: Timing[];
  leaks: Lifecycle["leaks"];
  bySource: ({ kind: SourceKind } & Outcome)[];
  byFit: ({ verdict: string } & Outcome)[];
  outreach: Lifecycle["outreach"];
  changes: Lifecycle["changes"];
}
export interface FeatureUse { feature: string; label: string; area: string; people: number; uses: number; byChannel: Record<Channel, number>; last: string | null }
export interface UsageInsight { reporting: number; features: FeatureUse[]; unused: { feature: string; label: string; area: string }[] }

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The desktop app checks in at least this often while the computer is awake. */
const ONLINE_MS = 2 * 60_000;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

function ago(iso: string | number | null, now = Date.now()): string {
  if (iso === null) return "never";
  const t = typeof iso === "number" ? iso : Date.parse(iso);
  const m = Math.round((now - t) / 60_000);
  if (m < 2) return "just now";
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

function hours(h: number | null): string {
  if (h === null) return "–";
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 36) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} days`;
}

const healthOf = (p: PersonRow, now: number): Health =>
  p.app === null ? "down" : !p.app.lastSeen ? "setup" : now - ms(p.app.lastSeen) < ONLINE_MS ? "online" : "offline";

const parseSteps = (json: string | null): Step[] => {
  if (!json) return [];
  try { return JSON.parse(json) as Step[]; } catch { return []; }
};

/** Every number on the page, computed once from the requests and the people's engines. */
export function adminInsights(o: { requests: AccessRequest[]; people: PersonRow[]; seatsLeft?: number; now?: number }): Insights {
  const now = o.now ?? Date.now();
  const pending = o.requests.filter((r) => r.status === "pending");
  const decided = o.requests.filter((r) => r.status !== "pending" && r.decided_at !== null);
  const approved = o.requests.filter((r) => r.status === "approved");
  const declined = o.requests.filter((r) => r.status === "declined");

  // ---- Sign-ups, by UTC day ----
  const today = Math.floor(now / DAY);
  const days = Array.from({ length: 30 }, (_, i) => ({ date: new Date((today - 29 + i) * DAY).toISOString().slice(0, 10), requests: 0, approved: 0 }));
  let prev30d = 0;
  for (const r of o.requests) {
    const d = today - Math.floor(r.created_at / DAY);
    if (d >= 0 && d < 30) {
      days[29 - d].requests++;
      if (r.status === "approved") days[29 - d].approved++;
    } else if (d >= 30 && d < 60) prev30d++;
  }
  const last30d = days.reduce((s, d) => s + d.requests, 0);
  const recentDecided = decided.filter((r) => now - r.decided_at! < 90 * DAY);

  // ---- People ----
  const people: PersonInsight[] = o.people.map((p) => ({
    ...p,
    health: healthOf(p, now),
    lastActive: [p.stats?.lastActivity ?? null, p.app?.lastSeen ?? null].filter(Boolean).sort().pop() ?? null,
    issues: 0,
  }));
  const sum = (f: (s: EngineStats) => number) => people.reduce((t, p) => t + (p.stats ? f(p.stats) : 0), 0);

  // ---- What needs the operator ----
  const attention: Attention[] = [];
  const flag = (level: Level, who: string, text: string, issue: Issue, ref: { request?: number; person?: PersonInsight; weight?: number } = {}) => {
    attention.push({ level, who, text, issue, request: ref.request, person: ref.person?.id, weight: ref.weight ?? 0 });
    if (ref.person) ref.person.issues++;
  };
  for (const r of pending) {
    const waited = (now - r.created_at) / HOUR;
    if (waited >= 24) flag(waited >= 72 ? "high" : "medium", r.email, `has waited ${hours(waited)} for an early-access decision`, "request-waiting", { request: r.id, weight: waited });
  }
  for (const r of approved) {
    const failed = parseSteps(r.steps).filter((s) => !s.ok);
    if (failed.length) flag("high", r.email, `was approved but ${failed.map((s) => s.name).join(", ")} failed. Retry it under Setup failed`, "setup-failed", { request: r.id, weight: 1000 });
  }
  if (declined.length && o.seatsLeft) {
    const n = Math.min(declined.length, o.seatsLeft);
    flag("medium", `${declined.length} ${declined.length === 1 ? "person is" : "people are"} waiting for room`, `and ${o.seatsLeft} ${o.seatsLeft === 1 ? "seat is" : "seats are"} free. Let ${n === 1 ? "them" : `up to ${n}`} in from Waiting for room`, "room", { weight: declined.length });
  }
  for (const p of people) {
    const s = p.stats;
    const offlineFor = p.app?.lastSeen ? now - ms(p.app.lastSeen) : 0;
    if (p.health === "down") flag("high", p.email, "engine isn't answering. Nothing runs for them until it's back", "engine-down", { person: p, weight: 100 });
    else if (p.health === "setup") flag("medium", p.email, `hasn't installed the desktop app${p.app!.queued ? `; ${p.app!.queued} jobs waiting for it` : ""}`, "no-app", { person: p, weight: p.app!.queued });
    else if (p.health === "offline" && offlineFor > DAY) flag(p.app!.queued ? "high" : "low", p.email, `computer offline for ${hours(offlineFor / HOUR)}${p.app!.queued ? ` with ${p.app!.queued} jobs waiting` : ""}`, "offline", { person: p, weight: offlineFor / HOUR });
    if (s) {
      const runs = s.jobs24h.done + s.jobs24h.failed;
      if (s.jobs24h.failed >= 2 && s.jobs24h.failed / runs >= 0.3) flag("high", p.email, `${s.jobs24h.failed} of ${runs} desktop jobs failed in the last day`, "jobs-failing", { person: p, weight: s.jobs24h.failed });
      if (s.packs.failed) flag("medium", p.email, `${s.packs.failed} ${s.packs.failed === 1 ? "pack" : "packs"} failed to build`, "packs-failed", { person: p, weight: s.packs.failed });
      if (s.sources.failing) flag("low", p.email, `${s.sources.failing} watched ${s.sources.failing === 1 ? "page is" : "pages are"} failing to scan`, "sources-failing", { person: p, weight: s.sources.failing });
      if (s.actions.overdue >= 3) flag("low", p.email, `${s.actions.overdue} overdue actions; they may be falling behind`, "overdue", { person: p, weight: s.actions.overdue });
      if (p.health !== "down" && s.roles.total > 0 && s.roles.last7d === 0) flag("low", p.email, "no new roles found this week", "no-roles", { person: p });
    }
    if (!p.telegram) flag("low", p.email, "hasn't linked Telegram, so they get no nudges", "no-telegram", { person: p });
  }
  const rank: Record<Level, number> = { high: 0, medium: 1, low: 2 };
  attention.sort((a, b) => rank[a.level] - rank[b.level] || b.weight - a.weight);

  const order: Record<Health, number> = { down: 0, setup: 1, offline: 2, online: 3 };
  people.sort((a, b) => b.issues - a.issues || order[a.health] - order[b.health] || (ms(b.lastActive) || 0) - (ms(a.lastActive) || 0));

  // ---- Activation: approved people, then how far their setup got ----
  const withStats = people.filter((p) => p.stats);
  const funnel: FunnelStep[] = [
    { label: "On the hub", count: people.length, hint: "has an account and an engine" },
    { label: "Installed the app", count: people.filter((p) => p.app?.lastSeen).length, hint: "desktop app checked in" },
    { label: "Linked Telegram", count: people.filter((p) => p.telegram).length, hint: "gets nudges" },
    { label: "Found a role", count: withStats.filter((p) => p.stats!.roles.total > 0).length, hint: "engine found at least one" },
    { label: "Built a pack", count: withStats.filter((p) => p.stats!.packs.built > 0).length, hint: "tapped Build pack" },
    { label: "Applied", count: withStats.filter((p) => p.stats!.applied.total > 0).length, hint: "marked one Applied" },
    { label: "Interviewing", count: withStats.filter((p) => p.stats!.interviewing + p.stats!.offers > 0).length, hint: "or has an offer" },
  ];

  const waits = pending.map((r) => (now - r.created_at) / HOUR);
  return {
    generatedAt: new Date(now).toISOString(),
    totals: {
      people: people.length,
      onlineNow: people.filter((p) => p.health === "online").length,
      activeThisWeek: people.filter((p) => p.lastActive && now - ms(p.lastActive) < 7 * DAY).length,
      pending: pending.length,
      oldestPendingHours: waits.length ? Math.max(...waits) : null,
      waitingForRoom: declined.length,
      seatsLeft: o.seatsLeft ?? null,
      rolesThisWeek: sum((s) => s.roles.last7d),
      packsThisWeek: sum((s) => s.packs.last7d),
      appliedThisWeek: sum((s) => s.applied.last7d),
      interviewing: sum((s) => s.interviewing),
      offers: sum((s) => s.offers),
      outreachSent: sum((s) => s.outreach.sent),
      outreachReplied: sum((s) => s.outreach.replied),
      openActions: sum((s) => s.actions.open),
      overdueActions: sum((s) => s.actions.overdue),
      jobsDone24h: sum((s) => s.jobs24h.done),
      jobsFailed24h: sum((s) => s.jobs24h.failed),
    },
    signups: {
      days, last30d, prev30d,
      approvalRate: recentDecided.length ? recentDecided.filter((r) => r.status === "approved").length / recentDecided.length : null,
      medianDecisionHours: median(recentDecided.map((r) => (r.decided_at! - r.created_at) / HOUR)),
      verifiedShare: last30d ? o.requests.filter((r) => now - r.created_at < 30 * DAY && r.verified).length / last30d : null,
      wanted: wantedRoles(o.requests, now),
    },
    funnel,
    attention,
    people,
    lifecycle: lifecycleInsight(people),
    usage: usageInsight(people),
  };
}

/** Roles typed on the landing page, grouped regardless of case, in the spelling used most. */
function wantedRoles(requests: AccessRequest[], now: number): { role: string; count: number }[] {
  const groups = new Map<string, Map<string, number>>();
  for (const r of requests) {
    if (!r.role || now - r.created_at > 90 * DAY) continue;
    const key = r.role.toLowerCase();
    const spellings = groups.get(key) ?? new Map<string, number>();
    spellings.set(r.role, (spellings.get(r.role) ?? 0) + 1);
    groups.set(key, spellings);
  }
  return [...groups.values()].map((sp) => {
    const [role] = [...sp.entries()].sort((a, b) => b[1] - a[1])[0];
    return { role, count: [...sp.values()].reduce((s, n) => s + n, 0) };
  }).sort((a, b) => b.count - a.count || a.role.localeCompare(b.role)).slice(0, 10);
}

const quantile = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

const FIT_ORDER = ["apply", "stretch", "skip", "none"];

function lifecycleInsight(people: PersonRow[]): LifecycleInsight {
  const ls = people.map((p) => p.stats?.lifecycle).filter((l): l is Lifecycle => Boolean(l));
  const total = (f: (l: Lifecycle) => number) => ls.reduce((s, l) => s + f(l), 0);
  const merged = (f: (l: Lifecycle) => number[]) => ls.flatMap(f);
  const timing = (label: string, xs: number[]): Timing => ({ label, median: median(xs), p75: quantile(xs, 0.75), count: xs.length });
  const outcomes = <K extends string>(pick: (l: Lifecycle) => Partial<Record<K, Outcome>>) => {
    const m = new Map<K, Outcome>();
    for (const l of ls) for (const [k, o] of Object.entries(pick(l)) as [K, Outcome][]) {
      const t = m.get(k) ?? { found: 0, applied: 0, interviews: 0 };
      t.found += o.found; t.applied += o.applied; t.interviews += o.interviews;
      m.set(k, t);
    }
    return [...m.entries()].sort((a, b) => b[1].found - a[1].found);
  };
  return {
    reporting: ls.length,
    stages: [
      { label: "Found", count: total((l) => l.reached.found) },
      { label: "Fit read", count: total((l) => l.reached.fitRead) },
      { label: "Pack built", count: total((l) => l.reached.packBuilt) },
      { label: "Applied", count: total((l) => l.reached.applied) },
      { label: "Interviewing", count: total((l) => l.reached.interviewing) },
      { label: "Offer", count: total((l) => l.reached.offer) },
    ],
    ends: { rejected: total((l) => l.reached.rejected), dropped: total((l) => l.reached.dropped), skipped: total((l) => l.reached.skipped) },
    timings: [
      timing("Found → pack ready", merged((l) => l.hours.foundToPack)),
      timing("Pack ready → applied", merged((l) => l.hours.packToApplied)),
      timing("Applied → interview", merged((l) => l.hours.appliedToInterview)),
      timing("Outreach sent → reply", merged((l) => l.hours.outreachReply)),
    ],
    leaks: { packNotApplied: total((l) => l.leaks.packNotApplied), closedWhileWaiting: total((l) => l.leaks.closedWhileWaiting) },
    bySource: outcomes((l) => l.bySource).map(([kind, o]) => ({ kind, ...o })),
    byFit: outcomes((l) => l.byFit).map(([verdict, o]) => ({ verdict, ...o })).sort((a, b) => FIT_ORDER.indexOf(a.verdict) - FIT_ORDER.indexOf(b.verdict)),
    outreach: { drafted: total((l) => l.outreach.drafted), sent: total((l) => l.outreach.sent), accepted: total((l) => l.outreach.accepted), replied: total((l) => l.outreach.replied) },
    changes: { byPerson: total((l) => l.changes.byPerson), byAutomation: total((l) => l.changes.byAutomation), corrections: total((l) => l.changes.corrections) },
  };
}

function usageInsight(people: PersonRow[]): UsageInsight {
  const reporting = people.filter((p) => p.stats?.usage30d);
  const m = new Map<string, FeatureUse>();
  for (const p of reporting) {
    const seen = new Set<string>();
    for (const u of p.stats!.usage30d!) {
      const meta = FEATURES[u.feature] ?? { label: u.feature, area: "Other" };
      const f = m.get(u.feature) ?? { feature: u.feature, label: meta.label, area: meta.area, people: 0, uses: 0, byChannel: { dashboard: 0, telegram: 0, desktop: 0 }, last: null };
      f.uses += u.n;
      f.byChannel[u.channel] = (f.byChannel[u.channel] ?? 0) + u.n;
      if (!f.last || u.last > f.last) f.last = u.last;
      if (!seen.has(u.feature)) { f.people++; seen.add(u.feature); }
      m.set(u.feature, f);
    }
  }
  const features = [...m.values()].sort((a, b) => b.people - a.people || b.uses - a.uses);
  const unused = Object.entries(FEATURES).filter(([k]) => !m.has(k)).map(([feature, f]) => ({ feature, ...f }));
  return { reporting: reporting.length, features, unused };
}

// ---------- Rendering ----------

function stepsList(json: string | null): string {
  const steps = parseSteps(json);
  if (!steps.length) return "";
  return `<ul class="steps">${steps.map((s) => `<li class="${s.ok ? "ok" : "bad"}"><b>${esc(s.name)}</b> ${esc(s.detail)}</li>`).join("")}</ul>`;
}

/** Filter and sort controls, only for tables long enough to need them. */
const tools = (rows: number, table: string, name: string, facets = "") =>
  rows >= TOOLS_FROM ? ` data-table="${table}" data-name="${esc(name)}"${facets ? ` data-facets="${facets}"` : ""}` : "";
const TOOLS_FROM = 6;

const button = (action: string, label: string, cls = "") =>
  `<form method="post" action="${esc(action)}"><button class="btn ${cls}">${esc(label)}</button></form>`;

const tile = (label: string, value: string | number, foot = "", tone = "") =>
  `<div class="tile${tone ? ` ${tone}` : ""}"><div class="tile-label">${esc(label)}</div><div class="tile-value">${esc(String(value))}</div>${foot ? `<div class="tile-foot">${foot}</div>` : ""}</div>`;

function trend(now: number, before: number): string {
  if (!before) return now ? "new this month" : "none yet";
  const change = Math.round(((now - before) / before) * 100);
  return `<span class="${change >= 0 ? "up" : "down"}">${change >= 0 ? "▲" : "▼"} ${Math.abs(change)}%</span> vs previous 30 days`;
}

function signupChart(days: Insights["signups"]["days"]): string {
  const max = Math.max(1, ...days.map((d) => d.requests));
  const W = 600, H = 120, gap = 4, bw = (W - gap * (days.length - 1)) / days.length;
  const y = (n: number) => H - (n / max) * H;
  const bars = days.map((d, i) => {
    const x = i * (bw + gap);
    const title = `<title>${d.date}: ${d.requests} ${d.requests === 1 ? "request" : "requests"}, ${d.approved} approved</title>`;
    if (!d.requests) return `<rect class="bar-empty" x="${x.toFixed(1)}" y="${H - 2}" width="${bw.toFixed(1)}" height="2" rx="1">${title}</rect>`;
    const rest = d.requests - d.approved;
    return `<g>${title}${rest ? `<rect class="bar-rest" x="${x.toFixed(1)}" y="${y(d.requests).toFixed(1)}" width="${bw.toFixed(1)}" height="${((rest / max) * H).toFixed(1)}" rx="2"/>` : ""}${d.approved ? `<rect class="bar-main" x="${x.toFixed(1)}" y="${y(d.approved).toFixed(1)}" width="${bw.toFixed(1)}" height="${((d.approved / max) * H).toFixed(1)}" rx="2"/>` : ""}</g>`;
  }).join("");
  const total = days.reduce((s, d) => s + d.requests, 0);
  const fmt = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${total} early-access requests in the last 30 days, peaking at ${max} in a day">${bars}</svg>
<div class="axis"><span>${fmt(days[0].date)}</span><span>max ${max}/day</span><span>${fmt(days[days.length - 1].date)}</span></div>
<div class="legend"><span><i class="sw main"></i>Approved</span><span><i class="sw rest"></i>Pending or declined</span></div>`;
}

function funnelBlock(steps: FunnelStep[]): string {
  const top = steps[0]?.count || 0;
  return `<ol class="funnel">${steps.map((s, i) => {
    const prev = i ? steps[i - 1].count : s.count;
    const drop = i && prev > s.count ? ` · <span class="down">−${prev - s.count}</span>` : "";
    return `<li><div class="f-row"><span class="f-label">${esc(s.label)}</span><span class="f-num">${s.count}<span class="muted"> · ${pct(s.count, top)}%${drop}</span></span></div>
<div class="f-track" title="${esc(s.hint)}"><div class="f-bar" style="width:${top ? Math.max(s.count ? 2 : 0, pct(s.count, top)) : 0}%"></div></div></li>`;
  }).join("")}</ol>`;
}

const HEALTH: Record<Health, { label: string; tone: string }> = {
  online: { label: "Online", tone: "ok" },
  offline: { label: "Offline", tone: "idle" },
  setup: { label: "App not installed", tone: "warn" },
  down: { label: "Engine not answering", tone: "bad" },
};

function personRow(p: PersonInsight, now: number, ch?: ActivityRow): string {
  const s = p.stats;
  const h = HEALTH[p.health];
  const seen = p.app?.lastSeen ? `seen ${ago(p.app.lastSeen, now)}` : "";
  const cell = (main: string | number, sub = "", label = "", sort?: number) => `<td class="num" data-label="${esc(label)}"${sort === undefined ? "" : ` data-sort="${sort}"`}><span>${main}</span>${sub ? `<span class="sub">${sub}</span>` : ""}</td>`;
  const none = `<td class="num muted" data-label="">–</td>`;
  const replyRate = s && s.outreach.sent ? `${pct(s.outreach.replied, s.outreach.sent)}% replied` : "";
  const jobs = s ? s.jobs24h.done + s.jobs24h.failed : 0;
  return `<tr id="p-${esc(p.id)}" data-f-health="${esc(h.label)}" data-f-telegram="${p.telegram ? "Linked" : "Not linked"}">
<td data-label="Who" data-sort="${esc(p.email.toLowerCase())}"><label class="pick"><input type="checkbox" name="ids" value="${esc(p.id)}" form="pick" aria-label="Select ${esc(p.email)}"></label><a class="who" href="/admin/people/${encodeURIComponent(p.id)}">${esc(p.email)}</a><span class="sub">${stageOf(p)}${ch?.day ? ` · day ${ch.day}` : ""}${ch && ch.of ? ` · applied ${ch.met} of ${ch.of} days` : ""}</span></td>
<td data-label="App" data-sort="${HEALTH_ORDER.indexOf(p.health)}"><span class="health"><span class="dot t-${h.tone}"></span>${h.label}</span><span class="sub">${[
    p.health === "offline" || p.health === "online" ? seen : "",
    p.app?.queued ? `${p.app.queued} queued` : "",
  ].filter(Boolean).join(" · ")}</span><span class="sub">${p.telegram ? `Telegram linked${p.telegram24h ? ` · ${p.telegram24h} in 24 h` : ""}` : `<span class="warn-text">Telegram not linked</span>`}</span></td>
<td class="nowrap" data-label="Last active" data-sort="${p.lastActive ?? ""}">${p.lastActive ? ago(p.lastActive, now) : `<span class="muted">never</span>`}</td>
${s ? cell(s.roles.total, s.roles.last7d ? `+${s.roles.last7d} in 7 days` : "none in 7 days", "Roles") : none}
${s ? cell(s.packs.built, s.packs.failed ? `<span class="bad-text">${s.packs.failed} failed</span>` : s.packs.last7d ? `+${s.packs.last7d} in 7 days` : "", "Packs") : none}
${s ? cell(s.applied.total, [s.interviewing ? `${s.interviewing} interviewing` : "", s.offers ? `${s.offers} offer${s.offers === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ") || (s.applied.last7d ? `+${s.applied.last7d} in 7 days` : ""), "Applied") : none}
${s ? cell(s.outreach.sent, replyRate, "Outreach") : none}
${s ? cell(s.actions.open, s.actions.overdue ? `<span class="${s.actions.overdue >= 3 ? "bad-text" : "warn-text"}">${s.actions.overdue} overdue</span>` : "", "Actions") : none}
${s ? cell(jobs ? `<span${s.jobs24h.avgSeconds !== null ? ` title="about ${s.jobs24h.avgSeconds}s each"` : ""}>${s.jobs24h.done}/${jobs}</span>` : "–", s.jobs24h.failed ? `<span class="bad-text">${s.jobs24h.failed} failed</span>` : "", "Jobs 24h", jobs) : none}
</tr>`;
}

/** App health order for sorting: the ones that need the operator first. */
const HEALTH_ORDER: Health[] = ["down", "setup", "offline", "online"];

const SOURCE_LABEL: Record<string, string> = { email: "Email alerts", linkedin: "LinkedIn", watched: "Watched pages", companies: "Company boards", x: "X", "by hand": "Added by hand", sheet: "Tracker sheet", other: "Other" };
const FIT_LABEL: Record<string, string> = { apply: "Strong fit", stretch: "Stretch", skip: "Not a fit", none: "No fit read" };
const rate = (a: number, b: number) => (b ? `${pct(a, b)}%` : "–");

function lifecycleSection(l: LifecycleInsight, peopleCount: number): string {
  if (!l.reporting) return `<section><h2>Job lifecycle</h2><div class="panel"><p class="empty">No engine has reported lifecycle numbers yet. They appear once engines run this version.</p></div></section>`;
  const top = l.stages[0].count;
  const stages = `<ol class="funnel">${l.stages.map((s, i) => {
    const prev = i ? l.stages[i - 1].count : 0;
    return `<li><div class="f-row"><span class="f-label">${esc(s.label)}</span><span class="f-num">${s.count}${i ? `<span class="muted"> · ${s.count <= prev ? `${rate(s.count, prev)} of previous` : `${rate(s.count, top)} of found`}</span>` : ""}</span></div>
<div class="f-track"><div class="f-bar" style="width:${top ? Math.max(s.count ? 1 : 0, pct(s.count, top)) : 0}%"></div></div></li>`;
  }).join("")}</ol>
<p class="sub note">Some roles skip a stage (an application from the tracker sheet has no pack), so a stage can be bigger than the one before it.</p>
<p class="sub note">Ended: ${l.ends.rejected} rejected · ${l.ends.dropped} dropped by the person · ${l.ends.skipped} skipped by the automation</p>`;
  const timings = `<table><thead><tr><th>Step</th><th class="num">Median</th><th class="num">Slowest quarter</th><th class="num">Roles</th></tr></thead><tbody>${l.timings.map((t) =>
    `<tr><td>${esc(t.label)}</td><td class="num" data-sort="${t.median ?? ""}">${hours(t.median)}</td><td class="num" data-sort="${t.p75 ?? ""}">${t.p75 === null ? "–" : `over ${hours(t.p75)}`}</td><td class="num">${t.count}</td></tr>`).join("")}</tbody></table>`;
  const outcomeTable = (head: string, rows: ({ label: string } & Outcome)[]) => rows.length
    ? `<table><thead><tr><th>${head}</th><th class="num">Found</th><th class="num">Applied</th><th class="num">Interviews</th></tr></thead><tbody>${rows.map((r) =>
      `<tr><td>${esc(r.label)}</td><td class="num">${r.found}</td><td class="num">${r.applied}<span class="sub">${rate(r.applied, r.found)}</span></td><td class="num">${r.interviews}<span class="sub">${rate(r.interviews, r.applied)} of applied</span></td></tr>`).join("")}</tbody></table>`
    : `<p class="empty">No roles yet.</p>`;
  const o = l.outreach, c = l.changes;
  const changes = c.byPerson + c.byAutomation;
  return `<section><h2>Job lifecycle <span class="muted">everyone, all time${l.reporting < peopleCount ? ` · ${l.reporting} of ${peopleCount} engines reporting` : ""}</span></h2>
<div class="grid2">
<div class="panel pad">${stages}</div>
<div class="stack">
<div class="panel">${timings}</div>
<div class="tiles tiles-2">
${tile("Packs not used", l.leaks.packNotApplied, "built over a week ago, not applied", l.leaks.packNotApplied && l.stages[2].count && l.leaks.packNotApplied / l.stages[2].count > 0.3 ? "alert" : "")}
${tile("Closed while waiting", l.leaks.closedWhileWaiting, "closing date passed before a decision")}
${tile("Outreach", `${rate(o.replied, o.sent)}`, `replied · ${o.sent} sent of ${o.drafted} drafted · ${o.accepted} notes accepted`)}
${tile("Changed by hand", changes ? `${pct(c.byPerson, changes)}%` : "–", `of ${changes} status changes · ${c.corrections} automatic corrections`)}
</div></div></div>
<div class="grid2 even gap-top">
<div class="panel">${outcomeTable("Where roles came from", l.bySource.map((r) => ({ ...r, label: SOURCE_LABEL[r.kind] ?? r.kind })))}</div>
<div class="panel">${outcomeTable("Fit read", l.byFit.map((r) => ({ ...r, label: FIT_LABEL[r.verdict] ?? r.verdict })))}</div>
</div></section>`;
}

const CHANNELS: { key: Channel; label: string; cls: string }[] = [
  { key: "dashboard", label: "dashboard", cls: "split-a" },
  { key: "telegram", label: "Telegram", cls: "split-b" },
  { key: "desktop", label: "desktop app", cls: "split-c" },
];

function usageSection(u: UsageInsight, peopleCount: number, now: number): string {
  const head = `<h2>Feature usage <span class="muted">last 30 days${u.reporting < peopleCount ? ` · ${u.reporting} of ${peopleCount} engines reporting` : ""}</span></h2>`;
  if (!u.reporting) return `<section>${head}<div class="panel"><p class="empty">No engine has reported usage yet. Counting starts once engines run this version.</p></div></section>`;
  const max = Math.max(1, ...u.features.map((f) => f.uses));
  const today = new Date(now).toISOString().slice(0, 10);
  const lastDay = (d: string | null) => {
    if (!d) return "–";
    const days = Math.round((Date.parse(today) - Date.parse(d.slice(0, 10))) / DAY);
    return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
  };
  const row = (f: FeatureUse) => {
    return `<tr data-f-area="${esc(f.area)}" data-f-channel="${esc(CHANNELS.filter((c) => f.byChannel[c.key]).map((c) => c.label[0].toUpperCase() + c.label.slice(1)).join("|"))}"><td data-sort="${esc(f.label.toLowerCase())}"><div class="who">${esc(f.label)}</div><span class="muted">${esc(f.area)}</span></td>
<td class="num">${f.people}<span class="sub">${rate(f.people, u.reporting)} of people</span></td>
<td class="num">${f.uses}</td>
<td class="split-cell"><div class="split" title="${CHANNELS.map((c) => `${f.byChannel[c.key]} ${c.label}`).join(", ")}">${CHANNELS.map((c) =>
      f.byChannel[c.key] ? `<div class="${c.cls}" style="width:${(f.byChannel[c.key] / max) * 100}%"></div>` : "").join("")}</div>
<span class="sub">${CHANNELS.filter((c) => f.byChannel[c.key]).map((c) => `${f.byChannel[c.key]} ${c.label}`).join(" · ")}</span></td>
<td data-sort="${f.last ?? ""}">${lastDay(f.last)}</td></tr>`;
  };
  const areas = [...new Set(u.unused.map((f) => f.area))];
  return `<section>${head}<div class="panel">${u.features.length
    ? `<table class="usage"${tools(u.features.length, "usage", "features", "area:Area,channel:Channel")}><thead><tr><th>Feature</th><th class="num">People</th><th class="num">Uses</th><th data-nosort>Channel</th><th data-type="date">Last used</th></tr></thead><tbody>${u.features.map(row).join("")}</tbody></table>`
    : `<p class="empty">Nothing used yet.</p>`}
<div class="legend pad-x">${CHANNELS.map((c) => `<span><i class="sw ${c.cls}"></i>${c.label[0].toUpperCase()}${c.label.slice(1)}</span>`).join("")}<span class="muted">Desktop menu clicks are counted from the next desktop release.</span></div>
${u.unused.length ? `<details class="unused"><summary>Not used by anyone in 30 days (${u.unused.length})</summary>${areas.map((a) => `<p><span class="muted">${esc(a)}:</span> ${u.unused.filter((f) => f.area === a).map((f) => esc(f.label)).join(", ")}</p>`).join("")}</details>` : ""}
</div></section>`;
}

/** One menu open at a time; Escape or a click outside closes it. The page works without it. */
const MENU_JS = `;(()=>{const open=()=>document.querySelectorAll("details.menu[open]");
document.addEventListener("toggle",e=>{const d=e.target;if(d.matches&&d.matches("details.menu")&&d.open)open().forEach(o=>{if(o!==d)o.open=false})},true);
document.addEventListener("click",e=>open().forEach(o=>{if(!o.contains(e.target))o.open=false}));
document.addEventListener("keydown",e=>{if(e.key==="Escape")open().forEach(o=>{o.open=false;o.querySelector("summary").focus()})})})();`;

export type AdminView = "today" | "people" | "access" | "insights" | "person" | "messages" | "compose" | "activity" | "search";
export const ADMIN_VIEWS: Record<string, AdminView> = { "/admin": "today", "/admin/people": "people", "/admin/access": "access", "/admin/insights": "insights", "/admin/messages": "messages", "/admin/messages/new": "compose", "/admin/activity": "activity", "/admin/search": "search" };
const TITLES: Record<AdminView, string> = { today: "Today", people: "People", access: "Access", insights: "Insights", person: "Person", messages: "Messages", compose: "Write to people", activity: "Activity", search: "Search" };

/** Everything search and the AI answers read. */
export function searchContext(o: Parameters<typeof adminPage>[0]): SearchContext {
  const now = o.now ?? Date.now();
  const ins = adminInsights({ requests: o.requests, people: o.people, seatsLeft: o.seatsLeft, now });
  const settings = o.settings ?? DEFAULT_SETTINGS;
  return { ins, requests: o.requests, challenge: activityRows({ people: ins.people, requests: o.requests, now }), sent: o.sent ?? [], settings, seatsLeft: o.seatsLeft ?? null, now };
}

/** The ⌘K dialog's results, as HTML to drop in. */
export function adminSearchJson(o: Parameters<typeof adminPage>[0] & { q: string; aiAvailable?: boolean }): { html: string } {
  return { html: resultsHtml(adminSearch(o.q, searchContext(o)), o.q, { available: Boolean(o.aiAvailable) }) };
}

export function adminPage(o: { requests: AccessRequest[]; people: PersonRow[]; seatsLeft?: number; flash?: string; now?: number; view?: AdminView; snoozes?: Snooze[]; links?: Links;
  /** Everything sent from /admin, last message per person (Today shows it). */
  lastSent?: Map<string, SentMessage>;
  /** For the person view. */
  person?: { id: string; messages: SentMessage[]; note: { text: string; updated_at: number } | null; picked: NoteKey | null };
  /** Everything sent from /admin, newest first (Messages, and the nudge rhythm). */
  sent?: SentMessage[];
  /** Emails that stopped kindahired's emails. */
  stopped?: Set<string>;
  /** For the compose view: who to write to, from the address. */
  compose?: { nudges?: boolean; segment?: string; ids?: string[]; note?: string };
  /** The operator's switches: automatic nudges. */
  settings?: AdminSettings;
  /** The search view's question. */
  q?: string;
  /** The search view's AI answer, when it was asked for (admin-ask.ts). */
  ai?: { available: boolean; answer?: Answer | null; error?: string };
}): string {
  const now = o.now ?? Date.now();
  const view = o.view ?? "today";
  const ins = adminInsights({ requests: o.requests, people: o.people, seatsLeft: o.seatsLeft, now });
  const stopped = o.stopped ?? new Set<string>();
  const settings = o.settings ?? DEFAULT_SETTINGS;
  const chRows = activityRows({ people: ins.people, requests: o.requests, now });
  const chOf = new Map(chRows.map((r) => [r.person, r]));
  const chVars = new Map<string, ActivityVars>(chRows.map((r) => [r.person, { met: r.met, of: r.of || 7, streak: r.streak }]));
  const setup = setupNudges({ people: ins.people, requests: o.requests, sent: o.sent ?? [], stopped, now });
  const nudges = { states: setup.states, due: [...setup.due, ...activityNudges({ rows: chRows, people: ins.people, sent: o.sent ?? [], stopped, now, quietDays: NUDGE_RULES.quietDays })] };
  const quiet = chRows.filter((r) => r.status === "quiet").map((r) => r.person);
  const segs = segments(ins.people, ins.attention, quiet);
  const today = todayItems({ ins, requests: o.requests, seatsLeft: o.seatsLeft ?? null, snoozes: o.snoozes ?? [], links: o.links ?? links(), now, lastSent: o.lastSent,
    // Automatic nudges need nothing from the operator; paused ones wait on Today.
    nudgesDue: settings.autoNudges ? [] : nudges.due,
    quiet: quiet.map((id) => chOf.get(id)!).filter(Boolean) });
  const who = o.person ? ins.people.find((p) => p.id === o.person!.id) ?? null : null;
  const requestOf = (p: PersonInsight) => o.requests.find((r) => r.person === p.id) ?? o.requests.find((r) => r.status === "approved" && r.email.toLowerCase() === p.email.toLowerCase()) ?? null;
  const t = ins.totals, su = ins.signups;
  const pending = o.requests.filter((r) => r.status === "pending");
  const decided = o.requests.filter((r) => r.status === "approved");
  // Waiting for room: declined, oldest decision first, so whoever waited longest is let in first.
  const declined = o.requests.filter((r) => r.status === "declined").sort((a, b) => (a.decided_at ?? a.created_at) - (b.decided_at ?? b.created_at));
  const room = o.seatsLeft ?? null;
  const failed = (r: AccessRequest) => r.status === "approved" && /"ok":false/.test(r.steps ?? "");
  const setupFailed = decided.filter(failed);
  const approvedOk = decided.filter((r) => !failed(r));
  const reqRow = (r: AccessRequest) => {
    const waited = (now - r.created_at) / HOUR;
    return `<tr data-f-status="${esc(failed(r) ? "approved, steps failed" : r.status)}" data-f-email="${r.verified ? "Confirmed" : "Not confirmed"}">
<td data-sort="${esc(r.email.toLowerCase())}"><div class="who">${esc(r.email)}</div>${r.role ? `<div class="muted">${esc(r.role)}</div> ` : ""}${r.linkedin ? `<a href="${esc(r.linkedin)}" target="_blank" rel="noopener">LinkedIn</a>` : ""}${r.verified ? ` <span class="chip">email confirmed</span>` : ""}${stepsList(r.steps)}</td>
<td data-sort="${r.status === "pending" ? r.created_at : r.decided_at ?? ""}">${r.status === "pending" ? `<span class="${waited >= 72 ? "bad-text" : waited >= 24 ? "warn-text" : ""}">asked ${ago(r.created_at, now)}</span>` : `${esc(r.status)} ${ago(r.decided_at, now)}`}</td>
<td><div class="actions">${r.status === "pending"
      ? button(`/admin/requests/${r.id}/approve`, "Approve", "primary") + button(`/admin/requests/${r.id}/decline`, "Decline")
      : r.status === "declined" ? button(`/admin/requests/${r.id}/approve`, "Let in", room ? "primary" : "")
      : failed(r) ? button(`/admin/requests/${r.id}/approve`, "Retry failed steps", "primary") : ""}</div></td></tr>`;
  };
  const replyRate = t.outreachSent ? `${pct(t.outreachReplied, t.outreachSent)}%` : "–";
  const jobRuns = t.jobsDone24h + t.jobsFailed24h;
  const reporting = ins.people.filter((p) => p.stats).length;

  const composeGroups = (): { title: string; groups: ComposeGroup[] } => {
    const c = o.compose ?? {};
    const known = new Set(ins.people.map((p) => p.id));
    if (c.nudges) {
      const by = new Map<string, string[]>();
      for (const d of nudges.due) by.set(d.template, [...(by.get(d.template) ?? []), d.person]);
      const order = (k: string) => TEMPLATES.findIndex((t) => t.key === k);
      return { title: "Send setup nudges", groups: [...by].sort((a, b) => order(a[0]) - order(b[0])).map(([t, ids]) => ({ template: templateOf(t)!, ids })) };
    }
    const seg = c.segment ? segs.find((g) => g.key === c.segment) : null;
    if (seg) return { title: `Write to: ${seg.label.toLowerCase()}`, groups: seg.ids.length ? [{ template: templateOf(c.note ?? "") ?? templateOf(seg.template)!, ids: seg.ids.slice(0, BULK_MAX) }] : [] };
    const ids = (c.ids ?? []).filter((id) => known.has(id)).slice(0, BULK_MAX);
    const t = templateOf(c.note ?? "") ?? templateOf("blank")!;
    return { title: `Write to ${ids.length} ${ids.length === 1 ? "person" : "people"}`, groups: ids.length ? [{ template: t, ids }] : [] };
  };
  const views: Record<AdminView, () => string> = {
    messages: () => messagesView({ people: ins.people, due: nudges.due, states: nudges.states, segments: segs, sent: o.sent ?? [], now, auto: settings.autoNudges }),
    activity: () => activityView({ rows: chRows, now }),
    search: () => searchView(o.q ?? "", adminSearch(o.q ?? "", { ins, requests: o.requests, challenge: chRows, sent: o.sent ?? [], settings, seatsLeft: o.seatsLeft ?? null, now }), o.ai),
    compose: () => {
      const { title, groups } = composeGroups();
      return groups.length
        ? composeView({ title, groups, people: ins.people, requests: o.requests, stopped, lastSent: o.lastSent ?? new Map(), links: o.links ?? links(), now, chVars })
        : `<header class="page-head"><p class="crumb"><a href="/admin/messages">Messages</a> /</p><h1>Nobody to write to</h1><p class="lede">Nobody is in that group right now. <a href="/admin/messages">Back to Messages</a></p></header>`;
    },
    person: () => who
      ? personView({ p: who, ins, now, request: requestOf(who),
        messages: o.person!.messages, note: o.person!.note, notes: notesFor(who, o.links ?? links(), now, requestOf(who), chVars.get(who.id)), picked: o.person!.picked, activity: activityLine(chOf.get(who.id)) })
      : `<header class="page-head"><h1>Not found</h1><p class="lede">Nobody on the hub has that id. <a href="/admin/people">Back to People</a></p></header>`,
    today: () => todayView({ ins, items: today.items, hidden: today.hidden, now }),
    people: () => `<header class="page-head"><h1>People</h1><p class="lede">How everyone on the hub is doing, the ones needing you first.</p></header>
<section class="tiles" aria-label="People at a glance">
${tile("People", t.people, `${t.activeThisWeek} active this week`)}
${tile("Online now", t.onlineNow, t.people ? `${pct(t.onlineNow, t.people)}% of people` : "")}
${tile("Desktop jobs", jobRuns ? `${pct(t.jobsDone24h, jobRuns)}%` : "–", jobRuns ? `succeeded · ${t.jobsFailed24h} of ${jobRuns} failed in 24 h` : "none in 24 h", jobRuns && t.jobsFailed24h / jobRuns > 0.2 ? "alert" : "")}
${tile("Open actions", t.openActions, `${t.overdueActions} overdue`, t.openActions && t.overdueActions / t.openActions > 0.5 ? "alert" : "")}
</section>
<details class="add-person"><summary class="btn primary">Add person</summary><div class="panel pad"><form method="post" action="/admin/people/add" class="add-form">
<label class="field"><span>Email</span><input type="email" name="email" required maxlength="254" autocomplete="off" placeholder="name@example.com"></label>
<label class="field"><span>LinkedIn <span class="muted">optional</span></span><input name="linkedin" maxlength="300" autocomplete="off" placeholder="linkedin.com/in/their-name"></label>
<label class="field"><span>Role they're after <span class="muted">optional</span></span><input name="role" maxlength="80" autocomplete="off" placeholder="Product designer"></label>
<div class="add-go"><button class="btn primary">Add and send invite</button><p class="sub">Creates their account, starts their dashboard and emails them a sign-in invite, the same as approving a request.</p></div>
</form></div></details>
<form id="pick" method="get" action="/admin/messages/new"></form>
<section><h2>Everyone · ${ins.people.length} <span class="muted">needing attention first</span><button class="btn sm" form="pick">Write to selected</button></h2><div class="panel">${ins.people.length
    ? `<table class="people"${tools(ins.people.length, "people", "people", "health:App,telegram:Telegram")}><thead><tr><th>Who</th><th data-type="rank" data-dirs="Needs attention first|Healthy first">App</th><th data-type="date">Last active</th><th class="num">Roles</th><th class="num">Packs</th><th class="num">Applied</th><th class="num">Outreach</th><th class="num">Actions</th><th class="num">Jobs 24 h</th></tr></thead><tbody>${ins.people.map((p) => personRow(p, now, chOf.get(p.id))).join("")}</tbody></table>`
    : `<p class="empty">Nobody yet.</p>`}</div></section>`,
    access: () => `<header class="page-head"><h1>Access</h1><p class="lede">${pending.length ? `${pending.length} ${pending.length === 1 ? "request is" : "requests are"} waiting for a decision.` : "No requests waiting."}${room === null ? "" : ` ${room === 0 ? "No seats free." : `${room} ${room === 1 ? "seat" : "seats"} free.`}`}</p></header>
<section><h2>Early access · ${pending.length} waiting</h2><div class="panel">${pending.length
    ? `<table${tools(pending.length, "pending", "requests", "email:Email")}><thead><tr><th>Who</th><th data-type="date">Asked</th><th></th></tr></thead><tbody>${pending.map(reqRow).join("")}</tbody></table>`
    : `<p class="empty">No requests waiting.</p>`}</div></section>
${setupFailed.length ? `<section><h2>Setup failed · ${setupFailed.length} <span class="muted">approved, but a step didn't finish</span></h2><div class="panel"><table><thead><tr><th>Who</th><th data-type="date">Approved</th><th></th></tr></thead><tbody>${setupFailed.map(reqRow).join("")}</tbody></table></div></section>` : ""}
${declined.length ? `<section id="room"><h2>Waiting for room · ${declined.length} <span class="muted">declined, told we'd write when there's room${room === null ? "" : ` · ${room === 0 ? "no seats free" : `${room} ${room === 1 ? "seat" : "seats"} free`}`}</span></h2><div class="panel"><table${tools(declined.length, "room", "people waiting for room", "email:Email")}><thead><tr><th>Who</th><th data-type="date">Declined</th><th></th></tr></thead><tbody>${declined.map(reqRow).join("")}</tbody></table>${room === 0 ? `<p class="sub pad-x">No seats are free. Letting someone in still works, but the hub will be over what it can hold.</p>` : ""}</div></section>` : ""}
${approvedOk.length ? `<details class="decided"><summary><h2>Approved · ${approvedOk.length}</h2></summary><div class="panel"><table${tools(approvedOk.length, "decided", "approved requests", "email:Email")}><thead><tr><th>Who</th><th data-type="date">Approved</th><th></th></tr></thead><tbody>${approvedOk.map(reqRow).join("")}</tbody></table></div></details>` : ""}`,
    insights: () => `<header class="page-head"><h1>Insights</h1><p class="lede">How the hub is doing across everyone.</p></header>
<section class="tiles" aria-label="This week">
${tile("Roles found", t.rolesThisWeek, "this week, everyone")}
${tile("Applications", t.appliedThisWeek, `this week · ${t.interviewing} interviewing${t.offers ? ` · ${t.offers} offer${t.offers === 1 ? "" : "s"}` : ""}`)}
${tile("Packs built", ins.people.reduce((s, p) => s + (p.stats?.packs.built ?? 0), 0), `+${t.packsThisWeek} this week`)}
${tile("Outreach sent", t.outreachSent, `${replyRate} got a reply`)}
</section>
<div class="grid2">
<section><h2>Early-access sign-ups <span class="muted">last 30 days</span></h2><div class="panel pad">
${signupChart(su.days)}
<div class="stats">
<div><b>${su.last30d}</b><span>${trend(su.last30d, su.prev30d)}</span></div>
<div><b>${su.approvalRate === null ? "–" : `${Math.round(su.approvalRate * 100)}%`}</b><span>approved (90 days)</span></div>
<div><b>${hours(su.medianDecisionHours)}</b><span>median time to decide</span></div>
<div><b>${su.verifiedShare === null ? "–" : `${Math.round(su.verifiedShare * 100)}%`}</b><span>confirmed their email</span></div>
</div>${su.wanted.length ? `<p class="sub wanted">Looking for (90 days): ${su.wanted.map((w) => `<span class="chip">${esc(w.role)}${w.count > 1 ? ` · ${w.count}` : ""}</span>`).join(" ")}</p>` : ""}</div></section>
<section><h2>Activation <span class="muted">how far approved people got</span></h2><div class="panel pad">${funnelBlock(ins.funnel)}${reporting < ins.people.length
    ? `<p class="sub note">${ins.people.length - reporting} of ${ins.people.length} engines sent no counts, so the lower steps may be undercounted.</p>` : ""}</div></section>
</div>
${lifecycleSection(ins.lifecycle, ins.people.length)}
${usageSection(ins.usage, ins.people.length, now)}`,
  };
  const nav = (v: AdminView, href: string, label: string, count: number | null, badge = false) =>
    `<a href="${href}"${v === view ? ' aria-current="page"' : ""}><span class="nav-text">${label}</span>${count ? `<span class="${badge ? "nav-badge" : "nav-count"}">${count}</span>` : ""}</a>`;
  const urgent = today.items.filter((i) => i.level === "high").length;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>${esc(who ? who.email : TITLES[view])} · kindahired admin</title><style>
:root{--bg:#fafafa;--surface:#fff;--ink:#0a0a0a;--ink-2:#404040;--ink-3:#6b6b6b;--line:#e5e5e5;--track:#f0f0f0;--accent:#171717;--on-accent:#fafafa;--bar:#262626;--bar-2:#d4d4d4;--bar-3:#8a8a8a;--ok:#15803d;--warn:#a16207;--bad:#c10007;--idle:#a3a3a3;--info:#eff6ff;--bad-bg:#fef2f2;--warn-bg:#fefce8}
@media (prefers-color-scheme:dark){:root{--bg:#0a0a0a;--surface:#171717;--ink:#fafafa;--ink-2:#d4d4d4;--ink-3:#a3a3a3;--line:#2e2e2e;--track:#262626;--accent:#fafafa;--on-accent:#0a0a0a;--bar:#e5e5e5;--bar-2:#525252;--bar-3:#a3a3a3;--ok:#86efac;--warn:#fde047;--bad:#fca5a5;--idle:#737373;--info:#172554;--bad-bg:#2a1212;--warn-bg:#262110}}
*{scrollbar-width:none}::-webkit-scrollbar{display:none;width:0;height:0}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/20px ui-sans-serif,-apple-system,system-ui,sans-serif;font-variant-numeric:tabular-nums}
.shell{display:flex;min-height:100vh}
.sidebar{flex:0 0 220px;position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:12px;padding:16px 12px;border-right:1px solid var(--line);background:var(--bg)}
.brand{font-weight:600;padding:4px 8px 8px}.brand .muted{font-weight:400}
.nav{display:flex;flex-direction:column;gap:2px}.nav a{display:flex;align-items:center;gap:8px;height:34px;padding:0 8px;border-radius:6px;text-decoration:none}
.nav a:hover{background:var(--track)}.nav a[aria-current]{background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);font-weight:500}
.nav-text{flex:1}.nav-count{font-size:12px;color:var(--ink-3)}.nav-badge{min-width:20px;height:20px;padding:0 6px;border-radius:999px;background:var(--bad);color:var(--surface);font-size:12px;line-height:20px;text-align:center;font-weight:600}
.sidebar-foot{margin-top:auto;padding:8px;font-size:12px;line-height:18px;color:var(--ink-3)}
main{flex:1;min-width:0;width:100%;max-width:1240px;margin:0 auto;padding:32px 32px 48px;display:flex;flex-direction:column;gap:24px;container-type:inline-size}
@media (max-width:900px){.shell{flex-direction:column}.sidebar{position:static;height:auto;flex:none;flex-direction:row;flex-wrap:wrap;align-items:center;gap:4px 12px;padding:10px 16px;border-right:0;border-bottom:1px solid var(--line)}.brand{padding:0}.nav{flex-direction:row;flex-wrap:wrap}.sidebar-foot{display:none}main{padding:20px 16px 40px}}
.page-head{display:block}.page-head h1{margin:0}.lede{margin:4px 0 0;color:var(--ink-2);font-size:15px;line-height:22px}
a.tile{color:inherit;text-decoration:none}a.tile:hover{border-color:var(--ink-3)}.tile.warn .tile-value{color:var(--warn)}
.hero{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:20px;display:flex;flex-direction:column;gap:10px}
.hero.lvl-high{border-color:var(--bad)}.hero-top{display:flex;justify-content:space-between;align-items:center;font-size:13px}
.hero-title{font-size:20px;line-height:28px;margin:0;overflow-wrap:anywhere}
.reasons{margin:0;padding:0 0 0 18px;color:var(--ink-2)}.reasons li+li{margin-top:2px}
.row-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
a.btn{display:inline-flex;align-items:center;text-decoration:none}.btn.sm{height:28px;padding:0 10px;font-size:13px}
.queue{list-style:none;margin:0;padding:0}.q-row{display:flex;gap:12px;align-items:center;padding:12px 14px;border-top:1px solid var(--line)}.q-row:first-child{border-top:0}
.q-row>.dot{flex:none;margin:0}.q-main{flex:1;min-width:0}.q-title{font-weight:500;overflow-wrap:anywhere}.q-why{color:var(--ink-3);font-size:13px}
@container (max-width:620px){.q-row{flex-wrap:wrap}.q-row .row-actions{width:100%;padding-left:20px}}
.queue.panel{overflow:visible}
.menu{position:relative}.menu>summary{list-style:none;display:inline-flex;align-items:center}.menu>summary::-webkit-details-marker{display:none}
.menu-pop{position:absolute;z-index:20;right:0;top:calc(100% + 4px);min-width:200px;padding:6px;background:var(--surface);border:1px solid var(--line);border-radius:8px;box-shadow:0 4px 12px rgb(0 0 0 / .12);display:flex;flex-direction:column}
.menu-pop button,.menu-pop a{all:unset;box-sizing:border-box;display:flex;flex-direction:column;padding:6px 8px;border-radius:4px;font-size:13px;cursor:pointer;width:100%}
.menu-pop form{margin:0}.menu-pop button:hover,.menu-pop a:hover{background:var(--track)}.menu-pop button span{color:var(--ink-3);font-size:12px}.menu-pop hr{border:0;border-top:1px solid var(--line);margin:4px 0;width:100%}
details.more>summary{cursor:pointer;list-style:none}details.more>summary::-webkit-details-marker{display:none}details.more>summary h2::before{content:"▸";color:var(--ink-3)}details.more[open]>summary h2::before{content:"▾"}
.crumb{margin:0 0 2px;font-size:13px;color:var(--ink-3)}.person-head h1{overflow-wrap:anywhere}.person-head .row-actions{margin-top:12px}
.chip.stage{color:var(--ink);border-color:var(--line)}.tiles.tiles-3{grid-template-columns:repeat(3,minmax(0,1fr))}@container (max-width:620px){.tiles.tiles-3{grid-template-columns:repeat(2,minmax(0,1fr))}}
.stages{list-style:none;margin:0;padding:0;display:flex;gap:4px;flex-wrap:wrap}.stages li{flex:1 1 110px;padding:8px 10px;border-radius:6px;background:var(--track);color:var(--ink-3);font-size:13px;border-top:3px solid var(--line)}
.stages li.done{color:var(--ink-2);border-top-color:var(--bar-3)}.stages li.now{background:var(--surface);color:var(--ink);font-weight:600;border:1px solid var(--line);border-top:3px solid var(--bar)}
.checks{list-style:none;margin:0;padding:6px 0}.checks li{display:flex;gap:10px;padding:6px 14px;color:var(--ink-3)}.checks li.ok{color:var(--ink)}
.tick{flex:none;width:18px;height:18px;border-radius:50%;border:1.5px solid var(--line);font-size:11px;line-height:15px;text-align:center}.checks li.ok .tick{background:var(--ok);border-color:var(--ok);color:var(--surface)}
.compose{display:flex;flex-direction:column;gap:12px}.compose form{display:flex;flex-direction:column;gap:12px}
.templates{display:flex;flex-wrap:wrap;gap:6px}.chip-link{font-size:13px;padding:3px 10px;border:1px solid var(--line);border-radius:999px;text-decoration:none;color:var(--ink-2)}.chip-link:hover{border-color:var(--ink-3)}.chip-link.on{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
.channel{border:0;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px 18px;font-size:13px}.channel label{display:flex;gap:6px;align-items:center}
.field{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:500}.field input,.field textarea{font:inherit;font-weight:400;font-size:14px;padding:8px 10px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink);width:100%}
.field textarea{resize:vertical;line-height:20px}.add-person{margin:0 0 20px}.add-person>summary{list-style:none;display:inline-flex;align-items:center;cursor:pointer}.add-person>summary::-webkit-details-marker{display:none}.add-person[open]>summary{margin-bottom:12px}
.add-form{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:end}.add-go{grid-column:1/-1;display:flex;gap:12px;align-items:center}.add-go .sub{margin:0}.add-go .btn{flex-shrink:0}@media(max-width:720px){.add-form{grid-template-columns:1fr}.add-go{flex-direction:column;align-items:flex-start}}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.msg details{margin-top:4px;font-size:13px}.msg summary{cursor:pointer}.msg-body{white-space:pre-wrap;font:inherit;font-size:13px;margin:6px 0 0;padding:10px;background:var(--track);border-radius:6px}
.flash.soft{background:var(--track);color:var(--ink-2)}a.who{text-decoration:none}a.who:hover{text-decoration:underline}
.tbl{overflow-x:auto;margin:0 -16px -16px}.states td:first-child{overflow-wrap:anywhere}.states th:first-child,.states td:first-child{padding-left:16px}.pick{margin-right:6px}.pick input{vertical-align:-2px}h2 .btn{margin-left:auto}.lede-sm{margin:0}.plain{margin:0;padding-left:18px}.rules{margin-top:6px;color:var(--ink-2)}.chip-link.off{opacity:.5}.recipients{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}.recipient{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;padding:8px 0;border-bottom:1px solid var(--line)}.recipient details{flex-basis:100%;font-size:13px}.recipient.skipped label{color:var(--ink-3)}.preview{margin-top:6px}.group legend{padding:0 6px;margin-left:-6px}.send-bar{position:sticky;bottom:12px;box-shadow:0 4px 12px rgb(0 0 0 / .08)}
.strip{display:inline-flex;gap:2px;vertical-align:middle}.strip i{width:12px;height:16px;border-radius:2px;background:var(--track);display:block}.strip i.met{background:var(--bar)}.strip i.used{background:var(--bar-2)}.strip i.pre{opacity:.35}.activity-table td{vertical-align:middle}.activity-table td:first-child{max-width:240px;overflow-wrap:anywhere}@container (max-width:900px){.activity-table thead{display:none}.activity-table tr{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:10px 14px;border-top:1px solid var(--line)}.activity-table td{border:0;padding:0;max-width:none}.activity-table td:first-child{flex-basis:100%}.activity-table td:nth-child(3){flex-basis:100%}.activity-table td.num:nth-child(2)::before{content:"Day "}.activity-table td.num:nth-child(4)::before{content:"Streak "}.activity-table td.num:nth-child(5)::before{content:"Last 7: "}.activity-table td.num::before{color:var(--ink-3)}}.auto-on{color:var(--ok);font-weight:600}
.search-btn{display:flex;justify-content:space-between;align-items:center;gap:8px;color:var(--ink-3);font-weight:400;text-decoration:none}kbd{font:inherit;font-size:11px;border:1px solid var(--line);border-radius:4px;padding:0 5px;color:var(--ink-3)}
dialog.cmd{width:min(640px,calc(100vw - 32px));max-height:min(70vh,640px);margin:12vh auto auto;padding:0;border:1px solid var(--line);border-radius:12px;background:var(--surface);color:var(--ink);box-shadow:0 12px 40px rgb(0 0 0 / .25);display:none;flex-direction:column}dialog.cmd[open]{display:flex}dialog.cmd::backdrop{background:rgb(0 0 0 / .35)}
dialog.cmd input,.search-page input{font:inherit;font-size:16px;width:100%;padding:14px 16px;border:0;border-bottom:1px solid var(--line);background:transparent;color:var(--ink);outline:none}
.cmd-results{overflow:auto;padding:8px;flex:1}.cmd-foot{margin:0;padding:8px 14px;border-top:1px solid var(--line);font-size:12px;color:var(--ink-3)}
.search-page{display:flex;gap:8px}.search-page input{border:1px solid var(--line);border-radius:8px;padding:10px 12px;background:var(--surface)}
.hit-group h3{font-size:12px;font-weight:500;color:var(--ink-3);margin:10px 8px 4px}.hits{list-style:none;margin:0;padding:0}
.hit{all:unset;box-sizing:border-box;display:flex;flex-direction:column;width:100%;padding:8px;border-radius:6px;cursor:pointer}.hit:hover,.hit.on{background:var(--track)}.hit-label{font-weight:500;overflow-wrap:anywhere}.hit-sub{font-size:12px;color:var(--ink-3)}
.answer{display:flex;flex-direction:column;gap:8px;margin-bottom:8px;border-color:var(--ink-3)}.answer-title{margin:0;font-size:17px;font-weight:600}.answer-text{margin:0;color:var(--ink-2)}.answer .btn{align-self:flex-start}.answer .btn.on{outline:2px solid var(--ink-3)}
.ai-badge{margin:0;font-size:12px;color:var(--ink-3)}.ask-ai .hit-label{font-weight:600}
.done-links{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px}.empty-state{color:var(--ink-2)}
header{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1{font-size:24px;line-height:30px;margin:0}h2{font-size:17px;margin:0 0 10px;display:flex;flex-wrap:wrap;gap:0 8px;align-items:baseline}h2 .muted{font-weight:400;font-size:13px}a{color:inherit;text-underline-offset:3px}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:10px;overflow:hidden}.panel:has(>table){overflow-x:auto}.pad{padding:16px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}@media (max-width:560px){.tiles{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.tile{padding:12px}.tile-value{font-size:22px;line-height:28px}}
.tile{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:14px 16px;display:flex;flex-direction:column;gap:2px}
.tile-label{color:var(--ink-3);font-size:13px}.tile-value{font-size:26px;line-height:32px;font-weight:600}.tile-foot{color:var(--ink-3);font-size:12px;line-height:16px}
.tile.alert{border-color:var(--bad)}.tile.alert .tile-value{color:var(--bad)}
.grid2{display:grid;grid-template-columns:3fr 2fr;gap:16px;align-items:start}.grid2.even{grid-template-columns:1fr 1fr}@media (max-width:860px){.grid2,.grid2.even{grid-template-columns:1fr}}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:14px}.stats div{display:flex;flex-direction:column}.stats b{font-size:17px}.stats span{color:var(--ink-3);font-size:12px}
@media (max-width:560px){.stats{grid-template-columns:repeat(2,1fr)}}
.chart{width:100%;height:120px;display:block}.bar-main{fill:var(--bar)}.bar-rest{fill:var(--bar-2)}.bar-empty{fill:var(--track)}
.axis,.legend{display:flex;justify-content:space-between;color:var(--ink-3);font-size:12px;margin-top:6px}.legend{justify-content:flex-start;gap:16px}
.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}.sw.main{background:var(--bar)}.sw.rest{background:var(--bar-2)}
.funnel{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}.f-row{display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px}.f-num{font-weight:600}
.f-track{height:8px;background:var(--track);border-radius:4px;overflow:hidden}.f-bar{height:100%;background:var(--bar);border-radius:4px}
.up{color:var(--ok)}.down{color:var(--bad)}
.attn{list-style:none;margin:0;padding:0}.attn li{display:flex;gap:10px;align-items:baseline;padding:10px 14px;border-top:1px solid var(--line)}.attn li:first-child{border-top:0}
.lvl{flex:none;min-width:58px;text-align:center;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;padding:1px 6px;border-radius:4px}
.lvl.high{color:var(--bad);background:var(--bad-bg)}.lvl.medium{color:var(--warn);background:var(--warn-bg)}.lvl.low{color:var(--ink-3);background:var(--track)}
.attn .who{font-weight:500}.nowrap{white-space:nowrap}@container (min-width:1151px){.people td:first-child{min-width:200px;max-width:260px;overflow-wrap:anywhere}}.attn-more summary{padding:10px 14px;border-top:1px solid var(--line);cursor:pointer;color:var(--ink-3)}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px 14px;vertical-align:top;border-top:1px solid var(--line)}
th{font-weight:500;color:var(--ink-3);border-top:0;font-size:13px}th.num,td.num{text-align:right}.who{font-weight:500}.muted{color:var(--ink-3)}
.note{margin:12px 0 0}.sub{display:block;color:var(--ink-3);font-size:12px;line-height:16px}td.num .sub,th.num{white-space:nowrap}
.health{white-space:nowrap}.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:1px}.dot.t-ok{background:var(--ok)}.dot.t-idle{background:var(--idle)}.dot.t-warn{background:var(--warn)}.dot.t-bad{background:var(--bad)}
.chip{display:inline-block;font-size:12px;line-height:16px;padding:0 6px;border:1px solid var(--line);border-radius:999px;color:var(--ink-3)}
.actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}form{margin:0}
.btn{font:inherit;font-weight:500;height:32px;padding:0 12px;border-radius:6px;border:1px solid var(--line);background:var(--surface);color:var(--ink);cursor:pointer}
.btn.primary{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
.empty{padding:20px 14px;color:var(--ink-3);margin:0}.flash{background:var(--info);padding:12px 14px;border-radius:10px;margin:0}
.steps{list-style:none;margin:6px 0 0;padding:0;font-size:13px}.steps .ok{color:var(--ok)}.steps .bad{color:var(--bad)}.bad-text{color:var(--bad)}.warn-text{color:var(--warn)}
details.decided>summary{cursor:pointer;list-style:none}details.decided>summary::-webkit-details-marker{display:none}details.decided>summary h2::before{content:"▸";color:var(--ink-3)}details.decided[open]>summary h2::before{content:"▾"}
.stack{display:flex;flex-direction:column;gap:12px}.tiles-2{grid-template-columns:repeat(2,1fr)}.gap-top{margin-top:16px}
.split{display:flex;height:8px;background:var(--track);border-radius:4px;overflow:hidden;min-width:120px}.split-a{background:var(--bar)}.split-b{background:var(--bar-2)}.split-c{background:var(--bar-3)}.sw.split-a{background:var(--bar)}.sw.split-b{background:var(--bar-2)}.sw.split-c{background:var(--bar-3)}.split-cell{width:32%}
.pad-x{padding:10px 14px;margin:0;border-top:1px solid var(--line)}.unused{padding:12px 14px;border-top:1px solid var(--line)}.unused p{margin:4px 0 0}.unused summary{cursor:pointer;font-weight:500}
@media (max-width:560px){.actions{gap:6px}.actions .btn{padding:0 10px}.tt-pop{min-width:0;max-width:calc(100vw - 48px)}.tt-q{min-width:0;flex:1 1 100%}.usage td:nth-child(3),.usage th:nth-child(3){display:none}.tiles-2{grid-template-columns:1fr}.usage .split-cell,.usage th:nth-child(4){display:none}th,td{padding:10px}}
@container (max-width:1150px){.people thead{display:none}.people tr{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px 12px;padding:12px 14px;border-top:1px solid var(--line)}
.people td{border:0;padding:0;text-align:left!important;min-width:0}.people td:first-child,.people td:nth-child(2){grid-column:1/-1}.people td[data-label]:not(:first-child):not(:nth-child(2))::before{content:attr(data-label);display:block;color:var(--ink-3);font-size:12px}}
${TABLE_CSS}</style></head><body><div class="shell">
<aside class="sidebar"><div class="brand">kindahired <span class="muted">admin</span></div>
<a class="btn search-btn" href="/admin/search" data-cmd><span>Search or ask</span><kbd>⌘K</kbd></a><nav class="nav" aria-label="Admin">
${nav("today", "/admin", "Today", urgent || today.items.length, urgent > 0)}
${nav(view === "person" ? "person" : "people", "/admin/people", "People", ins.people.length)}
${nav("access", "/admin/access", "Access", pending.length, pending.some((r) => now - r.created_at >= 24 * HOUR))}
${nav(view === "compose" ? "compose" : "messages", "/admin/messages", "Messages", settings.autoNudges ? null : nudges.due.length)}
${nav("activity", "/admin/activity", "Activity", quiet.length || null, quiet.length > 0)}
${nav("insights", "/admin/insights", "Insights", null)}
</nav><div class="sidebar-foot">Updated ${new Date(now).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}<br><a href="/admin/insights.json">Numbers as JSON</a></div></aside>
<main>
${o.flash ? `<p class="flash" role="status">${esc(o.flash)}</p>` : ""}
${views[view]()}
</main></div>${SEARCH_DIALOG}<script>${TABLE_JS}${MENU_JS}${SEARCH_JS}</script></body></html>`;
}
