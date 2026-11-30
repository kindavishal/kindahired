import { z } from "zod";
import { logEvent } from "../db/index.ts";
import { describeStep } from "../worker/describe.ts";
import { enqueueCli } from "../worker/queue.ts";
import { spawnCodex, SCHEMA_JSON_FLAG, type CodexResult } from "./codex-cli.ts";
import type { Provider } from "./provider.ts";
import { strictSchema, viaWorker } from "./provider.ts";
import { researchSystem, type Effort, type ResearchOpts, type StructuredOpts } from "./providers.ts";

// ---------- Codex, on my ChatGPT plan ----------

const TIMEOUT_MS = 20 * 60_000;

/** The model for quick steps through Codex; unset leaves it to the CLI's default. */
export const codexQuickModel = () => process.env.JH_CODEX_QUICK_MODEL || undefined;

/** What to put in front of the task: Codex has no system-prompt flag. */
const withInstructions = (system: string, prompt: string) => `<instructions>\n${system}\n</instructions>\n\n<task>\n${prompt}\n</task>`;

// With JH_CLAUDE_VIA=worker (on the hub) the call goes to the person's desktop worker, which runs
// the same arguments there.
function runCodex(label: string, args: string[], prompt: string, effort: Effort | undefined, quick: boolean): Promise<CodexResult> {
  const model = quick ? codexQuickModel() : process.env.JH_CODEX_MODEL || undefined;
  const full = [
    "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "--ignore-user-config", "--ignore-rules",
    ...(model ? ["-m", model] : []),
    "-c", `model_reasoning_effort="${effort ?? "medium"}"`,
    ...args,
    "-",
  ];
  return viaWorker() ? enqueueCli("codex", full, prompt, TIMEOUT_MS, describeStep(label)) as Promise<CodexResult> : spawnCodex(full, prompt, TIMEOUT_MS);
}

function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(t); } catch { return undefined; }
}

async function codexStructured<S extends z.ZodType>(label: string, schema: S, opts: StructuredOpts, quick: boolean): Promise<z.infer<S>> {
  const json = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>;
  delete json.$schema;
  const schemaArgs = [SCHEMA_JSON_FLAG, JSON.stringify(strictSchema(json))];
  let last = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt = attempt ? `${opts.prompt}\n\nYour last answer was invalid: ${last}. Answer again in the exact format.` : opts.prompt;
    const res = await runCodex(label, schemaArgs, withInstructions(opts.system, prompt), opts.effort, quick);
    const parsed = schema.safeParse(parseJson(res.text));
    if (parsed.success) {
      logEvent("llm.call", label, { via: "codex" });
      return parsed.data;
    }
    last = parsed.error.message.slice(0, 300);
  }
  throw new Error(`${label}: Codex gave an invalid answer twice: ${last}`);
}

async function codexResearch(label: string, opts: ResearchOpts, quick: boolean): Promise<string> {
  const system = researchSystem(opts, "When you're done, reply with your findings as plain text.");
  const res = await runCodex(label, ["-c", 'web_search="live"'], withInstructions(system, opts.prompt), opts.effort, quick);
  logEvent("llm.research", label, { via: "codex" });
  return res.text.trim();
}

export const codexProvider: Provider = {
  id: "codex",
  label: "Codex",
  runsOnComputer: true,
  structured: (label, schema, opts, quick) => codexStructured(label, schema, opts, quick),
  research: (label, opts, quick) => codexResearch(label, opts, quick),
};
