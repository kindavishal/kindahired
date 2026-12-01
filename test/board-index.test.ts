import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { addBoards, boardFrom, findRoles, initBoardIndex, refreshIndex, titleMatch } from "../src/hub/board-index.ts";
import { SEED_BOARDS } from "../src/hub/board-seed.ts";
import { startRouter } from "../src/hub/router.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-01T09:00:00Z");

/** A fake Greenhouse: each board answers with whatever jobs the test has put there. */
function fakeBoards(boards: Record<string, { id: number; title: string; location?: string; first_published?: string }[] | null>) {
  return async (url: string) => {
    const m = url.match(/boards\/([^/]+)(\/jobs)?$/);
    const jobs = m ? boards[m[1]] : undefined;
    if (!m || jobs === undefined || jobs === null) return new Response("{}", { status: 404 });
    if (!m[2]) return Response.json({ name: m[1] });
    return Response.json({ jobs: jobs.map((j) => ({ ...j, absolute_url: `https://example.test/${m[1]}/${j.id}`, location: { name: j.location ?? "Remote" } })) });
  };
}

function db() {
  const d = new DatabaseSync(":memory:");
  initBoardIndex(d);
  return d;
}

test("a title matches the whole role, or every distinctive word of it", () => {
  assert.equal(titleMatch("Developer Advocate", "Senior Developer Advocate"), 2);
  assert.equal(titleMatch("devrel", "Head of Developer Relations"), 2);
  assert.equal(titleMatch("Developer Advocate", "Advocate, Developer Community"), 1);
  assert.equal(titleMatch("Developer Advocate", "Developer Advocacy Lead"), 1);
  assert.equal(titleMatch("Product Designer", "Senior Product Designer, Growth"), 2);
  assert.equal(titleMatch("Product Designer", "Software Engineer"), 0);
  // Broad words alone don't match: "Product Manager" needs the phrase.
  assert.equal(titleMatch("Product Manager", "Product Marketing Manager"), 0);
  assert.equal(titleMatch("Product Manager", "Senior Product Manager, Payments"), 2);
  // Internships only when asked for.
  assert.equal(titleMatch("Data Analyst", "Data Analyst Intern"), 0);
  assert.equal(titleMatch("Data Analyst Intern", "Data Analyst Intern"), 2);
  // Every word counts apart from level words, so one shared word isn't enough.
  assert.equal(titleMatch("Senior Developer Relations Engineer", "Developer Relations Engineer"), 1);
  assert.equal(titleMatch("Senior Developer Relations Engineer", "Public Relations Executive"), 0);
  assert.equal(titleMatch("Senior Developer Relations Engineer", "International Employee Relations"), 0);
  assert.equal(titleMatch("Account Executive", "Account Manager"), 0);
});

test("boards come from a link or type:slug", () => {
  assert.deepEqual(boardFrom("greenhouse:stripe"), { type: "greenhouse", slug: "stripe" });
  assert.deepEqual(boardFrom("https://jobs.ashbyhq.com/temporal"), { type: "ashby", slug: "temporal" });
  assert.equal(boardFrom("https://example.com/careers"), null);
});

