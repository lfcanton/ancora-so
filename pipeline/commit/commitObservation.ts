/**
 * `commitObservation` (D5b, contracts C3): ONE Postgres transaction for ONE board, applying ONE
 * fetch observation. The fetch, the classifier, the normalisation and any model call happen BEFORE
 * it, outside any transaction (architecture §4.4); this function only writes.
 *
 * The transaction, in this exact order, on one connection (READ COMMITTED):
 *   1. BEGIN
 *   2. SELECT … FROM boards WHERE id = $1 FOR UPDATE            (serialises every commit of the board)
 *   3. FENCE: lease token and owner equal the caller's AND `lease_until` is after the WALL clock
 *      (`clock_timestamp()`, not `now()`, which is fixed at the start of the transaction). A failed
 *      fence ends in ROLLBACK and `{ status: 'stale_lease' }`.
 *   4. INSERT the `fetches` row ON CONFLICT (poll_id) DO NOTHING. No row back means this poll was
 *      applied before: ROLLBACK, `{ status: 'already_applied' }`, NOTHING else changes (this is what
 *      stops a replay from applying a second miss, backlog 184a). `defer`, `blocked` and `aborted`
 *      write no fetch row (the `fetches_outcome_check` allows four outcomes), so they have no
 *      observation key; their board patch is a pure function of `observedAt` and so idempotent by
 *      construction, but a replay of one cannot be told apart and is not stopped.
 *   5. SUSPECT DECISION (suspect outcomes only): `evaluateSuspect` over the board's earlier counted
 *      `fetches` rows (the new row is excluded), which decides `acceptedSuspect`.
 *   6. POSTINGS: read the board's stored postings, VERIFY every `unchanged` entry against them (D7a:
 *      the row exists, is not closed and has the entry's `ats_revision`; any mismatch throws
 *      `UnchangedMismatchError` and the whole transaction rolls back), `planLifecycle` over the
 *      postings PLUS the unchanged ids, then set-based INSERT and UPDATE statements in chunks of 500
 *      (never one query per posting). An unchanged posting is present for the lifecycle and gets no
 *      content write: its description, hash, department and stamp are what they were.
 *   7. BOARD PATCH: `applyObservation` plus the derived suspect cache, one parameterised UPDATE.
 *   8. FENCE AGAIN at the final write (a second `clock_timestamp()`, still holding the row lock).
 *   9. Release the lease (`releaseLease`, default true): owner, token and expiry all NULL.
 *  10. COMMIT.
 * Any error: ROLLBACK and rethrow; a connection whose ROLLBACK failed is destroyed, never reused.
 *
 * Not built here (declared): claiming leases and the `scheduled_polls` writer (D6), the runner
 * (D15a), classification (D10), clustering (D9), sharding. Nothing here reads a JS clock: time is
 * the observation's `observedAt`/`startedAt` and the database's `clock_timestamp()` (or the
 * injected `fenceClock`). Every statement is parameterised; column names come from `columns.ts`.
 */
import type { FetchResult, UnchangedPosting } from '../core/adapter.ts';
import { withClient } from '../core/checkout.ts';
import { FETCH_OUTCOMES } from '../core/classifyFetch.ts';
import { evaluateSuspect, type PreviousFetch } from '../acceptance/evaluateSuspect.ts';
import { lifecycleMode } from '../lifecycle/mode.ts';
import { planLifecycle } from '../lifecycle/plan.ts';
import { LIFECYCLES, type EventCounts, type Lifecycle } from '../lifecycle/types.ts';
import { applyObservation } from '../scheduling/applyObservation.ts';
import { needsFleetCounts, type FleetCounts } from '../scheduling/fleetGuard.ts';
import { BOARD_TIERS, type BoardState } from '../scheduling/types.ts';
import { buildBoardUpdate, splitBoardPatch, suspectCacheColumns } from './boardWrite.ts';
import { FETCH_COLUMNS, FETCH_ROW_OUTCOMES, type FetchRowOutcome } from './columns.ts';
import { BoardNotFoundError, InconsistentCommitInputError, UnchangedMismatchError, type UnchangedMismatchReason } from './errors.ts';
import { readFleetCounts } from './fleetCounts.ts';
import { assertSamePolicy } from './policyGuard.ts';
import { buildInsertStatement, buildUpdateStatement, chunk, planPostingWrites, toParam, type ExistingPosting } from './postingWrites.ts';
import type { CommitClient, CommitInput, CommitPool, CommitResult, CommittedResult } from './types.ts';

