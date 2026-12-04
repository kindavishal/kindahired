import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { hubCapacity, machineCapacity, seatsLeft } from "../src/hub/capacity.ts";
import { addRequest, initRequests, personIdFor, recordDecision, validateAdminAdd, validateRequest, waitlistCount } from "../src/hub/early-access.ts";
import { starterProfile } from "../src/hub/admin.ts";
import { savePeople, type Person } from "../src/hub/people.ts";
import { inviteMail } from "../src/hub/emails.ts";
import { provision, type ProvisionDeps, type Step } from "../src/hub/provision.ts";
import { startRouter, type Router } from "../src/hub/router.ts";

test("the form: an email and a LinkedIn profile link, cleaned up", () => {
  assert.deepEqual(validateRequest(" Asha@Example.com ", "linkedin.com/in/asha-rao/?trk=x"), { email: "asha@example.com", linkedin: "https://www.linkedin.com/in/asha-rao" });
  assert.deepEqual(validateRequest("a@b.co", "https://in.linkedin.com/in/asha"), { email: "a@b.co", linkedin: "https://www.linkedin.com/in/asha" });
  assert.ok("error" in validateRequest("not an email", "linkedin.com/in/a"));
  assert.ok("error" in validateRequest("a@b.co", ""));
  assert.ok("error" in validateRequest("a@b.co", "https://linkedin.com/company/acme"));
  assert.ok("error" in validateRequest("a@b.co", "https://evil.example/in/asha"));
});

test("person ids come from the email and never clash", () => {
  assert.equal(personIdFor("Asha.Rao+jobs@example.com", []), "asha-rao-jobs");
  assert.equal(personIdFor("asha@example.com", ["asha", "asha-2"]), "asha-3");
});

