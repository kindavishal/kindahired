import { z } from "zod";
import { all, get, logEvent, run } from "../db/index.ts";
import { getOpportunity, updateOpportunity } from "../db/opportunities.ts";
import { llm } from "../llm/client.ts";
import { reconcileActions } from "../loops/engine.ts";

/**
 * Re-reads a role's whole conversation, across every thread and channel (email, LinkedIn) plus
 * its interviews, then corrects its status and writes a summary of where things stand.
 * The screener sees one message at a time; this sees the conversation, so "the team has decided
 * to move forward with another candidate" after two interview rounds still ends the application,
 * even when the role never left "found" because the invites weren't read as interviews.
 */

/** Stages a conversation may still move. Offers and closed roles keep their status. */
const OPEN_STAGES = ["found", "decide", "ready", "applied", "interviewing"];

const Summary = z.object({
  headline: z.string().describe(
    "One line, under 25 words: where this stands now and what decided it, with the person's name and the date " +
      "(for example \"Rejected on 5 Nov: Maker Lab went with another candidate after the 26 Oct briefing with Matilda Goh.\").",
  ),
  story: z.string().describe(
    "Two to four sentences that would brief me before I reply: how it started, who I've dealt with and in what role, " +
      "each step that happened (calls, rounds, what was sent), and what was promised. Name the channel when it moved " +
      "(\"started on LinkedIn, moved to email\"). Plain facts from the messages, no praise, no advice.",
  ),
  moments: z.array(z.object({
    date: z.string().describe("YYYY-MM-DD"),
    channel: z.enum(["email", "linkedin", "x", "calendar"]),
    what: z.string().describe("Under 14 words: what happened, not who wrote."),
  })).max(7).describe("The turning points in order, oldest first: first contact, invites, calls, materials sent, the decision. Skip reminders and pleasantries."),
  waiting_on: z.string().nullable().describe(
    "Who owes whom what right now, under 20 words (\"Rashi said she'd share feedback after the client call\"). Null when the process is over or nothing is pending.",
  ),
});
export type ConversationSummary = z.infer<typeof Summary>;

const Review = z.object({
  stage: z.enum(["applied", "interviewing", "offer", "rejected", "closed", "unclear"]).describe(
    "Where the application stands after the latest message. interviewing: any call, screen or round was set up with them. " +
      "closed: they said the role isn't open to me (another country or region, visa block, filled, paused, not moving forward). " +
      "unclear: the messages don't say.",
  ),
  reason: z.string().nullable().describe("For rejected or closed: why, in their words, under 15 words."),
  next_step: z.string().nullable().describe("One short sentence: the next thing I should do with the company or person, if anything (never about updating the tracker, which happens on its own). Null if nothing."),
  summary: Summary,
});

const SYSTEM = `You read every message about one job application, across email and LinkedIn, plus its scheduled interviews, and say where it stands now. Go by the latest messages: a later message overrides an earlier one (an interview invite followed by "this role is Singapore-based, we can't relocate you" means closed; "we've decided to move forward with another candidate" means rejected, however kindly it's put). Use only what the messages say. If they're friendly but rule me out ("I'll reach out when roles open in India", "we'll keep your resume on file"), that is closed or rejected. If nothing new was said, use the stage the messages show (applied after a confirmation, interviewing after a call or interview was arranged), and unclear only when they don't show one.

Then summarise the conversation for me, the candidate, as one story even when it happened on several channels. Write in the second person ("you"), name people with their role the first time, use real dates, and keep only what changes the picture.`;

const CHANNEL: Record<string, string> = { email: "email", linkedin: "LinkedIn", x: "X" };

