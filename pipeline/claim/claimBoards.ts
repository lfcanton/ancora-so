/**
 * `claimBoards` (D6, contracts C3, architecture §4.4 "Leases"): ONE Postgres transaction that
 * takes the boards one run (one shard) will process. No network and no model call happens in it.
 *
 *   1. BEGIN
 *   2. NOW: the injected `clock`, or the database's `clock_timestamp()` truncated to the millisecond.
 *      That one reading is the "now" of the due rule, the lease expiry and the poll-reuse window.
 *   3. PICK AND LOCK: the due boards of this shard in `DUE_ORDER`, at most `maxBoards`,
 *      `FOR UPDATE SKIP LOCKED` (`dueSql.ts`). A board another claim holds the lock of is skipped,
 *      never waited for, so two concurrent claims cannot return the same board; a board whose
 *      lease is unexpired is not selected at all, and one whose lease has passed IS (a crashed
 *      run's lease expires safely).
 *   4. LEASE: `lease_owner` = the run id, `lease_token` = a FRESH `gen_random_uuid()` per board,
 *      `lease_until` = now + `leaseMs`. A reclaimed board gets a new token, so the previous
 *      holder's commit fails the D5b fence (token mismatch) even before its own expiry check.
 *   5. POLLS (C3): per board, REUSE the newest pending poll of the same reason (a `scheduled_polls`
 *      row with no `fetches` row, younger than `pollReuseWindowMs`), else insert a new one with a
 *      new `poll_id`. Written BEFORE the COMMIT and so before this function returns. Each returned
 *      board carries the `due_at` of the row it uses (`pollDueAt`): a reused poll keeps its own.
 *   6. LEASE CHECK (D6-5): read the clock AGAIN, after the writes and right before the COMMIT. A board
 *      whose `lease_until` is less than `minRemainingLeaseMs` ahead of that reading, or not strictly
 *      ahead of it (D6R-1), is UN-claimed in the
 *      same transaction (its three lease columns back to NULL, so it is claimable at once) and NOT
 *      returned. Its poll row is KEPT: it is a pending poll like any other, the next claim of the
 *      board reuses it inside the reuse window, and nothing else reads it. The rest are returned.
 *   7. COMMIT, then return the boards in the order of step 3. `lease.until` of each is the deadline
 *      D15a must re-check before each fetch (`types.ts`).
 * The domain of board ids is `boardId.ts` (1 to 2^53 − 1): a row outside it is never selected.
 * Any error: ROLLBACK and rethrow; a connection whose ROLLBACK failed is destroyed, never reused.
 *
 * Boards not claimed (beyond `maxBoards`) are not touched: they keep `next_due_at` and are due
 * again, later in ratio, at the next run, and first inside their CLASS (the carry-over; the class order of D15b-3: active boards, then watching and dormant, then candidates). Reasons: `retry` when the board has
 * failed in a row, else `cadence` (`recheck` is D18's). Every statement is parameterised; the
 * only text built at run time comes from fixed constants (`dueSql.ts`).
 *
 * Not built here (declared): the runner (D15a), the matrix workflow (D15b), recheck prioritisation
 * (D18), purging old `scheduled_polls` (D19).
 */
import { withClient } from '../core/checkout.ts';
import { DEFAULT_SCHEDULE_POLICY } from '../scheduling/policy.ts';
import { BOARD_TIERS, type BoardState } from '../scheduling/types.ts';
import { buildDueQuery } from './dueSql.ts';
import { ClaimRowError, InvalidClaimInputError } from './errors.ts';
import { DEFAULT_CLAIM_POLICY, MAX_BOARDS_LIMIT, makeClaimPolicy } from './policy.ts';
import type { ClaimClient, ClaimInput, ClaimPollReason, ClaimPool, ClaimedBoard } from './types.ts';

type Row = Record<string, unknown>;
type Query = (text: string, values?: unknown[]) => Promise<{ rows: Row[]; rowCount: number | null }>;

const MAX_RUN_ID_LENGTH = 200;

/** The columns the claim returns for each board: `BoardState`, the identity and the lease. Fixed text. */
const BOARD_COLUMNS_SQL = `id::text AS id, company_id::text AS company_id, ats, host, slug, tier, next_due_at, last_fetch_at, last_healthy_fetch_at,
       last_job_count, consecutive_failures, not_found_count, first_not_found_at, last_in_scope_seen_at, blocked_by_robots,
       cadence_seconds, created_at, lease_owner, lease_token::text AS lease_token, lease_until`;

const date = (value: unknown): Date | null => (value instanceof Date ? value : null);

function safeId(value: unknown, what: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new ClaimRowError(`${what} ${String(value)} is not a safe integer`);
  return id;
}

