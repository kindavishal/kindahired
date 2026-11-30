import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { logEvent, run, useMemoryDb } from "../src/db/index.ts";
import { updateOpportunity, upsertOpportunity } from "../src/db/opportunities.ts";
import { buttonFeature, dashboardFeature, recordUse, telegramTextFeature, usageSince } from "../src/db/usage.ts";
import { engineStats, type EngineStats } from "../src/worker/stats.ts";
import { adminInsights, adminPage, type PersonRow } from "../src/hub/admin-page.ts";
import type { AccessRequest } from "../src/hub/early-access.ts";

beforeEach(() => useMemoryDb());

const H = 3_600_000, D = 24 * H;
const NOW = Date.parse("2026-11-29T12:00:00Z");

test("engine stats are counts only, and an empty engine reports zeros", () => {
  const empty = engineStats(NOW);
  assert.equal(empty.roles.total, 0);
  assert.equal(empty.jobs24h.avgSeconds, null);
  assert.equal(empty.lastActivity, null);

  const a = upsertOpportunity("Acme", "Developer Advocate", { status: "applied", fit_verdict: "apply" });
  upsertOpportunity("Bolt", "Solutions Engineer", { status: "interviewing", fit_verdict: "stretch" });
  upsertOpportunity("Cora", "Support Lead", { status: "found" });
  run("UPDATE opportunities SET date_applied = $d, pack_ready_at = $p WHERE id = $id", { d: "2026-11-28", p: "2026-11-27T10:00:00.000Z", id: a.id });
  run("INSERT INTO actions (kind, title, due_at) VALUES ('reply', 'x', '2026-11-20T00:00:00.000Z'), ('apply', 'y', '2026-12-20T00:00:00.000Z')");
  logEvent("test", null);

  const s = engineStats(NOW);
  assert.equal(s.roles.total, 3);
  assert.equal(s.roles.strong, 1);
  assert.equal(s.roles.stretch, 1);
  assert.equal(s.applied.total, 2);
  assert.equal(s.applied.last7d, 1);
  assert.equal(s.interviewing, 1);
  assert.equal(s.packs.built, 1);
  assert.deepEqual(s.actions, { open: 2, overdue: 1 });
  assert.ok(s.lastActivity);
  // Nothing in it is text from the person's search.
  assert.doesNotMatch(JSON.stringify(s), /Acme|Advocate|Bolt/);
});

const stats = (o: Partial<EngineStats> = {}): EngineStats => ({
  roles: { total: 10, last7d: 3, strong: 2, stretch: 3 }, packs: { built: 2, last7d: 1, failed: 0 },
  applied: { total: 1, last7d: 1 }, interviewing: 0, offers: 0, outreach: { sent: 4, replied: 1 },
  actions: { open: 2, overdue: 0 }, jobs24h: { done: 5, failed: 0, avgSeconds: 60 }, sources: { active: 1, failing: 0 },
  lastActivity: new Date(NOW - H).toISOString(), ...o,
});
const req = (id: number, email: string, createdAgo: number, status: AccessRequest["status"] = "pending", decidedAgo: number | null = null, steps: unknown = null): AccessRequest => ({
  id, email, linkedin: "https://www.linkedin.com/in/x", created_at: NOW - createdAgo, status, decided_at: decidedAgo === null ? null : NOW - decidedAgo,
  person: null, steps: steps ? JSON.stringify(steps) : null, telegram_message: null, verified: 1,
});

