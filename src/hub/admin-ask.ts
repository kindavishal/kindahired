import type { Answer, SearchContext } from "./admin-search.ts";
import { STATUS_LABEL } from "./admin-challenge.ts";
import { stageOf } from "./admin-person.ts";
import { GEMINI_FREE_MODEL, OPENROUTER_FREE } from "../llm/free-models.ts";

/**
 * Questions the admin search can't answer by itself go to a free model: OpenRouter's free models
 * (with the hub's OPENROUTER_API_KEY), else Gemini's free tier (GEMINI_API_KEY).
 *
 * The model never sees who anyone is. It gets a snapshot of the hub's numbers with people
 * labelled P1, P2…, answers with those labels, and the hub turns them back into people here.
 * Answers are kept for 5 minutes so asking again doesn't spend the free quota.
 */

export interface AskDeps {
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

const DAY = 24 * 3_600_000;
const cache = new Map<string, { at: number; answer: Answer }>();

export const aiAvailable = (env: NodeJS.ProcessEnv = process.env) => Boolean((env.OPENROUTER_API_KEY ?? "").trim() || (env.GEMINI_API_KEY ?? "").trim());

/** The hub's numbers with nobody's name or email in them, and how to map labels back. */
export function snapshot(c: SearchContext): { text: string; labels: Map<string, string> } {
  const labels = new Map<string, string>();
  const ch = new Map(c.challenge.map((r) => [r.person, r]));
  const rows = c.ins.people.map((p, i) => {
    const label = `P${i + 1}`;
    labels.set(label, p.id);
    const s = p.stats, r = ch.get(p.id);
    const ago = (iso: string | null) => (iso ? Math.round((c.now - Date.parse(iso)) / DAY) : null);
    return {
      who: label, stage: stageOf(p), app: p.health, dayOnHub: r?.day ?? null, lastActiveDaysAgo: ago(p.lastActive), telegram: p.telegram,
      roles: s ? { total: s.roles.total, last7d: s.roles.last7d, strongFit: s.roles.strong } : null,
      packs: s ? { built: s.packs.built, failed: s.packs.failed } : null,
      applied: s ? { total: s.applied.total, last7d: s.applied.last7d, today: r?.today?.applied ?? null } : null,
      interviewing: s?.interviewing ?? null, offers: s?.offers ?? null,
      outreach: s ? { sent: s.outreach.sent, replied: s.outreach.replied } : null,
      actions: s ? { open: s.actions.open, overdue: s.actions.overdue } : null,
      desktopJobs24h: s ? { done: s.jobs24h.done, failed: s.jobs24h.failed } : null,
      challenge: r && r.status !== "off" ? { status: STATUS_LABEL[r.status], daysDoneOfLast7: `${r.met}/${r.of}`, streak: r.streak, last14Applied: r.days.map((d) => d.applied) } : null,
      flagged: c.ins.attention.filter((a) => a.person === p.id).map((a) => a.text),
    };
  });
  const t = c.ins.totals;
  const week = c.sent.filter((m) => m.ok && c.now - m.sent_at < 7 * DAY);
  const hub = {
    today: new Date(c.now).toISOString().slice(0, 10),
    totals: t,
    requests: { waiting: c.requests.filter((r) => r.status === "pending").length, waitingForRoom: c.requests.filter((r) => r.status === "declined").length, seatsFree: c.seatsLeft },
    challenge: c.settings.challengeStart ? { startedOn: c.settings.challengeStart, dailyTarget: c.settings.challengeTarget } : "not running",
    automaticNudges: c.settings.autoNudges ? "on" : "paused",
    messagesSentThisWeek: { automatic: week.filter((m) => m.auto).length, byOperator: week.filter((m) => !m.auto).length },
    funnel: c.ins.funnel.map((f) => ({ step: f.label, people: f.count })),
    people: rows,
  };
  return { text: JSON.stringify(hub), labels };
}

const SYSTEM = `You answer questions from the operator of kindahired, a job-search tool, about the people using it. Use only the JSON snapshot you're given; never guess beyond it. People are labelled P1, P2 and so on; refer to them only by those labels.
Reply with one JSON object and nothing else:
{"title": "the answer in one short sentence, with the number", "text": "one or two sentences on what's behind it, or what to do next; may be empty", "people": ["P1", "P2"]}
"people" lists who the answer is about, most relevant first, at most 25; leave it empty when it isn't about particular people. If the snapshot can't answer the question, say so in "title" and what it would need in "text". Plain words, no markdown.`;

function parse(raw: string): { title: string; text?: string; people?: string[] } | null {
  const m = /\{[\s\S]*\}/.exec(raw);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as { title?: unknown; text?: unknown; people?: unknown };
    if (typeof o.title !== "string" || !o.title.trim()) return null;
    return {
      title: o.title.trim().slice(0, 200),
      text: typeof o.text === "string" ? o.text.trim().slice(0, 600) : undefined,
      people: Array.isArray(o.people) ? o.people.filter((x): x is string => typeof x === "string").slice(0, 25) : [],
    };
  } catch {
    return null;
  }
}

