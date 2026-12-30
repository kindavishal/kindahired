import type http from "node:http";
import { get, kvGet } from "../db/index.ts";
import { xMode } from "../pipeline/x.ts";
import { browserConnected, consent, disconnect, giveConsent, isService, loggedOutAt, SERVICE, type Service } from "../sources/connections.ts";
import { clearProfileCookies } from "../sources/linkedin.ts";
import { pagesToday, X_BROWSER_LIMITS } from "../sources/x-browser.ts";
import { monthlyBudget, spentThisMonth } from "../sources/x.ts";
import { hasApp, inApp } from "./app-presence.ts";
import { backToSetup, errorBox, hubMode, readForm, sendHtml } from "./forms.ts";
import { envValues, readEnv, restartAfter, restartingPage, secretLabel, updateEnvText, writeEnv } from "./setup-keys.ts";
import { badge, day, esc, linkButton, page, postButton } from "./ui.ts";

/**
 * LinkedIn and X, for hub mode (JH_HUB=1): /setup/connections.
 *
 * LinkedIn has no API that reads saved jobs, so it's read through the person's login. X can be
 * read safely with the person's own API keys, or through their login like LinkedIn. Reading
 * through a login is against both sites' terms, so the page says what can happen, and nothing is
 * connected that way until the person ticks that they understand. The login itself happens in the
 * desktop app (it can open the site's own login window); the app hands the session to /worker/session.
 */

const PATH = "/setup/connections";
/** The desktop app version that can open the login windows. */
export const CONNECT_APP_VERSION = "0.6.0";

/** Done for the setup checklist once LinkedIn is connected (X is optional). */
export const connectionsDone = () => browserConnected("linkedin") && !loggedOutAt("linkedin");

const RISK: Record<Service, { reads: string; why: string }> = {
  linkedin: {
    reads: "your saved and applied jobs, job conversations in your messages, and people at the companies you apply to",
    why: "LinkedIn doesn't offer a way for apps to read your saved jobs or messages, so the only way is through your login.",
  },
  x: {
    reads: "your bookmarks, the accounts and threads you choose to watch, and searches for hiring posts in your roles",
    why: "The safe way to connect X is the official API with your own keys, above. Use your login only if you can't get keys.",
  },
};

function riskNote(s: Service): string {
  const { label } = SERVICE[s];
  return `<div class="callout warn"><p><strong>Read this before you connect ${label} through your login.</strong> ${esc(RISK[s].why)}</p>
<ul>
<li><strong>It's against ${label}'s terms.</strong> ${label} doesn't allow automated reading. It can ask you to verify your account, limit it for a while or, in rare cases, restrict it. kindahired can't promise that won't happen.</li>
<li><strong>Your login is kept on kindahired's server</strong>, so it keeps working when your computer is off. It's stored only there, for your account, and is never shared or sold. Like anything on a server, the person who runs the server could reach it.</li>
<li><strong>It reads from the server, not from your computer.</strong> ${label} may see that as a sign-in from a new place and ask you to confirm it's you.</li>
<li><strong>It only reads:</strong> ${esc(RISK[s].reads)}. It never posts, likes, follows, messages, connects, applies or saves anything. It goes slowly and stops at a daily limit.</li>
<li><strong>You can stop at any time.</strong> Disconnect here and the saved login is deleted. To end it everywhere, also sign out of other sessions in ${label}'s settings.</li>
</ul></div>`;
}

function consentForm(s: Service): string {
  const { label } = SERVICE[s];
  return `<form method="post" action="${PATH}/${s}/consent" class="conn-sub">
<label class="consent"><input type="checkbox" name="understand" value="1" required> I understand the risk to my ${label} account and want kindahired to read it through my login.</label>
<div class="btn-row"><button class="btn${s === "linkedin" ? " primary" : ""}">Agree and continue</button></div></form>`;
}