type Row = Record<string, unknown>;
type Query = (text: string, values?: unknown[]) => Promise<{ rows: Row[]; rowCount: number | null }>;

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const isRowOutcome = (outcome: string): outcome is FetchRowOutcome => (FETCH_ROW_OUTCOMES as readonly string[]).includes(outcome);

/** The HTTP status the observation carries, when it carries one. */
export function httpStatusOf(result: FetchResult): number | null {
  return result.kind === 'ok' || result.kind === 'http_error' ? result.status : null;
}

function assertValidInput(input: CommitInput): void {
  assertSamePolicy(input.fetchPolicy, input.schedulePolicy.fetch);
  const { classification, observation } = input;
  if (!Number.isInteger(input.boardId)) throw new InconsistentCommitInputError(`boardId ${String(input.boardId)} is not an integer`);
  for (const [name, value] of [['startedAt', input.startedAt], ['observation.observedAt', observation.observedAt]] as const) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new InconsistentCommitInputError(`${name} must be a valid Date`);
  }
  if (!UUID.test(observation.pollId)) throw new InconsistentCommitInputError('observation.pollId must be a uuid');
  if (!UUID.test(input.lease.token)) throw new InconsistentCommitInputError('lease.token must be a uuid');
  if (input.lease.owner === '') throw new InconsistentCommitInputError('lease.owner must not be empty');
  if (!(FETCH_OUTCOMES as readonly string[]).includes(classification.outcome)) {
    throw new InconsistentCommitInputError(`unknown outcome "${classification.outcome}"`);
  }
  if (classification.outcome === 'suspect' && classification.comparable === null) {
    throw new InconsistentCommitInputError('a suspect classification carries no comparable observation');
  }
  const unchanged = input.unchanged ?? [];
  if (!Array.isArray(unchanged)) throw new InconsistentCommitInputError('unchanged must be a list');
  if (classification.count !== null) {
    // A body that disagrees with its own count could close postings that were never missing.
    // Every unchanged entry is a listed posting (the classifier counts it as one).
    const listed = input.postings.filter((posting) => posting.listed).length + unchanged.length;
    if (listed !== classification.count) {
      throw new InconsistentCommitInputError(`the classification counts ${classification.count} listed postings, the body carries ${listed} (${unchanged.length} of them unchanged)`);
    }
    // One id, one meaning: an id that is both a full posting and unchanged is two answers about one row.
    const carried = new Set(input.postings.map((posting) => posting.externalId));
    const both = unchanged.filter((entry) => carried.has(entry.externalId)).map((entry) => entry.externalId);
    if (both.length > 0) throw new InconsistentCommitInputError(`${both.length} id(s) are both in postings and in unchanged, for example ${both[0]}`);
    const ids = new Set<string>();
    for (const entry of unchanged) {
      if (typeof entry?.externalId !== 'string' || typeof entry.revision !== 'string' || entry.revision === '') {
        throw new InconsistentCommitInputError('every unchanged entry needs an externalId and a revision');
      }
      if (ids.has(entry.externalId)) throw new InconsistentCommitInputError(`unchanged lists ${entry.externalId} twice`);
      ids.add(entry.externalId);
    }
  }
}

interface BoardRow {
  readonly ats: string;
  readonly state: BoardState;
  readonly suspectStreak: number;
  readonly suspectSince: Date | null;
  readonly leaseOwner: string | null;
  readonly leaseToken: string | null;
  readonly leaseUntil: Date | null;
}

const date = (value: unknown): Date | null => (value instanceof Date ? value : null);

async function readBoard(query: Query, boardId: number): Promise<BoardRow> {
  const result = await query(
    `SELECT ats, tier, next_due_at, last_fetch_at, last_healthy_fetch_at, last_job_count, consecutive_failures, not_found_count,
            first_not_found_at, last_in_scope_seen_at, blocked_by_robots, cadence_seconds, created_at,
            suspect_streak, suspect_since, lease_owner, lease_token::text AS lease_token, lease_until
       FROM boards WHERE id = $1 FOR UPDATE`,
    [boardId],
  );
  const row = result.rows[0];
  if (row === undefined) throw new BoardNotFoundError(boardId);
  const tier = row.tier as BoardState['tier'];
  if (!(BOARD_TIERS as readonly string[]).includes(tier)) throw new RangeError(`board ${boardId} has an unknown tier "${String(tier)}"`);
  return {
    ats: row.ats as string,
    state: {
      id: boardId,
      tier,
      nextDueAt: date(row.next_due_at),
      lastFetchAt: date(row.last_fetch_at),
      lastHealthyFetchAt: date(row.last_healthy_fetch_at),
      lastJobCount: row.last_job_count as number | null,
      consecutiveFailures: row.consecutive_failures as number,
      notFoundCount: row.not_found_count as number,
      firstNotFoundAt: date(row.first_not_found_at),
      lastInScopeSeenAt: date(row.last_in_scope_seen_at),
      blockedByRobots: row.blocked_by_robots as boolean,
      cadenceSeconds: row.cadence_seconds as number | null,
      createdAt: row.created_at as Date,
    },
    suspectStreak: row.suspect_streak as number,
    suspectSince: date(row.suspect_since),
    leaseOwner: row.lease_owner as string | null,
    leaseToken: row.lease_token as string | null,
    leaseUntil: date(row.lease_until),
  };
}

