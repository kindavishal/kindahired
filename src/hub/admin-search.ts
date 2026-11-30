import type { AccessRequest } from "./early-access.ts";
import type { Insights, PersonInsight } from "./admin-page.ts";
import type { ChallengeRow } from "./admin-challenge.ts";
import type { SentMessage } from "./admin-messages.ts";
import type { AdminSettings } from "./admin-settings.ts";
import { STATUS_LABEL } from "./admin-challenge.ts";
import { stageOf } from "./admin-person.ts";

/**
 * One search for /admin, like ⌘K in the dashboard: type a name or email to open a person, a page
 * or an action to go there, or ask a question in plain words ("who hasn't installed the app?",
 * "who applied today", "how many interviews") and get the answer from the live numbers, with the
 * people it's about and the button to act on them. Used by the ⌘K dialog (JSON) and by
 * /admin/search, which works without JavaScript.
 */

export interface Hit {
  group: "People" | "Requests" | "Do" | "Go to";
  label: string;
  sub?: string;
  href?: string;
  post?: { action: string; fields: Record<string, string> };
}

export interface Answer {
  title: string;
  /** One or two sentences with the numbers behind it. */
  text?: string;
  people?: { id: string; email: string; sub: string }[];
  action?: { label: string; href: string };
  /** Set when a free model wrote it (admin-ask.ts) rather than the hub's own rules. */
  ai?: { model: string };
}

export interface SearchContext {
  ins: Insights;
  requests: AccessRequest[];
  challenge: ChallengeRow[];
  sent: SentMessage[];
  settings: AdminSettings;
  seatsLeft: number | null;
  now: number;
}

const DAY = 24 * 3_600_000;
const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
const has = (q: string, ...words: (string | RegExp)[]) => words.some((w) => (typeof w === "string" ? q.includes(w) : w.test(q)));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const PAGES: { label: string; href: string; words: string }[] = [
  { label: "Today", href: "/admin", words: "today home queue next do now attention" },
  { label: "People", href: "/admin/people", words: "people users everyone directory all" },
  { label: "Access", href: "/admin/access", words: "access requests waitlist waiting room seats approve decline early" },
  { label: "Messages", href: "/admin/messages", words: "messages emails nudges sent log automatic" },
  { label: "Challenge", href: "/admin/challenge", words: "challenge daily streak habit apply every day leaderboard" },
  { label: "Insights", href: "/admin/insights", words: "insights stats numbers funnel lifecycle usage features signups charts" },
  { label: "Write to everyone", href: "/admin/messages/new?segment=everyone", words: "write email everyone all announce message broadcast" },
  { label: "Numbers as JSON", href: "/admin/insights.json", words: "json export api data raw" },
];

function personSub(p: PersonInsight, ch: ChallengeRow | undefined): string {
  const bits: string[] = [stageOf(p)];
  if (ch?.day) bits.push(`day ${ch.day}`);
  if (ch && ch.status !== "off" && ch.status !== "setting-up") bits.push(`challenge: ${STATUS_LABEL[ch.status].toLowerCase()}${ch.of ? ` ${ch.met}/${ch.of}` : ""}`);
  if (p.health === "down") bits.push("engine not answering");
  else if (p.health === "setup") bits.push("app not installed");
  else if (p.health === "offline") bits.push("offline");
  return bits.join(" · ");
}

