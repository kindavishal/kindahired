import nodemailer from "nodemailer";

/**
 * How the hub sends email: over SMTP, by default Gmail's server with SMTP_USER (the Gmail address)
 * and SMTP_PASS (an app password), from INVITE_FROM, an alias set up in that Gmail account. What the
 * emails say and look like is in emails.ts.
 */

export interface Mail { to: string; subject: string; text: string; html: string; headers?: Record<string, string>; /** Where replies go; the sender when unset. */ replyTo?: string }
export type SendMail = (m: Mail) => Promise<void>;

export const mailFrom = (env: NodeJS.ProcessEnv = process.env) => env.INVITE_FROM || "kindahired <hired@kindavishal.dev>";

export function smtpSender(env: NodeJS.ProcessEnv = process.env): SendMail {
  return async (m) => {
    const { SMTP_USER: user, SMTP_PASS: pass } = env;
    if (!user || !pass) throw new Error("Email isn't set up: add SMTP_USER and SMTP_PASS to hub.env.");
    const transport = nodemailer.createTransport({ host: env.SMTP_HOST || "smtp.gmail.com", port: Number(env.SMTP_PORT || 587), secure: false, requireTLS: true, auth: { user, pass } });
    const from = mailFrom(env);
    await transport.sendMail({ from, to: m.to, replyTo: m.replyTo ?? from, subject: m.subject, text: m.text, html: m.html, headers: m.headers });
  };
}

export { codeMail } from "./emails.ts";
