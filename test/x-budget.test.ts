import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { kvSet, useMemoryDb } from "../src/db/index.ts";
import { canSpend } from "../src/sources/x.ts";

beforeEach(() => useMemoryDb());

// A thread read asks for up to 50 replies: 100 billable items at $0.005, so $0.50 at most.
const THREAD_READ = 0.5;

test("the 1st of the month can read a thread, though its share is under $0.50", () => {
  for (const first of ["2026-12-01T09:00:00Z", "2027-01-01T00:30:00Z", "2027-03-01T23:00:00Z"]) {
    assert.ok(canSpend(THREAD_READ, new Date(first)), first);
  }
});

test("the first request of any day fits, up to one full page; after that the day's share applies", () => {
  const now = new Date("2026-12-01T09:00:00Z");
  // One full page (100 posts and their authors) is the most one request can be priced at.
  assert.ok(canSpend(1, now));
  assert.ok(!canSpend(1.01, now), "bigger than one request still needs the day's share");
  // Once something is spent today, the next request needs room in today's share (~$0.48 on the 1st).
  kvSet("x.spent.2026-12", "0.5");
  kvSet("x.spentDay.2026-12-01", "0.5");
  assert.ok(!canSpend(THREAD_READ, now), "a second thread read on the 1st waits for tomorrow");
  assert.ok(canSpend(THREAD_READ, new Date("2026-12-02T09:00:00Z")), "the next day starts fresh");
});

test("the monthly cap stays hard, even for a day's first request", () => {
  const now = new Date("2026-12-20T09:00:00Z");
  kvSet("x.spent.2026-12", "14.8");
  assert.ok(!canSpend(THREAD_READ, now), "only $0.20 left this month");
  assert.ok(canSpend(0.1, now));
});

test("quiet days still roll over, as before", () => {
  // Nothing spent by the 20th: today's share is the whole $15 over the 12 days left, $1.25.
  const now = new Date("2026-12-20T09:00:00Z");
  kvSet("x.spentDay.2026-12-20", "0.5");
  kvSet("x.spent.2026-12", "0.5");
  assert.ok(canSpend(0.7, now));
  assert.ok(!canSpend(0.8, now));
});