/** The fence: this claim's token and owner, and an expiry that is still ahead of the WALL clock. */
function leaseHolds(row: Pick<BoardRow, 'leaseOwner' | 'leaseToken' | 'leaseUntil'>, lease: CommitInput['lease'], now: Date): boolean {
  return (
    row.leaseToken !== null &&
    row.leaseToken.toLowerCase() === lease.token.toLowerCase() &&
    row.leaseOwner === lease.owner &&
    row.leaseUntil !== null &&
    row.leaseUntil.getTime() > now.getTime()
  );
}

async function readWallClock(query: Query, input: CommitInput): Promise<Date> {
  if (input.fenceClock !== undefined) return input.fenceClock();
  const result = await query('SELECT clock_timestamp() AS now');
  return result.rows[0].now as Date;
}

async function readPrevious(query: Query, boardId: number, excludeFetchId: number, limit: number): Promise<PreviousFetch[]> {
  // `failed` rows are skipped by the rule anyway, so they are not read: a run of failures cannot push the streak out of the window.
  const result = await query(
    `SELECT outcome, job_count, reported_total, started_at FROM fetches
      WHERE board_id = $1 AND id <> $2 AND outcome <> 'failed'
      ORDER BY started_at DESC, id DESC LIMIT $3`,
    [boardId, excludeFetchId, limit],
  );
  return result.rows.map((row) => ({
    outcome: row.outcome as PreviousFetch['outcome'],
    jobCount: row.job_count as number | null,
    reportedTotal: row.reported_total as number | null,
    at: row.started_at as Date,
  }));
}

async function readPostings(query: Query, boardId: number, externalIds: readonly string[]): Promise<ExistingPosting[]> {
  // Closed rows only matter for ids the feed lists (a reopen); keep the whole filter in one parenthesis under `board_id`.
  const result = await query(
    `SELECT id::text AS id, external_id, lifecycle, miss_count, closed_at, first_seen_at, last_seen_at, input_hash, url, apply_url, ats_posted_at, ats_revision,
            requisition_id, locations_raw, salary
       FROM postings WHERE board_id = $1 AND (lifecycle <> 'closed' OR external_id = ANY($2::text[]))`,
    [boardId, externalIds],
  );
  return result.rows.map((row) => {
    const id = Number(row.id);
    if (!Number.isSafeInteger(id)) throw new RangeError(`posting id ${String(row.id)} is not a safe integer`);
    const lifecycle = row.lifecycle as Lifecycle;
    if (!(LIFECYCLES as readonly string[]).includes(lifecycle)) throw new RangeError(`posting ${id} has an unknown lifecycle "${String(lifecycle)}"`);
    return {
      id,
      externalId: row.external_id as string,
      lifecycle,
      missCount: row.miss_count as number,
      closedAt: date(row.closed_at),
      firstSeenAt: row.first_seen_at as Date,
      lastSeenAt: row.last_seen_at as Date,
      inputHash: row.input_hash as string,
      url: row.url as string,
      applyUrl: row.apply_url as string | null,
      atsPostedAt: date(row.ats_posted_at),
      atsRevision: row.ats_revision as string | null,
      requisitionId: row.requisition_id as string | null,
      locationsRaw: row.locations_raw as string[],
      salary: row.salary as ExistingPosting['salary'],
    };
  });
}

/**
 * Every `unchanged` entry must still be what the adapter believed: the stored row exists, is not
 * `closed` and carries this revision. A closed row lost its description, so it can only come back
 * as a full posting (`descriptionNeeded`); `loadKnownPostings` never offers one. Pure.
 */
