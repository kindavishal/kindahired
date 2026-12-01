import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hubDir, hubRoot, loadPeople, newSecret, nextPort, pick, savePeople, type Person } from "./people.ts";

export const peopleDir = () => process.env.JH_PEOPLE_DIR || path.join(hubRoot(), "people");

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const templatePath = path.join(repoRoot, "deploy", "hub", "person.env.template");

export function renderEnv(vars: Record<string, string>): string {
  return fs.readFileSync(templatePath, "utf8").replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
}

/** What an early-access request already tells us, for their first profile. */
export interface PersonSeed { linkedin?: string | null; role?: string | null }

/**
 * Their first profile. From an approved request it starts from what they told us (their email,
 * LinkedIn and the role they're after), so their engine never screens for the example person's
 * roles. Without a request (the add-person command) it's the example, for the operator to fill in.
 */
export function starterProfile(email: string, seed?: PersonSeed): string {
  const example = fs.readFileSync(path.join(repoRoot, "context", "profile.example.json"), "utf8");
  if (!seed) return example;
  const profile = {
    name: "", headline: seed.role ?? "", location: "", email, phone: "", portfolio: "",
    links: seed.linkedin ? [{ label: "LinkedIn", url: seed.linkedin }] : [],
    targets: seed.role ? [seed.role] : [],
    keywords: [],
  };
  return `${JSON.stringify(profile, null, 2)}\n`;
}

export function addPerson(id: string, email: string, seed?: PersonSeed): string[] {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error("id must be lowercase letters, digits and dashes");
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new Error("that does not look like an email");
  const dir = hubDir();
  const people = loadPeople(dir);
  if (pick.id(people, id)) throw new Error(`${id} already exists`);
  if (pick.email(people, email)) throw new Error(`${email} already exists`);
  const person: Person = { id, email, port: nextPort(people), relaySecret: newSecret(), workerToken: newSecret(), chatId: null };
  const dataDir = path.join(peopleDir(), id);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dataDir, 0o700);
  const envFile = path.join(dataDir, ".env");
  if (!fs.existsSync(envFile)) {
    fs.writeFileSync(envFile, renderEnv({
      email, relaySecret: person.relaySecret, workerToken: person.workerToken, port: String(person.port),
    }), { mode: 0o600 });
  }
  // Their own profile and playbook, started from the examples (the engine reads these in hub mode).
  const contextDir = path.join(dataDir, "context");
  fs.mkdirSync(contextDir, { recursive: true, mode: 0o700 });
  const profileFile = path.join(contextDir, "profile.json");
  if (!fs.existsSync(profileFile)) fs.writeFileSync(profileFile, starterProfile(email, seed), { mode: 0o600 });
  const playbookFile = path.join(contextDir, "playbook.md");
  if (!fs.existsSync(playbookFile)) fs.copyFileSync(path.join(repoRoot, "context", "playbook.example.md"), playbookFile);
  savePeople([...people, person], dir);
  return [
    `Added ${id} (${email}) on port ${person.port}.`,
    `Data folder: ${dataDir}`,
    `Add their keys to ${envFile}, and their details to ${contextDir}/profile.json and playbook.md, then start the engine:`,
    ...(process.platform === "darwin"
      ? [`  npm run hub -- mac:install --person ${id}`, "  then run the launchctl bootstrap line it prints"]
      : [`  sudo systemctl enable --now kindahired-engine@${id}`]),
  ];
}

export function listPeople(): string[] {
  const people = loadPeople();
  if (!people.length) return ["No people yet."];
  return people.map((p) => `${p.id}\t${p.email}\t${p.port}\t${p.chatId ? "telegram linked" : "telegram not linked"}`);
}

/** The command table the hub CLI imports. Each command returns lines to print. */
export const adminCommands: Record<string, (args: string[]) => string[]> = {
  "add-person": ([id, email]) => {
    if (!id || !email) throw new Error("usage: add-person <id> <email>");
    return addPerson(id, email);
  },
  list: () => listPeople(),
};
