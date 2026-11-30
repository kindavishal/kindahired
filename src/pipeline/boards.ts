/**
 * Public job boards: which board a link points at, a board's open postings, and likely board names
 * for a company. Plain HTTP and no database, so both the engine and the hub can use it.
 */

export type BoardType = "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters" | "recruitee";
export interface Board { type: BoardType; slug: string }

export interface Posting {
  id: string;
  title: string;
  url: string;
  applyUrl: string | null;
  location: string | null;
  remote: boolean | null;
  department: string | null;
  publishedAt: string | null;
}

export const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const BOARD_LABEL: Record<BoardType, string> = {
  greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", workable: "Workable", smartrecruiters: "SmartRecruiters", recruitee: "Recruitee",
};

export function boardUrl(b: Board): string {
  return {
    greenhouse: `https://job-boards.greenhouse.io/${b.slug}`,
    lever: `https://jobs.lever.co/${b.slug}`,
    ashby: `https://jobs.ashbyhq.com/${b.slug}`,
    workable: `https://apply.workable.com/${b.slug}/`,
    smartrecruiters: `https://jobs.smartrecruiters.com/${b.slug}`,
    recruitee: `https://${b.slug}.recruitee.com/`,
  }[b.type];
}

/** The board a link points at, from a board page, a posting on it, or an embed's script URL. */
export function parseBoard(text: string): Board | null {
  const patterns: [BoardType, RegExp][] = [
    ["greenhouse", /(?:job-)?boards(?:-api)?(?:\.eu)?\.greenhouse\.io\/(?:v1\/boards\/|embed\/job_board(?:\/js)?\?for=)?([a-z0-9_-]+)/i],
    ["greenhouse", /greenhouse\.io\/embed\/job_board(?:\/js)?\?for=([a-z0-9_-]+)/i],
    ["lever", /jobs\.(?:eu\.)?lever\.co\/([a-z0-9_.-]+)/i],
    ["lever", /api\.lever\.co\/v0\/postings\/([a-z0-9_.-]+)/i],
    ["ashby", /jobs\.ashbyhq\.com\/([a-z0-9_.%-]+)/i],
    ["ashby", /api\.ashbyhq\.com\/posting-api\/job-board\/([a-z0-9_.%-]+)/i],
    ["workable", /apply\.workable\.com\/(?!api\b|j\/)([a-z0-9_-]+)/i],
    ["workable", /([a-z0-9-]+)\.workable\.com/i],
    ["smartrecruiters", /(?:jobs|careers)\.smartrecruiters\.com\/([a-z0-9_-]+)/i],
    ["recruitee", /([a-z0-9-]+)\.recruitee\.com/i],
  ];
  // Embeds name the board in a query; check those first so "embed" isn't read as the slug.
  const ordered = [...patterns].sort((a, b) => Number(/for=/.test(String(b[1]))) - Number(/for=/.test(String(a[1]))));
  for (const [type, re] of ordered) {
    const m = text.match(re);
    const slug = m?.[1]?.replace(/\.$/, "");
    if (slug && !/^(embed|www|jobs|api|apply|careers|app)$/i.test(slug)) return { type, slug: decodeURIComponent(slug) };
  }
  return null;
}

