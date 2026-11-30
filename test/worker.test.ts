import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { once } from "node:events";
import { after, before, beforeEach, test } from "node:test";
import { z } from "zod";
import { kvSet, useMemoryDb } from "../src/db/index.ts";
import type { ClaudeResult } from "../src/llm/claude-code.ts";
import { claudeResearch, claudeStructured, PlanUnavailableError } from "../src/llm/providers.ts";
import { isAccountError } from "../src/jobs.ts";
import { refusedArgs, refusedCodexArgs, startWorker, type CodexSpawner, type Spawner } from "../src/worker/client.ts";
import { codexProvider } from "../src/llm/codex.ts";
import { createServer } from "node:http";
import { claimJob, completeJob, enqueueCli, enqueueClaude, workerOnline, workerStatus, WorkerOfflineError } from "../src/worker/queue.ts";
import { startServer } from "../src/web/server.ts";
import { describeStep } from "../src/worker/describe.ts";
import { upsertOpportunity } from "../src/db/opportunities.ts";

const TOKEN = "test-worker-token";
let server: Server;
let hub = "";

before(async () => {
  process.env.JH_WORKER_TOKEN = TOKEN;
  // Claude Code must never really run here.
  process.env.JH_CLAUDE_BIN = "/nonexistent/claude";
  server = startServer(0);
  await once(server, "listening");
  hub = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  useMemoryDb();
  delete process.env.JH_CLAUDE_VIA;
  delete process.env.JH_WORKER_GRACE_MS;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 3000) {
  const until = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > until) throw new Error("timed out waiting");
    await sleep(10);
  }
}

function fakeClaude(answer: Partial<ClaudeResult> = {}) {
  const calls: { args: string[]; prompt: string }[] = [];
  const spawn: Spawner = async (args, prompt) => {
    calls.push({ args, prompt });
    return { is_error: false, result: "Found it.", structured_output: { ok: true }, ...answer };
  };
  return { calls, spawn };
}

async function withWorker<T>(spawn: Spawner, fn: () => Promise<T>): Promise<T> {
  const worker = startWorker({ hub, token: TOKEN, spawn, claimWaitMs: 200, backoffMs: 50 });
  try {
    await waitFor(() => workerOnline());
    return await fn();
  } finally {
    await worker.stop();
  }
}

test("a Claude step on the hub goes through the desktop worker and back", async () => {
  process.env.JH_CLAUDE_VIA = "worker";
  const fake = fakeClaude();
  await withWorker(fake.spawn, async () => {
    const out = await claudeStructured("test.step", z.object({ ok: z.boolean() }), { system: "Be brief.", prompt: "Is it ok?" });
    assert.deepEqual(out, { ok: true });
    const text = await claudeResearch("test.research", { system: "Look it up.", prompt: "Who's hiring?" });
    assert.equal(text, "Found it.");
  });
  assert.equal(fake.calls.length, 2);
  assert.equal(fake.calls[0].prompt, "Is it ok?");
  assert.deepEqual(fake.calls[0].args.slice(0, 7), ["-p", "--output-format", "json", "--no-session-persistence", "--strict-mcp-config", "--setting-sources", ""]);
  assert.ok(fake.calls[1].args.includes("--allowedTools"));
  const s = workerStatus();
  assert.equal(s.queued + s.claimed, 0);
  assert.ok(s.lastSeen);
});

test("the desktop app is told what each job is doing, in plain words", async () => {
  process.env.JH_CLAUDE_VIA = "worker";
  kvSet("worker.lastSeen", new Date().toISOString());
  const o = upsertOpportunity("Toast (APAC)", "Program Manager", { status: "ready" });
  assert.equal(describeStep(`resume:${o.id}`), "Writing your resume for Toast");
  assert.equal(describeStep("resume:999999"), "Writing a resume");
  assert.equal(describeStep("something.new"), "Preparing something for you");
  const answer = claudeStructured(`fit:${o.id}`, z.object({ ok: z.boolean() }), { system: "Be brief.", prompt: "Fit?" });
  const job = await claimJob(1000);
  assert.equal(job?.title, "Checking how well you fit Toast");
  completeJob(job!.id, { result: { is_error: false, result: "", structured_output: { ok: true } } as ClaudeResult });
  assert.deepEqual(await answer, { ok: true });
});

