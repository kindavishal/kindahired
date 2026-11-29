import { get } from "../db/index.ts";

/**
 * Counts for the operator's /admin page, served at GET /worker/stats. Only numbers and times
 * leave the engine: no company, role, contact or message text, so the operator can see whether
 * someone's setup is working without reading their job search.
 */

export interface EngineStats {
  roles: { total: number; last7d: number; strong: number; stretch: number };
  packs: { built: number; last7d: number; failed: number };
  applied: { total: number; last7d: number };
  interviewing: number;
  offers: number;
  outreach: { sent: number; replied: number };
  actions: { open: number; overdue: number };
  /** The desktop worker's runs in the last day (the queue keeps a day of finished jobs). */
  jobs24h: { done: number; failed: number; avgSeconds: number | null };
  sources: { active: number; failing: number };
  /** The engine's latest logged event, or null if it has done nothing yet. */
  lastActivity: string | null;
}

const DAY = 86_400_000;
const n = (sql: string, params: Record<string, string> = {}) => Number(get<{ n: number | null }>(sql, params)?.n ?? 0);
const hasTable = (name: string) => Boolean(get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = $name", { name }));

export function engineStats(now = Date.now()): EngineStats {
  const week = new Date(now - 7 * DAY).toISOString();
  const day = new Date(now - DAY).toISOString();
  const nowIso = new Date(now).toISOString();
  const jobs = hasTable("worker_jobs")
    ? get<{ done: number | null; failed: number | null; avg: number | null }>(`SELECT
        sum(status = 'done') AS done, sum(status = 'failed') AS failed,
        avg(CASE WHEN status = 'done' AND claimed_at IS NOT NULL THEN (julianday(finished_at) - julianday(claimed_at)) * 86400 END) AS avg
      FROM worker_jobs WHERE finished_at >= $day`, { day })
    : undefined;
  return {
    roles: {
      total: n("SELECT count(*) AS n FROM opportunities"),
      last7d: n("SELECT count(*) AS n FROM opportunities WHERE created_at >= $week", { week }),
      strong: n("SELECT count(*) AS n FROM opportunities WHERE fit_verdict = 'apply'"),
      stretch: n("SELECT count(*) AS n FROM opportunities WHERE fit_verdict = 'stretch'"),
    },
    packs: {
      built: n("SELECT count(*) AS n FROM opportunities WHERE pack_ready_at IS NOT NULL"),
      last7d: n("SELECT count(*) AS n FROM opportunities WHERE pack_ready_at >= $week", { week }),
      failed: n("SELECT count(*) AS n FROM opportunities WHERE pack_error IS NOT NULL AND pack_error != '' AND pack_status != 'ready'"),
    },
    applied: {
      total: n("SELECT count(*) AS n FROM opportunities WHERE status IN ('applied', 'interviewing', 'offer', 'rejected') OR date_applied IS NOT NULL"),
      last7d: n("SELECT count(*) AS n FROM opportunities WHERE date_applied >= $week", { week: week.slice(0, 10) }),
    },
    interviewing: n("SELECT count(*) AS n FROM opportunities WHERE status = 'interviewing'"),
    offers: n("SELECT count(*) AS n FROM opportunities WHERE status = 'offer'"),
    outreach: {
      sent: n("SELECT count(*) AS n FROM outreach WHERE status IN ('note_sent', 'dm_sent', 'replied')"),
      replied: n("SELECT count(*) AS n FROM outreach WHERE status = 'replied'"),
    },
    actions: {
      open: n("SELECT count(*) AS n FROM actions WHERE status = 'open'"),
      overdue: n("SELECT count(*) AS n FROM actions WHERE status = 'open' AND due_at < $now AND (snoozed_until IS NULL OR snoozed_until < $now)", { now: nowIso }),
    },
    jobs24h: { done: Number(jobs?.done ?? 0), failed: Number(jobs?.failed ?? 0), avgSeconds: jobs?.avg == null ? null : Math.round(jobs.avg) },
    sources: {
      active: n("SELECT count(*) AS n FROM sources WHERE status = 'active'"),
      failing: n("SELECT count(*) AS n FROM sources WHERE status = 'active' AND fail_count > 0"),
    },
    lastActivity: get<{ at: string | null }>("SELECT max(at) AS at FROM events")?.at ?? null,
  };
}
