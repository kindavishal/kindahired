import { renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { loadProfile, PATHS, targetTerms, type Profile } from "../config.ts";
import { all, get, kvGet, kvSet, logEvent, nowIso, run } from "../db/index.ts";
import { llm } from "../llm/client.ts";
import { CLOSE_CALL, titleSignal } from "./titles.ts";

/**
 * More titles: related job titles a person is a fit for, so their search isn't limited to the one
 * or two they typed. About once a week the quick model reads the roles they engaged with (prepared
 * an application for, applied to, read as a good fit, or came close) and proposes 3 to 5 titles
 * that aren't already in the profile. Nothing is added on its own: Add puts a title in the
 * profile's search phrases (`keywords`), Not for me dismisses it for good.
 */

export type SuggestionStatus = "suggested" | "added" | "dismissed";
export interface TitleSuggestion {
  id: number;
  title: string;
  norm: string;
  reason: string | null;
  status: SuggestionStatus;
  created_at: string;
  decided_at: string | null;
}

/** How often new titles are proposed. */
export const SUGGEST_EVERY_DAYS = 7;
/** How far back engagement is read. */
const LOOKBACK_DAYS = 120;
const MAX_SUGGESTIONS = 5;
const LAST_RUN = "titles.lastRun";

const SENIORITY = /^(?:senior|sr|junior|jr|associate|staff|principal|mid|entry|level|i{1,3}|iv|\d+)$/;

/** "Sr. Community Lead (Remote)" -> "community lead": the form titles are matched in. */
export function normTitle(title: string): string {
  return title.toLowerCase().replace(/\(.*?\)/g, " ").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim()
    .split(/\s+/).filter((w) => w && !SENIORITY.test(w)).join(" ");
}

// ---------- What the person engaged with ----------

export interface Engaged {
  title: string;
  applied: number;
  prepared: number;
  goodFit: number;
  closeCalls: number;
}

const weight = (e: Engaged) => e.applied * 4 + e.prepared * 3 + e.goodFit * 2 + e.closeCalls;

/** Role titles from the last few months, grouped, with how the person engaged with each. */
export function engagedTitles(now = new Date()): Engaged[] {
  const rows = all<{ role: string; status: string; pack_status: string; fit_verdict: string | null; skip_reason: string | null; date_applied: string | null }>(
    `SELECT role, status, pack_status, fit_verdict, skip_reason, date_applied FROM opportunities
      WHERE updated_at >= $since AND (pack_status = 'ready' OR fit_verdict = 'apply' OR skip_reason = $close
        OR date_applied IS NOT NULL OR status IN ('applied','interviewing','offer'))`,
    { since: new Date(now.getTime() - LOOKBACK_DAYS * 86400_000).toISOString(), close: CLOSE_CALL },
  );
  const groups = new Map<string, Engaged>();
  for (const r of rows) {
    const key = normTitle(r.role);
    if (!key) continue;
    const g = groups.get(key) ?? { title: r.role.replace(/\s*\(.*?\)\s*/g, " ").trim(), applied: 0, prepared: 0, goodFit: 0, closeCalls: 0 };
    if (r.date_applied || ["applied", "interviewing", "offer"].includes(r.status)) g.applied++;
    if (r.pack_status === "ready") g.prepared++;
    if (r.fit_verdict === "apply") g.goodFit++;
    if (r.skip_reason === CLOSE_CALL) g.closeCalls++;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => weight(b) - weight(a)).slice(0, 30);
}

/** "3 'Community Lead' roles", or "a 'Community Lead' role" for one. */
const roles = (n: number, title: string) => n === 1 ? `${/^[aeiou]/i.test(title) ? "an" : "a"} '${title}' role` : `${n} '${title}' roles`;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The one-line reason for a suggestion, from the strongest thing the person did. */
export function reasonFor(e: Engaged): string {
  if (e.applied) return `You applied to ${roles(e.applied, e.title)}`;
  if (e.prepared) return `You prepared applications for ${roles(e.prepared, e.title)}`;
  if (e.goodFit) return `${cap(roles(e.goodFit, e.title))} read as a good fit`;
  return `${cap(roles(e.closeCalls, e.title))} came close to your targets`;
}

// ---------- Filtering ----------

/** Every title the person already has or has been offered: targets, their parts, search phrases, past suggestions. */
export function knownTitles(p: Profile): Set<string> {
  const known = new Set<string>();
  for (const t of [...p.targets, ...p.targets.flatMap(targetTerms), ...(p.keywords ?? [])]) known.add(normTitle(t));
  for (const r of all<{ norm: string }>("SELECT norm FROM title_suggestions")) known.add(r.norm);
  known.delete("");
  return known;
}

export interface RawSuggestion { title: string; from: string; why: string }

/**
 * The model's proposals, minus anything already in the profile, suggested before or dismissed,
 * titles the targets already match (adding them would change nothing), and duplicates within the batch. Each keeps a reason grounded in the person's own roles.
 */
export function filterSuggestions(raw: RawSuggestion[], p: Profile, engaged: Engaged[]): { title: string; norm: string; reason: string }[] {
  const known = knownTitles(p);
  const byNorm = new Map(engaged.map((e) => [normTitle(e.title), e]));
  const out: { title: string; norm: string; reason: string }[] = [];
  for (const s of raw) {
    const title = s.title.replace(/\s+/g, " ").trim().slice(0, 80);
    const norm = normTitle(title);
    if (!norm || norm.split(" ").length > 6 || known.has(norm) || titleSignal(title, p) === "target") continue;
    known.add(norm);
    const source = byNorm.get(normTitle(s.from)) ?? engaged.find((e) => normTitle(e.title).includes(norm) || norm.includes(normTitle(e.title)));
    const reason = source ? reasonFor(source) : s.why.trim().replace(/\.$/, "").slice(0, 140);
    if (!reason) continue;
    out.push({ title, norm, reason });
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

// ---------- The weekly step ----------

const Proposed = z.object({
  suggestions: z.array(z.object({
    title: z.string().describe("A plain job title, 1 to 4 words, no seniority prefix, no company"),
    from: z.string().describe("The role title in the list it's closest to, copied exactly"),
    why: z.string().describe("One short line on why it fits, citing the roles"),
  })),
});

const SYSTEM = "You help a job seeker widen their search. From the roles they engaged with, suggest other job titles that name the same kind of work, " +
  "so postings under those names reach them too. Suggest 3 to 5. Each is a real, common job title at the same level of work, not a different career. " +
  "Never suggest a title they already target, already search for, or turned down, nor a small variation of one (a seniority word, a plural).";

export function suggestionPrompt(p: Profile, engaged: Engaged[]): string {
  const dismissed = all<{ title: string }>("SELECT title FROM title_suggestions WHERE status = 'dismissed'").map((r) => r.title);
  return [
    `Target roles: ${p.targets.join("; ") || "none"}`,
    `Search phrases: ${(p.keywords ?? []).join("; ") || "none"}`,
    `Turned down: ${dismissed.join("; ") || "none"}`,
    "Roles they engaged with (title: applied / prepared an application / read as a good fit / close call):",
    ...engaged.map((e) => `- ${e.title}: ${e.applied} / ${e.prepared} / ${e.goodFit} / ${e.closeCalls}`),
  ].join("\n");
}

/** Proposes new titles now. Returns the ones added to the list (none when there's nothing to go on). */
export async function suggestTitles(now = new Date(), profile?: Profile): Promise<TitleSuggestion[]> {
  const p = profile ?? loadProfile();
  const engaged = engagedTitles(now);
  kvSet(LAST_RUN, now.toISOString());
  if (!engaged.length) return [];
  const { suggestions } = await llm.structured("titles.suggest", Proposed, { effort: "low", system: SYSTEM, prompt: suggestionPrompt(p, engaged), maxTokens: 2000 });
  const kept = filterSuggestions(suggestions, p, engaged);
  const ids: number[] = [];
  for (const s of kept) {
    const r = run("INSERT INTO title_suggestions (title, norm, reason, created_at) VALUES ($title, $norm, $reason, $at) ON CONFLICT(norm) DO NOTHING",
      { ...s, at: now.toISOString() });
    if (r.changes) ids.push(Number(r.lastInsertRowid));
  }
  logEvent("titles.suggested", null, { proposed: suggestions.length, kept: ids.length });
  return ids.map((id) => getSuggestion(id)!);
}

/** True when a week has passed since titles were last proposed. */
export function suggestionsDue(now = new Date()): boolean {
  const last = kvGet(LAST_RUN);
  return !last || now.getTime() - new Date(last).getTime() >= SUGGEST_EVERY_DAYS * 86400_000;
}

// ---------- Reading and acting ----------

export const getSuggestion = (id: number) => get<TitleSuggestion>("SELECT * FROM title_suggestions WHERE id = $id", { id });
/** Suggestions waiting for an answer, newest first. */
export const openSuggestions = () => all<TitleSuggestion>("SELECT * FROM title_suggestions WHERE status = 'suggested' ORDER BY created_at DESC, id DESC");

function writeProfile(p: Profile) {
  const tmp = `${PATHS.profile}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(p, null, 2) + "\n");
  renameSync(tmp, PATHS.profile);
}

export type TitleResult = { ok: boolean; message: string };

/**
 * Add: the title goes into the profile's search phrases. When there were none, the phrases the
 * targets gave are written out first, so adding one title never narrows the search to it alone.
 */
export function addTitle(id: number): TitleResult {
  const s = getSuggestion(id);
  if (!s) return { ok: false, message: "That suggestion is gone" };
  if (s.status === "added") return { ok: true, message: `${s.title} is already in your search` };
  const p = loadProfile();
  const keywords = p.keywords?.length ? [...p.keywords] : [...new Set(p.targets.flatMap(targetTerms))];
  if (!keywords.some((k) => normTitle(k) === s.norm)) keywords.push(s.title);
  writeProfile({ ...p, keywords });
  run("UPDATE title_suggestions SET status = 'added', decided_at = $at WHERE id = $id", { id, at: nowIso() });
  logEvent("titles.added", String(id));
  return { ok: true, message: `Added ${s.title}. New roles with that title now count as a match.` };
}

/** Not for me: never suggested again. */
export function dismissTitle(id: number): TitleResult {
  const s = getSuggestion(id);
  if (!s) return { ok: false, message: "That suggestion is gone" };
  if (s.status === "added") return { ok: false, message: `${s.title} is already in your search. Remove it from your search phrases instead.` };
  run("UPDATE title_suggestions SET status = 'dismissed', decided_at = $at WHERE id = $id", { id, at: nowIso() });
  logEvent("titles.dismissed", String(id));
  return { ok: true, message: `Got it. ${s.title} won't be suggested again.` };
}