test("the invite says what to do, with this email", () => {
  const m = inviteMail("asha@example.com", {}, { site: "https://kindahired.example", hub: "https://hub.example" });
  assert.match(m.text, /Download the app for Mac, Windows or Linux: https:\/\/kindahired\.example/);
  assert.match(m.text, /sign in with asha@example\.com\. We'll email you a code/);
});

function fakeDeps(fail: Partial<Record<"engine" | "invite", boolean>> = {}) {
  const calls: string[] = [];
  const people: { id: string; email: string }[] = [{ id: "asha", email: "someone@else.com" }];
  const deps: ProvisionDeps = {
    addPerson: (id, email) => { calls.push(`add ${id}`); people.push({ id, email }); },
    startEngine: (id) => { calls.push(`engine ${id}`); if (fail.engine) throw new Error("launchctl failed"); return "started"; },
    sendInvite: async (e) => { calls.push(`invite ${e}`); if (fail.invite) throw new Error("smtp down"); return "sent"; },
    people: () => people,
  };
  return { deps, calls, people };
}

test("an approved person's first profile starts from their request, not the example person", async () => {
  const seeds: unknown[] = [];
  const { deps } = fakeDeps();
  deps.addPerson = (id, email, seed) => { seeds.push(seed); };
  await provision({ email: "new@example.com", person: null, linkedin: "https://www.linkedin.com/in/new", role: "Developer Advocate" }, deps);
  assert.deepEqual(seeds, [{ linkedin: "https://www.linkedin.com/in/new", role: "Developer Advocate" }]);

  const p = JSON.parse(starterProfile("new@example.com", { linkedin: "https://www.linkedin.com/in/new", role: "Developer Advocate" }));
  assert.deepEqual(p.targets, ["Developer Advocate"]);
  assert.equal(p.email, "new@example.com");
  assert.deepEqual(p.links, [{ label: "LinkedIn", url: "https://www.linkedin.com/in/new" }]);
  assert.equal(p.name, "", "their name is theirs to add in setup");
  assert.doesNotMatch(JSON.stringify(p), /Sam Rivera|Product marketing/);
  // No role typed: no targets rather than someone else's.
  assert.deepEqual(JSON.parse(starterProfile("x@example.com", { linkedin: null, role: null })).targets, []);
  // The add-person command, with no request behind it, still starts from the example.
  assert.match(starterProfile("x@example.com"), /Sam Rivera/);
});

test("approving: every step, and a retry only redoes what failed", async () => {
  const first = fakeDeps({ invite: true });
  const r1 = await provision({ email: "asha@example.com", person: null }, first.deps);
  assert.equal(r1.person, "asha-2");
  assert.deepEqual(first.calls, ["add asha-2", "engine asha-2", "invite asha@example.com"]);
  assert.deepEqual(r1.steps.map((s) => [s.name, s.ok]), [["account", true], ["engine", true], ["email", false]]);

  // Retry with email fixed: the account exists and the engine already started.
  const again = fakeDeps();
  again.people.push({ id: "asha-2", email: "asha@example.com" });
  const r2 = await provision({ email: "asha@example.com", person: "asha-2" }, again.deps, r1.steps);
  assert.deepEqual(again.calls, ["invite asha@example.com"]);
  assert.ok(r2.steps.every((s) => s.ok));
});

test("no invite while their dashboard isn't running", async () => {
  const d = fakeDeps({ engine: true });
  const r = await provision({ email: "b@example.com", person: null }, d.deps);
  assert.deepEqual(d.calls, ["add b", "engine b"]);
  assert.deepEqual(r.steps.map((s) => [s.name, s.ok]), [["account", true], ["engine", false], ["email", false]]);
});

// ---------- Through the router ----------

const calls: { method: string; body: Record<string, any> }[] = [];
let fake: http.Server;
let fakeBase = "";
let dir = "";
let router: Router;
let base = "";
let provisioned: string[] = [];
const sentMail: { to: string; subject: string; text: string; replyTo?: string; headers?: Record<string, string> }[] = [];
const stoppedEmails = new Set<string>();
const aiAsked: string[] = [];
const LANDING = "https://landing.example";
const GW = "gw-secret";

const person = (id: string, email: string, chatId: number | null): Person => ({ id, email, port: 4400, relaySecret: `relay-${id}`, workerToken: `worker-${id}`, chatId });

before(async () => {
  fake = http.createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const method = req.url!.split("/").pop()!;
    calls.push({ method, body: parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {} });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, result: { message_id: 77 } }));
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  fakeBase = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
});
after(async () => {
  if (router) await router.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  await new Promise<void>((r) => fake.close(() => r()));
});
beforeEach(async () => {
  if (router) await router.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(path.join(os.tmpdir(), "jh-ea-"));
  savePeople([person("boss", "boss@example.com", 900), person("ana", "ana@example.com", 111)], dir);
  calls.length = 0;
  provisioned = [];
  const deps: ProvisionDeps = {
    addPerson: (id) => { provisioned.push(`add ${id}`); },
    startEngine: (id) => { provisioned.push(`engine ${id}`); return "started"; },
    sendInvite: async (e, o) => { provisioned.push(`invite ${e}${o?.afterWait ? " after wait" : ""}`); return "sent"; },
    people: () => [],
  };
  sentMail.length = 0;
  router = await startRouter({
    sendMail: async (m) => { sentMail.push(m); },
    stopped: () => new Set(stoppedEmails), pause: async () => {},
    aiFetch: (async (_url: string | URL, init?: RequestInit) => { aiAsked.push(String(init?.body ?? "")); return new Response(JSON.stringify({ model: "x:free", choices: [{ message: { content: '{"title": "P2 needs a hand", "text": "", "people": ["P2"]}' } }] }), { status: 200 }); }) as typeof fetch,
    port: 0, hubDir: dir, botToken: "REAL", webhookSecret: "wh", telegramBase: fakeBase, botUsername: "b", log: () => {}, deps,
    env: { ADMIN_EMAILS: "Boss@example.com", HUB_GATEWAY_SECRET: GW, LANDING_ORIGIN: LANDING, OPENROUTER_API_KEY: "test-key" },
    engineStatus: async (p) => (p.id === "ana" ? { lastSeen: new Date().toISOString(), queued: 2 } : p.id === "cy" ? { lastSeen: null, queued: 0 } : null),
    automation: false,
  });
  base = `http://127.0.0.1:${router.port}`;
});

const ask = (body: Record<string, string>, ip = "1.2.3.4") => fetch(`${base}/early-access`, {
  method: "POST", headers: { "content-type": "application/json", origin: LANDING, "x-forwarded-for": ip }, body: JSON.stringify(body),
});
const settle = () => new Promise((r) => setTimeout(r, 50));

