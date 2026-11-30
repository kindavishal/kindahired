import { BOARD_LABEL, boardUrl, parseBoard, readBoard, slugGuesses, type Board, type BoardType, type Fetch, type Posting } from "../pipeline/boards.ts";

/**
 * The landing page's search: a quick, public look at a company, a job board or a job link, so a
 * visitor sees real numbers before asking for early access.
 *
 * It only ever calls the six job boards' public APIs. A pasted link is read for a board name, and
 * never fetched, so the hub can't be pointed at anything else.
 */

export type Peek =
  | { kind: "company"; query: string; company: string; board: BoardType; boardLabel: string; boardUrl: string; open: number; remote: number; newThisWeek: number; teams: string[]; latest: PeekRole[]; role: PeekRole | null }
  | { kind: "board"; query: string; board: string; what: string }
  | { kind: "link"; query: string; host: string; what: string }
  | { kind: "none"; query: string };

export interface PeekRole { title: string; location: string | null; url: string; postedDaysAgo: number | null }

// Boards and sites a visitor might type by name. What kindahired does with each.
const NAMED: [RegExp, string, string][] = [
  [/^linked ?in$/i, "LinkedIn", "kindahired reads your LinkedIn messages and saved jobs, and finds who you know at each company."],
  [/^(x|twitter)$/i, "X", "kindahired reads hiring posts on X: the ones you bookmark, threads you send it and people you choose to watch."],
  [/^gmail$|^e-?mail$/i, "Gmail", "kindahired reads recruiter emails, application updates and interview invites, without being able to send anything."],
  [/^indeed$/i, "Indeed", "Paste any Indeed job link and kindahired finds the company's own board and the people behind the role."],
  [/^wellfound$|^angel ?list$/i, "Wellfound", "Paste a Wellfound job link and kindahired pulls the role, the salary range and who to reach at the startup."],
  [/^naukri$/i, "Naukri", "Paste a Naukri job link and kindahired finds the company's own board and the people behind the role."],
  [/^glassdoor$/i, "Glassdoor", "Paste a Glassdoor job link and kindahired finds the company's own board and the people behind the role."],
  [/^workday$/i, "Workday", "Paste a Workday job link and kindahired reads the role and gets your resume and cover note ready."],
  [/^(greenhouse|lever|ashby|workable|smart ?recruiters|recruitee)$/i, "", "kindahired watches companies' boards here directly and tells you about a new role within hours of it going live."],
];

const squash = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").replace(/\b(inc|llc|ltd|labs?|ai|technologies|the)\b/g, " ").replace(/\s+/g, "");
const nameFromSlug = (slug: string) => slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function daysAgo(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / 86_400_000));
}

function summarise(query: string, board: Board, name: string | null, postings: Posting[], link: string | null, now: number): Peek {
  const role = (p: Posting): PeekRole => ({ title: p.title, location: p.location, url: p.url, postedDaysAgo: daysAgo(p.publishedAt, now) });
  const sorted = [...postings].sort((a, b) => (Date.parse(b.publishedAt ?? "") || 0) - (Date.parse(a.publishedAt ?? "") || 0));
  const counts = new Map<string, number>();
  for (const p of postings) if (p.department) counts.set(p.department, (counts.get(p.department) ?? 0) + 1);
  // A link to one posting: find it by the id in the link.
  const picked = link ? postings.find((p) => p.id && link.includes(p.id)) ?? null : null;
  return {
    kind: "company", query, company: name ?? nameFromSlug(board.slug), board: board.type, boardLabel: BOARD_LABEL[board.type], boardUrl: boardUrl(board),
    open: postings.length,
    remote: postings.filter((p) => p.remote === true || /remote/i.test(p.location ?? "")).length,
    newThisWeek: postings.filter((p) => (daysAgo(p.publishedAt, now) ?? 99) <= 7).length,
    teams: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t),
    latest: sorted.slice(0, 4).map(role),
    role: picked ? role(picked) : null,
  };
}

export async function peek(raw: string, f: Fetch = fetch, now = Date.now()): Promise<Peek> {
  const query = raw.trim().slice(0, 300);
  if (!query) return { kind: "none", query };

  const named = NAMED.find(([re]) => re.test(query));
  if (named) return { kind: "board", query, board: named[1] || query.replace(/\b\w/g, (c) => c.toUpperCase()), what: named[2] };

  const looksLikeLink = /^https?:\/\//i.test(query) || /^[\w-]+(\.[\w-]+)+\//.test(query) || /\.(com|io|co|ai|in|org|net|dev|app)(\/|$)/i.test(query);
  if (looksLikeLink) {
    const board = parseBoard(query);
    if (board) {
      const r = await readBoard(board, f).catch(() => null);
      if (r) return summarise(query, board, r.name, r.postings, query, now);
    }
    let host = query;
    try { host = new URL(/^https?:/i.test(query) ? query : `https://${query}`).hostname.replace(/^www\./, ""); } catch { /* keep the text */ }
    const site = /linkedin\./.test(host) ? "a LinkedIn job" : /indeed\./.test(host) ? "an Indeed job" : /wellfound\./.test(host) ? "a Wellfound job" : /naukri\./.test(host) ? "a Naukri job" : /myworkdayjobs\./.test(host) ? "a Workday job" : `a page on ${host}`;
    return { kind: "link", query, host, what: `That's ${site}. Once you're in, kindahired reads the full post, finds the company's own board, and shows who you know there.` };
  }

  // A company name: try its likely board names on the four boards that answer by name. Only a
  // board with open roles counts, and one that gives a name must give this one.
  const types: BoardType[] = ["greenhouse", "ashby", "lever", "workable"];
  for (const slug of slugGuesses(query).slice(0, 3)) {
    const tries = await Promise.all(types.map(async (type) => {
      const r = await readBoard({ type, slug }, f).catch(() => null);
      return r && r.postings.length > 0 && (!r.name || squash(r.name) === squash(query)) ? { board: { type, slug }, r } : null;
    }));
    const hit = tries.find(Boolean);
    if (hit) return summarise(query, hit.board, hit.r.name ?? query, hit.r.postings, null, now);
  }
  return { kind: "none", query };
}

/** Small guard for a public route: answers cached for a while, and a cap per address per minute. */
export function peekService(f: Fetch = fetch, opts: { perMinute?: number; cacheMs?: number } = {}) {
  const perMinute = opts.perMinute ?? 8, cacheMs = opts.cacheMs ?? 10 * 60_000;
  const cache = new Map<string, { at: number; value: Peek }>();
  const hits = new Map<string, number[]>();
  return {
    async ask(q: string, ip: string, now = Date.now()): Promise<Peek | "slow down"> {
      const key = q.trim().toLowerCase();
      const cached = cache.get(key);
      if (cached && now - cached.at < cacheMs) return cached.value;
      const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= perMinute) return "slow down";
      hits.set(ip, [...recent, now]);
      const value = await peek(q, f, now);
      if (cache.size > 500) cache.delete(cache.keys().next().value!);
      cache.set(key, { at: now, value });
      return value;
    },
  };
}
