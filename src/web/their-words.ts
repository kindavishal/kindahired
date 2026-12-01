import { existsSync, readFileSync } from "node:fs";
import { all } from "../db/index.ts";
import type { Opportunity } from "../db/opportunities.ts";
import { addEvidence } from "../pipeline/evidence.ts";
import type { Resume, Term } from "../resume/schema.ts";
import { changedFields, evidenceSpeaksTo, fieldsUsing, termsFor, termsSummary } from "../resume/terms.ts";
import { esc, icon, postButton } from "./ui.ts";

/**
 * "Their words, only true ones" in the resume editor: the posting's terms, used ones ticked, and
 * an It's true form for each missing one that adds the fact to the evidence bank first.
 */

/** How a fact added from the editor is labelled in the evidence bank, so the panel knows it's there. */
export const addedSource = (term: string) => `Added by you: ${term}`;

function addedTerms(terms: Term[]): Set<string> {
  const sources = new Set(all<{ source: string }>("SELECT source FROM evidence WHERE source LIKE 'Added by you: %'").map((r) => r.source));
  return new Set(terms.filter((t) => sources.has(addedSource(t.term))).map((t) => t.term));
}

/** The resume this one was rewritten from, if any (kept by the rewrite for Show changes). */
export function baseResume(resumePath: string): Resume | null {
  const file = resumePath.replace(/\.pdf$/i, ".base.json");
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, "utf8")) as Resume; } catch { return null; }
}

/**
 * What Show changes marks: lines changed since the version before the last rewrite or, when the
 * resume has never been rewritten, the lines that use the posting's words.
 */
export function showChanges(resume: Resume, base: Resume | null): { keys: string[]; label: string } {
  if (base) return { keys: changedFields(base, resume), label: "Marks the lines that changed since the last version." };
  const used = (resume.terms ?? []).filter((t) => t.status === "used").map((t) => t.term);
  return { keys: fieldsUsing(resume, used), label: "Marks the lines that use the posting's words." };
}

/** The panel. Nothing for resumes made before terms existed, so they look as they always did. */
export function theirWordsPanel(o: Opportunity, resume: Resume, open: string | null, error: string | null = null): string {
  const terms = resume.terms;
  if (!terms?.length) return "";
  const used = terms.filter((t) => t.status === "used");
  const missing = terms.filter((t) => t.status === "missing");
  const added = addedTerms(missing);
  const rewrite = postButton(`/resume/${o.id}/rebuild`, `${icon("refresh")}Rewrite resume with it`, {
    variant: "primary", confirm: "Write this resume again from your experience, including what you just added? Your edits here are replaced.",
  });
  const usedHtml = used.map((t) => `<li class="tw-term tw-used"><span class="tw-mark" aria-hidden="true">${icon("check")}</span>${esc(t.term)}<span class="sr-only"> (in your resume)</span></li>`).join("");
  const missingHtml = missing.map((t, i) => {
    if (added.has(t.term)) {
      return `<li class="tw-term tw-added"><span class="tw-mark" aria-hidden="true">+</span>${esc(t.term)}<span class="chip ok">Evidence added</span></li>`;
    }
    const isOpen = !!open && open.toLowerCase() === t.term.toLowerCase();
    return `<li class="tw-term tw-missing"><details${isOpen ? " open" : ""}><summary><span class="tw-mark" aria-hidden="true">–</span>${esc(t.term)}<span class="btn default sm tw-true">It's true</span></summary>
<form method="post" action="/resume/${o.id}/evidence" class="tw-form">
<input type="hidden" name="term" value="${esc(t.term)}">
<label for="tw-${i}">What did you do that shows <b>${esc(t.term)}</b>?</label>
<p class="small muted">One fact in your own words, naming ${esc(t.term)}, with numbers and dates as they really are. It goes into your evidence first; the resume only uses facts from there.</p>
${isOpen && error ? `<p class="small tw-error" role="alert">${esc(error)}</p>` : ""}
<textarea class="field" id="tw-${i}" name="claim" required rows="3" placeholder="e.g. Used ${esc(t.term)} at …, …"></textarea>
<div class="btn-row"><button class="btn primary sm">Add to my evidence</button></div>
</form></details></li>`;
  }).join("");
  return `<section class="block" id="their-words"><div class="section-head"><h2>Their words</h2><span class="tail small muted">${esc(termsSummary(terms) ?? "")}</span></div>
<div class="panel tw-panel">
<p class="small muted">The posting's own terms. The resume uses one only where your evidence backs it.</p>
${added.size ? `<div class="callout accent" role="status"><p>You added evidence for ${added.size === 1 ? "a term" : `${added.size} terms`}. Rewrite the resume to use it.</p>${rewrite}</div>` : ""}
<div class="tw-cols">
<div><h3 class="small">In your resume <span class="muted">${used.length}</span></h3>${used.length ? `<ul class="tw-list">${usedHtml}</ul>` : `<p class="small muted">None yet.</p>`}</div>
<div><h3 class="small">Not backed yet <span class="muted">${missing.length}</span></h3>${missing.length ? `<ul class="tw-list">${missingHtml}</ul>` : `<p class="small muted">Every term the posting uses is backed.</p>`}</div>
</div></div></section>
<style>
.tw-panel{padding:var(--s4);display:grid;gap:var(--s3)}
.tw-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:var(--s4)}
.tw-cols h3{margin:0 0 6px;font-weight:600}
.tw-list{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.tw-term{font-size:var(--t-sm)}
.tw-term>span,.tw-term summary{display:flex;align-items:center;gap:8px}
.tw-used,.tw-added{display:flex;align-items:center;gap:8px;min-height:30px}
.tw-mark{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;flex:none;font-weight:600}
.tw-used .tw-mark{background:var(--ok-soft);color:var(--ok)}
.tw-used .tw-mark svg{width:12px;height:12px}
.tw-missing .tw-mark,.tw-added .tw-mark{background:var(--surface-2);color:var(--ink-3)}
.tw-missing summary{list-style:none;cursor:pointer;min-height:30px}
.tw-missing summary::-webkit-details-marker{display:none}
.tw-true{margin-left:auto}
.tw-missing details[open] .tw-true{visibility:hidden}
.tw-form{display:grid;gap:6px;padding:8px 0 12px 26px}
.tw-form textarea{width:100%}
.tw-added .chip{margin-left:auto}
.tw-error{color:var(--danger);margin:0}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
</style>`;
}