test("the seed list has no repeats", () => {
  const keys = SEED_BOARDS.map((b) => `${b.type}:${b.slug}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(SEED_BOARDS.every((b) => b.company.trim().length > 1));
});

test("refreshing adds roles, closes ones that went away, and dates new ones by when they appeared", async () => {
  const d = db();
  addBoards(d, [{ type: "greenhouse", slug: "acme", company: "Acme" }, { type: "greenhouse", slug: "gone", company: "Gone Inc" }], NOW - 10 * DAY);
  const boards: Parameters<typeof fakeBoards>[0] = {
    acme: [
      { id: 1, title: "Developer Advocate", first_published: new Date(NOW - 20 * DAY).toISOString() },
      { id: 2, title: "Developer Advocate, EMEA" },
    ],
    gone: null,
  };
  let t = NOW - 5 * DAY;
  const first = await refreshIndex(d, { fetch: fakeBoards(boards), now: () => t });
  assert.deepEqual(first, { boards: 2, read: 1, failed: 1, added: 2, closed: 0 });

  boards.acme = [
    { id: 1, title: "Developer Advocate", first_published: new Date(NOW - 20 * DAY).toISOString() },
    { id: 3, title: "Senior Developer Advocate" },
  ];
  t = NOW - 2 * DAY;
  const second = await refreshIndex(d, { fetch: fakeBoards(boards), now: () => t });
  assert.equal(second.added, 1);
  assert.equal(second.closed, 1);

  const r = findRoles(d, "developer advocate", { now: NOW });
  assert.equal(r.total, 2);
  assert.equal(r.companies, 2);
  // The board's own date for #1; for #3, the day the list first saw it (it appeared after the first read).
  const byTitle = Object.fromEntries(r.roles.map((x) => [x.title, x]));
  assert.equal(byTitle["Developer Advocate"].daysOpen, 20);
  assert.equal(byTitle["Senior Developer Advocate"].daysOpen, 2);
  assert.equal(byTitle["Senior Developer Advocate"].company, "Acme");
  // #2 closed, so it's gone from the answer.
  assert.ok(!r.roles.some((x) => x.title === "Developer Advocate, EMEA"));
  // A board that couldn't be read keeps its error for roles:status.
  const gone = d.prepare("SELECT error FROM index_boards WHERE slug = 'gone'").get() as { error: string };
  assert.match(gone.error, /isn't there/);
});

test("a role already up on a board's first read has no known start", async () => {
  const d = db();
  addBoards(d, [{ type: "greenhouse", slug: "acme", company: "Acme" }]);
  await refreshIndex(d, { fetch: fakeBoards({ acme: [{ id: 1, title: "Community Manager" }] }), now: () => NOW });
  const [role] = findRoles(d, "Community Manager", { now: NOW }).roles;
  assert.equal(role.openedAt, null);
  assert.equal(role.daysOpen, null);
});

test("matches: best first, newest first, and at most two from one company", async () => {
  const d = db();
  addBoards(d, [{ type: "greenhouse", slug: "big", company: "Big" }, { type: "greenhouse", slug: "small", company: "Small" }]);
  const at = (days: number) => new Date(NOW - days * DAY).toISOString();
  await refreshIndex(d, {
    now: () => NOW,
    fetch: fakeBoards({
      big: [
        { id: 1, title: "Product Designer", first_published: at(9) },
        { id: 2, title: "Senior Product Designer", first_published: at(1) },
        { id: 3, title: "Staff Product Designer", first_published: at(3) },
        { id: 4, title: "Designer, Product Systems", first_published: at(0) },
      ],
      small: [{ id: 5, title: "Product Designer", first_published: at(30) }],
    }),
  });
  const r = findRoles(d, "Product Designer", { now: NOW });
  assert.equal(r.total, 5);
  assert.deepEqual(r.roles.map((x) => `${x.company}: ${x.title}`), ["Big: Senior Product Designer", "Big: Staff Product Designer", "Small: Product Designer"]);
});

test("GET /early-access/roles answers from the list, and asks for a role when there's none", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "jh-roles-"));
  const router = await startRouter({ port: 0, hubDir: dir, botToken: "T", webhookSecret: "w", telegramBase: "http://127.0.0.1:9", botUsername: "b", log: () => {} });
  try {
    const d = new DatabaseSync(path.join(dir, "router.db"));
    addBoards(d, [{ type: "greenhouse", slug: "acme", company: "Acme" }]);
    await refreshIndex(d, { fetch: fakeBoards({ acme: [{ id: 1, title: "Developer Advocate", first_published: new Date(Date.now() - 4 * DAY).toISOString() }] }) });
    d.close();
    const base = `http://127.0.0.1:${router.port}/early-access/roles`;
    const bad = await fetch(`${base}?role=`);
    assert.equal(bad.status, 400);
    const res = await fetch(`${base}?role=${encodeURIComponent("developer advocate")}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    const body = await res.json() as { total: number; roles: { company: string; daysOpen: number }[] };
    assert.equal(body.total, 1);
    assert.equal(body.roles[0].company, "Acme");
    assert.equal(body.roles[0].daysOpen, 4);
  } finally {
    await router.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
