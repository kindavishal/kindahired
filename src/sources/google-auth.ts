import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { OAuth2Client, type Credentials } from "google-auth-library";
import { env, PATHS } from "../config.ts";

// Read-only Gmail: the tool never sends email. Sheets is read/write for the tracker. Drive is
// limited to files this tool creates (the resume PDFs), nothing else in your Drive. Calendar is
// read-only, for interview times.
export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GOOGLE_SCOPES = [
  GMAIL_SCOPE,
  CALENDAR_SCOPE,
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/drive.file",
];
const REDIRECT_PORT = 53682;

/** The app's OAuth client. The CLI uses the loopback callback; the hub passes its public one. */
export function oauthClient(redirectUri = `http://127.0.0.1:${REDIRECT_PORT}/callback`): OAuth2Client {
  if (!env.googleClientId || !env.googleClientSecret) {
    throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in .env. See README, step 2.");
  }
  return new OAuth2Client({ clientId: env.googleClientId, clientSecret: env.googleClientSecret, redirectUri });
}
const client = () => oauthClient();

/** Saves a fresh login where googleClient() and hasScope() read it. */
export function saveGoogleToken(tokens: object): void {
  writeFileSync(PATHS.googleToken, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

/** The scopes the saved login grants. */
export function grantedScopes(): string[] {
  if (!googleConnected()) return [];
  const { scope = "" } = JSON.parse(readFileSync(PATHS.googleToken, "utf8")) as { scope?: string };
  return scope.split(" ").filter(Boolean);
}

export function googleConnected(): boolean {
  return existsSync(PATHS.googleToken);
}

/** Whether the saved login includes a permission (older logins may predate the Drive one). */
export function hasScope(scope: string): boolean {
  return grantedScopes().includes(scope);
}

/** An authorised client for a saved token file, saving refreshed tokens back to it. */
function clientFor(file: string): OAuth2Client {
  const c = client();
  c.setCredentials(JSON.parse(readFileSync(file, "utf8")));
  c.on("tokens", (tokens) => {
    if (!existsSync(file)) return; // removed while a sync was running
    const saved = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...saved, ...tokens }, null, 2), { mode: 0o600 });
  });
  return c;
}

/** Authorised client, refreshing and saving tokens as needed. */
export function googleClient(): OAuth2Client {
  if (!googleConnected()) throw new Error("Google is not connected. Run: npm run jh -- auth:google");
  return clientFor(PATHS.googleToken);
}

// ---------- Extra Gmail accounts ----------
// The main Google login covers Gmail, Calendar, Sheets and Drive. Other Gmail accounts are added
// for reading mail only (gmail.readonly), one token file each, named by the address.

const ADDRESS = /^[^\s@/\\:]+@[^\s@/\\:]+\.[^\s@/\\:]+$/;

/** Lower-cased address, or null if it isn't one (it names a file, so nothing path-like gets through). */
export function normalAddress(email: string | null | undefined): string | null {
  const e = (email ?? "").trim().toLowerCase();
  return ADDRESS.test(e) ? e : null;
}

function accountFile(email: string): string {
  const e = normalAddress(email);
  if (!e) throw new Error(`Not an email address: ${email}`);
  return path.join(PATHS.gmailAccounts, `${e}.json`);
}

/** The extra Gmail accounts, by address, in order. The main account isn't listed. */
export function gmailAccounts(): string[] {
  if (!existsSync(PATHS.gmailAccounts)) return [];
  return readdirSync(PATHS.gmailAccounts)
    .filter((f) => f.endsWith(".json"))
    .map((f) => normalAddress(f.slice(0, -5)))
    .filter((e): e is string => !!e)
    .sort();
}

/** Saves an extra account's login. A reconnect without a refresh token keeps the one on file. */
export function saveGmailAccount(email: string, tokens: Credentials): void {
  const file = accountFile(email);
  mkdirSync(PATHS.gmailAccounts, { recursive: true, mode: 0o700 });
  const prior = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Credentials) : {};
  const merged = tokens.refresh_token || !prior.refresh_token ? tokens : { ...tokens, refresh_token: prior.refresh_token };
  writeFileSync(file, JSON.stringify(merged, null, 2), { mode: 0o600 });
}

/** Forgets an extra account. Returns whether it was there. */
export function removeGmailAccount(email: string): boolean {
  const file = accountFile(email);
  if (!existsSync(file)) return false;
  rmSync(file, { force: true });
  return true;
}

/** A Gmail client: the main login when no account is given, else that extra account's. */
export function gmailClient(account?: string): OAuth2Client {
  if (!account) return googleClient();
  const file = accountFile(account);
  if (!existsSync(file)) throw new Error(`${account} isn't connected. Run: npm run jh -- gmail:add`);
  return clientFor(file);
}

/** Asks Gmail which address a fresh token belongs to (the scopes include no openid). */
export async function gmailAddress(accessToken?: string | null): Promise<string | null> {
  if (!accessToken) return null;
  try {
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { authorization: `Bearer ${accessToken}` } });
    if (res.ok) return normalAddress(((await res.json()) as { emailAddress?: string }).emailAddress);
  } catch { /* unknown */ }
  return null;
}

/** Consent in the browser with a local callback; returns the tokens. */
async function loopbackConsent(scope: string[], prompt: string): Promise<Credentials> {
  const c = client();
  const url = c.generateAuthUrl({ access_type: "offline", prompt, scope });
  const code = await new Promise<string>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", `http://127.0.0.1:${REDIRECT_PORT}`);
      if (u.pathname !== "/callback") return void res.end();
      const got = u.searchParams.get("code");
      res.end(got ? "Connected. You can close this tab." : "No code received.");
      server.close();
      got ? resolve(got) : reject(new Error(u.searchParams.get("error") ?? "No code"));
    });
    server.listen(REDIRECT_PORT, "127.0.0.1", () => {
      console.log(`\nOpen this link to connect ${scope.length === 1 ? "another Gmail account (read-only)" : "Google (Gmail and Calendar read-only, Sheets)"}:\n\n${url}\n`);
    });
  });
  return (await c.getToken(code)).tokens;
}

/** One-time consent flow in the browser, with a local callback. Returns the account's address. */
export async function connectGoogle(): Promise<string | null> {
  const tokens = await loopbackConsent(GOOGLE_SCOPES, "consent");
  saveGoogleToken(tokens);
  console.log("Google connected.");
  return gmailAddress(tokens.access_token);
}

/** Adds another Gmail account, read-only. `main` is the main account's address, if known. */
export async function addGmailAccount(main?: string | null): Promise<string> {
  const tokens = await loopbackConsent([GMAIL_SCOPE], "consent select_account");
  const email = await gmailAddress(tokens.access_token);
  if (!email) throw new Error("Gmail didn't say which account that was, so nothing was saved. Try again.");
  if (email === normalAddress(main)) throw new Error(`${email} is already your main Google account.`);
  saveGmailAccount(email, tokens);
  return email;
}
