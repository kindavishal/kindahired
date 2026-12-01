import { existsSync, readFileSync } from "node:fs";
import type { Resume, ResumeIssue, Term } from "./schema.ts";

/**
 * "Their words, only true ones": the resume may use the posting's own terms, but only where my
 * evidence backs them. The model marks each term; these checks don't take its word for it.
 */

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The term as a whole word or phrase, any case: "Go" is not in "good", "C++" is in "C++ and Rust". */
export function mentions(text: string | null | undefined, term: string): boolean {
  const t = term.trim();
  if (!text || !t) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

const STOP = new Set(["and", "the", "for", "with", "of", "in", "on", "to", "a", "an", "or", "at", "by", "from", "experience", "skills", "strong", "ability"]);
const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}+#]+/u).filter((w) => w.length > 1 && !STOP.has(w));

/** Evidence "speaks to" a term when it names it, or shares one of its words (a five-letter stem is enough). */
export function evidenceSpeaksTo(claim: string, term: string): boolean {
  if (mentions(claim, term)) return true;
  const have = words(claim);
  return words(term).some((w) => have.some((h) => h === w || (w.length >= 5 && h.length >= 5 && h.slice(0, 5) === w.slice(0, 5))));
}

/** Every piece of resume text, with the evidence it cites (none for headline, skills and the like). */
interface Line { where: string; text: string; evidence: number[] }
function lines(r: Resume): Line[] {
  return [
    { where: "Headline", text: r.headline, evidence: [] },
    ...r.specialties.map((s, i) => ({ where: `Specialty ${i + 1}`, text: s, evidence: [] })),
    { where: "Summary", text: r.summary.text, evidence: r.summary.evidence },
    ...r.experience.flatMap((e) => [
      { where: `${e.title} — ${e.company}`, text: e.company_note ?? "", evidence: [] },
      ...e.bullets.map((b, i) => ({ where: `${e.title} — ${e.company}, bullet ${i + 1}`, text: b.text, evidence: b.evidence })),
    ]),
    ...r.projects.map((p) => ({ where: `Project ${p.name}`, text: `${p.name} ${p.text}`, evidence: p.evidence })),
    ...r.community.map((c) => ({ where: c.lead, text: `${c.lead} ${c.text}`, evidence: c.evidence })),
    ...r.education.map((e, i) => ({ where: `Education ${i + 1}`, text: e, evidence: [] })),
    ...r.certifications.map((c, i) => ({ where: `Certification ${i + 1}`, text: c, evidence: [] })),
    ...r.skills.map((s) => ({ where: `Skills: ${s.label}`, text: `${s.label}: ${s.items}`, evidence: [] })),
  ];
}

/**
 * Settles each term against the evidence bank, whatever the model said:
 * - "used" needs cited evidence that exists and speaks to the term, else it is "missing";
 * - a term the resume says on a line whose cited evidence speaks to it is "used";
 * - a "missing" term anywhere in the resume is an issue: the resume says something my evidence doesn't back.
 */