async function callOpenRouter(f: typeof fetch, key: string, question: string, data: string): Promise<{ raw: string; model: string }> {
  const models = OPENROUTER_FREE.split(",");
  const res = await f("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "kindahired admin" },
    body: JSON.stringify({ model: models[0], models, temperature: 0.1, max_tokens: 700, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: `Snapshot:\n${data}\n\nQuestion: ${question}` }] }),
    signal: AbortSignal.timeout(25_000),
  });
  const body = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[]; model?: string; error?: { message?: string } } | null;
  if (!res.ok || !body?.choices?.[0]?.message?.content) throw new Error(body?.error?.message ?? `OpenRouter said ${res.status}`);
  return { raw: body.choices[0].message.content, model: body.model ?? models[0] };
}

async function callGemini(f: typeof fetch, key: string, question: string, data: string): Promise<{ raw: string; model: string }> {
  const model = GEMINI_FREE_MODEL();
  const res = await f(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: `Snapshot:\n${data}\n\nQuestion: ${question}` }] }], generationConfig: { temperature: 0.1, maxOutputTokens: 700, responseMimeType: "application/json" } }),
    signal: AbortSignal.timeout(25_000),
  });
  const body = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[]; error?: { message?: string } } | null;
  const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  if (!res.ok || !text) throw new Error(body?.error?.message ?? `Gemini said ${res.status}`);
  return { raw: text, model };
}

/** Asks a free model; null when none is set up. Throws when every model failed. */
export async function askAi(question: string, c: SearchContext, deps: AskDeps = {}): Promise<Answer | null> {
  const env = deps.env ?? process.env, f = deps.fetch ?? fetch;
  const orKey = (env.OPENROUTER_API_KEY ?? "").trim(), gKey = (env.GEMINI_API_KEY ?? "").trim();
  if (!orKey && !gKey) return null;
  const q = question.trim().slice(0, 300);
  const { text: data, labels } = snapshot(c);
  const key = `${q.toLowerCase()}\n${data}`;
  const hit = cache.get(key);
  if (hit && c.now - hit.at < 5 * 60_000) return hit.answer;

  const errors: string[] = [];
  for (const call of [orKey ? () => callOpenRouter(f, orKey, q, data) : null, gKey ? () => callGemini(f, gKey, q, data) : null]) {
    if (!call) continue;
    try {
      const { raw, model } = await call();
      const out = parse(raw);
      if (!out) { errors.push(`${model} didn't answer in the expected form`); continue; }
      const byId = new Map(c.ins.people.map((p) => [p.id, p]));
      // Labels the model made up are dropped; real ones turn back into people.
      const people = (out.people ?? []).map((l) => byId.get(labels.get(l.toUpperCase()) ?? "")).filter((p) => p !== undefined)
        .map((p) => ({ id: p.id, email: p.email, sub: stageOf(p) }));
      const fix = (s: string) => s.replace(/\bP(\d+)\b/g, (m) => byId.get(labels.get(m) ?? "")?.email ?? m);
      const answer: Answer = { title: fix(out.title), text: out.text ? fix(out.text) : undefined, people, ai: { model } };
      cache.set(key, { at: c.now, answer });
      return answer;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  throw new Error(errors.join("; ") || "No model answered.");
}

/** For tests. */
export const clearAskCache = () => cache.clear();
