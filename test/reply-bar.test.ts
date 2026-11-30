import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { env } from "../src/config.ts";
import { kvGet, kvSet, useMemoryDb } from "../src/db/index.ts";
import { clearReplyBar, send } from "../src/notify/telegram.ts";

const realFetch = globalThis.fetch;
let sent: Record<string, unknown>[] = [];

beforeEach(() => {
  useMemoryDb();
  sent = [];
  delete process.env.JH_NO_TELEGRAM;
  env.telegramToken = "test-token";
  kvSet("telegram.chatId", "42");
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }));
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  process.env.JH_NO_TELEGRAM = "1";
  env.telegramToken = "";
});

test("questions never go out as a 'reply to this' prompt", async () => {
  await send("Answers for Acme, one per line", undefined, { forceReply: "One answer per line" });
  assert.equal(sent.length, 1);
  assert.equal((sent[0].reply_markup as { force_reply?: boolean } | undefined)?.force_reply, undefined);
});

test("a reply bar left by an older version is taken away once, only where one was sent", async () => {
  assert.equal(await clearReplyBar(), false); // never sent a prompt: nothing to clear
  assert.equal(sent.length, 0);

  useMemoryDb();
  kvSet("telegram.chatId", "42");
  kvSet("fill:202", "224");
  assert.equal(await clearReplyBar(), true);
  assert.deepEqual(sent[0].reply_markup, { remove_keyboard: true });
  assert.ok(kvGet("telegram.replyBarCleared"));
  assert.equal(await clearReplyBar(), false);
  assert.equal(sent.length, 1);
});