export function checkTerms(r: Resume, evidence: Map<number, string>): { terms: Term[]; issues: ResumeIssue[] } {
  const all = lines(r);
  const issues: ResumeIssue[] = [];
  const seen = new Set<string>();
  const terms: Term[] = [];
  for (const t of r.terms ?? []) {
    const term = t.term.trim();
    if (!term || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    const speaks = (id: number) => evidence.has(id) && evidenceSpeaksTo(evidence.get(id)!, term);
    const backing = new Set(t.status === "used" ? t.evidence.filter(speaks) : []);
    const said = all.filter((l) => mentions(l.text, term));
    for (const l of said) l.evidence.filter(speaks).forEach((id) => backing.add(id));
    const status: Term["status"] = backing.size ? "used" : t.status === "not relevant" ? "not relevant" : "missing";
    terms.push({ term, status, evidence: [...backing] });
    if (status === "missing") {
      for (const l of said) issues.push({ where: l.where, problem: `uses the posting's term "${term}", which your evidence doesn't back` });
    }
  }
  return { terms, issues };
}

/**
 * The last word on no invention: after the rewrite, any line still saying an unbacked term goes
 * (a list keeps its other items), and fill_ins says what was left out and why.
 */
export function guardTerms(r: Resume, evidence: Map<number, string>): Resume {
  const { terms } = checkTerms(r, evidence);
  const missing = terms.filter((t) => t.status === "missing").map((t) => t.term);
  const says = (text: string | null | undefined) => missing.filter((m) => mentions(text, m));
  const hit = new Set<string>();
  const keep = (text: string | null | undefined) => { const s = says(text); s.forEach((m) => hit.add(m)); return !s.length; };
  const fromList = (t: string) => t.split(/\s*[,;·]\s*/).filter((part) => part && keep(part)).join(", ");
  const cut = (t: string) => t.split(/(?<=[.!?])\s+/).filter(keep).join(" ");
  const out: Resume = {
    ...r,
    headline: says(r.headline).reduce((h, m) => { hit.add(m); return h.replace(new RegExp(escapeRe(m), "gi"), "").replace(/\s{2,}/g, " ").trim(); }, r.headline),
    specialties: r.specialties.filter(keep),
    summary: { ...r.summary, text: keep(r.summary.text) ? r.summary.text : cut(r.summary.text) },
    experience: r.experience.map((e) => ({ ...e, company_note: keep(e.company_note) ? e.company_note : null, bullets: e.bullets.filter((b) => keep(b.text)) })),
    projects: r.projects.filter((p) => keep(`${p.name} ${p.text}`)),
    community: r.community.filter((c) => keep(`${c.lead} ${c.text}`)),
    education: r.education.filter(keep),
    certifications: r.certifications.map((c) => (says(c).length ? fromList(c) : c)).filter(Boolean),
    skills: r.skills.map((s) => ({ ...s, items: says(s.items).length ? fromList(s.items) : s.items })).filter((s) => s.items && keep(s.label)),
    terms,
  };
  const notes = [...hit].map((m) => `Left out "${m}": your evidence doesn't back it yet. If it's true, add it with It's true in the resume editor.`);
  return { ...out, fill_ins: [...r.fill_ins, ...notes] };
}

// ---------- Reading terms back for the pack, Telegram and the app ----------

const jsonOf = (pdf: string) => pdf.replace(/\.pdf$/i, ".json");

/** The posting's terms saved with a resume, or null for a resume made before terms existed. */
export function termsFor(resumePath: string | null | undefined): Term[] | null {
  if (!resumePath) return null;
  const file = jsonOf(resumePath);
  if (!existsSync(file)) return null;
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as Resume;
    return Array.isArray(r.terms) ? r.terms : null;
  } catch {
    return null;
  }
}

/** "Uses 7 of the posting's terms; 3 you could back up". Null when there are no terms to speak of. */
export function termsSummary(terms: Term[] | null): string | null {
  if (!terms) return null;
  const used = terms.filter((t) => t.status === "used").length;
  const missing = terms.filter((t) => t.status === "missing").length;
  if (!used && !missing) return null;
  const head = `Uses ${used} of the posting's terms`;
  return missing ? `${head}; ${missing} you could back up` : head;
}

/** Every editable piece of text, keyed as the editor keys it ("summary", "exp.0.bullet.2", "skill.1.items"). */
export function fieldTexts(r: Resume): [string, string][] {
  return [
    ["headline", r.headline],
    ["specialties", r.specialties.join(" · ")],
    ["summary", r.summary.text],
    ...r.experience.flatMap((e, i): [string, string][] => [
      [`exp.${i}.title`, e.title], [`exp.${i}.company`, e.company], [`exp.${i}.company_note`, e.company_note ?? ""], [`exp.${i}.dates`, e.dates],
      ...e.bullets.map((b, j): [string, string] => [`exp.${i}.bullet.${j}`, b.text]),
    ]),
    ...r.projects.flatMap((p, i): [string, string][] => [[`proj.${i}.name`, p.name], [`proj.${i}.link`, p.link ?? ""], [`proj.${i}.text`, p.text]]),
    ...r.community.flatMap((c, i): [string, string][] => [[`comm.${i}.lead`, c.lead], [`comm.${i}.text`, c.text]]),
    ...r.education.map((e, i): [string, string] => [`edu.${i}`, e]),
    ["certs", r.certifications.join(" · ")],
    ...r.skills.flatMap((s, i): [string, string][] => [[`skill.${i}.label`, s.label], [`skill.${i}.items`, s.items]]),
  ];
}

const flat = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Show changes: the field keys whose text isn't anywhere in the base resume. Matching by text,
 * not position, so a new bullet doesn't mark every bullet after it as changed.
 */
export function changedFields(base: Resume, current: Resume): string[] {
  const before = new Set(fieldTexts(base).map(([, t]) => flat(t)));
  return fieldTexts(current).filter(([, t]) => flat(t) && !before.has(flat(t))).map(([k]) => k);
}

/** The field keys whose text uses one of the given terms. */
export function fieldsUsing(r: Resume, terms: string[]): string[] {
  return fieldTexts(r).filter(([, t]) => terms.some((term) => mentions(t, term))).map(([k]) => k);
}
