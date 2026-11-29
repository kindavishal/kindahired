import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Counts which tray-menu items are used and sends the totals to the person's engine now and then
 * (POST /worker/usage, with the worker token). Only feature names and counts leave the computer.
 * The counts waiting to be sent are kept in usage.json in the app's data folder, so a crash or a
 * restart doesn't lose them; a send subtracts only what was delivered.
 */

export type DesktopFeature =
  | "desktop.open" | "desktop.pause" | "desktop.resume" | "desktop.settings" | "desktop.check_claude"
  | "desktop.get_claude" | "desktop.check_updates" | "desktop.install_update" | "desktop.quit";

/** Past this many clicks of one item waiting to be sent, more are not counted (the hub is unreachable for long). */
const CAP = 500;

export const usageFile = (dir: string) => path.join(dir, "usage.json");

export class UsageTally {
  private counts = new Map<string, number>();
  private readonly dir: string | undefined;

  /** With a data folder, the counts are read from and written to usage.json there. */
  constructor(dir?: string) {
    this.dir = dir;
    if (!dir) return;
    try {
      const raw = JSON.parse(readFileSync(usageFile(dir), "utf8")) as unknown;
      if (raw && typeof raw === "object") {
        for (const [f, n] of Object.entries(raw as Record<string, unknown>)) {
          if (f.startsWith("desktop.") && Number.isInteger(n) && (n as number) > 0) this.counts.set(f, Math.min(CAP, n as number));
        }
      }
    } catch { /* no file yet, or a broken one: start empty */ }
  }

  add(feature: DesktopFeature, n = 1): void {
    this.counts.set(feature, Math.min(CAP, (this.counts.get(feature) ?? 0) + n));
    this.save();
  }

  /** What's waiting to be sent, or null when there's nothing. */
  snapshot(): Record<string, number> | null {
    return this.counts.size ? Object.fromEntries(this.counts) : null;
  }

  /** Takes a delivered batch off; clicks counted while it was being sent stay. */
  remove(batch: Record<string, number>): void {
    for (const [f, n] of Object.entries(batch)) {
      const left = (this.counts.get(f) ?? 0) - n;
      if (left > 0) this.counts.set(f, left);
      else this.counts.delete(f);
    }
    this.save();
  }

  private save(): void {
    if (!this.dir) return;
    try {
      mkdirSync(this.dir, { recursive: true });
      const file = usageFile(this.dir);
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.counts)) + "\n");
      renameSync(tmp, file);
    } catch { /* counting must never get in the way of the menu */ }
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

/** Sends what the tally holds and takes off what was delivered. Without a token (signed out) it waits. */
export async function flushUsage(tally: UsageTally, hub: string, token: string, opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<void> {
  const batch = tally.snapshot();
  if (!batch || !token) return;
  if ((await sendUsage(hub, token, batch, opts)) === "done") tally.remove(batch);
}
