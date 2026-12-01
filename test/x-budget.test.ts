import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { kvSet, useMemoryDb } from "../src/db/index.ts";
import { canSpend } from "../src/sources/x.ts";

beforeEach(() => useMemoryDb());

// A thread read: the post (2 items) and then up to 50 replies with their authors (100 items), at $0.005 each.
const POST = 0.01, REPLIES = 0.5;
const spend = (date: string, dollars: number) => {
  kvSet(`x.spent.${date.slice(0, 7)}`, String(dollars));
  kvSet(`x.spentDay.${date.slice(0, 10)}`, String(dollars));
};

test("the 1st of the month can read a whole thread, though its share is under $0.50", () => {
  for (const first of ["2026-12-01T09:00:00Z", "2027-01-01T00:30:00Z", "2027-03-01T23:00:00Z"]) {
    useMemoryDb();
    const now = new Date(first);
    assert.ok(canSpend(POST, now), `${first}: the post`);
    spend(first, POST);
    assert.ok(canSpend(REPLIES, now), `${first}: its replies, after the post's cent`);
  }
});

test("a second thread read on the 1st waits for the next day", () => {
  spend("2026-12-01", POST + REPLIES);
  assert.ok(!canSpend(REPLIES, new Date("2026-12-01T15:00:00Z")));
  assert.ok(canSpend(REPLIES, new Date("2026-12-02T09:00:00Z")), "the next day starts fresh");
});

test("a request bigger than a thread read still needs the day's share", () => {
  assert.ok(!canSpend(1, new Date("2026-12-01T09:00:00Z")));
});

test("the monthly cap stays hard", () => {
  const now = new Date("2026-12-20T09:00:00Z");
  kvSet("x.spent.2026-12", "14.8");
  assert.ok(!canSpend(REPLIES, now), "only $0.20 left this month");
  assert.ok(canSpend(0.1, now));
});

test("quiet days still roll over, as before", () => {
  // Nothing spent before the 20th: today's share is the whole $15 over the 12 days left, $1.25.
  const now = new Date("2026-12-20T09:00:00Z");
  spend("2026-12-20", 0.5);
  assert.ok(canSpend(0.7, now));
  assert.ok(!canSpend(0.8, now));
});
