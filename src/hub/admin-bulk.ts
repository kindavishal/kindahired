import type { AccessRequest } from "./early-access.ts";
import type { PersonInsight } from "./admin-page.ts";
import type { SentMessage } from "./admin-messages.ts";
import type { Links } from "./emails.ts";
import { NUDGE_RULES, fill, templateOf, varsFor, type DueNudge, type NudgeState, type ChallengeVars, type Segment, type Template } from "./admin-nudges.ts";
import { ago } from "./admin-today.ts";

/**
 * The Messages view of /admin (/admin/messages): setup nudges that are due, groups to write to,
 * and everything sent from /admin. Writing to several people (/admin/messages/new) shows each
 * note with its {placeholders}, who gets it, and a preview filled in for each of them; nothing
 * goes out until the operator presses Send.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const DAY = 24 * 3_600_000;
const date = (ms: number) => new Date(ms).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/** At most this many people in one send. */
export const BULK_MAX = 50;

export function messagesView(o: { people: PersonInsight[]; due: DueNudge[]; states: NudgeState[]; segments: Segment[]; sent: SentMessage[]; now: number; auto: boolean }): string {
  const byId = new Map(o.people.map((p) => [p.id, p]));
  const dueGroups = new Map<string, DueNudge[]>();
  for (const d of o.due) dueGroups.set(d.template, [...(dueGroups.get(d.template) ?? []), d]);
  const upcoming = o.states.filter((s) => s.next !== null && s.next > o.now).sort((a, b) => a.next! - b.next!);

  const weekAuto = o.sent.filter((m) => m.auto && m.ok && o.now - m.sent_at < 7 * DAY).length;
  const nudges = `<section><h2>Automatic nudges</h2><div class="panel pad stack">
<form method="post" action="/admin/settings" class="row-actions"><input type="hidden" name="next" value="/admin/messages">
${o.auto
    ? `<span><span class="auto-on">On.</span> Setup and challenge nudges send on their own, checked every 10 minutes between 10:00 and 19:00 India time. ${weekAuto} sent this week.</span><button class="btn sm" name="do" value="pause-nudges">Pause</button>`
    : `<span><b class="bad-text">Paused.</b> Nothing sends on its own until you turn it back on.</span><button class="btn sm primary" name="do" value="resume-nudges">Turn back on</button>`}</form>
${o.due.length
    ? `<p class="lede-sm"><b>${o.due.length} ${o.due.length === 1 ? "nudge is" : "nudges are"} due${o.auto ? " and go out in the next run" : ""}.</b> Each person gets the note for where they are, filled in for them.</p>
<ul class="plain">${[...dueGroups].map(([t, ds]) => `<li><b>${esc(templateOf(t)?.label ?? t)}</b> <span class="muted">· ${ds.map((d) => esc(byId.get(d.person)?.email ?? d.person)).join(", ")}</span></li>`).join("")}</ul>
${o.auto ? "" : `<div class="row-actions"><a class="btn primary" href="/admin/messages/new?nudges=1">Review and send</a></div>`}`
    : `<p class="lede-sm">No nudges due.${upcoming.length ? ` Next: ${esc(upcoming[0].email)} on ${date(upcoming[0].next!)}.` : ""}</p>`}
<details><summary class="muted">How often nudges go out</summary><ul class="plain rules">
<li>App not installed: on day ${NUDGE_RULES.appDays.join(", day ")} after they got in, then they stop.</li>
<li>Telegram not linked: once, ${NUDGE_RULES.telegramDay} days after they got in and only after the app is in.</li>
<li>Never within ${NUDGE_RULES.quietDays} days of anything else you sent them, and never to someone who stopped these emails.</li>
<li>Daily challenge: one reminder after two missed days in a row, at most once a week. Nobody loses a seat on their own; you decide on the Challenge page.</li>
<li>Each nudge says something new, and they stop as soon as the step is done.</li></ul></details>
${o.states.length ? `<div class="tbl"><table class="states"><thead><tr><th>Still setting up</th><th>Step</th><th class="num">Nudges</th><th>Next</th></tr></thead><tbody>${o.states.map((s) =>
    `<tr><td><a class="who" href="/admin/people/${encodeURIComponent(s.person)}">${esc(s.email)}</a></td><td>${s.step === "app" ? "Install the app" : "Link Telegram"}</td><td class="num">${s.sent} of ${s.max}</td>
<td>${s.blocked ? `<span class="muted">none, ${esc(s.blocked)}</span>` : s.next! <= o.now ? `<b>due now</b>` : date(s.next!)}</td></tr>`).join("")}</tbody></table></div>` : ""}
</div></section>`;

  const groups = `<section><h2>Write to a group</h2><div class="templates">${o.segments.map((g) => g.ids.length
    ? `<a class="chip-link" href="/admin/messages/new?segment=${g.key}">${esc(g.label)} <span class="muted">${g.ids.length}</span></a>`
    : `<span class="chip-link off">${esc(g.label)} <span class="muted">0</span></span>`).join("")}</div>
<p class="sub note">Or tick people on the <a href="/admin/people">People</a> page and choose Write to selected.</p></section>`;

  const log = `<section><h2>Sent <span class="muted">${o.sent.length ? `last ${Math.min(o.sent.length, 100)}` : "nothing yet"}</span></h2>${o.sent.length ? `<div class="panel"><ul class="queue">${o.sent.slice(0, 100).map((m) => {
    const p = byId.get(m.person);
    return `<li class="q-row"><span class="dot t-${m.ok ? "ok" : "bad"}"></span><div class="q-main"><div class="q-title">${esc(m.channel === "email" ? m.subject : "Telegram message")}</div>
<div class="q-why"><a href="/admin/people/${encodeURIComponent(m.person)}">${esc(p?.email ?? m.person)}</a> · ${m.channel === "email" ? "Email" : "Telegram"}${m.template ? ` · ${esc(templateOf(m.template)?.label ?? m.template)}` : ""}${m.auto ? " · sent automatically" : ""} · ${ago(m.sent_at, o.now)}${m.ok ? "" : ` · <span class="bad-text">didn't go out: ${esc(m.error ?? "unknown")}</span>`}</div></div></li>`;
  }).join("")}</ul></div>` : ""}</section>`;

  return `<header class="page-head"><h1>Messages</h1><p class="lede">${o.auto ? "Nudges go out on their own. Write to anyone, any time." : "Automatic nudges are paused."}</p></header>
${nudges}
${groups}
${log}`;
}

