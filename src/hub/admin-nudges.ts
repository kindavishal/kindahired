import type { AccessRequest } from "./early-access.ts";
import type { Attention, PersonInsight } from "./admin-page.ts";
import type { Links } from "./emails.ts";
import type { SentMessage } from "./admin-messages.ts";

/**
 * What the operator writes to people from /admin: the ready-made notes, the setup nudges and the
 * groups to write to.
 *
 * Templates have {placeholders} filled per person, so one note sent to a group still reads as if
 * it was written to each of them. They're short, first person and plain, the way the operator
 * would write by hand, and end with ADMIN_SIGNOFF (their name) when it's set.
 *
 * Setup nudges follow a fixed rhythm so nobody hears from us too often. They send on their own
 * (runAutomation in early-access-routes.ts, 10:00 to 19:00 India time) unless the operator pauses them:
 *   - app not installed: day 1, day 4 and day 10 after they got in, then stop (3 at most)
 *   - Telegram not linked: once, 3 days after they got in and only once the app is installed
 *   - never within 3 days of any other message from /admin to them
 *   - never to someone who stopped these emails, or whose engine is down (that's ours to fix)
 */

const HOUR = 3_600_000, DAY = 24 * HOUR;

export interface Template {
  key: string;
  /** Shown on the chip or group heading. */
  label: string;
  subject: string;
  body: string;
  kind: "note" | "setup" | "challenge";
}

const ENDING = "\n\nIf something got in the way, just reply and tell me.{signoff}";

export const TEMPLATES: Template[] = [
  { kind: "note", key: "no-app", label: "Install the app", subject: "Your kindahired desktop app",
    body: "Hi,\n\nYour kindahired account is ready, but the desktop app isn't installed yet. It does the searching and applying on your computer, so nothing runs until it's in.\n\nDownload it here: {site}" + ENDING },
  { kind: "note", key: "offline", label: "App is offline", subject: "kindahired is paused on your computer",
    body: "Hi,\n\nYour computer hasn't checked in for {offline_days}, so kindahired is paused{jobs_waiting}. Opening the desktop app picks up where it left off." + ENDING },
  { kind: "note", key: "no-telegram", label: "Link Telegram", subject: "Get kindahired nudges on Telegram",
    body: "Hi,\n\nLink Telegram in kindahired (Settings, then Telegram) and you'll get a nudge when a reply comes in or a role is closing. You can also mark things done from the chat." + ENDING },
  { kind: "note", key: "overdue", label: "Check in", subject: "A few things are waiting for you",
    body: "Hi,\n\n{overdue} actions in kindahired are past their date. Want a hand picking the ones worth doing? Reply with what's getting in the way and I'll help.{signoff}" },
  { kind: "note", key: "no-roles", label: "No new roles", subject: "No new roles this week",
    body: "Hi,\n\nkindahired hasn't found new roles for you this week. That usually means the search is too narrow or a source stopped working. Reply and I'll take a look with you.{signoff}" },
  { kind: "note", key: "interview", label: "Good luck", subject: "Good luck with your interview",
    body: "Hi,\n\nI saw you have an interview going. Good luck! If there's anything kindahired could do better to help you prepare, reply and tell me.{signoff}" },
  { kind: "note", key: "blank", label: "Blank", subject: "", body: "Hi,\n\n{signoff}" },

  // The daily challenge (admin-challenge.ts). The reminder sends on its own; the rest are the operator's.
  { kind: "challenge", key: "challenge-intro", label: "Challenge: announce", subject: "A small daily habit, in return for your seat",
    body: "Hi,\n\nSeats on kindahired are free while it's in early access, and there are more people waiting than seats. So I'm asking everyone who has one for a small daily habit: open kindahired and apply to at least {target_roles} each day.\n\nkindahired does the finding and the paperwork, so it should take a few minutes. I'll keep an eye on how it goes and write if you fall behind. If now isn't the right time for you, tell me and I'll pass your seat on; you can always come back.{signoff}" },
  { kind: "challenge", key: "challenge-missed", label: "Challenge: missed 2 days", subject: "Haven't seen you for a couple of days",
    body: "Hi,\n\nYou haven't applied anywhere in kindahired for the last two days. Your Home page has the next roles ready, so it's a few minutes to get back on track today.\n\nIf something is in the way, like no roles worth applying to, reply and tell me. I'd rather fix that than nag you.{signoff}" },
  { kind: "challenge", key: "challenge-seat", label: "Challenge: about your seat", subject: "About your kindahired seat",
    body: "Hi,\n\nThe free seats come with one ask: apply to at least {target_roles} a day. You've done it on {met} of the last {of} days.\n\nNo judgement, job searches have bad weeks. But others are waiting for a seat, so could you tell me where you are? If you'd like to keep going, I'll help you get back into it. If not, I'll pass your seat on, and you can always come back later.{signoff}" },
  { kind: "challenge", key: "challenge-cheer", label: "Challenge: well done", subject: "{streak} days in a row",
    body: "Hi,\n\nYou've applied every day for {streak} days. That's exactly the habit that gets interviews, so well done. If anything in kindahired is slowing you down, reply and tell me.{signoff}" },

  // The setup nudges, in order. Each says something new rather than repeating the last one.
  { kind: "setup", key: "setup-app-1", label: "Install the app, first nudge", subject: "Getting you set up",
    body: "Hi,\n\nThanks for joining kindahired {joined}. One thing is left before it can start working for you: the desktop app. It finds roles and prepares your applications on your own computer.\n\nIt takes about two minutes: {site}{challenge_line}\n\nIf anything gets in the way, just reply. I read every email.{signoff}" },
  { kind: "setup", key: "setup-app-2", label: "Install the app, second nudge", subject: "Stuck on the install?",
    body: "Hi,\n\nThe desktop app isn't set up yet, so kindahired hasn't started looking for you. Two things trip people up:\n\nSign in with the email you joined with ({email}). The sign-in code goes there.\n\nOn Windows, SmartScreen may warn because the app isn't signed yet. Choose More info, then Run anyway.\n\nIf it's something else, reply and I'll help you sort it out.{signoff}" },
  { kind: "setup", key: "setup-app-3", label: "Install the app, last nudge", subject: "Should I keep your seat?",
    body: "Hi,\n\nI haven't seen the app on your computer yet, and that's fine if now isn't the right time. Seats are limited and others are waiting, so could you tell me either way? If you'd still like to use it, I'll help you set it up. If not, I'll pass your seat on.\n\nNo hard feelings either way.{signoff}" },
  { kind: "setup", key: "setup-telegram-1", label: "Link Telegram", subject: "One small thing",
    body: "Hi,\n\nGood to see kindahired running on your computer. One small thing that helps: link Telegram (Settings, then Telegram). You'll get a short nudge when someone replies or a role is about to close, and you can mark things done from the chat.\n\nIt's optional, so skip it if you'd rather not.{signoff}" },
];

