import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { get, logEvent, useMemoryDb } from "../src/db/index.ts";
import { getOpportunity, upsertOpportunity } from "../src/db/opportunities.ts";
import { llm } from "../src/llm/client.ts";
import { categorizeRoles, categoryOf } from "../src/pipeline/categories.ts";
import { CLOSE_CALL } from "../src/pipeline/titles.ts";
import { cardsActedOn, categorySplit, filterOutcomes, sourceQuality } from "../src/web/insights.ts";

beforeEach(() => { useMemoryDb(); });

test("roles read before categories existed get one from their brief; unread ones stay blank", async () => {
  const a = upsertOpportunity("Acme", "DevRel", { status: "applied", company_brief: "Acme makes APIs and SDKs for payments developers." });
  const b = upsertOpportunity("Beta", "Community", { status: "found" });
  const real = llm.structured;
  llm.structured = (async (_label: string, _schema: unknown, opts: { prompt: string }) => ({
    results: [...opts.prompt.matchAll(/id="(\d+)"/g)].map((m) => ({ id: Number(m[1]), category: "Developer tools" })),
  })) as typeof llm.structured;
  try { assert.equal(await categorizeRoles(), 1); } finally { llm.structured = real; }
  assert.equal(categoryOf(getOpportunity(a.id)!), "Developer tools");
  assert.equal(categoryOf(getOpportunity(b.id)!), null);
});

test("interviews by company type, with unread companies last", () => {
  upsertOpportunity("A", "DevRel", { status: "interviewing", company_category: "Developer tools" });
  upsertOpportunity("B", "DevRel", { status: "rejected", company_category: "Developer tools" });
  upsertOpportunity("C", "DevRel", { status: "applied", company_category: "Web3" });
  upsertOpportunity("D", "DevRel", { status: "applied" });
  assert.deepEqual(categorySplit().map((s) => [s.label, s.a, s.b]), [["Developer tools", 1, 2], ["Web3", 0, 1], ["Not read yet", 0, 1]]);
});

test("each source is followed from found to interview, and a noisy one is called out", () => {
  for (const c of ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir"]) upsertOpportunity(c, "Growth Lead", { source: "watch:busy.example", status: "found", fit_verdict: "stretch" });
  upsertOpportunity("Gone", "Engineer", { source: "watch:busy.example", status: "skipped", skip_reason: "Not one of your target roles" });
  upsertOpportunity("Good", "DevRel", { source: "linkedin_saved", status: "interviewing", fit_verdict: "apply", resume_path: "/tmp/x.pdf" });
  const rows = sourceQuality();
  const busy = rows.find((r) => r.found === 7)!;
  assert.deepEqual([busy.screened, busy.shown, busy.prepared], [1, 6, 0]);
  assert.match(busy.note!, /Worth pausing/);
  assert.equal(rows[0].interviews, 1);
  assert.match(rows[0].note!, /1 interview/);
});

test("the filter's reasons for the last 30 days, and close calls you opened", () => {
  const cc = upsertOpportunity("Near", "Growth Manager", { source: "x:search", status: "skipped", skip_reason: CLOSE_CALL });
  upsertOpportunity("Other", "SWE", { source: "x:search", status: "skipped", skip_reason: "Not one of your target roles" });
  upsertOpportunity("Kept", "DevRel", { source: "x:search", status: "found", fit_verdict: "apply" });
  upsertOpportunity("Mine", "DevRel", { source: "manual", status: "found" });
  logEvent("closecall.read", String(cc.id));
  const f = filterOutcomes();
  assert.equal(f.found, 3);
  assert.equal(f.kept, 1);
  assert.deepEqual(f.reasons.map((r) => [r.label, r.n]), [["Title is another line of work", 1], ["Close call: near your targets", 1]]);
  assert.deepEqual([f.closeCalls, f.closeCallsRead], [1, 1]);
});

test("cards you went ahead with, by verdict and company type", () => {
  upsertOpportunity("A", "DevRel", { source: "x:search", status: "applied", fit_verdict: "apply", company_category: "Developer tools" });
  upsertOpportunity("B", "DevRel", { source: "x:search", status: "found", fit_verdict: "apply", company_category: "Developer tools" });
  for (const c of ["Oak", "Pine", "Spruce", "Willow", "Yew"]) upsertOpportunity(c, "Growth", { source: "x:search", status: "dropped", fit_verdict: "stretch", company_category: "Web3" });
  upsertOpportunity("M", "DevRel", { source: "manual", status: "applied", fit_verdict: "apply" });
  const c = cardsActedOn();
  assert.equal(c.total, 7);
  assert.deepEqual(c.verdict.map((v) => [v.label, v.a, v.b]), [["Stretch", 0, 5], ["Good fit", 1, 2]]);
  assert.deepEqual(c.category.map((v) => [v.label, v.a, v.b]), [["Web3", 0, 5], ["Developer tools", 1, 2]]);
  assert.equal(get<{ n: number }>("SELECT count(*) n FROM opportunities")!.n, 8);
});

test("a company type you keep skipping feeds the first screen, until you say keep it", async () => {
  const { addOpportunity } = await import("../src/pipeline/ingest.ts");
  const { keepCategory, skippedCategories, typeCloseCall, TYPE_CLOSE_CALL } = await import("../src/pipeline/categories.ts");
  for (const c of ["Oak", "Pine", "Spruce", "Willow", "Yew"]) upsertOpportunity(`${c} Chain`, "Growth Manager", { source: "x:search", status: "dropped", fit_verdict: "stretch", company_category: "Web3" });
  upsertOpportunity("Acme", "Growth Manager", { source: "x:search", status: "applied", fit_verdict: "stretch", company_category: "Developer tools" });
  assert.deepEqual(skippedCategories().map((s) => s.category), ["Web3"]);

  // Known company, not a target title: a close call before anything is read.
  const known = addOpportunity("Oak Chain", "Marketing Manager", { source: "watch:x" }, "high");
  assert.equal(getOpportunity(known.opportunity.id)!.skip_reason, TYPE_CLOSE_CALL);
  // A target title at the same company still gets read (the example profile targets growth marketing).
  const target = addOpportunity("Oak Chain", "Growth Marketing Lead", { source: "watch:x" }, "high");
  assert.equal(getOpportunity(target.opportunity.id)!.pack_status, "queued");

  // After the read: a Stretch at a skipped type turns into a close call; a Good fit doesn't.
  const s = upsertOpportunity("Fresh Ledger", "Community Lead", { source: "x:search", status: "found", fit_verdict: "stretch", company_category: "Web3", pack_status: "summary" });
  const g = upsertOpportunity("Other Ledger", "Community Lead", { source: "x:search", status: "found", fit_verdict: "apply", company_category: "Web3", pack_status: "summary" });
  assert.equal(typeCloseCall(s.id), true);
  assert.equal(typeCloseCall(g.id), false);
  assert.equal(getOpportunity(s.id)!.status, "skipped");

  keepCategory("Web3");
  assert.deepEqual(skippedCategories(), []);
  keepCategory("Web3", false);
  assert.equal(skippedCategories().length, 1);
});
