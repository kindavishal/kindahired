import { createReadStream, existsSync, statSync } from "node:fs";
import { loadDiscover, openedLabel, type DiscoverResult } from "../pipeline/discover.ts";
import path from "node:path";
import type http from "node:http";
import { loadProfile } from "../config.ts";
import { outreachForOpportunity } from "../db/contacts.ts";
import { all, get, run } from "../db/index.ts";
import { getOpportunity, type Opportunity } from "../db/opportunities.ts";
import { dueActions, reconcileActions, snoozeAction, type ActionRow } from "../loops/engine.ts";
import { listCompanies } from "../pipeline/companies.ts";
import { listSources } from "../pipeline/sources.ts";
import { isPersonKind, posterChip, posterOf, posterText } from "../pipeline/poster.ts";
import { openSuggestions } from "../pipeline/titles-suggest.ts";
import {
  alertChannel, CHANNELS, devices, dismissAlert, forgetDevice, getAlert, plainText, recentAlerts, registerDevice, setAlertChannel,
  type AppAlert, type Channel,
} from "../notify/app-alerts.ts";
import { applicationText, closeCalls, fillIn, handleIncoming, messageHooks } from "../notify/messages.ts";
import { quietHours } from "../notify/telegram.ts";
import { workerStatus } from "../worker/queue.ts";
import { clearOpened, directActions, openedTasks, openTask } from "./actions.ts";
import { appOnline, hasApp, needsApp, waitingFor } from "./app-presence.ts";
import { interviewStats, replyWindow, stageCounts, waitingForReply, weeklyPace } from "./insights.ts";
import { countdown, upcomingInterviews, whenLabel, type Meeting } from "./interviews.ts";
import { rankTasks } from "./rank.ts";
import { searchAll } from "./search.ts";
import { dueLabel } from "./ui.ts";
import type { Term } from "../resume/schema.ts";
import { termsFor, termsSummary } from "../resume/terms.ts";

/**
 * The Android app's API: JSON under /api/mobile/, for the screens in design/android. The gateway
 * only lets a request through with the phone's sign-in token, and marks it so the engine knows it
 * is the app (src/hub/gateway.ts). Buttons reuse the bot's codes: a tap is handled by the same
 * handleIncoming the Telegram bot uses, so every button the bot has works in the app.
 */

type Res = http.ServerResponse;
const clean = (c: string | null | undefined) => (c ?? "").replace(/\s*\(.*\)\s*$/, "");

function json(res: Res, code: number, data: unknown) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 64 * 1024) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return v && typeof v === "object" ? v : {};
}

// ---------- Shapes ----------

/** The kindahired app on the person's computer: it runs the AI, so the phone says when it's missing. */
export function computerState() {
  const w = workerStatus();
  const state = !needsApp() ? "ready" : !hasApp() ? "not_set_up" : appOnline() ? "ready" : "offline";
  return { state, lastSeen: w.lastSeen, queued: w.queued, running: w.claimed, waitingFor: waitingFor() };
}

function taskJson(a: ActionRow, why: string | null, direct: ReturnType<typeof directActions>, opps: Map<number, Pick<Opportunity, "id" | "company" | "role" | "status">>) {
  const due = dueLabel(a.due_at);
  const d = direct.get(a.id);
  const o = a.opportunity_id ? opps.get(a.opportunity_id) : undefined;
  return {
    id: a.id, kind: a.kind, title: a.title, detail: a.detail?.trim().split("\n")[0] ?? null, why,
    due: { text: due.text, tone: due.tone || null }, urgent: !!a.urgent,
    role: o ? { id: o.id, company: clean(o.company), role: o.role, status: o.status } : null,
    outreachId: a.outreach_id,
    action: d ? { label: d.label, url: d.href, external: d.external, copy: d.copy ?? null, note: d.note ?? null, countsOnOpen: !!d.countsOnOpen } : null,
    // The bot's buttons for this task, for a long-press menu and the notification.
    codes: { done: `a:done:${a.id}`, later: `a:snooze:${a.id}`, drop: `a:drop:${a.id}` },
  };
}

