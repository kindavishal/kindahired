import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { links, parseUpdate, stopUrl, updateMail } from "./emails.ts";
import { smtpSender, type SendMail } from "./mail.ts";
import { hubDir, loadPeople } from "./people.ts";
import { openSigninStore } from "./signin.ts";

/**
 * `npm run hub -- send-update <file.json> [--send]`: the product-update email, to everyone with an
 * account on the hub who hasn't stopped them. Without --send it only writes a preview next to the
 * file and says who would get it. Each address is recorded once sent, so running it again for the
 * same version only reaches the ones that failed or are new.
 */

export interface SendUpdateDeps {
  people: () => { email: string }[];
  stopped: () => Set<string>;
  secret: string;
  send: SendMail;
  /** Where sent addresses are kept, one file per version. */
  sentDir: string;
  pause?: () => Promise<void>;
}

export async function sendUpdate(file: string, really: boolean, deps: SendUpdateDeps, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const update = parseUpdate(JSON.parse(readFileSync(file, "utf8")));
  const l = links(env);
  const sentFile = path.join(deps.sentDir, `${update.version.replace(/[^\w.-]/g, "_")}.sent`);
  const already = new Set(existsSync(sentFile) ? readFileSync(sentFile, "utf8").split("\n").filter(Boolean) : []);
  const stopped = deps.stopped();
  const everyone = [...new Set(deps.people().map((p) => p.email.trim().toLowerCase()))];
  const to = everyone.filter((e) => !stopped.has(e) && !already.has(e));
  const lines = [`${update.version}: ${to.length} to send · ${already.size} already sent · ${everyone.filter((e) => stopped.has(e)).length} stopped updates`];

  if (!really) {
    const preview = file.replace(/\.json$/i, "") + ".preview.html";
    writeFileSync(preview, updateMail("you@example.com", update, stopUrl(l, deps.secret, "you@example.com"), l).html);
    lines.push(`Preview: ${preview}`, "Nothing sent. Add --send to send it.");
    return lines;
  }
  mkdirSync(deps.sentDir, { recursive: true });
  let failed = 0;
  for (const email of to) {
    try {
      await deps.send(updateMail(email, update, stopUrl(l, deps.secret, email), l));
      appendFileSync(sentFile, `${email}\n`);
    } catch (err) {
      failed++;
      lines.push(`Couldn't send to ${email}: ${err instanceof Error ? err.message : err}`);
    }
    await (deps.pause ?? (() => new Promise((r) => setTimeout(r, 1500))))();
  }
  lines.push(`Sent ${to.length - failed} of ${to.length}.${failed ? " Run it again to retry the rest." : ""}`);
  return lines;
}

/** The real thing: people.json, the gateway's stop list, SMTP. */
export function realUpdateDeps(env: NodeJS.ProcessEnv = process.env): SendUpdateDeps {
  const secret = env.HUB_GATEWAY_SECRET ?? "";
  if (!secret) throw new Error("HUB_GATEWAY_SECRET is not set: it signs the Stop these emails links.");
  return {
    people: () => loadPeople(),
    stopped: () => {
      const store = openSigninStore(path.join(hubDir(), "gateway.db"), secret);
      try { return store.stoppedUpdates(); } finally { store.close(); }
    },
    secret,
    send: smtpSender(env),
    sentDir: path.join(hubDir(), "updates"),
  };
}
