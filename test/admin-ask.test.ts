import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { adminPage, searchContext, type PersonRow } from "../src/hub/admin-page.ts";
import { askAi, clearAskCache, snapshot } from "../src/hub/admin-ask.ts";
import type { AccessRequest } from "../src/hub/early-access.ts";
import type { EngineStats } from "../src/worker/stats.ts";

const D = 86_400_000;
const NOW = Date.parse("2026-12-15T09:00:00Z");
const stats = (o: Partial<EngineStats> = {}): EngineStats => ({ roles: { total: 9, last7d: 2, strong: 1, stretch: 1 }, packs: { built: 1, last7d: 0, failed: 0 }, applied: { total: 5, last7d: 2 }, interviewing: 0, offers: 0, outreach: { sent: 4, replied: 1 }, actions: { open: 0, overdue: 0 }, jobs24h: { done: 3, failed: 0, avgSeconds: 5 }, sources: { active: 1, failing: 0 }, lastActivity: new Date(NOW - 3_600_000).toISOString(), ...o });
const online = { lastSeen: new Date(NOW - 30_000).toISOString(), queued: 0 };
const people: PersonRow[] = [
  { id: "asha-k", email: "asha.k@example.com", telegram: true, app: online, stats: stats({ interviewing: 2 }) },
  { id: "bo", email: "bo@example.com", telegram: false, app: online, stats: stats({ applied: { total: 0, last7d: 0 } }) },
];
const requests: AccessRequest[] = people.map((p, i) => ({ id: i + 1, email: p.email, linkedin: "https://www.linkedin.com/in/secret-handle", created_at: NOW - 10 * D, status: "approved", decided_at: NOW - 10 * D, person: p.id, steps: null, telegram_message: null, verified: 1 }));
const ctx = () => searchContext({ requests, people, now: NOW });

beforeEach(() => clearAskCache());
/** The label the model sees for a person. */
const label = (id: string) => [...snapshot(ctx()).labels].find(([, v]) => v === id)![0];

/** A fake model: records what it was sent and answers with `reply`. */
function fakeFetch(reply: (url: string) => { status: number; body: unknown }) {
  const calls: { url: string; body: string }[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body ?? "") });
    const r = reply(String(url));
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}
const openrouterSays = (content: string) => ({ status: 200, body: { model: "google/gemma-4-31b-it:free", choices: [{ message: { content } }] } });

test("the model never sees who anyone is", () => {
  const { text, labels } = snapshot(ctx());
  assert.doesNotMatch(text, /asha|example\.com|secret-handle|"bo"/i);
  assert.match(text, /"who":"P1"/);
  assert.deepEqual([...labels.values()].sort(), ["asha-k", "bo"]);
});

test("an answer from OpenRouter's free models comes back with real people, and made-up labels are dropped", async () => {
  const { f, calls } = fakeFetch(() => openrouterSays(`Sure: {"title": "${label("bo")} hasn't applied anywhere yet", "text": "${label("asha-k")} is doing best.", "people": ["${label("bo")}", "P7"]}`));
  const a = await askAi("who is struggling the most?", ctx(), { fetch: f, env: { OPENROUTER_API_KEY: "k" } });
  assert.equal(a!.title, "bo@example.com hasn't applied anywhere yet");
  assert.equal(a!.text, "asha.k@example.com is doing best.");
  assert.deepEqual(a!.people!.map((p) => p.id), ["bo"]);
  assert.equal(a!.ai!.model, "google/gemma-4-31b-it:free");
  assert.equal(calls.length, 1);
  const sent = JSON.parse(calls[0].body);
  assert.match(sent.model, /:free$/);
  assert.ok(sent.models.every((m: string) => m.endsWith(":free") || m === "openrouter/free"));
  assert.doesNotMatch(calls[0].body, /example\.com|secret-handle/);
  // Asked again soon: from memory, not the model.
  await askAi("who is struggling the most?", ctx(), { fetch: f, env: { OPENROUTER_API_KEY: "k" } });
  assert.equal(calls.length, 1);
});

test("Gemini's free tier answers when OpenRouter can't; no key means no AI", async () => {
  const { f, calls } = fakeFetch((url) => url.includes("openrouter")
    ? { status: 429, body: { error: { message: "rate limited" } } }
    : { status: 200, body: { candidates: [{ content: { parts: [{ text: '{"title": "2 people are on the hub", "text": "", "people": []}' }] } }] } });
  const a = await askAi("what's the overall picture today?", ctx(), { fetch: f, env: { OPENROUTER_API_KEY: "k", GEMINI_API_KEY: "g" } });
  assert.equal(a!.title, "2 people are on the hub");
  assert.match(a!.ai!.model, /gemini/);
  assert.equal(calls.length, 2);
  assert.equal(await askAi("anything?", ctx(), { fetch: f, env: {} }), null);
  const broken = fakeFetch(() => ({ status: 500, body: { error: { message: "down" } } }));
  await assert.rejects(askAi("is anything broken?", ctx(), { fetch: broken.f, env: { OPENROUTER_API_KEY: "k" } }), /down/);
});

test("search offers Ask AI for a question it can't answer, and shows the AI answer marked as one", () => {
  const offered = adminPage({ requests, people, now: NOW, view: "search", q: "what should I improve first?", ai: { available: true } });
  assert.match(offered, /data-ask="what should I improve first\?"/);
  assert.match(offered, /Nobody's name or email is sent/);
  const noKey = adminPage({ requests, people, now: NOW, view: "search", q: "what should I improve first?", ai: { available: false } });
  assert.match(noKey, /add a free OpenRouter or Gemini key/);
  const answered = adminPage({ requests, people, now: NOW, view: "search", q: "what should I improve first?", ai: { available: true, answer: { title: "Get bo applying", people: [{ id: "bo", email: "bo@example.com", sub: "Finding roles" }], ai: { model: "m:free" } } } });
  assert.match(answered, /AI answer · m:free · check before acting on it/);
  assert.match(answered, /href="\/admin\/people\/bo"/);
});
