/**
 * The query layer of the freshness sample (row D22): ONE read-only `REPEATABLE READ` transaction on one session, in UTC, with `jb.as_of` set to the sample's clock, so the visibility rule
 * (`visible_postings`, principle 6) is evaluated at the sample's own instant and every figure comes from one snapshot. It WRITES nothing (the transaction is `READ ONLY`: a test compares the
 * `xmin` of every row of every table before and after).
 *
 * Two statements, whatever the data (a test pins the count): (1) every visible posting's id and source, in id order; (2) the columns the check needs for the 50 that were drawn. Membership in
 * the sample comes from `visible_postings` ONLY: the second statement joins `postings` and `boards` BY the id the view gave, to read what the view leaves out on purpose (the ATS's own
 * posting id, the board's host and slug, `last_seen_at`, the last accepted job count); it can never add a posting the view did not show. The draw itself is `stratifiedSample`, a pure seeded
 * shuffle: no `random()`, no ordering by the database's whim.
 *
 * No `pg` import (the client is a structural interface), no clock (`now` is injected), no environment.
 */
import { stratifiedSample } from './select.ts';
import { isoWeek } from './shuffle.ts';
import { SAMPLE_SIZE, type SampledPosting } from './types.ts';
import { hostOfUrl, publicApplyUrl } from './url.ts';

/** What the loader needs of a connection: ONE session (a `pg.Client`), never a pool. */
export interface SampleClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

/** One statement longer than this fails the load. */
export const STATEMENT_TIMEOUT_MS = 30_000;

/** The statement that opens the snapshot: read only, repeatable read, UTC, bounded, and the view's own clock set to the sample's. `asOf` is an ISO instant from `Date.toISOString()`. */
export const beginStatement = (asOf: string): string =>
  `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL TIME ZONE 'UTC'; SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}; SET LOCAL lock_timeout = 2000; SET LOCAL jb.as_of = '${asOf}'`;

export const CANDIDATES_SQL = `SELECT v.posting_id::text AS posting_id, v.source AS ats FROM visible_postings v ORDER BY v.posting_id`;

export const DETAILS_SQL = `
SELECT v.posting_id::text AS posting_id, v.board_id::text AS board_id, v.source AS ats, b.host, b.slug, p.external_id,
       coalesce(v.apply_url, v.url) AS link, p.last_seen_at, v.verified_at, b.last_job_count
  FROM visible_postings v
  JOIN postings p ON p.id = v.posting_id
  JOIN boards b ON b.id = v.board_id
 WHERE v.posting_id = ANY($1::bigint[])
 ORDER BY v.posting_id`;

// Strict readers: a column of the wrong type fails the load loudly instead of becoming a made-up value.
function whole(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new RangeError('column is not a non-negative safe integer');
  return n;
}
function text(value: unknown): string {
  if (typeof value !== 'string' || value === '') throw new TypeError('column is not text');
  return value;
}
function instant(value: unknown): string {
  const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
  if (date === null || Number.isNaN(date.getTime())) throw new RangeError('column is not an instant');
  return date.toISOString();
}

export interface LoadedSample {
  readonly rows: readonly SampledPosting[];
  readonly visibleCount: number;
  /** Fewer visible postings than the size: all of them are in `rows`. */
  readonly sampledAll: boolean;
  readonly seed: string;
}

export interface LoadOptions {
  /** The clock of the sample: the clock of the visibility rule too. */
  readonly now: Date;
  /** Default: the ISO week of `now`. */
  readonly seed?: string;
  /** Default and ceiling: 50. */
  readonly size?: number;
}

export async function loadSample(client: SampleClient, options: LoadOptions): Promise<LoadedSample> {
  const size = Math.min(options.size ?? SAMPLE_SIZE, SAMPLE_SIZE);
  if (!Number.isInteger(size) || size < 1) throw new RangeError('the sample size must be a whole number from 1 to 50');
  const seed = options.seed ?? isoWeek(options.now);
  // `now` came from a Date: `toISOString()` is digits, dashes, colons, `T`, `.` and `Z`, so it is safe in a `SET` (an invalid Date throws here, before any statement).
  const asOf = options.now.toISOString();
  try {
    await client.query(beginStatement(asOf));
    const candidates = (await client.query(CANDIDATES_SQL)).rows.map((row) => ({ postingId: whole(row.posting_id), ats: text(row.ats) }));
    const { chosen, sampledAll } = stratifiedSample(candidates, size, seed);
    if (chosen.length === 0) return { rows: [], visibleCount: candidates.length, sampledAll, seed };
    const details = (await client.query(DETAILS_SQL, [chosen.map((candidate) => candidate.postingId)])).rows;
    if (details.length !== chosen.length) throw new Error('the visible set changed inside one snapshot');
    const rows = details.map((row): SampledPosting => {
      const link = row.link === null ? null : text(row.link);
      return {
        postingId: whole(row.posting_id),
        boardId: whole(row.board_id),
        ats: text(row.ats),
        host: text(row.host),
        slug: text(row.slug),
        externalId: text(row.external_id),
        applyHost: hostOfUrl(link),
        applyUrl: publicApplyUrl(link),
        lastSeenAt: instant(row.last_seen_at),
        boardLastHealthyAt: instant(row.verified_at),
        boardLastJobCount: row.last_job_count === null ? null : whole(row.last_job_count),
      };
    });
    return { rows, visibleCount: candidates.length, sampledAll, seed };
  } finally {
    // A read-only transaction has nothing to commit; ROLLBACK is valid in any state and drops the `SET LOCAL`s.
    await client.query('ROLLBACK').catch(() => undefined);
  }
}
