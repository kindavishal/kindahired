import { codexProvider } from "./codex.ts";
import { openrouterProvider } from "./openrouter.ts";
import { type Provider, type ProviderId, providerId, viaWorker } from "./provider.ts";
import { claudeResearch, claudeStructured } from "./providers.ts";

export const claudeCodeProvider: Provider = {
  id: "claude-code",
  label: "Claude Code",
  runsOnComputer: true,
  structured: (label, schema, opts, quick) => claudeStructured(label, schema, opts, quick),
  research: (label, opts, quick) => claudeResearch(label, opts, quick),
};

const PROVIDERS: Record<ProviderId, Provider> = {
  "claude-code": claudeCodeProvider,
  codex: codexProvider,
  openrouter: openrouterProvider,
};

export const providerFor = (id: ProviderId): Provider => PROVIDERS[id];

/** The person's chosen connection (JH_PROVIDER). */
export const mainProvider = (): Provider => PROVIDERS[providerId()];

/** On the hub: whether AI steps need the person's desktop app to be open. */
export const needsComputer = (): boolean => viaWorker() && mainProvider().runsOnComputer;
