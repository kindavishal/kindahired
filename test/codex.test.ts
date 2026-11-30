import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { z } from "zod";
import { useMemoryDb } from "../src/db/index.ts";
import { codexProvider } from "../src/llm/codex.ts";
import { agentDir } from "../src/llm/claude-code.ts";
import { PlanUnavailableError } from "../src/llm/errors.ts";
import { RESEARCH_GUARD } from "../src/llm/providers.ts";

const schema = z.object({ ok: z.boolean(), note: z.string().nullable() });
const opts = { system: "Be brief.", prompt: "Is it ok?" };

const root = mkdtempSync(path.join(tmpdir(), "codex-"));
const dir = path.join(root, "run");
const fake = path.join(root, "codex");
const file = (n: string) => path.join(dir, n);
// Each call records its arguments, stdin, key and schema file, then prints out.<call number>.
writeFileSync(fake, `#!/bin/sh
D="${dir}"
N=$(( $(cat "$D/count" 2>/dev/null || echo 0) + 1 ))
echo $N > "$D/count"
printf '%s\\n' "$@" > "$D/args.$N"
cat > "$D/stdin.$N"
echo "key=$OPENAI_API_KEY codex=$CODEX_API_KEY" > "$D/env.$N"
while [ $# -gt 0 ]; do
  if [ "$1" = "--output-schema" ]; then echo "$2" > "$D/schemapath.$N"; cp "$2" "$D/schema.$N"; fi
  shift
done
cat "$D/out.$N"
exit $(cat "$D/exit.$N" 2>/dev/null || echo 0)
`);
chmodSync(fake, 0o755);

const ev = (o: unknown) => JSON.stringify(o);
const answer = (text: string) => [
  ev({ type: "thread.started", thread_id: "t" }),
  ev({ type: "turn.started" }),
  ev({ type: "item.completed", item: { id: "1", type: "agent_message", text } }),
  ev({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 2 } }),
].join("\n") + "\n";
const reply = (n: number, out: string, exit = 0) => {
  writeFileSync(file(`out.${n}`), out);
  writeFileSync(file(`exit.${n}`), String(exit));
};
const args = (n = 1) => readFileSync(file(`args.${n}`), "utf8").trimEnd().split("\n");
const stdin = (n = 1) => readFileSync(file(`stdin.${n}`), "utf8");

