/**
 * The database layer of clustering (row D9b, contracts C4): load one company's live postings, cluster them with the pure
 * core, write `postings.cluster_key`. Thin on purpose: every decision is in `cluster.ts`.
 *
 * WHERE D15a CALLS IT: after `commitObservation` has committed a board (its postings are inserted, updated or closed), the
 * runner calls `recomputeCompanyClusters(client, companyId)` once for the company that owns the board, on its own connection
 * and transaction. It is SAFE TO CALL TWICE (and after a failed or partial run): it derives every key from the rows as they
 * are and writes only the keys that differ, so a second call over unchanged rows writes nothing (`changed: 0`). It is not
 * called from `commitObservation` (that file is untouched in D9b).
 *
 * D15a MUST RETRY A RECOMPUTE WHOSE RESULT HAS `deferred > 0` (D9b-4): a row that a commit held locked at that moment is
 * skipped, never waited for, and keeps its old key until the next recompute. Recompute never waits for a row lock, so it can
 * neither be the victim of a deadlock with a commit nor cause one (a commit may briefly wait for recompute, which holds row
 * locks only for its two write statements). The per-company advisory lock stays: it serialises recompute against recompute
 * only, and no row lock is held while it is awaited. (It is NOT given a `lock_timeout` of its own: a `SET LOCAL` would replace
 * the caller's session setting for the whole transaction, and the callers' own timeout is the right bound.)
 *
 * It needs a connected CLIENT that is NOT in a transaction (it opens its own, because the advisory lock lives for one
 * transaction). Two boards of one company committing in parallel call it for the same company: the transaction takes
 * `pg_advisory_xact_lock` keyed by the company id first, so the calls run one after the other and the second one sees the
 * first one's work.
 *
 * Which postings: lifecycle `open` and `missing` form clusters ("live"); `closed` postings are no part of any card and get a
 * NULL key. `missing` joins the clusters on purpose (the Lead's design says "open": reported): a posting missing for one
 * healthy fetch comes back with the same id (AC-F4), and if it were left out, its cluster's key (the smallest id) would change
 * for one poll and change back. The view still hides a `missing` posting, so it counts for nothing. A stale BOARD's members
 * stay in their cluster: expiry is applied at request time (C1), never here.
 *
 * It changes `cluster_key` and nothing else (never `input_hash`), and `visible_postings` exposes `cluster_key` and no other
 * clustering column, so a recompute changes which rows count as one card and never which rows are visible.
 *
 * IDS (D9b-3): `postings.id` is `bigint`. Every id is selected as text (`id::text`), kept as a string, compared with `BigInt` in
 * the core, and sent back as a text array cast to `bigint[]`. Every write also carries the company predicate (a join on
 * `boards`), so a wrong id can never touch another company's row. There is NO `ORDER BY` in the load (D9b-8): the core does
 * not depend on the order of its input; the one `ORDER BY id` below is the LOCK ORDER of the rows about to be written.
 */
import { ATS_REVISION_BLANK_PATTERN } from '../../db/schema/postings.ts';
import { cleanTitle } from '../core/normalize.ts';
import { classifyWorkMode } from '../fields/workMode.ts';
import { clusterPostings } from './cluster.ts';
import { salaryTextKey } from './constraints.ts';
import type { ClusterClient, ClusterMember } from './types.ts';

/** What `recomputeCompanyClusters` did. */
export interface RecomputeResult {
  /** Live postings of the company (open or missing) that were clustered. */
  readonly postings: number;
  /** Distinct cluster keys among them. */
  readonly clusters: number;
  /** Postings that joined another posting's cluster: `postings - clusters`. */
  readonly merged: number;
  /** Rows whose `cluster_key` was written (set or cleared). 0 on a repeat run. */
  readonly changed: number;
  /**
   * Rows that needed a write (a key to set, or a closed row's key to clear) but whose row lock was held by another
   * transaction (a commit) at that moment: skipped, still carrying their OLD key. D15a calls recompute again while this is
   * above 0. 0 on a clean run.
   */
  readonly deferred: number;
}

/** The columns the load selects (one row of `postings` joined to its board's company), as `pg` returns them. Ids are TEXT. */
export interface ClusterRow {
  readonly id: string;
  readonly board_id: string;
  readonly company_id: string;
  readonly requisition_id: string | null;
  readonly apply_url: string | null;
  readonly url: string;
  readonly title_raw: string;
  readonly location_raw: string | null;
  readonly locations_raw: readonly string[];
  readonly workplace_raw: string | null;
  /** The structured-pay key built in SQL (`LOAD_LIVE_POSTINGS_SQL`), or null when `salary` is NULL. */
  readonly salary_key: string | null;
  readonly salary_raw: string | null;
  readonly has_description: boolean;
  readonly cluster_key: string | null;
}

