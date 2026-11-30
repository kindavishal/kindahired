import { z } from "zod";
import { mainProvider } from "./registry.ts";

const FIX: Record<string, string> = {
  "claude-code": "Check that `claude --version` works in a new terminal, then run `claude` to sign in with your Claude account.",
  codex: "Run `codex login status`. If it says an API key, run `codex logout`, then `codex` and choose Sign in with ChatGPT.",
  openrouter: "Check OPENROUTER_API_KEY, and your credit and key limit at https://openrouter.ai/settings/keys.",
};

/**
 * Tests the chosen AI connection end to end with three small calls that hold nothing personal:
 * the quick model, the top model, and a web search. Each result is reported as it finishes.
 * Returns true when all three worked.
 */
export async function checkConnection(say: (line: string) => void): Promise<boolean> {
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
      say(`  ok    ${name.padEnd(12)} ${await run()}  (${((Date.now() - t) / 1000).toFixed(1)}s)`);
    } catch (err) {
      all = false;
      say(`  FAIL  ${name.padEnd(12)} ${String((err as Error)?.message ?? err).slice(0, 300)}`);
    }
  }
  say(all ? "All three worked." : `Something failed: see the lines above. ${FIX[p.id]}`);
  return all;
}
