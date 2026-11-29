import { z } from "zod";
import { all, logEvent, run } from "../db/index.ts";
import { llm } from "../llm/client.ts";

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
