import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

// A private profile file, so Add never writes to the shared example.
const dir = mkdtempSync(path.join(os.tmpdir(), "jh-titles-"));
mkdirSync(path.join(dir, "context"));
process.env.JH_PROFILE = path.join(dir, "context", "profile.json");

const { useMemoryDb, run, kvSet } = await import("../src/db/index.ts");
const { upsertOpportunity } = await import("../src/db/opportunities.ts");
const { llm } = await import("../src/llm/client.ts");
const { CLOSE_CALL } = await import("../src/pipeline/titles.ts");
const T = await import("../src/pipeline/titles-suggest.ts");
const { handleIncoming, newTitlesText, titlesText } = await import("../src/notify/messages.ts");
const { titles } = await import("../src/web/mobile-api.ts");

const PROFILE = {
  name: "Sam Rivera", headline: "Developer Advocate", location: "Lisbon", email: "sam@example.com", phone: "", portfolio: "", links: [],
  targets: ["Developer relations / developer advocacy", "Community"], keywords: [] as string[],
};
const readProfile = () => JSON.parse(readFileSync(process.env.JH_PROFILE!, "utf8"));
const stub = (titles: string[]) => {
  let calls = 0;
  llm.structured = (async () => { calls++; return { suggestions: titles.map((t) => ({ title: t, from: t, why: "Close to roles you liked" })) }; }) as typeof llm.structured;
  return () => calls;
};
const hooks = { addLink: async () => "", kick: () => {}, watchPage: async () => ({ text: "" }), scanNow: async () => null } as never;

beforeEach(() => {
  useMemoryDb();
  writeFileSync(process.env.JH_PROFILE!, JSON.stringify(PROFILE));
});
after(() => rmSync(dir, { recursive: true, force: true }));

function engage() {
  upsertOpportunity("Acme", "Senior Developer Experience Engineer", { pack_status: "ready" });
  upsertOpportunity("Globex", "Developer Experience Engineer (Remote)", { pack_status: "ready" });
  upsertOpportunity("Initech", "Technical Evangelist", { status: "applied" });
  upsertOpportunity("Hooli", "Ecosystem Manager", { fit_verdict: "apply" });
  upsertOpportunity("Umbrella", "Partner Manager", { status: "skipped", skip_reason: CLOSE_CALL });
}

test("engagement groups titles across seniority and notes, with reasons from the strongest signal", () => {
  engage();
  const e = T.engagedTitles();
  const dx = e.find((x) => T.normTitle(x.title) === "developer experience engineer")!;
  assert.equal(dx.prepared, 2);
  assert.equal(T.reasonFor(dx), "You prepared applications for 2 'Senior Developer Experience Engineer' roles");
  assert.equal(T.reasonFor(e.find((x) => x.title === "Technical Evangelist")!), "You applied to a 'Technical Evangelist' role");
  assert.equal(T.reasonFor(e.find((x) => x.title === "Ecosystem Manager")!), "An 'Ecosystem Manager' role read as a good fit");
  assert.equal(T.reasonFor(e.find((x) => x.title === "Partner Manager")!), "A 'Partner Manager' role came close to your targets");
  assert.equal(e[0].title, "Senior Developer Experience Engineer", "most engaged first");
});

test("suggestions skip targets, search phrases, titles the targets already match, dismissed ones and repeats", async () => {
  engage();
  writeFileSync(process.env.JH_PROFILE!, JSON.stringify({ ...PROFILE, keywords: ["developer relations", "community", "Solutions Engineer"] }));
  run("INSERT INTO title_suggestions (title, norm, status) VALUES ('Partner Manager', 'partner manager', 'dismissed')");
  stub([
    "Developer Relations", // a target's own phrase
    "Sr. Solutions Engineer", // a search phrase, with seniority
    "Community Lead", // the Community target already matches it
    "Partner Manager", // dismissed before
    "Technical Evangelist", "technical evangelist", // twice in one batch
    "Ecosystem Manager", "Developer Experience Engineer", "Integration Engineer", "Platform Advocate", "Partnerships Lead",
  ]);
  const fresh = await T.suggestTitles();
  assert.deepEqual(fresh.map((s) => s.title), ["Technical Evangelist", "Ecosystem Manager", "Developer Experience Engineer", "Integration Engineer", "Platform Advocate"]);
  assert.equal(fresh[0].reason, "You applied to a 'Technical Evangelist' role");
  assert.equal(fresh[3].reason, "Close to roles you liked", "falls back to the model's line when no role matches");

  // The next week, the same proposals add nothing: each was suggested once already.
  stub(["Technical Evangelist", "Ecosystem Manager", "Partner Manager"]);
  assert.deepEqual(await T.suggestTitles(), []);
});