function interviewJson(m: Meeting) {
  const o = m.opportunity_id ? getOpportunity(m.opportunity_id) : undefined;
  return {
    id: m.id, title: m.title, startAt: m.start_at, endAt: m.end_at, when: whenLabel(m.start_at), countdown: countdown(m),
    joinUrl: m.join_url, role: o ? { id: o.id, company: clean(o.company), role: o.role } : null,
    soon: new Date(m.start_at).getTime() - Date.now() < 3 * 86_400_000,
  };
}

function home() {
  reconcileActions();
  const due = dueActions();
  const ids = [...new Set(due.map((a) => a.opportunity_id).filter((x): x is number => !!x))];
  const opps = new Map(ids.length ? all<Pick<Opportunity, "id" | "company" | "role" | "status" | "closes_on">>(
    `SELECT id, company, role, status, closes_on FROM opportunities WHERE id IN (${ids.join(",")})`).map((r) => [r.id, r]) : []);
  const ic = interviewStats().level.find((x) => x.label === "Individual roles");
  const opened = openedTasks();
  const fresh = (id: number) => { const at = opened.get(id); return !!at && Date.now() - new Date(at).getTime() < 48 * 3_600_000; };
  const ranked = rankTasks(due, opps, ic);
  const next = upcomingInterviews().find((m) => new Date(m.start_at).getTime() - Date.now() < 14 * 86_400_000);
  const pending = ranked.filter((r) => !fresh(r.a.id) && !(next && r.a.rule_key === `loop:prep:${next.event_id}`));
  const direct = directActions(due);
  const hour = new Date().getHours();
  let name = "";
  try { name = loadProfile().name.split(" ")[0]; } catch { /* no profile yet */ }
  const closing = get<{ n: number }>("SELECT count(*) n FROM opportunities WHERE status IN ('found','decide','ready') AND closes_on BETWEEN date('now') AND date('now', '+14 days')")!.n;
  const noReply = waitingForReply().filter((w) => w.late && !w.reminded).length;
  return {
    greeting: `${hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}${name ? `, ${name}` : ""}`,
    date: new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" }),
    interview: next ? interviewJson(next) : null,
    tasks: pending.slice(0, 5).map((r) => taskJson(r.a, r.why, direct, opps)),
    waiting: ranked.filter((r) => fresh(r.a.id)).map((r) => ({ ...taskJson(r.a, null, direct, opps), openedAt: opened.get(r.a.id) })),
    counts: { due: pending.length, closingSoon: closing, noReply, interviews: upcomingInterviews().length },
    computer: computerState(),
    waitingForComputer: computerWaiting(),
  };
}

/** Work queued for the computer app: applications to prepare and new roles to read. */
function computerWaiting() {
  const packs = all<{ id: number; company: string; role: string }>("SELECT id, company, role FROM opportunities WHERE pack_status IN ('approved','building') ORDER BY updated_at DESC LIMIT 20");
  const reads = get<{ n: number }>("SELECT count(*) n FROM opportunities WHERE pack_status IN ('queued','summarizing')")!.n;
  return { applications: packs.map((p) => ({ id: p.id, company: clean(p.company), role: p.role })), rolesToRead: reads };
}

const ROLE_STAGES: Record<string, string> = {
  new: "status IN ('found','decide') AND (pack_status IS NULL OR pack_status NOT IN ('ready')) AND skip_reason IS NULL",
  ready: "status IN ('found','decide','ready') AND pack_status = 'ready'",
  applied: "status = 'applied'",
  interviewing: "status IN ('interviewing','offer')",
};

function roleRow(o: Opportunity) {
  return {
    id: o.id, company: clean(o.company), role: o.role, status: o.status, fit: o.fit_verdict, closesOn: o.closes_on,
    source: o.source, packStatus: o.pack_status, postingState: o.posting_state, foundAt: o.created_at,
    ...posterJson(o),
    codes: { prepare: `o:build:${o.id}`, skip: `o:drop:${o.id}`, closed: `o:closed:${o.id}` },
  };
}

/**
 * Who posted or sent the role, for Android 0.2.0. Optional: left out for roles with no poster, so
 * older app versions and older roles see the same JSON as before. `fromPeople` sorts people first.
 */