test("a plan problem on the computer comes back as PlanUnavailableError", async () => {
  const spawn: Spawner = async () => { throw new PlanUnavailableError("usage limit reached"); };
  await withWorker(spawn, async () => {
    await assert.rejects(enqueueClaude(["-p"], "hi", 5000), (err) => err instanceof PlanUnavailableError && /usage limit/.test(err.message));
  });
});

test("with no worker seen for 3 minutes, Claude steps pause as computer offline", async () => {
  await assert.rejects(enqueueClaude(["-p"], "hi", 5000), WorkerOfflineError);
  kvSet("worker.lastSeen", new Date(Date.now() - 4 * 60_000).toISOString());
  const err = await enqueueClaude(["-p"], "hi", 5000).catch((e) => e);
  assert.ok(err instanceof WorkerOfflineError);
  assert.ok(err instanceof PlanUnavailableError);
  assert.ok(isAccountError(err), "the pack and summary queues pause on it");
  assert.match(err.message, /computer is offline/);
  assert.equal(workerStatus().queued, 0, "nothing was queued");
});

test("arguments outside the allow-list are refused and never run", async () => {
  assert.equal(refusedArgs(["-p", "--tools", "", "--effort", "medium"]), null);
  assert.equal(refusedArgs(["--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch", "WebFetch", "--model", "haiku"]), null);
  assert.match(refusedArgs(["-p", "--dangerously-skip-permissions"])!, /isn't allowed/);
  assert.match(refusedArgs(["--tools", "Bash"])!, /WebSearch and WebFetch/);
  assert.match(refusedArgs(["--allowedTools", "WebSearch", "Bash(rm *)"])!, /WebSearch and WebFetch/);
  assert.match(refusedArgs(["--model", "--add-dir"])!, /no value/);
  assert.match(refusedArgs(["-p", "do something"])!, /isn't allowed/);
  assert.ok(refusedArgs("-p"));

  const fake = fakeClaude();
  await withWorker(fake.spawn, async () => {
    for (const args of [["-p", "--dangerously-skip-permissions"], ["--tools", "Bash"], ["--allowedTools", "WebFetch", "Write"], ["--mcp-config", "x.json"]]) {
      await assert.rejects(enqueueClaude(args, "hi", 5000), /refused args/);
    }
  });
  assert.equal(fake.calls.length, 0);
});

test("a claim that doesn't finish in time goes back once, then fails", async () => {
  process.env.JH_WORKER_GRACE_MS = "0";
  kvSet("worker.lastSeen", new Date().toISOString());
  const answer = enqueueClaude(["-p"], "slow one", 100);
  const outcome = answer.catch((e: Error) => e);
  const first = await claimJob(0);
  assert.equal(first?.prompt, "slow one");
  assert.equal(first?.timeoutMs, 100);
  await waitFor(() => workerStatus().queued === 1);
  const second = await claimJob(0);
  assert.equal(second?.id, first!.id);
  const err = await outcome;
  assert.ok(err instanceof Error);
  assert.match(err.message, /didn't finish/);
  assert.equal(completeJob(first!.id, { result: { is_error: false, result: "late" } }), false, "a late answer is ignored");
  assert.deepEqual(await claimJob(0), null);
});

test("worker endpoints need the right bearer token", async () => {
  const status = (headers: Record<string, string>) => fetch(new URL("worker/status", hub), { headers });
  assert.equal((await status({})).status, 401);
  assert.equal((await status({ authorization: "Bearer wrong" })).status, 401);
  assert.equal((await status({ authorization: `Bearer ${TOKEN}x` })).status, 401);
  assert.equal((await fetch(new URL("worker/claim", hub), { method: "POST", headers: { authorization: "Bearer wrong" } })).status, 401);
  const ok = await status({ authorization: `Bearer ${TOKEN}` });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { queued: 0, claimed: 0, lastSeen: null });

  const worker = startWorker({ hub, token: "wrong", spawn: fakeClaude().spawn, claimWaitMs: 100, backoffMs: 50 });
  await waitFor(() => worker.status().state === "unauthorized");
  await worker.stop();
  assert.equal(workerOnline(), false, "a refused worker doesn't count as seen");
});

test("the desktop app's menu counts arrive at /worker/usage; only known desktop features are kept", async () => {
  const { usageSince } = await import("../src/db/usage.ts");
  const post = (body: unknown, token = TOKEN) => fetch(new URL("worker/usage", hub), {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await post({ counts: { "desktop.pause": 1 } }, "wrong")).status, 401);
  const res = await post({ counts: { "desktop.pause": 2, "desktop.open": 99999, "view.home": 5, "desktop.nope": 1, "desktop.quit": -3 } });
  assert.deepEqual(await res.json(), { ok: true, recorded: 502 });
  const rows = usageSince(new Date(Date.now() - 86_400_000).toISOString()).filter((r) => r.channel === "desktop");
  assert.deepEqual(rows.map((r) => [r.feature, r.n]).sort(), [["desktop.open", 500], ["desktop.pause", 2]]);
});

const codexArgs = (extra: string[] = []) => [
  "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "--ignore-user-config", "--ignore-rules",
  "-m", "some-model", "-c", 'model_reasoning_effort="high"', ...extra, "-",
];

test("a Codex step goes through the worker with its cli, and the answer comes back", async () => {
  process.env.JH_CLAUDE_VIA = "worker";
  const calls: { args: string[]; prompt: string }[] = [];
  const spawnCodex: CodexSpawner = async (args, prompt) => { calls.push({ args, prompt }); return { text: '{"ok":true}', usage: { output_tokens: 1 } }; };
  const claude = fakeClaude();
  const worker = startWorker({ hub, token: TOKEN, spawn: claude.spawn, spawnCodex, claimWaitMs: 200, backoffMs: 50 });
  try {
    await waitFor(() => workerOnline());
    const out = await codexProvider.structured("test.step", z.object({ ok: z.boolean() }), { system: "Be brief.", prompt: "Is it ok?" }, false);
    assert.deepEqual(out, { ok: true });
    const text = await codexProvider.research("test.research", { system: "Look it up.", prompt: "Who?" }, false);
    assert.equal(text, '{"ok":true}');
  } finally {
    await worker.stop();
  }
  assert.equal(claude.calls.length, 0, "Claude Code didn't run");
  assert.equal(calls.length, 2);
  assert.ok(calls[0].args.includes("--output-schema-json"));
  assert.ok(calls[0].prompt.includes("<task>"));
  assert.equal(refusedCodexArgs(calls[0].args), null);
  assert.equal(refusedCodexArgs(calls[1].args), null);
});

test("a queued job keeps its cli through claim and complete", async () => {
  kvSet("worker.lastSeen", new Date().toISOString());
  const codex = enqueueCli("codex", codexArgs(), "hi", 5000, "Reading something");
  const claude = enqueueClaude(["-p"], "hello", 5000);
  const a = await claimJob(1000);
  const b = await claimJob(1000);
  assert.equal(a?.cli, "codex");
  assert.deepEqual(a?.args, codexArgs());
  assert.equal(b?.cli, "claude");
  assert.equal(completeJob(a!.id, { result: { text: "done", usage: { n: 1 } } }), true);
  assert.equal(completeJob(b!.id, { result: { is_error: false, result: "ok" } }), true);
  assert.deepEqual(await codex, { text: "done", usage: { n: 1 } });
  assert.deepEqual(await claude, { is_error: false, result: "ok" });
});

test("the hub accepts a Codex result at /worker/complete", async () => {
  kvSet("worker.lastSeen", new Date().toISOString());
  const answer = enqueueCli("codex", codexArgs(), "hi", 5000);
  const job = await claimJob(1000);
  const res = await fetch(new URL("worker/complete", hub), {
    method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ id: job!.id, result: { text: "fine" } }),
  });
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual(await answer, { text: "fine" });
});

