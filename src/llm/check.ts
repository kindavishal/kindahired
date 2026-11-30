import { z } from "zod";
import { mainProvider } from "./registry.ts";

/** What to do when a check fails, per connection. */
export const FIX: Record<string, string> = {
  "claude-code": "Check that `claude --version` works in a new terminal, then run `claude` to sign in with your Claude account.",
  codex: "Run `codex login status`. If it says an API key, run `codex logout`, then `codex` and choose Sign in with ChatGPT.",
  openrouter: "Check the key saved for OpenRouter, and the key's credit and limit on OpenRouter's key settings (https://openrouter.ai/settings/keys).",
};

/**
 * Tests the chosen AI connection end to end with three small calls that hold nothing personal:
 * the quick model, the top model, and a web search. Each result is reported as it finishes.
 * Returns true when all three worked.
 */
export type CheckStep = { name: string; ok: boolean; detail: string; seconds: number };

export async function checkConnection(say: (line: string) => void, onStep?: (s: CheckStep) => void): Promise<boolean> {
  const p = mainProvider();
  say(`Checking ${p.label} (${p.id})…`);
  const answer = z.object({ sum: z.number(), word: z.string() });
  const steps: [string, () => Promise<string>][] = [
    ["Quick model", async () => {
      const r = await p.structured("check.quick", answer, { system: "Answer exactly.", prompt: "What is 2 + 3? Give the number and the word for it.", effort: "low" }, true);
      if (r.sum !== 5) throw new Error(`expected 5, got ${r.sum}`);
      return `${r.sum} (${r.word})`;
    }],
    ["Top model", async () => {
      const r = await p.structured("check.top", answer, { system: "Answer exactly.", prompt: "What is 7 + 5? Give the number and the word for it.", effort: "low" }, false);
      if (r.sum !== 12) throw new Error(`expected 12, got ${r.sum}`);
      return `${r.sum} (${r.word})`;
    }],
    ["Web search", async () => {
      const text = await p.research("check.research", {
        system: "Answer in one short sentence and include the link you used.",
        prompt: "Find the official documentation page for the Node.js fs module and give its URL.",
        effort: "low", maxSearches: 2,
      }, true);
      if (!/nodejs\.org/i.test(text)) throw new Error(`no nodejs.org link in the answer: ${text.slice(0, 160)}`);
      return text.replace(/\s+/g, " ").slice(0, 160);
    }],
  ];
  let all = true;
  for (const [name, run] of steps) {
    const t = Date.now();
    try {
      const detail = await run();
      const seconds = (Date.now() - t) / 1000;
      say(`  ok    ${name.padEnd(12)} ${detail}  (${seconds.toFixed(1)}s)`);
      onStep?.({ name, ok: true, detail, seconds });
    } catch (err) {
      all = false;
      const detail = String((err as Error)?.message ?? err).slice(0, 300);
      say(`  FAIL  ${name.padEnd(12)} ${detail}`);
      onStep?.({ name, ok: false, detail, seconds: (Date.now() - t) / 1000 });
    }
  }
  say(all ? "All three worked." : `Something failed: see the lines above. ${FIX[p.id]}`);
  return all;
}
