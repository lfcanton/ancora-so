/**
 * `sweepVersion` (row D10c, contract C6): write a rules version ALONGSIDE the active one. For every posting that is not `closed`, in keyset order
 * by `postings.id`, one transaction per batch: the posting's inputs go through the pure mapper (`mapper.map`) and the answers are written
 * set-based, idempotently, into `classifications` (classified and pending) or `classification_negatives` (out of scope). The sweep never touches
 * `active_policy_version`: activation is a separate, validated step (`activate.ts`).
 *
 * THE LABEL IS THE MAPPER'S (D10c-5). `sweepVersion(client, { version, mapper })` writes rows under `version` and refuses (typed, nothing written) unless
 * `version === mapper.version`, so today's rules can never be written under an older label and a model mapper (D13) brings its own. The reserved bootstrap
 * label `'0'` and the empty label are refused too: a sweep must not be able to make anything visible under the label the pointer holds before any activation.
 *
 * EVERY WRITE IS CONDITIONAL ON THE STATE IT WAS COMPUTED FROM (D10c-6, D10c-7). A batch first picks its posting ids (keyset), then, INSIDE its transaction,
 * `SELECT ... FOR SHARE SKIP LOCKED` the posting rows in id order. A row it gets is locked until the batch commits, which blocks the ingest commit's UPDATE of that
 * row, so the `input_hash` and the `lifecycle` read under the lock cannot change before the write: a posting is never classified from a hash it no longer has, and cannot
 * close between the delete of the old class row and the insert of the new one (the close waits and happens after the batch: the closed posting keeps exactly the rows of
 * the batch that committed before it, never "neither"). Whether a posting is already covered is decided from this locked state, and every INSERT / UPSERT / DELETE joins
 * `postings` on the hash it computed from and on `lifecycle <> 'closed'` as a belt on the braces.
 * THE SWEEP NEVER WAITS FOR A ROW LOCK (D10c-9). A row another transaction holds (an ingest commit in flight) is SKIPPED, not waited for: the D5b commit updates its
 * content rows and then its presence rows in different id orders, so a sweep that waited for rows in id order could close a cycle with it and Postgres could abort the
 * INGEST with 40P01. A skipped row is counted (`skippedLocked`), is NOT covered by that pass, and is picked up by the completion loop below (or reported in
 * `uncoveredAfter`, and then repaired by the next run). The only waits left are for table locks (below), taken before any row lock, and a batch that dies of a
 * deadlock (40P01) or a serialization failure (40001) in that phase is retried up to `MAX_BATCH_RETRIES` times, then fails loudly with its posting ids.
 *
 * LOCK ORDER (one rule, no cycle). Pointer row, then the gate tables (`activate.ts`, `GATE_LOCK_TABLES`: the classification tables first). A batch takes
 * `classification_negatives` and `classifications` in ROW EXCLUSIVE mode FIRST, in that order, before any row lock, so it queues behind an activation's SHARE
 * locks instead of crossing them; the ingest commit never touches the pointer or the classification tables, and the sweep never waits for a row the ingest holds.
 *
 * COMPLETENESS (D10c-6). After the keyset scan a bounded completion loop (up to `MAX_COMPLETION_PASSES`) re-scans the non-closed postings that still have no
 * current row of this version (either table, matching hash: a posting edited or created behind the cursor) and sweeps them. The result carries `passes` and
 * `uncoveredAfter`; `completed` is true only when the sweep was not aborted AND `uncoveredAfter` is 0. A sweep never reports `completed` with a posting missing.
 *
 * IDEMPOTENT (AC-P4). A write is `INSERT ... ON CONFLICT (posting_id, version) DO UPDATE ... WHERE <table>.input_hash IS DISTINCT FROM EXCLUDED.input_hash`:
 * a replay of the same inputs writes nothing, an edited posting (a new `input_hash`) updates its row, and a row that is already current is not recomputed.
 * A posting is in AT MOST ONE of the two tables per version: when its answer changes class the stale row of the other table is deleted in the same transaction.
 *
 * RESUMABLE. Every batch is its own transaction, so a crash (or an abort) leaves the committed batches valid and a rerun finishes the rest. BOUNDED MEMORY: one
 * batch of `batchSize` postings at a time (never `desc_excerpt`), and the counts. ONE SWEEP PER VERSION: a session advisory lock keyed on the version; a second
 * concurrent sweep of the same version returns `{ skipped: 'busy' }` at once and never waits. Sweeps of different versions do not exclude each other.
 *
 * DIRECT CONNECTION REQUIRED. The advisory lock is a SESSION lock that spans the batches' transactions, so the client must be a dedicated, direct (non-pooled)
 * connection, or a session-pinned one: a transaction-mode pooler (for example a Neon pooled endpoint) hands the next statement to another server session and loses
 * the lock. The sweep does not detect a pooler; D15a must give it a direct connection.
 *
 * SCOPED TO ONE BOARD (D15a). `options.scope = { boardId }` restricts the keyset scan, the completion loop and the final `uncoveredAfter` count to the postings of
 * that board; EVERYTHING ELSE IS THE SAME (the same locks, the same fences, the same batch transaction, the same label rules, the same result shape: the counts and
 * `uncoveredAfter` then describe the board, not the table). The runner calls it after each committed observation, once for the active label and once per staged
 * candidate, so a board's postings are never left without a current row (the view is fail-closed: a posting without one is invisible). The advisory lock of a scoped
 * sweep is keyed on the version AND the board, so the four shards of one run (each sweeping other boards under the same label) never answer `busy` to each other; two
 * sweeps of ONE board and version still exclude each other, and a scoped sweep does not exclude the full sweep of its version (both write only conditional, idempotent
 * rows under row locks they never wait for; the worst they can do is a 40P01/40001 batch, which is retried).
 *
 * D15a: call it from the runner after a rules or fields label changes (a candidate), and for the active label after an ingest that changed postings
 * (the same function: only the rows whose hash changed are written). It needs a connected client that is NOT inside a transaction.
 */
