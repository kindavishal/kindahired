import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { createGateway } from "../src/hub/gateway.ts";
import type { Mail } from "../src/hub/mail.ts";
import { savePeople, type Person } from "../src/hub/people.ts";
import { startRouter, type Router } from "../src/hub/router.ts";
import { openSigninStore, SESSION_COOKIE, type SigninStore } from "../src/hub/signin.ts";

/** The Android app's way in: the email code gets a bearer token, and the token reaches the engine. */

const SECRET = "gw-secret-for-tests";
const mails: Mail[] = [];
const seen: { url: string; headers: http.IncomingHttpHeaders }[] = [];
const servers: http.Server[] = [];
let base = "";
let store: SigninStore;

const listen = (handler: http.RequestListener) => new Promise<http.Server>((resolve) => {
  const s = http.createServer(handler).listen(0, "127.0.0.1", () => resolve(s));
  servers.push(s);
});
const portOf = (s: http.Server) => (s.address() as AddressInfo).port;

before(async () => {
  const engine = await listen((req, res) => {
    seen.push({ url: req.url ?? "", headers: req.headers });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ from: "sam's engine" }));
  });
  const router = await listen((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: req.url?.includes("status") ? "waiting" : "none" }));
  });
  const people: Person[] = [{ id: "sam", email: "sam@example.com", port: portOf(engine), relaySecret: "r1", workerToken: "wt", chatId: null }];
  store = openSigninStore(path.join(mkdtempSync(path.join(os.tmpdir(), "jh-gwm-")), "gateway.db"), SECRET);
  const gw = createGateway({
    routerUrl: `http://127.0.0.1:${portOf(router)}`, loadPeople: () => people, gatewaySecret: SECRET,
    signin: store,
    sendMail: async (m) => { mails.push(m); },
  });
  await new Promise<void>((r) => gw.listen(0, "127.0.0.1", () => r()));
  servers.push(gw);
  base = `http://127.0.0.1:${portOf(gw)}`;
});
after(() => servers.forEach((s) => s.close()));

const post = async (p: string, body: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as Record<string, any> };
};
const codeFrom = (m: Mail) => (m.text.match(/\b(\d{6})\b/) ?? [])[1];

async function signIn(email: string) {
  assert.equal((await post("/mobile/signin", { email })).status, 200);
  const code = codeFrom(mails[mails.length - 1]);
  return post("/mobile/signin/code", { email, code });
}

test("the phone signs in with the emailed code and gets a token, not a cookie", async () => {
  assert.equal((await post("/mobile/signin", { email: "not an email" })).status, 400);
  const r = await signIn("Sam@Example.com");
  assert.equal(r.status, 200);
  assert.equal(r.json.access, true);
  assert.ok(String(r.json.token).length > 30);
  const wrong = await post("/mobile/signin/code", { email: "sam@example.com", code: "000000" });
  assert.equal(wrong.status, 400);
});

test("with the token, /api/mobile reaches the person's engine, marked as the app and without the token", async () => {
  const { json } = await signIn("sam@example.com");
  const r = await fetch(`${base}/api/mobile/home`, { headers: { authorization: `Bearer ${json.token}`, "x-kindahired-mobile": "0" } });
  assert.equal(r.status, 200);
  const hit = seen[seen.length - 1];
  assert.equal(hit.url, "/api/mobile/home");
  assert.equal(hit.headers["x-kindahired-mobile"], "1");
  assert.equal(hit.headers["x-kindahired-gateway"], SECRET);
  assert.equal(hit.headers.authorization, undefined);
});

test("without a valid token the app gets 401; a website cookie isn't enough", async () => {
  assert.equal((await fetch(`${base}/api/mobile/home`)).status, 401);
  assert.equal((await fetch(`${base}/api/mobile/home`, { headers: { authorization: "Bearer nope" } })).status, 401);
  assert.equal((await fetch(`${base}/api/mobile/home`, { headers: { cookie: "__Host-kh_session=nope" } })).status, 401);
});

test("someone not in yet is told so, with where their request stands", async () => {
  const { json } = await signIn("new@example.com");
  assert.equal(json.access, false);
  const r = await fetch(`${base}/api/mobile/home`, { headers: { authorization: `Bearer ${json.token}` } });
  assert.equal(r.status, 403);
  assert.deepEqual(await r.json(), { error: "not_in_yet", status: "waiting" });
});

test("signing out ends the token", async () => {
  const { json } = await signIn("sam@example.com");
  const auth = { authorization: `Bearer ${json.token}` };
  assert.equal((await post("/mobile/signout", {}, auth)).status, 200);
  assert.equal((await fetch(`${base}/mobile/me`, { headers: auth })).status, 401);
});

test("a client can't mark a website request as the app's", async () => {
  // Signed in on the website: the engine gets the request, but never the app's mark.
  const cookie = `${SESSION_COOKIE}=${store.newSession("sam@example.com")}`;
  const r = await fetch(`${base}/o/1`, { headers: { cookie, "x-kindahired-mobile": "1" } });
  assert.equal(r.status, 200);
  const hit = seen[seen.length - 1];
  assert.equal(hit.url, "/o/1");
  assert.equal(hit.headers["x-kindahired-mobile"], undefined);
  // And a cookie alone never opens the app's API.
  assert.equal((await fetch(`${base}/api/mobile/home`, { headers: { cookie } })).status, 401);
});

// ---------- The router's push relay ----------

let router: Router;
let dir = "";
const pushed: { tokens: string[]; data: Record<string, string> }[] = [];

test("an engine asks the router to push; the router reports tokens the phone no longer has", async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "jh-push-"));
  savePeople([{ id: "ana", email: "ana@example.com", port: 4400, relaySecret: "relay-ana", workerToken: "w", chatId: null }], dir);
  router = await startRouter({
    port: 0, hubDir: dir, botToken: "REAL", webhookSecret: "s", telegramBase: "http://127.0.0.1:1", botUsername: "b", log: () => {},
    push: async (tokens, data) => { pushed.push({ tokens, data }); return { sent: tokens.length - 1, invalid: tokens.filter((t) => t.startsWith("old")) }; },
  });
  const url = `http://127.0.0.1:${router.port}/relay/botrelay-ana/jhPush`;
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tokens: ["new-1", "old-2"], data: { kind: "alert", id: "5" } }) });
  const body = (await r.json()) as { ok: boolean; result: { invalid: string[] } };
  assert.equal(body.ok, true);
  assert.deepEqual(body.result.invalid, ["old-2"]);
  assert.deepEqual(pushed[0].data, { kind: "alert", id: "5" });
  // It works without Telegram linked, and a stranger's secret gets nothing.
  const bad = await fetch(url.replace("relay-ana", "relay-nobody"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(bad.status, 401);
});

after(async () => {
  await router?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
