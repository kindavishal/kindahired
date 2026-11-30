import type { AccessRequest } from "./early-access.ts";
import type { PersonInsight } from "./admin-page.ts";
import type { AdminSettings } from "./admin-settings.ts";
import type { SentMessage } from "./admin-messages.ts";
import type { DueNudge } from "./admin-nudges.ts";

/**
 * The daily challenge that comes with a free seat: use kindahired and apply to at least
 * `challengeTarget` roles every day. Each person's challenge starts the day after they got in,
 * or on the challenge's start date if that's later. From their engine's daily counts:
 *   on track        did it on 5 or more of the last 7 days (70% while they've had fewer)
 *   slipping        2 to 4 of 7
 *   not keeping up  1 or none of 7, judged once they've had 3 days
 * Today is still in progress, so it only ever counts in their favour.
 *
 * Two days missed in a row sends one friendly reminder on its own (at most once a week). Nobody
 * loses a seat automatically: people not keeping up show on Today for the operator to decide.
 */

const DAY = 24 * 3_600_000;
export type ChallengeStatus = "on-track" | "slipping" | "not-keeping-up" | "just-started" | "setting-up" | "no-data" | "off";

export interface ChallengeDay { date: string; applied: number; uses: number; met: boolean; counts: boolean }
export interface ChallengeRow {
  person: string; email: string;
  /** Days since they got access, counting the first day as day 1. */
  day: number | null;
  start: string | null;
  days: ChallengeDay[];
  streak: number; met: number; of: number;
  status: ChallengeStatus;
  /** Missed the last two days that counted. */
  lapse: boolean;
  today: ChallengeDay | null;
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const STATUS_LABEL: Record<ChallengeStatus, string> = {
  "on-track": "On track", slipping: "Slipping", "not-keeping-up": "Not keeping up", "just-started": "Just started",
  "setting-up": "Still setting up", "no-data": "No counts yet", off: "–",
};

export const requestFor = (p: PersonInsight, requests: AccessRequest[]) =>
  requests.find((r) => r.person === p.id) ?? requests.find((r) => r.status === "approved" && r.email.toLowerCase() === p.email.toLowerCase()) ?? null;

export function challengeRows(o: { people: PersonInsight[]; requests: AccessRequest[]; settings: AdminSettings; now: number }): ChallengeRow[] {
  const todayIso = iso(o.now);
  return o.people.map((p): ChallengeRow => {
    const req = requestFor(p, o.requests);
    const day = req?.decided_at ? Math.floor((o.now - req.decided_at) / DAY) + 1 : null;
    const own = req?.decided_at ? iso(req.decided_at + DAY) : null;
    const start = o.settings.challengeStart ? (own && own > o.settings.challengeStart ? own : o.settings.challengeStart) : null;
    const daily = p.stats?.daily ?? null;
    const days: ChallengeDay[] = (daily ?? []).map((d) => ({ ...d, met: d.applied >= o.settings.challengeTarget, counts: Boolean(start && d.date >= start && d.date <= todayIso) }));
    const today = days.find((d) => d.date === todayIso) ?? null;
    // The last 7 days: today counts once it's done; until then, the 7 days before it.
    const todayDone = Boolean(today?.counts && today.met);
    const done = days.filter((d) => d.counts && d.date < todayIso).slice(todayDone ? -6 : -7);
    const met = done.filter((d) => d.met).length + (todayDone ? 1 : 0);
    const of = done.length + (todayDone ? 1 : 0);
    let streak = today?.met && today.counts ? 1 : 0;
    for (const d of [...days].reverse()) {
      if (d.date >= todayIso) continue;
      if (!d.counts || !d.met) break;
      streak++;
    }
    const lastTwo = done.slice(-2);
    const status: ChallengeStatus = !start ? "off"
      : !p.app?.lastSeen ? "setting-up"
      : !daily ? "no-data"
      : done.length < 3 ? "just-started"
      : met / of >= 0.7 ? "on-track" : met >= 2 || met / of >= 0.3 ? "slipping" : "not-keeping-up";
    return {
      person: p.id, email: p.email, day, start, days, streak, met, of, status, today,
      lapse: status !== "setting-up" && status !== "no-data" && lastTwo.length === 2 && lastTwo.every((d) => !d.met) && !today?.met,
    };
  });
}

/** One reminder when someone misses two days in a row; not again within a week. */
export function challengeNudges(o: { rows: ChallengeRow[]; people: PersonInsight[]; sent: SentMessage[]; stopped: Set<string>; now: number; quietDays: number }): DueNudge[] {
  const due: DueNudge[] = [];
  for (const r of o.rows) {
    const p = o.people.find((x) => x.id === r.person);
    if (!p || !r.lapse || p.health === "down" || o.stopped.has(p.email.toLowerCase())) continue;
    const mine = o.sent.filter((m) => m.person === r.person && m.ok);
    if (mine.some((m) => m.template === "challenge-missed" && o.now - m.sent_at < 7 * DAY)) continue;
    if (mine.some((m) => o.now - m.sent_at < o.quietDays * DAY)) continue;
    due.push({ person: r.person, template: "challenge-missed", why: `missed the last 2 days of the challenge` });
  }
  return due;
}

// ---------- Rendering ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TONE: Record<ChallengeStatus, string> = { "on-track": "ok", slipping: "warn", "not-keeping-up": "bad", "just-started": "idle", "setting-up": "idle", "no-data": "idle", off: "idle" };
const ORDER: ChallengeStatus[] = ["not-keeping-up", "slipping", "just-started", "on-track", "no-data", "setting-up", "off"];

function strip(days: ChallengeDay[], target: number): string {
  return `<span class="strip" role="img" aria-label="${days.filter((d) => d.met).length} of ${days.length} days with ${target}+ applications">${days.map((d) => {
    const cls = d.met ? "met" : d.applied || d.uses ? "used" : "none";
    return `<i class="${cls}${d.counts ? "" : " pre"}" title="${d.date}: ${d.applied} applied, used ${d.uses} times"></i>`;
  }).join("")}</span>`;
}

export function challengeView(o: { rows: ChallengeRow[]; settings: AdminSettings; now: number }): string {
  const { settings: st } = o;
  const running = Boolean(st.challengeStart);
  const count = (s: ChallengeStatus) => o.rows.filter((r) => r.status === s).length;
  const inIt = o.rows.filter((r) => !["off", "setting-up", "no-data"].includes(r.status));
  const doneToday = inIt.filter((r) => r.today?.met).length;
  const target = `${st.challengeTarget} ${st.challengeTarget === 1 ? "role" : "roles"}`;
  const challengeDay = running ? Math.floor((o.now - Date.parse(`${st.challengeStart}T00:00:00Z`)) / DAY) + 1 : 0;

  const settingsForm = running
    ? `<form method="post" action="/admin/settings" class="panel pad row-actions settings">
<input type="hidden" name="next" value="/admin/challenge">
<span>Day ${challengeDay} of the challenge, started ${new Date(`${st.challengeStart}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}.</span>
<label>Daily target <input type="number" name="challengeTarget" min="1" max="20" value="${st.challengeTarget}"> applications</label>
<button class="btn sm" name="do" value="save">Save</button><button class="btn sm" name="do" value="stop-challenge">Stop the challenge</button>
<a class="btn sm" href="/admin/messages/new?segment=everyone&note=challenge-intro">Tell everyone about it</a></form>`
    : `<form method="post" action="/admin/settings" class="panel pad stack settings">
<input type="hidden" name="next" value="/admin/challenge">
<p class="lede-sm"><b>The challenge isn't running yet.</b> In return for a free seat, each person uses kindahired and applies to a few roles every day. Their days below show what they've done already.</p>
<div class="row-actions"><label>Start on <input type="date" name="challengeStart" value="${new Date(o.now + 5.5 * 3_600_000).toISOString().slice(0, 10)}"></label>
<label>Daily target <input type="number" name="challengeTarget" min="1" max="20" value="${st.challengeTarget}"> applications</label>
<button class="btn primary sm" name="do" value="start-challenge">Start the challenge</button></div>
<p class="sub">Starting it doesn't email anyone. Use Tell everyone about it afterwards if you want to announce it.</p></form>`;

