import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "jh-setup-ai-"));
process.env.JH_DATA_DIR = dataDir;
delete process.env.JH_PROVIDER;
delete process.env.OPENROUTER_API_KEY;

const { useMemoryDb } = await import("../src/db/index.ts");
const { startServer } = await import("../src/web/server.ts");
const { setRestart, envValues } = await import("../src/web/setup-keys.ts");
const { aiDone } = await import("../src/web/setup-ai.ts");
const { setupStatus } = await import("../src/web/setup.ts");

let server: Server;
let base = "";
let restarts = 0;
const envPath = path.join(dataDir, ".env");
const KEY = "sk-or-v1-" + "0123456789abcdef".repeat(4);

// OpenRouter's key check is answered here; every other request goes out for real (to the test server).
const realFetch = globalThis.fetch;
let keyStatus = 200;
let keyData: Record<string, unknown> = { label: "kindahired", limit_remaining: null, is_free_tier: false };
let keyChecks = 0;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://openrouter.ai/")) {
    keyChecks++;
    return new Response(JSON.stringify({ data: keyData }), { status: keyStatus });
  }
  return realFetch(input, init);
}) as typeof fetch;

before(async () => {
  server = startServer(0);
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setRestart(() => { restarts++; });
});
after(() => {
  globalThis.fetch = realFetch;
  setRestart();
  server.closeAllConnections();
  server.close();
  rmSync(dataDir, { recursive: true, force: true });
});
beforeEach(() => {
  useMemoryDb();
  process.env.JH_HUB = "1";
  restarts = 0;
  keyStatus = 200;
  keyData = { label: "kindahired", limit_remaining: null, is_free_tier: false };
  keyChecks = 0;
  if (existsSync(envPath)) rmSync(envPath);
});

process.env.HUB_GATEWAY_SECRET = "gw-test-secret";
const GW = { "x-kindahired-gateway": "gw-test-secret" };
const get = (p: string) => fetch(base + p, { redirect: "manual", headers: GW });
const post = (p: string, form: Record<string, string>) =>
  fetch(base + p, {
    method: "POST", redirect: "manual",
    headers: { ...GW, "content-type": "application/x-www-form-urlencoded", origin: base },
    body: new URLSearchParams(form).toString(),
  });
const saved = () => envValues(existsSync(envPath) ? readFileSync(envPath, "utf8") : "");

test("the page explains all three connections with the providers' own commands", async () => {
  const html = await (await get("/setup/ai")).text();
  for (const id of ["claude-code", "codex", "openrouter"]) assert.match(html, new RegExp(`class="ai-option[^"]*" data-id="${id}"`));
  // Claude Code
  assert.match(html, /curl -fsSL https:\/\/claude\.ai\/install\.sh \| bash/);
  assert.match(html, /irm https:\/\/claude\.ai\/install\.ps1 \| iex/);
  assert.match(html, /claude --version/);
  assert.match(html, /free plan doesn&#39;t include Claude Code|free plan doesn't include Claude Code/);
  // Codex
  assert.match(html, /curl -fsSL https:\/\/chatgpt\.com\/codex\/install\.sh \| sh/);
  assert.match(html, /irm https:\/\/chatgpt\.com\/codex\/install\.ps1 \| iex/);
  assert.match(html, /codex login status/);
  assert.match(html, /codex logout/);
  // OpenRouter
  assert.match(html, /https:\/\/openrouter\.ai\/keys/);
  assert.match(html, /https:\/\/openrouter\.ai\/settings\/credits/);
  assert.match(html, /sk-or-v1-/);
  // The default connection's card starts open; the others are folded and inert.
  assert.match(html, /class="ai-option is-on" data-id="claude-code"/);
  assert.match(html, /class="ai-option" data-id="openrouter"/);
  assert.match(html, /<dialog class="dlg" id="dlg-save"/);
});

test("picking Codex saves it and restarts; the step is then done", async () => {
  assert.equal(aiDone(), false);
  const res = await post("/setup/ai", { JH_PROVIDER: "codex" });
  assert.equal(res.status, 200);
  await res.text();
  assert.equal(saved().get("JH_PROVIDER"), "codex");
  assert.equal(restarts, 1);
  assert.equal(aiDone(), true);
  assert.equal(setupStatus().find((s) => s.key === "ai")?.done, true);
  // Gemini is optional once a connection is set.
  assert.equal(setupStatus().find((s) => s.key === "keys")?.done, true);
});

test("OpenRouter needs a key, checks it with OpenRouter, and never shows it again", async () => {
  let res = await post("/setup/ai", { JH_PROVIDER: "openrouter" });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /OpenRouter needs your key/);

  res = await post("/setup/ai", { JH_PROVIDER: "openrouter", OPENROUTER_API_KEY: "not-a-key" });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Keys start with sk-or-v1-/);
  assert.equal(keyChecks, 0);

  keyStatus = 401;
  res = await post("/setup/ai", { JH_PROVIDER: "openrouter", OPENROUTER_API_KEY: KEY });
  assert.equal(res.status, 400);
  const body = await res.text();
  assert.match(body, /OpenRouter didn(&#39;|')t accept that key/);
  assert.ok(!body.includes(KEY));
  assert.equal(saved().get("OPENROUTER_API_KEY"), undefined);

  keyStatus = 200;
  res = await post("/setup/ai", { JH_PROVIDER: "openrouter", OPENROUTER_API_KEY: KEY });
  assert.equal(res.status, 200);
  await res.text();
  assert.equal(saved().get("OPENROUTER_API_KEY"), KEY);
  assert.equal(saved().get("JH_PROVIDER"), "openrouter");
  assert.equal(aiDone(), true);

  const page = await (await get("/setup/ai")).text();
  assert.ok(!page.includes(KEY));
  assert.match(page, /Saved key ending <code>cdef<\/code>/);
  assert.match(page, /class="ai-option is-on" data-id="openrouter"/);
  assert.match(page, /Test connection/);
});

test("a key OpenRouter can't check right now is saved with a warning", async () => {
  keyStatus = 503;
  const res = await post("/setup/ai", { JH_PROVIDER: "openrouter", OPENROUTER_API_KEY: KEY });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /be%20reached/);
  assert.equal(saved().get("OPENROUTER_API_KEY"), KEY);
});