export function unchangedMismatches(
  existing: readonly Pick<ExistingPosting, 'externalId' | 'lifecycle' | 'atsRevision'>[],
  unchanged: readonly UnchangedPosting[],
): { externalId: string; reason: UnchangedMismatchReason }[] {
  const byId = new Map(existing.map((row) => [row.externalId, row]));
  const found: { externalId: string; reason: UnchangedMismatchReason }[] = [];
  for (const entry of unchanged) {
    const stored = byId.get(entry.externalId);
    if (stored === undefined) found.push({ externalId: entry.externalId, reason: 'no_stored_row' });
    else if (stored.lifecycle === 'closed') found.push({ externalId: entry.externalId, reason: 'closed' });
    else if (stored.atsRevision !== entry.revision) found.push({ externalId: entry.externalId, reason: 'revision_differs' });
  }
  return found;
}

async function insertFetch(query: Query, input: CommitInput): Promise<number | null> {
  const { classification, observation } = input;
  const values: Record<keyof typeof FETCH_COLUMNS, unknown> = {
    boardId: input.boardId,
    pollId: observation.pollId,
    runId: input.runId,
    startedAt: input.startedAt,
    outcome: classification.outcome,
    httpStatus: httpStatusOf(observation.result),
    jobCount: classification.count,
    reportedTotal: classification.comparable?.totalReported ?? null,
    error: classification.outcome === 'healthy' ? null : classification.detail,
  };
  const keys = Object.keys(FETCH_COLUMNS) as (keyof typeof FETCH_COLUMNS)[];
  const result = await query(
    `INSERT INTO fetches (${keys.map((key) => FETCH_COLUMNS[key]).join(', ')})
     VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})
     ON CONFLICT (poll_id) DO NOTHING RETURNING id::text AS id`,
    keys.map((key) => toParam(values[key])),
  );
  if (result.rows.length === 0) return null;
  return Number(result.rows[0].id);
}

async function expectRows(query: Query, text: string, values: unknown[], expected: number, what: string): Promise<void> {
  const result = await query(text, values);
  if (result.rowCount !== expected) throw new Error(`commitObservation: ${what} wrote ${String(result.rowCount)} rows, expected ${expected}`);
}

