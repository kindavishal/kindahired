import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";

// A private data folder, so the saved sessions here never touch a real one.
const dataDir = mkdtempSync(path.join(os.tmpdir(), "jh-connect-"));
process.env.JH_DATA_DIR = dataDir;
const TOKEN = "worker-test-token";
process.env.JH_WORKER_TOKEN = TOKEN;
process.env.HUB_GATEWAY_SECRET = "gw-test-secret";

const { useMemoryDb, kvGet } = await import("../src/db/index.ts");
const { startServer } = await import("../src/web/server.ts");
const { setRestart } = await import("../src/web/setup-keys.ts");
const { xKeyChanges } = await import("../src/web/connections.ts");
const { xMode } = await import("../src/pipeline/x.ts");
const c = await import("../src/sources/connections.ts");

let server: Server;
let base = "";
let restarts = 0;
const GW = { "x-kindahired-gateway": "gw-test-secret" };

before(async () => {
  server = startServer(0);
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setRestart(() => { restarts++; });
  c.setOnConnected(() => {});
});
after(() => {
  setRestart();
  server.closeAllConnections();
  server.close();
  rmSync(dataDir, { recursive: true, force: true });
});
beforeEach(() => {
  useMemoryDb();
  process.env.JH_HUB = "1";
  restarts = 0;
  for (const s of c.SERVICES) rmSync(c.sessionFile(s), { force: true });
  rmSync(path.join(dataDir, ".env"), { force: true });
});

const get = (p: string) => fetch(base + p, { redirect: "manual", headers: GW });
const post = (p: string, form: Record<string, string>) =>
  fetch(base + p, {
    method: "POST", redirect: "manual",
    headers: { ...GW, "content-type": "application/x-www-form-urlencoded", origin: base },
    body: new URLSearchParams(form).toString(),
  });