import type { PlaceIndex } from '../fields/places/index.ts';
import { RolloutError } from './errors.ts';
import { rulesMapper, type Mapper } from './mapper.ts';
import type { ClassificationRow, RolloutPosting } from './toClassification.ts';
import { BOOTSTRAP_VERSION, type RolloutClient } from './types.ts';

export const DEFAULT_BATCH_SIZE = 500;
const MAX_BATCH_SIZE = 5000;
/** A batch that dies of a deadlock or a serialization failure is retried this many times (so it runs at most 4 times), then the sweep fails with its posting ids. */
export const MAX_BATCH_RETRIES = 3;
/** The completion loop re-scans for postings without a current row at most this many times. */
export const MAX_COMPLETION_PASSES = 3;
const RETRYABLE = new Set(['40P01', '40001']);

export interface SweepCounts {
  /** Postings processed, once per pass that processed them. `seen = classified + pending + negative + unchanged + vanished + skippedLocked`. */
  seen: number;
  /** Rows actually WRITTEN in this run, by outcome (a replay writes none). */
  classified: number;
  pending: number;
  negative: number;
  /** Postings that already had a current row (same version, same hash, in exactly one table) under the batch's lock: not recomputed, not written. */
  unchanged: number;
  /** Postings picked but not written because they were closed (or deleted) before the batch locked them, or a write that the hash fence refused. */
  vanished: number;
  /** Postings picked and still open whose row another transaction held locked (an ingest commit): skipped, NOT covered by that pass, left to a later pass. Counted once per batch that skipped them. */
  skippedLocked: number;
  /** Classified rows written in this run, per role key. */
  role: Record<string, number>;
}

export interface SweepResult extends SweepCounts {
  skipped?: undefined;
  /** True only when the sweep was not aborted AND no non-closed posting was left without a current row (`uncoveredAfter === 0`). */
  completed: boolean;
  /** How many completion passes ran after the keyset scan (0 when the scan left nothing behind). */
  passes: number;
  /** Non-closed postings without a current row of this version at the end; null when the sweep was aborted before it could count. Never hidden. */
  uncoveredAfter: number | null;
  /** Batches that were retried after a deadlock or serialization failure. */
  retries: number;
  /** True when `options.stopWhen` ended the sweep between batches (a budget, D15a-8): the batches that committed stay valid, `completed` is false and the rest is the caller's debt. */
  deadlineReached: boolean;
}

export interface SweepProgress {
  /** The last posting id of the batch that just committed. */
  readonly lastId: string;
  readonly batch: number;
  /** 0 for the keyset scan, 1 to `MAX_COMPLETION_PASSES` for a completion pass. */
  readonly pass: number;
  readonly counts: Readonly<SweepCounts>;
}