/** Answers a question about the hub from its numbers, or null when it isn't one we understand. */
export function answer(qRaw: string, c: SearchContext): Answer | null {
  const q = norm(qRaw);
  if (q.length < 3) return null;
  const { ins, now } = c;
  const t = ins.totals;
  const chOf = new Map(c.challenge.map((r) => [r.person, r]));
  const list = (ps: PersonInsight[], sub?: (p: PersonInsight) => string) =>
    ps.map((p) => ({ id: p.id, email: p.email, sub: sub ? sub(p) : personSub(p, chOf.get(p.id)) }));
  const withIssue = (issue: string) => ins.people.filter((p) => ins.attention.some((a) => a.person === p.id && a.issue === issue));
  const daysSince = (iso: string | null) => (iso ? (now - Date.parse(iso)) / DAY : Infinity);
  const nDays = Number(/(\d+)\s*days?/.exec(q)?.[1] ?? NaN);
  const running = Boolean(c.settings.challengeStart);
  const challengeOff: Answer = { title: "The challenge isn't running", text: "Start it on the Challenge page to track who applies every day.", action: { label: "Open Challenge", href: "/admin/challenge" } };

  // ---- Setup ----
  if (has(q, "install", "no app", "without the app", "setup", "set up", "onboard")) {
    const ps = ins.people.filter((p) => !p.app?.lastSeen);
    return { title: `${plural(ps.length, "person hasn't", "people haven't")} installed the app`, text: ps.length ? "Their setup nudges go out on their own; you can also write to them now." : "Everyone on the hub has the app.", people: list(ps), action: ps.length ? { label: "Write to them", href: "/admin/messages/new?segment=no-app" } : undefined };
  }
  if (has(q, "telegram")) {
    const ps = ins.people.filter((p) => !p.telegram);
    return { title: `${plural(ps.length, "person hasn't", "people haven't")} linked Telegram`, people: list(ps), action: ps.length ? { label: "Write to them", href: "/admin/messages/new?segment=no-telegram" } : undefined };
  }
  if (has(q, "offline", "computer off", "not online")) {
    const ps = withIssue("offline");
    return { title: `${plural(ps.length, "person has", "people have")} been offline over a day`, people: list(ps, (p) => `last seen ${Math.round(daysSince(p.app?.lastSeen ?? null))} days ago${p.app?.queued ? ` · ${p.app.queued} jobs waiting` : ""}`), action: ps.length ? { label: "Write to them", href: "/admin/messages/new?segment=offline" } : undefined };
  }
  if (has(q, "online now", "who is online", "whos online")) {
    const ps = ins.people.filter((p) => p.health === "online");
    return { title: `${plural(ps.length, "person is", "people are")} online now`, people: list(ps) };
  }
  if (has(q, "engine", "down", "broken", "failing", "errors", "failed")) {
    const ps = ins.people.filter((p) => p.health === "down" || ins.attention.some((a) => a.person === p.id && ["jobs-failing", "packs-failed", "sources-failing"].includes(a.issue)));
    return { title: `${plural(ps.length, "person has", "people have")} something failing`, text: `${t.jobsFailed24h} of ${t.jobsDone24h + t.jobsFailed24h} desktop jobs failed in the last day.`, people: list(ps, (p) => ins.attention.filter((a) => a.person === p.id && a.level !== "low").map((a) => a.text).join("; ") || personSub(p, chOf.get(p.id))) };
  }

  // ---- The challenge ----
  if (has(q, /(not|isnt|arent|who aint) keeping up/, "slack", "lazy", "behind", "falling", "not serious", "unserious", "kick", "remove", "revoke")) {
    if (!running) return challengeOff;
    const rs = c.challenge.filter((r) => r.status === "not-keeping-up");
    return { title: `${plural(rs.length, "person isn't", "people aren't")} keeping up with the challenge`, text: `1 or none of the last 7 days at ${c.settings.challengeTarget}+ applications. Nobody loses a seat on their own; write to them first.`, people: rs.map((r) => ({ id: r.person, email: r.email, sub: `${r.met} of the last ${r.of} days${r.day ? ` · day ${r.day}` : ""}` })), action: rs.length ? { label: "Write to them about their seat", href: "/admin/messages/new?segment=not-keeping-up" } : undefined };
  }
  if (has(q, "slipping")) {
    if (!running) return challengeOff;
    const rs = c.challenge.filter((r) => r.status === "slipping");
    return { title: `${plural(rs.length, "person is", "people are")} slipping`, people: rs.map((r) => ({ id: r.person, email: r.email, sub: `${r.met} of the last ${r.of} days` })) };
  }
  if (has(q, "streak", "on track", "best", "top", "serious", "leader", "most consistent", "consistent")) {
    if (!running) return challengeOff;
    const rs = c.challenge.filter((r) => r.status === "on-track" || r.streak > 0).sort((a, b) => b.streak - a.streak || b.met - a.met).slice(0, 10);
    return { title: rs.length ? `Most consistent: ${rs[0].email}` : "Nobody is on a streak yet", text: `${c.challenge.filter((r) => r.status === "on-track").length} on track with the challenge.`, people: rs.map((r) => ({ id: r.person, email: r.email, sub: `${r.streak}-day streak · ${r.met} of the last ${r.of} days` })) };
  }
  if (has(q, "today") && has(q, "appl")) {
    const rs = c.challenge.filter((r) => (r.today?.applied ?? 0) > 0).sort((a, b) => (b.today?.applied ?? 0) - (a.today?.applied ?? 0));
    const missing = c.challenge.filter((r) => r.status !== "off" && r.status !== "setting-up" && r.status !== "no-data" && !(r.today?.applied));
    return { title: `${plural(rs.length, "person has", "people have")} applied today`, text: running ? `${missing.length} in the challenge haven't yet.` : undefined, people: rs.map((r) => ({ id: r.person, email: r.email, sub: `${r.today!.applied} applied today${r.streak > 1 ? ` · ${r.streak}-day streak` : ""}` })) };
  }

  // ---- Outcomes ----
  if (has(q, "offer")) {
    const ps = ins.people.filter((p) => (p.stats?.offers ?? 0) > 0);
    return { title: `${plural(t.offers, "offer", "offers")} across ${plural(ps.length, "person", "people")}`, people: list(ps, (p) => `${p.stats!.offers} offer${p.stats!.offers === 1 ? "" : "s"}`) };
  }
  if (has(q, "interview")) {
    const ps = ins.people.filter((p) => (p.stats?.interviewing ?? 0) > 0);
    return { title: `${plural(t.interviewing, "interview", "interviews")} going, across ${plural(ps.length, "person", "people")}`, people: list(ps, (p) => `${p.stats!.interviewing} interviewing · ${p.stats!.applied.total} applied`), action: ps.length ? { label: "Wish them luck", href: "/admin/messages/new?segment=interviewing" } : undefined };
  }
  if (has(q, "most appl", "applied the most", "top appl", "applications", "applied")) {
    const ps = ins.people.filter((p) => p.stats).sort((a, b) => b.stats!.applied.last7d - a.stats!.applied.last7d || b.stats!.applied.total - a.stats!.applied.total).slice(0, 10);
    return { title: `${plural(t.appliedThisWeek, "application", "applications")} this week`, text: ps[0] ? `Most this week: ${ps[0].email} with ${ps[0].stats!.applied.last7d}.` : undefined, people: list(ps, (p) => `${p.stats!.applied.last7d} this week · ${p.stats!.applied.total} in all`) };
  }
  if (has(q, "reply rate", "outreach", "replies")) {
    return { title: t.outreachSent ? `${Math.round((t.outreachReplied / t.outreachSent) * 100)}% of outreach got a reply` : "No outreach sent yet", text: `${t.outreachReplied} replies to ${t.outreachSent} notes, everyone together.` };
  }
  if (has(q, "roles found", "new roles", "no roles", "roles")) {
    const none = withIssue("no-roles");
    return { title: `${plural(t.rolesThisWeek, "role", "roles")} found this week`, text: none.length ? `${plural(none.length, "person found", "people found")} none.` : undefined, people: list(none, () => "no new roles this week") };
  }

  // ---- Activity and joining ----
  if (has(q, "inactive", "not active", "not used", "havent used", "hasnt used", "quiet", "ghost", "disappeared", /no activity/)) {
    const days = Number.isFinite(nDays) ? nDays : 3;
    const ps = ins.people.filter((p) => daysSince(p.lastActive) >= days).sort((a, b) => daysSince(b.lastActive) - daysSince(a.lastActive));
    return { title: `${plural(ps.length, "person hasn't", "people haven't")} done anything in ${days}+ days`, people: list(ps, (p) => (p.lastActive ? `last active ${Math.round(daysSince(p.lastActive))} days ago` : "never active")), action: ps.length ? { label: "Write to them", href: `/admin/messages/new?${ps.map((p) => `ids=${encodeURIComponent(p.id)}`).join("&")}&note=blank` } : undefined };
  }
  if (has(q, "joined", "new people", "newest", "recent", "this week", "signed up")) {
    const days = Number.isFinite(nDays) ? nDays : 7;
    const rs = c.challenge.filter((r) => r.day !== null && r.day <= days).sort((a, b) => a.day! - b.day!);
    const byId = new Map(ins.people.map((p) => [p.id, p]));
    return { title: `${plural(rs.length, "person", "people")} got in during the last ${days} days`, people: rs.map((r) => ({ id: r.person, email: r.email, sub: personSub(byId.get(r.person)!, r) })) };
  }
  if (has(q, "pending", "waiting", "request", "waitlist")) {
    const pending = c.requests.filter((r) => r.status === "pending");
    const room = c.requests.filter((r) => r.status === "declined");
    return { title: `${plural(pending.length, "request is", "requests are")} waiting for you`, text: `${room.length} more waiting for room${c.seatsLeft === null ? "" : `, ${plural(c.seatsLeft, "seat", "seats")} free`}.`, action: { label: "Open Access", href: "/admin/access" } };
  }
  if (has(q, "seat", "capacity", "room")) {
    return { title: c.seatsLeft === null ? "Seats aren't limited on this hub" : `${plural(c.seatsLeft, "seat is", "seats are")} free`, text: `${plural(t.people, "person is", "people are")} on the hub; ${t.waitingForRoom} waiting for room.`, action: { label: "Open Access", href: "/admin/access" } };
  }
  if (has(q, "nudge", "emails sent", "messages sent", "sent")) {
    const week = c.sent.filter((m) => m.ok && now - m.sent_at < 7 * DAY);
    return { title: `${plural(week.length, "message", "messages")} sent this week`, text: `${week.filter((m) => m.auto).length} automatic, ${week.filter((m) => !m.auto).length} written by you. Automatic nudges are ${c.settings.autoNudges ? "on" : "paused"}.`, action: { label: "Open Messages", href: "/admin/messages" } };
  }
  if (has(q, "how many", "count", "total", "people", "users", "how is it going", "hows it going", "going", "overview", "summary")) {
    return { title: `${plural(t.people, "person is", "people are")} on the hub`, text: `${t.activeThisWeek} active this week, ${t.onlineNow} online now. This week: ${t.rolesThisWeek} roles found, ${t.appliedThisWeek} applications, ${t.interviewing} interviewing, ${t.offers} offers.`, action: { label: "Open Insights", href: "/admin/insights" } };
  }
  return null;
}

