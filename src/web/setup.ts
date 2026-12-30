import type http from "node:http";
import { googleConnected } from "../sources/google-auth.ts";
import { mainProvider } from "../llm/registry.ts";
import { workerStatus } from "../worker/queue.ts";
import { needsApp } from "./app-presence.ts";
import { errorBox, hubMode, readForm, refuseCrossOrigin, sameOrigin, sendHtml } from "./forms.ts";
import { playbookDone } from "./setup-playbook.ts";
import { aiDone } from "./setup-ai.ts";
import { envValues, keysDone, readEnv, restartAfter, restartingPage, updateEnvText, writeEnv } from "./setup-keys.ts";
import { connectionsDone } from "./connections.ts";
import { profileDone } from "./setup-profile.ts";
import { telegramLinked } from "./telegram-connect.ts";
import { badge, esc, icon, linkButton, page } from "./ui.ts";

/** Switches for how roles are prepared. Each one, when ticked, is saved as KEY=value; unticked removes it. */
export const PREPARATION = [
  { key: "JH_AUTO_PREPARE", value: "0", label: "Prepare only when I ask", hint: "New roles are listed as found. Nothing is read or written until you press Prepare my application." },
  { key: "JH_FIT_SKIP", value: "0", label: "Keep low-fit roles listed", hint: "A low fit is labelled Not a fit and stays on your list, instead of being skipped." },
] as const;

/** The .env changes for the Preparation form: only switches that changed. */
export function preparationChanges(form: URLSearchParams, current: Map<string, string>): Record<string, string | null> {
  const changes: Record<string, string | null> = {};
  for (const s of PREPARATION) {
    const on = form.get(s.key) === s.value;
    if (on !== (current.get(s.key) === s.value)) changes[s.key] = on ? s.value : null;
  }
  return changes;
}

function preparationSection(): string {
  const env = envValues(readEnv());
  const rows = PREPARATION.map((s) => `<label class="choice"><input type="checkbox" name="${s.key}" value="${s.value}"${env.get(s.key) === s.value ? " checked" : ""}> <span><strong>${esc(s.label)}</strong><br><span class="card-sub">${esc(s.hint)}</span></span></label>`).join("");
  return `<form method="post" action="/setup/preparation" class="stack"><div class="panel"><p class="card-title">Preparation</p>${rows}</div>
<div class="btn-row"><button class="btn primary">Save and restart</button></div></form>`;
}

/**
 * The setup checklist, for hub mode (JH_HUB=1): the things a new person sets up, each with its
 * own page. Home shows one "Finish setup" callout until all of them are done.
 */

type Step = { key: string; title: string; why: string; href: string; done: () => boolean };
const STEPS: Step[] = [
  { key: "profile", title: "Profile", why: "Your name, links and the roles you want.", href: "/setup/profile", done: profileDone },
  { key: "playbook", title: "How you work", why: "What you want in a role and how you like to write.", href: "/setup/playbook", done: playbookDone },
  { key: "ai", title: "AI connection", why: "The AI that reads job posts and writes your applications: Claude Code, Codex or OpenRouter.", href: "/setup/ai", done: () => aiDone() },
  // Gemini is an optional extra once a connection is set up, so the AI connection completes this step.
  { key: "keys", title: "Other keys and settings", why: "Optional extras, such as a free Gemini key for faster screening, plus your email addresses and time zone.", href: "/setup/keys", done: () => keysDone() || aiDone() },
  { key: "google", title: "Google", why: "Job alerts and replies from Gmail, interviews from Calendar.", href: "/google", done: googleConnected },
  { key: "connections", title: "LinkedIn and X", why: "Your saved jobs and messages from LinkedIn, and hiring posts from X. Read only, never posted to.", href: "/setup/connections", done: connectionsDone },
  { key: "telegram", title: "Telegram", why: "New roles, prepared applications and reminders on your phone.", href: "/telegram/connect", done: telegramLinked },
  { key: "desktop", title: "Install the app", why: needsApp() ? `Your applications and research are prepared by the app on your computer, with ${mainProvider().label}.` : "The kindahired app runs on your computer and connects to your dashboard.", href: "/app", done: () => Boolean(workerStatus().lastSeen) },
];

/** Each step and whether it is done. */
export function setupStatus(): { key: string; title: string; why: string; href: string; done: boolean }[] {
  return STEPS.map((s) => {
    let done = false;
    try { done = s.done(); } catch { /* a broken file counts as not done */ }
    return { key: s.key, title: s.title, why: s.why, href: s.href, done };
  });
}

/** The one Home callout while anything is missing, in hub mode. It names the next step. */
export function setupCallout(): string {
  if (!hubMode()) return "";
  const steps = setupStatus();
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return "";
  const next = steps.find((s) => !s.done)!;
  return `<div class="callout accent"><p><strong>Finish setup (${done} of ${steps.length}).</strong> Next: ${esc(next.title)}. ${esc(next.why)}</p>${linkButton("/setup", "Finish setup", "primary")}</div>`;
}

function setupPage(o: { errors?: string[]; flash?: string | null } = {}): string {
  const steps = setupStatus();
  const done = steps.filter((s) => s.done).length;
  const rows = steps.map((s) => `<div class="setup-row"><div><p class="card-title">${esc(s.title)}</p><p class="card-sub">${esc(s.why)}</p></div>
${s.done ? badge("Done", "ok") : badge("Not done", "warn")}${linkButton(s.href, s.done ? "Change" : "Set up", s.done ? "default" : "primary")}</div>`).join("");
  const lede = done === steps.length ? "Everything is set up. Change any of it here." : `${done} of ${steps.length} done. Each step takes a minute or two.`;
  return page("Setup · kindahired", `<div class="stack setup">
<div><h1>Setup</h1><p class="lede">${lede}</p></div>
<div class="panel">${rows}</div>
${errorBox(o.errors ?? [])}${preparationSection()}
<div class="btn-row"><a class="icon-link" href="/setup/export">${icon("download")}Download my data</a><span style="flex:1"></span><form method="post" action="/signout"><button class="btn quiet">Sign out</button></form></div>
</div>`, { tab: "setup", flash: o.flash });
}

/** Handles /setup and its Preparation form. Returns false for any other path. */
export async function setupRoute(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  if (!hubMode()) return false;
  if (url.pathname === "/setup" && req.method === "GET") {
    sendHtml(res, 200, setupPage({ flash: url.searchParams.get("flash") }));
    return true;
  }
  if (url.pathname !== "/setup/preparation" || req.method !== "POST") return false;
  if (!sameOrigin(req)) { refuseCrossOrigin(res); return true; }
  const form = await readForm(req, 16 * 1024);
  if (!form) { sendHtml(res, 413, setupPage({ errors: ["That form was too large."] })); return true; }
  const text = readEnv();
  const changes = preparationChanges(form, envValues(text));
  if (!Object.keys(changes).length) {
    res.writeHead(303, { location: "/setup?flash=" + encodeURIComponent("Nothing changed."), "cache-control": "no-store" });
    res.end();
    return true;
  }
  writeEnv(updateEnvText(text, changes));
  console.log(`Settings saved (${Object.keys(changes).join(", ")}). Restarting the engine.`);
  restartAfter(res);
  sendHtml(res, 200, restartingPage("/setup?flash=" + encodeURIComponent("Saved.")));
  return true;
}
