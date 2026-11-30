import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { z } from "zod";
import { useMemoryDb } from "../src/db/index.ts";
import { PlanUnavailableError } from "../src/llm/errors.ts";
import { openrouterAvailable, openrouterModels, openrouterProvider, openrouterQuickModels, resetOpenRouter } from "../src/llm/openrouter.ts";
import { RESEARCH_GUARD } from "../src/llm/providers.ts";

const schema = z.object({ ok: z.boolean(), note: z.string().nullable() });
const opts = { system: "sys", prompt: "go" };
const realFetch = globalThis.fetch;

type Call = { url: string; headers: Record<string, string>; body: any };
let calls: Call[] = [];
let replies: (() => Response)[] = [];

const ok = (content: string) => () => new Response(JSON.stringify({ model: "m", usage: {}, choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }), { status: 200 });
const fail = (status: number, message: string) => () => new Response(JSON.stringify({ error: { code: status, message } }), { status });

beforeEach(() => {
  useMemoryDb();
  resetOpenRouter();
  calls = [];
  replies = [ok('{"ok":true,"note":null}')];
  process.env.OPENROUTER_API_KEY = "or-test-key";
  process.env.JH_OPENROUTER_BACKOFF_MS = "1";
  delete process.env.JH_OPENROUTER_ZDR;
  delete process.env.OPENROUTER_FREE_ONLY;
  delete process.env.JH_OPENROUTER_MODEL;
  delete process.env.JH_OPENROUTER_QUICK_MODEL;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const next = replies.length > 1 ? replies.shift()! : replies[0];
    return next();
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ["OPENROUTER_API_KEY", "JH_OPENROUTER_BACKOFF_MS", "JH_OPENROUTER_ZDR", "JH_OPENROUTER_MODEL", "JH_OPENROUTER_QUICK_MODEL"]) delete process.env[k];
});