/** Words that say nothing about what to find. */
const STOP = new Set("who whos what whats how hows the is isnt are arent to of in on has hasnt have havent me my show list find all any with for and or a an do does did been be it its this that there which when".split(" "));

export const EXAMPLES = ["who hasn't installed the app?", "who applied today", "who isn't keeping up", "longest streaks", "who's been inactive 5 days", "how many interviews", "who joined this week", "how's it going"];

export function adminSearch(qRaw: string, c: SearchContext): { answer: Answer | null; hits: Hit[] } {
  const q = norm(qRaw);
  const hits: Hit[] = [];
  if (!q) return { answer: null, hits: PAGES.slice(0, 6).map((p) => ({ group: "Go to", label: p.label, href: p.href })) };
  const words = q.split(" ").filter((w) => w.length > 1 && !STOP.has(w));
  const chOf = new Map(c.challenge.map((r) => [r.person, r]));

  for (const p of c.ins.people) {
    const hay = `${p.email} ${p.id}`.toLowerCase();
    if (hay.includes(q) || (words.length && words.every((w) => hay.includes(w)))) {
      hits.push({ group: "People", label: p.email, sub: personSub(p, chOf.get(p.id)), href: `/admin/people/${encodeURIComponent(p.id)}` });
    }
  }
  for (const r of c.requests.filter((r) => r.status !== "approved" && r.email.toLowerCase().includes(q))) {
    hits.push({ group: "Requests", label: r.email, sub: r.status === "pending" ? "waiting for a decision" : "waiting for room", href: r.status === "pending" ? "/admin/access" : "/admin/access#room" });
  }

  const doAll: Hit[] = [
    c.settings.autoNudges
      ? { group: "Do", label: "Pause automatic nudges", sub: "nothing sends on its own until you turn them back on", post: { action: "/admin/settings", fields: { do: "pause-nudges", next: "/admin/messages" } } }
      : { group: "Do", label: "Turn automatic nudges back on", post: { action: "/admin/settings", fields: { do: "resume-nudges", next: "/admin/messages" } } },
    c.settings.challengeStart
      ? { group: "Do", label: "Tell everyone about the challenge", href: "/admin/messages/new?segment=everyone&note=challenge-intro" }
      : { group: "Do", label: "Start the daily challenge", href: "/admin/challenge" },
    { group: "Do", label: "Write to people who haven't installed the app", href: "/admin/messages/new?segment=no-app" },
    { group: "Do", label: "Write to people not keeping up", href: "/admin/messages/new?segment=not-keeping-up" },
    { group: "Do", label: "Write to everyone", href: "/admin/messages/new?segment=everyone" },
  ];
  for (const h of doAll) if (words.some((w) => h.label.toLowerCase().includes(w))) hits.push(h);
  for (const p of PAGES) if (words.some((w) => p.label.toLowerCase().includes(w) || p.words.split(" ").some((x) => x.startsWith(w)))) hits.push({ group: "Go to", label: p.label, href: p.href });

  return { answer: answer(qRaw, c), hits: hits.slice(0, 30) };
}