test("a request is stored once and the operator gets Approve and Decline in Telegram", async () => {
  const pre = await fetch(`${base}/early-access`, { method: "OPTIONS", headers: { origin: LANDING } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), LANDING);
  const res = await ask({ email: "new@example.com", linkedin: "linkedin.com/in/new" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), LANDING);
  await settle();
  const sent = calls.filter((c) => c.method === "sendMessage");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.chat_id, 900);
  assert.match(sent[0].body.text, /new@example\.com/);
  assert.deepEqual(sent[0].body.reply_markup.inline_keyboard[0].map((b: { callback_data: string }) => b.callback_data), ["ea:approve:1", "ea:decline:1"]);
  // Asking again: same answer, no second message.
  assert.equal((await ask({ email: "NEW@example.com", linkedin: "linkedin.com/in/new" })).status, 200);
  await settle();
  assert.equal(calls.filter((c) => c.method === "sendMessage").length, 1);
});

test("the role someone typed is kept with the request and shown to the operator", async () => {
  assert.equal((await ask({ email: "role@example.com", linkedin: "linkedin.com/in/role", role: "  Developer\nAdvocate <b> " })).status, 200);
  await settle();
  const sent = calls.filter((c) => c.method === "sendMessage").at(-1)!;
  assert.match(sent.body.text, /Looking for: Developer Advocate b/);
});

test("the waitlist counts only requests still waiting for a decision", () => {
  const db = new DatabaseSync(":memory:");
  initRequests(db);
  for (const name of ["a", "b", "c"]) addRequest(db, { email: `${name}@example.com`, linkedin: "https://www.linkedin.com/in/x", ip: name });
  recordDecision(db, 1, { status: "approved" });
  recordDecision(db, 2, { status: "declined" });
  assert.equal(waitlistCount(db), 1);
  db.close();
});

test("seats: the smaller of Google's 100-person cap and what memory fits, unless overridden", () => {
  const GB = 1024 ** 3;
  assert.equal(machineCapacity(24 * GB), 61);
  assert.equal(hubCapacity({}, 24 * GB), 61);
  assert.equal(hubCapacity({}, 64 * GB), 100);
  assert.equal(hubCapacity({ EARLY_ACCESS_SEATS: "20" }, 64 * GB), 20);
  assert.equal(hubCapacity({ EARLY_ACCESS_SEATS: "junk" }, 8 * GB), 20);
  assert.equal(seatsLeft(61, 3), 58);
  assert.equal(seatsLeft(2, 3), 0);
});

