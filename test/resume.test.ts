import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { test } from "node:test";
import { renderResumePdf } from "../src/resume/render.ts";
import { claimNumbers, validateResume, type Resume } from "../src/resume/schema.ts";

const evidence = new Map<number, string>([
  [1, "Northwind, Head of Developer Experience, Sep 2026 to present: 116 new open-source contributors through 15 partner communities in 11 cities and 6 countries"],
  [2, "Lumen: creator-attributed referrals grew 4x, from 1.7K to 7.2K a week"],
  [3, "Harbor Hacks: 500 hackers and 14 sponsors over two editions"],
]);

export const sample: Resume = {
  headline: "Developer Relations",
  specialties: ["Hackathons", "GitHub communities", "Developer Experience"],
  summary: { text: "I get developers to show up, build and come back. At Northwind I brought 116 new contributors to an open-source AI model.", evidence: [1] },
  experience: [
    {
      title: "Head of Developer Experience", company: "Northwind.dev", company_note: "open-source AI models", dates: "Sep 2026 – Present",
      bullets: [{ text: "Brought in 116 new open-source contributors through 15 partner communities in 11 cities and 6 countries.", evidence: [1] }],
    },
    {
      title: "Creator & Community Lead", company: "Firecrawl", company_note: "Series A, web data API for AI", dates: "Apr 2026 – May 2026",
      bullets: [{ text: "Creator-attributed referrals grew 4x, from 1.7K to 7.2K a week.", evidence: [2] }],
    },
  ],
  projects: [],
  community: [{ lead: "Harbor Hacks", text: "founder and organizer (2019–2020): 500 hackers and 14 sponsors over two editions.", evidence: [3] }],
  education: ["B.Tech, Computer Science and Engineering — Lovely Professional University (2017–2021)"],
  certifications: ["Meta Certified Community Manager", "Trained GitHub Campus Expert"],
  skills: [{ label: "Developer relations", items: "hackathons and build events, GitHub contributor programs" }],
  fill_ins: [],
};

test("pulls claim numbers and ignores years", () => {
  assert.deepEqual(claimNumbers("Grew 4x, from 1.7K to 7.2K in 2026, 300+ partners, 41%."), ["4x", "1.7K", "7.2K", "300+", "41%"]);
});

test("a supported resume passes the check", () => {
  assert.deepEqual(validateResume(sample, evidence), []);
});

test("an invented number is caught", () => {
  const bad: Resume = structuredClone(sample);
  bad.experience[1].bullets[0].text = "Creator-attributed referrals grew 6x in a month.";
  bad.summary.evidence = [99];
  const issues = validateResume(bad, evidence).map((i) => i.problem);
  assert.ok(issues.some((p) => p.includes('"6x"')));
  assert.ok(issues.some((p) => p.includes("E99")));
});

test("renders a PDF in the resume layout", { timeout: 60_000 }, async () => {
  const out = await renderResumePdf(sample, "test_resume.pdf");
  assert.ok(existsSync(out) && statSync(out).size > 10_000);
});

test("blanks are stripped from every field, keeping the rest of a list", async () => {
  const { stripPlaceholders } = await import("../src/resume/schema.ts");
  const r: Resume = structuredClone(sample);
  r.community.push({ lead: "Talks", text: "[FILL IN: talks you've given, with event and year]", evidence: [] });
  r.education.push("[FILL IN: degree, institution, years]");
  r.certifications.push("PMP or other training: [FILL IN]");
  r.skills.push({ label: "Stack", items: "Next.js, Supabase, Linux / Ubuntu: [FILL IN]" });
  assert.ok(validateResume(r, evidence).length >= 4);
  const s = stripPlaceholders(r);
  assert.doesNotMatch(JSON.stringify(s), /FILL IN/);
  assert.equal(s.community.length, sample.community.length);
  assert.equal(s.skills.at(-1)!.items, "Next.js, Supabase");
  assert.deepEqual(validateResume(s, evidence), []);
});

test("editor edits apply in place: changed, removed and added lines, evidence kept", async () => {
  const { applyEdits, blanksIn } = await import("../src/resume/edit.ts");
  const e0 = sample.experience[0];
  const edits: [string, string][] = [
    ["summary", "New summary."],
    ["exp.0.bullet.0", "Edited first bullet."],
    ["exp.0.bullet.new", "A bullet I added."],
    ["exp.1.bullet.0", "  "],
    ["edu.0", "BTech, Somewhere, 2017"],
    ["edu.new", "[FILL IN: second degree]"],
  ];
  const out = applyEdits(sample, edits);
  assert.equal(out.summary.text, "New summary.");
  assert.deepEqual(out.summary.evidence, sample.summary.evidence);
  assert.deepEqual(out.experience[0].bullets, [
    { text: "Edited first bullet.", evidence: e0.bullets[0].evidence },
    { text: "A bullet I added.", evidence: [] },
  ]);
  assert.deepEqual(out.experience[1].bullets, []);
  assert.equal(out.experience[1].company, "Firecrawl");
  assert.deepEqual(out.education, ["BTech, Somewhere, 2017", "[FILL IN: second degree]"]);
  assert.deepEqual(out.skills, sample.skills);
  assert.deepEqual(blanksIn(out), ["Education"]);
});