// ---------- Rendering ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function hitHtml(h: Hit): string {
  const inner = `<span class="hit-label">${esc(h.label)}</span>${h.sub ? `<span class="hit-sub">${esc(h.sub)}</span>` : ""}`;
  return h.post
    ? `<li><form method="post" action="${esc(h.post.action)}">${Object.entries(h.post.fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("")}<button class="hit">${inner}</button></form></li>`
    : `<li><a class="hit" href="${esc(h.href ?? "#")}">${inner}</a></li>`;
}

/** Worth sending to a model: a few words, or a question mark. */
export const looksLikeQuestion = (q: string) => /\?\s*$/.test(q) || norm(q).split(" ").length >= 3;

export function askAiHtml(q: string, available: boolean): string {
  return available
    ? `<section class="hit-group"><h3>Ask AI</h3><ul class="hits"><li><a class="hit ask-ai" href="/admin/search?q=${encodeURIComponent(q)}&amp;ai=1" data-ask="${esc(q)}"><span class="hit-label">Ask: “${esc(q)}”</span><span class="hit-sub">A free model answers from the hub's numbers. Nobody's name or email is sent.</span></a></li></ul></section>`
    : `<p class="sub">To ask anything else, add a free OpenRouter or Gemini key to the hub.</p>`;
}