/** The step after agreeing: log in, in the app's window. */
function connectStep(s: Service): string {
  const { label } = SERVICE[s];
  const link = `kindahired://connect/${s}`;
  if (!hasApp()) {
    return `<p>Logging in happens in the kindahired app: it opens ${label}'s own login page, and your password goes only to ${label}.</p>
<p>${linkButton("/app", "Get the app", "primary")}</p>`;
  }
  return `<p>The app opens ${label}'s own login page. Your password goes only to ${label}. Once you're in, the window closes by itself and this page shows ${label} as connected.</p>
<p>${linkButton(link, `Log in to ${label} in the app`, "primary")}</p>
<p class="card-sub">${inApp() ? "" : "Your browser may ask to open kindahired. "}Needs app version ${CONNECT_APP_VERSION} or later. If nothing opens, update the app from its menu.</p>`;
}

function state(s: Service): { badge: string; line: string } {
  const out = loggedOutAt(s);
  if (browserConnected(s) && out) return { badge: badge("Logged out", "danger"), line: `${SERVICE[s].label} logged kindahired out on ${day(out)}. Log in again to keep reading.` };
  if (browserConnected(s)) {
    const at = kvGet(`${s}.connectedAt`);
    return { badge: badge("Connected", "ok"), line: `Connected through your login${at ? ` on ${day(at)}` : ""}.` };
  }
  if (consent(s)) return { badge: badge("Waiting for login", "warn"), line: "You've agreed to the risk note. One step left: log in in the app." };
  return { badge: badge("Not connected", "warn"), line: "" };
}

function disconnectButton(s: Service): string {
  if (!browserConnected(s)) return postButton(`${PATH}/${s}/disconnect`, "Withdraw agreement", { variant: "quiet" });
  return postButton(`${PATH}/${s}/disconnect`, "Disconnect", { variant: "danger", confirm: `Disconnect ${SERVICE[s].label}? The saved login is deleted and reading stops.` });
}

/** Which Job tracker tabs are read: Saved only, or Saved and Applied (the default). */
function linkedinTabsForm(): string {
  const savedOnly = envValues(readEnv()).get("JH_LINKEDIN_TABS") === "saved";
  return `<form method="post" action="${PATH}/linkedin/tabs" class="conn-form"><div class="panel">
<label class="choice"><input type="checkbox" name="JH_LINKEDIN_TABS" value="saved"${savedOnly ? " checked" : ""}> <span><strong>Read Saved jobs only</strong><br><span class="card-sub">Applied roles on LinkedIn aren't read or updated.</span></span></label></div>
<div class="btn-row"><button class="btn">Save and restart</button></div></form>`;
}

function linkedinCard(): string {
  const st = state("linkedin");
  const lastSync = kvGet("linkedin.lastSync");
  const saved = get<{ n: number }>("SELECT count(*) n FROM opportunities WHERE saved_on_linkedin = 1")?.n ?? 0;
  let body: string;
  if (browserConnected("linkedin")) {
    body = `<p>${esc(st.line)} ${lastSync ? `Last read ${day(lastSync)}: ${saved} saved job${saved === 1 ? "" : "s"} so far.` : "The first read starts within a few minutes."}</p>
${loggedOutAt("linkedin") ? connectStep("linkedin") : ""}
${linkedinTabsForm()}
<div class="btn-row">${disconnectButton("linkedin")}</div>`;
  } else if (consent("linkedin")) {
    body = `<p>${esc(st.line)}</p>${connectStep("linkedin")}<div class="btn-row">${disconnectButton("linkedin")}</div>`;
  } else {
    body = `<p class="card-desc">Brings in the jobs you save on LinkedIn, keeps applied roles up to date, and files recruiter messages on their roles.</p>${riskNote("linkedin")}${consentForm("linkedin")}`;
  }
  return `<section class="card"><div class="conn-head"><h2 class="card-title lg">LinkedIn</h2>${st.badge}</div>${body}</section>`;
}