const iso = (x: unknown) => {
  if (x == null || x === "") return null;
  const d = new Date(typeof x === "number" ? x : String(x));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** The board's open postings, or null if the board doesn't exist. */
export async function readBoard(b: Board, f: Fetch = fetch): Promise<{ name: string | null; postings: Posting[] } | null> {
  const get = async (url: string) => {
    const res = await f(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    if (res.status === 404 || res.status === 410) return null;
    if (!res.ok) throw new Error(`${BOARD_LABEL[b.type]} answered ${res.status}`);
    return res.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const s = encodeURIComponent(b.slug);
  switch (b.type) {
    case "greenhouse": {
      const d = await get(`https://boards-api.greenhouse.io/v1/boards/${s}/jobs`);
      if (!d) return null;
      const meta = await get(`https://boards-api.greenhouse.io/v1/boards/${s}`).catch(() => null);
      return {
        name: meta?.name ?? null,
        postings: (d.jobs ?? []).map((j: any) => ({
          id: String(j.id), title: j.title, url: j.absolute_url, applyUrl: null, location: j.location?.name ?? null,
          remote: /remote/i.test(j.location?.name ?? "") || null, department: null, publishedAt: iso(j.first_published ?? j.updated_at),
        })),
      };
    }
    case "lever": {
      const d = await get(`https://api.lever.co/v0/postings/${s}?mode=json`);
      if (!d || !Array.isArray(d)) return null;
      return {
        name: null,
        postings: d.map((j: any) => ({
          id: j.id, title: j.text, url: j.hostedUrl, applyUrl: j.applyUrl ?? null, location: j.categories?.location ?? null,
          remote: j.workplaceType ? j.workplaceType === "remote" : null, department: j.categories?.team ?? j.categories?.department ?? null,
          publishedAt: iso(j.createdAt),
        })),
      };
    }
    case "ashby": {
      const d = await get(`https://api.ashbyhq.com/posting-api/job-board/${s}`);
      if (!d) return null;
      return {
        name: null,
        postings: (d.jobs ?? []).filter((j: any) => j.isListed !== false).map((j: any) => ({
          id: j.id, title: j.title, url: j.jobUrl, applyUrl: j.applyUrl ?? null, location: j.location ?? null,
          remote: typeof j.isRemote === "boolean" ? j.isRemote : null, department: j.department ?? null, publishedAt: iso(j.publishedAt),
        })),
      };
    }
    case "workable": {
      const d = await get(`https://apply.workable.com/api/v1/widget/accounts/${s}`);
      if (!d || !Array.isArray(d.jobs)) return null;
      return {
        name: d.name ?? null,
        postings: d.jobs.map((j: any) => ({
          id: j.shortcode, title: j.title, url: j.shortlink ?? j.url, applyUrl: j.application_url ?? null,
          location: [j.city, j.country].filter(Boolean).join(", ") || null, remote: typeof j.telecommuting === "boolean" ? j.telecommuting : null,
          department: j.department || null, publishedAt: iso(j.published_on ?? j.created_at),
        })),
      };
    }
    case "smartrecruiters": {
      const postings: Posting[] = [];
      let name: string | null = null;
      for (let offset = 0; offset < 1000; offset += 100) {
        const d = await get(`https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=100&offset=${offset}`);
        if (!d) return null;
        for (const j of d.content ?? []) {
          name ??= j.company?.name ?? null;
          postings.push({
            id: String(j.id), title: j.name, url: `https://jobs.smartrecruiters.com/${b.slug}/${j.id}`, applyUrl: null,
            location: [j.location?.city, j.location?.country].filter(Boolean).join(", ") || null,
            remote: typeof j.location?.remote === "boolean" ? j.location.remote : null, department: j.department?.label ?? null,
            publishedAt: iso(j.releasedDate),
          });
        }
        if ((d.content ?? []).length < 100) break;
      }
      // An unknown company answers with an empty list rather than 404.
      return postings.length || name ? { name, postings } : null;
    }
    case "recruitee": {
      const d = await get(`https://${s}.recruitee.com/api/offers/`);
      if (!d || !Array.isArray(d.offers)) return null;
      return {
        name: null,
        postings: d.offers.filter((j: any) => !j.status || j.status === "published").map((j: any) => ({
          id: String(j.id), title: j.title, url: j.careers_url, applyUrl: j.careers_apply_url ?? null, location: j.location ?? null,
          remote: typeof j.remote === "boolean" ? j.remote : null, department: j.department ?? null, publishedAt: iso(j.published_at ?? j.created_at),
        })),
      };
    }
  }
}

/** Likely board names for a company: "Arize AI" → arizeai, arize-ai, arize. */
export function slugGuesses(name: string): string[] {
  const words = name.toLowerCase().replace(/\(.*?\)/g, " ").replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const core = words.filter((w) => !/^(inc|llc|ltd|limited|corp|co|gmbh|the)$/.test(w));
  // The first word alone only when the rest is generic: "Arize AI" → arize, but "Applied
  // Materials" is not "applied" (that's another company).
  const generic = core.slice(1).every((w) => /^(ai|labs?|hq|app|io|inc|technologies|technology|tech|global|software|systems|group|com)$/.test(w));
  return [...new Set([core.join(""), core.join("-"), generic ? core[0] : "", words.join("")].filter((s) => s && s.length >= 2))];
}