export function posterJson(o: Opportunity): { poster?: { kind: string; contactId: number | null; name: string | null; title: string | null; chip: string | null; fromPeople: boolean } } {
  const p = posterOf(o);
  if (!p) return {};
  return { poster: { kind: p.kind, contactId: p.contactId, name: p.name, title: p.title, chip: posterChip(p), fromPeople: isPersonKind(p.kind) } };
}

function roles(stage: string) {
  const where = ROLE_STAGES[stage] ?? ROLE_STAGES.new;
  const counts = Object.fromEntries(Object.entries(ROLE_STAGES).map(([k, w]) => [k, get<{ n: number }>(`SELECT count(*) n FROM opportunities WHERE ${w}`)!.n]));
  return {
    stage: ROLE_STAGES[stage] ? stage : "new",
    counts,
    roles: all<Opportunity>(`SELECT * FROM opportunities WHERE ${where} ORDER BY created_at DESC LIMIT 100`).map(roleRow),
    closeCalls: closeCalls().map((o) => ({ ...roleRow(o), reason: o.skip_reason, code: `o:read:${o.id}` })),
    lookClosed: get<{ n: number }>("SELECT count(*) n FROM opportunities WHERE posting_state = 'closed' AND status IN ('found','decide','ready')")!.n,
    lookClosedRoles: all<Opportunity>("SELECT * FROM opportunities WHERE posting_state = 'closed' AND status IN ('found','decide','ready') ORDER BY posting_checked_at DESC LIMIT 50")
      .map((o) => ({ ...roleRow(o), reason: o.check_notes })),
  };
}

/**
 * The posting's own terms on a pack (for Android 0.2.0): each with used, missing or not relevant,
 * plus the one summary line. Left out entirely for packs made before terms, so they read as before.
 */
export function packTerms(resumePath: string | null | undefined): { terms?: { items: Term[]; summary: string | null } } {
  const items = termsFor(resumePath);
  return items ? { terms: { items, summary: termsSummary(items) } } : {};
}

/** Form answers as question and answer pairs, for the pack screen and autofill. */
export function answerPairs(text: string | null): { q: string; a: string }[] {
  if (!text) return [];
  const pairs: { q: string; a: string }[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const inline = lines[0].match(/^(?:Q:\s*)?(.+?[?:])\s+(.+)$/);
    if (lines.length === 1 && inline) { pairs.push({ q: inline[1].replace(/:$/, ""), a: inline[2] }); continue; }
    const q = lines[0].replace(/^(?:Q:|\d+[.)])\s*/i, "").replace(/:$/, "");
    const a = lines.slice(1).join("\n").replace(/^A:\s*/i, "");
    if (a) pairs.push({ q, a });
  }
  return pairs;
}

function roleDetail(id: number) {
  const o = getOpportunity(id);
  if (!o) return null;
  const app = applicationText(o);
  const people = outreachForOpportunity(id).map((r) => ({
    outreachId: r.id, contactId: r.contact_id, name: r.name, title: r.title, degree: r.degree, linkedin: r.linkedin_url,
    status: r.status, note: r.connection_note, message: r.full_dm,
    codes: { noteSent: `r:note_sent:${r.id}`, dmSent: `r:dm_sent:${r.id}`, replied: `r:replied:${r.id}`, skip: `r:skipped:${r.id}` },
  }));
  return {
    ...roleRow(o),
    pay: o.pay, applyUrl: o.apply_url, sourceUrl: o.source_url, fitRead: o.fit_read, companyBrief: o.company_brief,
    ...(posterText(posterOf(o)) ? { posterLine: posterText(posterOf(o)) } : {}),
    postingCheckedAt: o.posting_checked_at, appliedOn: o.date_applied,
    pack: o.pack_status === "ready" ? {
      readyAt: o.pack_ready_at, coverNote: o.cover_note, formAnswers: o.form_answers, answers: answerPairs(o.form_answers),
      questions: app.questions, resume: o.resume_path && existsSync(o.resume_path) ? { name: path.basename(o.resume_path), url: `/api/mobile/roles/${o.id}/resume` } : null,
      checkNotes: o.check_notes,
      ...packTerms(o.resume_path),
    } : null,
    people,
    computer: computerState(),
    codes: { ...roleRow(o).codes, applied: `o:applied:${o.id}`, read: `o:read:${o.id}` },
  };
}

