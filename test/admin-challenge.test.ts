import assert from "node:assert/strict";
import { test } from "node:test";
import { adminInsights, adminPage, type PersonRow } from "../src/hub/admin-page.ts";
import { challengeNudges, challengeRows } from "../src/hub/admin-challenge.ts";
import { DEFAULT_SETTINGS } from "../src/hub/admin-settings.ts";
import type { AccessRequest } from "../src/hub/early-access.ts";
import type { EngineStats } from "../src/worker/stats.ts";

const D = 86_400_000;
const NOW = Date.parse("2026-12-15T09:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** `pattern` is the last 14 days, oldest first: digits are applications that day. */
const daily = (pattern: string) => [...pattern].map((c, i) => ({ date: iso(NOW - (13 - i) * D), applied: Number(c), uses: Number(c) ? 3 : 0 }));
const stats = (pattern: string) => ({ roles: { total: 9, last7d: 1, strong: 1, stretch: 1 }, packs: { built: 1, last7d: 0, failed: 0 }, applied: { total: 3, last7d: 1 }, interviewing: 0, offers: 0, outreach: { sent: 0, replied: 0 }, actions: { open: 0, overdue: 0 }, jobs24h: { done: 0, failed: 0, avgSeconds: null }, sources: { active: 1, failing: 0 }, lastActivity: null, daily: daily(pattern) }) as EngineStats;
const row = (id: string, pattern: string | null, o: Partial<PersonRow> = {}): PersonRow => ({ id, email: `${id}@example.com`, telegram: true, app: { lastSeen: new Date(NOW - 60_000).toISOString(), queued: 0 }, stats: pattern === null ? null : stats(pattern), ...o });
const req = (id: string, daysAgo: number): AccessRequest => ({ id: 1, email: `${id}@example.com`, linkedin: "x", created_at: NOW - daysAgo * D, status: "approved", decided_at: NOW - daysAgo * D, person: id, steps: null, telegram_message: null, verified: 1 });

const people = [row("keen", "11111111111110"), row("meh", "00000001010100"), row("gone", "11000000000000"), row("lapsed", "00000011111000"), row("new", "00000000000000"), row("old", null), row("setup", null, { app: { lastSeen: null, queued: 0 } })];
const requests = people.map((p) => req(p.id, p.id === "new" ? 2 : 30));
const settings = { ...DEFAULT_SETTINGS, challengeStart: iso(NOW - 20 * D) };
const rows = () => challengeRows({ people: adminInsights({ requests, people, now: NOW }).people, requests, settings, now: NOW });
const of = (id: string) => rows().find((r) => r.person === id)!;

test("the challenge: on track, slipping and not keeping up over the last 7 days; today only helps", () => {
  assert.equal(of("keen").status, "on-track");
  assert.equal(of("keen").streak, 13);
  assert.equal(of("keen").met, 7);
  assert.equal(of("meh").status, "slipping");
  assert.equal(of("gone").status, "not-keeping-up");
  assert.equal(of("gone").met, 0);
  // Their challenge starts the day after they got in: two days in, it's too soon to judge.
  assert.equal(of("new").status, "just-started");
  assert.equal(of("old").status, "no-data");
  // A few days in and done on most of them is on track, not slipping.
  const fresh = [row("fresh", "00000000000111")];
  const fr = challengeRows({ people: adminInsights({ requests: [req("fresh", 4)], people: fresh, now: NOW }).people, requests: [req("fresh", 4)], settings, now: NOW })[0];
  assert.equal(fr.of, 4);
  assert.equal(fr.status, "on-track");
  assert.equal(of("setup").status, "setting-up");
  assert.equal(of("keen").day, 31);
  // Not running: nobody has a status.
  assert.equal(challengeRows({ people: adminInsights({ requests, people, now: NOW }).people, requests, settings: DEFAULT_SETTINGS, now: NOW })[0].status, "off");
});

test("two missed days in a row send one reminder, then not again for a week", () => {
  const ins = adminInsights({ requests, people, now: NOW });
  const due = challengeNudges({ rows: rows(), people: ins.people, sent: [], stopped: new Set(), now: NOW, quietDays: 3 });
  assert.ok(due.some((d) => d.person === "lapsed" && d.template === "challenge-missed"));
  assert.ok(!due.some((d) => d.person === "keen"));
  const sent = [{ id: 1, person: "lapsed", channel: "email" as const, subject: "s", body: "b", sent_at: NOW - 5 * D, ok: 1, error: null, template: "challenge-missed" }];
  assert.ok(!challengeNudges({ rows: rows(), people: ins.people, sent, stopped: new Set(), now: NOW, quietDays: 3 }).some((d) => d.person === "lapsed"));
  assert.ok(!challengeNudges({ rows: rows(), people: ins.people, sent: [], stopped: new Set(["lapsed@example.com"]), now: NOW, quietDays: 3 }).some((d) => d.person === "lapsed"));
});

test("the Challenge page, Today and the seat email use the same numbers", () => {
  const html = adminPage({ requests, people, now: NOW, view: "challenge", settings });
  assert.match(html, /Not keeping up/);
  assert.match(html, /class="strip"/);
  const today = adminPage({ requests, people, now: NOW, settings });
  assert.match(today, /person isn&#39;t keeping up with the challenge|people aren&#39;t keeping up/);
  const seat = adminPage({ requests, people, now: NOW, settings, view: "person", person: { id: "gone", messages: [], note: null, picked: "challenge-seat" } });
  assert.match(seat, /apply to at least 1 role a day\. You&#39;ve done it on 0 of the last 7 days/);
  assert.match(adminPage({ requests, people, now: NOW, settings, view: "people" }), /day 31 · 7\/7 challenge/);
});