export function answerHtml(a: Answer): string {
  return `<section class="answer panel pad">${a.ai ? `<p class="ai-badge">AI answer · ${esc(a.ai.model)} · check before acting on it</p>` : ""}<p class="answer-title">${esc(a.title)}</p>${a.text ? `<p class="answer-text">${esc(a.text)}</p>` : ""}
${a.people?.length ? `<ul class="hits">${a.people.slice(0, 25).map((p) => hitHtml({ group: "People", label: p.email, sub: p.sub, href: `/admin/people/${encodeURIComponent(p.id)}` })).join("")}${a.people.length > 25 ? `<li class="muted">and ${a.people.length - 25} more</li>` : ""}</ul>` : ""}
${a.action ? `<a class="btn primary sm" href="${esc(a.action.href)}">${esc(a.action.label)}</a>` : ""}</section>`;
}

export function resultsHtml(r: { answer: Answer | null; hits: Hit[] }, q: string, ai: { available: boolean } | null = null): string {
  const groups = ["People", "Requests", "Do", "Go to"] as const;
  const body = groups.map((g) => {
    const hs = r.hits.filter((h) => h.group === g);
    return hs.length ? `<section class="hit-group"><h3>${g}</h3><ul class="hits">${hs.map(hitHtml).join("")}</ul></section>` : "";
  }).join("");
  const ask = !r.answer && ai && looksLikeQuestion(q) ? askAiHtml(q, ai.available) : "";
  if (!r.answer && !body && !ask) return `<p class="empty">Nothing for “${esc(q)}”. Try a name or email, or ask: ${EXAMPLES.slice(0, 4).map((e) => `<a href="/admin/search?q=${encodeURIComponent(e)}">${esc(e)}</a>`).join(", ")}.</p>`;
  return `${r.answer ? answerHtml(r.answer) : ask}${body}`;
}

