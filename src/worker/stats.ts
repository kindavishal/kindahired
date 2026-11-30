import { all, get } from "../db/index.ts";
import { usageSince, type UsageRow } from "../db/usage.ts";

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
  /** Missing from engines older than this field. */
  lifecycle?: Lifecycle;
  /** Feature uses in the last 30 days, per channel. */
  usage30d?: UsageRow[];
  /** The last 14 days, oldest first: roles marked applied, and times they used kindahired (any channel). Counts only. */
  daily?: DailyCount[];
}

export interface DailyCount { date: string; applied: number; uses: number }

/** One row per day for the daily challenge on /admin. Missing from engines older than this field. */
export function dailyCounts(now = Date.now(), days = 14): DailyCount[] {
  const dates = Array.from({ length: days }, (_, i) => new Date(now - (days - 1 - i) * DAY).toISOString().slice(0, 10));
  const applied = new Map(all<{ d: string; n: number }>("SELECT substr(date_applied, 1, 10) AS d, count(*) AS n FROM opportunities WHERE date_applied >= $from GROUP BY d", { from: dates[0] }).map((r) => [r.d, Number(r.n)]));
  const uses = hasTable("feature_usage")
    ? new Map(all<{ d: string; n: number }>("SELECT day AS d, sum(n) AS n FROM feature_usage WHERE day >= $from GROUP BY day", { from: dates[0] }).map((r) => [r.d, Number(r.n)]))
    : new Map<string, number>();
  return dates.map((date) => ({ date, applied: applied.get(date) ?? 0, uses: uses.get(date) ?? 0 }));
}

/** Where roles came from, in broad kinds only (a watched page's own name stays on the engine). */
export type SourceKind = "email" | "linkedin" | "watched" | "companies" | "x" | "by hand" | "sheet" | "other";
export interface Outcome { found: number; applied: number; interviews: number }

export interface Lifecycle {
  /** How many roles ever reached each stage. */
  reached: { found: number; fitRead: number; packBuilt: number; applied: number; interviewing: number; offer: number; rejected: number; dropped: number; skipped: number };
  /** Hours between stages, one number per role (last 180 days, at most 300 each). */
  hours: { foundToPack: number[]; packToApplied: number[]; appliedToInterview: number[]; outreachReply: number[] };
  leaks: { packNotApplied: number; closedWhileWaiting: number };
  bySource: Partial<Record<SourceKind, Outcome>>;
  byFit: Partial<Record<"apply" | "stretch" | "skip" | "none", Outcome>>;
  outreach: { drafted: number; sent: number; accepted: number; replied: number };
  /** Status changes made by the person versus by the automation, and the automation's own corrections. */
  changes: { byPerson: number; byAutomation: number; corrections: number };
}

export function sourceKind(source: string | null): SourceKind {
  const s = source ?? "";
  if (s === "gmail") return "email";
  if (s.startsWith("linkedin")) return "linkedin";
  if (s.startsWith("watch:")) return "watched";
  if (s.startsWith("company:") || s === "companies") return "companies";
  if (s.startsWith("x:") || s === "x") return "x";
  if (["telegram", "manual", "web", "cli"].includes(s)) return "by hand";
  if (s === "sheet_import") return "sheet";
  return "other";
}

const hoursBetween = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b) return null;
  const h = (Date.parse(b) - Date.parse(a)) / 3_600_000;
  return Number.isFinite(h) && h >= 0 ? Math.round(h * 10) / 10 : null;
};
const keep = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null).slice(-300);

