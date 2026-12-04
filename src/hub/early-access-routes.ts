import { timingSafeEqual } from "node:crypto";
import type http from "node:http";
import { ADMIN_VIEWS, adminInsights, adminPage, adminSearchJson, searchContext, type PersonRow } from "./admin-page.ts";
import { aiAvailable, askAi } from "./admin-ask.ts";
import { answerHtml, looksLikeQuestion } from "./admin-search.ts";
import type { NoteKey } from "./admin-today.ts";
import { initSnoozes, listSnoozes, markHandled, snooze, snoozeUntil, unsnooze } from "./admin-snooze.ts";
import { addRequest, cleanRole, validateAdminAdd, getRequest, listRequests, recordDecision, requestByEmail, waitlistCount, setTelegramMessage, validateRequest, type AccessRequest } from "./early-access.ts";
import { hubCapacity, seatsLeft } from "./capacity.ts";
import { rolesService } from "./board-index.ts";
import { peekService } from "./peek.ts";
import { loadPeople, type Person } from "./people.ts";
import { provision, type ProvisionDeps, type Step } from "./provision.ts";
import { adminReplyTo, declinedMail, links, noteMail, stopUrl } from "./emails.ts";
import { allSent, initMessages, lastSent, logMessage, messagesFor, noteOf, recentDuplicate, saveNote, type Channel } from "./admin-messages.ts";
import { NUDGE_RULES, fill, setupNudges, templateOf, varsFor, type ActivityVars } from "./admin-nudges.ts";
import { activityNudges, activityRows } from "./admin-activity.ts";
import { initSettings, readSettings, writeSetting } from "./admin-settings.ts";
import { BULK_MAX } from "./admin-bulk.ts";
import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { smtpSender, type SendMail } from "./mail.ts";
import type { EngineStats } from "../worker/stats.ts";

/**
 * The router's early-access and admin routes:
 *   POST /early-access                     the landing page's form (public; CORS for the landing page)
 *   GET  /early-access/peek?q=…            the landing page's search: a quick look at a company or job link (public)
 *   GET  /early-access/roles?role=…        open roles like that one from the shared list, and when each opened (public)
 *   GET  /early-access/stats               seats left and the waitlist size, for the landing page (public)
 *   GET  /early-access/status              where a signed-in email's request stands (gateway only)
 *   POST /early-access/verified            a request from someone signed in (gateway only)
 *   GET  /admin                            the operator's page (only through the gateway, after sign-in)
 *   GET  /admin/insights.json              the same numbers as JSON, for scripts and trackers
 *   POST /admin/requests/<id>/approve      approve (or retry what failed)
 *   POST /admin/requests/<id>/decline      decline, and email them that we'll write when there's room
 *   POST /admin/people/add                 add someone yourself: email, linkedin?, role? (approved straight away)
 *   GET  /admin/people, /access, /insights the other views (/admin itself is Today, the queue)
 *   POST /admin/today/snooze               set a Today item aside: for=1d|3d|7d, done (handled), undo
 *   GET  /admin/people/<id>                one person's page
 *   POST /admin/people/<id>/message        write to them: channel=email|telegram, subject, body (logged)
 *   POST /admin/people/<id>/note           the operator's private note on them
 *   GET  /admin/messages                   setup nudges due, groups to write to, everything sent
 *   GET  /admin/messages/new?nudges=1 | segment=<key> | ids=<id>&ids=…[&note=<template>]   write to several
 *   POST /admin/messages/send              send it: one email each, filled in, with a stop link
 *   GET  /admin/activity                   everyone's daily applying: on track, slipping, gone quiet
 *   POST /admin/settings                   pause or resume automatic nudges
 *   GET  /admin/search?q=…, /search.json   find a person, page or action, or ask a question (the ⌘K dialog)
 *   GET  /admin/ask.json?q=…               a free model's answer to what search couldn't answer (admin-ask.ts)
 * and the Approve / Decline buttons on the Telegram message each request sends the operator.
 */

