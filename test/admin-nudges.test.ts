import assert from "node:assert/strict";
import { test } from "node:test";
import { adminInsights, type PersonRow } from "../src/hub/admin-page.ts";
import { fill, setupNudges, varsFor } from "../src/hub/admin-nudges.ts";
import type { SentMessage } from "../src/hub/admin-messages.ts";
import type { AccessRequest } from "../src/hub/early-access.ts";
import { noteMail } from "../src/hub/emails.ts";

const H = 3_600_000, D = 24 * H;
const T0 = Date.parse("2026-11-01T06:00:00Z");
const L = { site: "https://site.example", hub: "https://hub.example" };
const req = (person: string, decided: number): AccessRequest => ({ id: 1, email: `${person}@example.com`, linkedin: "x", created_at: decided - H, status: "approved", decided_at: decided, person, steps: null, telegram_message: null, verified: 1 });
const row = (id: string, o: Partial<PersonRow> = {}): PersonRow => ({ id, email: `${id}@example.com`, telegram: false, app: { lastSeen: null, queued: 0 }, stats: null, ...o });
const msg = (person: string, at: number, template: string | null): SentMessage => ({ id: 0, person, channel: "email", subject: "s", body: "b", sent_at: at, ok: 1, error: null, template });

const due = (rows: PersonRow[], sent: SentMessage[], now: number, stopped = new Set<string>()) =>
  setupNudges({ people: adminInsights({ requests: [], people: rows, now }).people, requests: rows.map((r) => req(r.id, T0)), sent, stopped, now });

test("app nudges go out on day 1, 4 and 10, then stop", () => {
  const p = [row("ben")];
  assert.equal(due(p, [], T0 + 12 * H).due.length, 0);
  assert.deepEqual(due(p, [], T0 + 1 * D).due.map((d) => d.template), ["setup-app-1"]);
  const one = [msg("ben", T0 + 1 * D, "setup-app-1")];
  assert.equal(due(p, one, T0 + 3 * D).due.length, 0);
  assert.deepEqual(due(p, one, T0 + 4 * D).due.map((d) => d.template), ["setup-app-2"]);
  const two = [...one, msg("ben", T0 + 4 * D, "setup-app-2")];
  assert.equal(due(p, two, T0 + 9 * D).due.length, 0);
  assert.deepEqual(due(p, two, T0 + 10 * D).due.map((d) => d.template), ["setup-app-3"]);
  const three = [...two, msg("ben", T0 + 10 * D, "setup-app-3")];
  const after = due(p, three, T0 + 30 * D);
  assert.equal(after.due.length, 0);
  assert.equal(after.states[0].blocked, "had all 3 nudges");
});

test("no nudge within 3 days of anything else, to someone who stopped emails, or whose engine is down", () => {
  const p = [row("ben")];
  assert.equal(due(p, [msg("ben", T0 + 1 * D - H, null)], T0 + 1 * D).due.length, 0);
  assert.equal(due(p, [msg("ben", T0 + 1 * D - H, null)], T0 + 4 * D).due.length, 1);
  assert.equal(due(p, [], T0 + 2 * D, new Set(["ben@example.com"])).due.length, 0);
  assert.equal(due([row("ben", { app: null })], [], T0 + 2 * D).due.length, 0);
});

test("Telegram gets one nudge, after the app is in", () => {
  const p = [row("fay", { app: { lastSeen: new Date(T0 + 3 * D).toISOString(), queued: 0 } })];
  assert.equal(due(p, [], T0 + 2 * D).due.length, 0);
  assert.deepEqual(due(p, [], T0 + 3 * D + H).due.map((d) => d.template), ["setup-telegram-1"]);
  assert.equal(due(p, [msg("fay", T0 + 3 * D + H, "setup-telegram-1")], T0 + 20 * D).due.length, 0);
  // Done once linked.
  assert.equal(due([row("fay", { telegram: true, app: { lastSeen: new Date(T0).toISOString(), queued: 0 } })], [], T0 + 5 * D).states.length, 0);
});

test("placeholders fill per person and a blank one leaves no stray space", () => {
  const p = adminInsights({ requests: [], people: [row("ben", { app: { lastSeen: new Date(T0 - 2 * D).toISOString(), queued: 0 } })], now: T0 }).people[0];
  const vars = varsFor(p, req("ben", T0 - D), L, T0, { ADMIN_SIGNOFF: "Sam" });
  assert.equal(fill("Paused for {offline_days}{jobs_waiting}. Joined {joined}.{signoff}", vars), "Paused for 2 days. Joined yesterday.\n\nSam");
  assert.equal(fill("Hi {unknown}", vars), "Hi {unknown}");
});

test("a note reads like a personal email: no logo, replies to the hub address, a stop link only for groups", () => {
  const one = noteMail("a@example.com", "Hello", "Hi,\n\nSee https://site.example/x?a=1&b=2", { replyTo: "hired@kindavishal.dev" });
  assert.equal(one.replyTo, "hired@kindavishal.dev");
  assert.doesNotMatch(one.html, /<img/);
  assert.match(one.html, /<a href="https:\/\/site\.example\/x\?a=1&#38;b=2">/);
  assert.doesNotMatch(one.text, /Don't want/);
  const group = noteMail("a@example.com", "Hello", "Hi,", { stop: "https://hub.example/emails/stop?e=a&t=1" });
  assert.match(group.html, /Stop them/);
  assert.equal(group.headers?.["List-Unsubscribe"], "<https://hub.example/emails/stop?e=a&t=1>");
});
