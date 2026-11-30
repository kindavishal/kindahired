import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { useMemoryDb } from "../src/db/index.ts";
import { checkConnection } from "../src/llm/check.ts";
import { providerFor } from "../src/llm/registry.ts";

const p = providerFor("openrouter");
const real = { structured: p.structured, research: p.research };
afterEach(() => { Object.assign(p, real); delete process.env.JH_PROVIDER; });

test("ai:check reports each call and passes when all three work", async () => {
  useMemoryDb();
  process.env.JH_PROVIDER = "openrouter";
  p.structured = (async (label: string) => (label === "check.quick" ? { sum: 5, word: "five" } : { sum: 12, word: "twelve" })) as typeof p.structured;
  p.research = (async () => "See https://nodejs.org/api/fs.html") as typeof p.research;
  const lines: string[] = [];
  assert.equal(await checkConnection((l) => lines.push(l)), true);
  assert.equal(lines.filter((l) => l.includes("ok ")).length, 3);
});

test("ai:check fails on a wrong answer and says how to fix the connection", async () => {
  useMemoryDb();
  process.env.JH_PROVIDER = "openrouter";
  p.structured = (async () => ({ sum: 4, word: "four" })) as typeof p.structured;
  p.research = (async () => { throw new Error("402 credit"); }) as typeof p.research;
  const lines: string[] = [];
  assert.equal(await checkConnection((l) => lines.push(l)), false);
  assert.ok(lines.some((l) => /FAIL\s+Quick model\s+expected 5/.test(l)));
  assert.ok(lines.some((l) => /FAIL\s+Web search\s+402 credit/.test(l)));
  assert.match(lines.at(-1)!, /key saved for OpenRouter/);
});