export interface ComposeGroup { template: Template; ids: string[] }

/** Why someone is left out of a send, or null when they get it. */
export type SkipReason = "stopped" | "recent" | null;

export function skipReason(p: PersonInsight, o: { stopped: Set<string>; lastSent: Map<string, SentMessage>; now: number }): SkipReason {
  if (o.stopped.has(p.email.toLowerCase())) return "stopped";
  const last = o.lastSent.get(p.id);
  if (last && o.now - last.sent_at < NUDGE_RULES.quietDays * DAY) return "recent";
  return null;
}

export function composeView(o: { title: string; groups: ComposeGroup[]; people: PersonInsight[]; requests: AccessRequest[]; stopped: Set<string>; lastSent: Map<string, SentMessage>; links: Links; now: number; chVars?: Map<string, ChallengeVars> }): string {
  const byId = new Map(o.people.map((p) => [p.id, p]));
  const requestOf = (p: PersonInsight) => o.requests.find((r) => r.person === p.id) ?? o.requests.find((r) => r.status === "approved" && r.email.toLowerCase() === p.email.toLowerCase()) ?? null;
  let total = 0;
  const blocks = o.groups.map((g, i) => {
    const rows = g.ids.map((id) => byId.get(id)).filter((p): p is PersonInsight => Boolean(p)).map((p) => {
      const skip = skipReason(p, o);
      if (!skip) total++;
      const vars = varsFor(p, requestOf(p), o.links, o.now, process.env, o.chVars?.get(p.id));
      const last = o.lastSent.get(p.id);
      return `<li class="recipient${skip ? " skipped" : ""}"><label><input type="checkbox" name="to_${i}" value="${esc(p.id)}"${skip === "stopped" ? " disabled" : skip ? "" : " checked"}> ${esc(p.email)}</label>
${skip === "stopped" ? `<span class="muted">stopped these emails</span>` : skip === "recent" ? `<span class="warn-text">you wrote to them ${ago(last!.sent_at, o.now)}</span>` : ""}
<details><summary class="muted">Preview</summary><div class="preview"><b>${esc(fill(g.template.subject, vars))}</b><pre class="msg-body">${esc(fill(g.template.body, vars))}</pre></div></details></li>`;
    }).join("");
    return `<fieldset class="panel pad compose group"><legend><b>${esc(g.template.label)}</b> <span class="muted">${g.ids.length} ${g.ids.length === 1 ? "person" : "people"}</span></legend>
<input type="hidden" name="template_${i}" value="${esc(g.template.key)}">
<label class="field"><span>Subject</span><input name="subject_${i}" value="${esc(g.template.subject)}" maxlength="150" required></label>
<label class="field"><span>Message</span><textarea name="body_${i}" rows="9" maxlength="4000" required>${esc(g.template.body)}</textarea></label>
<p class="sub">Words in {braces} are filled in for each person: {email}, {joined}, {target_roles}, {met}, {of}, {streak}, {offline_days}, {jobs_waiting}, {overdue}, {site}, {signoff}.</p>
<ul class="recipients">${rows}</ul></fieldset>`;
  }).join("");
  return `<header class="page-head"><p class="crumb"><a href="/admin/messages">Messages</a> /</p><h1>${esc(o.title)}</h1>
<p class="lede">Each person gets their own email, filled in for them, with a link to stop emails like this. Replies come to you.</p></header>
<form method="post" action="/admin/messages/send" class="stack">
<input type="hidden" name="groups" value="${o.groups.length}">
${blocks}
<div class="panel pad row-actions send-bar"><button class="btn primary">Send</button><span class="muted">${total} ${total === 1 ? "person is" : "people are"} ticked. People you wrote to in the last ${NUDGE_RULES.quietDays} days start unticked; tick them to include them. At most ${BULK_MAX} at a time.</span></div>
</form>`;
}