export function searchView(q: string, r: { answer: Answer | null; hits: Hit[] }, ai: { available: boolean; answer?: Answer | null; error?: string } = { available: false }): string {
  return `<header class="page-head"><h1>Search</h1><p class="lede">Find anyone, open any page, or ask a question about the hub.</p></header>
<form method="get" action="/admin/search" class="search-page"><input type="search" name="q" value="${esc(q)}" placeholder="Search people or ask: who hasn't installed the app?" autofocus aria-label="Search or ask"><button class="btn primary">Search</button></form>
${ai.error ? `<p class="flash">The free models didn't answer: ${esc(ai.error)}. Try again in a minute.</p>` : ""}
${q ? (ai.answer ? answerHtml(ai.answer) + resultsHtml({ answer: null, hits: r.hits }, q, null) : resultsHtml(r, q, ai)) : `<p class="sub">Try: ${EXAMPLES.map((e) => `<a href="/admin/search?q=${encodeURIComponent(e)}">${esc(e)}</a>`).join(" · ")}</p>`}`;
}

/** The ⌘K dialog: asks /admin/search.json as you type; works with the keyboard. */
export const SEARCH_JS = `;(()=>{const dlg=document.getElementById("cmd");if(!dlg)return;const input=dlg.querySelector("input"),out=dlg.querySelector(".cmd-results");let seq=0,t=0;
const open=()=>{if(!dlg.open){dlg.showModal();input.select();run()}};
document.addEventListener("keydown",e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="k"){e.preventDefault();open()}else if(e.key==="/"&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){e.preventDefault();open()}});
document.querySelectorAll("[data-cmd]").forEach(a=>a.addEventListener("click",e=>{e.preventDefault();open()}));
dlg.addEventListener("click",e=>{if(e.target===dlg)dlg.close()});
const items=()=>[...out.querySelectorAll(".hit,.answer .btn")];
const mark=i=>{const xs=items();xs.forEach((x,j)=>x.classList.toggle("on",j===i));if(xs[i])xs[i].scrollIntoView({block:"nearest"});return xs[i]};let at=0;
async function run(){const q=input.value,my=++seq;const r=await fetch("/admin/search.json?q="+encodeURIComponent(q)).then(r=>r.ok?r.json():null).catch(()=>null);if(my!==seq||!r)return;out.innerHTML=r.html;at=0;mark(0)}
input.addEventListener("input",()=>{clearTimeout(t);t=setTimeout(run,120)});
out.addEventListener("click",async e=>{const a=e.target.closest("[data-ask]");if(!a)return;e.preventDefault();const q=a.dataset.ask,my=++seq;a.querySelector(".hit-sub").textContent="Asking a free model… this can take a few seconds.";
const r=await fetch("/admin/ask.json?q="+encodeURIComponent(q)).then(r=>r.json()).catch(()=>({html:'<p class="empty">Couldn\u2019t reach the hub. Try again.</p>'}));if(my!==seq)return;out.innerHTML=r.html;at=0;mark(0)});
input.addEventListener("keydown",e=>{const n=items().length;if(e.key==="ArrowDown"){e.preventDefault();at=Math.min(n-1,at+1);mark(at)}else if(e.key==="ArrowUp"){e.preventDefault();at=Math.max(0,at-1);mark(at)}else if(e.key==="Enter"){const x=mark(at);if(x){e.preventDefault();x.click()}else{e.preventDefault();location.href="/admin/search?q="+encodeURIComponent(input.value)}}})})();`;

export const SEARCH_DIALOG = `<dialog class="cmd" id="cmd" aria-label="Search or ask"><form method="get" action="/admin/search"><input type="search" name="q" placeholder="Search people, pages, or ask: who applied today?" autocomplete="off" aria-label="Search or ask"></form><div class="cmd-results"></div><p class="cmd-foot">↑↓ to move · Enter to open · Esc to close</p></dialog>`;
