import { TIMEZONE } from "../config.ts";
import { all } from "../db/index.ts";
import type { ActionRow } from "./engine.ts";

/**
 * Your list, counted by what you actually have to do: "20 LinkedIn notes to send", never "20
 * tasks" or "20 things". Home's "Later" block and the Telegram morning summary both read this, so
 * the app and the bot describe the same list in the same words.
 */

export type Category =
  | "interview" | "reply" | "offer" | "submit" | "decide" | "note" | "dm"
  | "follow_app" | "follow_person" | "own_detail" | "own_build" | "own_send" | "own_check" | "own_prep" | "own_other";

/** Plain labels, with the count in front: "27 roles to decide on". */
const LABEL: Record<Category, [one: string, many: string]> = {
  interview: ["interview to prepare for", "interviews to prepare for"],
  reply: ["person waiting for your reply", "people waiting for your reply"],
  offer: ["offer to respond to", "offers to respond to"],
  submit: ["application ready to submit", "applications ready to submit"],
  decide: ["role to decide on: prepare an application, or skip it", "roles to decide on: prepare an application, or skip them"],
  note: ["LinkedIn note to send", "LinkedIn notes to send"],
  dm: ["LinkedIn message to send", "LinkedIn messages to send"],
  follow_app: ["follow-up on an application you sent", "follow-ups on applications you sent"],
  follow_person: ["follow-up with someone you've talked to", "follow-ups with people you've talked to"],
  own_detail: ["application needs a detail only you know", "applications need a detail only you know"],
  own_build: ["demo or sample to build", "demos or samples to build"],
  own_send: ["email or message to send", "emails or messages to send"],
  own_check: ["posting to read through", "postings to read through"],
  own_prep: ["interview to get ready for", "interviews to get ready for"],
  own_other: ["note you left yourself", "notes you left yourself"],
};
/** The order rows appear in: people and dates first, then what moves an application forward. */
const ORDER: Category[] = ["interview", "reply", "offer", "submit", "own_detail", "follow_app", "follow_person", "decide", "note", "dm", "own_send", "own_build", "own_prep", "own_check", "own_other"];

/** The task-list filter each row opens. */
const KIND_LINK: Record<Category, string> = {
  interview: "interview", reply: "reply", offer: "decide", submit: "apply", decide: "decide", note: "send", dm: "send",
  follow_app: "follow", follow_person: "follow", own_detail: "other", own_build: "other", own_send: "other", own_check: "other", own_prep: "other", own_other: "other",
};

/** Your own to-dos (imported notes, added by hand) sorted by the words in them. */
function ownCategory(title: string): Category {
  const t = title.toLowerCase();
  if (/\b(?:fill in|salary|bracket|blank|missing|answer the)\b/.test(t)) return "own_detail";
  if (/\b(?:build|demo|sample|prototype|ship|code)\b/.test(t)) return "own_build";
  if (/\b(?:interview|prepare|practice|rehearse|mock)\b/.test(t)) return "own_prep";
  if (/\b(?:email|send|message|write to|reply|dm|call)\b/.test(t)) return "own_send";
  if (/\b(?:open|check|read|review|look at)\b/.test(t)) return "own_check";
  return "own_other";
}

const IN_FLIGHT = new Set(["applied", "interviewing"]);

export function categoryOf(a: Pick<ActionRow, "kind" | "title">, oppStatus?: string | null): Category {
  switch (a.kind) {
    case "interview": return "interview";
    case "reply": return "reply";
    case "apply": case "deadline": return "submit";
    case "send_note": return "note";
    case "send_dm": return "dm";
    case "decide": return oppStatus === "offer" || /^respond to the offer/i.test(a.title) ? "offer" : "decide";
    case "follow_up": return oppStatus && IN_FLIGHT.has(oppStatus) ? "follow_app" : "follow_person";
    default: return ownCategory(a.title);
  }
}

export interface BreakdownRow {
  category: Category;
  count: number;
  /** "27 roles to decide on: prepare an application, or skip them" */
  text: string;
  /** One fact that helps choose: how late, how many companies, the one item when there's one. */
  detail: string | null;
  href: string;
}

const DAY = 86_400_000;
const days = (iso: string, now: Date) => Math.floor((now.getTime() - new Date(iso).getTime()) / DAY);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const weekday = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", timeZone: TIMEZONE });
const cut = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