export interface SweepOptions {
  /** The version label the rows are written under. It must be `mapper.version`. */
  readonly version: string;
  readonly places: PlaceIndex;
  /** Default `rulesMapper` (label `RULES_VERSION`). D13 passes a model-assisted mapper with its own label. */
  readonly mapper?: Mapper;
  readonly batchSize?: number;
  /** Checked between batches: an aborted sweep stops after the batch in flight with `completed: false`; its committed batches stay valid. */
  readonly signal?: AbortSignal;
  /** Called after each COMMITTED batch (progress, and the seam the tests use to stop or interleave a sweep). A throw stops the sweep; the committed batches stay. */
  readonly onBatch?: (progress: SweepProgress) => void | Promise<void>;
  /**
   * D15a: only the postings of this board (a positive integer, as a number or as decimal text). Absent: the whole table, as before. The counts, the completion loop and
   * `uncoveredAfter` are then the board's own. See the header, "SCOPED TO ONE BOARD".
   */
  readonly scope?: SweepScope;
  /**
   * D15a-8: a caller's budget, as a question the sweep asks BETWEEN batches (it reads no clock itself): when it answers true the sweep stops after the batch in flight
   * with `deadlineReached: true` and `completed: false`. The committed batches stay valid; what is left is the caller's debt (the runner's detection drain finds it).
   */
  readonly stopWhen?: () => boolean;
}

export interface SweepScope {
  readonly boardId: number | string;
}

/** The advisory lock of one version's sweep, in its own namespace. Session-level (it spans the batches' transactions); `hashtextextended` gives the bigint key. */
export const SWEEP_LOCK_SQL = `SELECT pg_try_advisory_lock(hashtextextended('ancora.sweep:' || $1::text, 0)) AS locked`;
export const SWEEP_UNLOCK_SQL = `SELECT pg_advisory_unlock(hashtextextended('ancora.sweep:' || $1::text, 0))`;
/** The same for a sweep scoped to one board (`$1` the version, `$2` the board id as text): its own namespace, so a scoped sweep and the full sweep of the version never share a key. */
export const SWEEP_BOARD_LOCK_SQL = `SELECT pg_try_advisory_lock(hashtextextended('ancora.sweep.board:' || $2::text || ':' || $1::text, 0)) AS locked`;
export const SWEEP_BOARD_UNLOCK_SQL = `SELECT pg_advisory_unlock(hashtextextended('ancora.sweep.board:' || $2::text || ':' || $1::text, 0))`;

/** First statement of every batch: the table locks in the one global order (alphabetical), before any row lock. ROW EXCLUSIVE does not conflict with itself, so sweeps and inline writers never wait for each other here. */
export const LOCK_TABLES_SQL = `LOCK TABLE classification_negatives, classifications IN ROW EXCLUSIVE MODE`;

/** The next ids of the keyset scan (not locked: the batch locks them in its own transaction). */
/** `ORDER BY p.id` is qualified on purpose: a bare `ORDER BY id` would sort by the OUTPUT column `id::text AS id`, that is, as TEXT ('10' before '9'). */
export const KEYSET_IDS_SQL = `SELECT p.id::text AS id FROM postings p WHERE p.lifecycle <> 'closed' AND p.id > $1::bigint AND ($3::bigint IS NULL OR p.board_id = $3::bigint) ORDER BY p.id LIMIT $2::int`;

/** The next non-closed postings (after the cursor) with no current row of the version in either table: what the completion loop sweeps. */
export const UNCOVERED_IDS_SQL = `
  SELECT p.id::text AS id FROM postings p
  WHERE p.lifecycle <> 'closed' AND p.id > $1::bigint AND ($4::bigint IS NULL OR p.board_id = $4::bigint)
    AND NOT EXISTS (SELECT 1 FROM classifications c WHERE c.posting_id = p.id AND c.version = $2::text AND c.input_hash = p.input_hash)
    AND NOT EXISTS (SELECT 1 FROM classification_negatives n WHERE n.posting_id = p.id AND n.version = $2::text AND n.input_hash = p.input_hash)
  ORDER BY p.id LIMIT $3::int`;