test("other settings in the file are kept", async () => {
  writeFileSync(envPath, "# mine\nGEMINI_API_KEY=abc\nJH_PROVIDER=claude-code\n");
  const res = await post("/setup/ai", { JH_PROVIDER: "codex" });
  await res.text();
  const text = readFileSync(envPath, "utf8");
  assert.match(text, /# mine/);
  assert.match(text, /GEMINI_API_KEY=abc/);
  assert.match(text, /JH_PROVIDER=codex/);
});

test("an unknown connection is refused", async () => {
  const res = await post("/setup/ai", { JH_PROVIDER: "gpt-at-home" });
  assert.equal(res.status, 400);
  assert.equal(restarts, 0);
});

test("a key with no room left on its limit is refused, with the fix", async () => {
  keyData = { label: "kindahired", limit: 0, limit_remaining: 0, is_free_tier: true };
  const res = await post("/setup/ai", { JH_PROVIDER: "openrouter", OPENROUTER_API_KEY: KEY });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /a \$0 limit counts/);
  assert.equal(saved().get("OPENROUTER_API_KEY"), undefined);
});

test("an account with no credits is set to free models only", async () => {
  keyData = { label: "kindahired", limit_remaining: null, is_free_tier: true };
  const res = await post("/setup/ai", { JH_PROVIDER: "openrouter", OPENROUTER_API_KEY: KEY });
  assert.equal(res.status, 200);
  await res.text();
  assert.equal(saved().get("OPENROUTER_FREE_ONLY"), "1");
  // Buying credits later and saving again turns it off.
  keyData = { label: "kindahired", limit_remaining: null, is_free_tier: false };
  const again = await fetch(base + "/setup/ai", {
    method: "POST", redirect: "manual",
    headers: { ...GW, "content-type": "application/x-www-form-urlencoded", origin: base, "x-inline": "1" },
    body: new URLSearchParams({ JH_PROVIDER: "openrouter" }).toString(),
  });
  const j = await again.json();
  assert.equal(j.ok, true);
  assert.equal(j.restarting, true);
  assert.equal(saved().get("OPENROUTER_FREE_ONLY"), undefined);
});

test("saving from the dialog answers with JSON, errors included", async () => {
  const res = await fetch(base + "/setup/ai", {
    method: "POST", redirect: "manual",
    headers: { ...GW, "content-type": "application/x-www-form-urlencoded", origin: base, "x-inline": "1" },
    body: new URLSearchParams({ JH_PROVIDER: "openrouter", OPENROUTER_API_KEY: "nope" }).toString(),
  });
  assert.equal(res.status, 400);
  const j = await res.json();
  assert.equal(j.ok, false);
  assert.match(j.errors[0], /sk-or-v1-/);
});

test("the connection test streams one line per check, then the result", async () => {
  const { providerFor } = await import("../src/llm/registry.ts");
  const p = providerFor("claude-code");
  const real = { structured: p.structured, research: p.research };
  p.structured = (async (label: string) => (label === "check.quick" ? { sum: 5, word: "five" } : { sum: 12, word: "twelve" })) as typeof p.structured;
  p.research = (async () => { throw new Error("search is off"); }) as typeof p.research;
  try {
    const res = await fetch(base + "/setup/ai/test", { method: "POST", headers: { ...GW, origin: base, "x-inline": "1" } });
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(lines.slice(0, 3).map((l) => [l.step.name, l.step.ok]), [["Quick model", true], ["Top model", true], ["Web search", false]]);
    assert.equal(lines[3].done, true);
    assert.equal(lines[3].ok, false);
    assert.match(lines[3].fix, /claude --version/);
  } finally {
    Object.assign(p, real);
  }
});

test("removing the key keeps OpenRouter chosen but not set up, so work waits", async () => {
  await (await post("/setup/ai", { JH_PROVIDER: "openrouter", OPENROUTER_API_KEY: KEY })).text();
  assert.equal(aiDone(), true);
  const html = await (await get("/setup/ai")).text();
  assert.match(html, /data-remove-key/);
  assert.match(html, /id="dlg-remove"/);
  const res = await post("/setup/ai", { JH_PROVIDER: "openrouter", OPENROUTER_API_KEY__remove: "1" });
  assert.equal(res.status, 200);
  await res.text();
  assert.equal(saved().get("OPENROUTER_API_KEY"), undefined);
  assert.equal(saved().get("JH_PROVIDER"), "openrouter");
  assert.equal(aiDone(), false);
});
