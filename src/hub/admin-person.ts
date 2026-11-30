import type { AccessRequest } from "./early-access.ts";
import type { Insights, PersonInsight } from "./admin-page.ts";
import type { SentMessage } from "./admin-messages.ts";
import type { Note, NoteKey } from "./admin-today.ts";
import { ago } from "./admin-today.ts";

/**
 * One person's page on /admin (/admin/people/<id>): where they are in their search, how their
 * numbers compare with the hub's median, what is flagged, their setup as a checklist, a box to
 * write to them (email, or Telegram when linked) starting from a ready-made note, everything sent
 * to them, and a private note. Counts only: nothing here comes from the text of their search.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const DAY = 24 * 3_600_000;

export type Stage = "Setting up" | "Finding roles" | "Applying" | "Interviewing" | "Offer";

/** How far someone has got, from their engine's counts. */
export function stageOf(p: PersonInsight): Stage {
  const s = p.stats;
  if (!p.app?.lastSeen) return "Setting up";
  if (!s || s.roles.total === 0) return "Finding roles";
  if (s.offers > 0) return "Offer";
  if (s.interviewing > 0) return "Interviewing";
  if (s.applied.total > 0) return "Applying";
  return "Finding roles";
}

const STAGES: Stage[] = ["Setting up", "Finding roles", "Applying", "Interviewing", "Offer"];

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fmt = (n: number | null) => (n === null ? "–" : Number.isInteger(n) ? String(n) : n.toFixed(1));

export interface PersonViewInput {
  p: PersonInsight;
  ins: Insights;
  request: AccessRequest | null;
  messages: SentMessage[];
  note: { text: string; updated_at: number } | null;
  notes: Note[];
  picked: NoteKey | null;
  now: number;
  /** How their last days went, in one line (admin-activity.ts). */
  activity?: string;
}

const HEALTH_WORD: Record<PersonInsight["health"], [string, string]> = {
  online: ["Online", "ok"], offline: ["Offline", "idle"], setup: ["App not installed", "warn"], down: ["Engine not answering", "bad"],
};