/**
 * THE work-mode seam (D9b-3i), switched to the CLASSIFIED work mode by row D10b: `classifyWorkMode` of `pipeline/fields/workMode.ts` over the stored
 * `title_raw`, `location_raw`, `locations_raw` and `workplace_raw` (the structured field first, then a work-mode segment of the title, then the location
 * list), as `remote`, `hybrid`, `onsite` or null. Two postings of one job whose feeds say `Remote` and `remote`, or one says `Remote` and the other only has a
 * `(Remote)` title segment, now compare EQUAL; `unspecified` and an unknown string are "not stated" (null), as a blank always was.
 *
 * It needs NO place index (that is why clustering imports this one function and no other file of `pipeline/fields/`). A work mode written by the MODEL (D13)
 * is NOT used here: clustering reads rules only, so the cluster key never depends on a paid call (backlog 223e stays open for the model value).
 *
 * D15a: the key of a posting whose classified work mode differs from the stored text it was keyed on changes when this version goes live, so it MUST recompute
 * every company after the fields version flips (`FIELD_RULES_VERSION`), with the retry for `deferred > 0` it already owes.
 */
export function workModeOf(row: Pick<ClusterRow, 'title_raw' | 'location_raw' | 'locations_raw' | 'workplace_raw'>): string | null {
  return classifyWorkMode({ titleRaw: row.title_raw, locationRaw: row.location_raw, locationsRaw: row.locations_raw, workplaceRaw: row.workplace_raw })?.value ?? null;
}

/** One loaded row to the pure member. The title is cleaned with the shared core cleaner, using the posting's own locations. */
export function memberFromRow(row: ClusterRow): ClusterMember {
  const locations = [row.location_raw, ...row.locations_raw];
  return {
    id: row.id,
    companyId: row.company_id,
    boardId: row.board_id,
    requisitionId: row.requisition_id,
    applyTarget: row.apply_url ?? row.url,
    titleClean: cleanTitle(row.title_raw, locations),
    workMode: workModeOf(row),
    // Any non-NULL `salary` object is structured pay (even with both bounds null: its currency and period still count); only a
    // NULL `salary` falls back to the text of `salary_raw`.
    salaryKey: row.salary_key ?? salaryTextKey(row.salary_raw),
    hasDescription: row.has_description,
  };
}

/**
 * The structured pay key, in SQL (D9b-7): a JSON array text of `min` and `max` as `trim_scale(numeric)` text (so `1000`,
 * `1000.00` and `1e3` are one value, and `9007199254740992` and `9007199254740993` are two), then `currency` and `period` AS
 * STORED (no case folding), with a JSON null for each missing member. JSON text cannot be ambiguous (strings are quoted and
 * escaped), so no value can look like a delimiter. The `S` prefix keeps the family apart from the text key (`T`) and none (`N`).
 */
export const SALARY_KEY_SQL = `
  CASE WHEN p.salary IS NULL THEN NULL
       ELSE 'S' || jsonb_build_array(trim_scale((p.salary->>'min')::numeric)::text, trim_scale((p.salary->>'max')::numeric)::text,
                                     p.salary->>'currency', p.salary->>'period')::text END`;

/**
 * ONE statement per use; NO `ORDER BY` (D9b-8). `has_description` is computed in SQL so the 8,000-character excerpts are never
 * sent: a hash, and an excerpt that is not blank by `ATS_REVISION_BLANK_PATTERN` (parameter `$2`, the exported pattern of the
 * schema, the set equal to JS `trim()`; the same rule as `hasDescriptionText`). A NULL excerpt is empty.
 */
export const LOAD_LIVE_POSTINGS_SQL = `
  SELECT p.id::text AS id, p.board_id::text AS board_id, b.company_id::text AS company_id, p.requisition_id, p.apply_url, p.url,
         p.title_raw, p.location_raw, p.locations_raw, p.workplace_raw, p.salary_raw, p.cluster_key,
         ${SALARY_KEY_SQL} AS salary_key,
         (p.desc_hash IS NOT NULL AND p.desc_excerpt IS NOT NULL AND p.desc_excerpt !~ $2::text) AS has_description
  FROM postings p
  JOIN boards b ON b.id = p.board_id
  WHERE b.company_id = $1 AND p.lifecycle IN ('open', 'missing')`;

