import { loadProfile, searchTerms, type Profile } from "../config.ts";

/**
 * A plain check on a job title before any AI reads it. The first screen runs on a small, fast
 * model that calls almost anything "adjacent", so a busy job board sent Software Engineer II and
 * Kubernetes admin roles through as matches. The title alone settles most of those.
 *
 *   target:  the title names one of your target role families ("Developer Advocate").
 *   blocked: the title is a different line of work you don't target ("Software Engineer II"),
 *            or isn't a role at all ("Open Roles", "Introductory Call").
 *   neutral: anything else; the AI's read stands, but a "medium" no longer gets its own card.
 */
export type TitleSignal = "target" | "blocked" | "neutral";

/** Words too broad to mark a title as yours on their own ("Senior Manager", "Developer"). */
const GENERIC = new Set([
  "developer", "developers", "engineer", "engineering", "manager", "management", "lead", "leader", "senior", "head",
  "role", "roles", "program", "programs", "programme", "team", "specialist", "associate", "executive", "director",
  "principal", "staff", "experience", "based", "led", "marketing", "operations", "strategy", "global", "remote",
  "technical", "product", "business", "content", "growth",
]);

/** Lines of work that are a different job from most targets. Dropped when your targets mention them. */
const OTHER_WORK: [string, RegExp][] = [
  ["software engineering", /\b(?:software (?:development )?engineer|sde|swe|software developer|(?:front|back)[- ]?end|full[- ]?stack|mobile developer|ios developer|android developer|web developer|java developer|python developer)\b/i],
  ["infrastructure", /\b(?:devops|site reliability|sre|kubernetes|terraform|cloud (?:platform )?engineer|systems? administrator|administrator|platform engineer|network engineer)\b/i],
  ["data", /\b(?:data scientist|data engineer|data analyst|machine learning engineer|ml engineer|ai engineer)\b/i],
  ["testing", /\b(?:qa|quality assurance|test engineer|sdet)\b/i],
  ["sales", /\b(?:account executive|sales|sdr|bdr|business development representative|inside sales)\b/i],
  ["support", /\b(?:customer success|customer support|support engineer|technical support|help ?desk)\b/i],
  ["recruiting", /\b(?:recruiter|talent acquisition|hr generalist|human resources)\b/i],
  ["finance and legal", /\b(?:accountant|accounting|finance manager|financial analyst|legal counsel|paralegal|auditor)\b/i],
  ["early career", /\b(?:intern|internship|apprentice|apprenticeship|trainee|fresher)\b/i],
  ["moderation", /\b(?:moderator|mod)\b/i],
  ["domain specialist", /\b(?:servicenow|sap (?:consultant|developer)|salesforce developer|domain expert)\b/i],
];

/** Lines that name no role: a heading or a meeting picked up as a job. */
const NOT_A_ROLE = /^(?:open (?:roles?|positions?)|introductory call|intro call|hiring|we(?:'re| are) hiring|jobs?|careers?|various(?: roles)?|multiple (?:roles|positions)|product\/software|general application|tbd|n\/?a)$/i;

const UNPAID = /\b(?:volunteer|unpaid)\b/i;

const stem = (w: string) => w.replace(/(?:acy|ate|ates|ating|ation|ations|ions|ion|s)$/i, "");

function targetsOf(p: Profile) {
  const phrases = searchTerms(p);
  const words = new Set(phrases.flatMap((t) => t.split(/[\s-]+/)).map((w) => w.toLowerCase()).filter((w) => w.length >= 4 && !GENERIC.has(w)).map(stem));
  const all = [...phrases, ...p.targets].join(" ; ");
  const other = OTHER_WORK.filter(([, re]) => !re.test(all)).map(([, re]) => re);
  return { phrases, words, other };
}

export function titleSignal(title: string, profile?: Profile): TitleSignal {
  const t = title.trim();
  if (!t || NOT_A_ROLE.test(t)) return "blocked";
  let p: Profile;
  try { p = profile ?? loadProfile(); } catch { return "neutral"; }
  const { phrases, words, other } = targetsOf(p);
  // Common short forms, spelled out the way targets are written.
  const lower = t.toLowerCase().replace(/\bdev ?rel\b/g, "developer relations").replace(/\bdx\b/g, "developer experience").replace(/\bgtm\b/g, "go-to-market");
  // Unpaid work is never a match, whatever the title says ("Volunteer Growth Lead").
  if (UNPAID.test(t) && !UNPAID.test([...phrases, ...p.targets].join(" "))) return "blocked";
  if (phrases.some((ph) => lower.includes(ph))) return "target";
  if (lower.split(/[^a-z0-9]+/).filter(Boolean).some((w) => words.has(stem(w)))) return "target";
  if (other.some((re) => re.test(t))) return "blocked";
  return "neutral";
}

export type Relevance = "high" | "medium" | "low";
/** What happens to a newly found role: a card, a line in the morning list of close calls, or nothing. */
export type Screened = { relevance: Relevance; closeCall: boolean; reason: string | null };

/** The AI's first read, corrected by the title. */
export function screenTitle(title: string, relevance: Relevance, profile?: Profile): Screened {
  const signal = titleSignal(title, profile);
  if (signal === "blocked") return { relevance: "low", closeCall: false, reason: "Not one of your target roles" };
  if (relevance === "medium" && signal !== "target") return { relevance: "medium", closeCall: true, reason: CLOSE_CALL };
  return { relevance, closeCall: false, reason: null };
}

/** The skip reason a close call carries; the morning summary lists these with a button to read one. */
export const CLOSE_CALL = "Close call: near your targets, not in them";
