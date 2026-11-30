import type { Provider } from "./provider.ts";
import { PlanUnavailableError } from "./errors.ts";

// Placeholder: the real adapter replaces this file.
export const codexProvider: Provider = {
  id: "codex",
  label: "Codex",
  runsOnComputer: true,
  structured: async () => { throw new PlanUnavailableError("Codex isn't available yet."); },
  research: async () => { throw new PlanUnavailableError("Codex isn't available yet."); },
};
