import type http from "node:http";
import { PROVIDER_IDS, type ProviderId } from "../llm/provider.ts";
import { backToSetup, errorBox, hubMode, readForm, refuseCrossOrigin, sameOrigin, sendHtml } from "./forms.ts";
import { envValues, readEnv, restartAfter, restartingPage, secretLabel, updateEnvText, writeEnv } from "./setup-keys.ts";
import { esc, icon, page } from "./ui.ts";

/**
 * The AI connection, for hub mode (JH_HUB=1): which AI prepares this person's work (JH_PROVIDER)
 * and, for OpenRouter, their key. Every install and sign-in step below follows the provider's own
 * guide as of November 2026; the guides are linked from the page. Saving writes the person's own
 * .env and restarts the engine, like /setup/keys.
 */

const KEY_FORMAT = /^sk-or-v1-[A-Za-z0-9]{20,200}$/;

const chosen = (v: Map<string, string>): ProviderId | null => {
  const p = (v.get("JH_PROVIDER") ?? process.env.JH_PROVIDER ?? "").trim().toLowerCase();
  return (PROVIDER_IDS as readonly string[]).includes(p) ? (p as ProviderId) : null;
};

/** Done once a connection is picked and, for OpenRouter, a key is saved. */
export function aiDone(values = envValues(readEnv())): boolean {
  const p = chosen(values);
  if (!p) return false;
  return p !== "openrouter" || Boolean(values.get("OPENROUTER_API_KEY") || process.env.OPENROUTER_API_KEY);
}

// ---------- copy ----------

type Option = { id: ProviderId; name: string; line: string; needs: string };
const OPTIONS: Option[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    line: "Use your Claude subscription. This is the connection kindahired was built and tested with.",
    needs: "Needs a Claude Pro, Max, Ultra, Team or Enterprise plan (the free plan doesn't include Claude Code). Works through the kindahired app on your computer, so the app needs to be open while applications are prepared.",
  },
  {
    id: "codex",
    name: "Codex",
    line: "Use your ChatGPT plan. Codex is included in ChatGPT Free, Go, Plus, Pro, Business, Edu and Enterprise; how much you can do depends on your plan.",
    needs: "Works through the kindahired app on your computer, so the app needs to be open while applications are prepared.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    line: "Pay as you go with one key, or start on free models. Nothing to install.",
    needs: "Runs on kindahired's server, so applications get prepared even when your computer is off.",
  },
];

let cmdSeq = 0;
/** A command with its own Copy button. */
function cmd(label: string, text: string): string {
  const id = `cmd-${++cmdSeq}`;
  return `<div class="copy-block"><div class="copy-head"><p class="small muted">${esc(label)}</p>
<button type="button" class="btn quiet sm" data-copy="${id}">${icon("copy")}<span>Copy</span></button></div><pre id="${id}">${esc(text)}</pre></div>`;
}

const ext = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;

const OPEN_TERMINAL = `<li><p><strong>Open a terminal.</strong> It's a window where you type commands.</p>
<p class="small muted">On a Mac: open Terminal (in Applications, then Utilities). On Windows: open the Start menu, type PowerShell and open it. On Linux: open your terminal app.</p></li>`;

const WSL_NOTE = (name: string) =>
  `<p class="small muted">On Windows, install it from PowerShell as above, not inside WSL. The kindahired app can't use a copy of ${esc(name)} inside WSL.</p>`;

const APP_LAST = `<li><p><strong>Install the kindahired app</strong> on the same computer and sign in (Setup, then Install the app). The app uses this connection from there.</p></li>`;

function claudeSteps(): string {
  return `<ol class="steps">
${OPEN_TERMINAL}
<li><p><strong>Install Claude Code.</strong> Copy the line for your computer, paste it into the terminal and press Enter. It shows no progress while it downloads, so give it a minute.</p>
${cmd("Mac or Linux", "curl -fsSL https://claude.ai/install.sh | bash")}
${cmd("Windows (PowerShell)", "irm https://claude.ai/install.ps1 | iex")}
<p class="small muted">If you use Homebrew or WinGet instead: <code>brew install --cask claude-code</code> or <code>winget install Anthropic.ClaudeCode</code>.</p>
${WSL_NOTE("Claude Code")}</li>
<li><p><strong>Check it installed.</strong> Close the terminal, open a new one, and run:</p>
${cmd("Any computer", "claude --version")}
<p class="small muted">You should see a version number. If it says claude isn't found or recognized, follow ${ext("https://code.claude.com/docs/en/troubleshoot-install", "Anthropic's install troubleshooting")}.</p></li>
<li><p><strong>Sign in.</strong> Run <code>claude</code> and follow the prompts in your browser. Use the Claude account that has your subscription. When you're signed in, you can close the terminal.</p></li>
${APP_LAST}
</ol>
<p class="small muted">Full guide: ${ext("https://code.claude.com/docs/en/setup", "Install Claude Code")} (Anthropic). kindahired runs Claude Code with any API keys removed, so it always uses your subscription.</p>`;
}

