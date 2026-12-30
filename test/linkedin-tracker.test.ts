import assert from "node:assert/strict";
import { test } from "node:test";
import { collectTracker, type SavedJob, type TrackerList } from "../src/sources/linkedin.ts";

const job = (n: number): SavedJob => ({ jobId: String(n), url: `https://www.linkedin.com/jobs/view/${n}/`, title: `Role ${n}`, company: "Acme", location: null, meta: [] });

/** A Job tracker list in numbered pages of ten, like LinkedIn's. */
function pagedList(total: number) {
  let page = 0;
  const calls = { next: 0, scroll: 0 };
  const list: TrackerList = {
    read: async () => Array.from({ length: Math.min(10, total - page * 10) }, (_, i) => job(page * 10 + i)),
    more: async () => false,
    next: async () => { if ((page + 1) * 10 >= total) return false; page++; calls.next++; return true; },
    scroll: async () => { calls.scroll++; },
  };
  return { list, calls };
}

test("a long numbered list is read to the end, not cut off after a few pages", async () => {
  const { list, calls } = pagedList(205);
  const jobs = await collectTracker(list, 10, 50);
  assert.equal(jobs.length, 205);
  assert.equal(calls.next, 20);
  assert.equal(calls.scroll, 21); // one scroll per page
});

test("paging stops at the page cap", async () => {
  const jobs = await collectTracker(pagedList(205).list, 10, 3);
  assert.equal(jobs.length, 30);
});

test("a list that loads on scroll still uses the scroll budget", async () => {
  let shown = 10;
  const list: TrackerList = {
    read: async () => Array.from({ length: shown }, (_, i) => job(i)),
    more: async () => false,
    next: async () => false,
    scroll: async () => { shown += 10; },
  };
  assert.equal((await collectTracker(list, 4, 50)).length, 50);
});

test("a Next button that shows the same cards again doesn't loop", async () => {
  const list: TrackerList = {
    read: async () => [job(1), job(2)],
    more: async () => false,
    next: async () => true,
    scroll: async () => {},
  };
  assert.equal((await collectTracker(list, 10, 50)).length, 2);
});