export interface EarlyAccessContext {
  db: DatabaseSync;
  dir: string;
  log: (msg: string) => void;
  telegramJson: (method: string, body: Record<string, unknown>) => Promise<Response>;
  deps: ProvisionDeps;
  env?: NodeJS.ProcessEnv;
  /** Asks an engine for its worker status; null when it doesn't answer. Tests replace it. */
  engineStatus?: (p: Person) => Promise<PersonRow["app"]>;
  /** How emails go out. Defaults to SMTP from hub.env; tests replace it. */
  sendMail?: SendMail;
  /** Emails that stopped kindahired's emails (the gateway's list). Tests replace it. */
  stopped?: () => Set<string>;
  /** How the admin search's AI answers reach the free models. Tests replace it. */
  aiFetch?: typeof fetch;
  /** The wait between emails in a group send. Tests replace it. */
  pause?: () => Promise<void>;
  /** Asks an engine for its counts (see worker/stats.ts); null when it doesn't answer. Tests replace it. */
  engineStats?: (p: Person) => Promise<EngineStats | null>;
}

const sameSecret = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function readSmallBody(req: http.IncomingMessage, limit = 4096): Promise<string | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) return null;
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function earlyAccess(ctx: EarlyAccessContext) {
  const env = ctx.env ?? process.env;
  const admins = () => (env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const isAdmin = (email: string) => admins().includes(email.trim().toLowerCase());
  const adminChats = () => loadPeople(ctx.dir).filter((p) => isAdmin(p.email) && p.chatId !== null).map((p) => p.chatId!);
  const origins = () => (env.LANDING_ORIGIN ?? "https://kindahired.kindavishal.dev").split(",").map((o) => o.trim()).filter(Boolean);
  const approving = new Set<number>();
  const seats = () => seatsLeft(hubCapacity(env), loadPeople(ctx.dir).length);
  initSnoozes(ctx.db);
  initMessages(ctx.db);
  initSettings(ctx.db);

  // The gateway keeps who stopped our emails; read it without changing anything there.
  const stopped = ctx.stopped ?? (() => {
    const file = path.join(ctx.dir, "gateway.db");
    if (!existsSync(file)) return new Set<string>();
    try {
      const db = new DatabaseSync(file, { readOnly: true });
      try { return new Set((db.prepare("SELECT email FROM update_stops").all() as { email: string }[]).map((r) => r.email.toLowerCase())); } finally { db.close(); }
    } catch { return new Set<string>(); }
  });

  /**
   * Sends the setup and activity nudges that are due, on its own. The router runs it every 10
   * minutes; it only sends between 10:00 and 19:00 India time and while the operator hasn't paused
   * it, at most 25 a run, and doesn't retry a nudge that failed in the last day.
   */
  async function runAutomation(now = Date.now()): Promise<string[]> {
    const settings = readSettings(ctx.db);
    if (!settings.autoNudges) return ["paused"];
    const hourIst = new Date(now + 5.5 * 3_600_000).getUTCHours();
    if (hourIst < 10 || hourIst >= 19) return ["outside sending hours"];
    const requests = listRequests(ctx.db, 1000);
    const ins = adminInsights({ requests, people: await peopleRows(), now });
    const sent = allSent(ctx.db), stops = stopped();
    const rows = activityRows({ people: ins.people, requests, now });
    const due = [
      ...setupNudges({ people: ins.people, requests, sent, stopped: stops, now }).due,
      ...activityNudges({ rows, people: ins.people, sent, stopped: stops, now, quietDays: NUDGE_RULES.quietDays }),
    ];
    const everyone = loadPeople(ctx.dir), l = links(env), secret = env.HUB_GATEWAY_SECRET ?? "";
    const out: string[] = [];
    for (const d of due.slice(0, 25)) {
      const p = everyone.find((x) => x.id === d.person), pi = ins.people.find((x) => x.id === d.person), t = templateOf(d.template);
      if (!p || !pi || !t) continue;
      if (sent.some((m) => m.person === d.person && m.template === d.template && !m.ok && now - m.sent_at < 24 * 3_600_000)) continue;
      const r = rows.find((x) => x.person === d.person);
      const req = requests.find((x) => x.person === d.person) ?? requests.find((x) => x.status === "approved" && x.email.toLowerCase() === p.email.toLowerCase()) ?? null;
      const vars = varsFor(pi, req, l, now, env, { met: r?.met, of: r?.of || 7, streak: r?.streak });
      const msg = { person: d.person, channel: "email" as const, subject: fill(t.subject, vars), body: fill(t.body, vars) };
      let error: string | null = null;
      try {
        await (ctx.sendMail ?? smtpSender(env))(noteMail(p.email, msg.subject, msg.body, { replyTo: adminReplyTo(env), stop: secret ? stopUrl(l, secret, p.email) : undefined }));
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      logMessage(ctx.db, { ...msg, sent_at: now, ok: error ? 0 : 1, error, template: d.template, auto: 1 });
      out.push(`${d.template} to ${d.person}: ${error ? `failed (${error})` : "sent"}`);
      await (ctx.pause ?? (() => new Promise((res) => setTimeout(res, 1500))))();
    }
    if (out.length) ctx.log(`admin nudges: ${out.join("; ")}`);
    return out;
  }

  /** Writes to several people at once: each gets their own email, filled in for them, with a stop link. */
  async function sendToGroup(form: URLSearchParams): Promise<string> {
    const everyone = loadPeople(ctx.dir);
    const requests = listRequests(ctx.db, 1000);
    const stops = stopped();
    const people = await peopleRows();
    const ins = adminInsights({ requests, people, now: Date.now() });
    const settings = readSettings(ctx.db);
    const ch = new Map(activityRows({ people: ins.people, requests, now: Date.now() }).map((r) => [r.person, r]));
    const chVars = (id: string): ActivityVars => ({ met: ch.get(id)?.met, of: ch.get(id)?.of || 7, streak: ch.get(id)?.streak });
    const l = links(env), secret = env.HUB_GATEWAY_SECRET ?? "";
    let sent = 0, failed = 0, skipped = 0, count = 0;
    const groups = Math.min(10, Number(form.get("groups")) || 0);
    for (let i = 0; i < groups; i++) {
      const template = /^[a-z0-9-]{1,30}$/.test(form.get(`template_${i}`) ?? "") ? form.get(`template_${i}`) : null;
      const subject = (form.get(`subject_${i}`) ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 150);
      const body = (form.get(`body_${i}`) ?? "").replace(/\r\n/g, "\n").trim().slice(0, 4000);
      if (!subject || !body) continue;
      for (const id of new Set(form.getAll(`to_${i}`))) {
        const p = everyone.find((x) => x.id === id), pi = ins.people.find((x) => x.id === id);
        if (!p || !pi) continue;
        if (++count > BULK_MAX) { skipped++; continue; }
        if (stops.has(p.email.toLowerCase())) { skipped++; continue; }
        const req = requests.find((r) => r.person === id) ?? requests.find((r) => r.status === "approved" && r.email.toLowerCase() === p.email.toLowerCase()) ?? null;
        const vars = varsFor(pi, req, l, Date.now(), env, chVars(id));
        const msg = { person: id, channel: "email" as const, subject: fill(subject, vars), body: fill(body, vars) };
        if (recentDuplicate(ctx.db, msg)) { skipped++; continue; }
        let error: string | null = null;
        try {
          await (ctx.sendMail ?? smtpSender(env))(noteMail(p.email, msg.subject, msg.body, { replyTo: adminReplyTo(env), stop: secret ? stopUrl(l, secret, p.email) : undefined }));
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
          ctx.log(`admin: couldn't email ${id}: ${error}`);
        }
        logMessage(ctx.db, { ...msg, sent_at: Date.now(), ok: error ? 0 : 1, error, template });
        if (error) failed++; else sent++;
        await (ctx.pause ?? (() => new Promise((r) => setTimeout(r, 700))))();
      }
    }
    if (!sent && !failed) return skipped ? `Nothing sent: everyone ticked was skipped (stopped emails, or just written to).` : "Nobody was ticked, so nothing was sent.";
    return `Sent ${sent} ${sent === 1 ? "email" : "emails"}.${failed ? ` ${failed} didn't go out; see Sent below.` : ""}${skipped ? ` Skipped ${skipped} (stopped emails or just written to).` : ""}`;
  }

  /** Writes to one person from their admin page, by email or Telegram, and logs it either way. */
  async function sendToPerson(id: string, form: URLSearchParams): Promise<string> {
    const p = loadPeople(ctx.dir).find((x) => x.id === id);
    if (!p) return "Nobody on the hub has that id.";
    const channel: Channel = form.get("channel") === "telegram" ? "telegram" : "email";
    const body = (form.get("body") ?? "").replace(/\r\n/g, "\n").trim().slice(0, 4000);
    const subject = (form.get("subject") ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 150);
    const template = /^[a-z-]{1,20}$/.test(form.get("template") ?? "") ? form.get("template") : null;
    if (!body || body === "Hi,") return "Write a message first.";
    if (channel === "email" && !subject) return "Add a subject for the email.";
    if (channel === "telegram" && p.chatId === null) return `${p.email} hasn't linked Telegram. Send it by email instead.`;
    const msg = { person: id, channel, subject: channel === "email" ? subject : "", body };
    if (recentDuplicate(ctx.db, msg)) return "You sent this exact message a few minutes ago, so it wasn't sent again.";
    let error: string | null = null;
    try {
      if (channel === "email") await (ctx.sendMail ?? smtpSender(env))(noteMail(p.email, subject, body, { replyTo: adminReplyTo(env) }));
      else {
        const res = await ctx.telegramJson("sendMessage", { chat_id: p.chatId, text: body, disable_web_page_preview: true });
        const out = (await res.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
        if (!out?.ok) throw new Error(out?.description ?? `Telegram said ${res.status}`);
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      ctx.log(`admin: couldn't send ${channel} to ${id}: ${error}`);
    }
    logMessage(ctx.db, { ...msg, sent_at: Date.now(), ok: error ? 0 : 1, error, template });
    return error ? `It didn't go out: ${error}` : channel === "email" ? `Emailed ${p.email}.` : `Sent on Telegram to ${p.email}.`;
  }

  const askEngine = async <T>(p: Person, route: string): Promise<T | null> => {
    try {
      const res = await fetch(`http://127.0.0.1:${p.port}/worker/${route}`, {
        headers: { authorization: `Bearer ${p.workerToken}`, "x-kindahired-gateway": env.HUB_GATEWAY_SECRET ?? "" },
        signal: AbortSignal.timeout(2_000),
      });
      return res.ok ? ((await res.json()) as T) : null;
    } catch {
      return null;
    }
  };
  const engineStatus = ctx.engineStatus ?? (async (p: Person) => {
    const s = await askEngine<{ lastSeen?: string | null; queued?: number }>(p, "status");
    return s ? { lastSeen: s.lastSeen ?? null, queued: s.queued ?? 0 } : null;
  });
  // An engine from before /worker/stats answers 404, which shows as "no counts".
  const engineStats = ctx.engineStats ?? ((p: Person) => askEngine<EngineStats>(p, "stats"));
  const peopleRows = () => Promise.all(loadPeople(ctx.dir).map(async (p): Promise<PersonRow> => {
    const [app, stats] = await Promise.all([engineStatus(p), engineStats(p)]);
    return { id: p.id, email: p.email, telegram: p.chatId !== null, telegram24h: telegram24h(p.id), app, stats };
  }));
  const telegram24h = (id: string) =>
    Number((ctx.db.prepare("SELECT count(*) AS n FROM updates WHERE person = ? AND created_at > ?").get(id, Date.now() - 86_400_000) as { n: number }).n);

  // ---------- Telegram ----------

  const requestText = (r: AccessRequest, outcome = "") =>
    `<b>Early access request</b>\n${esc(r.email)}${r.verified ? " (email confirmed)" : ""}\n${esc(r.linkedin)}${r.role ? `\nLooking for: ${esc(r.role)}` : ""}${outcome ? `\n\n${outcome}` : ""}`;
  const stepsText = (steps: Step[]) => steps.map((s) => `${s.ok ? "✓" : "✕"} ${esc(s.name)}: ${esc(s.detail)}`).join("\n");

  async function notify(r: AccessRequest) {
    for (const chat of adminChats()) {
      try {
        const res = await ctx.telegramJson("sendMessage", {
          chat_id: chat, text: requestText(r), parse_mode: "HTML", disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [[{ text: "Approve", callback_data: `ea:approve:${r.id}` }, { text: "Decline", callback_data: `ea:decline:${r.id}` }]] },
        });
        const body = (await res.json().catch(() => null)) as { result?: { message_id?: number } } | null;
        if (body?.result?.message_id) setTelegramMessage(ctx.db, r.id, body.result.message_id);
      } catch (err) {
        ctx.log(`early access: couldn't tell chat ${chat}: ${err}`);
      }
    }
  }

  async function updateMessage(r: AccessRequest, outcome: string) {
    if (!r.telegram_message) return;
    for (const chat of adminChats()) {
      await ctx.telegramJson("editMessageText", {
        chat_id: chat, message_id: r.telegram_message, text: requestText(r, outcome), parse_mode: "HTML", disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [] },
      }).catch(() => undefined);
    }
  }

  // ---------- Decisions ----------

  async function decide(id: number, verb: "approve" | "decline"): Promise<string> {
    const r = getRequest(ctx.db, id);
    if (!r) return "That request isn't there any more.";
    if (verb === "decline") {
      if (r.status === "approved") return `${r.email} is already approved.`;
      if (r.status === "declined") return `${r.email} is already declined.`;
      recordDecision(ctx.db, id, { status: "declined" });
      // They hear back either way. Letting them in later (Waiting for room on /admin) sends the invite.
      let emailed = "";
      try {
        await (ctx.sendMail ?? smtpSender(env))(declinedMail(r.email, links(env)));
        emailed = " They got the email.";
      } catch (err) {
        ctx.log(`early access: couldn't email ${r.email} about the decline: ${err instanceof Error ? err.message : err}`);
        emailed = " The email didn't go out, so they haven't heard.";
      }
      await updateMessage(r, `Declined.${emailed}`);
      return `Declined ${r.email}.${emailed}`;
    }
    if (approving.has(id)) return `Already approving ${r.email}.`;
    approving.add(id);
    try {
      let previous: Step[] = [];
      try { previous = r.steps ? (JSON.parse(r.steps) as Step[]) : []; } catch { /* start over */ }
      const { person, steps } = await provision(r, ctx.deps, previous);
      recordDecision(ctx.db, id, { status: "approved", person, steps });
      const allOk = steps.every((s) => s.ok);
      ctx.log(`early access: approved ${r.email} as ${person}${allOk ? "" : " (some steps failed)"}`);
      await updateMessage(r, `${allOk ? "Approved." : "Approved, but some steps failed. Retry them from /admin."}\n${stepsText(steps)}`);
      const verb = r.status === "declined" ? "Let in" : "Approved";
      return allOk ? `${verb} ${r.email}. They have an account, can sign in, and got the invite.` : `Approved ${r.email}, but some steps failed: ${steps.filter((s) => !s.ok).map((s) => `${s.name} (${s.detail})`).join("; ")}`;
    } finally {
      approving.delete(id);
    }
  }

  /**
   * The operator adds someone by hand: it's recorded as a request they approved, so it gets the
   * same account, engine and invite as any approval, shows under Access, and a failed step can be retried.
   */
  async function addByAdmin(form: URLSearchParams, by: string): Promise<string> {
    const v = validateAdminAdd(form.get("email"), form.get("linkedin"), form.get("role"));
    if ("error" in v) return v.error;
    const existing = loadPeople(ctx.dir).find((p) => p.email.toLowerCase() === v.email);
    if (existing) return `${v.email} already has an account (${existing.id}).`;
    const added = addRequest(ctx.db, { ...v, ip: "admin", verified: true, byAdmin: true });
    if ("error" in added) return "Couldn't add them. Try again.";
    if (added.request.status === "approved") return `${v.email} was approved already. Retry their failed steps under Access.`;
    ctx.log(`early access: ${by} added ${v.email} by hand`);
    return decide(added.request.id, "approve");
  }

  /** An Approve / Decline tap from an operator's chat. Returns false for any other update. */
  async function onCallback(u: { callback_query?: { id?: string; data?: string; message?: { chat?: { id: number } } } }): Promise<boolean> {
    const q = u.callback_query;
    const m = q?.data?.match(/^ea:(approve|decline):(\d+)$/);
    if (!q || !m) return false;
    const chat = q.message?.chat?.id;
    const from = loadPeople(ctx.dir).find((p) => p.chatId !== null && String(p.chatId) === String(chat));
    if (!from || !isAdmin(from.email)) return false;
    await ctx.telegramJson("answerCallbackQuery", { callback_query_id: q.id, text: m[1] === "approve" ? "Approving…" : "Declining…" }).catch(() => undefined);
    const result = await decide(Number(m[2]), m[1] as "approve" | "decline");
    ctx.log(`early access: ${result}`);
    return true;
  }

  // ---------- HTTP ----------

  /** POST /early-access from the landing page. */
  async function publicRoute(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const origin = String(req.headers.origin ?? "");
    const cors: Record<string, string> = origins().includes(origin)
      ? { "access-control-allow-origin": origin, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", vary: "origin" }
      : {};
    const reply = (status: number, body: object) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...cors });
      res.end(JSON.stringify(body));
    };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return void res.end(); }
    if (req.method !== "POST") return reply(405, { ok: false });
    const raw = await readSmallBody(req);
    if (raw === null) return reply(413, { ok: false, error: "That's too long." });
    let fields: Record<string, unknown> = {};
    try {
      fields = String(req.headers["content-type"] ?? "").includes("json") ? (JSON.parse(raw) as Record<string, unknown>) : Object.fromEntries(new URLSearchParams(raw));
    } catch {
      return reply(400, { ok: false, error: "Something went wrong. Try again." });
    }
    // A field people never see: only bots fill it in. They get the same answer as everyone else.
    if (String(fields.website ?? "").trim()) return reply(200, { ok: true });
    const v = validateRequest(fields.email, fields.linkedin);
    if ("error" in v) return reply(400, { ok: false, error: v.error });
    const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
    const added = addRequest(ctx.db, { ...v, ip, role: cleanRole(fields.role) });
    if ("error" in added) return reply(429, { ok: false, error: "Too many requests from here. Try again in an hour." });
    if (added.created) {
      ctx.log(`early access: request from ${v.email}`);
      void notify(added.request);
    }
    reply(200, { ok: true });
  }

  /** GET /early-access/peek?q=: what the landing page's search shows. Job boards' public data only. */
  const peeker = peekService();
  async function peekRoute(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET" };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return void res.end(); }
    if (req.method !== "GET") { res.writeHead(405, cors); return void res.end(); }
    const ip = String(req.headers["cf-connecting-ip"] ?? req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
    const answer = await peeker.ask(url.searchParams.get("q") ?? "", ip);
    if (answer === "slow down") {
      res.writeHead(429, { "content-type": "application/json", ...cors });
      return void res.end(JSON.stringify({ error: "That's a lot of searches. Try again in a minute." }));
    }
    res.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=300", ...cors });
    res.end(JSON.stringify(answer));
  }

  /** GET /early-access/roles?role=: open roles from the shared list (board-index.ts) that match a role. */
  const roleFinder = rolesService(ctx.db);
  function rolesRoute(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET" };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return void res.end(); }
    if (req.method !== "GET") { res.writeHead(405, cors); return void res.end(); }
    const ip = String(req.headers["cf-connecting-ip"] ?? req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
    const answer = roleFinder.ask(url.searchParams.get("role") ?? "", ip);
    const json = (status: number, body: object, cache = "no-store") => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": cache, ...cors });
      res.end(JSON.stringify(body));
    };
    if (answer === "bad role") return json(400, { error: "Type the role you're after, like Developer Advocate." });
    if (answer === "slow down") return json(429, { error: "That's a lot of searches. Try again in a minute." });
    json(200, answer, "public, max-age=300");
  }

  /** GET /early-access/stats: two counts, nothing about anyone. Cached briefly, readable from any page. */
  function statsRoute(req: http.IncomingMessage, res: http.ServerResponse): void {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET" };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return void res.end(); }
    if (req.method !== "GET") { res.writeHead(405, cors); return void res.end(); }
    // Seats: what this hub can hold (capacity.ts) minus everyone who already has an account.
    const counts = { waitlist: waitlistCount(ctx.db), seatsLeft: seatsLeft(hubCapacity(env), loadPeople(ctx.dir).length) };
    res.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=15", ...cors });
    res.end(JSON.stringify(counts));
  }

  /** Calls from the gateway about a signed-in email: where its request stands, or a new request. */
  async function internalRoute(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    const reply = (status: number, body: object) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    const secret = env.HUB_GATEWAY_SECRET ?? "";
    const email = String(req.headers["x-kindahired-email"] ?? "").trim().toLowerCase();
    if (!secret || !sameSecret(String(req.headers["x-kindahired-gateway"] ?? ""), secret) || !email) return reply(403, { ok: false });
    if (url.pathname === "/early-access/status" && req.method === "GET") {
      return reply(200, { status: requestByEmail(ctx.db, email)?.status ?? "none" });
    }
    if (url.pathname === "/early-access/verified" && req.method === "POST") {
      const raw = await readSmallBody(req);
      let linkedin: unknown = "";
      try { linkedin = (JSON.parse(raw ?? "{}") as { linkedin?: unknown }).linkedin; } catch { /* empty */ }
      const v = validateRequest(email, linkedin);
      if ("error" in v) return reply(400, { ok: false, error: v.error });
      const ip = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
      const added = addRequest(ctx.db, { ...v, ip, verified: true });
      if ("error" in added) return reply(429, { ok: false, error: "Too many requests from here. Try again in an hour." });
      if (added.created) {
        ctx.log(`early access: request from ${v.email} (signed in)`);
        void notify(added.request);
      }
      return reply(200, { ok: true });
    }
    reply(404, { ok: false });
  }

  /** /admin and its actions. The gateway has checked the sign-in and passes the email along. */
  async function adminRoute(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    const secret = env.HUB_GATEWAY_SECRET ?? "";
    const email = String(req.headers["x-kindahired-email"] ?? "");
    if (!secret || !sameSecret(String(req.headers["x-kindahired-gateway"] ?? ""), secret) || !isAdmin(email)) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      return void res.end("Not for you.");
    }
    const m = url.pathname.match(/^\/admin\/requests\/(\d+)\/(approve|decline)$/);
    const pm = url.pathname.match(/^\/admin\/people\/([a-z0-9-]+)(?:\/(message|note))?$/);
    const adding = url.pathname === "/admin/people/add";
    if (req.method === "POST" && (m || adding || url.pathname === "/admin/today/snooze" || url.pathname === "/admin/messages/send" || url.pathname === "/admin/settings" || pm?.[2])) {
      // A change must come from the admin page itself.
      const from = String(req.headers.origin ?? req.headers.referer ?? "");
      let ok = false;
      try { ok = new URL(from).host === String(req.headers["x-forwarded-host"] ?? req.headers.host ?? ""); } catch { /* no origin */ }
      if (!ok) { res.writeHead(403, { "content-type": "text/plain; charset=utf-8" }); return void res.end("That request came from another site."); }
      const form = new URLSearchParams((await readSmallBody(req, 8192)) ?? "");
      // Back to the view the button was on.
      let back = form.get("next") ?? "";
      if (!back) try { back = new URL(String(req.headers.referer ?? "")).pathname; } catch { /* none */ }
      if (!(back in ADMIN_VIEWS) && !/^\/admin\/people\/[a-z0-9-]+$/.test(back)) back = "/admin";
      let flash: string;
      if (m) flash = await decide(Number(m[1]), m[2] as "approve" | "decline");
      else if (adding) { back = "/admin/people"; flash = await addByAdmin(form, email); }
      else if (pm?.[2] === "message") { back = `/admin/people/${pm[1]}`; flash = await sendToPerson(pm[1], form); }
      else if (url.pathname === "/admin/settings") {
        const what = form.get("do") ?? "";
        if (what === "pause-nudges") { writeSetting(ctx.db, "autoNudges", "off"); flash = "Automatic nudges are paused."; }
        else if (what === "resume-nudges") { writeSetting(ctx.db, "autoNudges", "on"); flash = "Automatic nudges are back on."; }
        else flash = "Saved.";
      }
      else if (url.pathname === "/admin/messages/send") { back = "/admin/messages"; flash = await sendToGroup(form); }
      else if (pm?.[2] === "note") { back = `/admin/people/${pm[1]}`; saveNote(ctx.db, pm[1], (form.get("text") ?? "").slice(0, 4000)); flash = "Note saved."; }
      else {
        const key = form.get("key") ?? "", choice = form.get("for") ?? "";
        const until = snoozeUntil(choice);
        if (!/^(request|setup|room|person|nudges|activity):[\w.@-]+$/.test(key)) flash = "That item isn't there any more.";
        else if (choice === "undo") { unsnooze(ctx.db, key); flash = "Brought it back."; }
        else if (choice === "done") { markHandled(ctx.db, key, form.get("text") ?? ""); flash = "Marked handled. It comes back if something changes."; }
        else if (until !== null) { snooze(ctx.db, key, until); flash = `Set aside until ${new Date(until).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}.`; }
        else flash = "Pick when to bring it back.";
      }
      res.writeHead(303, { location: `${back}?flash=${encodeURIComponent(flash)}` });
      return void res.end();
    }
    const json = url.pathname === "/admin/insights.json";
    const q = (url.searchParams.get("q") ?? "").slice(0, 300);
    const askFor = async () => {
      const input = { requests: listRequests(ctx.db, 1000), people: await peopleRows(), seatsLeft: seats(), sent: allSent(ctx.db), settings: readSettings(ctx.db) };
      try { return { answer: await askAi(q, searchContext(input), { fetch: ctx.aiFetch, env }) }; }
      catch (err) { ctx.log(`admin ask: ${err instanceof Error ? err.message : err}`); return { error: err instanceof Error ? err.message : String(err) }; }
    };
    if (url.pathname === "/admin/ask.json" && req.method === "GET") {
      const r = q && looksLikeQuestion(q) ? await askFor() : { answer: null };
      const html = "error" in r && r.error ? `<p class="empty">The free models didn't answer (${esc(r.error)}). Try again in a minute.</p>`
        : "answer" in r && r.answer ? answerHtml(r.answer) : `<p class="empty">Asking needs a question, and a free OpenRouter or Gemini key on the hub.</p>`;
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return void res.end(JSON.stringify({ html }));
    }
    if (url.pathname === "/admin/search.json" && req.method === "GET") {
      const requests = listRequests(ctx.db, 1000);
      const out = adminSearchJson({ requests, people: await peopleRows(), seatsLeft: seats(), sent: allSent(ctx.db), settings: readSettings(ctx.db), q, aiAvailable: aiAvailable(env) });
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return void res.end(JSON.stringify(out));
    }
    const view = ADMIN_VIEWS[url.pathname] ?? (pm && !pm[2] ? "person" : undefined);
    if ((!view && !json) || req.method !== "GET") { res.writeHead(404); return void res.end(); }
    const people = await peopleRows();
    const requests = listRequests(ctx.db, 1000);
    if (json) {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return void res.end(JSON.stringify(adminInsights({ requests, people, seatsLeft: seats() }), null, 2));
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(adminPage({ requests, people, seatsLeft: seats(), flash: url.searchParams.get("flash") ?? undefined, view, snoozes: listSnoozes(ctx.db), links: links(env), lastSent: lastSent(ctx.db),
      sent: allSent(ctx.db), stopped: stopped(), settings: readSettings(ctx.db), q,
      ai: view === "search" ? { available: aiAvailable(env), ...(url.searchParams.get("ai") === "1" && q ? await askFor() : {}) } : undefined,
      compose: view === "compose" ? { nudges: url.searchParams.has("nudges"), segment: url.searchParams.get("segment") ?? undefined, ids: url.searchParams.getAll("ids"), note: url.searchParams.get("note") ?? undefined } : undefined,
      person: view === "person" ? { id: pm![1], messages: messagesFor(ctx.db, pm![1]), note: noteOf(ctx.db, pm![1]), picked: (url.searchParams.get("note") as NoteKey | null) } : undefined }));
  }

  return { publicRoute, peekRoute, rolesRoute, statsRoute, internalRoute, adminRoute, onCallback, decide, runAutomation };
}
