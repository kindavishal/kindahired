import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { logEvent, run, useMemoryDb } from "../src/db/index.ts";
import { upsertOpportunity } from "../src/db/opportunities.ts";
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

  const html = adminPage({ requests, people, now: NOW });
  assert.match(html, /Needs attention/);
  assert.match(html, /Activation/);
  assert.match(html, /4 overdue/);
  assert.match(html, /<svg class="chart"/);
});

test("an engine without /worker/stats still shows, without counts", () => {
  const html = adminPage({ requests: [], people: [{ id: "old", email: "old@example.com", telegram: true, app: { lastSeen: null, queued: 0 } }], now: NOW });
  assert.match(html, /App not installed/);
  assert.match(html, /1 of 1 engines sent no counts/);
});
