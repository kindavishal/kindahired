import type { AccessRequest } from "./early-access.ts";
import type { PersonInsight } from "./admin-page.ts";
import type { SentMessage } from "./admin-messages.ts";
import type { DueNudge } from "./admin-nudges.ts";

/**
 * Everyone's daily activity on /admin/activity: did they apply somewhere each day, from their
 * engine's daily counts. It runs for every person from the day after they got in; there's nothing
 * to switch on. From the last 7 days:
 *   on track   applied on 5 or more (70% while they've had fewer days)
 *   slipping   2 to 4
 *   gone quiet 1 or none, judged once they've had 3 days
 * Today is still in progress, so it only ever counts in their favour.
 *
 * Two days in a row without applying sends one friendly reminder on its own (at most once a
 * week). Nobody loses a seat automatically: people who've gone quiet show on Today for the
 * operator to decide.
 */

const DAY = 24 * 3_600_000;
/** Applications that make a day count. */
export const DAILY_TARGET = 1;

export type ActivityStatus = "on-track" | "slipping" | "quiet" | "just-started" | "setting-up" | "no-data";

export interface ActivityDay { date: string; applied: number; uses: number; met: boolean; counts: boolean }
export interface ActivityRow {
  person: string; email: string;
  /** Days since they got access, counting the first day as day 1; null when we don't know. */
  day: number | null;
  days: ActivityDay[];
  streak: number; met: number; of: number;
  status: ActivityStatus;
  /** No application on the last two days that counted. */
  lapse: boolean;
  today: ActivityDay | null;
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const STATUS_LABEL: Record<ActivityStatus, string> = {
  "on-track": "On track", slipping: "Slipping", quiet: "Gone quiet", "just-started": "Just started",
  "setting-up": "Still setting up", "no-data": "No counts yet",
};

export const requestFor = (p: PersonInsight, requests: AccessRequest[]) =>
  requests.find((r) => r.person === p.id) ?? requests.find((r) => r.status === "approved" && r.email.toLowerCase() === p.email.toLowerCase()) ?? null;

export function activityRows(o: { people: PersonInsight[]; requests: AccessRequest[]; now: number }): ActivityRow[] {
  const todayIso = iso(o.now);
  return o.people.map((p): ActivityRow => {
    const req = requestFor(p, o.requests);
    const day = req?.decided_at ? Math.floor((o.now - req.decided_at) / DAY) + 1 : null;
    // Their days count from the day after they got in; people added by hand count from the start.
    const start = req?.decided_at ? iso(req.decided_at + DAY) : "";
    const daily = p.stats?.daily ?? null;
    const days: ActivityDay[] = (daily ?? []).map((d) => ({ ...d, met: d.applied >= DAILY_TARGET, counts: d.date >= start && d.date <= todayIso }));
    const today = days.find((d) => d.date === todayIso) ?? null;
    // The last 7 days: today counts once it's done; until then, the 7 days before it.
    const todayDone = Boolean(today?.counts && today.met);
    const done = days.filter((d) => d.counts && d.date < todayIso).slice(todayDone ? -6 : -7);
    const met = done.filter((d) => d.met).length + (todayDone ? 1 : 0);
    const of = done.length + (todayDone ? 1 : 0);
    let streak = todayDone ? 1 : 0;
    for (const d of [...days].reverse()) {
      if (d.date >= todayIso) continue;
      if (!d.counts || !d.met) break;
      streak++;
    }
    const status: ActivityStatus = !p.app?.lastSeen ? "setting-up"
      : !daily ? "no-data"
      : done.length < 3 ? "just-started"
      : met / of >= 0.7 ? "on-track" : met >= 2 || met / of >= 0.3 ? "slipping" : "quiet";
    const lastTwo = done.slice(-2);
    return {
      person: p.id, email: p.email, day, days, streak, met, of, status, today,
      lapse: status !== "setting-up" && status !== "no-data" && lastTwo.length === 2 && lastTwo.every((d) => !d.met) && !today?.met,
    };
  });
}

/** One reminder when someone goes two days without applying; not again within a week. */
export function activityNudges(o: { rows: ActivityRow[]; people: PersonInsight[]; sent: SentMessage[]; stopped: Set<string>; now: number; quietDays: number }): DueNudge[] {
  const due: DueNudge[] = [];
  for (const r of o.rows) {
    const p = o.people.find((x) => x.id === r.person);
    if (!p || !r.lapse || p.health === "down" || o.stopped.has(p.email.toLowerCase())) continue;
    const mine = o.sent.filter((m) => m.person === r.person && m.ok);
    if (mine.some((m) => m.template === "activity-missed" && o.now - m.sent_at < 7 * DAY)) continue;
    if (mine.some((m) => o.now - m.sent_at < o.quietDays * DAY)) continue;
    due.push({ person: r.person, template: "activity-missed", why: "no applications in the last 2 days" });
  }
  return due;
}

// ---------- Rendering ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TONE: Record<ActivityStatus, string> = { "on-track": "ok", slipping: "warn", quiet: "bad", "just-started": "idle", "setting-up": "idle", "no-data": "idle" };
const ORDER: ActivityStatus[] = ["quiet", "slipping", "just-started", "on-track", "no-data", "setting-up"];

function strip(days: ActivityDay[]): string {
  return `<span class="strip" role="img" aria-label="Applied on ${days.filter((d) => d.met).length} of the last ${days.length} days">${days.map((d) => {
    const cls = d.met ? "met" : d.uses ? "used" : "none";
    return `<i class="${cls}${d.counts ? "" : " pre"}" title="${d.date}: ${d.applied} applied, used ${d.uses} times"></i>`;
  }).join("")}</span>`;
}

export function activityView(o: { rows: ActivityRow[]; now: number }): string {
  const count = (s: ActivityStatus) => o.rows.filter((r) => r.status === s).length;
  const tracked = o.rows.filter((r) => !["setting-up", "no-data"].includes(r.status));
  const doneToday = tracked.filter((r) => r.today?.met).length;

  const tiles = `<section class="tiles" aria-label="Activity at a glance">
<div class="tile"><div class="tile-label">Applied today</div><div class="tile-value">${doneToday}</div><div class="tile-foot">of ${tracked.length} with the app running</div></div>
<a class="tile link" href="#people"><div class="tile-label">On track</div><div class="tile-value">${count("on-track")}</div><div class="tile-foot">applied 5 or more of the last 7 days</div></a>
<a class="tile link${count("slipping") ? " warn" : ""}" href="#people"><div class="tile-label">Slipping</div><div class="tile-value">${count("slipping")}</div><div class="tile-foot">2 to 4 of 7 · a reminder goes out after 2 days without applying</div></a>
<a class="tile link${count("quiet") ? " alert" : ""}" href="/admin/messages/new?segment=quiet"><div class="tile-label">Gone quiet</div><div class="tile-value">${count("quiet")}</div><div class="tile-foot">1 or none of 7 · write to them</div></a>
</section>`;

  const rows = [...o.rows].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.met - b.met);
  const table = `<section id="people"><h2>Everyone, last 14 days <span class="muted">dark: applied · light: used it, no application · blank: nothing</span></h2><div class="panel"><table class="activity-table"><thead><tr>
<th>Who</th><th class="num">Day</th><th>Last 14 days</th><th class="num">Streak</th><th class="num">Last 7</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((r) => {
    const write = r.status === "quiet" ? "activity-seat" : r.status === "slipping" ? "activity-missed" : r.status === "on-track" && r.streak >= 7 ? "activity-cheer" : null;
    return `<tr><td><a class="who" href="/admin/people/${encodeURIComponent(r.person)}">${esc(r.email)}</a></td>
<td class="num">${r.day ?? "–"}</td><td>${r.days.length ? strip(r.days) : `<span class="muted">no counts yet</span>`}</td>
<td class="num">${r.days.length ? r.streak : "–"}</td><td class="num">${r.of ? `${r.met}/${r.of}` : "–"}</td>
<td class="nowrap"><span class="dot t-${TONE[r.status]}"></span>${STATUS_LABEL[r.status]}</td>
<td>${write ? `<a class="btn sm" href="/admin/people/${encodeURIComponent(r.person)}?note=${write}#compose">Write</a>` : ""}</td></tr>`;
  }).join("")}</tbody></table></div>
<p class="sub note">A day counts when they apply to at least ${DAILY_TARGET} role. Days are counted from each engine's own records, in UTC; an engine that hasn't been updated sends no daily counts.</p></section>`;

  return `<header class="page-head"><h1>Activity</h1><p class="lede">${doneToday} of ${tracked.length} ${tracked.length === 1 ? "person has" : "people have"} applied today.</p></header>
${tiles}
${table}`;
}

/** For the person page: a one-line summary. */
export const activityLine = (r: ActivityRow | undefined) =>
  !r || r.status === "setting-up" || r.status === "no-data" ? ""
    : `${STATUS_LABEL[r.status]}${r.of ? ` · applied on ${r.met} of the last ${r.of} days` : ""}${r.streak > 1 ? ` · ${r.streak}-day streak` : ""}${r.today?.met ? " · applied today" : ""}`;
