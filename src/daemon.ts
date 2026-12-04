import { appendFileSync } from "node:fs";
import path from "node:path";
import { PATHS } from "./config.ts";
import { logEvent, run } from "./db/index.ts";
import { addCompanies, addLink, calendarTick, checkAllPostings, companiesAutoTick, companiesTick, hiringTick, researchNow, scanCompanyNow, digestTick, gmailTick, kick, linkedinMessagesTick, linkedinTick, pingTick, postingsTick, readXLink, runPacks, runSummaries, scanNow, sheetTick, sourcesTick, titlesTick, watchPage, xTick } from "./jobs.ts";
import { setOnConnected } from "./sources/connections.ts";
import { discoverWeeklyTick, handleIncoming, setMessageHooks, type Hooks } from "./notify/messages.ts";
import { clearReplyBar, poll, telegramReady } from "./notify/telegram.ts";
import { startServer } from "./web/server.ts";
import { categorizeRoles } from "./pipeline/categories.ts";
import { reviewConversations } from "./pipeline/review.ts";

/**
 * The always-on process. Every few minutes it checks Gmail, builds any queued packs and sends
 * them, and pings me about replies I owe. LinkedIn is read a few times a day, and watched pages
 * (job boards, careers pages) on their own timers. Telegram buttons
 * are handled as they come in.
 */

const MIN = 60_000;
const log = (msg: string) => {
  const line = `${new Date().toISOString()} ${msg}`;
  console.log(line);
  appendFileSync(path.join(PATHS.logs, "daemon.log"), line + "\n");
};

function every(name: string, ms: number, fn: () => Promise<unknown>, opts: { jitter?: number; startAfter?: number } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await fn();
      if (result) log(`${name}: ${JSON.stringify(result)}`);
    } catch (err) {
      log(`${name} failed: ${err instanceof Error ? err.stack : err}`);
      logEvent("daemon.error", name, String(err));
    } finally {
      running = false;
      setTimeout(tick, ms + Math.random() * (opts.jitter ?? 0));
    }
  };
  setTimeout(tick, opts.startAfter ?? 0);
}

// The bot's hooks, shared with the Android app's API: a tap in the app runs the same handler.
const hooks: Hooks = { addLink, kick, watchPage, scanNow, readXLink, addCompanies, scanCompany: scanCompanyNow, checkAll: checkAllPostings };
setMessageHooks(hooks);

async function telegramLoop() {
  // Older versions left a "reply to this" bar pinned in the chat; take it away once.
  await clearReplyBar().catch((err) => log(`clearing the reply bar failed: ${err}`));
  for (;;) {
    try {
      for (const msg of await poll()) {
        await handleIncoming(msg, hooks).catch((err) => log(`telegram handler failed: ${err}`));
      }
    } catch (err) {
      log(`telegram poll failed: ${err}`);
      await new Promise((r) => setTimeout(r, 15_000));
    }
  }
}

log("daemon starting");
// A pack that was mid-build when the daemon last stopped goes back in the queue.
const stuck = Number(run("UPDATE opportunities SET pack_status = 'approved' WHERE pack_status = 'building'").changes)
  + Number(run("UPDATE opportunities SET pack_status = 'queued' WHERE pack_status = 'summarizing'").changes);
if (stuck) log(`re-queued ${stuck} pack(s) interrupted by the last stop`);
run("UPDATE opportunities SET pack_status = 'queued' WHERE pack_status = 'held'");
startServer(undefined, { addLink, watchPage, scanNow, addCompanies, scanCompany: scanCompanyNow, research: researchNow, checkAll: checkAllPostings });
every("gmail", 10 * MIN, gmailTick, { startAfter: 5_000 });
every("calendar", 30 * MIN, calendarTick, { startAfter: 45_000 });
every("summaries", 1 * MIN, () => runSummaries().then((n) => (n ? { summaries: n } : null)), { startAfter: 20_000 });
every("packs", 1 * MIN, () => runPacks().then((n) => (n ? { packs: n } : null)), { startAfter: 30_000 });
every("pings", 15 * MIN, pingTick, { startAfter: 30_000 });
// Who's hiring, for roles about to be applied to or applied to (uses the Claude plan, so slowly).
every("hiring", 30 * MIN, hiringTick, { startAfter: 5 * MIN });
every("sheet", 10 * MIN, async () => {
  const r = await sheetTick();
  return r && ("skipped" in r || r.roles.added || r.roles.updated || r.outreach.added || r.outreach.updated) ? r : null;
}, { startAfter: 90_000 });
every("digest", 5 * MIN, () => digestTick().then((sent) => (sent ? { digest: "sent" } : null)));
// Monday mornings, on the hub: companies on the shared list hiring for my roles (off with /discover off).
every("discover-weekly", 60 * MIN, () => discoverWeeklyTick().then((sent) => (sent ? { discover: "sent" } : null)), { startAfter: 10 * MIN });
// Watched pages: each has its own interval; this just checks which are due.
every("sources", 10 * MIN, sourcesTick, { startAfter: 60_000 });
// Target companies' job boards: each on its own timer (3 hours unless changed).
every("companies", 10 * MIN, companiesTick, { startAfter: 75_000 });
// Companies from the roles I track are added as targets as they come in.
every("companies-auto", 6 * 60 * MIN, companiesAutoTick, { startAfter: 3 * MIN });
// Postings close after they're read: each role's links are re-checked about once a day.
every("postings", 60 * MIN, () => postingsTick({ limit: 15 }), { jitter: 10 * MIN, startAfter: 4 * MIN });
// Company categories for roles read before they existed; new roles get one from the posting read.
every("categories", 6 * 60 * MIN, () => categorizeRoles(), { startAfter: 6 * MIN });
// Related titles to widen the search: checked every few hours, proposed about once a week.
every("titles", 6 * 60 * MIN, () => titlesTick(), { startAfter: 10 * MIN });
every("x", 4 * 60 * MIN, xTick, { jitter: 20 * MIN, startAfter: 3 * MIN });
// Conversations with no summary yet, or newer than theirs (roles from before summaries existed),
// re-read a few at a time: status corrected and summary written. New mail is re-read as it lands.
every("conversations", 60 * MIN, () => reviewConversations(undefined, { limit: 10 }).then((c) => (c.length ? { corrected: c } : null)), { startAfter: 8 * MIN });
// LinkedIn messages more often than jobs: a reply to a DM shouldn't wait six hours.
every("linkedin-messages", 90 * MIN, linkedinMessagesTick, { jitter: 20 * MIN, startAfter: 6 * MIN });
every("linkedin", 6 * 60 * MIN, linkedinTick, { jitter: 45 * MIN, startAfter: 2 * MIN });
// A login just sent from the app: read once now rather than at the next scheduled run.
setOnConnected((s) => {
  const first = s === "linkedin" ? linkedinTick : xTick;
  void first().then((r) => log(`${s} connected: ${JSON.stringify(r)}`)).catch((err) => log(`${s} first read failed: ${err}`));
});
// The bot starts as soon as a chat is linked (from the CLI or the dashboard's Connect Telegram).
let botStarted = false;
const startBot = () => {
  if (botStarted || !telegramReady()) return botStarted;
  botStarted = true;
  void telegramLoop();
  return true;
};
if (!startBot()) {
  log("Telegram not linked yet; the bot starts once it is. Run: npm run jh -- telegram:link");
  const check = setInterval(() => { if (startBot()) { clearInterval(check); log("Telegram linked; bot started"); } }, MIN);
}
