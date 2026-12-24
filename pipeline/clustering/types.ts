/**
 * Shapes of clustering (row D9b, contracts C4). No `pg` import: `ClusterClient` is the small structural interface a
 * `pg.Client` or a pooled client satisfies (same convention as `pipeline/commit/types.ts`).
 */

/** A connected client (NOT a pool: the recompute opens and closes its own transaction on it). `pg.Client` satisfies it. */
export interface ClusterClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

/**
 * What the pure clustering reads of ONE posting. Everything is already extracted from the row, so `clusterPostings` has no
 * database and no clock.
 *
 * IDS ARE DECIMAL STRINGS (D9b-3). `postings.id`, `boards.id` and `companies.id` are `bigint`; a JavaScript number cannot hold
 * one above 2^53 without rounding it into another row's id. They travel as the text Postgres gives (`id::text`), are compared
 * with `BigInt` where an order matters (the smallest member) and are sent back to Postgres as a text array cast to `bigint[]`.
 */
export interface ClusterMember {
  /** `postings.id` as canonical decimal text (no sign, no leading zero). Unique in one call. */
  readonly id: string;
  /** `boards.company_id`: members of different companies NEVER merge, whatever else they share. */
  readonly companyId: string;
  /** `postings.board_id`: rule (a) needs two DIFFERENT boards. */
  readonly boardId: string;
  /** `postings.requisition_id` as stored (the core trimmed it); compared trimmed, exact and case-sensitive. */
  readonly requisitionId: string | null;
  /** `apply_url`, else `url` when `apply_url` is null. Normalised by `normaliseApplyTarget`. */
  readonly applyTarget: string | null;
  /** `cleanTitle(title_raw, locations)`: the shared title cleaner of the core. Compared after `normaliseText`. */
  readonly titleClean: string;
  /**
   * The work-mode seam: the CLASSIFIED work mode (`workModeOf` in `recompute.ts`, row D10b): `remote`, `hybrid`, `onsite` or null, read by the rules of
   * `pipeline/fields/workMode.ts` from the stored title, locations and `workplace_raw`; a model-written value is not used. Compared after `normaliseText`. A null, an empty and a
   * blank-after-normalisation value all mean "not stated" and are equal to each other and to nothing else (the core stores a
   * blank `workplace_raw` as null, so the three cannot be told apart in the data either).
   */
  readonly workMode: string | null;
  /**
   * The OPAQUE key of the posting's pay: two members have the same pay exactly when the keys are equal strings (the core
   * compares keys and nothing else). The database layer builds it (`recompute.ts`): structured pay in SQL, from the stored
   * jsonb numbers, so no JavaScript number ever sees one; text-only pay from `salary_raw` (`salaryTextKey`); `'N'` for none.
   */
  readonly salaryKey: string;
  /** A non-empty description (`desc_hash` and a non-blank `desc_excerpt`); false means the posting never clusters (AC-R6). */
  readonly hasDescription: boolean;
}

/** The prefix of every PERSISTED cluster key (C1: `card_id` is the cluster id). */
export const CLUSTER_KEY_PREFIX = 'c';

/** The prefix of the card id of a visible row that has NO persisted key yet (`counts.ts`): never the same as a persisted one. */
export const UNASSIGNED_KEY_PREFIX = 'u';
