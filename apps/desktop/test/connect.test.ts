import assert from "node:assert/strict";
import { test } from "node:test";
import { handOff, handOffMessage, RETRY_DELAYS_MS } from "../src/connect.ts";

const LOGGED_IN = [{ name: "li_at", value: "AQE" }, { name: "JSESSIONID", value: "ajax:1" }];
const noSleep = async () => {};

test("hand-off: a login that's there is sent, whoever closed the window", async () => {
  const sent: unknown[] = [];
  const r = await handOff("li_at", { cookies: async () => LOGGED_IN, send: async (c) => { sent.push(c); return { status: 200 }; }, sleep: noSleep });
  assert.deepEqual(r, { status: "connected" });
  assert.deepEqual(sent, [LOGGED_IN]);
});

test("hand-off: no login cookie yet means nothing is sent and the person is told", async () => {
  let sends = 0;
  const r = await handOff("li_at", { cookies: async () => [{ name: "bcookie", value: "x" }], send: async () => { sends++; return { status: 200 }; }, sleep: noSleep });
  assert.deepEqual(r, { status: "not-logged-in" });
  assert.equal(sends, 0);
  assert.match(handOffMessage("LinkedIn", r, true).flash, /closed before the login finished/);
  // Cookies that can't be read count as no login, not a crash.
  assert.deepEqual(await handOff("li_at", { cookies: async () => { throw new Error("gone"); }, send: async () => ({ status: 200 }), sleep: noSleep }), { status: "not-logged-in" });
});

test("hand-off: an engine that's restarting is tried again", async () => {
  const waits: number[] = [];
  let calls = 0;
  const r = await handOff("li_at", {
    cookies: async () => LOGGED_IN,
    send: async () => { calls++; if (calls === 1) throw new Error("ECONNREFUSED"); if (calls === 2) return { status: 502 }; return { status: 200 }; },
    sleep: async (ms) => { waits.push(ms); },
  });
  assert.deepEqual(r, { status: "connected" });
  assert.deepEqual(waits, RETRY_DELAYS_MS.slice(0, 2));
});

test("hand-off: a refusal is final and explained; an engine that stays down gives up", async () => {
  let calls = 0;
  const refused = await handOff("li_at", { cookies: async () => LOGGED_IN, send: async () => { calls++; return { status: 409, error: "Agree first." }; }, sleep: noSleep });
  assert.deepEqual(refused, { status: "failed", error: "Agree first." });
  assert.equal(calls, 1);
  assert.equal(handOffMessage("LinkedIn", refused, false).dialog, "Agree first.");

  calls = 0;
  const down = await handOff("li_at", { cookies: async () => LOGGED_IN, send: async () => { calls++; throw new Error("offline"); }, sleep: noSleep });
  assert.equal(down.status, "failed");
  assert.equal(calls, RETRY_DELAYS_MS.length + 1);
  assert.match((down as { error: string }).error, /Couldn't reach kindahired: offline/);
});
