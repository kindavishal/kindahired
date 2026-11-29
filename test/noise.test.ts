import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { Profile } from "../src/config.ts";
import { all, get, run, useMemoryDb } from "../src/db/index.ts";
import { getOpportunity, upsertOpportunity } from "../src/db/opportunities.ts";
import { breakdown } from "../src/loops/breakdown.ts";
import { dueActions, type ActionRow } from "../src/loops/engine.ts";
import { cardText, companyLabel, digestText, sentences } from "../src/notify/messages.ts";
import { addOpportunity } from "../src/pipeline/ingest.ts";
import { markPostingClosed, staleRoles, tidyStaleRoles, undecidedRoles } from "../src/pipeline/liveness.ts";
import { CLOSE_CALL, screenTitle, titleSignal } from "../src/pipeline/titles.ts";

beforeEach(() => { useMemoryDb(); });

const devrel: Profile = {
  name: "Sam Rivera", headline: "", location: "Bangalore, India", email: "", phone: "", portfolio: "", links: [],
  targets: ["Developer relations / developer advocacy", "Developer community and community management", "Developer experience",
    "Creator, ambassador and partner programs", "Community-led growth"],
} as unknown as Profile;

test("titles: target roles pass, other lines of work and non-roles are blocked", () => {
  for (const t of ["Developer Advocate", "Head of DevRel", "Developer Relations Engineer", "Senior Developer Community Manager", "Creator Partnerships Lead", "Ambassador Program Manager"]) {
    assert.equal(titleSignal(t, devrel), "target", t);
  }
  for (const t of ["Software Engineer II", "Administrator - Kubernetes, Terraform", "Software Engineer- Apprentice", "AI Native Builder - Frontend",
    "Account Executive (DevTools)", "Customer Success Manager", "Moderator", "Volunteer Growth Lead", "Open Roles", "Introductory Call", "Forward Deployed Data Scientist"]) {
    assert.equal(titleSignal(t, devrel), "blocked", t);
  }
  assert.equal(titleSignal("Head of Organic & Affiliates", devrel), "neutral");
});

test("titles: a line of work in your own targets is never blocked", () => {
  const eng = { ...devrel, targets: ["Software engineering", "Frontend development"] } as Profile;
  assert.equal(titleSignal("Software Engineer II", eng), "target");
});

test("a medium match that isn't a target role becomes a close call, not a card", () => {
  assert.deepEqual(screenTitle("Head of Organic & Affiliates", "medium", devrel), { relevance: "medium", closeCall: true, reason: CLOSE_CALL });
  assert.equal(screenTitle("Software Engineer II", "high", devrel).relevance, "low");
  assert.equal(screenTitle("Developer Advocate", "medium", devrel).closeCall, false);
});

test("found roles are screened by title; roles I sent myself are not", () => {
  // The test profile targets product and growth marketing.
  const swe = addOpportunity("Microsoft", "Software Engineer II", { source: "watch:hiringcafe.com" }, "medium");
  assert.equal(getOpportunity(swe.opportunity.id)!.status, "skipped");
  assert.equal(getOpportunity(swe.opportunity.id)!.pack_status, "ready");
  const near = addOpportunity("Helium", "Head of Organic & Affiliates", { source: "x:search" }, "medium");
  assert.equal(getOpportunity(near.opportunity.id)!.skip_reason, CLOSE_CALL);
  assert.equal(getOpportunity(near.opportunity.id)!.pack_status, "none");
  const mine = addOpportunity("Microsoft", "Software Engineer III", { source: "manual" }, "high");
  assert.equal(getOpportunity(mine.opportunity.id)!.pack_status, "queued");
  const fit = addOpportunity("Acme", "Growth Marketing Manager", { source: "watch:x" }, "medium");
  assert.equal(getOpportunity(fit.opportunity.id)!.pack_status, "queued");
  // Close calls show up in the morning summary, and create no to-dos.
  const { text, closeCalls } = digestText();
  assert.equal(closeCalls.length, 1);
  assert.match(text, /Close calls \(1\)/);
  assert.ok(!dueActions().some((a) => a.opportunity_id === near.opportunity.id));
});