export const COUNT_UNCOVERED_SQL = `
  SELECT count(*)::int AS n FROM postings p
  WHERE p.lifecycle <> 'closed' AND ($2::bigint IS NULL OR p.board_id = $2::bigint)
    AND NOT EXISTS (SELECT 1 FROM classifications c WHERE c.posting_id = p.id AND c.version = $1::text AND c.input_hash = p.input_hash)
    AND NOT EXISTS (SELECT 1 FROM classification_negatives n WHERE n.posting_id = p.id AND n.version = $1::text AND n.input_hash = p.input_hash)`;

/**
 * The batch's rows, LOCKED: the columns the rules read (never `desc_excerpt`) of the picked ids that are still not closed, `FOR SHARE` in id order. Under this lock
 * the ingest commit cannot update these rows, so what is read here is what the writes below are computed from. In READ COMMITTED a row updated while this
 * statement waited is returned in its NEW version (or dropped when it no longer matches), so the hash and the lifecycle are always the committed latest.
 */
export const LOCK_ROWS_SQL = `
  SELECT p.id::text AS id, p.title_raw, p.department_raw, p.team_raw, p.location_raw, p.locations_raw, p.workplace_raw,
         p.employment_type_raw, p.salary, p.input_hash, co.name AS company_name
  FROM postings p
  JOIN boards b ON b.id = p.board_id
  JOIN companies co ON co.id = b.company_id
  WHERE p.id = ANY($1::bigint[]) AND p.lifecycle <> 'closed'
  ORDER BY p.id
  FOR SHARE OF p SKIP LOCKED`;

/** What each locked posting already has for the version, in either table (read AFTER the lock, in the same transaction). `$1` bigint[] ids, `$2` the version. */
export const EXISTING_SQL = `
  SELECT i.id::text AS id, c.input_hash AS c_hash, n.input_hash AS n_hash
  FROM unnest($1::bigint[]) AS i(id)
  LEFT JOIN classifications c ON c.posting_id = i.id AND c.version = $2::text
  LEFT JOIN classification_negatives n ON n.posting_id = i.id AND n.version = $2::text`;

/** `$1` the rows as a JSON array, `$2` the version. Each row joins `postings` on the hash it was computed from and on `lifecycle <> 'closed'`. */
export const UPSERT_CLASSIFICATIONS_SQL = `
  INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence, track, seniority, employment_type, work_mode,
                               remote_regions, remote_countries, countries, city_ids, salary_min, salary_max, salary_currency, salary_period, field_meta, cost_usd, family_facts)
  SELECT v.posting_id, $2::text, v.input_hash, v.status, v.role_family, v.role, v.role_confidence, v.track, v.seniority, v.employment_type, v.work_mode,
         v.remote_regions, v.remote_countries, v.countries, v.city_ids, v.salary_min, v.salary_max, v.salary_currency, v.salary_period, v.field_meta, 0, NULL
  FROM jsonb_to_recordset($1::jsonb) AS v(posting_id bigint, input_hash text, status text, role_family text, role text, role_confidence numeric, track text, seniority text,
                                          employment_type text, work_mode text, remote_regions text[], remote_countries text[], countries text[], city_ids integer[],
                                          salary_min integer, salary_max integer, salary_currency text, salary_period text, field_meta jsonb)
  JOIN postings p ON p.id = v.posting_id AND p.input_hash = v.input_hash AND p.lifecycle <> 'closed'
  ON CONFLICT (posting_id, version) DO UPDATE SET
    input_hash = EXCLUDED.input_hash, status = EXCLUDED.status, role_family = EXCLUDED.role_family, role = EXCLUDED.role, role_confidence = EXCLUDED.role_confidence,
    track = EXCLUDED.track, seniority = EXCLUDED.seniority, employment_type = EXCLUDED.employment_type, work_mode = EXCLUDED.work_mode,
    remote_regions = EXCLUDED.remote_regions, remote_countries = EXCLUDED.remote_countries, countries = EXCLUDED.countries, city_ids = EXCLUDED.city_ids,
    salary_min = EXCLUDED.salary_min, salary_max = EXCLUDED.salary_max, salary_currency = EXCLUDED.salary_currency, salary_period = EXCLUDED.salary_period,
    field_meta = EXCLUDED.field_meta, cost_usd = 0, family_facts = NULL, created_at = now(),
    -- the columns the rules never produce describe the OLD text of the posting: back to their defaults (a model, D13, writes them again)
    experience_min = NULL, experience_max = NULL, languages = NULL, visa = 'not_stated', relocation = 'not_stated', tools = NULL, remote_hours = NULL,
    key_skills = NULL, reports_to = NULL, portfolio = 'not_stated', interview_process = NULL, equity = 'not_stated', apply_by = NULL, summary = NULL, focus_tags = NULL
  WHERE classifications.input_hash IS DISTINCT FROM EXCLUDED.input_hash
  RETURNING posting_id::text AS posting_id, status, role`;