async function run(query: Query, input: CommitInput): Promise<CommitResult> {
  const { classification, observation } = input;
  const observedAt = observation.observedAt;

  await query('BEGIN');
  const board = await readBoard(query, input.boardId);
  if (!leaseHolds(board, input.lease, await readWallClock(query, input))) return { status: 'stale_lease' };

  let fetchId: number | null = null;
  if (isRowOutcome(classification.outcome)) {
    fetchId = await insertFetch(query, input);
    if (fetchId === null) return { status: 'already_applied' };
  }

  // Suspect acceptance (decision 3): earlier rows only, the new one is excluded by id. The streak is a
  // start-to-start measure, so the current observation is stamped with the start of its fetch too.
  let acceptedSuspect = false;
  let cache: { streak: number; suspectSince: Date | null } = { streak: 0, suspectSince: null };
  if (classification.outcome === 'suspect' && classification.comparable !== null && fetchId !== null) {
    const policy = input.schedulePolicy.fetch;
    const previous = await readPrevious(query, input.boardId, fetchId, policy.suspectAcceptObservations + 5);
    const verdict = evaluateSuspect({ count: classification.comparable.count, totalReported: classification.comparable.totalReported, at: input.startedAt }, previous, policy);
    acceptedSuspect = verdict.accepted;
    cache = { streak: verdict.streak, suspectSince: verdict.suspectSince };
  }

  // Postings (decision 4).
  const mode = lifecycleMode(classification, acceptedSuspect);
  let inserted = 0;
  let updated = 0;
  let counts: EventCounts = { opened: 0, missing: 0, closed: 0, reopened: 0 };
  let events: CommittedResult['events'] = [];
  let postingsChanged = false;
  if (mode !== 'none') {
    const unchanged = input.unchanged ?? [];
    // Presence of an unchanged posting is a listing like any other (`listed: true`): last_seen_at, the miss rule and a reopen from `missing` follow.
    const seen = [
      ...input.postings.map((posting) => ({ externalId: posting.externalId, listed: posting.listed })),
      ...unchanged.map((entry) => ({ externalId: entry.externalId, listed: true })),
    ];
    const existing = await readPostings(query, input.boardId, seen.map((entry) => entry.externalId));
    const mismatches = unchangedMismatches(existing, unchanged);
    if (mismatches.length > 0) throw new UnchangedMismatchError(mismatches);
    const plan = planLifecycle(existing, seen, mode, observedAt);
    const writes = planPostingWrites(existing, input.postings, plan);
    // Rows that rewrite content are one set of statements, the rest (receipt, lifecycle, stamp: the whole of a
    // presence-only poll) another that names no content column (D9a-2).
    const withContent = writes.updates.filter((row) => row.content !== null);
    const withoutContent = writes.updates.filter((row) => row.content === null);
    for (const rows of [...chunk(withContent), ...chunk(withoutContent)]) {
      const statement = buildUpdateStatement(input.boardId, rows);
      await expectRows(query, statement.text, statement.values, rows.length, 'the posting update');
    }
    for (const rows of chunk(writes.inserts)) {
      const statement = buildInsertStatement(input.boardId, rows);
      await expectRows(query, statement.text, statement.values, rows.length, 'the posting insert');
    }
    events = plan.events;
    postingsChanged = writes.inserts.length > 0 || withContent.length > 0 || plan.events.length > 0;
    inserted = writes.inserts.length;
    updated = writes.updates.length;
    counts = plan.counts;
  }

  // Board patch (decision 5): the SAME schedule policy the classifier's fetch policy came from.
  // The fleet guard (D27b): the counts are read ONLY for a definitive not-found that would take the board to `gone` (and whose hold has not expired). One statement, boards only.
  let fleet: FleetCounts | null = null;
  if (needsFleetCounts(board.state, classification, observedAt, input.schedulePolicy)) fleet = await readFleetCounts(query, { id: input.boardId, ats: board.ats }, observedAt);
  const patch = applyObservation(board.state, classification, { acceptedSuspect, possiblyInScopeSeen: input.possiblyInScopeSeen }, observedAt, input.schedulePolicy, fleet);
  const { columns, meta } = splitBoardPatch(patch);
  // The audit of a hold lives on the fetch row itself (`fetches.error`, which a not-found row fills with the classifier's detail): the note leads, the detail follows. No migration.
  if (meta.heldByFleetGuard === true && meta.fleetHoldNote !== undefined && fetchId !== null) {
    await expectRows(query, `UPDATE fetches SET error = $2 WHERE id = $1`, [fetchId, `${meta.fleetHoldNote} | ${classification.detail}`], 1, 'the fleet hold audit');
  }
  Object.assign(columns, suspectCacheColumns(board, cache));
  const update = buildBoardUpdate(input.boardId, columns);
  if (update !== null) await expectRows(query, update.text, update.values, 1, 'the board update');

  // A duty that must be durable with the observation (D15a-3): inside the transaction, only when a posting changed.
  if (postingsChanged && input.inTransaction !== undefined) await input.inTransaction({ query });

  // The fence again at the final write: the row is still locked, so only the clock can have moved.
  const lease = await query('SELECT lease_owner, lease_token::text AS lease_token, lease_until FROM boards WHERE id = $1', [input.boardId]);
  const held = lease.rows[0];
  const stillHolds =
    held !== undefined &&
    leaseHolds({ leaseOwner: held.lease_owner as string | null, leaseToken: held.lease_token as string | null, leaseUntil: date(held.lease_until) }, input.lease, await readWallClock(query, input));
  if (!stillHolds) return { status: 'stale_lease' };

  if (input.releaseLease ?? true) {
    await expectRows(query, 'UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE id = $1', [input.boardId], 1, 'the lease release');
  }

  return { status: 'committed', outcome: classification.outcome, acceptedSuspect, lifecycle: { mode, inserted, updated, counts }, events, boardPatchMeta: meta, fetchId, postingsChanged };
}

/**
 * Applies one observation of one board in one transaction. Rejects with `PolicyMismatchError` or
 * `InconsistentCommitInputError` before any connection is taken, and with whatever the database or
 * a machine throws after a ROLLBACK. `already_applied` and `stale_lease` are results, not errors.
 */
export async function commitObservation(pool: CommitPool, input: CommitInput): Promise<CommitResult> {
  assertValidInput(input);
  // The checkout carries an `error` listener (a backend killed mid-transaction fails the running statement, never the process) and destroys a connection that emitted one.
  return withClient<CommitClient, CommitResult>(pool, async (client, guard) => {
    const query: Query = (text, values) => client.query(text, values);
    let result: CommitResult;
    try {
      result = await run(query, input);
      await client.query(result.status === 'committed' ? 'COMMIT' : 'ROLLBACK');
    } catch (error) {
      // A connection whose BEGIN or ROLLBACK failed may still hold a transaction and the row lock: destroy it.
      await client.query('ROLLBACK').catch(() => {
        guard.markBroken();
      });
      throw error;
    }
    return result;
  });
}