function xCard(o: { errors?: string[] }): string {
  const env = envValues(readEnv());
  const token = env.get("X_BEARER_TOKEN");
  const mode = xMode();
  const st = state("x");
  const status = mode === "api" ? badge("Connected with your API key", "ok") : mode === "browser" ? st.badge : st.badge;
  const apiNow = mode === "api"
    ? `<p>Reading with your API key. Spent $${spentThisMonth().toFixed(2)} of your $${monthlyBudget()} monthly budget.${browserConnected("x") ? " Your login isn't used while a key is set." : ""}</p>`
    : "";
  const api = `<div class="conn-sub"><h3>Official X API (recommended)</h3>
<p>The safe way: X allows reading through its API, so your account isn't at risk. You need your own X developer account. Create an app at <a href="https://console.x.com" target="_blank" rel="noopener">console.x.com</a>, add a prepaid balance (X charges for each post read), and copy the app's <strong>Bearer Token</strong>. The budget below stops reading for the month once it's spent.</p>
<p class="card-sub">With a key, kindahired reads hiring searches, accounts and threads you watch. Bookmarks need your login.</p>
${apiNow}${errorBox(o.errors ?? [])}
<form method="post" action="${PATH}/x/keys" class="conn-form" autocomplete="off">
<div class="panel"><div class="form-row"><label for="x-token">Bearer token</label><p class="card-sub">Now: <strong>${esc(secretLabel(token))}</strong></p>
<input id="x-token" type="password" name="X_BEARER_TOKEN" value="" autocomplete="off" spellcheck="false" placeholder="${token ? "Replace: paste a new token" : "Paste the token"}">
${token ? `<label class="choice"><input type="checkbox" name="X_BEARER_TOKEN__remove" value="1"> Remove this key</label>` : ""}</div>
<div class="form-row"><label for="x-budget">Monthly budget (USD)</label><p class="card-sub">Reading stops for the month at this spend. Default $15.</p>
<input id="x-budget" type="number" min="0" step="any" name="X_MONTHLY_BUDGET_USD" value="${esc(env.get("X_MONTHLY_BUDGET_USD") ?? "")}"></div></div>
<div class="btn-row"><button class="btn primary">Save and restart</button></div></form></div>`;
  let login: string;
  if (browserConnected("x")) {
    login = `<p>${esc(st.line)}${mode === "browser" ? ` ${pagesToday()} of ${X_BROWSER_LIMITS.pagesPerDay} pages read today.` : ""}</p>${loggedOutAt("x") ? connectStep("x") : ""}<div class="btn-row">${disconnectButton("x")}</div>`;
  } else if (consent("x")) {
    login = `<p>${esc(st.line)}</p>${connectStep("x")}<div class="btn-row">${disconnectButton("x")}</div>`;
  } else {
    login = `${riskNote("x")}${consentForm("x")}`;
  }
  return `<section class="card"><div class="conn-head"><h2 class="card-title lg">X</h2>${status}</div>
<p class="card-desc">Finds roles posted on X: in your bookmarks, from accounts and threads you watch, and in searches for your roles.</p>
${api}
<details class="conn-more"${consent("x") || browserConnected("x") ? " open" : ""}><summary>Or connect through your X login (not recommended)</summary><div>${login}</div></details>
</section>`;
}

function connectionsPage(o: { errors?: string[]; flash?: string | null } = {}): string {
  return page("LinkedIn and X · kindahired", `<div class="stack setup">${backToSetup}
<div><h1>LinkedIn and X</h1><p class="lede">kindahired reads, and never posts. Here's how each one connects, and what it means for your account.</p></div>
<div class="conn-list">${linkedinCard()}
${xCard(o)}</div>
</div>`, { tab: "setup", flash: o.flash });
}

