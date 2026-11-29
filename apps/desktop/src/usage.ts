/**
 * Counts which tray-menu items are used and sends the totals to the person's engine now and then
 * (POST /worker/usage, with the worker token). Only feature names and counts leave the computer.
 * Counts live in memory: a crash loses at most one batch, which is fine for usage numbers.
 */

export type DesktopFeature =
  | "desktop.open" | "desktop.pause" | "desktop.resume" | "desktop.settings" | "desktop.check_claude"
  | "desktop.get_claude" | "desktop.check_updates" | "desktop.install_update" | "desktop.quit";

/** Past this many clicks of one item waiting to be sent, more are not counted (the hub is unreachable for long). */
const CAP = 500;

export class UsageTally {
  private counts = new Map<string, number>();

  add(feature: DesktopFeature, n = 1): void {
    this.counts.set(feature, Math.min(CAP, (this.counts.get(feature) ?? 0) + n));
  }

  /** Takes everything counted so far, or null when there's nothing to send. */
  take(): Record<string, number> | null {
    if (!this.counts.size) return null;
    const out = Object.fromEntries(this.counts);
    this.counts.clear();
    return out;
  }

  /** Puts a batch that couldn't be sent back, to go with the next one. */
  putBack(batch: Record<string, number>): void {
    for (const [f, n] of Object.entries(batch)) this.add(f as DesktopFeature, n);
  }
}

/**
 * Sends one batch. "retry" when the hub couldn't be reached (keep the counts); "done" otherwise,
 * including when the engine is too old to know the route or the token was refused: those counts
 * can't be delivered, so they're let go.
 */
export async function sendUsage(hub: string, token: string, counts: Record<string, number>, opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<"done" | "retry"> {
  const base = new URL(hub.endsWith("/") ? hub : `${hub}/`);
  try {
    const res = await (opts.fetchImpl ?? fetch)(new URL("worker/usage", base), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ counts }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
    return res.status >= 500 ? "retry" : "done";
  } catch {
    return "retry";
  }
}

/** Sends what the tally holds, putting it back if the hub can't be reached. */
export async function flushUsage(tally: UsageTally, hub: string, token: string, opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<void> {
  const batch = tally.take();
  if (!batch) return;
  if (!token) return tally.putBack(batch);
  if ((await sendUsage(hub, token, batch, opts)) === "retry") tally.putBack(batch);
}
