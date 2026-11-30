import assert from "node:assert/strict";
import { test } from "node:test";
import { peek, peekService } from "../src/hub/peek.ts";

const now = Date.parse("2026-11-30T00:00:00Z");
const day = (n: number) => new Date(now - n * 86_400_000).toISOString();
// A fake internet: only the boards' public APIs answer, and every URL asked for is recorded.
function fakeBoards(asked: string[] = []) {
  return async (url: string) => {
    asked.push(url);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url === "https://boards-api.greenhouse.io/v1/boards/northwind/jobs") return json({ jobs: [
      { id: 11, title: "Developer Community Lead", absolute_url: "https://job-boards.greenhouse.io/northwind/jobs/11", location: { name: "Remote" }, first_published: day(2) },
      { id: 12, title: "Staff Engineer", absolute_url: "https://job-boards.greenhouse.io/northwind/jobs/12", location: { name: "Bengaluru" }, first_published: day(20) },
    ] });
    if (url === "https://boards-api.greenhouse.io/v1/boards/northwind") return json({ name: "Northwind" });
    return new Response("not found", { status: 404 });
  };
}

test("a company name finds its board and summarises it", async () => {
  const r = await peek("Northwind", fakeBoards(), now);
  assert.equal(r.kind, "company");
  if (r.kind !== "company") return;
  assert.equal(r.company, "Northwind");
  assert.equal(r.boardLabel, "Greenhouse");
  assert.equal(r.open, 2);
  assert.equal(r.remote, 1);
  assert.equal(r.newThisWeek, 1);
  assert.equal(r.latest[0].title, "Developer Community Lead");
  assert.equal(r.latest[0].postedDaysAgo, 2);
});

test("a posting link picks out that role", async () => {
  const r = await peek("https://job-boards.greenhouse.io/northwind/jobs/12", fakeBoards(), now);
  assert.equal(r.kind === "company" && r.role?.title, "Staff Engineer");
});

test("other links are never fetched, only named", async () => {
  const asked: string[] = [];
  const r = await peek("https://www.linkedin.com/jobs/view/123", fakeBoards(asked), now);
  assert.equal(r.kind, "link");
  assert.equal(asked.length, 0);
  const local = await peek("http://127.0.0.1:8080/admin", fakeBoards(asked), now);
  assert.equal(local.kind, "link");
  assert.equal(asked.length, 0);
});

test("a board's name explains what kindahired does there; nothing found says so", async () => {
  assert.equal((await peek("linkedin", fakeBoards(), now)).kind, "board");
  assert.equal((await peek("Nobody Corp", fakeBoards(), now)).kind, "none");
});

test("the public route caches answers and caps each address", async () => {
  const asked: string[] = [];
  const svc = peekService(fakeBoards(asked), { perMinute: 2 });
  await svc.ask("Northwind", "1.1.1.1", now);
  const n = asked.length;
  await svc.ask("northwind", "1.1.1.1", now);
  assert.equal(asked.length, n);
  await svc.ask("Other", "1.1.1.1", now);
  assert.equal(await svc.ask("Third", "1.1.1.1", now), "slow down");
});