function assertValidInput(input: ClaimInput, shardCount: number, maxBoards: number): void {
  if (typeof input.runId !== 'string' || input.runId === '' || input.runId.length > MAX_RUN_ID_LENGTH) {
    throw new InvalidClaimInputError(`runId must be a non-empty string of at most ${MAX_RUN_ID_LENGTH} characters`);
  }
  if (!Number.isInteger(input.shardIndex) || input.shardIndex < 0 || input.shardIndex >= shardCount) {
    throw new InvalidClaimInputError(`shardIndex must be a whole number in [0, ${shardCount}), got ${String(input.shardIndex)}`);
  }
  if (!Number.isInteger(maxBoards) || maxBoards < 0 || maxBoards > MAX_BOARDS_LIMIT) {
    throw new InvalidClaimInputError(`maxBoards must be a whole number in [0, ${MAX_BOARDS_LIMIT}], got ${String(maxBoards)}`);
  }
}

async function readNow(query: Query, input: ClaimInput): Promise<Date> {
  if (input.clock !== undefined) {
    const now = await input.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new InvalidClaimInputError('the clock returned an invalid Date');
    return now;
  }
  // Whole milliseconds, like every JS date: the due order compares ms (see dueSql.ts).
  const result = await query(`SELECT date_trunc('milliseconds', clock_timestamp()) AS now`);
  return result.rows[0].now as Date;
}