const sendSession = (body: unknown, token = TOKEN) => fetch(base + "/worker/session", {
  method: "POST",
  headers: { ...GW, authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: JSON.stringify(body),
});

// What Electron's cookies.get() returns.
const LINKEDIN_COOKIES = [
  { name: "li_at", value: "AQEDAT-secret", domain: ".www.linkedin.com", path: "/", secure: true, httpOnly: true, expirationDate: 1893456000.5, sameSite: "no_restriction" },
  { name: "JSESSIONID", value: "\"ajax:123\"", domain: ".www.linkedin.com", path: "/", secure: true, httpOnly: false, sameSite: "unspecified" },
  { name: "evil", value: "x", domain: ".example.com", path: "/" },
];

test("cookies: only the site's own are kept, in the background browser's shape", () => {
  const { cookies, error } = c.cleanCookies("linkedin", LINKEDIN_COOKIES);
  assert.equal(error, undefined);
  assert.deepEqual(cookies.map((x) => x.name), ["li_at", "JSESSIONID"]);
  assert.equal(cookies[0].expires, 1893456000);
  assert.equal(cookies[0].sameSite, "None");
  assert.equal(cookies[1].sameSite, "Lax");
  // No login cookie: not a signed-in session.
  assert.match(c.cleanCookies("linkedin", LINKEDIN_COOKIES.slice(1)).error ?? "", /isn't a signed-in LinkedIn session/);
  // X's login cookie doesn't count for LinkedIn, or the other way round.
  assert.match(c.cleanCookies("x", LINKEDIN_COOKIES).error ?? "", /X session/);
  assert.match(c.cleanCookies("x", "nope").error ?? "", /No cookies/);
});

test("a login from the app is refused until the person agrees to the risk, then saved privately", async () => {
  let res = await sendSession({ service: "linkedin", cookies: LINKEDIN_COOKIES });
  assert.equal(res.status, 409);
  assert.equal(existsSync(c.sessionFile("linkedin")), false);

  // The agreement needs the box ticked.
  res = await post("/setup/connections/linkedin/consent", {});
  assert.equal(res.status, 303);
  assert.equal(c.consent("linkedin"), null);
  res = await post("/setup/connections/linkedin/consent", { understand: "1" });
  assert.equal(res.status, 303);
  assert.ok(c.consent("linkedin"));

  assert.equal((await sendSession({ service: "linkedin", cookies: LINKEDIN_COOKIES }, "wrong")).status, 401);
  assert.equal((await sendSession({ service: "facebook", cookies: LINKEDIN_COOKIES })).status, 400);
  res = await sendSession({ service: "linkedin", cookies: LINKEDIN_COOKIES });
  assert.equal(res.status, 200);
  assert.equal(statSync(c.sessionFile("linkedin")).mode & 0o777, 0o600);
  const saved = JSON.parse(readFileSync(c.sessionFile("linkedin"), "utf8")).cookies as { name: string }[];
  assert.deepEqual(saved.map((x) => x.name), ["li_at", "JSESSIONID"]);
  assert.equal(c.browserConnected("linkedin"), true);
});

test("disconnecting deletes the saved login and the agreement", async () => {
  c.giveConsent("linkedin");
  c.writeSession("linkedin", c.cleanCookies("linkedin", LINKEDIN_COOKIES).cookies);
  const res = await post("/setup/connections/linkedin/disconnect", {});
  assert.equal(res.status, 303);
  assert.equal(existsSync(c.sessionFile("linkedin")), false);
  assert.equal(c.consent("linkedin"), null);
  assert.equal(c.browserConnected("linkedin"), false);
});

test("the page shows the risk note before agreeing, then the login step, then connected", async () => {
  let html = await (await get("/setup/connections")).text();
  assert.match(html, /against LinkedIn&#39;s terms|against LinkedIn's terms/);
  assert.match(html, /kept on kindahired&#39;s server|kept on kindahired's server/);
  assert.match(html, /I understand the risk to my LinkedIn account/);
  assert.match(html, /Official X API \(recommended\)/);

  c.giveConsent("linkedin");
  html = await (await get("/setup/connections")).text();
  assert.match(html, /Waiting for login/);
  assert.doesNotMatch(html, /I understand the risk to my LinkedIn account/);

  c.writeSession("linkedin", c.cleanCookies("linkedin", LINKEDIN_COOKIES).cookies);
  html = await (await get("/setup/connections")).text();
  assert.match(html, /Connected through your login/);

  c.markLoggedOut("linkedin");
  html = await (await get("/setup/connections")).text();
  assert.match(html, /Logged out/);
});

test("X: API keys are the default; the login is used only with a session and the agreement", () => {
  assert.equal(xMode(), null);
  c.writeSession("x", [{ name: "auth_token", value: "t", domain: ".x.com", path: "/" }]);
  assert.equal(xMode(), null, "a session without the agreement is never read");
  c.giveConsent("x");
  assert.equal(xMode(), "browser");
  process.env.X_BEARER_TOKEN = "AAAAtoken";
  try {
    assert.equal(xMode(), "api");
  } finally {
    delete process.env.X_BEARER_TOKEN;
  }
});

test("X key form: saves the token and budget, never accepts junk", async () => {
  assert.deepEqual(xKeyChanges(new URLSearchParams({ X_BEARER_TOKEN: "AAAA%3Dtoken", X_MONTHLY_BUDGET_USD: "20" }), new Map()).changes,
    { X_BEARER_TOKEN: "AAAA%3Dtoken", X_MONTHLY_BUDGET_USD: "20" });
  assert.ok(xKeyChanges(new URLSearchParams({ X_BEARER_TOKEN: "has space" }), new Map()).errors.length);
  assert.ok(xKeyChanges(new URLSearchParams({ X_MONTHLY_BUDGET_USD: "lots" }), new Map()).errors.length);
  assert.deepEqual(xKeyChanges(new URLSearchParams({ X_BEARER_TOKEN__remove: "1" }), new Map([["X_BEARER_TOKEN", "old"]])).changes, { X_BEARER_TOKEN: null });

  const res = await post("/setup/connections/x/keys", { X_BEARER_TOKEN: "AAAAtoken-1234", X_MONTHLY_BUDGET_USD: "" });
  assert.equal(res.status, 200);
  await res.text();
  assert.match(readFileSync(path.join(dataDir, ".env"), "utf8"), /^X_BEARER_TOKEN=AAAAtoken-1234$/m);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(restarts, 1);
});

test("LinkedIn: Read Saved jobs only is shown once connected, saved, and can be turned off", async () => {
  c.giveConsent("linkedin");
  c.writeSession("linkedin", c.cleanCookies("linkedin", LINKEDIN_COOKIES).cookies);
  assert.match(await (await get("/setup/connections")).text(), /Read Saved jobs only/);
  const envFile = path.join(dataDir, ".env");

  let res = await post("/setup/connections/linkedin/tabs", { JH_LINKEDIN_TABS: "saved" });
  assert.equal(res.status, 200);
  await res.text();
  assert.match(readFileSync(envFile, "utf8"), /^JH_LINKEDIN_TABS=saved$/m);
  assert.match(await (await get("/setup/connections")).text(), /name="JH_LINKEDIN_TABS" value="saved" checked/);

  res = await post("/setup/connections/linkedin/tabs", { JH_LINKEDIN_TABS: "saved" });
  assert.equal(res.status, 303, "nothing changed, no restart");

  res = await post("/setup/connections/linkedin/tabs", {});
  await res.text();
  assert.doesNotMatch(readFileSync(envFile, "utf8"), /JH_LINKEDIN_TABS/);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(restarts, 2);
});

test("a logged-out session is noted once and cleared by the next good read", () => {
  c.markLoggedOut("x");
  const first = c.loggedOutAt("x");
  c.markLoggedOut("x");
  assert.equal(c.loggedOutAt("x"), first);
  c.markReadOk("x");
  assert.equal(c.loggedOutAt("x"), null);
  assert.equal(kvGet("x.loggedOutAt"), "");
});