test("GET /early-access/stats: public counts, nothing about anyone", async () => {
  await ask({ email: "new@example.com", linkedin: "linkedin.com/in/new" });
  const res = await fetch(`${base}/early-access/stats`, { headers: { origin: "https://anywhere.example" } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  const body = await res.json();
  assert.equal(body.waitlist, 1);
  // Two people have accounts in this hub (boss and ana).
  assert.equal(body.seatsLeft, hubCapacity({}) - 2);
  assert.equal((await fetch(`${base}/early-access/stats`, { method: "POST" })).status, 405);
});

test("bots, bad input and floods are turned away", async () => {
  assert.equal((await ask({ email: "bot@example.com", linkedin: "linkedin.com/in/bot", website: "spam" })).status, 200);
  assert.equal((await ask({ email: "x@example.com", linkedin: "https://example.com" })).status, 400);
  for (let i = 0; i < 5; i++) assert.equal((await ask({ email: `p${i}@example.com`, linkedin: `linkedin.com/in/p${i}` }, "9.9.9.9")).status, 200);
  assert.equal((await ask({ email: "p6@example.com", linkedin: "linkedin.com/in/p6" }, "9.9.9.9")).status, 429);
  await settle();
  assert.ok(!calls.some((c) => JSON.stringify(c.body).includes("bot@example.com")));
});

test("Approve in Telegram runs every step and updates the message; others' taps don't count", async () => {
  await ask({ email: "new@example.com", linkedin: "linkedin.com/in/new" });
  await settle();
  const tap = (chat: number, data: string) => fetch(`${base}/telegram/webhook`, {
    method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "wh" },
    body: JSON.stringify({ update_id: 5, callback_query: { id: "cb1", data, message: { message_id: 77, chat: { id: chat } } } }),
  });
  // Ana isn't an admin: her tap goes to her own engine's queue, nothing is approved.
  await tap(111, "ea:approve:1");
  assert.deepEqual(provisioned, []);
  await tap(900, "ea:approve:1");
  assert.deepEqual(provisioned, ["add new", "engine new", "invite new@example.com"]);
  const edit = calls.find((c) => c.method === "editMessageText")!;
  assert.match(edit.body.text, /Approved\./);
  assert.ok(calls.some((c) => c.method === "answerCallbackQuery"));
});

test("/admin: only through the gateway, only for admins; changes only from the page", async () => {
  await ask({ email: "new@example.com", linkedin: "linkedin.com/in/new" });
  const h = (email: string, extra: Record<string, string> = {}) => ({ "x-kindahired-gateway": GW, "x-kindahired-email": email, "x-forwarded-host": "hub.example", ...extra });
  assert.equal((await fetch(`${base}/admin`, { headers: { "x-kindahired-email": "boss@example.com" } })).status, 403);
  assert.equal((await fetch(`${base}/admin`, { headers: h("ana@example.com") })).status, 403);
  const view = async (path: string) => (await fetch(`${base}${path}`, { headers: h("boss@example.com") })).text();
  const access = await view("/admin/access");
  assert.match(access, /Early access · 1 waiting/);
  assert.match(access, /new@example\.com/);
  const people = await view("/admin/people");
  assert.match(people, /Online<\/span><span class="sub">seen just now/);
  assert.match(people, /Engine not answering/);
  const today = await view("/admin");
  assert.match(today, /Decide on new@example\.com/);
  assert.match(today, /isn&#39;t answering/);
  assert.equal((await fetch(`${base}/admin/nope`, { headers: h("boss@example.com") })).status, 404);
  const found = await (await fetch(`${base}/admin/search.json?q=ana`, { headers: h("boss@example.com") })).json() as { html: string };
  assert.match(found.html, /href="\/admin\/people\/ana"/);
  assert.equal((await fetch(`${base}/admin/search.json?q=ana`, { headers: h("ana@example.com") })).status, 403);
  assert.match(await view("/admin/search?q=how%20many%20people"), /2 people are on the hub/);
  const insights = await (await fetch(`${base}/admin/insights.json`, { headers: h("boss@example.com") })).json() as { totals: { pending: number; people: number } };
  assert.equal(insights.totals.pending, 1);
  assert.equal(insights.totals.people, 2);
  assert.equal((await fetch(`${base}/admin/insights.json`, { headers: h("ana@example.com") })).status, 403);
  const decline = (origin: string) => fetch(`${base}/admin/requests/1/decline`, { method: "POST", redirect: "manual", headers: h("boss@example.com", { origin }) });
  assert.equal((await decline("https://evil.example")).status, 403);
  const ok = await decline("https://hub.example");
  assert.equal(ok.status, 303);
  assert.match(decodeURIComponent(ok.headers.get("location")!), /Declined new@example\.com/);
  assert.match(await (await fetch(`${base}/admin/access`, { headers: h("boss@example.com") })).text(), /Early access · 0 waiting/);
});

test("/admin Today: set an item aside, bring it back, mark it handled", async () => {
  await ask({ email: "later@example.com", linkedin: "linkedin.com/in/later" });
  const h = (extra: Record<string, string> = {}) => ({ "x-kindahired-gateway": GW, "x-kindahired-email": "boss@example.com", "x-forwarded-host": "hub.example", ...extra });
  const page0 = async () => (await fetch(`${base}/admin`, { headers: h() })).text();
  // The queue only; set-aside items are listed after it.
  const today = async () => (await page0()).split("Set aside ·")[0];
  const set = (body: Record<string, string>, origin = "https://hub.example", referer = "https://hub.example/admin/people") =>
    fetch(`${base}/admin/today/snooze`, { method: "POST", redirect: "manual", headers: h({ origin, referer, "content-type": "application/x-www-form-urlencoded" }), body: new URLSearchParams(body).toString() });
  assert.match(await today(), /Decide on later@example\.com/);
  const id = /Decide on later@example\.com[\s\S]*?name="key" value="request:(\d+)"/.exec(await today())![1];

  assert.equal((await set({ key: `request:${id}`, for: "1d" }, "https://evil.example")).status, 403);
  const r = await set({ key: `request:${id}`, for: "1d" });
  assert.equal(r.status, 303);
  // Back to the view the button was on.
  assert.match(r.headers.get("location")!, /^\/admin\/people\?flash=/);
  assert.match(decodeURIComponent(r.headers.get("location")!), /Set aside until/);
  let page = await today();
  assert.doesNotMatch(page, /Decide on later@example\.com/);
  assert.match(await page0(), /Set aside · \d+<\/h2>[\s\S]*Decide on later@example\.com/);

  await set({ key: `request:${id}`, for: "undo", next: "/admin" });
  assert.match(await today(), /Decide on later@example\.com/);

  // Handled stays hidden while the reasons are the same, and comes back when they change.
  page = await today();
  const text = new RegExp(`name="key" value="request:${id}"><input type="hidden" name="text" value="([^"]*)"`).exec(page)![1].replace(/&#(\d+);/g, (_, c) => String.fromCharCode(Number(c)));
  await set({ key: `request:${id}`, for: "done", text });
  assert.doesNotMatch(await today(), /Decide on later@example\.com/);
  await set({ key: `request:${id}`, for: "done", text: "something else" });
  assert.match(await today(), /Decide on later@example\.com/);

  assert.match(decodeURIComponent((await set({ key: "<script>", for: "1d" })).headers.get("location")!), /isn't there any more/);
});

test("a step that failed shows on /admin with a retry", async () => {
  const steps: Step[] = [{ name: "email", ok: false, detail: "Email isn't set up" }];
  const { adminPage } = await import("../src/hub/admin-page.ts");
  const html = adminPage({ requests: [{ id: 3, email: "x@example.com", linkedin: "https://www.linkedin.com/in/x", created_at: 0, status: "approved", decided_at: 0, person: "x", steps: JSON.stringify(steps), telegram_message: null, verified: 0 }], people: [] });
  assert.match(html, /Retry failed steps/);
  assert.match(html, /Email isn&#39;t set up/);
});

test("declining emails them once; Waiting for room on /admin lets them in with a there's-room invite", async () => {
  await ask({ email: "new@example.com", linkedin: "linkedin.com/in/new" });
  const h = { "x-kindahired-gateway": GW, "x-kindahired-email": "boss@example.com", "x-forwarded-host": "hub.example", origin: "https://hub.example" };
  const post = (verb: string) => fetch(`${base}/admin/requests/1/${verb}`, { method: "POST", redirect: "manual", headers: h });
  const r = await post("decline");
  assert.match(decodeURIComponent(r.headers.get("location")!), /Declined new@example\.com\. They got the email\./);
  assert.equal(sentMail.length, 1);
  assert.equal(sentMail[0].to, "new@example.com");
  assert.equal(sentMail[0].subject, "About your kindahired early access request");
  assert.match(sentMail[0].text, /We'll write to you when there's more room/);
  // Declining twice doesn't email twice.
  await post("decline");
  assert.equal(sentMail.length, 1);

  const page = await (await fetch(`${base}/admin/access`, { headers: h })).text();
  assert.match(page, /Waiting for room · 1/);
  assert.match(page, /seats free/);
  assert.match(page, /Let in/);
  const insights = await (await fetch(`${base}/admin/insights.json`, { headers: h })).json() as { totals: { waitingForRoom: number; seatsLeft: number } };
  assert.equal(insights.totals.waitingForRoom, 1);
  assert.ok(insights.totals.seatsLeft > 0);

  const letIn = await post("approve");
  assert.match(decodeURIComponent(letIn.headers.get("location")!), /Let in new@example\.com/);
  assert.deepEqual(provisioned, ["add new", "engine new", "invite new@example.com after wait"]);
  assert.doesNotMatch(await (await fetch(`${base}/admin/access`, { headers: h })).text(), /Waiting for room/);
});

test("the operator's Add person form: email required, LinkedIn and role optional", () => {
  assert.deepEqual(validateAdminAdd(" Asha@Example.com ", "", ""), { email: "asha@example.com", linkedin: "", role: null });
  assert.deepEqual(validateAdminAdd("a@b.co", "linkedin.com/in/asha", "Designer"), { email: "a@b.co", linkedin: "https://www.linkedin.com/in/asha", role: "Designer" });
  assert.ok("error" in validateAdminAdd("nope", "", ""));
  assert.ok("error" in validateAdminAdd("a@b.co", "https://example.com/asha", ""));
});

test("Add person on /admin/people creates the account, starts the engine and sends the invite", async () => {
  const h = (email = "boss@example.com", extra: Record<string, string> = { origin: "https://hub.example" }) => ({ "x-kindahired-gateway": GW, "x-kindahired-email": email, "x-forwarded-host": "hub.example", "content-type": "application/x-www-form-urlencoded", ...extra });
  const add = (body: Record<string, string>, headers = h()) => fetch(`${base}/admin/people/add`, { method: "POST", redirect: "manual", headers, body: new URLSearchParams(body).toString() });
  const flash = (r: Response) => decodeURIComponent(r.headers.get("location")!);

  assert.match(await (await fetch(`${base}/admin/people`, { headers: h() })).text(), /action="\/admin\/people\/add"/);
  // Not an admin, or not from the page: nothing happens.
  assert.equal((await add({ email: "x@example.com" }, h("ana@example.com"))).status, 403);
  assert.equal((await add({ email: "x@example.com" }, h("boss@example.com", { origin: "https://evil.example" }))).status, 403);
  assert.deepEqual(provisioned, []);

  assert.match(flash(await add({ email: "nope" })), /^\/admin\/people\?flash=That doesn't look like an email/);
  assert.match(flash(await add({ email: "ana@example.com" })), /already has an account \(ana\)/);
  assert.deepEqual(provisioned, []);

  const r = await add({ email: "Hand@Example.com", role: "Designer" });
  assert.equal(r.status, 303);
  assert.match(flash(r), /^\/admin\/people\?flash=Approved hand@example\.com\. They have an account/);
  assert.deepEqual(provisioned, ["add hand", "engine hand", "invite hand@example.com"]);
  // It's on Access as an approved request, with no LinkedIn link, and no Telegram message went out.
  const access = await (await fetch(`${base}/admin/access`, { headers: h() })).text();
  assert.match(access, /Approved · 1/);
  assert.match(access, /hand@example\.com/);
  assert.doesNotMatch(access, /href=""/);
  await settle();
  assert.ok(!calls.some((c) => c.method === "sendMessage"));
  // Adding them again doesn't run anything twice.
  assert.match(flash(await add({ email: "hand@example.com" })), /approved already/);
  assert.equal(provisioned.length, 3);
  // The per-address limit on the public form doesn't apply to the operator.
  for (let i = 0; i < 7; i++) assert.match(flash(await add({ email: `bulk${i}@example.com` })), /Approved bulk/);
});

test("Waiting for room says when no seats are free, and flags free seats as needing attention", async () => {
  const { adminPage, adminInsights } = await import("../src/hub/admin-page.ts");
  const declined = { id: 4, email: "w@example.com", linkedin: "https://www.linkedin.com/in/w", created_at: 0, status: "declined" as const, decided_at: 0, person: null, steps: null, telegram_message: null, verified: 0 };
  assert.match(adminPage({ requests: [declined], people: [], seatsLeft: 0, view: "access" }), /no seats free/);
  const ins = adminInsights({ requests: [declined], people: [], seatsLeft: 3 });
  assert.ok(ins.attention.some((a) => /waiting for room/.test(a.who) && /3 seats are free/.test(a.text)));
  assert.ok(!adminInsights({ requests: [declined], people: [], seatsLeft: 0 }).attention.some((a) => /waiting for room/.test(a.who)));
});

test("/admin person page: write by email or Telegram, logged once, and keep a note", async () => {
  const h = (extra: Record<string, string> = {}) => ({ "x-kindahired-gateway": GW, "x-kindahired-email": "boss@example.com", "x-forwarded-host": "hub.example", ...extra });
  const page = async (q = "") => (await fetch(`${base}/admin/people/ana${q}`, { headers: h() })).text();
  const post = (path: string, body: Record<string, string>, origin = "https://hub.example") =>
    fetch(`${base}/admin/people/ana/${path}`, { method: "POST", redirect: "manual", headers: h({ origin, "content-type": "application/x-www-form-urlencoded" }), body: new URLSearchParams(body).toString() });
  const flash = (r: Response) => decodeURIComponent(r.headers.get("location")!);

  let html = await page("?note=no-app");
  assert.match(html, /<h1>ana@example\.com<\/h1>/);
  assert.match(html, /value="Your kindahired desktop app"/);
  assert.match(html, /Sent to them <span class="muted">nothing yet/);
  assert.match(await (await fetch(`${base}/admin/people/nobody`, { headers: h() })).text(), /Nobody on the hub has that id/);

  assert.equal((await post("message", { channel: "email", subject: "Hello", body: "Hi,\n\nHow is it going?" }, "https://evil.example")).status, 403);
  assert.equal(sentMail.length, 0);
  const r = await post("message", { channel: "email", subject: "Hello", body: "Hi,\n\nHow is it going?", template: "blank" });
  assert.equal(r.status, 303);
  assert.match(flash(r), /^\/admin\/people\/ana\?flash=Emailed ana@example\.com/);
  assert.equal(sentMail.length, 1);
  assert.equal(sentMail[0].to, "ana@example.com");
  assert.equal(sentMail[0].subject, "Hello");
  assert.match(sentMail[0].text, /How is it going\?/);
  // A double click doesn't send it twice.
  assert.match(flash(await post("message", { channel: "email", subject: "Hello", body: "Hi,\n\nHow is it going?" })), /wasn't sent again/);
  assert.equal(sentMail.length, 1);
  assert.match(flash(await post("message", { channel: "email", subject: "", body: "Hi,\n\nNo subject" })), /Add a subject/);
  assert.match(flash(await post("message", { channel: "email", subject: "x", body: "Hi," })), /Write a message first/);

  calls.length = 0;
  assert.match(flash(await post("message", { channel: "telegram", body: "Quick check: all good?" })), /Sent on Telegram/);
  const tg = calls.find((c) => c.method === "sendMessage")!;
  assert.equal(tg.body.chat_id, 111);
  assert.equal(tg.body.text, "Quick check: all good?");

  html = await page();
  assert.match(html, /Sent to them <span class="muted">2/);
  assert.match(html, /You wrote to them/);

  assert.match(flash(await post("note", { text: "Travels a lot." })), /Note saved/);
  assert.match(await page(), /Travels a lot\./);
});

test("/admin messages: write to a group, each filled in, with a stop link; stopped and unknown people skipped", async () => {
  const h = (extra: Record<string, string> = {}) => ({ "x-kindahired-gateway": GW, "x-kindahired-email": "boss@example.com", "x-forwarded-host": "hub.example", ...extra });
  const send = (form: [string, string][], origin = "https://hub.example") =>
    fetch(`${base}/admin/messages/send`, { method: "POST", redirect: "manual", headers: h({ origin, "content-type": "application/x-www-form-urlencoded" }), body: new URLSearchParams(form).toString() });
  const flash = (r: Response) => decodeURIComponent(r.headers.get("location")!);

  const compose = await (await fetch(`${base}/admin/messages/new?ids=ana&ids=boss&ids=ghost&note=no-telegram`, { headers: h() })).text();
  assert.match(compose, /Write to 2 people/);
  assert.match(compose, /value="Get kindahired nudges on Telegram"/);
  assert.match(await (await fetch(`${base}/admin/messages`, { headers: h() })).text(), /Write to a group/);

  const form: [string, string][] = [["groups", "1"], ["template_0", "blank"], ["subject_0", "Hello"], ["body_0", "Hi,\n\nThis went to {email}."], ["to_0", "ana"], ["to_0", "boss"], ["to_0", "ghost"]];
  assert.equal((await send(form, "https://evil.example")).status, 403);
  stoppedEmails.add("boss@example.com");
  sentMail.length = 0;
  const r = await send(form);
  assert.match(flash(r), /^\/admin\/messages\?flash=Sent 1 email\. Skipped 1/);
  assert.equal(sentMail.length, 1);
  assert.equal(sentMail[0].to, "ana@example.com");
  assert.match(sentMail[0].text, /This went to ana@example\.com\./);
  assert.equal(sentMail[0].replyTo, "hired@kindavishal.dev");
  assert.match(sentMail[0].text, /Don't want emails like this\? https:\/\/.+\/emails\/stop\?e=ana%40example\.com&t=/);
  assert.ok(sentMail[0].headers?.["List-Unsubscribe"]);
  assert.match(await (await fetch(`${base}/admin/messages`, { headers: h() })).text(), /This went to|Hello/);
  // The same note again a moment later is a double click, not a second email.
  assert.match(flash(await send(form)), /Nothing sent/);
  assert.equal(sentMail.length, 1);
  stoppedEmails.clear();
});

test("/admin automatic nudges: sent on their own in sending hours, once; paused or late sends nothing", async () => {
  const h = (extra: Record<string, string> = {}) => ({ "x-kindahired-gateway": GW, "x-kindahired-email": "boss@example.com", "x-forwarded-host": "hub.example", origin: "https://hub.example", "content-type": "application/x-www-form-urlencoded", ...extra });
  await ask({ email: "cy@example.com", linkedin: "linkedin.com/in/cy" });
  const page = await (await fetch(`${base}/admin/access`, { headers: h() })).text();
  const id = /\/admin\/requests\/(\d+)\/approve[\s\S]*?/.exec(page.slice(page.indexOf("cy@example.com")))![1];
  await fetch(`${base}/admin/requests/${id}/approve`, { method: "POST", redirect: "manual", headers: h() });
  const approvedAt = Date.now();
  savePeople([person("boss", "boss@example.com", 900), person("ana", "ana@example.com", 111), person("cy", "cy@example.com", null)], dir);
  // 11:00 and 22:00 India time, two days after they got in.
  const day2 = Math.floor((approvedAt + 2 * 86_400_000 + 5.5 * 3_600_000) / 86_400_000) * 86_400_000 - 5.5 * 3_600_000;
  sentMail.length = 0;

  assert.deepEqual(await router.automate(day2 + 22 * 3_600_000), ["outside sending hours"]);
  assert.equal(sentMail.length, 0);
  const out = await router.automate(day2 + 11 * 3_600_000);
  assert.deepEqual(out, ["setup-app-1 to cy: sent"]);
  assert.equal(sentMail.length, 1);
  assert.equal(sentMail[0].to, "cy@example.com");
  assert.equal(sentMail[0].subject, "Getting you set up");
  assert.match(sentMail[0].text, /Don't want emails like this\?/);
  // Once: the next run that day has nothing to send.
  assert.deepEqual(await router.automate(day2 + 12 * 3_600_000), []);
  const messages = await (await fetch(`${base}/admin/messages`, { headers: h() })).text();
  assert.match(messages, /sent automatically/);
  assert.match(messages, /<span class="auto-on">On\.<\/span>/);

  // Paused: nothing, even when the second nudge is due.
  await fetch(`${base}/admin/settings`, { method: "POST", redirect: "manual", headers: h(), body: "do=pause-nudges" });
  assert.deepEqual(await router.automate(day2 + 3 * 86_400_000 + 11 * 3_600_000), ["paused"]);
  await fetch(`${base}/admin/settings`, { method: "POST", redirect: "manual", headers: h(), body: "do=resume-nudges" });
  assert.deepEqual(await router.automate(day2 + 3 * 86_400_000 + 11 * 3_600_000), ["setup-app-2 to cy: sent"]);

  // Everyone's activity has its own page; there's nothing to start or stop.
  const act = await (await fetch(`${base}/admin/activity`, { headers: h() })).text();
  assert.match(act, /<h1>Activity<\/h1>/);
  assert.equal((await fetch(`${base}/admin/challenge`, { headers: h() })).status, 404);
});

test("/admin ask: a question search can't answer goes to a free model, without anyone's email", async () => {
  const h = { "x-kindahired-gateway": GW, "x-kindahired-email": "boss@example.com", "x-forwarded-host": "hub.example" };
  aiAsked.length = 0;
  const found = await (await fetch(`${base}/admin/search.json?q=${encodeURIComponent("what should I focus on this week?")}`, { headers: h })).json() as { html: string };
  assert.match(found.html, /data-ask=/);
  assert.equal(aiAsked.length, 0);
  const asked = await (await fetch(`${base}/admin/ask.json?q=${encodeURIComponent("what should I focus on this week?")}`, { headers: h })).json() as { html: string };
  assert.match(asked.html, /AI answer · x:free/);
  assert.match(asked.html, /ana@example\.com needs a hand/);
  assert.equal(aiAsked.length, 1);
  assert.doesNotMatch(aiAsked[0], /@example\.com/);
  assert.equal((await fetch(`${base}/admin/ask.json?q=hi`, { headers: { ...h, "x-kindahired-email": "ana@example.com" } })).status, 403);
  const page = await (await fetch(`${base}/admin/search?q=${encodeURIComponent("what else should I know today?")}&ai=1`, { headers: h })).text();
  assert.match(page, /AI answer · x:free/);
});
