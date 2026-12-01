import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { get, nowIso, run, useMemoryDb } from "../src/db/index.ts";
import { getOpportunity, upsertOpportunity } from "../src/db/opportunities.ts";
import { alertChannel, getAlert, registerDevice, setAlertChannel } from "../src/notify/app-alerts.ts";
import { setMessageHooks } from "../src/notify/messages.ts";
import { clearButtons, editMessage, send } from "../src/notify/telegram.ts";
import { answerPairs, autofillFor, mobileApiRoute } from "../src/web/mobile-api.ts";

beforeEach(() => useMemoryDb());

let base = "";
let server: http.Server;
before(async () => {
  setMessageHooks({ addLink: async () => "", watchPage: async () => ({ text: "" }), scanNow: async () => null, kick: () => {} });
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://engine");
    if (!(await mobileApiRoute(req, res, url))) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mobile`;
});
after(() => server.close());

const api = async (path: string, body?: unknown) => {
  const r = await fetch(base + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as Record<string, any> };
};

function task(title: string, kind = "reply", opportunityId: number | null = null) {
  const r = run(`INSERT INTO actions (rule_key, kind, title, detail, due_at, urgent, opportunity_id) VALUES ($k, $kind, $t, 'detail', $due, 0, $o)`,
    { k: `test:${title}`, kind, t: title, due: new Date(Date.now() - 2 * 86_400_000).toISOString(), o: opportunityId });
  return Number(r.lastInsertRowid);
}

test("with no phone registered, messages stay on Telegram even if the app was chosen", async () => {
  setAlertChannel("app");
  assert.equal(await send("Hello"), undefined); // JH_NO_TELEGRAM in tests: nothing goes out
  assert.equal(get<{ n: number }>("SELECT count(*) n FROM app_alerts")!.n, 0);
});

test("with the app chosen and a phone registered, every message becomes an alert with the bot's buttons", async () => {
  registerDevice("fcm-token-1", "Pixel");
  setAlertChannel("app");
  const id = await send("<b>New role</b> · Kestrel", [[{ text: "Prepare my application", data: "o:build:7" }, { text: "Skip", data: "o:drop:7" }]]);
  assert.ok(id! < 0, "an app-only message has a negative id");
  const a = getAlert(-id!)!;
  assert.equal(a.text, "<b>New role</b> · Kestrel");
  assert.deepEqual(JSON.parse(a.buttons!)[0].map((b: { data: string }) => b.data), ["o:build:7", "o:drop:7"]);
  // The bot edits its card after a tap: the alert changes in place.
  await editMessage(id!, "<s>New role</s> Skipped.", [[{ text: "Undo skip", data: "o:build:7" }]]);
  assert.match(getAlert(-id!)!.text, /Skipped/);
  await clearButtons(id!);
  assert.equal(getAlert(-id!)!.buttons, null);
});

test("form answers split into question and answer pairs", () => {
  assert.deepEqual(answerPairs("Why Kestrel?\nYour free tier is how my meetup started.\n\nNotice period: 30 days\n\nQ: Salary?\nA: [FILL IN: salary]"), [
    { q: "Why Kestrel?", a: "Your free tier is how my meetup started." },
    { q: "Notice period", a: "30 days" },
    { q: "Salary?", a: "[FILL IN: salary]" },
  ]);
  assert.deepEqual(answerPairs(null), []);
});

test("Home ranks due tasks with their reasons, and says when the computer app is needed", async () => {
  const o = upsertOpportunity("Northwind Labs", "Community Lead", { status: "applied" });
  task("Reply to Ananya Rao", "reply", o.id);
  task("Send the note to Priya", "send_note");
  const { status, json } = await api("/home");
  assert.equal(status, 200);
  assert.equal(json.tasks[0].title, "Reply to Ananya Rao");
  assert.match(json.tasks[0].why, /waiting 2 days for your reply/);
  assert.equal(json.tasks[0].role.company, "Northwind Labs");
  assert.equal(json.tasks[0].codes.done, `a:done:${json.tasks[0].id}`);
  assert.ok(["ready", "not_set_up", "offline"].includes(json.computer.state));
});

test("a tap in the app runs the bot's handler for the same code", async () => {
  const id = task("Follow up with Karan");
  const r = await api("/act", { code: `a:done:${id}` });
  assert.equal(r.status, 200);
  assert.equal(get<{ status: string }>("SELECT status FROM actions WHERE id = $id", { id })!.status, "done");
  const o = upsertOpportunity("Kestrel Cloud", "Developer Advocate", { status: "found" });
  const skip = await api("/act", { code: `o:drop:${o.id}` });
  assert.equal(skip.json.message, "Skipped");
  assert.equal(getOpportunity(o.id)!.status, "dropped");
  assert.equal((await api("/act", { code: "not a code" })).status, 400);
});

test("Later takes the hours the phone picked; undo brings a task back", async () => {
  const id = task("Apply: Paperplane", "apply");
  const r = await api(`/tasks/${id}/snooze`, { hours: 72 });
  assert.match(r.json.message, /We will remind you on/);
  assert.ok(get<{ snoozed_until: string }>("SELECT snoozed_until FROM actions WHERE id = $id", { id })!.snoozed_until > nowIso());
  await api(`/tasks/${id}/undo`, {});
  assert.equal(get<{ snoozed_until: string | null }>("SELECT snoozed_until FROM actions WHERE id = $id", { id })!.snoozed_until, null);
});

test("a role's pack comes back with answers, questions and the people to contact", async () => {
  const o = upsertOpportunity("Kestrel Cloud", "Developer Advocate", { status: "ready", pack_status: "ready", cover_note: "Hi team", form_answers: "Why Kestrel?\nThe free tier.\n\nExpected salary?\n[FILL IN: salary]", apply_url: "https://jobs.kestrel.cloud/apply/devadv" });
  const { json } = await api(`/roles/${o.id}`);
  assert.equal(json.pack.coverNote, "Hi team");
  assert.deepEqual(json.pack.questions, ["salary"]);
  assert.equal(json.pack.answers[0].q, "Why Kestrel?");
  assert.equal(json.codes.applied, `o:applied:${o.id}`);
  const list = await api("/roles?stage=ready");
  assert.equal(list.json.roles[0].id, o.id);
  assert.equal(list.json.counts.ready, 1);
});

test("roles carry their poster when they have one; old roles' JSON has no poster key", async () => {
  const c = Number(run("INSERT INTO contacts (name, title) VALUES ('Jonas Weber', 'Engineering Manager')").lastInsertRowid);
  const sent = upsertOpportunity("Beta", "DevRel Lead", { status: "found", source: `person:${c}`, poster_kind: "contact", poster_contact_id: c });
  const old = upsertOpportunity("Gamma", "Community Lead", { status: "found", source: "gmail" });
  const { json } = await api("/roles?stage=new");
  const byId = new Map((json.roles as { id: number }[]).map((r) => [r.id, r as Record<string, any>]));
  assert.deepEqual(byId.get(sent.id)!.poster, { kind: "contact", contactId: c, name: "Jonas Weber", title: "Engineering Manager", chip: "Jonas · Engineering Manager", fromPeople: true });
  assert.ok(!("poster" in byId.get(old.id)!));
  const detail = (await api(`/roles/${sent.id}`)).json;
  assert.equal(detail.posterLine, "Sent by Jonas Weber, Engineering Manager");
  assert.ok(!("posterLine" in (await api(`/roles/${old.id}`)).json));
});

test("autofill finds the pack for the job form open in the browser", () => {
  const o = upsertOpportunity("Kestrel Cloud", "Developer Advocate", { status: "ready", pack_status: "ready", form_answers: "Notice period: 30 days", apply_url: "https://jobs.kestrel.cloud/apply/devadv?src=li" });
  const r = autofillFor("https://jobs.kestrel.cloud/apply/devadv/form");
  assert.equal(r?.roleId, o.id);
  assert.deepEqual(r?.answers, [{ q: "Notice period", a: "30 days" }]);
  assert.equal(autofillFor("https://elsewhere.example/apply"), null);
  assert.equal(autofillFor("not a url"), null);
});

test("registering a phone and choosing where alerts go", async () => {
  assert.equal((await api("/device", { token: "" })).status, 400);
  assert.equal((await api("/device", { token: "fcm-2", name: "Pixel 9" })).json.ok, true);
  assert.equal((await api("/settings", { channel: "both" })).json.channel, "both");
  assert.equal(alertChannel(), "both");
  assert.equal((await api("/settings", { channel: "carrier pigeon" })).status, 400);
  const s = await api("/settings");
  assert.equal(s.json.devices, 1);
});

test("alerts list newest first and can be dismissed", async () => {
  registerDevice("fcm-3", null);
  setAlertChannel("app");
  await send("First");
  await send("Second &amp; last");
  const list = await api("/alerts");
  assert.deepEqual(list.json.alerts.map((a: { text: string }) => a.text), ["Second & last", "First"]);
  await api(`/alerts/${list.json.alerts[0].id}/dismiss`, {});
  assert.equal((await api("/alerts")).json.alerts.length, 1);
});