/** The company's closed postings that still carry a key (to clear). */
export const LOAD_CLOSED_KEYED_SQL = `
  SELECT p.id::text AS id
  FROM postings p
  JOIN boards b ON b.id = p.board_id
  WHERE b.company_id = $1 AND p.lifecycle = 'closed' AND p.cluster_key IS NOT NULL`;

/**
 * The row locks the writes need, in ONE statement: `$1` the text array of ids (cast to `bigint[]`), `$2` the company. A row
 * another transaction holds is SKIPPED, never waited for (D9b-4): only the rows this returns are written. `OF p` keeps the lock
 * off `boards` (a commit locks its board row first). `FOR NO KEY UPDATE` is the lock the UPDATE itself takes and does not
 * conflict with the key-share lock a foreign-key check holds on a posting row.
 */
export const LOCK_ROWS_SQL = `
  SELECT p.id::text AS id
  FROM postings p
  JOIN boards b ON b.id = p.board_id
  WHERE p.id = ANY($1::bigint[]) AND b.company_id = $2
  ORDER BY p.id
  FOR NO KEY UPDATE OF p SKIP LOCKED`;

/** One set-based UPDATE for the locked keys that differ; it re-checks the company, the lifecycle and the old value, so a concurrent change is not overwritten. */
export const WRITE_KEYS_SQL = `
  UPDATE postings p SET cluster_key = v.key
  FROM unnest($1::bigint[], $2::text[]) AS v(id, key), boards b
  WHERE p.id = v.id AND b.id = p.board_id AND b.company_id = $3 AND p.lifecycle IN ('open', 'missing') AND p.cluster_key IS DISTINCT FROM v.key`;

/** Closed postings are no part of any card: clear a key they still carry (the locked ones; the company predicate again). */
export const CLEAR_CLOSED_SQL = `
  UPDATE postings p SET cluster_key = NULL
  FROM boards b
  WHERE b.id = p.board_id AND b.company_id = $2 AND p.id = ANY($1::bigint[]) AND p.lifecycle = 'closed' AND p.cluster_key IS NOT NULL`;

/** The advisory lock of one company, in one namespace (`hashtextextended` gives the bigint key). Held to the end of the transaction. */
export const COMPANY_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtextextended('ancora.clusters:' || $1::text, 0))`;

export async function recomputeCompanyClusters(client: ClusterClient, companyId: number): Promise<RecomputeResult> {
  await client.query('BEGIN');
  try {
    await client.query(COMPANY_LOCK_SQL, [companyId]);
    const loaded = await client.query(LOAD_LIVE_POSTINGS_SQL, [companyId, ATS_REVISION_BLANK_PATTERN]);
    const rows = loaded.rows as unknown as ClusterRow[];
    const keys = clusterPostings(rows.map(memberFromRow));

    const writeIds: string[] = [];
    const writeKeys: string[] = [];
    for (const row of rows) {
      const key = keys.get(row.id) as string;
      if (row.cluster_key !== key) {
        writeIds.push(row.id);
        writeKeys.push(key);
      }
    }
    const clearIds = (await client.query(LOAD_CLOSED_KEYED_SQL, [companyId])).rows.map((row) => row.id as string);

    let changed = 0;
    let deferred = 0;
    const wanted = [...writeIds, ...clearIds];
    if (wanted.length > 0) {
      const locked = new Set((await client.query(LOCK_ROWS_SQL, [wanted, companyId])).rows.map((row) => row.id as string));
      deferred = wanted.filter((id) => !locked.has(id)).length;
      const ids: string[] = [];
      const next: string[] = [];
      writeIds.forEach((id, index) => {
        if (locked.has(id)) {
          ids.push(id);
          next.push(writeKeys[index]);
        }
      });
      if (ids.length > 0) changed += (await client.query(WRITE_KEYS_SQL, [ids, next, companyId])).rowCount ?? 0;
      const clear = clearIds.filter((id) => locked.has(id));
      if (clear.length > 0) changed += (await client.query(CLEAR_CLOSED_SQL, [clear, companyId])).rowCount ?? 0;
    }
    await client.query('COMMIT');
    const clusters = new Set(keys.values()).size;
    return { postings: rows.length, clusters, merged: rows.length - clusters, changed, deferred };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}
