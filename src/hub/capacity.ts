import os from "node:os";

/**
 * How many people this hub can hold, for the landing page's "seats left".
 *
 * Two limits, and the smaller wins:
 *  - Google: the hub's OAuth client stays unverified on purpose (owner checklist, section 7), and an
 *    unverified app with Gmail scopes can be used by at most 100 people, ever.
 *  - This machine: every person runs their own engine. One idles at 50–80 MB and peaks during a sync,
 *    so each is budgeted 200 MB, out of half the machine's memory (the rest stays for the OS, the
 *    gateway, the router and anything else on the box).
 * Sign-in is kindahired's own email codes, so Cloudflare Access's 50-user cap doesn't apply; the
 * tunnel itself has no user limit.
 *
 * EARLY_ACCESS_SEATS overrides the total, for a smaller round or a bigger box.
 */
export const GOOGLE_UNVERIFIED_CAP = 100;
export const ENGINE_BUDGET_MB = 200;

export function machineCapacity(totalBytes = os.totalmem()): number {
  return Math.floor((totalBytes / 2) / (ENGINE_BUDGET_MB * 1024 * 1024));
}

export function hubCapacity(env: NodeJS.ProcessEnv = process.env, totalBytes = os.totalmem()): number {
  const set = Number.parseInt(env.EARLY_ACCESS_SEATS ?? "", 10);
  if (Number.isFinite(set) && set >= 0) return set;
  return Math.min(GOOGLE_UNVERIFIED_CAP, machineCapacity(totalBytes));
}

/** Seats left: the capacity minus everyone with an account on the hub (admins included). */
export function seatsLeft(capacity: number, people: number): number {
  return Math.max(0, capacity - people);
}
