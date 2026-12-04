import type { Page } from "playwright";
import { kvGet, kvSet, logEvent } from "../db/index.ts";
import { markLoggedOut, markReadOk } from "./connections.ts";
import { withBrowser } from "./linkedin.ts";
import type { XPost, XUser } from "./x.ts";

/**
 * X through the person's own signed-in session, for people without API keys. The same functions
 * as the API reader in x.ts, so the X pipeline can use either. Read-only, at a person's pace, with
 * a daily cap on pages. Posts are read from the page's text, not CSS classes, where it can be.
 */

export class XBrowserUnavailable extends Error {}
/** Today's page cap is spent; the next scan picks up tomorrow. */
export class XBrowserDailyCap extends Error {}

export const X_BROWSER_LIMITS = { pagesPerDay: 30, minDelayMs: 3000, maxDelayMs: 8000, scrolls: 3 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pause = () => sleep(X_BROWSER_LIMITS.minDelayMs + Math.random() * (X_BROWSER_LIMITS.maxDelayMs - X_BROWSER_LIMITS.minDelayMs));
const dayKey = () => `xBrowser.pages.${new Date().toISOString().slice(0, 10)}`;
export const pagesToday = () => Number(kvGet(dayKey()) ?? 0);

type Post = XPost & { author?: XUser };

async function openX(page: Page, url: string): Promise<void> {
  if (pagesToday() >= X_BROWSER_LIMITS.pagesPerDay) throw new XBrowserDailyCap(`X daily page limit reached (${X_BROWSER_LIMITS.pagesPerDay})`);
  kvSet(dayKey(), String(pagesToday() + 1));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await pause();
  if (/\/(i\/flow\/login|login|logout|account\/access)/.test(new URL(page.url()).pathname)) {
    markLoggedOut("x");
    throw new XBrowserUnavailable("X is logged out. Connect it again on the dashboard, under Setup, LinkedIn and X.");
  }
  markReadOk("x");
  // Posts render after the page shell; a page with none (an empty list) just times out quietly.
  await page.locator('article[data-testid="tweet"]').first().waitFor({ timeout: 15_000 }).catch(() => {});
}

/** Reads every post card on the page. Passed as a string so the build adds nothing the page lacks. */
async function readArticles(page: Page): Promise<Post[]> {
  const raw = (await page.evaluate(`(() => {
    const out = [];
    for (const a of Array.from(document.querySelectorAll('article[data-testid="tweet"]'))) {
      const time = a.querySelector('time');
      const link = time && time.closest('a[href*="/status/"]');
      const m = link && link.getAttribute('href').match(/^\\/([A-Za-z0-9_]{1,15})\\/status\\/(\\d+)/);
      if (!m) continue;
      const textEl = a.querySelector('[data-testid="tweetText"]');
      const nameEl = a.querySelector('[data-testid="User-Name"]');
      const nameParts = nameEl ? Array.from(nameEl.querySelectorAll('span')).map((s) => s.textContent.trim()).filter(Boolean) : [];
      const urls = textEl ? Array.from(textEl.querySelectorAll('a[href]')).map((l) => ({ href: l.href, text: l.textContent.replace(/…$/, '') })).filter((l) => /^https?:/.test(l.href) && !/^https?:\\/\\/(www\\.)?(x|twitter)\\.com\\//.test(l.href)) : [];
      const reply = a.querySelector('[data-testid="reply"]');
      out.push({
        id: m[2], username: m[1], name: nameParts.find((p) => !p.startsWith('@')) || m[1],
        text: textEl ? textEl.innerText : '', at: time.getAttribute('datetime'), urls,
        replies: reply ? Number((reply.getAttribute('aria-label') || '').replace(/[^0-9]/g, '')) || 0 : 0,
      });
    }
    return out;
  })()`)) as { id: string; username: string; name: string; text: string; at: string | null; urls: { href: string; text: string }[]; replies: number }[];
  return raw.map((r) => ({
    id: r.id,
    text: r.text,
    author_id: r.username,
    created_at: r.at ?? undefined,
    entities: { urls: r.urls.map((u) => ({ expanded_url: /^https?:\/\//.test(u.text) ? u.text : u.href })) },
    public_metrics: { reply_count: r.replies },
    author: { id: r.username, username: r.username, name: r.name },
  }));
}

/** Opens a page and reads its posts, scrolling a little for more. */
async function readList(url: string, scrolls = X_BROWSER_LIMITS.scrolls): Promise<Post[]> {
  return withBrowser(async (ctx) => {
    const page = await ctx.newPage();
    try {
      await openX(page, url);
      const all = new Map<string, Post>();
      for (let i = 0; i <= scrolls; i++) {
        const before = all.size;
        for (const p of await readArticles(page)) if (!all.has(p.id)) all.set(p.id, p);
        if (i > 0 && all.size === before) break;
        await page.mouse.wheel(0, 2200);
        await sleep(1200 + Math.random() * 900);
      }
      logEvent("x.browser", new URL(url).pathname.replace(/\d{6,}/g, ":id"), { posts: all.size });
      return [...all.values()];
    } finally {
      await page.close();
    }
  });
}

const newer = (id: string, sinceId?: string) => !sinceId || BigInt(id) > BigInt(sinceId);
const newest = (posts: Post[]) => posts.reduce<string | undefined>((m, p) => (!m || BigInt(p.id) > BigInt(m) ? p.id : m), undefined);

/** My bookmarks, newest first, stopping at the first one already seen. */
export async function bookmarks(isKnown: (id: string) => boolean, maxPages = 2): Promise<Post[]> {
  const posts = await readList("https://x.com/i/bookmarks", maxPages * 2);
  const out: Post[] = [];
  for (const p of posts) {
    if (isKnown(p.id)) break;
    out.push(p);
  }
  return out;
}

/** The latest posts matching a search, newer than `sinceId`. */
export async function searchRecent(query: string, sinceId?: string, max = 25) {
  const posts = (await readList(`https://x.com/search?${new URLSearchParams({ q: query, f: "live", src: "typed_query" })}`)).filter((p) => newer(p.id, sinceId)).slice(0, max);
  return { posts, newestId: newest(posts) };
}

/** In the browser an account is its handle, so this needs no page. */
export async function userByName(username: string): Promise<XUser> {
  const u = username.replace(/^@/, "");
  return { id: u, username: u, name: u };
}

/** An account's own new posts (not reposts or replies), newer than `sinceId`. */
export async function userPosts(username: string, sinceId?: string, max = 10) {
  const posts = (await readList(`https://x.com/${encodeURIComponent(username)}`, 1))
    .filter((p) => p.author?.username.toLowerCase() === username.toLowerCase() && newer(p.id, sinceId))
    .slice(0, max);
  return { posts, newestId: newest(posts) };
}

/** One post with its thread: the first card on a post's page is the post itself. */
async function threadPage(id: string, scrolls: number): Promise<{ root: Post | null; rest: Post[] }> {
  const posts = await readList(`https://x.com/i/status/${id}`, scrolls);
  const root = posts.find((p) => p.id === id) ?? null;
  return { root, rest: posts.filter((p) => p.id !== id) };
}

export async function post(id: string): Promise<Post | null> {
  const { root } = await threadPage(id, 0);
  return root ? { ...root, conversation_id: id } : null;
}

/** New replies under a post, newer than `sinceId`. */
export async function replies(conversationId: string, sinceId?: string, max = 50) {
  const { rest } = await threadPage(conversationId, X_BROWSER_LIMITS.scrolls);
  const posts = rest.filter((p) => newer(p.id, sinceId)).slice(0, max).map((p) => ({ ...p, conversation_id: conversationId }));
  return { posts, newestId: newest(posts) };
}
