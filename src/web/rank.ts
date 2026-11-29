import type { ActionRow } from "../loops/engine.ts";
import { isLead, type Split } from "./insights.ts";
import { daysFrom, dueLabel, plural } from "./ui.ts";

// ---------- Home: what to do now, in order (the dashboard and the Android app share it) ----------

export type Ranked = { a: ActionRow; score: number; why: string };
const KIND_WEIGHT: Record<string, number> = { interview: 100, reply: 80, apply: 60, deadline: 60, send_note: 50, send_dm: 50, follow_up: 45, decide: 40 };

/**
 * One order for everything due. Interviews first, then people waiting on you, then roles that
 * close soon or are likely to lead to an interview, then the rest by how long they have waited.
 * Every task carries the reason it sits where it does.
 */
export function rankTasks(due: ActionRow[], opps: Map<number, { status: string; role: string; closes_on: string | null }>, ic: Split | undefined): Ranked[] {
  return due.map((a) => {
    const opp = a.opportunity_id ? opps.get(a.opportunity_id) : undefined;
    const pendingDays = Math.max(0, -daysFrom(a.due_at));
    const closesIn = opp?.closes_on ? daysFrom(opp.closes_on) : null;
    const icRole = opp && (a.kind === "apply" || a.kind === "deadline") && !isLead(opp.role);
    // Waiting adds weight for two weeks; past a month a task is likely stale, so it drops back.
    let score = (KIND_WEIGHT[a.kind] ?? 30) + Math.min(pendingDays, 14) - (pendingDays > 30 ? 20 : 0) + (a.urgent ? 25 : 0);
    if (closesIn !== null && closesIn >= 0) score += closesIn <= 3 ? 40 : closesIn <= 10 ? 20 : 0;
    if (icRole) score += 10;
    const why =
      a.kind === "interview" ? "An interview is coming up. Get ready first."
      : a.kind === "reply" ? (pendingDays >= 2 ? `Someone has been waiting ${plural(pendingDays, "day")} for your reply.` : "Someone is waiting for your reply.")
      : closesIn !== null && closesIn >= 0 && closesIn <= 10 ? (closesIn === 0 ? "The role closes today." : `The role closes in ${plural(closesIn, "day")}.`)
      : icRole && ic && ic.b >= 3 ? `Individual roles work best for you: ${ic.a} of ${ic.b} got an interview.`
      : a.urgent ? "Marked urgent."
      : pendingDays > 30 ? "Pending for over a month. Do it or remove it."
      : pendingDays >= 7 ? `Pending for ${pendingDays} days.`
      : dueLabel(a.due_at).tone === "warn" ? "Due today." : "Due now.";
    return { a, score, why };
  }).sort((x, y) => y.score - x.score || x.a.due_at.localeCompare(y.a.due_at));
}