export function lifecycle(now = Date.now()): Lifecycle {
  const since = new Date(now - 180 * DAY).toISOString();
  const today = new Date(now).toISOString().slice(0, 10);
  // First time each role reached a status, from the change log.
  const firstAt = new Map<string, Map<number, string>>();
  for (const e of all<{ ref: string; to: string | null; at: string }>(
    "SELECT ref, json_extract(detail, '$.to') AS \"to\", min(at) AS at FROM events WHERE kind = 'opportunity.status' AND json_valid(detail) GROUP BY ref, \"to\"")) {
    if (!e.to) continue;
    const m = firstAt.get(e.to) ?? new Map<number, string>();
    m.set(Number(e.ref), e.at);
    firstAt.set(e.to, m);
  }
  const reachedIds = (status: string) => firstAt.get(status) ?? new Map<number, string>();
  type Row = { id: number; status: string; source: string | null; fit_verdict: string | null; created_at: string; pack_ready_at: string | null; date_applied: string | null; closes_on: string | null };
  const rows = all<Row>("SELECT id, status, source, fit_verdict, created_at, pack_ready_at, date_applied, closes_on FROM opportunities");
  const AFTER_APPLY = new Set(["applied", "interviewing", "offer", "rejected"]);
  const wasApplied = (r: Row) => AFTER_APPLY.has(r.status) || Boolean(r.date_applied) || reachedIds("applied").has(r.id);
  const wasInterview = (r: Row) => r.status === "interviewing" || r.status === "offer" || reachedIds("interviewing").has(r.id) || reachedIds("offer").has(r.id);
  const appliedAt = (r: Row) => reachedIds("applied").get(r.id) ?? (r.date_applied ? `${r.date_applied.slice(0, 10)}T12:00:00.000Z` : null);
  const interviewAt = (r: Row) => reachedIds("interviewing").get(r.id) ?? reachedIds("offer").get(r.id) ?? null;

  const bySource: Lifecycle["bySource"] = {};
  const byFit: Lifecycle["byFit"] = {};
  const tally = <K extends string>(into: Partial<Record<K, Outcome>>, key: K, r: Row) => {
    const o = (into[key] ??= { found: 0, applied: 0, interviews: 0 });
    o.found++;
    if (wasApplied(r)) o.applied++;
    if (wasInterview(r)) o.interviews++;
  };
  for (const r of rows) {
    tally(bySource, sourceKind(r.source), r);
    tally(byFit, (["apply", "stretch", "skip"].includes(r.fit_verdict ?? "") ? r.fit_verdict : "none") as "apply" | "stretch" | "skip" | "none", r);
  }
  const recent = rows.filter((r) => r.created_at >= since);
  const outreach = all<{ status: string; sent_at: string | null; replied_at: string | null; accepted_at: string | null }>("SELECT status, sent_at, replied_at, accepted_at FROM outreach");
  const changes = get<{ person: number | null; auto: number | null }>(`SELECT
      sum(json_extract(detail, '$.byUser') = 1) AS person, sum(coalesce(json_extract(detail, '$.byUser'), 0) = 0) AS auto
    FROM events WHERE kind = 'opportunity.status' AND json_valid(detail)`);
  return {
    reached: {
      found: rows.length,
      fitRead: rows.filter((r) => r.fit_verdict).length,
      packBuilt: rows.filter((r) => r.pack_ready_at).length,
      applied: rows.filter(wasApplied).length,
      interviewing: rows.filter(wasInterview).length,
      offer: rows.filter((r) => r.status === "offer" || reachedIds("offer").has(r.id)).length,
      rejected: rows.filter((r) => r.status === "rejected").length,
      dropped: rows.filter((r) => r.status === "dropped").length,
      skipped: rows.filter((r) => r.status === "skipped").length,
    },
    hours: {
      foundToPack: keep(recent.map((r) => hoursBetween(r.created_at, r.pack_ready_at))),
      packToApplied: keep(recent.map((r) => hoursBetween(r.pack_ready_at, appliedAt(r)))),
      appliedToInterview: keep(recent.map((r) => hoursBetween(appliedAt(r), interviewAt(r)))),
      outreachReply: keep(outreach.filter((o) => o.sent_at && o.sent_at >= since).map((o) => hoursBetween(o.sent_at, o.replied_at))),
    },
    leaks: {
      packNotApplied: rows.filter((r) => r.pack_ready_at && now - Date.parse(r.pack_ready_at) > 7 * DAY && ["found", "decide", "ready"].includes(r.status)).length,
      closedWhileWaiting: rows.filter((r) => r.closes_on && r.closes_on.slice(0, 10) < today && ["found", "decide", "ready"].includes(r.status)).length,
    },
    bySource,
    byFit,
    outreach: {
      drafted: outreach.length,
      sent: outreach.filter((o) => ["note_sent", "dm_sent", "replied", "conversation"].includes(o.status)).length,
      accepted: outreach.filter((o) => o.accepted_at).length,
      replied: outreach.filter((o) => o.status === "replied" || o.status === "conversation" || o.replied_at).length,
    },
    changes: { byPerson: Number(changes?.person ?? 0), byAutomation: Number(changes?.auto ?? 0), corrections: n("SELECT count(*) AS n FROM events WHERE kind = 'status.corrected'") },
  };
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
    lifecycle: lifecycle(now),
    usage30d: usageSince(new Date(now - 30 * DAY).toISOString()),
    daily: dailyCounts(now),
  };
}