test("no engagement means no AI call; the weekly timer waits seven days", async () => {
  const calls = stub(["Technical Evangelist"]);
  const now = new Date("2026-12-01T09:00:00Z");
  assert.ok(T.suggestionsDue(now));
  assert.deepEqual(await T.suggestTitles(now), []);
  assert.equal(calls(), 0);
  assert.equal(T.suggestionsDue(new Date("2026-12-07T09:00:00Z")), false);
  assert.ok(T.suggestionsDue(new Date("2026-12-08T09:00:00Z")));
  kvSet("titles.lastRun", "");
});

test("Add writes the title into keywords, keeping the target phrases when there were none", async () => {
  engage();
  stub(["Technical Evangelist", "Ecosystem Manager"]);
  const [te] = await T.suggestTitles();
  const r = T.addTitle(te.id);
  assert.ok(r.ok);
  assert.deepEqual(readProfile().keywords, ["developer relations", "developer advocacy", "community", "Technical Evangelist"]);
  assert.deepEqual(readProfile().targets, PROFILE.targets, "targets untouched");
  assert.equal(T.getSuggestion(te.id)!.status, "added");
  // Adding again doesn't duplicate it.
  T.addTitle(te.id);
  assert.equal(readProfile().keywords.filter((k: string) => k === "Technical Evangelist").length, 1);
  assert.deepEqual(T.openSuggestions().map((s) => s.title), ["Ecosystem Manager"]);
});

test("Add with no keywords field at all creates it", async () => {
  const { keywords: _, ...noKeywords } = PROFILE;
  writeFileSync(process.env.JH_PROFILE!, JSON.stringify(noKeywords));
  run("INSERT INTO title_suggestions (title, norm, reason) VALUES ('Ecosystem Manager', 'ecosystem manager', 'x')");
  T.addTitle(1);
  assert.deepEqual(readProfile().keywords, ["developer relations", "developer advocacy", "community", "Ecosystem Manager"]);
});

test("Not for me sticks: the title leaves the list and is never suggested again", async () => {
  engage();
  stub(["Ecosystem Manager"]);
  const [em] = await T.suggestTitles();
  assert.ok(T.dismissTitle(em.id).ok);
  assert.deepEqual(T.openSuggestions(), []);
  assert.deepEqual(readProfile().keywords, [], "the profile is untouched");
  stub(["Ecosystem manager", "Senior Ecosystem Manager"]);
  assert.deepEqual(await T.suggestTitles(), []);
  assert.match(T.suggestionPrompt(PROFILE, T.engagedTitles()), /Turned down: Ecosystem Manager/);
});

test("Telegram: /titles lists targets and suggestions with Add / Not for me, and the buttons act", async () => {
  engage();
  stub(["Technical Evangelist", "Ecosystem Manager"]);
  const fresh = await T.suggestTitles();
  const { text, buttons } = titlesText();
  assert.match(text, /<b>What you're going for<\/b>\nDeveloper relations \/ developer advocacy · Community/);
  assert.match(text, /<b>Titles you might also fit \(2\)<\/b>/);
  assert.match(text, /1\. <b>Ecosystem Manager<\/b>\n {4}An 'Ecosystem Manager' role read as a good fit\./);
  assert.match(text, /Nothing is added unless you tap Add/);
  assert.deepEqual(buttons[0], [{ text: "Add Ecosystem Manager", data: `t:add:${fresh[1].id}` }, { text: "Not for me", data: `t:no:${fresh[1].id}` }]);

  const week = newTitlesText(fresh);
  assert.match(week, /^<b>2 titles you might also fit<\/b>/);
  assert.match(week, /Technical Evangelist/);

  assert.match((await handleIncoming({ kind: "button", text: `t:add:${fresh[0].id}`, chatId: "app" }, hooks))!, /^Added Technical Evangelist/);
  assert.ok(readProfile().keywords.includes("Technical Evangelist"));
  assert.match((await handleIncoming({ kind: "button", text: `t:no:${fresh[1].id}`, chatId: "app" }, hooks))!, /won't be suggested again/);
  assert.match(titlesText().text, /No new titles to suggest right now/);
  assert.match(titlesText().text, /Technical Evangelist/, "an added title shows among what you're going for");
  assert.deepEqual(titlesText().buttons, []);
});

test("Telegram: tidy's t: buttons still work alongside the title ones", async () => {
  assert.equal(await handleIncoming({ kind: "button", text: "t:one:9:999", chatId: "app" }, hooks), "Not found");
});

test("mobile API: suggestions carry the bot's codes", async () => {
  engage();
  stub(["Ecosystem Manager"]);
  const [em] = await T.suggestTitles();
  const t = titles();
  assert.deepEqual(t.targets, PROFILE.targets);
  assert.deepEqual(t.suggestions[0].codes, { add: `t:add:${em.id}`, dismiss: `t:no:${em.id}` });
  assert.match(t.suggestions[0].codes.add, /^[a-z]:\w+:[\w:-]+$/, "passes /act's code check");
});