function toClaimedBoard(row: Row): Omit<ClaimedBoard, 'pollId' | 'pollReason' | 'pollDueAt' | 'claimedAt' | 'pollReused'> {
  const tier = row.tier as BoardState['tier'];
  if (!(BOARD_TIERS as readonly string[]).includes(tier)) throw new ClaimRowError(`board ${String(row.id)} has an unknown tier "${String(tier)}"`);
  const id = safeId(row.id, 'board id');
  const until = date(row.lease_until);
  if (until === null || typeof row.lease_owner !== 'string' || typeof row.lease_token !== 'string') {
    throw new ClaimRowError(`board ${id} came back from the lease update without a complete lease`);
  }
  return {
    id,
    companyId: safeId(row.company_id, 'company id'),
    ats: row.ats as string,
    host: row.host as string,
    slug: row.slug as string,
    state: {
      id,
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
    lease: { owner: row.lease_owner, token: row.lease_token, until },
  };
}

async function run(query: Query, input: ClaimInput, maxBoards: number): Promise<ClaimedBoard[]> {
  const claimPolicy = input.claimPolicy ?? DEFAULT_CLAIM_POLICY;
  const schedulePolicy = input.schedulePolicy ?? DEFAULT_SCHEDULE_POLICY;

  await query('BEGIN');
  const now = await readNow(query, input);

  // 3. Pick and lock.
  const due = buildDueQuery({ now, shardCount: claimPolicy.shardCount, shardIndex: input.shardIndex, maxBoards, schedulePolicy });
  const picked = (await query(due.text, due.values)).rows.map((row) => safeId(row.id, 'board id'));
  if (picked.length === 0) return [];

  // 4. Lease, with a fresh token per board.
  const leaseUntil = new Date(now.getTime() + claimPolicy.leaseMs);
  const leased = await query(
    `UPDATE boards SET lease_owner = $2, lease_token = gen_random_uuid(), lease_until = $3::timestamptz
      WHERE id = ANY($1::bigint[]) RETURNING ${BOARD_COLUMNS_SQL}`,
    [picked, input.runId, leaseUntil.toISOString()],
  );
  if (leased.rows.length !== picked.length) {
    throw new ClaimRowError(`the lease update changed ${leased.rows.length} boards, expected ${picked.length}`);
  }
  const byId = new Map(leased.rows.map((row) => [safeId(row.id, 'board id'), toClaimedBoard(row)]));
  const boards = picked.map((id) => {
    const board = byId.get(id);
    if (board === undefined) throw new ClaimRowError(`board ${id} is missing from the lease update`);
    return board;
  });

  // 5. Polls.
  const reasons = boards.map((board): ClaimPollReason => (board.state.consecutiveFailures > 0 ? 'retry' : 'cadence'));
  const reusable = await query(
    `SELECT DISTINCT ON (sp.board_id) sp.board_id::text AS board_id, sp.poll_id::text AS poll_id, sp.due_at
       FROM unnest($1::bigint[], $2::text[]) AS w(board_id, reason)
       JOIN scheduled_polls sp ON sp.board_id = w.board_id AND sp.reason = w.reason
      WHERE sp.created_at > $3::timestamptz - ($4::float8 * interval '1 millisecond')
        AND NOT EXISTS (SELECT 1 FROM fetches f WHERE f.poll_id = sp.poll_id)
      ORDER BY sp.board_id, sp.created_at DESC, sp.poll_id`,
    [boards.map((board) => board.id), reasons, now.toISOString(), claimPolicy.pollReuseWindowMs],
  );
  interface Poll {
    readonly pollId: string;
    readonly dueAt: Date;
    readonly reused: boolean;
  }
  const pollDue = (row: Row): Date => {
    const due = date(row.due_at);
    if (due === null) throw new ClaimRowError(`poll ${String(row.poll_id)} came back without a due_at`);
    return due;
  };
  const pollOf = new Map<number, Poll>(
    reusable.rows.map((row) => [safeId(row.board_id, 'board id'), { pollId: row.poll_id as string, dueAt: pollDue(row), reused: true }]),
  );
  const fresh = boards.map((board, index) => ({ board, reason: reasons[index] })).filter(({ board }) => !pollOf.has(board.id));
  if (fresh.length > 0) {
    const inserted = await query(
      `INSERT INTO scheduled_polls (poll_id, board_id, reason, due_at, created_at)
       SELECT gen_random_uuid(), w.board_id, w.reason, w.due_at, $4::timestamptz
         FROM unnest($1::bigint[], $2::text[], $3::timestamptz[]) AS w(board_id, reason, due_at)
       RETURNING board_id::text AS board_id, poll_id::text AS poll_id, due_at`,
      [fresh.map(({ board }) => board.id), fresh.map(({ reason }) => reason), fresh.map(({ board }) => (board.state.nextDueAt ?? now).toISOString()), now.toISOString()],
    );
    if (inserted.rows.length !== fresh.length) throw new ClaimRowError(`the poll insert wrote ${inserted.rows.length} rows, expected ${fresh.length}`);
    for (const row of inserted.rows) pollOf.set(safeId(row.board_id, 'board id'), { pollId: row.poll_id as string, dueAt: pollDue(row), reused: false });
  }

  // 6. Lease check: the clock again, after every write and before the COMMIT.
  const checkedAt = await readNow(query, input);
  // A claimed board is KEPT only when BOTH hold at the final read (D6R-1): at least `minRemainingLeaseMs` is left
  // (`lease_until - finalClock >= minRemainingLeaseMs`) AND the lease has not expired (`lease_until > finalClock`,
  // strictly ahead: a lease that expires exactly at the read fails the D5b fence while another run may reclaim it).
  // The policy's minimum is at least 1 ms, so the second implies the first; both are written out on purpose.
  const keep = (board: (typeof boards)[number]): boolean => {
    const remaining = board.lease.until.getTime() - checkedAt.getTime();
    return remaining >= claimPolicy.minRemainingLeaseMs && remaining > 0;
  };
  const expiring = boards.filter((board) => !keep(board));
  if (expiring.length > 0) {
    const undone = await query(
      `UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL
        WHERE id = ANY($1::bigint[]) AND lease_token = ANY($2::uuid[])`,
      [expiring.map((board) => board.id), expiring.map((board) => board.lease.token)],
    );
    if ((undone.rowCount ?? 0) !== expiring.length) throw new ClaimRowError(`the lease release changed ${String(undone.rowCount)} boards, expected ${expiring.length}`);
  }

  return boards.flatMap((board, index) => {
    if (!keep(board)) return [];
    const poll = pollOf.get(board.id);
    if (poll === undefined) throw new ClaimRowError(`board ${board.id} has no poll`);
    return [{ ...board, pollId: poll.pollId, pollReason: reasons[index], pollDueAt: poll.dueAt, claimedAt: now, pollReused: poll.reused }];
  });
}

/**
 * Claims the boards of one shard for one run. Rejects with `InvalidClaimInputError` before any
 * connection is taken, and with whatever the database throws after a ROLLBACK. An empty array means
 * nothing was due (or `maxBoards` was 0, which does not touch the database at all).
 */
export async function claimBoards(pool: ClaimPool, input: ClaimInput): Promise<ClaimedBoard[]> {
  const claimPolicy = input.claimPolicy === undefined ? DEFAULT_CLAIM_POLICY : makeClaimPolicy(input.claimPolicy);
  const maxBoards = input.maxBoards ?? claimPolicy.maxBoardsDefault;
  assertValidInput(input, claimPolicy.shardCount, maxBoards);
  if (maxBoards === 0) return [];

  // The checkout carries an `error` listener (a backend killed mid-claim fails the running statement, never the process) and destroys a connection that emitted one.
  return withClient<ClaimClient, ClaimedBoard[]>(pool, async (client, guard) => {
    const query: Query = (text, values) => client.query(text, values);
    let boards: ClaimedBoard[];
    try {
      boards = await run(query, { ...input, claimPolicy }, maxBoards);
      await client.query('COMMIT');
    } catch (error) {
      // A connection whose BEGIN or ROLLBACK failed may still hold a transaction and its row locks: destroy it.
      await client.query('ROLLBACK').catch(() => {
        guard.markBroken();
      });
      throw error;
    }
    return boards;
  });
}
