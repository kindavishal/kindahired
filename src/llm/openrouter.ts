import type { Provider } from "./provider.ts";
import { PlanUnavailableError } from "./errors.ts";

// Placeholder: the real adapter replaces this file.
export const openrouterProvider: Provider = {
  id: "openrouter",
  label: "OpenRouter",
  runsOnComputer: false,
  structured: async () => { throw new PlanUnavailableError("OpenRouter isn't available yet."); },
  research: async () => { throw new PlanUnavailableError("OpenRouter isn't available yet."); },
};
