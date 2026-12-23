/**
 * Card counts (row D9b, contracts C1 "Card identity", AC-R3, AC-R6): the REFERENCE semantics D14a (the snapshot builder) and
 * the web fixture must equal. They read `visible_postings` ONLY (principle 6, architecture §3), so every visibility rule
 * (classified, enabled role, confidence, board younger than 8 h at `jb_as_of()`, tier, robots, company) is applied before a
 * member counts, and the stale member of a multi-location cluster simply is not in the view: the card stays while it has
 * another fresh member and is gone when it has none.
 *
 * The clock is the session's `jb.as_of` setting (`jb_as_of()`, GB-12): the caller sets it (tests) or leaves it unset (now).
 *
 * CARD ID CONTRACT (D9b-5, for D14a; the web fixture's `card_id` stays opaque): a persisted `cluster_key` is `c{smallest id}`
 * and always starts with `c`. A visible row whose `cluster_key` is still NULL (clustering has not run for it yet, or a commit
 * reopened it) is its own card with the id `u{posting_id}`: the prefix `u` means "unassigned", so it can never be equal to a
 * persisted key, and a stale `c...` that another member still carries can never absorb it. Never dropped, never merged. IDS
 * ARE STRINGS: `bigint` ids stay text (D9b-3).
 */
import type { ClusterClient } from './types.ts';
import { UNASSIGNED_KEY_PREFIX } from './types.ts';

export interface CardFilter {
  readonly companyId?: number;
  readonly roleFamily?: string;
  readonly role?: string;
}

/** The card id of a visible row: its cluster key, else `u{posting_id}` (never a persisted key). */
const CARD_ID = `coalesce(cluster_key, '${UNASSIGNED_KEY_PREFIX}' || posting_id::text)`;

const FILTER = `($1::bigint IS NULL OR company_id = $1) AND ($2::text IS NULL OR role_family = $2) AND ($3::text IS NULL OR role = $3)`;
const params = (filter: CardFilter): unknown[] => [filter.companyId ?? null, filter.roleFamily ?? null, filter.role ?? null];

/** Distinct cards among the visible members that pass the filter. An empty result is 0. */
export async function countCards(client: ClusterClient, filter: CardFilter = {}): Promise<number> {
  const result = await client.query(`SELECT count(DISTINCT ${CARD_ID})::int AS cards FROM visible_postings WHERE ${FILTER}`, params(filter));
  return Number(result.rows[0]?.cards ?? 0);
}

export interface CompanyCard {
  readonly cardId: string;
  /** Visible (fresh) member ids of the card, ascending, as decimal text (`bigint` ids never become numbers). */
  readonly memberIds: readonly string[];
}

/** The company's cards, each with its fresh member ids ascending; cards ordered by their smallest fresh member. */
export async function cardsOfCompany(client: ClusterClient, companyId: number): Promise<CompanyCard[]> {
  const result = await client.query(
    `SELECT ${CARD_ID} AS card_id, array_agg(posting_id::text ORDER BY posting_id) AS member_ids
     FROM visible_postings WHERE company_id = $1 GROUP BY 1 ORDER BY min(posting_id)`,
    [companyId],
  );
  return result.rows.map((row) => ({ cardId: String(row.card_id), memberIds: row.member_ids as string[] }));
}
