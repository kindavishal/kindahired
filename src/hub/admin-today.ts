import type { AccessRequest } from "./early-access.ts";
import type { Attention, Insights, Issue, PersonInsight } from "./admin-page.ts";
import type { Links } from "./emails.ts";
import type { Snooze } from "./admin-snooze.ts";
import type { SentMessage } from "./admin-messages.ts";

/**
 * The Today view of /admin: one ranked queue of what the operator should do now, the same idea
 * as Home in the dashboard. Every item carries the button that does it: decide a request, retry a
 * failed setup, let someone in when there's room, or write to a person from a ready-made note (on
 * their page, admin-person.ts). Anything can be snoozed or marked handled; handled items come
 * back when their reasons change.
 */

type Level = Attention["level"];

export interface TodayAction {
  label: string;
  primary?: boolean;
  /** A POST to this /admin path. */
  post?: string;
  /** A link: a page on /admin, or an outside page. */
  href?: string;
}

export interface TodayItem {
  key: string;
  level: Level;
  weight: number;
  title: string;
  reasons: string[];
  actions: TodayAction[];
}

const HOUR = 3_600_000;
const RANK: Record<Level, number> = { high: 0, medium: 1, low: 2 };
const REQUEST_ISSUES: Issue[] = ["request-waiting", "setup-failed", "room"];
/** The issues a person can do something about, most important first; each has a note to send. */
const EMAIL_ORDER: Issue[] = ["no-app", "offline", "no-telegram", "overdue", "no-roles"];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function ago(ms: number, now: number): string {
  const m = Math.round((now - ms) / 60_000);
  if (m < 2) return "just now";
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

const parseSteps = (json: string | null): { name: string; ok: boolean; detail: string }[] => {
  try { return json ? JSON.parse(json) : []; } catch { return []; }
};

export type NoteKey = "no-app" | "offline" | "no-telegram" | "overdue" | "no-roles" | "interview" | "blank";
export interface Note { key: NoteKey; label: string; subject: string; body: string }

/** The ready-made notes the operator can start from on a person's page; Today links to the one that fits. */
export function notesFor(p: PersonInsight, l: Links, now: number): Note[] {
  const s = p.stats;
  const offlineDays = p.app?.lastSeen ? Math.max(1, Math.round((now - Date.parse(p.app.lastSeen)) / (24 * HOUR))) : 0;
  const end = "\n\nIf something got in the way, just reply and tell me.";
  return [
    { key: "no-app", label: "Install the app", subject: "Your kindahired desktop app",
      body: `Hi,\n\nYour kindahired account is ready, but the desktop app isn't installed yet. It does the searching and applying on your computer, so nothing runs until it's in.\n\nDownload it here: ${l.site}${end}` },
    { key: "offline", label: "App is offline", subject: "kindahired is paused on your computer",
      body: `Hi,\n\nYour computer hasn't checked in for ${offlineDays || "a few"} ${offlineDays === 1 ? "day" : "days"}, so kindahired is paused${p.app?.queued ? ` with ${p.app.queued} jobs waiting` : ""}. Opening the desktop app picks up where it left off.${end}` },
    { key: "no-telegram", label: "Link Telegram", subject: "Get kindahired nudges on Telegram",
      body: `Hi,\n\nLink Telegram in kindahired (Settings, then Telegram) and you'll get a nudge when a reply comes in or a role is closing. You can also mark things done from the chat.${end}` },
    { key: "overdue", label: "Check in", subject: "A few things are waiting for you",
      body: `Hi,\n\n${s?.actions.overdue || "A few"} actions in kindahired are past their date. Want a hand picking the ones worth doing? Reply with what's getting in the way and I'll help.` },
    { key: "no-roles", label: "No new roles", subject: "No new roles this week",
      body: "Hi,\n\nkindahired hasn't found new roles for you this week. That usually means the search is too narrow or a source stopped working. Reply and I'll take a look with you." },
    { key: "interview", label: "Good luck", subject: "Good luck with your interview",
      body: "Hi,\n\nI saw you have an interview going. Good luck! If there's anything kindahired could do better to help you prepare, reply and tell me." },
    { key: "blank", label: "Blank", subject: "", body: "Hi,\n\n" },
  ];
}

/** The note that fits an issue, if there is one. */
export const noteFor = (issue: Issue, p: PersonInsight, l: Links, now: number): Note | null =>
  notesFor(p, l, now).find((n) => n.key === issue) ?? null;


/** Everything on Today, ranked, plus what's set aside. */
export function todayItems(o: { ins: Insights; requests: AccessRequest[]; seatsLeft: number | null; snoozes: Snooze[]; links: Links; now: number; lastSent?: Map<string, SentMessage> }): { items: TodayItem[]; hidden: TodayItem[] } {
  const { ins, now } = o;
  const all: TodayItem[] = [];

  // Every request waiting for a decision, the oldest first; fresh ones rank low.
  for (const r of o.requests.filter((r) => r.status === "pending")) {
    const waited = (now - r.created_at) / HOUR;
    all.push({
      key: `request:${r.id}`, level: waited >= 72 ? "high" : waited >= 24 ? "medium" : "low", weight: waited,
      title: `Decide on ${r.email}`,
      reasons: [`Asked for early access ${ago(r.created_at, now)}`, r.verified ? "Email confirmed" : "Email not confirmed yet"],
      actions: [
        { label: "Approve", primary: true, post: `/admin/requests/${r.id}/approve` },
        { label: "Decline", post: `/admin/requests/${r.id}/decline` },
        { label: "LinkedIn", href: r.linkedin },
      ],
    });
  }

  for (const r of o.requests.filter((r) => r.status === "approved")) {
    const failed = parseSteps(r.steps).filter((s) => !s.ok);
    if (!failed.length) continue;
    all.push({
      key: `setup:${r.id}`, level: "high", weight: 1000,
      title: `Finish setting up ${r.email}`,
      reasons: failed.map((s) => `${cap(s.name)} failed: ${s.detail}`),
      actions: [{ label: "Retry failed steps", primary: true, post: `/admin/requests/${r.id}/approve` }],
    });
  }

  const declined = o.requests.filter((r) => r.status === "declined").sort((a, b) => (a.decided_at ?? a.created_at) - (b.decided_at ?? b.created_at));
  if (declined.length && o.seatsLeft) {
    const next = declined[0];
    all.push({
      key: `room:${next.id}`, level: "medium", weight: declined.length,
      title: `Let ${next.email} in`,
      reasons: [`${declined.length} waiting for room, ${o.seatsLeft} ${o.seatsLeft === 1 ? "seat" : "seats"} free`, `Waiting the longest: declined ${ago(next.decided_at ?? next.created_at, now)}`],
      actions: [
        { label: "Let in", primary: true, post: `/admin/requests/${next.id}/approve` },
        { label: "See everyone waiting", href: "/admin/access#room" },
      ],
    });
  }

  // One item per person, with every reason they're here.
  const byPerson = new Map<string, Attention[]>();
  for (const a of ins.attention) {
    if (REQUEST_ISSUES.includes(a.issue) || !a.person) continue;
    byPerson.set(a.person, [...(byPerson.get(a.person) ?? []), a]);
  }
  for (const [id, list] of byPerson) {
    const p = ins.people.find((x) => x.id === id);
    if (!p) continue;
    const level = list.map((a) => a.level).sort((a, b) => RANK[a] - RANK[b])[0];
    const actions: TodayAction[] = [];
    const notes = EMAIL_ORDER.filter((i) => list.some((a) => a.issue === i)).map((i) => noteFor(i, p, o.links, now)).filter((n) => n !== null);
    const page = `/admin/people/${encodeURIComponent(id)}`;
    notes.forEach((n, i) => actions.push({ label: `Write: ${n.label.toLowerCase()}`, primary: i === 0, href: `${page}?note=${n.key}#compose` }));
    actions.push({ label: "Open their page", primary: !notes.length, href: page });
    const last = o.lastSent?.get(id);
    all.push({
      key: `person:${id}`, level, weight: list.reduce((t, a) => t + a.weight, 0) + list.length,
      title: p.email,
      reasons: [
        ...list.sort((a, b) => RANK[a.level] - RANK[b.level] || b.weight - a.weight).map((a) => cap(a.text)),
        // A date, not "2 days ago", so a handled item doesn't come back just because time passed.
        ...(last ? [`You wrote to them on ${new Date(last.sent_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}: ${last.subject}`] : []),
      ],
      actions,
    });
  }

  all.sort((a, b) => RANK[a.level] - RANK[b.level] || b.weight - a.weight);
  const snoozed = new Map(o.snoozes.map((s) => [s.key, s]));
  const isHidden = (it: TodayItem) => {
    const s = snoozed.get(it.key);
    return Boolean(s && (s.text === null || s.text === fingerprint(it)));
  };
  return { items: all.filter((it) => !isHidden(it)), hidden: all.filter(isHidden) };
}

/** What "handled" remembers: when the reasons change, the item comes back. */
export const fingerprint = (it: TodayItem) => it.reasons.join("\n");

// ---------- Rendering ----------

const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${esc(value)}">`;

function actionHtml(a: TodayAction, compact = false): string {
  const cls = `btn${a.primary ? " primary" : ""}${compact ? " sm" : ""}`;
  if (a.post) return `<form method="post" action="${esc(a.post)}">${hidden("next", "/admin")}<button class="${cls}">${esc(a.label)}</button></form>`;
  const outside = a.href && /^https?:/.test(a.href);
  return `<a class="${cls}" href="${esc(a.href ?? "#")}"${outside ? ' target="_blank" rel="noopener"' : ""}>${esc(a.label)}</a>`;
}

function laterMenu(it: TodayItem): string {
  return `<details class="menu"><summary class="btn sm" aria-label="Later or handled">Later</summary><form class="menu-pop" method="post" action="/admin/today/snooze">
${hidden("key", it.key)}${hidden("text", fingerprint(it))}${hidden("next", "/admin")}
<button name="for" value="1d">Tomorrow</button><button name="for" value="3d">In 3 days</button><button name="for" value="7d">Next week</button>
<hr><button name="for" value="done">Mark handled<span>Back if something changes</span></button></form></details>`;
}

const LEVEL_WORD: Record<Level, string> = { high: "Urgent", medium: "Soon", low: "When you can" };

function heroCard(it: TodayItem, left: number): string {
  return `<article class="hero lvl-${it.level}"><div class="hero-top"><span class="lvl ${it.level}">${LEVEL_WORD[it.level]}</span><span class="muted">First of ${left}</span></div>
<h2 class="hero-title">${esc(it.title)}</h2>
<ul class="reasons">${it.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
<div class="row-actions">${it.actions.map((a) => actionHtml(a)).join("")}${laterMenu(it)}</div></article>`;
}

function queueRow(it: TodayItem): string {
  const [first, ...more] = it.actions;
  return `<li class="q-row"><span class="dot t-${it.level === "high" ? "bad" : it.level === "medium" ? "warn" : "idle"}" title="${LEVEL_WORD[it.level]}"></span>
<div class="q-main"><div class="q-title">${esc(it.title)}</div><div class="q-why">${esc(it.reasons[0] ?? "")}${it.reasons.length > 1 ? ` <span class="muted">+${it.reasons.length - 1} more</span>` : ""}</div></div>
<div class="row-actions">${first ? actionHtml(first, true) : ""}${more.length ? `<details class="menu"><summary class="btn sm" aria-label="More actions">⋯</summary><div class="menu-pop">${more.map((a) => a.post
    ? `<form method="post" action="${esc(a.post)}">${hidden("next", "/admin")}<button>${esc(a.label)}</button></form>`
    : `<a href="${esc(a.href ?? "#")}"${a.href && /^https?:/.test(a.href) ? ' target="_blank" rel="noopener"' : ""}>${esc(a.label)}</a>`).join("")}</div></details>` : ""}${laterMenu(it)}</div></li>`;
}

const tile = (label: string, value: string | number, foot: string, href: string, tone = "") =>
  `<a class="tile link${tone ? ` ${tone}` : ""}" href="${href}"><div class="tile-label">${esc(label)}</div><div class="tile-value">${esc(String(value))}</div><div class="tile-foot">${foot}</div></a>`;

export function todayView(o: { ins: Insights; items: TodayItem[]; hidden: TodayItem[]; now: number }): string {
  const { ins, items } = o;
  const t = ins.totals;
  const stuck = ins.people.filter((p) => p.health === "down" || p.health === "setup" || ins.attention.some((a) => a.person === p.id && a.issue === "offline")).length;
  const failing = new Set(ins.attention.filter((a) => a.issue === "jobs-failing" || a.issue === "packs-failed" || a.issue === "sources-failing").map((a) => a.person)).size;
  const urgent = items.filter((i) => i.level === "high").length;
  const greeting = items.length
    ? `${items.length} ${items.length === 1 ? "thing needs" : "things need"} you${urgent ? `, ${urgent} urgent` : ""}.`
    : "Nothing needs you right now.";

  const tiles = `<section class="tiles" aria-label="At a glance">
${tile("Requests waiting", t.pending, t.oldestPendingHours === null ? "none waiting" : `oldest ${Math.round(t.oldestPendingHours) < 36 ? `${Math.max(1, Math.round(t.oldestPendingHours))} h` : `${Math.round(t.oldestPendingHours / 24)} days`}`, "/admin/access", t.oldestPendingHours !== null && t.oldestPendingHours >= 24 ? "alert" : "")}
${tile("People stuck", stuck, `of ${t.people} · not set up or offline`, "/admin/people", stuck ? "warn" : "")}
${tile("Something failing", failing, failing === 1 ? "person with failing jobs or pages" : "people with failing jobs or pages", "/admin/people", failing ? "warn" : "")}
${tile("Wins", t.interviewing + t.offers, `${t.interviewing} interviewing · ${t.offers} ${t.offers === 1 ? "offer" : "offers"}`, "/admin/insights")}
</section>`;

  const [first, ...rest] = items;
  const next = rest.slice(0, 4), later = rest.slice(4);
  const queue = first ? `${heroCard(first, items.length)}
${next.length ? `<section><h2>Up next</h2><ul class="queue panel">${next.map(queueRow).join("")}</ul></section>` : ""}
${later.length ? `<details class="more"><summary><h2>${later.length} more</h2></summary><ul class="queue panel">${later.map(queueRow).join("")}</ul></details>` : ""}`
    : `<div class="panel pad empty-state"><b>All clear.</b> Every request is decided and every engine is answering.</div>`;

  const setAside = o.hidden.length ? `<details class="more"><summary><h2>Set aside · ${o.hidden.length}</h2></summary><ul class="queue panel">${o.hidden.map((it) =>
    `<li class="q-row"><div class="q-main"><div class="q-title">${esc(it.title)}</div><div class="q-why">${esc(it.reasons[0] ?? "")}</div></div><div class="row-actions"><form method="post" action="/admin/today/snooze">${hidden("key", it.key)}${hidden("next", "/admin")}<button class="btn sm" name="for" value="undo">Bring back</button></form></div></li>`).join("")}</ul></details>` : "";

  return `<header class="page-head"><h1>Today</h1><p class="lede">${greeting}</p></header>
${tiles}
${queue}
<nav class="done-links" aria-label="When you are done"><span class="muted">When you're done:</span><a href="/admin/access">Requests and seats</a><a href="/admin/people">Everyone on the hub</a><a href="/admin/insights">How it's going</a></nav>
${setAside}`;
}
