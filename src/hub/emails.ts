import { createHmac } from "node:crypto";
import type { Mail } from "./mail.ts";

/**
 * Every email the hub sends, in one layout: the logo above a 560px white card on a light grey
 * page, a short footer saying why it came. Tables and inline styles only, so it holds up in Gmail,
 * Outlook and Apple Mail; every email also has a plain-text part. Copy follows docs/voice.md.
 */

export interface Links {
  /** The landing site: downloads, the logo. */
  site: string;
  /** The hub's public address (HUB_URL, else JH_PUBLIC_URL): the unsubscribe page lives there. */
  hub: string;
}

export const links = (env: NodeJS.ProcessEnv = process.env): Links => ({
  site: (env.LANDING_URL || "https://kindahired.kindavishal.dev").replace(/\/+$/, ""),
  hub: (env.HUB_URL || env.JH_PUBLIC_URL || "https://app-kindahired.kindavishal.dev").replace(/\/+$/, ""),
});

const REPO = "https://github.com/kindavishal/kindahired";
const FONT = "Geist,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'Geist Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
const C = { page: "#f4f4f5", card: "#ffffff", ink: "#0a0a0a", ink2: "#525252", ink3: "#6b6b6b", line: "#e5e5e5", line2: "#d4d4d4", muted: "#f5f5f5", accent: "#171717", onAccent: "#fafafa", ok: "#15803d", okSoft: "#f0fdf4" };

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------- Building blocks (each returns a table row for the card) ----------

const row = (inner: string, pad = "0 0 20px") => `<tr><td style="padding:${pad}">${inner}</td></tr>`;
const h1 = (s: string) => row(`<h1 style="margin:0;font-family:${FONT};font-size:24px;line-height:32px;font-weight:600;color:${C.ink}">${s}</h1>`, "0 0 12px");
const p = (s: string, pad?: string) => row(`<p style="margin:0;font-family:${FONT};font-size:15px;line-height:24px;color:${C.ink2}">${s}</p>`, pad);
const small = (s: string) => row(`<p style="margin:0;font-family:${FONT};font-size:13px;line-height:20px;color:${C.ink3}">${s}</p>`, "0");
const rule = () => row(`<div style="height:1px;line-height:1px;font-size:1px;background:${C.line}">&nbsp;</div>`);
const strong = (s: string) => `<strong style="font-weight:600;color:${C.ink}">${s}</strong>`;
const link = (href: string, label: string) => `<a href="${esc(href)}" style="color:${C.ink};text-decoration:underline">${label}</a>`;

/** A 44px button. `secondary` is outlined. */
function button(href: string, label: string, secondary = false): string {
  const bg = secondary ? C.card : C.accent, fg = secondary ? C.ink : C.onAccent, border = secondary ? C.line2 : C.accent;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-radius:8px;background:${bg};border:1px solid ${border}"><a href="${esc(href)}" style="display:inline-block;padding:12px 20px;font-family:${FONT};font-size:14px;line-height:18px;font-weight:500;color:${fg};text-decoration:none;border-radius:8px;white-space:nowrap">${label}</a></td></tr></table>`;
}

const chip = (label: string) =>
  row(`<span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${C.okSoft};color:${C.ok};font-family:${FONT};font-size:12px;line-height:16px;font-weight:500">&#10003;&nbsp;${label}</span>`, "0 0 12px");

/** Rows of title + text, each with a marker (a step number or nothing), separated by lines. */
function list(items: { title: string; text: string; extra?: string }[], numbered: boolean): string {
  const cells = items.map((it, i) => {
    const marker = numbered
      ? `<td width="44" valign="top" style="padding:${i ? 16 : 0}px 0 16px"><div style="width:28px;height:28px;border-radius:14px;background:${i ? C.muted : C.accent};border:1px solid ${i ? C.line2 : C.accent};color:${i ? C.ink : C.onAccent};font-family:${FONT};font-size:13px;line-height:28px;font-weight:600;text-align:center">${i + 1}</div></td>`
      : "";
    return `<tr>${marker}<td valign="top" style="padding:${i ? 16 : 0}px 0 16px;${i < items.length - 1 ? `border-bottom:1px solid ${C.line};` : ""}">
<div style="font-family:${FONT};font-size:15px;line-height:22px;font-weight:600;color:${C.ink}">${it.title}</div>
<div style="font-family:${FONT};font-size:14px;line-height:20px;color:${C.ink2}">${it.text}</div>${it.extra ? `<div style="padding-top:12px">${it.extra}</div>` : ""}</td></tr>`;
  });
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${cells.join("")}</table>`, "4px 0 12px");
}

/** A grey panel with its own content rows. */
const panel = (rows: string) =>
  row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.muted};border-radius:10px"><tr><td style="padding:24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table></td></tr></table>`);