beforeEach(() => {
  useMemoryDb();
  rmSync(dir, { recursive: true, force: true });
  rmSync(agentDir(), { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  process.env.JH_CODEX_BIN = fake;
  for (const k of ["JH_CODEX_MODEL", "JH_CODEX_QUICK_MODEL", "JH_CODEX_BILLING", "JH_CLAUDE_VIA"]) delete process.env[k];
  process.env.OPENAI_API_KEY = "sk-openai";
  process.env.CODEX_API_KEY = "sk-codex";
});
afterEach(() => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.CODEX_API_KEY;
  delete process.env.JH_CODEX_BIN;
});


test("codex runs read-only with the safety flags, the prompt on stdin and a schema file that is removed after", async () => {
  reply(1, answer('{"ok":true,"note":null}'));
  const out = await codexProvider.structured("test.step", schema, opts, false);
  assert.deepEqual(out, { ok: true, note: null });
  const a = args();
  assert.deepEqual(a.slice(0, 8), ["exec", "--json", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "--ignore-user-config", "--ignore-rules"]);
  assert.equal(a[a.length - 1], "-");
  assert.ok(!a.includes("-m"), "no model flag unless one is set");
  assert.equal(stdin(), "<instructions>\nBe brief.\n</instructions>\n\n<task>\nIs it ok?\n</task>");
  const sent = JSON.parse(readFileSync(file("schema.1"), "utf8"));
  assert.equal(sent.additionalProperties, false);
  assert.deepEqual(sent.required, ["ok", "note"]);
  assert.equal(sent.$schema, undefined);
  const where = readFileSync(file("schemapath.1"), "utf8").trim();
  assert.ok(where.startsWith(path.resolve(agentDir())));
  assert.equal(existsSync(where), false, "the schema file is deleted");
  assert.deepEqual(readdirSync(agentDir()), []);
});

test("effort and model flags", async () => {
  reply(1, answer('{"ok":true,"note":"x"}'));
  await codexProvider.structured("test.step", schema, { ...opts, effort: "xhigh" }, false);
  assert.ok(args().join(" ").includes('-c model_reasoning_effort="xhigh"'));
  reply(2, answer('{"ok":true,"note":"x"}'));
  await codexProvider.structured("test.step", schema, opts, false);
  assert.ok(args(2).join(" ").includes('-c model_reasoning_effort="medium"'));

  process.env.JH_CODEX_MODEL = "big-model";
  process.env.JH_CODEX_QUICK_MODEL = "small-model";
  reply(3, answer('{"ok":true,"note":"x"}'));
  await codexProvider.structured("test.step", schema, opts, false);
  assert.deepEqual(args(3).slice(8, 10), ["-m", "big-model"]);
  reply(4, answer('{"ok":true,"note":"x"}'));
  await codexProvider.structured("test.step", schema, opts, true);
  assert.deepEqual(args(4).slice(8, 10), ["-m", "small-model"]);
});

test("API keys are stripped by default and kept with JH_CODEX_BILLING=key", async () => {
  reply(1, answer('{"ok":true,"note":null}'));
  await codexProvider.structured("test.step", schema, opts, false);
  assert.equal(readFileSync(file("env.1"), "utf8").trim(), "key= codex=");
  process.env.JH_CODEX_BILLING = "key";
  reply(2, answer('{"ok":true,"note":null}'));
  await codexProvider.structured("test.step", schema, opts, false);
  assert.equal(readFileSync(file("env.2"), "utf8").trim(), "key=sk-openai codex=sk-codex");
});

test("fenced JSON is accepted; an invalid answer gets one retry with the error", async () => {
  reply(1, answer('```json\n{"ok":true,"note":null}\n```'));
  assert.deepEqual(await codexProvider.structured("test.step", schema, opts, false), { ok: true, note: null });

  reply(2, answer('{"ok":"yes"}'));
  reply(3, answer('{"ok":false,"note":"fixed"}'));
  assert.deepEqual(await codexProvider.structured("test.step", schema, opts, false), { ok: false, note: "fixed" });
  assert.match(stdin(3), /Your last answer was invalid/);

  reply(4, answer("nope"));
  reply(5, answer("still nope"));
  await assert.rejects(codexProvider.structured("test.step", schema, opts, false), /invalid answer twice/);
});

test("a usage limit or sign-in problem is PlanUnavailableError; other failures are plain errors", async () => {
  reply(1, [ev({ type: "turn.started" }), ev({ type: "turn.failed", error: { message: "You've hit your usage limit. Try again later." } })].join("\n") + "\n", 1);
  await assert.rejects(codexProvider.research("test.research", opts, false), (e) => e instanceof PlanUnavailableError && /usage limit/.test((e as Error).message));
  reply(2, ev({ type: "error", message: "Not logged in. Run codex login." }) + "\n", 1);
  await assert.rejects(codexProvider.research("test.research", opts, false), PlanUnavailableError);
  reply(3, [ev({ type: "turn.failed", error: { message: "model exploded" } })].join("\n") + "\n", 1);
  await assert.rejects(codexProvider.research("test.research", opts, false), (e) => !(e instanceof PlanUnavailableError) && /model exploded/.test((e as Error).message));
});

test("a missing codex program is PlanUnavailableError", async () => {
  process.env.JH_CODEX_BIN = path.join(root, "nope");
  await assert.rejects(codexProvider.research("test.research", opts, false), (e) => e instanceof PlanUnavailableError && /Couldn't start Codex/.test((e as Error).message));
});

test("research turns on web search and puts the guard in the instructions", async () => {
  reply(1, answer("  Found three roles.  "));
  const text = await codexProvider.research("test.research", { system: "Look it up.", prompt: "Who's hiring?" }, false);
  assert.equal(text, "Found three roles.");
  const a = args();
  assert.ok(a.join(" ").includes('-c web_search="live"'));
  assert.ok(!a.includes("--output-schema"));
  assert.ok(stdin().includes(RESEARCH_GUARD));
  assert.ok(stdin().includes("Look it up."));
  assert.ok(stdin().includes("<task>\nWho's hiring?\n</task>"));
});