/** Drops the quoted history an email reply carries, so each message is only what was new. */
export function stripQuoted(body: string): string {
  const lines = body.replace(/\r/g, "").split("\n");
  const cut = lines.findIndex((l, i) => /^On .+(wrote|a écrit):?\s*$/i.test(l) || (/^On .+/.test(l) && /wrote:?\s*$/.test(lines[i + 1] ?? ""))
    || /^-{2,}\s*(Original|Forwarded) Message/i.test(l) || /^From: .+/.test(l) && i > 0 && /^\s*$/.test(lines[i - 1]));
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).filter((l) => !/^\s*>/.test(l));
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function history(opportunityId: number): { text: string; latest: string } | null {
  const msgs = all<{ sent_at: string; from_me: number; sender: string | null; subject: string | null; body: string | null; channel: string }>(
    `SELECT m.sent_at, m.from_me, m.sender, t.subject, m.body, t.channel FROM messages m JOIN threads t ON t.id = m.thread_id
     WHERE t.opportunity_id = $id ORDER BY m.sent_at DESC LIMIT 24`, { id: opportunityId },
  ).reverse();
  if (!msgs.length) return null;
  const meetings = all<{ title: string; start_at: string; status: string }>(
    "SELECT title, start_at, status FROM meetings WHERE opportunity_id = $id ORDER BY start_at", { id: opportunityId });
  const q = (s: string) => s.replace(/"/g, "'");
  const lines = msgs.map((m) => `<message channel="${CHANNEL[m.channel] ?? m.channel}" date="${m.sent_at.slice(0, 10)}" from="${m.from_me ? "me" : q(m.sender ?? "them")}">\n`
    + `${m.channel === "email" ? `Subject: ${m.subject ?? ""}\n` : ""}${stripQuoted(m.body ?? "").slice(0, 1500)}\n</message>`);
  const cal = meetings.map((m) => `<meeting date="${m.start_at.slice(0, 16).replace("T", " ")}" status="${m.status}">${q(m.title)}</meeting>`);
  return { text: [...cal, ...lines].join("\n\n"), latest: msgs[msgs.length - 1].sent_at };
}

export function conversationSummary(o: { conversation_summary?: string | null }): ConversationSummary | null {
  if (!o.conversation_summary) return null;
  try { return Summary.parse(JSON.parse(o.conversation_summary)); } catch { return null; }
}

export async function reviewStatus(opportunityId: number): Promise<{ from: string; to: string; reason: string | null } | null> {
  const o = getOpportunity(opportunityId);
  if (!o) return null;
  const h = history(o.id);
  if (!h) return null;
  const r = await llm.structured(`conversation.review:${o.id}`, Review, {
    effort: "medium", system: SYSTEM,
    prompt: `Role: ${o.role} at ${o.company}. The tracker says: ${o.status}.\n\n${h.text}`,
  });
  logEvent("status.review", o.id, { stage: r.stage, reason: r.reason, next_step: r.next_step });
  if (r.summary) {
    run("UPDATE opportunities SET conversation_summary = $s, conversation_summary_at = $at WHERE id = $id",
      { s: JSON.stringify(r.summary), at: h.latest, id: o.id });
  }

  if (!OPEN_STAGES.includes(o.status)) return null;
  const to = { applied: "applied", interviewing: "interviewing", offer: "offer", rejected: "rejected", closed: "rejected", unclear: o.status }[r.stage];
  if (to === o.status) return null;
  const ended = to === "rejected";
  const reason = r.reason?.trim() || (r.stage === "closed" ? "Role closed to me" : ended ? "They said no" : null);
  // Automation only moves a status forward; a review that reads an earlier stage changes nothing.
  updateOpportunity(o.id, { status: to, ...(ended ? { skip_reason: reason, next_step: r.next_step ?? `Closed: ${reason}` } : {}) });
  if (getOpportunity(o.id)!.status === o.status) return null;
  if (ended) run("UPDATE threads SET status = 'closed', closed_reason = $r WHERE opportunity_id = $id AND status = 'open'", { id: o.id, r: reason });
  reconcileActions();
  return { from: o.status, to, reason };
}

/**
 * Re-reads conversations. With ids: those roles (after new mail or LinkedIn messages). Without:
 * every role whose summary is missing or older than its latest message, so old records are
 * corrected once and later runs only touch what changed.
 */
export async function reviewConversations(ids?: number[], opts: { limit?: number } = {}) {
  const rows = ids?.length
    ? ids.filter((id) => get("SELECT 1 FROM messages m JOIN threads t ON t.id = m.thread_id WHERE t.opportunity_id = $id", { id }))
    : all<{ id: number }>(
      `SELECT o.id FROM opportunities o JOIN threads t ON t.opportunity_id = o.id JOIN messages m ON m.thread_id = t.id
       GROUP BY o.id HAVING o.conversation_summary_at IS NULL OR max(m.sent_at) > o.conversation_summary_at
       ORDER BY max(m.sent_at) DESC${opts.limit ? ` LIMIT ${Math.floor(opts.limit)}` : ""}`).map((r) => r.id);
  const changed: { id: number; from: string; to: string; reason: string | null }[] = [];
  for (const id of rows) {
    const c = await reviewStatus(id).catch((err) => { logEvent("status.review_failed", id, String(err)); return null; });
    if (c) changed.push({ id, ...c });
  }
  return changed;
}
