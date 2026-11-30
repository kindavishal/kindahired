import { z } from "zod";
import { logEvent } from "../db/index.ts";
import { PlanUnavailableError } from "./errors.ts";
import { strictSchema, type Provider } from "./provider.ts";
import { researchSystem, type Effort, type ResearchOpts, type StructuredOpts } from "./providers.ts";

// OpenRouter's OpenAI-compatible API, with the person's own key. Everything is read at call time.
const CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
// Server tools (web search and fetch) are documented on the Responses endpoint.
const RESPONSES_URL = "https://openrouter.ai/api/v1/responses";
const KEY = () => (process.env.OPENROUTER_API_KEY ?? "").trim();

const list = (v: string | undefined, fallback: string) =>
  (v?.trim() || fallback).split(",").map((s) => s.trim()).filter(Boolean);

// An account that has never bought credits can only use free models (OPENROUTER_FREE_ONLY=1,
// set by the setup page from OpenRouter's own key check), so its defaults are free models too.
const freeOnly = () => process.env.OPENROUTER_FREE_ONLY === "1";
// openrouter/free picks any free model that is up, for when both Gemma models are busy.
const FREE = "google/gemma-4-31b-it:free,google/gemma-4-26b-a4b-it:free,openrouter/free";

/** The model list for quick steps: the first is the primary, the rest are backups. */
export const openrouterQuickModels = () =>
  list(process.env.JH_OPENROUTER_QUICK_MODEL, freeOnly() ? FREE : "google/gemma-4-26b-a4b-it:free,qwen/qwen3.8-flash");
/** The model list for full steps. */
export const openrouterModels = () =>
  list(process.env.JH_OPENROUTER_MODEL, freeOnly() ? FREE : "moonshotai/kimi-k3.1-pro,deepseek/deepseek-v4.1-flash");

const backoffMs = () => {
  const n = Number(process.env.JH_OPENROUTER_BACKOFF_MS);
  return Number.isFinite(n) && n >= 0 && process.env.JH_OPENROUTER_BACKOFF_MS ? n : 2000;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Set when the credit runs out, so work waits instead of failing again and again.
let outUntil = 0;

export function openrouterAvailable(): boolean {
  return Boolean(KEY()) && Date.now() >= outUntil;
}

/** For tests: forget the outage window. */
export function resetOpenRouter(): void {
  outUntil = 0;
}

interface Message { role: string; content?: string | null }
interface Response {
  output_text?: string;
  output?: { type?: string; content?: { type?: string; text?: string }[] }[];
  model?: string;
  usage?: unknown;
  choices?: { message?: Message; finish_reason?: string }[];
  error?: { code?: number | string; message?: string };
}

const EFFORT: Record<Effort, string> = { low: "low", medium: "medium", high: "high", xhigh: "high" };

/** Routing and reasoning settings shared by both calls. */
function common(quick: boolean, effort: Effort | undefined) {
  // Private by default: only providers that don't store or train on prompts, and zero data
  // retention on top. No free model has a zero-retention provider, so free-only accounts keep the
  // first rule only. JH_OPENROUTER_ZDR=0 drops both.
  const strict = process.env.JH_OPENROUTER_ZDR !== "0";
  const zdr = strict && !freeOnly();
  return {
    models: quick ? openrouterQuickModels() : openrouterModels(),
    provider: { require_parameters: true, ...(strict ? { data_collection: "deny" } : {}), ...(zdr ? { zdr: true } : {}) },
    reasoning: { effort: EFFORT[effort ?? "medium"] },
    temperature: 0,
  };
}

/** No provider for these models supports a parameter we asked for (often strict JSON schemas). */
class NoEndpointError extends Error {}

async function call(url: string, body: Record<string, unknown>, label: string, timeoutMs: number): Promise<Response> {
  const key = KEY();
  if (!key) throw new PlanUnavailableError("OpenRouter isn't connected: add your OpenRouter key.");
  if (Date.now() < outUntil) throw new PlanUnavailableError("OpenRouter credit is used up; waiting before trying again.");
  let limited = 0;
  let failed = 0;
  for (;;) {
    let res: globalThis.Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
          "HTTP-Referer": "https://kindahired.com",
          "X-Title": "kindahired",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      if (++failed > 2) throw new Error(`${label}: OpenRouter couldn't be reached: ${String((e as Error).message).slice(0, 300)}`);
      await sleep(backoffMs() * failed);
      continue;
    }
    const json = (await res.json().catch(() => ({}))) as Response;
    const msg = (json.error?.message ?? "").slice(0, 300);
    if (res.ok && !json.error) return json;
    if (res.status === 401 || res.status === 403) {
      // OpenRouter's message links to the key's own page; the plain fix says the same without it.
      if (/key limit exceeded/i.test(msg)) throw new PlanUnavailableError("This key's credit limit is used up (a $0 limit counts), so OpenRouter refuses every request, free models included. Raise or remove the key's limit on OpenRouter's API keys page.");
      throw new PlanUnavailableError(`OpenRouter rejected the key${msg ? `: ${msg}` : ""}`);
    }
    if (res.status === 402) {
      outUntil = Date.now() + 3 * 3600_000;
      logEvent("openrouter.credit", label, msg);
      throw new PlanUnavailableError("OpenRouter credit is used up.");
    }
    if (res.status === 429) {
      // Free models are often busy upstream and allow 20 requests a minute, so free-only
      // accounts wait longer (about four minutes in all) before the step is put back to wait.
      const tries = freeOnly() ? 6 : 3;
      if (++limited > tries) throw new PlanUnavailableError(freeOnly() ? "OpenRouter's free models are busy or at their limit right now. Work picks up again later; adding credits avoids this." : "OpenRouter is rate limited right now.");
      const after = Number(res.headers.get("retry-after"));
      const base = freeOnly() ? Math.min(backoffMs() * 4 * 2 ** (limited - 1), 90_000) : backoffMs() * 2 ** (limited - 1);
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 90_000) : base);
      continue;
    }
    if (res.status >= 500) {
      if (++failed > 2) throw new Error(`${label}: OpenRouter ${res.status}: ${msg}`);
      await sleep(backoffMs() * failed);
      continue;
    }
    if (res.status === 404 && /requested parameters/i.test(msg)) throw new NoEndpointError(`${label}: OpenRouter ${res.status}: ${msg}`);
    // Other 404s (no endpoint matches the data policy) and 4xx are config problems.
    throw new Error(`${label}: OpenRouter ${res.status}: ${msg}`);
  }
}

function safeJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(t); } catch { return undefined; }
}

export async function openrouterStructured<S extends z.ZodType>(label: string, schema: S, opts: StructuredOpts, quick: boolean): Promise<z.infer<S>> {
  const js = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>;
  delete js.$schema;
  const strictFormat = { type: "json_schema", json_schema: { name: "answer", strict: true, schema: strictSchema(js) } };
  // Many free models' providers can't hold an answer to a schema. Those get plain JSON mode with
  // the schema in the instructions instead; zod still checks every answer.
  let loose = false;
  const system = () => loose ? `${opts.system}\n\nReply with one JSON object only, no other text, matching this JSON Schema:\n${JSON.stringify(strictSchema(js))}` : opts.system;
  let last = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let json: Response;
    try {
      json = await call(CHAT_URL, {
      ...common(quick, opts.effort),
      messages: [
        { role: "system", content: system() },
        { role: "user", content: attempt ? `${opts.prompt}\n\nYour last answer was invalid: ${last}. Answer again in the exact format.` : opts.prompt },
      ],
      response_format: loose ? { type: "json_object" } : strictFormat,
      max_tokens: opts.maxTokens ?? 16000,
    }, label, 180_000);
    } catch (err) {
      if (!(err instanceof NoEndpointError) || loose) throw err;
      loose = true;
      attempt--;
      continue;
    }
    const parsed = schema.safeParse(safeJson(json.choices?.[0]?.message?.content ?? ""));
    if (parsed.success) {
      logEvent("llm.call", label, { via: "openrouter", model: json.model, usage: json.usage });
      return parsed.data;
    }
    last = parsed.error.message.slice(0, 300);
  }
  throw new Error(`${label}: OpenRouter gave an invalid answer twice: ${last}`);
}

export async function openrouterResearch(label: string, opts: ResearchOpts, quick: boolean): Promise<string> {
  const domains = opts.allowedDomains?.length ? { allowed_domains: opts.allowedDomains } : {};
  const tools = [
    { type: "openrouter:web_search", parameters: { max_results: 5, ...(opts.maxSearches ? { max_uses: opts.maxSearches } : {}) } },
    { type: "openrouter:web_fetch", parameters: domains },
  ];
  const instructions = researchSystem(opts, "Search the web and read the pages you need. Quote links exactly as you found them. Say plainly when you couldn't find something.");
  const { temperature, ...routing } = common(quick, opts.effort);
  // The server tools run on OpenRouter's side, so one request returns the final answer.
  const json = await call(RESPONSES_URL, {
    ...routing,
    temperature,
    instructions,
    input: opts.prompt,
    tools,
    max_tool_calls: (opts.maxSearches ?? 8) + 8,
    max_output_tokens: 16000,
  }, label, 600_000);
  const text = (json.output_text ?? json.output
    ?.filter((o) => o.type === "message")
    .flatMap((o) => o.content ?? [])
    .filter((c) => c.type === "output_text")
    .map((c) => c.text ?? "")
    .join("") ?? "").trim();
  logEvent("llm.research", label, { via: "openrouter", model: json.model, usage: json.usage });
  return text;
}

export const openrouterProvider: Provider = {
  id: "openrouter",
  label: "OpenRouter",
  runsOnComputer: false,
  structured: openrouterStructured,
  research: openrouterResearch,
};