export const templateOf = (key: string) => TEMPLATES.find((t) => t.key === key) ?? null;

/** The per-person values a template can use. */
/** Where someone stands in the daily challenge, for the challenge emails. */
export interface ChallengeVars { target: number; running: boolean; met?: number; of?: number; streak?: number }

export function varsFor(p: PersonInsight, request: AccessRequest | null, l: Links, now: number, env: NodeJS.ProcessEnv = process.env, ch: ChallengeVars = { target: 1, running: false }): Record<string, string> {
  const days = (ms: number) => Math.max(1, Math.round(ms / DAY));
  const offline = p.app?.lastSeen ? days(now - Date.parse(p.app.lastSeen)) : 0;
  const joined = request?.decided_at ? Math.floor((now - request.decided_at) / DAY) : null;
  const sign = (env.ADMIN_SIGNOFF ?? "").trim();
  return {
    site: l.site,
    offline_days: offline ? `${offline} ${offline === 1 ? "day" : "days"}` : "a few days",
    jobs_waiting: p.app?.queued ? ` with ${p.app.queued} jobs waiting` : "",
    overdue: String(p.stats?.actions.overdue || "A few"),
    joined: joined === null ? "" : joined <= 0 ? "today" : joined === 1 ? "yesterday" : `${joined} days ago`,
    signoff: sign ? `\n\n${sign}` : "",
    email: p.email,
    target_roles: `${ch.target} ${ch.target === 1 ? "role" : "roles"}`,
    met: String(ch.met ?? 0), of: String(ch.of ?? 7), streak: String(ch.streak ?? 0),
    challenge_line: ch.running ? `\n\nOne thing to know: free seats come with a small daily habit. Once it's running, apply to at least ${ch.target} ${ch.target === 1 ? "role" : "roles"} a day. kindahired does the finding and the paperwork.` : "",
  };
}

