/**
 * Handing a LinkedIn or X login from the app's login window to the person's engine. Kept apart from
 * main.ts (no Electron here) so it can be tested.
 *
 * The window can be closed at any moment: by the app once the hand-off is done, or by the person,
 * often straight after they see their feed. Either way, a login that's there is sent before
 * anything is wiped, and a login that isn't there yet is reported, never dropped quietly.
 */

export interface SiteCookie { name: string; value: string }

export type HandOffResult =
  | { status: "connected" }
  | { status: "not-logged-in" }
  | { status: "failed"; error: string };

export interface HandOffDeps<C extends SiteCookie> {
  /** The site's cookies in the login window's session. */
  cookies: () => Promise<C[]>;
  /** Sends them to the engine. Resolves to its HTTP status and error text, or throws when unreachable. */
  send: (cookies: C[]) => Promise<{ status: number; error?: string }>;
  sleep?: (ms: number) => Promise<void>;
}

/** Waits before each retry: the engine may be restarting for a few seconds. */
export const RETRY_DELAYS_MS = [2000, 5000, 10000];

/**
 * Sends the login if the site has issued its login cookie. Retries when the engine can't be
 * reached or answers 5xx; a refusal (no agreement, not a real login) is final.
 */
export async function handOff<C extends SiteCookie>(loginCookie: string, deps: HandOffDeps<C>): Promise<HandOffResult> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const cookies = await deps.cookies().catch(() => [] as C[]);
  if (!cookies.some((c) => c.name === loginCookie && c.value)) return { status: "not-logged-in" };
  let error = "";
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAYS_MS[attempt - 1]);
    try {
      const r = await deps.send(cookies);
      if (r.status >= 200 && r.status < 300) return { status: "connected" };
      error = r.error || `kindahired answered ${r.status}.`;
      if (r.status < 500) return { status: "failed", error };
    } catch (err) {
      error = `Couldn't reach kindahired: ${(err as Error).message}`;
    }
  }
  return { status: "failed", error };
}

/** What the dashboard says afterwards, and whether a dialog explains a failure. */
export function handOffMessage(label: string, r: HandOffResult, closedByPerson: boolean): { flash: string; dialog?: string } {
  if (r.status === "connected") return { flash: `${label} is connected. The first read starts in a minute.` };
  if (r.status === "not-logged-in") {
    return { flash: closedByPerson
      ? `${label} isn't connected: the window was closed before the login finished. Try again and leave it open; it closes by itself.`
      : `${label} isn't connected yet.` };
  }
  return { flash: `${label} isn't connected yet.`, dialog: r.error };
}