// ---------- The page ----------

interface Page {
  links: Links;
  title: string;
  /** The inbox's preview line. */
  preheader: string;
  /** Rows built from the blocks above. */
  body: string;
  /** Why they got it, then the site link (and any extra links). */
  why: string;
  extraFooter?: string;
  /** Shown to the right of the logo. */
  aside?: string;
}

function page(o: Page): string {
  const logo = `<img src="${esc(o.links.site)}/brand/icon-192.png" width="28" height="28" alt="" style="display:block;border:0;border-radius:7px">`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(o.title)}</title></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(o.preheader)}${"&#8199;&#65279;&#847;".repeat(30)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px">
<tr><td style="padding:0 4px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="38" valign="middle">${logo}</td><td valign="middle" style="font-family:${FONT};font-size:16px;font-weight:600;color:${C.ink}">kindahired</td>${o.aside ? `<td align="right" valign="middle" style="font-family:${FONT};font-size:13px;color:${C.ink3}">${o.aside}</td>` : ""}
</tr></table></td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:12px;padding:32px 28px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${o.body}</table></td></tr>
<tr><td style="padding:16px 4px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.ink3}">${o.why}<br>kindahired &middot; <a href="${esc(o.links.site)}" style="color:${C.ink3}">${esc(o.links.site.replace(/^https?:\/\//, ""))}</a>${o.extraFooter ?? ""}</td></tr>
</table></td></tr></table></body></html>`;
}

/** The plain-text part: paragraphs, then the footer. */
const plain = (parts: string[], why: string) => `${parts.filter(Boolean).join("\n\n")}\n\n--\n${why}\nkindahired`;

// ---------- The emails ----------

/** The sign-in code. The subject starts with the code so it shows in the notification. */
export function codeMail(to: string, code: string, l: Links = links()): Mail {
  const why = "You're getting this because someone asked to sign in to kindahired with this email.";
  const body = h1("Your sign-in code")
    + p(`Enter this code in kindahired to sign in as ${strong(esc(to))}.`)
    + row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.muted};border:1px solid ${C.line};border-radius:10px"><tr><td align="center" style="padding:24px">
<div style="font-family:${MONO};font-size:36px;line-height:44px;font-weight:600;letter-spacing:6px;color:${C.ink}">${esc(code)}</div>
<div style="font-family:${FONT};font-size:13px;line-height:20px;color:${C.ink3};padding-top:6px">Works for 10 minutes</div></td></tr></table>`)
    + rule()
    + small("Didn't try to sign in? You can ignore this email. No one can get in without this code.");
  return {
    to,
    subject: `${code} is your kindahired code`,
    text: plain([`Your kindahired sign-in code is ${code}`, "Enter it in kindahired to sign in. It works for 10 minutes.", "Didn't try to sign in? You can ignore this email. No one can get in without this code."], why),
    html: page({ links: l, title: "Your sign-in code", preheader: "It works for 10 minutes. Enter it in kindahired to sign in.", body, why }),
  };
}

/** Early access approved. `afterWait` when they were declined earlier and there's room now. */
export function inviteMail(to: string, o: { afterWait?: boolean } = {}, l: Links = links()): Mail {
  const why = "You're getting this because you asked for early access to kindahired.";
  const lede = o.afterWait
    ? "There's room now, so you're in. Your account is ready. Three steps and kindahired starts working on your search."
    : "Thanks for waiting. Your account is ready. Three steps and kindahired starts working on your search.";
  const steps = [
    { title: "Download the app", text: "For Mac, Windows or Linux.", extra: button(`${l.site}/#get`, "Download kindahired") },
    { title: "Set up your AI connection", text: `kindahired uses it to research roles and prepare your notes. The ${link(`${l.site}/#get`, "download page")} lists what to install for it.` },
    { title: "Sign in to kindahired", text: `Open the app and sign in with ${strong(esc(to))}. We'll email you a code.` },
  ];
  const body = chip("Early access approved") + h1("You're in.") + p(lede) + list(steps, true) + p("Stuck on any step? Reply to this email and tell us where.", "0");
  return {
    to,
    subject: "You're in: kindahired early access",
    text: plain([
      "You're in.", lede,
      `1. Download the app for Mac, Windows or Linux: ${l.site}/#get`,
      "2. Set up your AI connection: the download page lists what to install for it.",
      `3. Open kindahired and sign in with ${to}. We'll email you a code.`,
      "Stuck on any step? Reply to this email and tell us where.",
    ], why),
    html: page({ links: l, title: "You're in", preheader: "Your account is ready. Three steps to get set up.", body, why }),
  };
}

/** Early access declined: not this round, we'll write when there's room. */
export function declinedMail(to: string, l: Links = links()): Mail {
  const why = "You're getting this because you asked for early access to kindahired.";
  const selfRun = `${REPO}#run-your-own-copy`;
  const body = h1("Not this round")
    + p("Thanks for asking to try kindahired. Early access is small for now, and we can't let everyone in yet, so we couldn't say yes this time.", "0 0 12px")
    + p("We'll write to you when there's more room. You don't need to ask again.")
    + panel(
      row(`<div style="font-family:${FONT};font-size:15px;line-height:22px;font-weight:600;color:${C.ink}">Don't want to wait?</div><div style="font-family:${FONT};font-size:14px;line-height:20px;color:${C.ink2}">kindahired is free and its code is public. You can run it on your own computer today, with your own setup.</div>`, "0 0 16px")
      + row(button(selfRun, "See how to run it yourself", true), "0"))
    + p("If you think we got this wrong, reply to this email. We read every reply.", "0");
  return {
    to,
    subject: "About your kindahired early access request",
    text: plain([
      "Not this round.",
      "Thanks for asking to try kindahired. Early access is small for now, and we can't let everyone in yet, so we couldn't say yes this time.",
      "We'll write to you when there's more room. You don't need to ask again.",
      `Don't want to wait? kindahired is free and its code is public. You can run it on your own computer today: ${selfRun}`,
      "If you think we got this wrong, reply to this email. We read every reply.",
    ], why),
    html: page({ links: l, title: "Not this round", preheader: "Not this round. You can still run kindahired yourself.", body, why }),
  };
}

/** Sent once, the first time someone with an account signs in. */
export function welcomeMail(to: string, l: Links = links()): Mail {
  const why = "You're getting this because you signed in to kindahired for the first time. Reply any time; a person reads it.";
  const intro = "You're signed in. Your next job is probably already in your network: in your inbox, your LinkedIn messages and hiring posts on X. kindahired brings it together and tells you the next move, on time.";
  const steps = [
    { title: "Connect Gmail and LinkedIn", text: "So kindahired can find the people and roles already in your network, and see when a note was sent or a reply came in." },
    { title: "Start with your morning summary", text: "Each morning, Home shows what to do next: who's waiting for your reply, which roles to apply to and which notes to send." },
    { title: "You make every move", text: "kindahired prepares your application and drafts the note. Nothing goes out until you send it." },
  ];
  const kbd = `<span style="display:inline-block;border:1px solid ${C.line2};border-radius:4px;padding:0 5px;font-size:12px;line-height:18px;background:#fafafa">&#8984;&nbsp;K</span>`;
  const tip = `${strong("A shortcut worth learning:")} press ${kbd} (Ctrl K on Windows and Linux) in the app and paste any job link. kindahired works out the next step: prepare an application, watch the company, or open it if it's already tracked.`;
  const body = h1("Welcome to kindahired") + p(intro)
    + row(`<div style="font-family:${FONT};font-size:17px;line-height:24px;font-weight:600;color:${C.ink}">What happens from here</div>`, "4px 0 12px")
    + list(steps, false)
    + rule()
    + row(`<p style="margin:0;font-family:${FONT};font-size:14px;line-height:20px;color:${C.ink2}">${tip}</p>`, "0");
  return {
    to,
    subject: "Welcome to kindahired",
    text: plain([
      "Welcome to kindahired.", intro, "What happens from here:",
      ...steps.map((s) => `- ${s.title}. ${s.text}`),
      "A shortcut worth learning: press Cmd K (Ctrl K on Windows and Linux) in the app and paste any job link. kindahired works out the next step.",
    ], why),
    html: page({ links: l, title: "Welcome to kindahired", preheader: "What kindahired does from here, and what it needs from you.", body, why }),
  };
}

// ---------- A personal note from /admin ----------

/** Where replies to the operator's own notes go. */
export const adminReplyTo = (env: NodeJS.ProcessEnv = process.env) => env.ADMIN_REPLY_TO || "hired@kindavishal.dev";

/**
 * A note the operator wrote to one person. It reads like a personal email, not a newsletter: no
 * logo or card, just the words, in the reader's own mail font. Paragraphs split on blank lines.
 * Notes sent to a group carry a `stop` link; one-to-one notes don't need one.
 */
export function noteMail(to: string, subject: string, text: string, o: { replyTo?: string; stop?: string } = {}): Mail {
  const paras = text.trim().split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  const linkify = (s: string) => esc(s).replace(/\n/g, "<br>").replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}">${u}</a>`);
  const stopLine = o.stop ? `<p style="margin:24px 0 0;font-size:12px;line-height:18px;color:${C.ink3}">Don't want emails like this? <a href="${esc(o.stop)}" style="color:${C.ink3}">Stop them</a>.</p>` : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:23px;color:${C.ink}"><div style="max-width:600px">
${paras.map((s) => `<p style="margin:0 0 14px">${linkify(s)}</p>`).join("\n")}${stopLine}</div></body></html>`;
  return {
    to, subject, replyTo: o.replyTo,
    text: `${paras.join("\n\n")}${o.stop ? `\n\n--\nDon't want emails like this? ${o.stop}` : ""}\n`,
    html,
    headers: o.stop ? { "List-Unsubscribe": `<${o.stop}>` } : undefined,
  };
}

// ---------- Product updates ----------

export interface Update {
  /** "0.5.0" */
  version: string;
  /** The headline, in plain words. */
  title: string;
  /** One or two sentences under the headline. */
  intro: string;
  items: { title: string; text: string }[];
  /** "30 November 2026"; defaults to today. */
  date?: string;
}

/** Checks an update file before anything is sent. */
export function parseUpdate(raw: unknown): Update {
  const u = raw as Partial<Update> | null;
  const str = (v: unknown, name: string) => {
    if (typeof v !== "string" || !v.trim()) throw new Error(`The update needs "${name}".`);
    return v.trim();
  };
  if (!u || typeof u !== "object") throw new Error("The update file should be a JSON object.");
  if (!Array.isArray(u.items) || !u.items.length) throw new Error('The update needs at least one entry in "items".');
  return {
    version: str(u.version, "version"), title: str(u.title, "title"), intro: str(u.intro, "intro"),
    items: u.items.map((it, i) => ({ title: str(it?.title, `items[${i}].title`), text: str(it?.text, `items[${i}].text`) })),
    date: u.date ? str(u.date, "date") : undefined,
  };
}

/** The unsubscribe token for an email: an HMAC with the gateway secret, so links can't be forged. */
export const stopToken = (secret: string, email: string) =>
  createHmac("sha256", secret).update(`stop-updates\n${email.trim().toLowerCase()}`).digest("hex").slice(0, 32);

export const stopUrl = (l: Links, secret: string, email: string) =>
  `${l.hub}/emails/stop?e=${encodeURIComponent(email)}&t=${stopToken(secret, email)}`;

/** One release's update, to one person. `stop` is their unsubscribe link. */
export function updateMail(to: string, u: Update, stop: string, l: Links = links(), now = new Date()): Mail {
  const why = "You're getting this because you use kindahired. One email per release, no more.";
  const date = u.date ?? now.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const version = row(`<span style="display:inline-block;border:1px solid ${C.line};border-radius:6px;padding:2px 8px;font-family:${FONT};font-size:12px;line-height:16px;font-weight:500;color:${C.ink2}">Version ${esc(u.version)}</span>`, "0 0 12px");
  const items = u.items.map((it) => ({ title: esc(it.title), text: esc(it.text) }));
  const ctas = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td>${button(`${l.site}/#get`, `Get version ${esc(u.version)}`)}</td><td style="padding-left:16px;font-family:${FONT};font-size:14px;white-space:nowrap">${link(`${REPO}/releases`, "See every change")}</td></tr></table>`;
  const body = version + h1(esc(u.title)) + p(esc(u.intro)) + list(items, false) + row(ctas, "8px 0 24px") + rule()
    + row(`<p style="margin:0;font-family:${FONT};font-size:14px;line-height:20px;color:${C.ink2}">Something not working, or something you wish it did? Reply to this email. Every reply is read.</p>`, "0");
  return {
    to,
    subject: `What's new in kindahired ${u.version}`,
    text: plain([
      `What's new in kindahired ${u.version}`, u.title, u.intro,
      ...u.items.map((it) => `- ${it.title}. ${it.text}`),
      `Get version ${u.version}: ${l.site}/#get`, `See every change: ${REPO}/releases`,
      "Something not working, or something you wish it did? Reply to this email.",
      `Stop these emails: ${stop}`,
    ], why),
    html: page({ links: l, title: `What's new in kindahired ${u.version}`, preheader: u.items.slice(0, 3).map((it) => it.title).join(", ") + ".", body, why, aside: esc(date), extraFooter: ` &middot; <a href="${esc(stop)}" style="color:${C.ink3}">Stop these emails</a>` }),
    headers: { "List-Unsubscribe": `<${stop}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}
