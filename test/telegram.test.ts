import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { kvGet, useMemoryDb } from "../src/db/index.ts";
import { upsertOpportunity } from "../src/db/opportunities.ts";
import { upsertContact } from "../src/db/contacts.ts";
import { cardText, closingNote, discoverMessage, discoverWeeklyTick, handleIncoming, matchListText, posterLine } from "../src/notify/messages.ts";
import { discoverKey } from "../src/pipeline/discover.ts";
import { chunks, truncateHtml } from "../src/notify/telegram.ts";
import { fileMessages } from "../src/pipeline/ingest.ts";
import { resumeHtml } from "../src/resume/render.ts";
import { sample } from "./resume.test.ts";

beforeEach(() => useMemoryDb());

const balanced = (t: string) => {
  const opens = (t.match(/<(b|i|s|pre|blockquote)(\s[^>]*)?>/g) ?? []).length;
  const closes = (t.match(/<\/(b|i|s|pre|blockquote)>/g) ?? []).length;
  return opens === closes;
};

test("a long message split in two keeps every tag closed in each part (the Toast pack failure)", () => {
  const para = "A sentence about the role that goes on for a while. ".repeat(12);
  const text = `<b>Application</b> · Toast\n\n<b>Cover note</b>\n<blockquote expandable>${Array(8).fill(para).join("\n\n")}</blockquote>\n\n<b>Form answers</b>\n<blockquote expandable>${Array(6).fill(para).join("\n\n")}</blockquote>`;
  const parts = chunks(text);
  assert.ok(parts.length > 1);
  for (const p of parts) { assert.ok(p.length <= 4096, `part is ${p.length} long`); assert.ok(balanced(p), p.slice(0, 80)); }
  assert.match(parts[1], /^<blockquote expandable>/);
});

test("a caption cut at Telegram's limit never breaks a tag or an entity", () => {
  const cap = `<b>Role</b> · Co\n${"Double-check: Inclusion &amp; Impact. ".repeat(40)}<i>end</i>`;
  const cut = truncateHtml(cap, 1024);
  assert.ok(cut.length <= 1024);
  assert.ok(balanced(cut));
  assert.doesNotMatch(cut, /&[a-z]*…/);
});