export const UPSERT_NEGATIVES_SQL = `
  INSERT INTO classification_negatives (posting_id, version, input_hash)
  SELECT v.posting_id, $2::text, v.input_hash
  FROM jsonb_to_recordset($1::jsonb) AS v(posting_id bigint, input_hash text)
  JOIN postings p ON p.id = v.posting_id AND p.input_hash = v.input_hash AND p.lifecycle <> 'closed'
  ON CONFLICT (posting_id, version) DO UPDATE SET input_hash = EXCLUDED.input_hash, created_at = now()
  WHERE classification_negatives.input_hash IS DISTINCT FROM EXCLUDED.input_hash
  RETURNING posting_id::text AS posting_id`;

/** The stale row of the OTHER table, for postings whose answer is of this class now (`$1` the rows as JSON, `$2` the version). A posting is in at most one table per version. */
export const DELETE_STALE_NEGATIVES_SQL = `
  DELETE FROM classification_negatives n
  USING jsonb_to_recordset($1::jsonb) AS v(posting_id bigint, input_hash text), postings p
  WHERE n.version = $2::text AND n.posting_id = v.posting_id AND p.id = v.posting_id AND p.input_hash = v.input_hash AND p.lifecycle <> 'closed'`;
export const DELETE_STALE_CLASSIFICATIONS_SQL = `
  DELETE FROM classifications c
  USING jsonb_to_recordset($1::jsonb) AS v(posting_id bigint, input_hash text), postings p
  WHERE c.version = $2::text AND c.posting_id = v.posting_id AND p.id = v.posting_id AND p.input_hash = v.input_hash AND p.lifecycle <> 'closed'`;

interface PostingRow {
  id: string;
  title_raw: string;
  department_raw: string | null;
  team_raw: string | null;
  location_raw: string | null;
  locations_raw: string[];
  workplace_raw: string | null;
  employment_type_raw: string | null;
  salary: RolloutPosting['salary'];
  input_hash: string;
  company_name: string | null;
}

const postingOf = (row: PostingRow): RolloutPosting => ({
  titleRaw: row.title_raw,
  departmentRaw: row.department_raw,
  teamRaw: row.team_raw,
  locationRaw: row.location_raw,
  locationsRaw: row.locations_raw,
  workplaceRaw: row.workplace_raw,
  employmentTypeRaw: row.employment_type_raw,
  salary: row.salary,
  inputHash: row.input_hash,
  companyName: row.company_name ?? null,
});

/** The JSON the upsert reads: one object per row, the column names of the recordset. */
function classificationJson(id: string, row: ClassificationRow): Record<string, unknown> {
  return {
    posting_id: id,
    input_hash: row.inputHash,
    status: row.status,
    role_family: row.roleFamily,
    role: row.role,
    role_confidence: row.roleConfidence,
    track: row.track,
    seniority: row.seniority,
    employment_type: row.employmentType,
    work_mode: row.workMode,
    remote_regions: row.remoteRegions,
    remote_countries: row.remoteCountries,
    countries: row.countries,
    city_ids: row.cityIds,
    salary_min: row.salaryMin,
    salary_max: row.salaryMax,
    salary_currency: row.salaryCurrency,
    salary_period: row.salaryPeriod,
    field_meta: row.fieldMeta,
  };
}

interface Batch {
  seen: number;
  unchanged: number;
  vanished: number;
  skippedLocked: number;
  classified: number;
  pending: number;
  negative: number;
  role: Record<string, number>;
}

const sqlState = (error: unknown): string | undefined => (typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined);

