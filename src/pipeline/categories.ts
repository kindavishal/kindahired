import { z } from "zod";
import { all, get, kvGet, kvSet, logEvent, run } from "../db/index.ts";
import { llm } from "../llm/client.ts";
import { getOpportunity, lockedFields, updateOpportunity } from "../db/opportunities.ts";

/**
 * What kind of company a role is at. New roles get it from the posting read, which sees the
 * company brief; older roles get it from one quick pass over their briefs. A role whose company
 * was never read has none: the insights page counts it as "Not read yet", never a guess.
 */
export const CATEGORIES = [
  "AI lab", "Developer tools", "Cloud and infrastructure", "SaaS", "Fintech", "Consumer and e-commerce",
  "Web3", "Agency or recruiter", "IT services", "Education", "Other",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** The prompt text for the posting read's company_category field. */
export const CATEGORY_HINT =
  "What kind of company this is, from its brief: AI lab (builds AI models), Developer tools (products for developers: APIs, SDKs, databases, dev platforms), " +
  "Cloud and infrastructure, SaaS (business software), Fintech, Consumer and e-commerce (apps, brands, D2C, marketplaces), Web3 (crypto, blockchain, DAO), " +
  "Agency or recruiter (hiring on behalf of another company, staffing, marketing agencies), IT services (outsourcing, consulting, systems integrators), Education, or Other.";

const Categorized = z.object({
  results: z.array(z.object({ id: z.number(), category: z.enum(CATEGORIES) })),
});

/** The category, or null when the role's company hasn't been read yet. */
export function categoryOf(o: { company_category?: string | null }): Category | null {
  return o.company_category && (CATEGORIES as readonly string[]).includes(o.company_category) ? o.company_category as Category : null;
}

/**
 * Roles read before categories existed, or whose read left it blank: one quick call per 40
 * companies, from the brief the posting read already wrote. Roles with no brief stay blank.
 */
export async function categorizeRoles(limit = 120): Promise<number> {
  const rows = all<{ id: number; company: string; company_brief: string }>(
    "SELECT id, company, company_brief FROM opportunities WHERE company_category IS NULL AND company_brief IS NOT NULL AND length(company_brief) > 40 ORDER BY id DESC LIMIT $n",
    { n: limit },
  );
  let done = 0;
  for (let i = 0; i < rows.length; i += 40) {
    const batch = rows.slice(i, i + 40);
    const { results } = await llm.structured("company.category", Categorized, {
      effort: "low", maxTokens: 4000,
      system: `For each company, pick its category. ${CATEGORY_HINT} Go by what the company itself does, not by the role.`,
      prompt: batch.map((r) => `<company id="${r.id}" name="${r.company.replace(/"/g, "'")}">\n${r.company_brief.slice(0, 600)}\n</company>`).join("\n"),
    });
    for (const r of results) {
      if (!batch.some((b) => b.id === r.id)) continue;
      run("UPDATE opportunities SET company_category = $c WHERE id = $id AND company_category IS NULL", { c: r.category, id: r.id });
      done++;
    }
  }
  if (done) logEvent("company.categorized", null, { count: done });
  return done;
}

// ---------- Company types you skip ----------

/** A Stretch role at a company type you skip becomes a close call instead of a card. */
export const TYPE_CLOSE_CALL = "Close call: a company type you usually skip";
/** How many cards of one type, with none acted on, before that type counts as skipped. */
export const SKIP_AFTER = 5;

/** Types you said to keep sending, whatever the numbers say. */
export function keptCategories(): Set<string> {
  try { return new Set(JSON.parse(kvGet("categories.keep") ?? "[]")); } catch { return new Set(); }
}
export function keepCategory(cat: string, keep = true) {
  const s = keptCategories();
  if (keep) s.add(cat); else s.delete(cat);
  kvSet("categories.keep", JSON.stringify([...s]));
}

export type SkippedType = { category: Category; cards: number };
/**
 * Company types you've had at least SKIP_AFTER cards for and gone ahead with none (prepared or
 * applied). Learned from what you do, never set up front; "Other" never counts.
 */
export function skippedCategories(): SkippedType[] {
  const rows = all<{ company_category: string; cards: number; acted: number }>(
    `SELECT company_category, count(*) cards,
       sum(resume_path IS NOT NULL OR pack_status IN ('approved','building','ready') OR status IN ('applied','interviewing','offer','rejected')) acted
     FROM opportunities
     WHERE fit_verdict IN ('apply','stretch') AND company_category IS NOT NULL AND company_category != 'Other'
       AND coalesce(source, '') NOT IN ('manual', 'linkedin_saved')
     GROUP BY company_category`);
  const kept = keptCategories();
  return rows.filter((r) => r.cards >= SKIP_AFTER && !r.acted && !kept.has(r.company_category))
    .map((r) => ({ category: r.company_category as Category, cards: r.cards }))
    .sort((a, b) => b.cards - a.cards);
}

/** The company's type from an earlier role there, if any was read: known before this role is. */
export function knownCategory(company: string): Category | null {
  const r = get<{ company_category: string }>(
    "SELECT company_category FROM opportunities WHERE lower(company) = lower($c) AND company_category IS NOT NULL ORDER BY id DESC LIMIT 1",
    { c: company.trim() });
  return r ? categoryOf(r) : null;
}

/**
 * After the first read: a Stretch role at a type you skip goes to the morning list of close
 * calls instead of arriving as a card. A role you asked to have read (its status is yours) and a
 * Good fit always come through.
 */
export function typeCloseCall(id: number): boolean {
  const o = getOpportunity(id);
  if (!o || o.fit_verdict !== "stretch" || o.status !== "found" || lockedFields(o).has("status")) return false;
  if (["manual", "linkedin_saved"].includes(o.source ?? "")) return false;
  const cat = categoryOf(o);
  if (!cat || !skippedCategories().some((s) => s.category === cat)) return false;
  updateOpportunity(o.id, { status: "skipped", skip_reason: TYPE_CLOSE_CALL });
  logEvent("screen.type_close_call", o.id, { category: cat });
  return true;
}
