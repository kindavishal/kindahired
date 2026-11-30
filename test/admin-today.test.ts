import assert from "node:assert/strict";
import { test } from "node:test";
import { adminInsights, adminPage, type PersonRow } from "../src/hub/admin-page.ts";
import { fingerprint, todayItems } from "../src/hub/admin-today.ts";
import { snoozeUntil } from "../src/hub/admin-snooze.ts";
import type { AccessRequest } from "../src/hub/early-access.ts";
import type { EngineStats } from "../src/worker/stats.ts";

const H = 3_600_000, D = 24 * H;
const NOW = Date.parse("2026-11-29T12:00:00Z");
const L = { site: "https://site.example", hub: "https://hub.example" };

const stats = (o: Partial<EngineStats> = {}): EngineStats => ({
  roles: { total: 10, last7d: 2, strong: 1, stretch: 1 }, packs: { built: 1, last7d: 0, failed: 0 }, applied: { total: 1, last7d: 0 },
  interviewing: 0, offers: 0, outreach: { sent: 0, replied: 0 }, actions: { open: 1, overdue: 0 },
  jobs24h: { done: 3, failed: 0, avgSeconds: 10 }, sources: { active: 1, failing: 0 }, lastActivity: new Date(NOW - H).toISOString(), ...o,
});
const req = (o: Partial<AccessRequest>): AccessRequest => ({ id: 1, email: "a@example.com", linkedin: "https://www.linkedin.com/in/a", created_at: NOW - H, status: "pending", decided_at: null, person: null, steps: null, telegram_message: null, verified: 0, ...o });

const people: PersonRow[] = [
  { id: "fine", email: "fine@example.com", telegram: true, app: { lastSeen: new Date(NOW - 30_000).toISOString(), queued: 0 }, stats: stats() },
  { id: "away", email: "away@example.com", telegram: false, app: { lastSeen: new Date(NOW - 3 * D).toISOString(), queued: 4 }, stats: stats({ actions: { open: 9, overdue: 5 } }) },
  { id: "new", email: "new@example.com", telegram: true, app: { lastSeen: null, queued: 0 }, stats: stats() },
];
const requests = [
  req({ id: 1, email: "old@example.com", created_at: NOW - 4 * D }),
  req({ id: 2, email: "fresh@example.com", created_at: NOW - H, verified: 1 }),
  req({ id: 3, email: "broke@example.com", status: "approved", decided_at: NOW - D, steps: JSON.stringify([{ name: "invite email", ok: false, detail: "SMTP timeout" }]) }),
  req({ id: 4, email: "wait@example.com", status: "declined", decided_at: NOW - 9 * D }),
];
const build = (snoozes = [] as { key: string; until: number; text: string | null }[]) =>
  todayItems({ ins: adminInsights({ requests, people, seatsLeft: 1, now: NOW }), requests, seatsLeft: 1, snoozes, links: L, now: NOW });

test("Today ranks urgent work first and gives each item the button that does it", () => {
  const { items } = build();
  assert.deepEqual(items.slice(0, 3).map((i) => i.key), ["setup:3", "request:1", "person:away"]);
  assert.equal(items[0].actions[0].post, "/admin/requests/3/approve");
  assert.match(items[0].reasons[0], /Invite email failed: SMTP timeout/);

  // One item per person, with every reason, and a ready-made email for the most important one.
  const away = items.find((i) => i.key === "person:away")!;
  assert.ok(away.reasons.length >= 3);
  assert.equal(away.actions[0].label, "Write: app is offline");
  assert.ok(away.actions.some((a) => /link telegram/.test(a.label)));
  assert.equal(away.actions.at(-1)!.href, "/admin/people/away");

  // A fresh request is still on the list, just lower down.
  const fresh = items.find((i) => i.key === "request:2")!;
  assert.equal(fresh.level, "low");
  assert.deepEqual(fresh.actions.map((a) => a.label), ["Approve", "Decline", "LinkedIn"]);

  // Free seats: let in whoever has waited longest.
  const room = items.find((i) => i.key === "room:4")!;
  assert.equal(room.actions[0].post, "/admin/requests/4/approve");

  assert.ok(!items.some((i) => i.key === "person:fine"));
  assert.ok(items.some((i) => i.key === "person:new" && /install the app/.test(i.actions[0].label)));
});

test("Today says when a person was last written to, and links to their page to write again", () => {
  const sent = { id: 1, person: "away", channel: "email" as const, subject: "kindahired is paused on your computer", body: "x", sent_at: Date.parse("2026-11-28T10:00:00Z"), ok: 1, error: null, template: "offline" };
  const { items } = todayItems({ ins: adminInsights({ requests, people, seatsLeft: 1, now: NOW }), requests, seatsLeft: 1, snoozes: [], links: L, now: NOW, lastSent: new Map([["away", sent]]) });
  const away = items.find((i) => i.key === "person:away")!;
  assert.equal(away.reasons.at(-1), "You wrote to them on 28 Nov: kindahired is paused on your computer");
  assert.equal(away.actions[0].href, "/admin/people/away?note=offline#compose");
});

test("snoozed items leave the queue; handled ones come back when their reasons change", () => {
  const away = build().items.find((i) => i.key === "person:away")!;
  assert.ok(build([{ key: "person:away", until: NOW + D, text: null }]).hidden.some((i) => i.key === "person:away"));
  assert.ok(!build([{ key: "person:away", until: NOW + D, text: fingerprint(away) }]).items.some((i) => i.key === "person:away"));
  assert.ok(build([{ key: "person:away", until: NOW + D, text: "older reasons" }]).items.some((i) => i.key === "person:away"));
});

test("snooze times land at 9:00 in India", () => {
  const until = snoozeUntil("1d", Date.parse("2026-11-29T20:00:00Z"))!; // 01:30 on the 30th in India
  assert.equal(new Date(until).toISOString(), "2026-12-01T03:30:00.000Z");
  assert.equal(snoozeUntil("never"), null);
});

test("the page has Today, People, Access and Insights, and Today is the default", () => {
  const html = adminPage({ requests, people, seatsLeft: 1, now: NOW, links: L });
  assert.match(html, /<title>Today · kindahired admin/);
  assert.match(html, /href="\/admin\/people"/);
  assert.match(html, /Finish setting up broke@example\.com/);
  assert.match(html, /Mark handled/);
  assert.doesNotMatch(adminPage({ requests: [], people: [], now: NOW, links: L }), /First of/);
  assert.match(adminPage({ requests: [], people: [], now: NOW, links: L }), /All clear/);
});

test("the person page: stage, numbers against the hub, setup checklist and ready-made notes", async () => {
  const { notesFor } = await import("../src/hub/admin-today.ts");
  const ins = adminInsights({ requests, people, now: NOW });
  const away = ins.people.find((p) => p.id === "away")!;
  const offline = notesFor(away, L, NOW).find((n) => n.key === "offline")!;
  assert.match(offline.body, /hasn't checked in for 3 days, so kindahired is paused with 4 jobs waiting/);
  const html = adminPage({ requests, people, now: NOW, links: L, view: "person", person: { id: "away", messages: [], note: null, picked: "offline" } });
  assert.match(html, /<li class="now" aria-current="step">Applying<\/li>/);
  assert.match(html, /hub median/);
  assert.match(html, /Linked Telegram/);
  assert.match(html, /value="kindahired is paused on your computer"/);
  assert.match(html, /Telegram \(not linked\)/);
  assert.match(adminPage({ requests, people, now: NOW, view: "people" }), /href="\/admin\/people\/away"/);
});