function codexSteps(): string {
  return `<ol class="steps">
${OPEN_TERMINAL}
<li><p><strong>Install Codex.</strong> Copy the line for your computer, paste it into the terminal and press Enter.</p>
${cmd("Mac or Linux", "curl -fsSL https://chatgpt.com/codex/install.sh | sh")}
${cmd("Windows (start a new PowerShell window first)", 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"')}
<p class="small muted">If you use Homebrew or npm instead: <code>brew install --cask codex</code> or <code>npm install -g @openai/codex</code>.</p>
${WSL_NOTE("Codex")}</li>
<li><p><strong>Sign in with ChatGPT.</strong> Close the terminal, open a new one, and run:</p>
${cmd("Any computer", "codex")}
<p class="small muted">The first time, choose Sign in with ChatGPT and finish in your browser with the ChatGPT account you want to use. When you're signed in, you can close the terminal.</p></li>
<li><p><strong>Check how you're signed in.</strong> Run:</p>
${cmd("Any computer", "codex login status")}
<p class="small muted">It should say you're logged in using ChatGPT. If it says an API key instead, Codex bills that OpenAI key rather than your ChatGPT plan. To use your plan, run <code>codex logout</code>, then sign in again with ChatGPT.</p></li>
${APP_LAST}
</ol>
<p class="small muted">Full guide: ${ext("https://developers.openai.com/codex/cli", "Codex CLI")} (OpenAI). Plans and limits: ${ext("https://developers.openai.com/codex/pricing", "Codex pricing")}.</p>`;
}

function openrouterSteps(values: Map<string, string>): string {
  const key = values.get("OPENROUTER_API_KEY");
  return `<ol class="steps">
<li><p><strong>Create an OpenRouter account</strong> at ${ext("https://openrouter.ai", "openrouter.ai")}.</p></li>
<li><p><strong>Add credits</strong> (optional, but recommended) on the ${ext("https://openrouter.ai/settings/credits", "Credits page")}.</p>
<p class="small muted">Free models allow 50 requests a day in total until you've bought at least 10 credits, then 1,000 a day, and 20 a minute either way. kindahired reads every new job post it finds, so 50 a day may not last the day. Paid models are charged from your credits as you use them. OpenRouter takes cards, AliPay and USDC, and adds a 5.5% fee to card purchases ($0.80 minimum).</p></li>
<li><p><strong>Create a key</strong> on the ${ext("https://openrouter.ai/keys", "API keys page")}. Give it a name you'll recognise, such as kindahired, and set a credit limit, for example a monthly one, so it can never spend more than you choose.</p>
<p class="small muted">Copy the key straight away. It starts with <code>sk-or-v1-</code>. Keep it private, like a password.</p></li>
<li><div class="form-row" style="padding:0;border:0"><label for="k-OPENROUTER_API_KEY"><strong>Paste your key here</strong></label>
<p class="hint"><span>Now: <strong data-state="OPENROUTER_API_KEY">${esc(secretLabel(key))}</strong>. kindahired checks the key with OpenRouter before saving it, and this page never shows it again.</span></p>
<input id="k-OPENROUTER_API_KEY" type="password" name="OPENROUTER_API_KEY" value="" autocomplete="off" spellcheck="false" placeholder="${key ? "Replace: paste a new key" : "sk-or-v1-…"}">
${key ? `<label class="choice"><input type="checkbox" name="OPENROUTER_API_KEY__remove" value="1"> Remove this key</label>` : ""}</div></li>
</ol>
<p class="small muted">kindahired only uses OpenRouter providers that keep none of your data (zero data retention). If your key ever leaks, delete it on OpenRouter's ${ext("https://openrouter.ai/settings/keys", "key settings")} and paste a new one here. Full docs: ${ext("https://openrouter.ai/docs", "OpenRouter docs")}.</p>`;
}

const STEPS: Record<ProviderId, (v: Map<string, string>) => string> = {
  "claude-code": () => claudeSteps(),
  codex: () => codexSteps(),
  openrouter: openrouterSteps,
};

// ---------- page ----------