test("Codex arguments are checked against their own strict allow-list", () => {
  assert.equal(refusedCodexArgs(codexArgs()), null);
  assert.equal(refusedCodexArgs(codexArgs(["-c", 'web_search="live"'])), null);
  assert.equal(refusedCodexArgs(codexArgs(["--output-schema-json", '{"type":"object"}'])), null);
  assert.equal(refusedCodexArgs(["exec", "--model", "m", "-"]), null);
  assert.match(refusedCodexArgs(["exec", "--sandbox", "danger-full-access", "-"])!, /read-only/);
  assert.match(refusedCodexArgs(["exec", "-c", "shell=bash", "-"])!, /-c may only/);
  assert.match(refusedCodexArgs(["exec", "-c", 'model_reasoning_effort="extreme"', "-"])!, /-c may only/);
  assert.match(refusedCodexArgs(["exec", "--dangerously-bypass-approvals-and-sandbox", "-"])!, /isn't allowed/);
  assert.match(refusedCodexArgs(["exec", "--full-auto", "-"])!, /isn't allowed/);
  assert.match(refusedCodexArgs(["exec", "--add-dir", "/", "-"])!, /isn't allowed/);
  assert.match(refusedCodexArgs(["exec", "-m", "--sandbox"])!, /no value/);
  assert.match(refusedCodexArgs(["exec", "--output-schema-json", "{nope", "-"])!, /JSON/);
  assert.match(refusedCodexArgs(["exec", "-", "--json"])!, /last/);
  assert.match(refusedCodexArgs(["exec", "do something"])!, /isn't allowed/);
  assert.ok(refusedCodexArgs("exec"));
  // Claude Code's allow-list doesn't let Codex arguments through.
  assert.ok(refusedArgs(codexArgs()));
  assert.ok(refusedArgs(["exec"]));
  assert.ok(refusedArgs(["-p", "--sandbox", "read-only"]));
});

test("a Codex job with refused or unknown arguments never runs", async () => {
  const claude = fakeClaude();
  const codexCalls: string[][] = [];
  const spawnCodex: CodexSpawner = async (args) => { codexCalls.push(args); return { text: "x" }; };
  const worker = startWorker({ hub, token: TOKEN, spawn: claude.spawn, spawnCodex, claimWaitMs: 200, backoffMs: 50 });
  try {
    await waitFor(() => workerOnline());
    await assert.rejects(enqueueCli("codex", ["exec", "--sandbox", "danger-full-access", "-"], "hi", 5000), /refused args/);
    await assert.rejects(enqueueCli("codex", ["-p", "--tools", ""], "hi", 5000), /refused args/);
    await assert.rejects(enqueueCli("claude", codexArgs(), "hi", 5000), /refused args/);
  } finally {
    await worker.stop();
  }
  assert.equal(claude.calls.length, 0);
  assert.equal(codexCalls.length, 0);
});

test("a job from an older hub with no cli runs as Claude Code", async () => {
  const completed: Record<string, unknown>[] = [];
  let handed = false;
  const old = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/worker/claim") {
        const job = handed ? null : { id: 7, args: ["-p", "--effort", "low"], prompt: "legacy", timeoutMs: 5000 };
        handed = true;
        return res.end(JSON.stringify({ job }));
      }
      if (req.url === "/worker/complete") completed.push(JSON.parse(body));
      res.end("{}");
    });
  });
  old.listen(0);
  await once(old, "listening");
  const claude = fakeClaude();
  const worker = startWorker({
    hub: `http://127.0.0.1:${(old.address() as AddressInfo).port}/`, token: TOKEN, spawn: claude.spawn,
    spawnCodex: async () => { throw new Error("must not run"); }, claimWaitMs: 100, backoffMs: 50,
  });
  try {
    await waitFor(() => completed.length > 0);
  } finally {
    await worker.stop();
    old.closeAllConnections();
    old.close();
  }
  assert.equal(claude.calls.length, 1);
  assert.equal(claude.calls[0].prompt, "legacy");
  assert.equal((completed[0].result as ClaudeResult).result, "Found it.");
});