test("closing a quiet role drafts a note for the real conversation, and says when only a no-reply sent mail", () => {
  const g = upsertOpportunity("Garage.app", "Community Manager", { status: "interviewing" });
  const base = { jobs: [], about_company: "Garage.app", about_role: "Community Manager", person_title: null, needs_my_reply: false, update: "none" as const };
  fileMessages([
    { id: "1", threadId: "conv", from: "Charu Anand <hr@garage.app>", fromEmail: "hr@garage.app", to: "me", subject: "Re: Interview: Community Manager | Garage.app", date: "2026-09-08T10:00:00Z", fromMe: false, labels: [], body: "See you then" },
    { id: "2", threadId: "inv", from: "Charu Anand <hr@garage.app>", fromEmail: "hr@garage.app", to: "me", subject: "Updated invitation: Interview: Community Manager", date: "2026-09-09T10:00:00Z", fromMe: false, labels: [], body: "Invite" },
  ], [{ message_id: "1", kind: "conversation", person_name: "Charu Anand", ...base }, { message_id: "2", kind: "conversation", person_name: "Charu Anand", ...base }],
  { scanned: 0, newJobs: 0, conversations: 0, needsReply: 0, newOpportunityIds: [] });
  const n = closingNote(g);
  assert.match(n.where, /"Re: Interview: Community Manager \| Garage\.app" with Charu Anand/);
  assert.match(n.text, /^Hi Charu,/);
  assert.match(n.text, /Community Manager role/);
  assert.doesNotMatch(n.text, /—/);
  assert.match(n.threadUrl!, /#all\/conv$/);

  const f = upsertOpportunity("Factory", "Head of Community", { status: "applied" });
  fileMessages([{ id: "3", threadId: "ats", from: "Factory <no-reply@ashbyhq.com>", fromEmail: "no-reply@ashbyhq.com", to: "me", subject: "Factory Application", date: "2026-09-16T10:00:00Z", fromMe: false, labels: [], body: "Thanks" }],
    [{ message_id: "3", kind: "application_update", jobs: [], about_company: "Factory", about_role: "Head of Community", person_name: null, person_title: null, needs_my_reply: false, update: "applied" }],
    { scanned: 0, newJobs: 0, conversations: 0, needsReply: 0, newOpportunityIds: [] });
  const nf = closingNote(f);
  assert.match(nf.where, /no-reply address/);
  assert.equal(nf.threadUrl, null);
});

test("the resume shows my name once, as its title", () => {
  const body = resumeHtml(sample).split("<body>")[1];
  assert.equal(body.match(/Sam Rivera/g)?.length, 1);
});

test("the pack's resume caption names up to three terms the evidence doesn't back, with It's true", async () => {
  const { theirWordsButtons, theirWordsHelp, theirWordsLine } = await import("../src/notify/messages.ts");
  const terms = ["Kubernetes", "SOC 2", "Go & Rust", "Terraform"].map((term) => ({ term, status: "missing" as const, evidence: [] }));
  const line = theirWordsLine([{ term: "hackathons", status: "used", evidence: [3] }, ...terms])!;
  assert.equal(line, "Left out, no evidence yet: <b>Kubernetes</b>, <b>SOC 2</b>, <b>Go &amp; Rust</b> and 1 more. True? Add it and the resume can use it.");
  assert.equal(theirWordsLine(terms.slice(0, 1)), "Left out, no evidence yet: <b>Kubernetes</b>. True? Add it and the resume can use it.");
  assert.equal(theirWordsLine([{ term: "hackathons", status: "used", evidence: [3] }]), null);
  assert.equal(theirWordsLine(null), null);
  assert.deepEqual(theirWordsButtons(7, terms), [[{ text: "It's true", data: "o:true:7" }]]);
  assert.deepEqual(theirWordsButtons(7, null), []);

  const o = upsertOpportunity("Acme", "DevRel Lead", {});
  const help = theirWordsHelp(o);
  assert.match(help, /Every term the posting uses is backed already/);
  assert.match(help, new RegExp(`/resume/${o.id}/edit#their-words`));
});

// ---------- /discover ----------

const discovered = (company: string, slug: string, key: number, watching: boolean, days: number | null, total = 1) => ({
  company, key, watching, total, newestDays: days,
  board: { type: "ashby" as const, slug, url: `https://jobs.ashbyhq.com/${slug}`, label: "Ashby" },
  roles: [{ company, title: "Developer Advocate", location: "Remote", remote: true, url: `https://jobs.ashbyhq.com/${slug}/1`, board: "Ashby", openedAt: null, daysOpen: days, matched: "developer advocate" }],
});

test("/discover lists companies I don't watch yet, newest first, each with a Watch button", () => {
  const d = { state: "ok" as const, roles: ["developer advocate"], listed: 85, checkedAt: null, companies: [
    discovered("Beta & Co", "beta", 7, false, 1, 3), discovered("Acme", "acme", 8, true, 2), discovered("Gamma", "gamma", 9, false, null),
  ] };
  const m = discoverMessage(d);
  assert.match(m.text, /^<b>Companies hiring for roles like yours \(2\)<\/b>/);
  assert.match(m.text, /1\. <b>Beta &amp; Co<\/b> · 3 roles like yours\n {4}<a href="https:\/\/jobs\.ashbyhq\.com\/beta\/1">Developer Advocate<\/a>, opened yesterday/);
  assert.match(m.text, /2\. <b>Gamma<\/b> · 1 role like yours\n {4}<a [^>]+>Developer Advocate<\/a>\n/);
  assert.doesNotMatch(m.text, /Acme/);
  assert.deepEqual(m.buttons, [[{ text: "Watch Beta & Co", data: "c:watch:7" }], [{ text: "Watch Gamma", data: "c:watch:9" }]]);
  assert.ok(balanced(m.text));

  const weekly = discoverMessage(d, { weekly: true, limit: 1 });
  assert.match(weekly.text, /^<b>Companies hiring for you this week \(2\)<\/b>/);
  assert.deepEqual(weekly.buttons.at(-1), [{ text: "Stop the weekly list", data: "c:weekly:0" }]);

  assert.match(discoverMessage({ ...d, companies: [discovered("Acme", "acme", 8, true, 2)] }).text, /already watch every company/);
  assert.match(discoverMessage({ state: "local" }).text, /no hub connected/);
  assert.equal(discoverMessage({ state: "local" }).buttons.length, 0);
});

test("a Watch tap adds the company; /discover off stops the weekly list", async () => {
  const key = discoverKey({ company: "Beta", board: { type: "ashby", slug: "beta", url: "https://jobs.ashbyhq.com/beta", label: "Ashby" } });
  const added: string[] = [];
  const hooks = {
    addLink: async () => "", watchPage: async () => ({ text: "" }), scanNow: async () => null, kick: () => {},
    addCompanies: async (text: string, via: string) => { added.push(`${via}: ${text}`); return { lines: ["Beta: watching its Ashby board."], ids: [1] }; },
  };
  const reply = await handleIncoming({ kind: "button", text: `c:watch:${key}`, chatId: "app" }, hooks);
  assert.equal(reply, "Watching Beta");
  assert.deepEqual(added, ["discover: Beta | https://jobs.ashbyhq.com/beta"]);
  assert.match(await handleIncoming({ kind: "button", text: "c:watch:4242", chatId: "app" }, hooks) ?? "", /isn't in Discover/);

  await handleIncoming({ kind: "text", text: "/discover off", chatId: "app" }, hooks);
  assert.equal(kvGet("discover.weekly"), "off");
  assert.equal(await discoverWeeklyTick(new Date("2026-11-30T05:00:00Z")), false);
  await handleIncoming({ kind: "button", text: "c:weekly:1", chatId: "app" }, hooks);
  assert.equal(kvGet("discover.weekly"), "on");
});

test("the match list puts roles from people first, each prefixed with who", () => {
  const mira = upsertContact({ name: "Mira Shah", title: "Head of DevRel | ex-Stripe | building in public" });
  const board = upsertOpportunity("Gamma", "Developer Advocate", { source: "x:search", fit_verdict: "apply", poster_kind: "board" });
  const old = upsertOpportunity("Delta", "DevRel Engineer", { source: "gmail", fit_verdict: "stretch" });
  const person = upsertOpportunity("Acme", "Head of Community", { source: "x:account", fit_verdict: "apply", poster_kind: "founder", poster_contact_id: mira.id });
  const { text, buttons } = matchListText([board, old, person]);
  const lines = text.split("\n").filter((l) => /^\d\./.test(l));
  assert.deepEqual(lines, [
    "1. <i>Mira, founder:</i> <b>Head of Community</b> · Acme",
    "2. <b>Developer Advocate</b> · Gamma",
    "3. <b>DevRel Engineer</b> · Delta",
  ]);
  assert.deepEqual(buttons.map((b) => (b[0] as { data: string }).data), [`o:card:${person.id}`, `o:card:${board.id}`, `o:card:${old.id}`]);
});

test("a role a contact sent gets its own card line; a person's post names them; old roles are unchanged", () => {
  const jonas = upsertContact({ name: "Jonas Weber", title: "Engineering Manager" });
  const sent = upsertOpportunity("Beta", "DevRel Lead", { source: `person:${jonas.id}`, fit_verdict: "apply", poster_kind: "contact", poster_contact_id: jonas.id });
  const card = cardText(sent);
  // Appended inside the head section, which stays first.
  assert.ok(card.startsWith("<b>DevRel Lead</b>\nBeta\n<b>Jonas sent you a role</b> (Engineering Manager)\n\n<b>Good fit</b>"), card);

  const mira = upsertContact({ name: "Mira Shah", title: "Head of DevRel" });
  const posted = upsertOpportunity("Acme", "Developer Advocate", { source: "x:account", poster_kind: "hiring_manager", poster_contact_id: mira.id });
  assert.match(cardText(posted), /^<b>Developer Advocate<\/b>\nAcme\nPosted by Mira Shah, Head of DevRel \(hiring manager\)\n\n/);

  const plain = upsertOpportunity("Gamma", "Community Lead", { source: "gmail", fit_verdict: "apply" });
  const boarded = upsertOpportunity("Zeta", "Community Lead", { source: "x:search", fit_verdict: "apply", poster_kind: "board", poster_contact_id: mira.id });
  assert.equal(posterLine(plain), null);
  assert.equal(posterLine(boarded), null);
  assert.match(cardText(plain), /^<b>Community Lead<\/b>\nGamma\n\n<b>Good fit<\/b>/);
});
