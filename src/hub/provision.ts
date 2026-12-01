import { addPerson, type PersonSeed } from "./admin.ts";
import { startPersonEngine } from "./mac.ts";
import { inviteMail, links } from "./emails.ts";
import { mailFrom, smtpSender, type SendMail } from "./mail.ts";
import { loadPeople } from "./people.ts";
import { personIdFor, type AccessRequest } from "./early-access.ts";

/**
 * What approving an early-access request does, step by step: an account on the hub, their engine
 * started, and a "you're in" email. Signing in is kindahired's own (the gateway's email codes), so
 * an account is all it takes to get in. Each step reports how it went; a step that already
 * happened counts as done, so approving again retries only what failed.
 */

export type StepName = "account" | "engine" | "email";
export interface Step { name: StepName; ok: boolean; detail: string }

export interface ProvisionDeps {
  /** `seed` is what their request told us, for their first profile. */
  addPerson: (id: string, email: string, seed?: PersonSeed) => void;
  startEngine: (id: string) => string;
  /** `afterWait` when they were declined before and are being let in now. */
  sendInvite: (email: string, o?: { afterWait?: boolean }) => Promise<string>;
  people: () => { id: string; email: string }[];
}

export const realDeps = (): ProvisionDeps => ({
  addPerson: (id, email, seed) => { addPerson(id, email, seed); },
  startEngine: (id) => {
    if (process.platform !== "darwin") throw new Error(`Start it with: sudo systemctl enable --now kindahired-engine@${id}`);
    return startPersonEngine(id);
  },
  sendInvite: (email, o) => sendInvite(email, o),
  people: () => loadPeople(),
});

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function provision(req: Pick<AccessRequest, "email" | "person"> & Partial<Pick<AccessRequest, "linkedin" | "role">> & { status?: AccessRequest["status"] }, deps: ProvisionDeps, previous: Step[] = []): Promise<{ person: string; steps: Step[] }> {
  const done = (name: StepName) => previous.some((s) => s.name === name && s.ok);
  const steps: Step[] = [];
  const people = deps.people();
  const existing = people.find((p) => p.email.toLowerCase() === req.email.toLowerCase());
  const person = existing?.id ?? req.person ?? personIdFor(req.email, people.map((p) => p.id));

  if (existing) steps.push({ name: "account", ok: true, detail: `Account ${person}` });
  else {
    try {
      deps.addPerson(person, req.email, { linkedin: req.linkedin || null, role: req.role ?? null });
      steps.push({ name: "account", ok: true, detail: `Account ${person} created` });
    } catch (err) {
      steps.push({ name: "account", ok: false, detail: message(err) });
      return { person, steps };
    }
  }

  const run = async (name: StepName, fn: () => string | Promise<string>) => {
    if (done(name)) return steps.push(previous.find((s) => s.name === name)!);
    try {
      steps.push({ name, ok: true, detail: await fn() });
    } catch (err) {
      steps.push({ name, ok: false, detail: message(err) });
    }
  };
  await run("engine", () => deps.startEngine(person));
  // The invite goes out only once their dashboard is running, so signing in works straight away.
  if (steps.find((s) => s.name === "engine")?.ok) await run("email", () => deps.sendInvite(req.email, { afterWait: req.status === "declined" }));
  else steps.push({ name: "email", ok: false, detail: "Not sent: their dashboard isn't running yet." });
  return { person, steps };
}

// ---------- The invite email (its words and layout are in emails.ts) ----------

export async function sendInvite(email: string, o: { afterWait?: boolean } = {}, env: NodeJS.ProcessEnv = process.env, send: SendMail = smtpSender(env)): Promise<string> {
  await send(inviteMail(email, o, links(env)));
  return `Invite sent from ${mailFrom(env).replace(/^.*<|>$/g, "")}`;
}