export function personView(o: PersonViewInput): string {
  const { p, ins, now } = o;
  const s = p.stats;
  const stage = stageOf(p);
  const [hWord, hTone] = HEALTH_WORD[p.health];
  const base = `/admin/people/${encodeURIComponent(p.id)}`;
  const flags = ins.attention.filter((a) => a.person === p.id);
  const failedSteps = o.request?.steps ? (JSON.parse(o.request.steps) as { name: string; ok: boolean; detail: string }[]).filter((x) => !x.ok) : [];

  // ---- Head ----
  const head = `<header class="page-head person-head"><p class="crumb"><a href="/admin/people">People</a> /</p>
<h1>${esc(p.email)}</h1>
<p class="lede"><span class="health"><span class="dot t-${hTone}"></span>${hWord}</span> · <span class="chip stage">${stage}</span> · ${p.lastActive ? `active ${ago(Date.parse(p.lastActive), now)}` : "never active"}${o.request?.decided_at ? ` · day ${Math.floor((now - o.request.decided_at) / DAY) + 1}, joined ${new Date(o.request.decided_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}` : ""}</p>
${o.request?.role ? `<p class="lede-sm">Looking for: ${esc(o.request.role)}</p>` : ""}
${o.activity ? `<p class="lede-sm"><a href="/admin/activity">Activity</a>: ${esc(o.activity)}</p>` : ""}
<div class="row-actions"><a class="btn primary" href="#compose">Write to them</a>${failedSteps.length ? `<form method="post" action="/admin/requests/${o.request!.id}/approve"><input type="hidden" name="next" value="${esc(base)}"><button class="btn">Retry failed setup</button></form>` : ""}${o.request ? `<a class="btn" href="${esc(o.request.linkedin)}" target="_blank" rel="noopener">LinkedIn</a>` : ""}</div></header>`;

  // ---- Where they are ----
  const at = STAGES.indexOf(stage);
  const track = `<ol class="stages" aria-label="Stage">${STAGES.map((st, i) => `<li class="${i < at ? "done" : i === at ? "now" : ""}"${i === at ? ' aria-current="step"' : ""}>${st}</li>`).join("")}</ol>`;

  // ---- Their numbers next to the hub's median ----
  const others = ins.people.filter((x) => x.stats);
  const med = (f: (x: NonNullable<PersonInsight["stats"]>) => number) => median(others.map((x) => f(x.stats!)));
  const cmp = (label: string, mine: number | null, hub: number | null, foot = "", higherIsBetter = true) => {
    const tone = mine === null || hub === null || mine === hub ? "" : (mine > hub) === higherIsBetter ? "up" : "down";
    return `<div class="tile"><div class="tile-label">${esc(label)}</div><div class="tile-value">${fmt(mine)}</div><div class="tile-foot">${hub === null ? "" : `<span class="${tone}">hub median ${fmt(hub)}</span>`}${foot ? ` · ${foot}` : ""}</div></div>`;
  };
  const rate = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
  const numbers = s ? `<section class="tiles tiles-3" aria-label="Their numbers">
${cmp("Roles this week", s.roles.last7d, med((x) => x.roles.last7d), `${s.roles.total} in all`)}
${cmp("Packs built", s.packs.built, med((x) => x.packs.built), s.packs.failed ? `<span class="bad-text">${s.packs.failed} failed</span>` : "")}
${cmp("Applied", s.applied.total, med((x) => x.applied.total), `${s.applied.last7d} this week`)}
${cmp("Outreach replies %", rate(s.outreach.replied, s.outreach.sent), median(others.filter((x) => x.stats!.outreach.sent).map((x) => rate(x.stats!.outreach.replied, x.stats!.outreach.sent)!)), `${s.outreach.sent} sent`)}
${cmp("Overdue actions", s.actions.overdue, med((x) => x.actions.overdue), `${s.actions.open} open`, false)}
${cmp("Desktop jobs failed", s.jobs24h.failed, med((x) => x.jobs24h.failed), `of ${s.jobs24h.done + s.jobs24h.failed} in 24 h`, false)}
</section>` : `<div class="panel pad empty-state">Their engine sent no counts${p.health === "down" ? " because it isn't answering" : ""}.</div>`;

  // ---- Flags ----
  const flagList = `<section><h2>Flagged</h2><div class="panel">${flags.length
    ? `<ul class="queue">${flags.map((a) => `<li class="q-row"><span class="dot t-${a.level === "high" ? "bad" : a.level === "medium" ? "warn" : "idle"}"></span><div class="q-main">${esc(a.text.charAt(0).toUpperCase() + a.text.slice(1))}</div></li>`).join("")}</ul>`
    : `<p class="empty">Nothing flagged. They're on track.</p>`}</div></section>`;

  // ---- Setup checklist ----
  const lc = s?.lifecycle?.reached;
  const checks: [string, boolean, string][] = [
    ["Approved", Boolean(o.request?.status === "approved" && !failedSteps.length), failedSteps.length ? `${failedSteps.map((x) => x.name).join(", ")} failed` : ""],
    ["Installed the desktop app", Boolean(p.app?.lastSeen), p.app?.lastSeen ? `seen ${ago(Date.parse(p.app.lastSeen), now)}` : p.app?.queued ? `${p.app.queued} jobs waiting for it` : ""],
    ["Linked Telegram", p.telegram, p.telegram24h ? `${p.telegram24h} updates in 24 h` : ""],
    ["Found a role", Boolean(s && s.roles.total > 0), s ? `${s.sources.active} sources watched${s.sources.failing ? `, ${s.sources.failing} failing` : ""}` : ""],
    ["Built a pack", Boolean(s && s.packs.built > 0), ""],
    ["Applied", Boolean(s && s.applied.total > 0), ""],
    ["Got an interview", Boolean(s && (s.interviewing > 0 || s.offers > 0 || (lc?.interviewing ?? 0) > 0)), ""],
  ];
  const checklist = `<section><h2>Setup and first steps <span class="muted">${checks.filter((c) => c[1]).length} of ${checks.length}</span></h2><div class="panel"><ul class="checks">${checks.map(([label, ok, sub]) =>
    `<li class="${ok ? "ok" : ""}"><span class="tick" aria-hidden="true">${ok ? "✓" : ""}</span><span>${esc(label)}${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</span></li>`).join("")}</ul></div></section>`;

  // ---- Their pipeline, all time ----
  const pipeline = lc ? (() => {
    const steps: [string, number][] = [["Found", lc.found], ["Fit read", lc.fitRead], ["Pack built", lc.packBuilt], ["Applied", lc.applied], ["Interviewing", lc.interviewing], ["Offer", lc.offer]];
    const top = Math.max(1, lc.found);
    return `<section><h2>Their roles <span class="muted">all time</span></h2><div class="panel pad"><ol class="funnel">${steps.map(([l, n]) =>
      `<li><div class="f-row"><span class="f-label">${l}</span><span class="f-num">${n}</span></div><div class="f-track"><div class="f-bar" style="width:${Math.round((n / top) * 100)}%"></div></div></li>`).join("")}</ol>
<p class="sub note">Ended: ${lc.rejected} rejected · ${lc.dropped} dropped by them · ${lc.skipped} skipped by the automation</p></div></section>`;
  })() : "";

  // ---- Write to them ----
  const picked = o.notes.find((n) => n.key === o.picked) ?? o.notes.find((n) => n.key === "blank")!;
  const compose = `<section id="compose"><h2>Write to them</h2><div class="panel pad compose">
<div class="templates" aria-label="Start from">${o.notes.map((n) => `<a class="chip-link${n.key === picked.key ? " on" : ""}" href="${base}?note=${n.key}#compose"${n.key === picked.key ? ' aria-current="true"' : ""}>${esc(n.label)}</a>`).join("")}</div>
<form method="post" action="${base}/message">
<input type="hidden" name="template" value="${picked.key}">
<fieldset class="channel"><legend class="sr">Send by</legend>
<label><input type="radio" name="channel" value="email" checked> Email to ${esc(p.email)}</label>
<label${p.telegram ? "" : ' class="muted"'}><input type="radio" name="channel" value="telegram"${p.telegram ? "" : " disabled"}> Telegram${p.telegram ? "" : " (not linked)"}</label></fieldset>
<label class="field"><span>Subject <span class="muted">(email only)</span></span><input name="subject" value="${esc(picked.subject)}" maxlength="150"></label>
<label class="field"><span>Message</span><textarea name="body" rows="9" maxlength="4000" required>${esc(picked.body)}</textarea></label>
<div class="row-actions"><button class="btn primary">Send</button><span class="muted">It goes out as written, from the hub's address. Replies come to you.</span></div>
</form></div></section>`;

  // ---- Sent ----
  const sent = `<section><h2>Sent to them <span class="muted">${o.messages.length || "nothing yet"}</span></h2>${o.messages.length ? `<div class="panel"><ul class="queue">${o.messages.map((m) =>
    `<li class="q-row msg"><span class="dot t-${m.ok ? "ok" : "bad"}"></span><div class="q-main"><div class="q-title">${esc(m.channel === "email" ? m.subject : "Telegram message")}</div>
<div class="q-why">${m.channel === "email" ? "Email" : "Telegram"} · ${new Date(m.sent_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}${m.ok ? "" : ` · <span class="bad-text">didn't go out: ${esc(m.error ?? "unknown error")}</span>`}</div>
<details><summary class="muted">Show message</summary><pre class="msg-body">${esc(m.body)}</pre></details></div></li>`).join("")}</ul></div>` : ""}</section>`;

  // ---- Private note ----
  const note = `<section><h2>Your note <span class="muted">only you see this${o.note ? ` · saved ${ago(o.note.updated_at, now)}` : ""}</span></h2><form class="panel pad compose" method="post" action="${base}/note">
<label class="field"><span class="sr">Note</span><textarea name="text" rows="3" maxlength="4000" placeholder="What you know about them, what you promised, what to check next">${esc(o.note?.text ?? "")}</textarea></label>
<div class="row-actions"><button class="btn">Save note</button></div></form></section>`;

  const recent = o.messages.find((m) => m.ok && now - m.sent_at < 3 * DAY);
  return `${head}
${recent ? `<p class="flash soft" role="note">You wrote to them ${ago(recent.sent_at, now)}: ${esc(recent.channel === "email" ? recent.subject : "on Telegram")}.</p>` : ""}
${track}
${numbers}
<div class="grid2">${flagList}${checklist}</div>
${compose}
${sent}
${pipeline}
${note}`;
}