/** Fills {placeholders}; unknown ones are left as typed. Tidies spaces a blank value leaves. */
export const fill = (text: string, vars: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m)).replace(/ +([.,])/g, "$1").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");

// ---------- Setup nudges ----------

export const NUDGE_RULES = {
  /** Days after they got in, for each app nudge. */
  appDays: [1, 4, 10],
  telegramDay: 3,
  /** No nudge within this long of any other message to them. */
  quietDays: 3,
};

export interface DueNudge { person: string; template: string; why: string }
export interface NudgeState { person: string; email: string; step: "app" | "telegram"; sent: number; max: number; next: number | null; blocked: string | null }

/** Who is due a setup nudge now, and where everyone still setting up stands. */
export function setupNudges(o: { people: PersonInsight[]; requests: AccessRequest[]; sent: SentMessage[]; stopped: Set<string>; now: number }): { due: DueNudge[]; states: NudgeState[] } {
  const due: DueNudge[] = [], states: NudgeState[] = [];
  for (const p of o.people) {
    const req = o.requests.find((r) => r.person === p.id) ?? o.requests.find((r) => r.status === "approved" && r.email.toLowerCase() === p.email.toLowerCase());
    if (!req?.decided_at || req.status !== "approved") continue; // the operator, or someone added by hand
    if (p.health === "down") continue; // their engine is the hub's problem, not theirs
    const mine = o.sent.filter((m) => m.person === p.id && m.ok);
    const lastAny = Math.max(0, ...mine.map((m) => m.sent_at));
    const of = (prefix: string) => mine.filter((m) => m.template?.startsWith(prefix));
    const app = !p.app?.lastSeen, telegram = !app && !p.telegram;
    if (!app && !telegram) continue;
    const step = app ? "app" : "telegram";
    const done = of(app ? "setup-app" : "setup-telegram").length;
    const days = app ? NUDGE_RULES.appDays : [NUDGE_RULES.telegramDay];
    const nextAt = done < days.length ? Math.max(req.decided_at + days[done] * DAY, lastAny ? lastAny + NUDGE_RULES.quietDays * DAY : 0) : null;
    const blocked = o.stopped.has(p.email.toLowerCase()) ? "stopped these emails" : nextAt === null ? `had all ${days.length} nudges` : null;
    states.push({ person: p.id, email: p.email, step, sent: done, max: days.length, next: blocked ? null : nextAt, blocked });
    if (!blocked && nextAt !== null && nextAt <= o.now) {
      due.push({ person: p.id, template: `setup-${step}-${done + 1}`, why: app ? `got in ${Math.floor((o.now - req.decided_at) / DAY)} days ago, app not installed` : "app installed, Telegram not linked" });
    }
  }
  return { due, states };
}

// ---------- Groups to write to ----------

export interface Segment { key: string; label: string; ids: string[]; template: string }

export function segments(people: PersonInsight[], attention: Attention[], notKeepingUp: string[] = []): Segment[] {
  const withIssue = (i: Attention["issue"]) => [...new Set(attention.filter((a) => a.issue === i && a.person).map((a) => a.person!))];
  return [
    { key: "no-app", label: "App not installed", ids: withIssue("no-app"), template: "no-app" },
    { key: "offline", label: "Offline over a day", ids: withIssue("offline"), template: "offline" },
    { key: "no-telegram", label: "Telegram not linked", ids: withIssue("no-telegram"), template: "no-telegram" },
    { key: "overdue", label: "Falling behind", ids: withIssue("overdue"), template: "overdue" },
    { key: "not-keeping-up", label: "Not keeping up with the challenge", ids: notKeepingUp, template: "challenge-seat" },
    { key: "interviewing", label: "Interviewing", ids: people.filter((p) => (p.stats?.interviewing ?? 0) > 0).map((p) => p.id), template: "interview" },
    { key: "everyone", label: "Everyone", ids: people.map((p) => p.id), template: "blank" },
  ];
}
