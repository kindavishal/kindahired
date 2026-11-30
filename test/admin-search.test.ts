import assert from "node:assert/strict";
import { test } from "node:test";
import { adminInsights, adminPage, adminSearchJson, type PersonRow } from "../src/hub/admin-page.ts";
import { adminSearch, EXAMPLES } from "../src/hub/admin-search.ts";
import { activityRows } from "../src/hub/admin-activity.ts";
import { DEFAULT_SETTINGS } from "../src/hub/admin-settings.ts";
import type { AccessRequest } from "../src/hub/early-access.ts";
import type { EngineStats } from "../src/worker/stats.ts";

const D = 86_400_000;
const NOW = Date.parse("2026-12-15T09:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const daily = (p: string) => [...p].map((c, i) => ({ date: iso(NOW - (13 - i) * D), applied: Number(c), uses: Number(c) }));
const stats = (o: Partial<EngineStats>, pattern: string): EngineStats => ({ roles: { total: 9, last7d: 2, strong: 1, stretch: 1 }, packs: { built: 1, last7d: 0, failed: 0 }, applied: { total: 5, last7d: 2 }, interviewing: 0, offers: 0, outreach: { sent: 4, replied: 1 }, actions: { open: 0, overdue: 0 }, jobs24h: { done: 3, failed: 0, avgSeconds: 5 }, sources: { active: 1, failing: 0 }, lastActivity: new Date(NOW - 3_600_000).toISOString(), daily: daily(pattern), ...o });
const online = { lastSeen: new Date(NOW - 30_000).toISOString(), queued: 0 };
const people: PersonRow[] = [
  { id: "keen", email: "keen@example.com", telegram: true, app: online, stats: stats({ interviewing: 1, applied: { total: 30, last7d: 9 } }, "11111111111112") },
  { id: "gone", email: "gone@example.com", telegram: false, app: { lastSeen: new Date(NOW - 6 * D).toISOString(), queued: 3 }, stats: stats({ lastActivity: new Date(NOW - 6 * D).toISOString() }, "11000000000000") },
  { id: "fresh", email: "fresh@example.com", telegram: false, app: { lastSeen: null, queued: 0 }, stats: null },
];
const req = (id: string, days: number): AccessRequest => ({ id: 1, email: `${id}@example.com`, linkedin: "x", created_at: NOW - days * D, status: "approved", decided_at: NOW - days * D, person: id, steps: null, telegram_message: null, verified: 1 });
const requests = [req("keen", 30), req("gone", 30), req("fresh", 2), { ...req("asking", 1), id: 9, status: "pending" as const, decided_at: null, person: null }];
const settings = DEFAULT_SETTINGS;
const ins = adminInsights({ requests, people, now: NOW });
const ctx = { ins, requests, challenge: activityRows({ people: ins.people, requests, now: NOW }), sent: [], settings, seatsLeft: 4, now: NOW };
const ask = (q: string) => adminSearch(q, ctx).answer;
const who = (q: string) => ask(q)?.people?.map((p) => p.id) ?? [];

test("questions get answers from the live numbers, with the people and the next step", () => {
  assert.equal(ask("who hasn't installed the app?")!.title, "1 person hasn't installed the app");
  assert.deepEqual(who("who hasn't installed the app?"), ["fresh"]);
  assert.equal(ask("who hasn't installed the app?")!.action!.href, "/admin/messages/new?segment=no-app");
  assert.deepEqual(who("who applied today"), ["keen"]);
  assert.deepEqual(who("who's gone quiet"), ["gone"]);
  assert.deepEqual(who("who isn't keeping up"), ["gone"]);
  assert.equal(who("longest streaks")[0], "keen");
  assert.deepEqual(who("who's been inactive 5 days"), ["fresh", "gone"]);
  assert.match(ask("how many interviews")!.title, /^1 interview going/);
  assert.deepEqual(who("who joined this week"), ["fresh"]);
  assert.match(ask("how's it going")!.title, /3 people are on the hub/);
  assert.match(ask("telegram")!.title, /2 people haven't linked Telegram/);
  assert.match(ask("pending requests")!.title, /1 request is waiting/);
  assert.match(ask("seats")!.title, /4 seats are free/);
  for (const e of EXAMPLES) assert.ok(ask(e), `no answer for "${e}"`);
  // A name isn't a question.
  assert.equal(ask("keen"), null);
});

test("finding people, requests, pages and actions", () => {
  const r = adminSearch("keen", ctx);
  assert.equal(r.hits[0].group, "People");
  assert.equal(r.hits[0].href, "/admin/people/keen");
  assert.match(r.hits[0].sub!, /Interviewing · day 31 · on track, applied 7\/7 days/);
  assert.ok(adminSearch("asking", ctx).hits.some((h) => h.group === "Requests"));
  assert.ok(adminSearch("activity", ctx).hits.some((h) => h.href === "/admin/activity"));
  assert.ok(adminSearch("pause", ctx).hits.some((h) => h.post?.fields.do === "pause-nudges"));
  assert.ok(adminSearch("", ctx).hits.length > 0);
});

test("the search page works without JavaScript, and the dialog gets HTML", () => {
  const page = adminPage({ requests, people, now: NOW, settings, view: "search", q: "who applied today" });
  assert.match(page, /1 person has applied today/);
  assert.match(page, /<dialog class="cmd" id="cmd"/);
  assert.match(adminSearchJson({ requests, people, now: NOW, settings, q: "nobody-like-this" }).html, /Nothing for/);
  assert.doesNotMatch(adminSearchJson({ requests, people, now: NOW, settings, q: "<script>" }).html, /<script>/);
});

test("search finds a request, and an approved person, by the role they typed", () => {
  const withRoles = [{ ...requests[0], role: "Product Designer" }, ...requests.slice(1, 3), { ...requests[3], role: "Developer Advocate" }];
  const c = { ...ctx, requests: withRoles };
  const hits = adminSearch("developer advocate", c).hits;
  assert.ok(hits.some((h) => h.group === "Requests" && h.label === "asking@example.com" && /Developer Advocate · waiting for a decision/.test(h.sub ?? "")));
  assert.ok(adminSearch("product designer", c).hits.some((h) => h.group === "People" && h.label === "keen@example.com"));
});
