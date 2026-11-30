import type { z } from "zod";
import type { ResearchOpts, StructuredOpts } from "./providers.ts";

/**
 * The AI connection a person picks. Every step runs on it:
 *   claude-code: the Claude Code CLI on their Claude plan (the default).
 *   codex:       the Codex CLI on their ChatGPT plan, or an OpenAI key.
 *   openrouter:  the OpenRouter API with their own key.
 * Set with JH_PROVIDER. Gemini and Haiku stay optional extras for quick steps (see client.ts).
 */
export type ProviderId = "claude-code" | "codex" | "openrouter";
export const PROVIDER_IDS: readonly ProviderId[] = ["claude-code", "codex", "openrouter"];

/**
 * What every connection must do. `quick` asks for the connection's small, cheap model; otherwise
 * its top model runs the step. A connection that is missing, signed out or out of usage throws
 * PlanUnavailableError, so the work waits instead of failing.
 */
export interface Provider {
  id: ProviderId;
  /** The name people see: "OpenRouter", "Codex", "Claude Code". */
  label: string;
  /**
   * True when the connection is a CLI that runs on the person's computer. On the hub such
   * connections go through the desktop worker (JH_CLAUDE_VIA=worker); others run on the hub.
   */
  runsOnComputer: boolean;
  structured<S extends z.ZodType>(label: string, schema: S, opts: StructuredOpts, quick: boolean): Promise<z.infer<S>>;
  research(label: string, opts: ResearchOpts, quick: boolean): Promise<string>;
}

/** The connection named by JH_PROVIDER; Claude Code when unset or unknown. Read at call time. */
export function providerId(): ProviderId {
  const v = (process.env.JH_PROVIDER ?? "").trim().toLowerCase();
  return (PROVIDER_IDS as readonly string[]).includes(v) ? (v as ProviderId) : "claude-code";
}

/** Whether CLI connections on this engine run through the person's desktop worker (hub mode). */
export const viaWorker = () => process.env.JH_CLAUDE_VIA === "worker";

/**
 * A JSON Schema in the strict form OpenAI-style structured outputs require: every object lists
 * all its properties as required and allows no others. Optional fields must be written as
 * `.nullable()` in the zod schema instead of `.optional()`.
 */
export function strictSchema<T>(schema: T): T {
  if (Array.isArray(schema)) return schema.map((s) => strictSchema(s)) as T;
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) out[k] = strictSchema(v);
  if (out.type === "object" && out.properties && typeof out.properties === "object") {
    out.required = Object.keys(out.properties as object);
    out.additionalProperties = false;
  }
  return out as T;
}