function people() {
  const due = dueActions().filter((a) => ["send_note", "send_dm", "follow_up", "reply"].includes(a.kind) && (a.outreach_id || a.thread_id));
  const opps = new Map<number, Pick<Opportunity, "id" | "company" | "role" | "status">>();
  const direct = directActions(due);
  const count = (sql: string) => get<{ n: number }>(sql)!.n;
  return {
    tiles: {
      notesDue: due.filter((a) => a.kind === "send_note" || a.kind === "send_dm").length,
      noReply: count("SELECT count(*) n FROM outreach WHERE status IN ('note_sent','dm_sent') AND replied_at IS NULL"),
      inConversation: count("SELECT count(*) n FROM outreach WHERE status IN ('replied','conversation')"),
      everyone: count("SELECT count(*) n FROM contacts"),
    },
    due: due.slice(0, 20).map((a) => taskJson(a, null, direct, opps)),
    everyone: all<{ id: number; name: string; title: string | null; company: string | null; last: string | null }>(
      `SELECT c.id, c.name, c.title,
         (SELECT o.company FROM outreach r JOIN opportunities o ON o.id = r.opportunity_id WHERE r.contact_id = c.id ORDER BY r.id DESC LIMIT 1) company,
         (SELECT max(coalesce(r.replied_at, r.sent_at, r.created_at)) FROM outreach r WHERE r.contact_id = c.id) last
       FROM contacts c ORDER BY last IS NULL, last DESC LIMIT 200`,
    ).map((c) => ({ ...c, company: c.company ? clean(c.company) : null })),
  };
}

function person(id: number) {
  const c = get<{ id: number; name: string; title: string | null; linkedin_url: string | null; email: string | null; degree: string | null; location: string | null }>(
    "SELECT id, name, title, linkedin_url, email, degree, location FROM contacts WHERE id = $id", { id });
  if (!c) return null;
  const outreach = all<{ id: number; status: string; connection_note: string | null; full_dm: string | null; sent_at: string | null; replied_at: string | null; accepted_at: string | null; opportunity_id: number | null; company: string | null; role: string | null }>(
    `SELECT r.id, r.status, r.connection_note, r.full_dm, r.sent_at, r.replied_at, r.accepted_at, r.opportunity_id, o.company, o.role
     FROM outreach r LEFT JOIN opportunities o ON o.id = r.opportunity_id WHERE r.contact_id = $id ORDER BY r.id DESC`, { id });
  const tasks = all<ActionRow>(
    `SELECT a.* FROM actions a WHERE a.status = 'open' AND (a.outreach_id IN (SELECT id FROM outreach WHERE contact_id = $id)
       OR a.rule_key LIKE 'loop:touch:' || $id OR a.rule_key LIKE 'loop:close:%:' || $id OR a.rule_key LIKE 'loop:reengage:%:' || $id)`, { id });
  const direct = directActions(tasks);
  return {
    ...c,
    outreach: outreach.map((r) => ({ ...r, company: r.company ? clean(r.company) : null,
      codes: { noteSent: `r:note_sent:${r.id}`, dmSent: `r:dm_sent:${r.id}`, replied: `r:replied:${r.id}`, skip: `r:skipped:${r.id}` } })),
    tasks: tasks.map((a) => taskJson(a, null, direct, new Map())),
    stopCode: `p:stop:${id}`,
  };
}

function progress() {
  const s = stageCounts();
  const pace = weeklyPace();
  const w = replyWindow();
  return {
    stages: [
      { key: "new", label: "Not checked by you yet", n: (s.found ?? 0) + (s.decide ?? 0) },
      { key: "ready", label: "Application is ready", n: s.ready ?? 0 },
      { key: "applied", label: "Waiting for a reply", n: s.applied ?? 0 },
      { key: "interviewing", label: "In interviews", n: s.interviewing ?? 0 },
      { key: "offer", label: "Decide on these", n: s.offer ?? 0 },
    ],
    weeks: pace.weeks.map((x) => ({ label: x.current ? "This week" : x.label, n: x.n, current: x.current })),
    replyWindow: { lo: w.lo, hi: w.hi, known: w.known },
    waiting: waitingForReply().map((x) => ({ ...x, state: x.late ? (x.reminded ? "reminder_set" : "follow_up") : "normal" })),
  };
}