test("the card: sentences stay whole, no fake gate, an unnamed company is said plainly, no repeated text", () => {
  assert.deepEqual(sentences("Referrals grew 4x, from 1.7K to 7.2K weekly. I designed it, e.g. the tiers. Then more."),
    ["Referrals grew 4x, from 1.7K to 7.2K weekly.", "I designed it, e.g. the tiers.", "Then more."]);
  assert.equal(companyLabel("8-figure ecom brand"), "Company not named (8-figure ecom brand)");
  assert.equal(companyLabel("The Community Company"), "The Community Company");
  const o = upsertOpportunity("8-figure ecom brand", "Head of Organic & Affiliates", {
    status: "found", fit_verdict: "stretch", hard_gate: "None blocking. Hours must overlap 8 AM to 11 PM IST.",
    who_can_apply: "Remote. No country limits are stated in the post, though a remote role needs to overlap roughly 8 AM to 11 PM IST.",
    pay: "$3K–5K/mo base, plus a percentage of revenue.",
    fit_read: "The affiliate and creator side fits well. Creator-attributed referrals grew 4x, from 1.7K to 7.2K weekly. The organic SEO side is new to you.",
  });
  const text = cardText(o);
  assert.match(text, /^<b>Head of Organic &amp; Affiliates<\/b>\nCompany not named \(8-figure ecom brand\)/);
  assert.match(text, /<b>Stretch<\/b>: The affiliate and creator side fits well\./);
  assert.match(text, /<b>Where:<\/b> Remote\./);
  assert.match(text, /<b>Pay:<\/b> \$3K–5K\/mo base/);
  assert.doesNotMatch(text, /Could rule you out/);
  assert.match(text, /from 1\.7K to 7\.2K weekly/);
  assert.equal(text.match(/affiliate and creator side fits well/g)!.length, 1);
});

test("closing roles: by hand, in bulk from /tidy, and untouched ones that can't be checked", () => {
  const a = upsertOpportunity("Acme", "DevRel", { status: "found", pack_status: "summary" });
  const b = upsertOpportunity("Beta", "Community Lead", { status: "applied" });
  assert.equal(markPostingClosed(a.id)!.status, "skipped");
  assert.equal(markPostingClosed(b.id)!.status, "rejected");
  assert.equal(getOpportunity(a.id)!.posting_state, "closed");

  const old = upsertOpportunity("Gamma", "Community Manager", { status: "decide", source_url: "https://x.com/someone/status/1" });
  const open = upsertOpportunity("Delta", "Developer Advocate", { status: "decide", posting_state: "open" });
  run("UPDATE opportunities SET updated_at = '2026-01-01T00:00:00Z', created_at = '2026-01-01T00:00:00Z' WHERE id IN ($a, $b)", { a: old.id, b: open.id });
  assert.deepEqual(staleRoles(21).map((o) => o.id), [old.id]);
  assert.deepEqual(undecidedRoles(7).map((o) => o.id), [old.id, open.id]);
  assert.deepEqual(tidyStaleRoles().map((o) => o.id), [old.id]);
  assert.equal(getOpportunity(old.id)!.status, "skipped");
  assert.equal(getOpportunity(open.id)!.status, "decide");
});

test("the breakdown names what to do and how many, never 'tasks'", () => {
  const applied = upsertOpportunity("Acme", "DevRel", { status: "applied" });
  const found = upsertOpportunity("Beta", "Community", { status: "decide" });
  const past = new Date(Date.now() - 20 * 86_400_000).toISOString();
  const add = (kind: string, title: string, opp: number | null, due = past) =>
    run("INSERT INTO actions (rule_key, kind, title, due_at, urgent, opportunity_id) VALUES ($k, $kind, $t, $d, 0, $o)", { k: `${kind}:${title}`, kind, t: title, d: due, o: opp });
  add("decide", "Review: Community at Beta", found.id);
  add("follow_up", "Follow up with Acme", applied.id);
  add("follow_up", "Follow up: Rashi", null);
  add("custom", "Fill in the salary on the Aduna application", null);
  add("custom", "Email WLDD with your resume", null);
  const rows = breakdown(all<ActionRow>("SELECT * FROM actions"));
  const texts = rows.map((r) => r.text);
  assert.ok(texts.includes("1 role to decide on: prepare an application, or skip it"));
  assert.ok(texts.includes("1 follow-up on an application you sent"));
  assert.ok(texts.includes("1 follow-up with someone you've talked to"));
  assert.ok(texts.includes("1 application needs a detail only you know"));
  assert.ok(texts.includes("1 email or message to send"));
  assert.ok(texts.every((t) => !/\b(?:tasks?|things?)\b/.test(t)));
  assert.equal(rows.find((r) => r.category === "own_send")!.detail, "Email WLDD with your resume");
  assert.match(rows.find((r) => r.category === "follow_app")!.detail!, /2 or more weeks late/);
  assert.equal(get<{ n: number }>("SELECT count(*) n FROM actions")!.n, 5);
});
