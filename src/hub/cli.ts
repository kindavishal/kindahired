import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { adminCommands } from "./admin.ts";
import { addBoards, boardFrom, findRoles, initBoardIndex, listBoards, refreshIndex } from "./board-index.ts";
import { SEED_BOARDS } from "./board-seed.ts";
import { hubDir } from "./people.ts";
import { macCommands } from "./mac.ts";
import { loadHubEnv } from "./router.ts";
import { realUpdateDeps, sendUpdate } from "./updates.ts";

/** Hub admin commands: `npm run hub -- <command> [args]`. */

type Command = { usage: string; run: (args: string[]) => Promise<void> };

const commands: Record<string, Command> = {
  "send-update": {
    usage: "send-update <file.json> [--send]   email a product update to everyone on the hub (a preview without --send)",
    async run(args) {
      const file = args.find((a) => !a.startsWith("--"));
      if (!file) throw new Error("Give the update file, for example docs/update-email.example.json");
      for (const line of await sendUpdate(file, args.includes("--send"), realUpdateDeps())) console.log(line);
    },
  },
  "telegram:webhook": {
    usage: "telegram:webhook <public url>   point the bot's webhook at the hub (adds /telegram/webhook to a bare domain)",
    async run([raw]) {
      if (!raw) throw new Error("Give the hub's public URL, for example https://app-kindahired.kindavishal.dev/");
      const token = process.env.TELEGRAM_BOT_TOKEN, secret = process.env.TELEGRAM_WEBHOOK_SECRET;
      if (!token || !secret) throw new Error("Set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET first.");
      const url = new URL(raw);
      if (url.pathname === "/" || url.pathname === "") url.pathname = "/telegram/webhook";
      const base = (process.env.TELEGRAM_UPSTREAM_API ?? "https://api.telegram.org").replace(/\/+$/, "");
      const res = await fetch(`${base}/bot${token}/setWebhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: url.toString(), secret_token: secret, allowed_updates: ["message", "callback_query"] }),
      });
      const json = (await res.json()) as { ok: boolean; description?: string };
      if (!json.ok) throw new Error(`setWebhook: ${json.description}`);
      console.log(`Webhook set to ${url}`);
    },
  },
  "roles:status": {
    usage: "roles:status               the shared list of open roles: each board, when it was read, and any error",
    async run() {
      const db = rolesDb();
      for (const b of listBoards(db)) console.log(`${b.company.padEnd(24)} ${b.type}:${b.slug}  ${b.ok_at ? new Date(b.ok_at).toISOString().slice(0, 16) : "not read yet"}${b.error ? `  (${b.error})` : ""}`);
      const n = db.prepare("SELECT count(*) AS n FROM index_roles WHERE closed_at IS NULL").get() as { n: number };
      console.log(`${n.n} open roles`);
    },
  },
  "roles:add": {
    usage: "roles:add <board link> <company>   add a company's job board to the shared list",
    async run([link, ...name]) {
      const board = link ? boardFrom(link) : null;
      if (!board || !name.length) throw new Error("Give a Greenhouse, Lever, Ashby, Workable, SmartRecruiters or Recruitee board link (or type:slug), then the company name.");
      console.log(addBoards(rolesDb(), [{ ...board, company: name.join(" ") }]) ? `Added ${name.join(" ")} (${board.type}:${board.slug}). It's read on the next refresh.` : "That board is already on the list.");
    },
  },
  "roles:refresh": {
    usage: "roles:refresh              read every board on the shared list now",
    async run() { console.log(await refreshIndex(rolesDb(), { pauseMs: 1_000, log: console.log })); },
  },
  "roles:find": {
    usage: "roles:find <role>          what the landing page would show for a role",
    async run(args) {
      const r = findRoles(rolesDb(), args.join(" "));
      console.log(`${r.total} matching open roles across ${r.companies} companies`);
      for (const x of r.roles) console.log(`  ${x.title} · ${x.company} · ${x.location ?? "?"} · ${x.daysOpen === null ? "opened: unknown" : `${x.daysOpen} days open`}`);
    },
  },
};

/** The router's database, where the shared list of open roles lives. The seed boards are added if missing. */
function rolesDb() {
  const db = new DatabaseSync(path.join(hubDir(), "router.db"));
  initBoardIndex(db);
  addBoards(db, SEED_BOARDS);
  return db;
}

for (const [name, run] of Object.entries(adminCommands)) {
  commands[name] = { usage: name === "add-person" ? "add-person <id> <email>    create a person's data folder, port and secrets" : "list                       list people on the hub", async run(args) { for (const line of run(args)) console.log(line); } };
}

for (const [name, c] of Object.entries(macCommands)) commands[name] = { usage: c.usage, async run(args) { for (const line of c.run(args)) console.log(line); } };

const help = () => console.log(`Usage: npm run hub -- <command>\n\n${Object.values(commands).map((c) => `  ${c.usage}`).join("\n")}`);

loadHubEnv();
const [name, ...args] = process.argv.slice(2);
const cmd = name ? commands[name] : undefined;
if (!cmd) {
  help();
  process.exit(name && name !== "help" ? 1 : 0);
}
try {
  await cmd.run(args);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