// ---------- Their words, only true ones ----------

test("the resume step's schema takes terms, and an old resume without them still loads", async () => {
  const { ResumeSchema } = await import("../src/resume/schema.ts");
  const { termsFor, termsSummary } = await import("../src/resume/terms.ts");
  const withTerms = { ...sample, terms: [{ term: "hackathons", status: "used", evidence: [3] }, { term: "Kubernetes", status: "missing", evidence: [] }] };
  assert.equal(ResumeSchema.parse(withTerms).terms.length, 2);
  assert.throws(() => ResumeSchema.parse({ ...sample, terms: [{ term: "Go", status: "maybe", evidence: [] }] }));
  assert.equal(termsSummary(ResumeSchema.parse(withTerms).terms), "Uses 1 of the posting's terms; 1 you could back up");
  assert.equal(termsSummary([{ term: "Go", status: "used", evidence: [1] }]), "Uses 1 of the posting's terms");
  assert.equal(termsSummary([]), null);
  const { writeFileSync, mkdtempSync } = await import("node:fs");
  const dir = mkdtempSync((await import("node:os")).tmpdir() + "/terms-");
  writeFileSync(`${dir}/old.json`, JSON.stringify(sample));
  assert.equal(termsFor(`${dir}/old.pdf`), null);
  assert.equal(termsFor(`${dir}/none.pdf`), null);
});

test("a term counts as used only when cited evidence speaks to it", async () => {
  const { checkTerms } = await import("../src/resume/terms.ts");
  const r: Resume = { ...structuredClone(sample), terms: [
    { term: "event sponsors", status: "used", evidence: [3] }, // E3 names sponsors
    { term: "Kubernetes", status: "used", evidence: [3] }, // E3 says nothing about it
    { term: "open-source contributors", status: "missing", evidence: [] }, // the summary says it, citing E1
    { term: "Go", status: "missing", evidence: [] },
  ] };
  const { terms, issues } = checkTerms(r, evidence);
  const by = Object.fromEntries(terms.map((t) => [t.term, t]));
  assert.equal(by["event sponsors"].status, "used");
  assert.equal(by.Kubernetes.status, "missing");
  assert.equal(by["open-source contributors"].status, "used");
  assert.deepEqual(by["open-source contributors"].evidence, [1]);
  assert.equal(by.Go.status, "missing"); // "Go" is not in "good" or "grew"
  assert.deepEqual(issues, []);
});

test("no invention: an unbacked term in the resume is an issue, and the guard takes it out", async () => {
  const { checkTerms, guardTerms } = await import("../src/resume/terms.ts");
  const r: Resume = structuredClone(sample);
  r.terms = [{ term: "Kubernetes", status: "missing", evidence: [] }, { term: "sponsors", status: "used", evidence: [3] }];
  r.skills.push({ label: "Platform", items: "Kubernetes, Docker" });
  r.experience[0].bullets.push({ text: "Ran Kubernetes clusters for the community demo.", evidence: [1] });
  const { issues } = checkTerms(r, evidence);
  assert.equal(issues.length, 2);
  assert.ok(issues.every((i) => i.problem.includes('"Kubernetes"')));

  const out = guardTerms(r, evidence);
  assert.doesNotMatch(JSON.stringify({ ...out, terms: [], fill_ins: [] }), /Kubernetes/);
  assert.equal(out.skills.at(-1)!.items, "Docker");
  assert.equal(out.experience[0].bullets.length, 1);
  assert.ok(out.fill_ins.some((f) => f.includes('"Kubernetes"')));
  assert.deepEqual(out.terms!.map((t) => t.status), ["missing", "used"]);
  assert.deepEqual(checkTerms(out, evidence).issues, []);
  assert.deepEqual(validateResume(out, evidence), []);
});

test("show changes marks lines whose text is new, not every line after an added bullet", async () => {
  const { changedFields, fieldsUsing } = await import("../src/resume/terms.ts");
  const next: Resume = structuredClone(sample);
  next.experience[0].bullets.unshift({ text: "Ran 3 hackathons a year.", evidence: [3] });
  next.skills[0].items = "hackathons, GitHub contributor programs, docs";
  assert.deepEqual(changedFields(sample, next), ["exp.0.bullet.0", "skill.0.items"]);
  assert.deepEqual(fieldsUsing(sample, ["Hackathons"]), ["specialties", "skill.0.items"]);
});
