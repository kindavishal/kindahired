import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PATHS } from "../config.ts";
import { kvGet, kvSet, logEvent } from "../db/index.ts";

/**
 * LinkedIn and X through a signed-in browser session. The person logs in once in a window the
 * desktop app opens; the app sends the session's cookies here, and the engine's background browser
 * reads with them from the hub. Nothing is ever posted, liked, saved or sent.
 *
 * Reading a site through a login (rather than an official API) is against LinkedIn's and X's terms
 * and can get an account restricted, so a session is only accepted after the person has agreed to
 * that, in plain words, on the dashboard. Withdrawing the agreement deletes the session.
 */

export type Service = "linkedin" | "x";
export const SERVICES: Service[] = ["linkedin", "x"];

export const SERVICE = {
  linkedin: { label: "LinkedIn", origin: "https://www.linkedin.com", login: "https://www.linkedin.com/login", cookie: "li_at", domain: /(^|\.)linkedin\.com$/i },
  x: { label: "X", origin: "https://x.com", login: "https://x.com/i/flow/login", cookie: "auth_token", domain: /(^|\.)(x|twitter)\.com$/i },
} as const;

export const isService = (s: unknown): s is Service => s === "linkedin" || s === "x";

/** Bumped when the risk wording changes in a way that needs agreeing to again. */
export const CONSENT_VERSION = 1;

export interface Consent { at: string; version: number }

const consentKey = (s: Service) => `consent.${s}Browser`;

export function consent(s: Service): Consent | null {
  try {
    const c = JSON.parse(kvGet(consentKey(s)) ?? "null") as Consent | null;
    return c && c.version >= CONSENT_VERSION ? c : null;
  } catch {
    return null;
  }
}

export function giveConsent(s: Service, now = new Date()): Consent {
  const c = { at: now.toISOString(), version: CONSENT_VERSION };
  kvSet(consentKey(s), JSON.stringify(c));
  logEvent("connection.consent", s, c);
  return c;
}

// ---------- The saved session ----------

/** The cookies a background browser needs, in Playwright's shape. */
export interface Cookie {
  name: string; value: string; domain: string; path: string;
  expires?: number; httpOnly?: boolean; secure?: boolean; sameSite?: "Strict" | "Lax" | "None";
}

export const sessionFile = (s: Service) => path.join(PATHS.browserProfile, "..", `${s}-session.json`);

export function readSession(s: Service): Cookie[] | null {
  if (!existsSync(sessionFile(s))) return null;
  try {
    const { cookies } = JSON.parse(readFileSync(sessionFile(s), "utf8")) as { cookies: Cookie[] };
    return Array.isArray(cookies) ? cookies : null;
  } catch {
    return null;
  }
}

export function writeSession(s: Service, cookies: Cookie[]): void {
  writeFileSync(sessionFile(s), JSON.stringify({ cookies }), { mode: 0o600 });
}

const SAME_SITE: Record<string, Cookie["sameSite"]> = { strict: "Strict", lax: "Lax", none: "None", no_restriction: "None" };

/**
 * Keeps only well-formed cookies for the service's own site, and reports whether its login cookie
 * is there. Anything else the app sends is dropped, so a session can't plant cookies for other sites.
 */
export function cleanCookies(s: Service, raw: unknown): { cookies: Cookie[]; error?: string } {
  if (!Array.isArray(raw)) return { cookies: [], error: "No cookies came with the session." };
  const out: Cookie[] = [];
  for (const c of raw.slice(0, 200)) {
    if (!c || typeof c !== "object") continue;
    const r = c as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name : "";
    const value = typeof r.value === "string" ? r.value : "";
    const domain = typeof r.domain === "string" ? r.domain : "";
    if (!name || name.length > 256 || value.length > 8192 || !SERVICE[s].domain.test(domain.replace(/^\./, ""))) continue;
    const expires = typeof r.expires === "number" ? r.expires : typeof r.expirationDate === "number" ? r.expirationDate : undefined;
    const sameSite = typeof r.sameSite === "string" ? SAME_SITE[r.sameSite.toLowerCase()] : undefined;
    out.push({
      name, value, domain,
      path: typeof r.path === "string" && r.path.startsWith("/") ? r.path : "/",
      ...(expires && expires > 0 ? { expires: Math.floor(expires) } : {}),
      httpOnly: r.httpOnly === true,
      secure: r.secure === true,
      // Playwright refuses SameSite=None without Secure.
      sameSite: sameSite === "None" && r.secure !== true ? "Lax" : sameSite ?? "Lax",
    });
  }
  if (!out.some((c) => c.name === SERVICE[s].cookie && c.value)) return { cookies: [], error: `That isn't a signed-in ${SERVICE[s].label} session. Log in fully, then try again.` };
  return { cookies: out };
}

let onConnected: (s: Service) => void = () => {};
/** The daemon passes what to run once a session arrives (a first sync), so nobody waits hours. */
export const setOnConnected = (fn: (s: Service) => void) => { onConnected = fn; };

/** Takes a session from the desktop app. Refused unless the person has agreed to the risk. */
export function acceptSession(s: Service, raw: unknown): { ok: true } | { ok: false; error: string; status: number } {
  if (!consent(s)) return { ok: false, status: 409, error: `Agree to the ${SERVICE[s].label} risk note on the dashboard first.` };
  const { cookies, error } = cleanCookies(s, raw);
  if (error) return { ok: false, status: 400, error };
  writeSession(s, cookies);
  kvSet(`${s}.loggedOutAt`, "");
  kvSet(`${s}.connectedAt`, new Date().toISOString());
  logEvent("connection.session", s, { cookies: cookies.length });
  setTimeout(() => onConnected(s), 1000);
  return { ok: true };
}

/**
 * Connected means there is a session to read with: one the app sent, or (for LinkedIn on a
 * single-person install) a browser profile logged in with `linkedin:login`.
 */
export function browserConnected(s: Service): boolean {
  if (existsSync(sessionFile(s))) return true;
  return s === "linkedin" && process.env.JH_HUB !== "1" && existsSync(PATHS.browserProfile);
}

/** The site sent the background browser to a login page: the session no longer works. */
export function markLoggedOut(s: Service): void {
  if (!kvGet(`${s}.loggedOutAt`)) {
    kvSet(`${s}.loggedOutAt`, new Date().toISOString());
    logEvent("connection.logged_out", s);
  }
}
export const loggedOutAt = (s: Service) => kvGet(`${s}.loggedOutAt`) || null;
export const markReadOk = (s: Service) => { if (kvGet(`${s}.loggedOutAt`)) kvSet(`${s}.loggedOutAt`, ""); };

/**
 * Disconnects: the saved session and the agreement go. Cookies already in the background
 * browser's profile are cleared by `clearProfile` (passed in, since it needs the browser).
 */
export async function disconnect(s: Service, clearProfile: (domain: RegExp) => Promise<void>): Promise<void> {
  rmSync(sessionFile(s), { force: true });
  kvSet(consentKey(s), "");
  kvSet(`${s}.loggedOutAt`, "");
  kvSet(`${s}.connectedAt`, "");
  if (existsSync(PATHS.browserProfile)) await clearProfile(SERVICE[s].domain).catch((err) => logEvent("connection.clear_failed", s, String(err)));
  logEvent("connection.removed", s);
}