function companies() {
  return {
    companies: listCompanies().map((c) => ({
      id: c.id, name: c.name, status: c.status, needsCheck: !!c.needs_check, careersUrl: c.careers_url, openCount: c.open_count, lastScannedAt: c.last_scanned_at,
      codes: { scan: `c:scan:${c.id}`, pause: `c:pause:${c.id}`, resume: `c:resume:${c.id}`, remove: `c:remove:${c.id}` },
    })),
    pages: listSources().map((s) => ({
      id: s.id, label: s.label, url: s.url, status: s.status, intervalHours: s.interval_hours, lastScannedAt: s.last_scanned_at, lastError: s.last_error,
      codes: { scan: `s:scan:${s.id}`, pause: `s:pause:${s.id}`, resume: `s:resume:${s.id}`, remove: `s:remove:${s.id}` },
    })),
  };
}

function alertJson(a: AppAlert) {
  return {
    id: a.id, text: plainText(a.text), html: a.text, buttons: a.buttons ? JSON.parse(a.buttons) : [], silent: !!a.silent, ask: a.ask,
    // Answers to a question go back with this as replyTo, as a Telegram reply would.
    messageId: a.tg_message_id ?? -a.id,
    file: a.file_path ? { name: path.basename(a.file_path), url: `/api/mobile/alerts/${a.id}/file` } : null,
    createdAt: a.created_at, updatedAt: a.updated_at,
  };
}