  const tiles = running ? `<section class="tiles" aria-label="Challenge at a glance">
<div class="tile"><div class="tile-label">Applied today</div><div class="tile-value">${doneToday}</div><div class="tile-foot">of ${inIt.length} in the challenge · target ${target}</div></div>
<a class="tile link" href="#people"><div class="tile-label">On track</div><div class="tile-value">${count("on-track")}</div><div class="tile-foot">5 or more of the last 7 days</div></a>
<a class="tile link${count("slipping") ? " warn" : ""}" href="#people"><div class="tile-label">Slipping</div><div class="tile-value">${count("slipping")}</div><div class="tile-foot">2 to 4 of 7 · they get a reminder after 2 missed days</div></a>
<a class="tile link${count("not-keeping-up") ? " alert" : ""}" href="/admin/messages/new?segment=not-keeping-up"><div class="tile-label">Not keeping up</div><div class="tile-value">${count("not-keeping-up")}</div><div class="tile-foot">1 or none of 7 · write to them</div></a>
</section>` : "";

  const rows = [...o.rows].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.met - b.met);
  const table = `<section id="people"><h2>Everyone, last 14 days <span class="muted">dark: ${target} or more applied · light: used it, no application · blank: nothing</span></h2><div class="panel"><table class="challenge"><thead><tr>
<th>Who</th><th class="num">Day</th><th>Last 14 days</th><th class="num">Streak</th><th class="num">Last 7</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((r) => {
    const write = r.status === "not-keeping-up" ? "challenge-seat" : r.status === "slipping" ? "challenge-missed" : r.status === "on-track" && r.streak >= 7 ? "challenge-cheer" : null;
    return `<tr><td><a class="who" href="/admin/people/${encodeURIComponent(r.person)}">${esc(r.email)}</a></td>
<td class="num">${r.day ?? "–"}</td><td>${r.days.length ? strip(r.days, st.challengeTarget) : `<span class="muted">no counts yet</span>`}</td>
<td class="num">${running && r.days.length ? r.streak : "–"}</td><td class="num">${running && r.of ? `${r.met}/${r.of}` : "–"}</td>
<td class="nowrap"><span class="dot t-${TONE[r.status]}"></span>${STATUS_LABEL[r.status]}</td>
<td>${write ? `<a class="btn sm" href="/admin/people/${encodeURIComponent(r.person)}?note=${write}#compose">Write</a>` : ""}</td></tr>`;
  }).join("")}</tbody></table></div>
<p class="sub note">Days are counted from each engine's own records, in UTC. An engine that hasn't been updated sends no daily counts.</p></section>`;

  return `<header class="page-head"><h1>Challenge</h1><p class="lede">${running ? `${doneToday} of ${inIt.length} people have applied to ${target} today.` : "A daily habit in return for a free seat."}</p></header>
${settingsForm}
${tiles}
${table}`;
}

/** For the person page and Today: a one-line summary. */
export const challengeLine = (r: ChallengeRow | undefined) =>
  !r || r.status === "off" ? "" : `${STATUS_LABEL[r.status]}${r.of ? ` · ${r.met} of the last ${r.of} days` : ""}${r.streak > 1 ? ` · ${r.streak}-day streak` : ""}${r.today?.met ? " · done today" : ""}`;