export function aiPage(values: Map<string, string>, o: { errors?: string[]; flash?: string | null; pick?: ProviderId } = {}): string {
  const current = o.pick ?? chosen(values) ?? "claude-code";
  const cards = OPTIONS.map((x) => `<label class="form-row ai-option" style="cursor:pointer">
<span class="choice"><input type="radio" name="JH_PROVIDER" value="${x.id}"${current === x.id ? " checked" : ""}> <strong>${esc(x.name)}</strong></span>
<span class="card-sub">${esc(x.line)}</span><span class="hint">${esc(x.needs)}</span></label>`).join("");
  const guides = OPTIONS.map((x) => `<details class="fold" data-for="${x.id}"${current === x.id ? " open" : ""}><summary>Set up ${esc(x.name)}</summary>
<div class="stack" style="margin-top:12px">${STEPS[x.id](values)}</div></details>`).join("");
  return page("AI connection · kindahired", `<div class="stack setup">${backToSetup}
<div><h1>Connect your AI</h1><p class="lede">kindahired uses an AI to read job posts, judge how well each role fits you and write your applications. Pick the one you already pay for, or OpenRouter to pay as you go. You can change it here any time.</p></div>
${errorBox(o.errors ?? [])}
<form method="post" action="/setup/ai" class="stack" autocomplete="off">
<fieldset class="panel" style="margin:0;padding:0"><legend class="sr">Your AI connection</legend>${cards}</fieldset>
${guides}
<div class="btn-row"><button class="btn primary">Save and restart</button></div></form>
<script>(function(){var f=document.querySelector('form[action="/setup/ai"]');if(!f)return;f.addEventListener('change',function(e){var t=e.target;if(t.name!=='JH_PROVIDER')return;f.querySelectorAll('details[data-for]').forEach(function(d){d.open=d.getAttribute('data-for')===t.value})})})();</script>
</div>`, { tab: "setup", flash: o.flash });
}

// ---------- save ----------

/** Asks OpenRouter whether a key works. "network" when OpenRouter couldn't be reached. */
export async function checkOpenRouterKey(key: string): Promise<"ok" | "rejected" | "network"> {
  try {
    const r = await fetch("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
    if (r.ok) return "ok";
    return r.status === 401 || r.status === 403 ? "rejected" : "network";
  } catch {
    return "network";
  }
}

/** Works out the changes from the form. Messages never quote the key. */
export async function aiChanges(form: URLSearchParams, current: Map<string, string>): Promise<{ changes: Record<string, string | null>; errors: string[]; pick?: ProviderId; warning?: string }> {
  const errors: string[] = [];
  const pick = (form.get("JH_PROVIDER") ?? "").trim() as ProviderId;
  if (!(PROVIDER_IDS as readonly string[]).includes(pick)) return { changes: {}, errors: ["Pick one of the three connections."] };
  const raw = (form.get("OPENROUTER_API_KEY") ?? "").trim();
  const remove = form.get("OPENROUTER_API_KEY__remove") === "1";
  const changes: Record<string, string | null> = {};
  let warning: string | undefined;
  if (raw && remove) errors.push("OpenRouter key: either replace it or remove it, not both.");
  else if (raw && !KEY_FORMAT.test(raw)) errors.push("That doesn't look like an OpenRouter key. Keys start with sk-or-v1-. Copy it again from the API keys page.");
  else if (raw) {
    const check = await checkOpenRouterKey(raw);
    if (check === "rejected") errors.push("OpenRouter didn't accept that key. Check you copied all of it, or create a new one on the API keys page.");
    else {
      if (check === "network") warning = "Saved, but OpenRouter couldn't be reached to check the key. If steps pause, check the key here.";
      changes.OPENROUTER_API_KEY = raw;
    }
  } else if (remove && current.get("OPENROUTER_API_KEY")) changes.OPENROUTER_API_KEY = null;
  const keyAfter = Object.hasOwn(changes, "OPENROUTER_API_KEY") ? changes.OPENROUTER_API_KEY : current.get("OPENROUTER_API_KEY");
  if (!errors.length && pick === "openrouter" && !keyAfter && !process.env.OPENROUTER_API_KEY) {
    errors.push("OpenRouter needs your key. Follow the steps under Set up OpenRouter and paste it in.");
  }
  if (errors.length) return { changes: {}, errors, pick };
  if (current.get("JH_PROVIDER") !== pick) changes.JH_PROVIDER = pick;
  return { changes, errors, pick, warning };
}

/** Handles /setup/ai. Returns false for any other path. */
export async function setupAiRoute(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  if (!hubMode() || url.pathname !== "/setup/ai") return false;
  if (req.method === "GET") {
    sendHtml(res, 200, aiPage(envValues(readEnv()), { flash: url.searchParams.get("flash") }));
    return true;
  }
  if (req.method !== "POST") return false;
  if (!sameOrigin(req)) { refuseCrossOrigin(res); return true; }
  const text = readEnv();
  const current = envValues(text);
  const form = await readForm(req, 16 * 1024);
  if (!form) { sendHtml(res, 413, aiPage(current, { errors: ["That form was too large."] })); return true; }
  const { changes, errors, pick, warning } = await aiChanges(form, current);
  if (errors.length) { sendHtml(res, 400, aiPage(current, { errors, pick })); return true; }
  if (!Object.keys(changes).length) {
    res.writeHead(303, { location: "/setup/ai?flash=" + encodeURIComponent("Nothing changed."), "cache-control": "no-store" });
    res.end();
    return true;
  }
  writeEnv(updateEnvText(text, changes));
  // Names only: values never reach the log.
  console.log(`AI connection saved (${Object.keys(changes).join(", ")}). Restarting the engine.`);
  restartAfter(res);
  sendHtml(res, 200, restartingPage("/setup/ai?flash=" + encodeURIComponent(warning ?? "Saved.")));
  return true;
}