test("insights flag what needs the operator, worst first, and count the funnel", () => {
  const people: PersonRow[] = [
    { id: "ok", email: "ok@example.com", telegram: true, app: { lastSeen: new Date(NOW - 30_000).toISOString(), queued: 0 }, stats: stats() },
    { id: "down", email: "down@example.com", telegram: true, app: null, stats: null },
    { id: "flaky", email: "flaky@example.com", telegram: false, app: { lastSeen: new Date(NOW - 3 * D).toISOString(), queued: 3 },
      stats: stats({ jobs24h: { done: 1, failed: 4, avgSeconds: 90 }, actions: { open: 5, overdue: 4 } }) },
  ];
  const requests = [
    req(1, "slow@example.com", 4 * D), req(2, "fresh@example.com", 2 * H),
    req(3, "half@example.com", 5 * D, "approved", 4 * D, [{ name: "email", ok: false, detail: "no mail" }]),
    req(4, "no@example.com", 40 * D, "declined", 39 * D),
  ];
  const ins = adminInsights({ requests, people, now: NOW });
  assert.equal(ins.totals.onlineNow, 1);
  assert.equal(ins.totals.pending, 2);
  assert.equal(Math.round(ins.totals.oldestPendingHours!), 96);
  assert.equal(ins.signups.last30d, 3);
  assert.equal(ins.signups.prev30d, 1);
  assert.equal(ins.signups.approvalRate, 0.5);
  assert.equal(ins.attention[0].level, "high");
  const texts = ins.attention.map((a) => `${a.who} ${a.text}`);
  assert.ok(texts.some((t) => /slow@.*waited 4 days/.test(t)));
  assert.ok(!texts.some((t) => /fresh@/.test(t)));
  assert.ok(texts.some((t) => /half@.*email failed/.test(t)));
  assert.ok(texts.some((t) => /down@.*isn't answering/.test(t)));
  assert.ok(texts.some((t) => /flaky@.*4 of 5 desktop jobs failed/.test(t)));
  assert.ok(texts.some((t) => /flaky@.*offline for 3 days with 3 jobs waiting/.test(t)));
  // People with the most problems come first.
  assert.equal(ins.people[0].id, "flaky");
  assert.deepEqual(ins.funnel.map((f) => f.count), [3, 2, 2, 2, 2, 2, 0]);

  assert.match(adminPage({ requests, people, now: NOW }), /things need you/);
  const insights = adminPage({ requests, people, now: NOW, view: "insights" });
  assert.match(insights, /Activation/);
  assert.match(insights, /<svg class="chart"/);
  assert.match(adminPage({ requests, people, now: NOW, view: "people" }), /4 overdue/);
});

test("an engine without /worker/stats still shows, without counts", () => {
  const people: PersonRow[] = [{ id: "old", email: "old@example.com", telegram: true, app: { lastSeen: null, queued: 0 } }];
  assert.match(adminPage({ requests: [], people, now: NOW, view: "people" }), /App not installed/);
  assert.match(adminPage({ requests: [], people, now: NOW, view: "insights" }), /1 of 1 engines sent no counts/);
});

test("features are named from dashboard routes, Telegram buttons and typed messages", () => {
  assert.equal(dashboardFeature("POST", "/o/12/build"), "pack.build");
  assert.equal(dashboardFeature("POST", "/a/3/snooze"), "action.snooze");
  assert.equal(dashboardFeature("GET", "/o/12"), "view.role");
  assert.equal(dashboardFeature("GET", "/resume/12"), "resume.download");
  assert.equal(dashboardFeature("GET", "/setup/profile"), "view.setup");
  assert.equal(dashboardFeature("GET", "/worker/status"), null);
  assert.equal(dashboardFeature("GET", "/favicon.ico"), null);
  assert.equal(buttonFeature("o:applied:4"), "role.applied");
  assert.equal(buttonFeature("r:dm_sent:9"), "outreach.mark");
  assert.equal(telegramTextFeature("/today", false), "digest");
  assert.equal(telegramTextFeature("look https://jobs.example/1", false), "role.add");
  assert.equal(telegramTextFeature("my answer", true), "pack.fill_in");
  assert.equal(telegramTextFeature("hello", false), null);
});

test("usage merges dashboard counts with Telegram taps from the event log", () => {
  const today = new Date().toISOString();
  recordUse("pack.build", "dashboard");
  recordUse("pack.build", "dashboard");
  recordUse("view.home", "dashboard");
  // As handleIncoming logs it: the button code is the ref.
  logEvent("telegram.button", "o:build:7");
  const rows = usageSince(new Date(Date.now() - 30 * D).toISOString());
  const build = rows.filter((r) => r.feature === "pack.build");
  assert.deepEqual(build.map((r) => [r.channel, r.n]).sort(), [["dashboard", 2], ["telegram", 1]]);
  assert.equal(build[0].last, today.slice(0, 10));
});

test("lifecycle follows each role through its stages, without naming anything", () => {
  const a = upsertOpportunity("Acme", "Developer Advocate", { source: "watch:My secret board", fit_verdict: "apply" });
  const b = upsertOpportunity("Bolt", "Solutions Engineer", { source: "gmail", fit_verdict: "stretch" });
  upsertOpportunity("Cora", "Support Lead", { source: "gmail", fit_verdict: "skip", status: "skipped" });
  run("UPDATE opportunities SET created_at = $c, pack_ready_at = $p WHERE id = $id", { c: new Date(Date.now() - 10 * H).toISOString(), p: new Date(Date.now() - 8 * H).toISOString(), id: a.id });
  updateOpportunity(a.id, { status: "applied", date_applied: new Date().toISOString().slice(0, 10) }, { byUser: true });
  // Marking applied locks the status against the automation, so the person moves it on.
  updateOpportunity(a.id, { status: "interviewing" }, { byUser: true });
  updateOpportunity(b.id, { status: "ready" });
  updateOpportunity(b.id, { status: "dropped" }, { byUser: true });

  const l = engineStats().lifecycle!;
  assert.equal(l.reached.found, 3);
  assert.equal(l.reached.packBuilt, 1);
  assert.equal(l.reached.applied, 1);
  assert.equal(l.reached.interviewing, 1);
  assert.equal(l.reached.dropped, 1);
  assert.equal(l.reached.skipped, 1);
  assert.equal(l.hours.foundToPack.length, 1);
  assert.ok(Math.abs(l.hours.foundToPack[0] - 2) < 0.2);
  assert.equal(l.hours.packToApplied.length, 1);
  assert.deepEqual(l.bySource.watched, { found: 1, applied: 1, interviews: 1 });
  assert.deepEqual(l.bySource.email, { found: 2, applied: 0, interviews: 0 });
  assert.deepEqual(l.byFit.apply, { found: 1, applied: 1, interviews: 1 });
  assert.equal(l.changes.byPerson, 3);
  assert.equal(l.changes.byAutomation, 1);
  assert.doesNotMatch(JSON.stringify(engineStats()), /secret board|Acme|Bolt/);
});

test("/admin adds up lifecycle and usage across engines and lists unused features", () => {
  const withLife = (found: number, usage: { feature: string; channel: "dashboard" | "telegram"; n: number; last: string }[]): EngineStats => ({
    ...stats(),
    lifecycle: {
      reached: { found, fitRead: found, packBuilt: 2, applied: 1, interviewing: 1, offer: 0, rejected: 0, dropped: 1, skipped: 0 },
      hours: { foundToPack: [2, 4], packToApplied: [24], appliedToInterview: [], outreachReply: [10] },
      leaks: { packNotApplied: 1, closedWhileWaiting: 0 },
      bySource: { email: { found, applied: 1, interviews: 1 } }, byFit: { apply: { found: 2, applied: 1, interviews: 1 } },
      outreach: { drafted: 4, sent: 2, accepted: 1, replied: 1 }, changes: { byPerson: 3, byAutomation: 1, corrections: 0 },
    },
    usage30d: usage,
  });
  const people: PersonRow[] = [
    { id: "a", email: "a@example.com", telegram: true, app: { lastSeen: new Date(NOW).toISOString(), queued: 0 }, stats: withLife(5, [{ feature: "pack.build", channel: "telegram", n: 4, last: "2026-11-28" }, { feature: "view.home", channel: "dashboard", n: 9, last: "2026-11-29" }]) },
    { id: "b", email: "b@example.com", telegram: true, app: { lastSeen: new Date(NOW).toISOString(), queued: 0 }, stats: withLife(3, [{ feature: "pack.build", channel: "dashboard", n: 1, last: "2026-11-20" }]) },
  ];
  const ins = adminInsights({ requests: [], people, now: NOW });
  assert.equal(ins.lifecycle.stages[0].count, 8);
  assert.equal(ins.lifecycle.timings[0].median, 3);
  assert.deepEqual(ins.lifecycle.bySource, [{ kind: "email", found: 8, applied: 2, interviews: 2 }]);
  const build = ins.usage.features.find((f) => f.feature === "pack.build")!;
  assert.equal(build.people, 2);
  assert.deepEqual(build.byChannel, { dashboard: 1, telegram: 4, desktop: 0 });
  assert.equal(ins.usage.features[0].feature, "pack.build");
  assert.ok(ins.usage.unused.some((f) => f.feature === "view.interviews"));
  const html = adminPage({ requests: [], people, now: NOW, view: "insights" });
  assert.match(html, /Job lifecycle/);
  assert.match(html, /Feature usage/);
  assert.match(html, /Not used by anyone in 30 days/);
});

test("engine stats carry 14 days of applications and uses, counts only", async () => {
  const { dailyCounts } = await import("../src/worker/stats.ts");
  const a = upsertOpportunity("Acme", "Developer Advocate", { status: "applied" });
  run("UPDATE opportunities SET date_applied = $d WHERE id = $id", { d: new Date(NOW).toISOString().slice(0, 10), id: a.id });
  recordUse("pack.build", "dashboard", NOW);
  recordUse("pack.build", "telegram", NOW - 2 * D);
  const days = dailyCounts(NOW);
  assert.equal(days.length, 14);
  assert.deepEqual(days.at(-1), { date: "2026-11-29", applied: 1, uses: 1 });
  assert.equal(days.at(-3)!.uses, 1);
  assert.doesNotMatch(JSON.stringify(days), /Acme/);
});

test("the roles people typed are grouped, most asked first, and shown on the page", () => {
  const withRole = (id: number, role: string | null, ago = H) => ({ ...req(id, `p${id}@example.com`, ago), role });
  const requests = [withRole(1, "Developer Advocate"), withRole(2, "developer advocate"), withRole(3, "Developer Advocate"), withRole(4, "Product Designer"), withRole(5, null), withRole(6, "Old Role", 120 * D)];
  const ins = adminInsights({ requests, people: [], now: NOW });
  assert.deepEqual(ins.signups.wanted, [{ role: "Developer Advocate", count: 3 }, { role: "Product Designer", count: 1 }]);
  const html = adminPage({ requests, people: [], now: NOW, view: "insights" });
  assert.match(html, /Looking for \(90 days\):.*Developer Advocate · 3/s);
  // On the access list, under the email.
  assert.match(adminPage({ requests, people: [], now: NOW, view: "access" }), /p4@example\.com<\/div><div class="muted">Product Designer<\/div>/);
});