/** The pack for a job form open in the phone's browser, matched by the form's address. */
export function autofillFor(rawUrl: string) {
  let host = "";
  try { host = new URL(rawUrl).hostname.replace(/^www\./, ""); } catch { return null; }
  if (!host) return null;
  const candidates = all<Opportunity>(
    "SELECT * FROM opportunities WHERE pack_status = 'ready' AND status IN ('found','decide','ready','applied') ORDER BY pack_ready_at DESC LIMIT 200");
  const hostOf = (u: string | null) => { try { return u ? new URL(u).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };
  const o = candidates.find((x) => hostOf(x.apply_url) === host && rawUrl.startsWith(String(x.apply_url).replace(/[?#].*$/, "")))
    ?? candidates.find((x) => hostOf(x.apply_url) === host)
    ?? candidates.find((x) => hostOf(x.source_url) === host);
  if (!o) return null;
  let p: ReturnType<typeof loadProfile> | null = null;
  try { p = loadProfile(); } catch { /* no profile */ }
  const link = (re: RegExp) => p?.links.find((l) => re.test(l.label) || re.test(l.url))?.url ?? null;
  return {
    roleId: o.id, company: clean(o.company), role: o.role,
    fields: p ? {
      name: p.name, firstName: p.name.split(" ")[0], lastName: p.name.split(" ").slice(1).join(" "), email: p.email, phone: p.phone,
      location: p.location, linkedin: link(/linkedin/i), github: link(/github/i), portfolio: p.portfolio || link(/portfolio|site|web/i),
    } : null,
    coverNote: o.cover_note,
    answers: answerPairs(o.form_answers),
    questions: applicationText(o).questions,
    resume: o.resume_path && existsSync(o.resume_path) ? { name: path.basename(o.resume_path), url: `/api/mobile/roles/${o.id}/resume` } : null,
  };
}

function sendFile(res: Res, file: string | null | undefined) {
  if (!file || !existsSync(file)) return json(res, 404, { error: "not_found" });
  res.writeHead(200, {
    "content-type": file.endsWith(".pdf") ? "application/pdf" : "application/octet-stream",
    "content-length": statSync(file).size, "content-disposition": `inline; filename="${path.basename(file).replace(/"/g, "")}"`, "cache-control": "no-store",
  });
  createReadStream(file).pipe(res);
}

// ---------- Discover ----------

/**
 * Companies on the hub's shared list hiring for my roles (for Android 0.2.0). Each company's
 * `watch` is the act code for its Watch button (POST /act {code}); null when already watched.
 * `state` is "ok", "local" (no hub), "no-roles" or "error", with a short `message` for the last three.
 */
export function discoverJson(d: DiscoverResult) {
  if (d.state !== "ok") {
    const message = d.state === "local" ? "Discover needs the kindahired hub." : d.state === "no-roles" ? "Add the roles you're after to your profile first." : d.message;
    return { state: d.state, message, companies: [] };
  }
  return {
    state: d.state, checkedAt: d.checkedAt, roles: d.roles,
    companies: d.companies.map((c) => ({
      company: c.company, board: c.board.label, boardUrl: c.board.url, total: c.total, watching: c.watching,
      watch: c.watching ? null : `c:watch:${c.key}`,
      roles: c.roles.map((r) => ({ title: r.title, url: r.url, location: r.location, remote: r.remote, openedAt: r.openedAt, opened: openedLabel(r.daysOpen) || null })),
    })),
  };
}

/**
 * More titles: what the person is going for and related titles to add. Every field is new and
 * optional for the app; Add / Not for me are the bot's codes, sent to POST /act.
 */
export function titles() {
  let targets: string[] = [];
  let keywords: string[] = [];
  try { const p = loadProfile(); targets = p.targets; keywords = p.keywords ?? []; } catch { /* no profile yet */ }
  return {
    targets, keywords,
    suggestions: openSuggestions().map((s) => ({
      id: s.id, title: s.title, reason: s.reason, createdAt: s.created_at,
      codes: { add: `t:add:${s.id}`, dismiss: `t:no:${s.id}` },
    })),
  };
}

// ---------- Routes ----------

/** Handles /api/mobile/*. Returns false for any other path. */
export async function mobileApiRoute(req: http.IncomingMessage, res: Res, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith("/api/mobile/")) return false;
  const p = url.pathname.slice("/api/mobile".length);
  const method = req.method ?? "GET";
  const num = (re: RegExp) => { const m = p.match(re); return m ? Number(m[1]) : null; };
  try {
    if (method === "GET") {
      if (p === "/home") return json(res, 200, home()), true;
      if (p === "/computer") return json(res, 200, computerState()), true;
      if (p === "/roles") return json(res, 200, roles(url.searchParams.get("stage") ?? "new")), true;
      let id = num(/^\/roles\/(\d+)$/);
      if (id) { const r = roleDetail(id); return json(res, r ? 200 : 404, r ?? { error: "not_found" }), true; }
      id = num(/^\/roles\/(\d+)\/resume$/);
      if (id) return sendFile(res, getOpportunity(id)?.resume_path), true;
      if (p === "/people") return json(res, 200, people()), true;
      id = num(/^\/people\/(\d+)$/);
      if (id) { const r = person(id); return json(res, r ? 200 : 404, r ?? { error: "not_found" }), true; }
      if (p === "/progress") return json(res, 200, progress()), true;
      if (p === "/companies") return json(res, 200, companies()), true;
      if (p === "/discover") return json(res, 200, discoverJson(await loadDiscover())), true;
      if (p === "/titles") return json(res, 200, titles()), true;
      if (p === "/interviews") return json(res, 200, { interviews: upcomingInterviews().map(interviewJson) }), true;
      if (p === "/search") return json(res, 200, { hits: searchAll(url.searchParams.get("q") ?? "").slice(0, 40) }), true;
      if (p === "/alerts") return json(res, 200, { alerts: recentAlerts(Number(url.searchParams.get("since") ?? 0) || 0).map(alertJson) }), true;
      id = num(/^\/alerts\/(\d+)$/);
      if (id) { const a = getAlert(id); return json(res, a ? 200 : 404, a ? alertJson(a) : { error: "not_found" }), true; }
      id = num(/^\/alerts\/(\d+)\/file$/);
      if (id) return sendFile(res, getAlert(id)?.file_path), true;
      if (p === "/settings") return json(res, 200, { channel: alertChannel(), channels: CHANNELS, quietNow: quietHours(), devices: devices().length, computer: computerState() }), true;
      if (p === "/autofill") { const r = autofillFor(url.searchParams.get("url") ?? ""); return json(res, r ? 200 : 404, r ?? { error: "no_match" }), true; }
      return json(res, 404, { error: "not_found" }), true;
    }
    if (method !== "POST" && method !== "DELETE") return json(res, 405, { error: "method" }), true;
    const body = await readJson(req);
    const hooks = messageHooks();
    // A button the bot would show: the same code, the same handler.
    if (p === "/act") {
      const code = String(body.code ?? "");
      if (!/^[a-z]:\w+:[\w:-]+$/.test(code) || !hooks) return json(res, 400, { error: "bad_code" }), true;
      const messageId = Number(body.messageId) || undefined;
      const reply = await handleIncoming({ kind: "button", text: code, chatId: "app", messageId }, hooks);
      return json(res, 200, { ok: true, message: reply ?? "Done" }), true;
    }
    // Typed text, as in the chat: a link to add, a command, or answers to an application's questions.
    if (p === "/say") {
      const text = String(body.text ?? "").trim().slice(0, 4000);
      if (!text || !hooks) return json(res, 400, { error: "empty" }), true;
      const replyTo = Number(body.replyTo) || undefined;
      void handleIncoming({ kind: "text", text, chatId: "app", replyTo }, hooks).catch(() => {});
      return json(res, 202, { ok: true, message: "Got it. The answer arrives as an alert." }), true;
    }
    let id = num(/^\/tasks\/(\d+)\/opened$/);
    if (id) return json(res, 200, { ok: true, ...openTask(id) }), true;
    id = num(/^\/tasks\/(\d+)\/unopen$/);
    if (id) { clearOpened(id); return json(res, 200, { ok: true, message: "Back on your list." }), true; }
    id = num(/^\/tasks\/(\d+)\/snooze$/);
    if (id) {
      const hours = Math.min(Math.max(Number(body.hours) || 24, 1), 24 * 14);
      snoozeAction(id, hours);
      reconcileActions();
      return json(res, 200, { ok: true, message: hours <= 24 ? "We will remind you tomorrow." : `We will remind you on ${new Date(Date.now() + hours * 3_600_000).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}.` }), true;
    }
    id = num(/^\/tasks\/(\d+)\/undo$/);
    if (id) {
      run("UPDATE actions SET status = 'open', done_at = NULL, snoozed_until = NULL WHERE id = $id AND status IN ('done','dropped','open')", { id });
      return json(res, 200, { ok: true, message: "Back on your list." }), true;
    }
    id = num(/^\/roles\/(\d+)\/answers$/);
    if (id) {
      const answers = Array.isArray(body.answers) ? body.answers.map((a) => String(a).trim()).filter(Boolean) : [];
      if (!answers.length) return json(res, 400, { error: "empty" }), true;
      await fillIn(id, answers.join("\n"));
      return json(res, 200, { ok: true, message: "Saved. They're in your application." }), true;
    }
    id = num(/^\/alerts\/(\d+)\/dismiss$/);
    if (id) { dismissAlert(id); return json(res, 200, { ok: true }), true; }
    if (p === "/device") {
      const token = String(body.token ?? "");
      if (method === "DELETE") { forgetDevice(token); return json(res, 200, { ok: true }), true; }
      try { registerDevice(token, body.name ? String(body.name) : null); } catch { return json(res, 400, { error: "bad_token" }), true; }
      return json(res, 200, { ok: true, channel: alertChannel() }), true;
    }
    if (p === "/settings") {
      const c = String(body.channel ?? "") as Channel;
      if (!CHANNELS.includes(c)) return json(res, 400, { error: "bad_channel" }), true;
      setAlertChannel(c);
      return json(res, 200, { ok: true, channel: c }), true;
    }
    return json(res, 404, { error: "not_found" }), true;
  } catch (err) {
    console.error("mobile api:", err);
    if (!res.headersSent) json(res, 500, { error: "server" });
    return true;
  }
}
