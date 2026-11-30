import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { codeMail, declinedMail, inviteMail, parseUpdate, stopToken, stopUrl, updateMail, welcomeMail } from "../src/hub/emails.ts";
import type { Mail } from "../src/hub/mail.ts";
import { sendUpdate } from "../src/hub/updates.ts";

const L = { site: "https://site.example", hub: "https://hub.example" };
const UPDATE = { version: "0.5.0", title: "Less noise", intro: "Here's what changed.", items: [{ title: "Sort every table", text: "By more than one column." }] };

test("every email has the shared layout, a preview line and a plain-text part", () => {
  const all = [codeMail("a@example.com", "123456", L), inviteMail("a@example.com", {}, L), declinedMail("a@example.com", L), welcomeMail("a@example.com", L), updateMail("a@example.com", UPDATE, "https://hub.example/stop", L)];
  for (const m of all) {
    assert.match(m.html, /^<!doctype html>/);
    assert.match(m.html, /width="560"/);
    assert.match(m.html, /https:\/\/site\.example\/brand\/icon-192\.png/);
    assert.match(m.html, /display:none;max-height:0/, `${m.subject}: preheader`);
    assert.doesNotMatch(m.html, /<svg|<script|class="/, `${m.subject}: email-safe markup only`);
    assert.ok(m.text.length > 60 && !/</.test(m.text), `${m.subject}: plain text`);
    assert.match(m.text, /You're getting this because/);
  }
});

test("the sign-in code: code first in the subject, escaped, copyable", () => {
  const m = codeMail("a<b>@example.com", "042913", L);
  assert.equal(m.subject, "042913 is your kindahired code");
  assert.match(m.html, />042913</);
  assert.match(m.html, /a&#60;b&#62;@example\.com/);
});

test("the invite says what to do, and says there's room now after a wait", () => {
  const m = inviteMail("asha@example.com", {}, L);
  assert.match(m.text, /3\. Open kindahired and sign in with asha@example\.com/);
  assert.match(m.html, /href="https:\/\/site\.example\/#get"/);
  assert.match(inviteMail("asha@example.com", { afterWait: true }, L).text, /There's room now, so you're in/);
});

test("the declined email promises to write when there's room and points to running it yourself", () => {
  const m = declinedMail("a@example.com", L);
  assert.match(m.text, /We'll write to you when there's more room/);
  assert.match(m.html, /#run-your-own-copy/);
});

test("updates: an unsubscribe link in the footer and the headers, and the file is checked", () => {
  const stop = stopUrl(L, "s3cret", "A@Example.com");
  assert.match(stop, /^https:\/\/hub\.example\/emails\/stop\?e=A%40Example\.com&t=[0-9a-f]{32}$/);
  assert.equal(stopToken("s3cret", "A@Example.com"), stopToken("s3cret", "a@example.com"));
  assert.notEqual(stopToken("s3cret", "a@example.com"), stopToken("other", "a@example.com"));
  const m = updateMail("a@example.com", { ...UPDATE, items: [{ title: "<b>x</b>", text: "y" }] }, stop, L);
  assert.equal(m.subject, "What's new in kindahired 0.5.0");
  assert.equal(m.headers!["List-Unsubscribe"], `<${stop}>`);
  assert.equal(m.headers!["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(m.html, /Stop these emails/);
  assert.match(m.html, /&#60;b&#62;x/);
  assert.throws(() => parseUpdate({ version: "1", title: "t", intro: "i", items: [] }), /at least one entry/);
  assert.throws(() => parseUpdate({ title: "t", intro: "i", items: [{ title: "a", text: "b" }] }), /"version"/);
});

test("send-update: a preview by default; with --send, everyone not stopped, once each", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "jh-upd-"));
  const file = path.join(dir, "0.5.0.json");
  writeFileSync(file, JSON.stringify(UPDATE));
  const sent: Mail[] = [];
  let fail = "b@example.com";
  const deps = {
    people: () => [{ email: "a@example.com" }, { email: "B@example.com" }, { email: "c@example.com" }],
    stopped: () => new Set(["c@example.com"]),
    secret: "s3cret",
    send: async (m: Mail) => { if (m.to === fail) throw new Error("smtp down"); sent.push(m); },
    sentDir: path.join(dir, "sent"),
    pause: async () => {},
  };
  const env = { LANDING_URL: L.site, HUB_URL: L.hub };
  const dry = await sendUpdate(file, false, deps, env);
  assert.match(dry[0], /2 to send · 0 already sent · 1 stopped/);
  assert.equal(sent.length, 0);
  assert.match(readFileSync(path.join(dir, "0.5.0.preview.html"), "utf8"), /Less noise/);

  const first = await sendUpdate(file, true, deps, env);
  assert.deepEqual(sent.map((m) => m.to), ["a@example.com"]);
  assert.ok(first.some((l) => /Sent 1 of 2\. Run it again/.test(l)));
  fail = "";
  await sendUpdate(file, true, deps, env);
  assert.deepEqual(sent.map((m) => m.to), ["a@example.com", "b@example.com"]);
  assert.match(sent[1].headers!["List-Unsubscribe"], /e=b%40example\.com/);
});