/** The Show changes toggle and what it marks inside the resume frame. */
export function showChangesToggle(resume: Resume, base: Resume | null): string {
  if (!base && !resume.terms?.some((t) => t.status === "used")) return "";
  const { keys, label } = showChanges(resume, base);
  return `<label class="tw-toggle" title="${esc(label)}"><input type="checkbox" id="rs-changes"> Show changes</label>
<span class="small muted" id="rs-changes-note" hidden>${esc(label)} ${keys.length ? "" : "Nothing to mark."}</span>
<script>addEventListener('DOMContentLoaded',()=>{const KEYS=${JSON.stringify(keys).replace(/</g, "\\u003c")};const box=document.getElementById('rs-changes'),note=document.getElementById('rs-changes-note'),frame=document.getElementById('rs-sheet');
function apply(){note.hidden=!box.checked;const doc=frame&&frame.contentDocument;if(!doc||!doc.body)return;
if(!doc.getElementById('tw-chg')){const s=doc.createElement('style');s.id='tw-chg';s.textContent='.tw-chg{background:#e3f4e8!important;box-shadow:inset 3px 0 0 #2f9e57!important}';doc.head.appendChild(s)}
doc.querySelectorAll('[data-f]').forEach(el=>el.classList.toggle('tw-chg',box.checked&&KEYS.includes(el.dataset.f)))}
try{box.checked=localStorage.getItem('rs-changes')==='1'}catch{}
box.addEventListener('change',()=>{try{localStorage.setItem('rs-changes',box.checked?'1':'0')}catch{};apply()});
frame&&frame.addEventListener('load',apply);apply();})</script>
<style>.tw-toggle{display:inline-flex;align-items:center;gap:6px;font-size:var(--t-sm);cursor:pointer;user-select:none}</style>`;
}

/** The pack's one count line, for the role page. Null for packs made before terms. */
export function theirWordsFact(o: Opportunity): [string, string] | null {
  const line = termsSummary(termsFor(o.resume_path));
  return line ? ["Their words", `<a href="/resume/${o.id}/edit#their-words">${esc(line)}</a>`] : null;
}

/**
 * It's true: the fact goes into the evidence bank, labelled with the term it backs. It must name
 * the term (or share a word with it) so the rewrite can match it; otherwise it is refused.
 */
export function addTermEvidence(term: string, claim: string): { ok: true } | { ok: false; error: string } {
  const t = term.trim(), c = claim.replace(/\s+/g, " ").trim();
  if (!t || !c) return { ok: false, error: "Write the fact first." };
  if (!evidenceSpeaksTo(c, t)) return { ok: false, error: `Name ${t} in the fact, so the resume can match it to the posting.` };
  addEvidence(c, addedSource(t));
  return { ok: true };
}