/** One attempt of one batch: ONE transaction, locks first, then read, decide, write. A throw rolls it back. */
async function attemptBatch(client: RolloutClient, version: string, mapper: Mapper, places: PlaceIndex, ids: string[]): Promise<Batch> {
  await client.query('BEGIN');
  try {
    await client.query(LOCK_TABLES_SQL);
    const locked = (await client.query(LOCK_ROWS_SQL, [ids])).rows as unknown as PostingRow[];
    const batch: Batch = { seen: ids.length, unchanged: 0, vanished: ids.length - locked.length, skippedLocked: 0, classified: 0, pending: 0, negative: 0, role: {} };
    if (batch.vanished > 0) {
      // Of the ids that did not come back, the ones that are still open were skipped because another transaction holds their row (SKIP LOCKED); the rest are closed or gone.
      const returned = new Set(locked.map((row) => row.id));
      const missing = ids.filter((id) => !returned.has(id));
      const stillOpen = (await client.query(`SELECT count(*)::int AS n FROM postings WHERE id = ANY($1::bigint[]) AND lifecycle <> 'closed'`, [missing])).rows[0]?.n as number;
      batch.skippedLocked = stillOpen;
      batch.vanished -= stillOpen;
    }
    if (locked.length === 0) {
      await client.query('COMMIT');
      return batch;
    }
    const existing = new Map<string, { c: string | null; n: string | null }>();
    for (const row of (await client.query(EXISTING_SQL, [locked.map((row) => row.id), version])).rows) existing.set(row.id as string, { c: row.c_hash as string | null, n: row.n_hash as string | null });

    const classified: Record<string, unknown>[] = [];
    const negatives: Record<string, unknown>[] = [];
    for (const row of locked) {
      const have = existing.get(row.id) ?? { c: null, n: null };
      // Covered = a row of the version with THIS (locked) hash in exactly one of the two tables.
      const covered = (have.c === row.input_hash && have.n === null) || (have.n === row.input_hash && have.c === null);
      if (covered) {
        batch.unchanged += 1;
        continue;
      }
      const mapped = mapper.map(postingOf(row), places);
      if (mapped.kind === 'negative') negatives.push({ posting_id: row.id, input_hash: row.input_hash });
      else classified.push(classificationJson(row.id, mapped.row));
    }
    let written = 0;
    if (classified.length > 0) {
      const json = JSON.stringify(classified);
      await client.query(DELETE_STALE_NEGATIVES_SQL, [json, version]);
      const rows = (await client.query(UPSERT_CLASSIFICATIONS_SQL, [json, version])).rows;
      written += rows.length;
      for (const row of rows) {
        if (row.status === 'classified') {
          batch.classified += 1;
          const role = row.role as string;
          batch.role[role] = (batch.role[role] ?? 0) + 1;
        } else batch.pending += 1;
      }
    }
    if (negatives.length > 0) {
      const json = JSON.stringify(negatives);
      await client.query(DELETE_STALE_CLASSIFICATIONS_SQL, [json, version]);
      const rows = (await client.query(UPSERT_NEGATIVES_SQL, [json, version])).rows;
      written += rows.length;
      batch.negative += rows.length;
    }
    // Rows computed but not written (the hash fence or the lifecycle refused them: unreachable under the row locks, kept visible).
    batch.vanished += classified.length + negatives.length - written;
    await client.query('COMMIT');
    return batch;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

const emptyCounts = (): SweepCounts => ({ seen: 0, classified: 0, pending: 0, negative: 0, unchanged: 0, vanished: 0, skippedLocked: 0, role: {} });

export type SweepOutcome = SweepResult | { skipped: 'busy' };

/** The board of a scoped sweep as decimal text (a positive integer), or null for the whole table. A value that is not one is refused before anything is written. */
function scopeOf(scope: SweepScope | undefined): string | null {
  if (scope === undefined) return null;
  const { boardId } = scope;
  const ok = typeof boardId === 'number' ? Number.isSafeInteger(boardId) && boardId >= 1 : typeof boardId === 'string' && /^[1-9][0-9]{0,18}$/.test(boardId);
  if (!ok) throw new RolloutError('invalid_argument', 'scope.boardId must be a positive integer', { boardId: String(boardId) });
  return String(boardId);
}

export async function sweepVersion(client: RolloutClient, options: SweepOptions): Promise<SweepOutcome> {
  const { version, places, signal } = options;
  const mapper = options.mapper ?? rulesMapper;
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  if (typeof version !== 'string' || version === '') throw new RolloutError('invalid_argument', 'sweepVersion needs a non-empty version label');
  if (version === BOOTSTRAP_VERSION) throw new RolloutError('bootstrap_label', `a sweep never writes the reserved bootstrap label '${BOOTSTRAP_VERSION}'`);
  if (version !== mapper.version) throw new RolloutError('label_mismatch', `the sweep was asked to write label ${version} with a mapper whose label is ${mapper.version}: a label is written only by its own mapper`, { version, mapperVersion: mapper.version });
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) throw new RolloutError('invalid_argument', `batchSize must be an integer from 1 to ${MAX_BATCH_SIZE}`, { batchSize });

  const boardId = scopeOf(options.scope);
  const locked = boardId === null ? await client.query(SWEEP_LOCK_SQL, [version]) : await client.query(SWEEP_BOARD_LOCK_SQL, [version, boardId]);
  if (locked.rows[0]?.locked !== true) return { skipped: 'busy' };
  const counts = emptyCounts();
  let retries = 0;
  let batches = 0;
  try {
    /** Runs one batch with its retries, adds it to the counts after its COMMIT, and reports progress. */
    const runBatch = async (ids: string[], pass: number): Promise<void> => {
      let attempt = 0;
      for (;;) {
        try {
          const batch = await attemptBatch(client, version, mapper, places, ids);
          counts.seen += batch.seen;
          counts.unchanged += batch.unchanged;
          counts.vanished += batch.vanished;
          counts.skippedLocked += batch.skippedLocked;
          counts.classified += batch.classified;
          counts.pending += batch.pending;
          counts.negative += batch.negative;
          for (const [role, n] of Object.entries(batch.role)) counts.role[role] = (counts.role[role] ?? 0) + n;
          break;
        } catch (error) {
          const code = sqlState(error);
          if (code === undefined || !RETRYABLE.has(code)) throw error;
          if (attempt >= MAX_BATCH_RETRIES) throw new RolloutError('batch_failed', `a sweep batch failed ${attempt + 1} times (SQLSTATE ${code}); postings ${ids[0]} to ${ids[ids.length - 1]}`, { ids, sqlState: code, attempts: attempt + 1 });
          attempt += 1;
          retries += 1;
        }
      }
      batches += 1;
      await options.onBatch?.({ lastId: ids[ids.length - 1] as string, batch: batches, pass, counts: structuredClone(counts) });
    };
    const aborted = (deadlineReached = false): SweepResult => ({ ...counts, completed: false, passes, uncoveredAfter: null, retries, deadlineReached });
    const mustStop = (): boolean => options.stopWhen?.() === true;
    let passes = 0;

    // The keyset scan.
    let cursor = '0';
    for (;;) {
      if (signal?.aborted) return aborted();
      if (mustStop()) return aborted(true);
      const ids = (await client.query(KEYSET_IDS_SQL, [cursor, batchSize, boardId])).rows.map((row) => row.id as string);
      if (ids.length === 0) break;
      await runBatch(ids, 0);
      cursor = ids[ids.length - 1] as string;
      if (ids.length < batchSize) break;
    }

    // The completion loop: what an edit or an insert left behind the cursor.
    for (let pass = 1; pass <= MAX_COMPLETION_PASSES; pass += 1) {
      let any = false;
      let after = '0';
      for (;;) {
        if (signal?.aborted) return aborted();
        if (mustStop()) return aborted(true);
        const ids = (await client.query(UNCOVERED_IDS_SQL, [after, version, batchSize, boardId])).rows.map((row) => row.id as string);
        if (ids.length === 0) break;
        any = true;
        await runBatch(ids, pass);
        after = ids[ids.length - 1] as string;
        if (ids.length < batchSize) break;
      }
      if (!any) break;
      passes = pass;
    }
    const uncoveredAfter = (await client.query(COUNT_UNCOVERED_SQL, [version, boardId])).rows[0]?.n as number;
    return { ...counts, completed: uncoveredAfter === 0, passes, uncoveredAfter, retries, deadlineReached: false };
  } finally {
    await (boardId === null ? client.query(SWEEP_UNLOCK_SQL, [version]) : client.query(SWEEP_BOARD_UNLOCK_SQL, [version, boardId])).catch(() => undefined);
  }
}
