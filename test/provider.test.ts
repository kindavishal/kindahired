import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { z } from "zod";
import { useMemoryDb } from "../src/db/index.ts";
import { llm, resetHaiku } from "../src/llm/client.ts";
import { providerId, strictSchema } from "../src/llm/provider.ts";
import { mainProvider, needsComputer, providerFor } from "../src/llm/registry.ts";

const saved = { ...process.env };
beforeEach(() => {
  useMemoryDb();
  resetHaiku();
  delete process.env.JH_PROVIDER;
  delete process.env.JH_QUICK;
  delete process.env.GEMINI_API_KEY;
  delete process.env.JH_CLAUDE_VIA;
});
afterEach(() => { process.env = { ...saved }; });

test("JH_PROVIDER picks the connection; unset or unknown means Claude Code", () => {
  assert.equal(providerId(), "claude-code");
  process.env.JH_PROVIDER = "OpenRouter";
  assert.equal(providerId(), "openrouter");
  process.env.JH_PROVIDER = "codex";
  assert.equal(mainProvider().id, "codex");
  process.env.JH_PROVIDER = "something-else";
  assert.equal(providerId(), "claude-code");
});

test("only CLI connections need the desktop app on the hub", () => {
  process.env.JH_CLAUDE_VIA = "worker";
  process.env.JH_PROVIDER = "openrouter";
  assert.equal(needsComputer(), false);
  process.env.JH_PROVIDER = "codex";
  assert.equal(needsComputer(), true);
  delete process.env.JH_CLAUDE_VIA;
  assert.equal(needsComputer(), false);
});

test("strictSchema requires every property and forbids extras, at every depth", () => {
  const schema = z.object({
    a: z.string(),
    b: z.string().nullable().optional(),
    list: z.array(z.object({ x: z.number(), y: z.string().nullable() })),
  });
  const js = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, any>;
  const s = strictSchema(js);
  assert.deepEqual(s.required, ["a", "b", "list"]);
  assert.equal(s.additionalProperties, false);
  assert.deepEqual(s.properties.list.items.required, ["x", "y"]);
  assert.equal(s.properties.list.items.additionalProperties, false);
  // The input is left alone.
  assert.notDeepEqual(js.required, s.required);
});

test("steps with no quick extra go to the chosen connection", async () => {
  process.env.JH_PROVIDER = "openrouter";
  const p = providerFor("openrouter");
  const real = { structured: p.structured, research: p.research };
  const seen: string[] = [];
  p.structured = (async (label: string, _s: unknown, _o: unknown, quick: boolean) => { seen.push(`${label}:${quick}`); return { ok: true }; }) as typeof p.structured;
  p.research = (async (label: string, _o: unknown, quick: boolean) => { seen.push(`${label}:${quick}`); return "found"; }) as typeof p.research;
  try {
    assert.deepEqual(await llm.structured("fit:1", z.object({ ok: z.boolean() }), { system: "s", prompt: "p" }), { ok: true });
    await llm.structured("posting.parse:1", z.object({ ok: z.boolean() }), { system: "s", prompt: "p" });
    assert.equal(await llm.research("people:1", { system: "s", prompt: "p" }), "found");
    assert.deepEqual(seen, ["fit:1:false", "posting.parse:1:true", "people:1:true"]);
  } finally {
    Object.assign(p, real);
  }
});