test("request goes to OpenRouter with the bearer and site headers", async () => {
  const r = await openrouterProvider.structured("t", schema, opts, false);
  assert.deepEqual(r, { ok: true, note: null });
  assert.equal(calls[0].url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(calls[0].headers.authorization, "Bearer or-test-key");
  assert.equal(calls[0].headers["HTTP-Referer"], "https://kindahired.com");
  assert.equal(calls[0].headers["X-Title"], "kindahired");
  assert.deepEqual(calls[0].body.messages, [{ role: "system", content: "sys" }, { role: "user", content: "go" }]);
  assert.equal(calls[0].body.max_tokens, 16000);
  assert.equal(calls[0].body.temperature, 0);
});

test("models lists keep their order, quick picks the quick list", async () => {
  await openrouterProvider.structured("t", schema, opts, false);
  assert.deepEqual(calls[0].body.models, openrouterModels());
  assert.equal(calls[0].body.models[0], "moonshotai/kimi-k3.1-pro");
  process.env.JH_OPENROUTER_QUICK_MODEL = "a/one, b/two ,c/three";
  await openrouterProvider.structured("t", schema, opts, true);
  assert.deepEqual(calls[1].body.models, ["a/one", "b/two", "c/three"]);
  assert.deepEqual(openrouterQuickModels(), ["a/one", "b/two", "c/three"]);
});

test("the schema is strict", async () => {
  await openrouterProvider.structured("t", schema, opts, false);
  const rf = calls[0].body.response_format;
  assert.equal(rf.type, "json_schema");
  assert.equal(rf.json_schema.name, "answer");
  assert.equal(rf.json_schema.strict, true);
  assert.equal(rf.json_schema.schema.additionalProperties, false);
  assert.deepEqual(rf.json_schema.schema.required, ["ok", "note"]);
  assert.equal(rf.json_schema.schema.$schema, undefined);
});

test("zero data retention is on by default and off with JH_OPENROUTER_ZDR=0", async () => {
  await openrouterProvider.structured("t", schema, opts, false);
  assert.deepEqual(calls[0].body.provider, { require_parameters: true, data_collection: "deny", zdr: true });
  process.env.JH_OPENROUTER_ZDR = "0";
  await openrouterProvider.structured("t", schema, opts, false);
  assert.deepEqual(calls[1].body.provider, { require_parameters: true });
});

test("effort maps to reasoning effort", async () => {
  for (const [effort, want] of [["low", "low"], ["medium", "medium"], ["high", "high"], ["xhigh", "high"]] as const) {
    await openrouterProvider.structured("t", schema, { ...opts, effort }, false);
    assert.equal(calls.at(-1)!.body.reasoning.effort, want);
  }
});

test("fenced JSON is parsed", async () => {
  replies = [ok('```json\n{"ok":true,"note":"hi"}\n```')];
  assert.deepEqual(await openrouterProvider.structured("t", schema, opts, false), { ok: true, note: "hi" });
});

test("an invalid answer is retried once with the error, then fails", async () => {
  replies = [ok('{"nope":1}'), ok('{"ok":false,"note":null}')];
  assert.deepEqual(await openrouterProvider.structured("t", schema, opts, false), { ok: false, note: null });
  assert.equal(calls.length, 2);
  assert.match(calls[1].body.messages[1].content, /Your last answer was invalid/);
  calls = [];
  replies = [ok("not json")];
  await assert.rejects(openrouterProvider.structured("t", schema, opts, false), /invalid answer twice/);
  assert.equal(calls.length, 2);
});

test("402 means plan unavailable and marks OpenRouter out", async () => {
  replies = [fail(402, "Insufficient credits")];
  assert.equal(openrouterAvailable(), true);
  await assert.rejects(openrouterProvider.structured("t", schema, opts, false), PlanUnavailableError);
  assert.equal(openrouterAvailable(), false);
  const before = calls.length;
  await assert.rejects(openrouterProvider.structured("t", schema, opts, false), PlanUnavailableError);
  assert.equal(calls.length, before);
});

test("401 means plan unavailable, 404 is a plain error", async () => {
  replies = [fail(401, "bad key")];
  await assert.rejects(openrouterProvider.structured("t", schema, opts, false), PlanUnavailableError);
  replies = [fail(404, "No endpoints found matching your data policy")];
  await assert.rejects(openrouterProvider.structured("t", schema, opts, false), (e: Error) => !(e instanceof PlanUnavailableError) && /No endpoints found/.test(e.message));
});

test("429 is retried and then succeeds; endless 429 is plan unavailable", async () => {
  replies = [fail(429, "slow down"), fail(429, "slow down"), ok('{"ok":true,"note":null}')];
  assert.deepEqual(await openrouterProvider.structured("t", schema, opts, false), { ok: true, note: null });
  assert.equal(calls.length, 3);
  calls = [];
  replies = [fail(429, "slow down")];
  await assert.rejects(openrouterProvider.structured("t", schema, opts, false), PlanUnavailableError);
  assert.equal(calls.length, 4);
});

test("5xx is retried, then a plain error", async () => {
  replies = [fail(502, "bad gateway")];
  await assert.rejects(openrouterProvider.structured("t", schema, opts, false), (e: Error) => !(e instanceof PlanUnavailableError) && /502/.test(e.message));
  assert.equal(calls.length, 3);
});

test("no key means plan unavailable and no request", async () => {
  delete process.env.OPENROUTER_API_KEY;
  assert.equal(openrouterAvailable(), false);
  await assert.rejects(openrouterProvider.structured("t", schema, opts, false), PlanUnavailableError);
  await assert.rejects(openrouterProvider.research("t", opts, false), PlanUnavailableError);
  assert.equal(calls.length, 0);
});

const responses = (text: string) => () => new Response(JSON.stringify({ model: "m", usage: {}, output: [{ type: "web_search_call" }, { type: "message", content: [{ type: "output_text", text }] }] }), { status: 200 });

test("research uses the Responses endpoint with both server tools, domains and the guard", async () => {
  replies = [responses("  found it  ")];
  const text = await openrouterProvider.research("t", { ...opts, maxSearches: 3, allowedDomains: ["example.com"] }, false);
  assert.equal(text, "found it");
  const b = calls[0].body;
  assert.equal(calls[0].url, "https://openrouter.ai/api/v1/responses");
  assert.equal(calls[0].headers.authorization, "Bearer or-test-key");
  assert.deepEqual(b.tools, [
    { type: "openrouter:web_search", parameters: { max_results: 5, max_uses: 3 } },
    { type: "openrouter:web_fetch", parameters: { allowed_domains: ["example.com"] } },
  ]);
  assert.ok(b.instructions.includes(RESEARCH_GUARD));
  assert.equal(b.input, "go");
  assert.equal(b.max_tool_calls, 11);
  assert.deepEqual(b.models, openrouterModels());
  assert.deepEqual(b.provider, { require_parameters: true, data_collection: "deny", zdr: true });
  assert.equal(b.reasoning.effort, "medium");
});

test("research reads a top-level output_text and defaults max_tool_calls", async () => {
  replies = [() => new Response(JSON.stringify({ output_text: "hi" }), { status: 200 })];
  assert.equal(await openrouterProvider.research("t", opts, true), "hi");
  assert.equal(calls[0].body.max_tool_calls, 16);
  assert.deepEqual(calls[0].body.models, openrouterQuickModels());
});

test("an account with no credits uses free models for every step", async () => {
  const { openrouterModels, openrouterQuickModels } = await import("../src/llm/openrouter.ts");
  const saved = { ...process.env };
  try {
    delete process.env.JH_OPENROUTER_MODEL;
    delete process.env.JH_OPENROUTER_QUICK_MODEL;
    process.env.OPENROUTER_FREE_ONLY = "1";
    for (const m of [...openrouterModels(), ...openrouterQuickModels()]) assert.match(m, /:free$|^openrouter\/free$/);
    delete process.env.OPENROUTER_FREE_ONLY;
    assert.ok(openrouterModels().some((m) => !m.endsWith(":free")));
  } finally {
    process.env = saved;
  }
});

test("free-only accounts keep the no-storage rule but not zero retention, which no free model offers", async () => {
  process.env.OPENROUTER_FREE_ONLY = "1";
  await openrouterProvider.structured("t", schema, opts, false);
  assert.deepEqual(calls[0].body.provider, { require_parameters: true, data_collection: "deny" });
});

test("when no provider can hold a strict schema, it asks for plain JSON with the schema in the instructions", async () => {
  replies = [fail(404, "No endpoints found that can handle the requested parameters."), ok('{"ok":true,"note":null}')];
  assert.deepEqual(await openrouterProvider.structured("t", schema, opts, true), { ok: true, note: null });
  assert.equal(calls[0].body.response_format.type, "json_schema");
  assert.deepEqual(calls[1].body.response_format, { type: "json_object" });
  assert.match(calls[1].body.messages[0].content, /matching this JSON Schema/);
});

test("free-only accounts wait longer on busy free models, then say why the work is waiting", async () => {
  process.env.OPENROUTER_FREE_ONLY = "1";
  replies = [fail(429, "busy"), fail(429, "busy"), fail(429, "busy"), fail(429, "busy"), ok('{"ok":true,"note":null}')];
  assert.deepEqual(await openrouterProvider.structured("t", schema, opts, true), { ok: true, note: null });
  calls = [];
  replies = [fail(429, "busy")];
  await assert.rejects(openrouterProvider.structured("t", schema, opts, true), /free models are busy/);
  assert.equal(calls.length, 7);
});
