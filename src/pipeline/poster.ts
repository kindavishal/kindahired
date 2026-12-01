import { get } from "../db/index.ts";
import type { Opportunity } from "../db/opportunities.ts";

/**
 * Who put a role in front of me. A role a person posted (a founder, hiring manager, recruiter or
 * someone on the team) or a contact sent me ranks above one found on a job board, and says who.
 * Old roles have no poster and look as they always did.
 */

export const POSTER_KINDS = ["founder", "hiring_manager", "recruiter", "employee", "contact", "board"] as const;
export type PosterKind = (typeof POSTER_KINDS)[number];

/** Kinds that mean a person, not a board or an aggregator account. */
const PEOPLE = new Set<string>(["founder", "hiring_manager", "recruiter", "employee", "contact"]);

const KIND_LABEL: Record<string, string> = {
  founder: "founder", hiring_manager: "hiring manager", recruiter: "recruiter", employee: "on the team", contact: "someone you know",
};

export interface Poster {
  kind: PosterKind;
  contactId: number | null;
  name: string | null;
  /** Their job title, short. Null when unknown. */
  title: string | null;
}

export const isPersonKind = (kind: string | null | undefined): boolean => !!kind && PEOPLE.has(kind);
export const fromPeople = (o: Pick<Opportunity, "poster_kind">): boolean => isPersonKind(o.poster_kind);
export const kindLabel = (kind: string): string => KIND_LABEL[kind] ?? kind.replace(/_/g, " ");

/** A contact's title as a chip shows it: the first clause of a bio, not the whole thing. */
export function shortTitle(title: string | null | undefined, max = 48): string | null {
  const t = title?.split(/\s*(?:[|•·\n]| - | — |\. )\s*/)[0]?.trim().replace(/[.,;:]+$/, "");
  if (!t) return null;
  return t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, "") + "…";
}

/** The poster of a role, with their contact's name and title. Null for board roles and old rows. */
export function posterOf(o: Pick<Opportunity, "poster_kind" | "poster_contact_id">): Poster | null {
  if (!o.poster_kind) return null;
  const c = o.poster_contact_id
    ? get<{ name: string; title: string | null }>("SELECT name, title FROM contacts WHERE id = $id", { id: o.poster_contact_id })
    : undefined;
  return { kind: o.poster_kind as PosterKind, contactId: o.poster_contact_id ?? null, name: c?.name ?? null, title: shortTitle(c?.title) };
}

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

/** "Mira · Head of DevRel", or "Mira · founder" when there's no title. Null for a board role. */
export function posterChip(p: Poster | null): string | null {
  if (!p || !isPersonKind(p.kind) || !p.name) return null;
  return `${firstName(p.name)} · ${p.title ?? kindLabel(p.kind)}`;
}

/** Roles from people first, keeping the order within each group. */
export function peopleFirst<T extends Pick<Opportunity, "poster_kind">>(list: T[]): T[] {
  return [...list.filter(fromPeople), ...list.filter((o) => !fromPeople(o))];
}

/**
 * Poster fields to write when a role arrives again from somewhere. A person never gives way to
 * a board, and the first person to post or send a role keeps the credit.
 */
export function posterUpdate(
  existing: Pick<Opportunity, "poster_kind"> | undefined,
  incoming: { poster_kind?: string | null; poster_contact_id?: number | null },
): { poster_kind?: string; poster_contact_id?: number | null } {
  if (!incoming.poster_kind) return {};
  if (existing && isPersonKind(existing.poster_kind)) return {};
  if (existing?.poster_kind && !isPersonKind(incoming.poster_kind)) return {};
  return { poster_kind: incoming.poster_kind, poster_contact_id: incoming.poster_contact_id ?? null };
}

/** The role page's source line, in words: "Sent by Jonas Weber", "Posted by Mira Shah, Head of DevRel (founder)". */
export function posterText(p: Poster | null): string | null {
  if (!p?.name || !isPersonKind(p.kind)) return null;
  if (p.kind === "contact") return `Sent by ${p.name}${p.title ? `, ${p.title}` : ""}`;
  return `Posted by ${p.name}${p.title ? `, ${p.title}` : ""} (${kindLabel(p.kind)})`;
}