/** The X key form: one token and a budget. Messages never quote the token. */
export function xKeyChanges(form: URLSearchParams, current: Map<string, string>): { changes: Record<string, string | null>; errors: string[] } {
  const errors: string[] = [];
  const changes: Record<string, string | null> = {};
  const token = (form.get("X_BEARER_TOKEN") ?? "").trim();
  const remove = form.get("X_BEARER_TOKEN__remove") === "1";
  const budget = (form.get("X_MONTHLY_BUDGET_USD") ?? "").trim();
  if (/["'`#\s\x00-\x1f\x7f]/.test(token) || token.length > 500) errors.push("Bearer token: paste it as one line, with no spaces or quotes.");
  if (token && remove) errors.push("Bearer token: either replace it or remove it, not both.");
  if (budget && !/^\d+(\.\d+)?$/.test(budget)) errors.push("Monthly budget must be a number, such as 15.");
  if (errors.length) return { changes, errors };
  if (token && token !== current.get("X_BEARER_TOKEN")) changes.X_BEARER_TOKEN = token;
  if (remove && current.has("X_BEARER_TOKEN")) changes.X_BEARER_TOKEN = null;
  if ((budget || undefined) !== current.get("X_MONTHLY_BUDGET_USD")) changes.X_MONTHLY_BUDGET_USD = budget || null;
  return { changes, errors };
}

const back = (res: http.ServerResponse, flash: string) => {
  res.writeHead(303, { location: `${PATH}?flash=${encodeURIComponent(flash)}`, "cache-control": "no-store" });
  res.end();
};

/** Handles /setup/connections and its forms. Returns false for any other path. */
export async function connectionsRoute(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  if (!hubMode() || !url.pathname.startsWith(PATH)) return false;
  if (url.pathname === PATH && req.method === "GET") {
    sendHtml(res, 200, connectionsPage({ flash: url.searchParams.get("flash") }));
    return true;
  }
  if (req.method !== "POST") return false;
  // The server's own check has already refused posts from other sites.
  const m = url.pathname.slice(PATH.length).match(/^\/(linkedin|x)\/(consent|disconnect|keys|tabs)$/);
  if (!m || !isService(m[1])) return false;
  const s = m[1];
  const action = m[2];
  const form = await readForm(req, 16 * 1024);
  if (!form) { sendHtml(res, 413, connectionsPage({ errors: ["That form was too large."] })); return true; }
  if (action === "consent") {
    if (form.get("understand") !== "1") { back(res, "Tick the box to agree first."); return true; }
    giveConsent(s);
    back(res, `Thanks. Now log in to ${SERVICE[s].label} in the app.`);
    return true;
  }
  if (action === "disconnect") {
    await disconnect(s, clearProfileCookies);
    back(res, `${SERVICE[s].label} is disconnected and the saved login is deleted.`);
    return true;
  }
  if (action === "tabs" && s === "linkedin") {
    const text = readEnv();
    const want = form.get("JH_LINKEDIN_TABS") === "saved" ? "saved" : null;
    if ((envValues(text).get("JH_LINKEDIN_TABS") ?? null) === want) { back(res, "Nothing changed."); return true; }
    writeEnv(updateEnvText(text, { JH_LINKEDIN_TABS: want }));
    console.log("Settings saved (JH_LINKEDIN_TABS). Restarting the engine.");
    restartAfter(res);
    sendHtml(res, 200, restartingPage(`${PATH}?flash=${encodeURIComponent("Saved.")}`));
    return true;
  }
  if (action === "keys" && s === "x") {
    const text = readEnv();
    const { changes, errors } = xKeyChanges(form, envValues(text));
    if (errors.length) { sendHtml(res, 400, connectionsPage({ errors })); return true; }
    if (!Object.keys(changes).length) { back(res, "Nothing changed."); return true; }
    writeEnv(updateEnvText(text, changes));
    console.log(`Settings saved (${Object.keys(changes).join(", ")}). Restarting the engine.`);
    restartAfter(res);
    sendHtml(res, 200, restartingPage(`${PATH}?flash=${encodeURIComponent("Saved.")}`));
    return true;
  }
  return false;
}