/** The facts each row's detail needs, looked up once for the whole list. */
function context(items: ActionRow[]) {
  const oppIds = [...new Set(items.map((a) => a.opportunity_id).filter((x): x is number => !!x))];
  const opps = new Map(oppIds.length ? all<{ id: number; status: string; company: string }>(
    `SELECT id, status, company FROM opportunities WHERE id IN (${oppIds.join(",")})`).map((o) => [o.id, o]) : []);
  const outIds = [...new Set(items.map((a) => a.outreach_id).filter((x): x is number => !!x))];
  const outCompany = new Map(outIds.length ? all<{ id: number; company: string }>(
    `SELECT r.id, coalesce(o.company, '') AS company FROM outreach r LEFT JOIN opportunities o ON o.id = r.opportunity_id WHERE r.id IN (${outIds.join(",")})`)
    .map((r) => [r.id, r.company]) : []);
  return { opps, outCompany };
}

function detailFor(cat: Category, items: ActionRow[], ctx: ReturnType<typeof context>, now: Date, upcoming: boolean): string | null {
  const oldest = items.reduce((m, a) => (a.due_at < m ? a.due_at : m), items[0].due_at);
  const late = items.filter((a) => days(a.due_at, now) >= 14).length;
  switch (cat) {
    case "interview": {
      const events = items.map((a) => a.rule_key.match(/^loop:prep:(.+)$/)?.[1]).filter((x): x is string => !!x);
      const first = events.length ? all<{ start_at: string }>(
        `SELECT start_at FROM meetings WHERE event_id IN (${events.map((_, i) => `$e${i}`).join(",")}) AND start_at > $now ORDER BY start_at LIMIT 1`,
        { ...Object.fromEntries(events.map((e, i) => [`e${i}`, e])), now: now.toISOString() },
      )[0] : undefined;
      return first ? `The first interview is on ${weekday(first.start_at)}.` : null;
    }
    case "reply": {
      const d = days(oldest, now);
      return d >= 1 ? `The longest has waited ${plural(d, "day", "days")}.` : null;
    }
    case "note": case "dm": {
      const companies = new Set(items.map((a) => (a.outreach_id ? ctx.outCompany.get(a.outreach_id) : null) ?? (a.opportunity_id ? ctx.opps.get(a.opportunity_id)?.company : null)).filter(Boolean));
      return companies.size > 1 ? `To people at ${companies.size} companies.` : companies.size === 1 ? `To people at ${[...companies][0]}.` : null;
    }
    case "follow_app": case "follow_person":
      if (upcoming) return null;
      return late ? `${late === items.length ? (late === 1 ? "It is" : "All are") : `${late} are`} 2 or more weeks late.` : null;
    case "decide": {
      const d = days(oldest, now);
      return !upcoming && d >= 2 ? `The oldest has waited ${plural(d, "day", "days")}.` : null;
    }
    default:
      // Your own notes: name the one item, or the first two.
      return items.length <= 2 ? items.map((a) => cut(a.title)).join("; ") : `${cut(items[0].title)}, and ${items.length - 1} more`;
  }
}

/** Rows for a set of to-dos, in the order you'd work through them. Empty rows are left out. */
export function breakdown(items: ActionRow[], now = new Date(), opts: { upcoming?: boolean } = {}): BreakdownRow[] {
  if (!items.length) return [];
  const ctx = context(items);
  const groups = new Map<Category, ActionRow[]>();
  for (const a of items) {
    const cat = categoryOf(a, a.opportunity_id ? ctx.opps.get(a.opportunity_id)?.status : null);
    groups.set(cat, [...(groups.get(cat) ?? []), a]);
  }
  return ORDER.filter((c) => groups.has(c)).map((c) => {
    const list = groups.get(c)!;
    const [one, many] = LABEL[c];
    return {
      category: c, count: list.length, text: plural(list.length, one, many),
      detail: detailFor(c, list, ctx, now, !!opts.upcoming),
      href: `/tasks?kind=${KIND_LINK[c]}${opts.upcoming ? "#coming-up" : ""}`,
    };
  });
}

/** Open to-dos that come due in the next week (not due yet). */
export function upcomingActions(now = new Date(), daysAhead = 7): ActionRow[] {
  return all<ActionRow>(
    `SELECT * FROM actions WHERE status = 'open'
       AND max(due_at, coalesce(snoozed_until, '')) > $now AND max(due_at, coalesce(snoozed_until, '')) <= $until
     ORDER BY due_at`,
    { now: now.toISOString(), until: new Date(now.getTime() + daysAhead * DAY).toISOString() },
  );
}
