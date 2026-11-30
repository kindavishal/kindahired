import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { agentDir } from "./claude-code.ts";
import { spawnCli, stopTree } from "./cli-spawn.ts";
import { PlanUnavailableError } from "./errors.ts";

/** What one `codex exec --json` run gives back: the final message and its token usage. */
export interface CodexResult {
  text: string;
  usage?: unknown;
}

/**
 * The pseudo-flag that carries a JSON Schema inside a job. The worker runs on another computer, so
 * the schema can't be a path: spawnCodex writes it to a temp file and passes `--output-schema`.
 */
export const SCHEMA_JSON_FLAG = "--output-schema-json";

// Messages that mean the plan, not the request, is the problem: the work should wait.
const PLAN_PROBLEM = /usage limit|limit reached|rate limit|log ?in|not logged|authenticat|credit|\b401\b|\b429\b/i;

interface CodexEvent {
  type?: string;
  message?: string;
  error?: { message?: string };
  usage?: unknown;
  item?: { type?: string; text?: string };
}

/**
 * Runs Codex once with these arguments and the prompt on stdin, in the same empty folder as Claude
 * Code. Used on this computer directly, and by the desktop worker for jobs it takes from the hub.
 * It reuses the saved `codex login` unless JH_CODEX_BILLING=key.
 */
export async function spawnCodex(args: string[], prompt: string, timeoutMs: number): Promise<CodexResult> {
  const cwd = agentDir();
  mkdirSync(cwd, { recursive: true });
  const argv: string[] = [];
  let schemaFile: string | undefined;
  try {
    for (let i = 0; i < args.length; i++) {
      if (args[i] === SCHEMA_JSON_FLAG) {
        schemaFile = path.resolve(cwd, `schema-${process.pid}-${randomBytes(6).toString("hex")}.json`);
        writeFileSync(schemaFile, args[++i] ?? "{}");
        argv.push("--output-schema", schemaFile);
      } else argv.push(args[i]);
    }
    return await run(argv, prompt, timeoutMs, cwd);
  } finally {
    if (schemaFile) rmSync(schemaFile, { force: true });
  }
}

function run(args: string[], prompt: string, timeoutMs: number, cwd: string): Promise<CodexResult> {
  return new Promise((resolve, reject) => {
    // An API key in the environment would make Codex bill the API instead of the ChatGPT plan.
    const env = { ...process.env };
    if (process.env.JH_CODEX_BILLING !== "key") {
      delete env.OPENAI_API_KEY;
      delete env.CODEX_API_KEY;
    }
    let child: ReturnType<typeof spawnCli>;
    try {
      child = spawnCli(process.env.JH_CODEX_BIN ?? "codex", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    } catch (e) {
      return reject(new PlanUnavailableError(`Couldn't start Codex: ${(e as Error).message}`));
    }
    let out = "", err = "";
    const timer = setTimeout(() => { stopTree(child); reject(new Error(`Codex timed out after ${timeoutMs / 60000} min`)); }, timeoutMs);
    child.stdout!.on("data", (d) => (out += d));
    child.stderr!.on("data", (d) => (err += d));
    child.stdin!.on("error", () => {});
    child.on("error", (e) => { clearTimeout(timer); reject(new PlanUnavailableError(`Couldn't start Codex: ${e.message}`)); });
    child.on("close", (code) => {
      clearTimeout(timer);
      let text: string | undefined, usage: unknown, failure: string | undefined, lastError: string | undefined;
      for (const line of out.split("\n")) {
        let ev: CodexEvent;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === "item.completed" && ev.item?.type === "agent_message" && typeof ev.item.text === "string") text = ev.item.text;
        else if (ev.type === "turn.completed") usage = ev.usage;
        else if (ev.type === "turn.failed") failure = ev.error?.message ?? "the turn failed";
        else if (ev.type === "error") lastError = ev.message;
      }
      if (failure !== undefined || code !== 0 || text === undefined) {
        const msg = (failure ?? lastError ?? (err || out)).trim().slice(-500) || `exited ${code}`;
        if (PLAN_PROBLEM.test(msg)) return reject(new PlanUnavailableError(msg));
        return reject(new Error(`Codex: ${msg}`));
      }
      resolve({ text, ...(usage === undefined ? {} : { usage }) });
    });
    child.stdin!.end(prompt);
  });
}
