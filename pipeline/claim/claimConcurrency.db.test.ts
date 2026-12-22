// Row D6: the claim and the D5b commit fence TOGETHER, on a REAL local PostgreSQL (npm run test:db):
// AC-P3 (no board is processed by two runs at once; a run whose lease expired commits nothing) with
// two real pools claiming at once and an injected clock that expires a lease, the crash before the
// commit, a duplicate delivery, and AC-P4 (the same fixtures twice change no state).
// Declared limit: the "runs" are connections of ONE Node process, not separate OS processes.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { commitObservation } from '../commit/commitObservation.ts';
import { buildCommitInput, ok, rawRange } from '../commit/testing/fixtures.ts';
import type { CommitInput, CommitResult } from '../commit/types.ts';
import { claimBoards } from './claimBoards.ts';
import { makeClaimPolicy } from './policy.ts';
import { InvalidClaimInputError } from './errors.ts';
import { releaseLease, releaseRunLeases } from './releaseLease.ts';
import { shardOf } from './shard.ts';
import { at, boardWithoutLease, HOUR, insertBoard, lateBoard, leaseCheckViolations, leaseOf, MINUTE, mutableClock, resetTables, snapshot, snapshotState, T0 } from './testing/support.ts';
import type { ClaimedBoard } from './types.ts';

let db: TestDatabase;
let session: pg.Client;
let pool: pg.Pool;
let poolA: pg.Pool;
let poolB: pg.Pool;
const clock = mutableClock();

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  pool = new pg.Pool({ connectionString: db.url, max: 8 });
  poolA = new pg.Pool({ connectionString: db.url, max: 8 });
  poolB = new pg.Pool({ connectionString: db.url, max: 8 });
});

afterAll(async () => {
  await Promise.allSettled([pool?.end(), poolA?.end(), poolB?.end()]);
  await db?.drop();
});

beforeEach(async () => {
  await resetTables(session);
  clock.set(T0);
});

afterEach(async () => {
  expect(await leaseCheckViolations(session)).toBe(0);
  for (const p of [pool, poolA, poolB]) {
    expect(p.waitingCount).toBe(0);
    expect(p.idleCount).toBe(p.totalCount);
  }
});

const ids = (boards: readonly { id: number }[]) => boards.map((board) => board.id);
const POLICY_1 = makeClaimPolicy({ shardCount: 1 });
const claim = (from: pg.Pool, runId: string, extra: Partial<Parameters<typeof claimBoards>[1]> = {}) =>
  claimBoards(from, { runId, shardIndex: 0, maxBoards: 1000, claimPolicy: POLICY_1, clock: clock.read, ...extra });
const freeAll = () => session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL');

/**
 * The commit the way D15a will build it: classified and normalised by the real code from fixtures,
 * stamped with the CLAIM's poll id, owner and token, and fenced on the SAME injected clock as the claim.
 */
function commitInputFor(board: ClaimedBoard, o: { count?: number; observedAt?: Date; releaseLease?: boolean; poll?: string } = {}): CommitInput {
  const observedAt = o.observedAt ?? clock.read();
  const input = buildCommitInput({
    boardId: board.id,
    result: ok(rawRange(1, o.count ?? 5)),
    poll: 1,
    observedAt,
    leaseOwner: board.lease.owner,
    leaseToken: board.lease.token,
    lastJobCount: board.state.lastJobCount,
    consecutiveFailures: board.state.consecutiveFailures,
    possiblyInScopeSeen: true,
    runId: board.lease.owner,
    fenceClock: clock.read,
    ...(o.releaseLease === undefined ? {} : { releaseLease: o.releaseLease }),
  });
  return { ...input, observation: { ...input.observation, pollId: o.poll ?? board.pollId } };
}
const commit = (board: ClaimedBoard, o: Parameters<typeof commitInputFor>[1] = {}): Promise<CommitResult> => commitObservation(pool, commitInputFor(board, o));

const count = async (table: string): Promise<number> => (await session.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number;

// ---------------------------------------------------------------------------------------
// AC-P3: no board is processed by two runs at once (two pools, claims at the same time)
// ---------------------------------------------------------------------------------------

describe('AC-P3: concurrent claims never return the same board', () => {
  const ROUNDS = 20;

  test(`two runs claim the same shard at once, ${ROUNDS} times: disjoint, complete, every lease is the claimer's`, async () => {
    for (let id = 1; id <= 100; id++) await insertBoard(session, lateBoard(id, id % 2 === 0 ? 'active' : 'watching', (id % 13) * HOUR + HOUR));
    let bothClaimed = 0;
    for (let round = 0; round < ROUNDS; round++) {
      await freeAll();
      await session.query('TRUNCATE scheduled_polls');
      const [a, b] = await Promise.all([claim(poolA, `run-a-${round}`, { maxBoards: 70 }), claim(poolB, `run-b-${round}`, { maxBoards: 70 })]);
      const all = [...ids(a), ...ids(b)];
      expect(new Set(all).size, `round ${round}: a board was returned twice`).toBe(all.length);
      expect(a.length).toBeLessThanOrEqual(70);
      expect(b.length).toBeLessThanOrEqual(70);
      expect(all.length, `round ${round}: SKIP LOCKED leaves nothing behind that the two together could take`).toBe(100);
      if (a.length > 0 && b.length > 0) bothClaimed++;
      // The table says the same as the returned leases: one owner and one token per board.
      const rows = (await session.query('SELECT id::int AS id, lease_owner, lease_token::text AS token FROM boards ORDER BY id')).rows;
      const returned = new Map([...a, ...b].map((board) => [board.id, board.lease]));
      for (const row of rows) {
        const lease = returned.get(row.id as number);
        expect(lease, `board ${row.id as number}`).toBeDefined();
        expect({ owner: row.lease_owner, token: row.token }).toEqual({ owner: lease?.owner, token: lease?.token });
      }
      expect(await count('scheduled_polls')).toBe(100);
    }
    // The race is real: in at least some rounds both runs got boards.
    expect(bothClaimed).toBeGreaterThan(0);
  });

  test(`8 shards, two runs per shard, 16 claims at once, ${ROUNDS} times: disjoint inside and across shards, each in its own shard`, async () => {
    const SHARDS = 8;
    for (let id = 1; id <= 400; id++) await insertBoard(session, lateBoard(id, id % 3 === 0 ? 'watching' : 'active', (id % 17) * HOUR + HOUR));
    const policy = makeClaimPolicy({ shardCount: SHARDS });
    for (let round = 0; round < ROUNDS; round++) {
      await freeAll();
      await session.query('TRUNCATE scheduled_polls');
      const calls = Array.from({ length: SHARDS }, (_, shard) => [
        claim(poolA, `a-${round}-${shard}`, { claimPolicy: policy, shardIndex: shard }),
        claim(poolB, `b-${round}-${shard}`, { claimPolicy: policy, shardIndex: shard }),
      ]).flat();
      const results = await Promise.all(calls);
      const all = results.flatMap(ids);
      expect(new Set(all).size, `round ${round}: a board was returned twice`).toBe(all.length);
      expect(all.length).toBe(400);
      results.forEach((claimed, index) => {
        const shard = Math.floor(index / 2);
        for (const board of claimed) expect(shardOf(board.id, SHARDS), `board ${board.id}`).toBe(shard);
      });
    }
  });

  test('a board locked by a commit in flight is skipped, never waited for: the claim returns at once with the others', async () => {
    for (let id = 1; id <= 3; id++) await insertBoard(session, lateBoard(id, 'active', id * HOUR));
    const holder = await db.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM boards WHERE id = 2 FOR UPDATE');
    try {
      const claimed = await claim(pool, 'run-a');
      expect(ids(claimed)).toEqual([3, 1]); // 3 hours late and 1 hour late; board 2 is locked and skipped
      expect(await leaseOf(session, 2)).toEqual({ owner: null, token: null, until: null });
    } finally {
      await holder.query('ROLLBACK');
    }
    expect(ids(await claim(pool, 'run-b'))).toEqual([2]);
  });
});

// ---------------------------------------------------------------------------------------
// AC-P3: a run whose lease expired commits nothing
// ---------------------------------------------------------------------------------------

describe('AC-P3: the expired writer', () => {
  test('run A claims, its lease expires, run B claims the same board: A\'s commit is stale_lease and writes nothing, B\'s commit succeeds', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [a] = await claim(pool, 'run-a');
    expect(a.lease.until.toISOString()).toBe(at(30 * MINUTE).toISOString());

    clock.set(at(31 * MINUTE));
    const [b] = await claim(pool, 'run-b');
    expect(b.id).toBe(1);
    expect(b.lease.token).not.toBe(a.lease.token);

    // A, slow, finishes its fetch and commits: refused, and not a single row changes.
    const before = await snapshotState(session);
    const refused = await commit(a, { observedAt: clock.read() });
    expect(refused).toEqual({ status: 'stale_lease' });
    expect(await snapshotState(session)).toBe(before);
    expect(await count('fetches')).toBe(0);
    expect(await count('postings')).toBe(0);
    expect(await leaseOf(session, 1)).toMatchObject({ owner: 'run-b', token: b.lease.token });

    // B commits the same poll (it was reused): applied, once.
    expect(b.pollId).toBe(a.pollId);
    const done = await commit(b);
    expect(done).toMatchObject({ status: 'committed', outcome: 'healthy', lifecycle: { inserted: 5 } });
    expect(await count('fetches')).toBe(1);
    expect(await count('postings')).toBe(5);
    expect(await leaseOf(session, 1)).toEqual({ owner: null, token: null, until: null });
  });

  test('an expired lease alone (nobody reclaimed the board) is enough: the commit is refused, the old token still on the row', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [a] = await claim(pool, 'run-a');
    clock.set(at(30 * MINUTE)); // lease_until is not after the wall clock any more
    const before = await snapshotState(session);
    expect(await commit(a)).toEqual({ status: 'stale_lease' });
    expect(await snapshotState(session)).toBe(before);
    expect(await leaseOf(session, 1)).toMatchObject({ owner: 'run-a', token: a.lease.token });
    // one millisecond earlier it would have held
    clock.set(at(30 * MINUTE - 1));
    expect(await commit(a)).toMatchObject({ status: 'committed' });
  });

  test('a stale holder cannot free the newer holder\'s lease, and cannot commit even with the right owner name', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [a] = await claim(pool, 'run-same-name');
    clock.set(at(31 * MINUTE));
    const [b] = await claim(pool, 'run-same-name'); // a restarted job reuses the run id: only the token tells them apart
    expect(b.lease.token).not.toBe(a.lease.token);
    expect(await releaseLease(pool, { boardId: 1, token: a.lease.token })).toBe(false);
    expect(await commit(a)).toEqual({ status: 'stale_lease' });
    expect(await commit(b)).toMatchObject({ status: 'committed' });
  });
});

describe('bulk cleanup is fenced by the tokens the run claimed (D6-1)', () => {
  test('the Checker\'s scenario: A expires, B reclaims under the SAME owner id and a new token, A\'s cleanup with A\'s tokens frees nothing of B\'s, and C cannot claim B\'s board', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    await insertBoard(session, lateBoard(2, 'active', 2 * HOUR));
    const a = await claim(pool, 'restarted-job');
    expect(a).toHaveLength(2);
    clock.set(at(31 * MINUTE)); // A's leases are over
    const b = await claim(pool, 'restarted-job'); // the restarted job reuses the run id
    expect(b).toHaveLength(2);
    for (const board of b) expect(board.lease.token).not.toBe(a.find((other) => other.id === board.id)?.lease.token);

    // A, late, cleans up what it claimed but did not process: B's live leases are not A's to free.
    expect(await releaseRunLeases(pool, { runId: 'restarted-job', tokens: a.map((board) => board.lease.token) })).toBe(0);
    for (const board of b) expect(await leaseOf(session, board.id)).toEqual({ owner: 'restarted-job', token: board.lease.token, until: board.lease.until });
    // C cannot take B's boards while B's deadline is ahead.
    clock.set(at(32 * MINUTE));
    expect(await claim(pool, 'run-c')).toEqual([]);
    // B's own cleanup, with B's tokens, frees them (and only them).
    expect(await releaseRunLeases(pool, { runId: 'restarted-job', tokens: b.map((board) => board.lease.token) })).toBe(2);
    expect(ids(await claim(pool, 'run-c')).sort()).toEqual([1, 2]);
  });

  test('only the boards whose tokens are listed are freed; the run\'s other leases stay', async () => {
    for (let id = 1; id <= 3; id++) await insertBoard(session, lateBoard(id, 'active', id * HOUR));
    const claimed = await claim(pool, 'run-a');
    const [first, second, third] = claimed;
    expect(await releaseRunLeases(pool, { runId: 'run-a', tokens: [first.lease.token, second.lease.token] })).toBe(2);
    expect(await leaseOf(session, first.id)).toEqual({ owner: null, token: null, until: null });
    expect(await leaseOf(session, second.id)).toEqual({ owner: null, token: null, until: null });
    expect(await leaseOf(session, third.id)).toMatchObject({ owner: 'run-a', token: third.lease.token });
  });

  test('a token under another owner name frees nothing (the owner is part of the fence)', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [a] = await claim(pool, 'run-a');
    expect(await releaseRunLeases(pool, { runId: 'run-other', tokens: [a.lease.token] })).toBe(0);
    expect(await leaseOf(session, 1)).toMatchObject({ owner: 'run-a', token: a.lease.token });
  });

  test('an empty token list releases nothing and takes no connection', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [a] = await claim(pool, 'run-a');
    const taken = { connects: 0 };
    const counting = { connect: () => (taken.connects++, pool.connect()) };
    expect(await releaseRunLeases(counting as never, { runId: 'run-a', tokens: [] })).toBe(0);
    expect(taken.connects).toBe(0);
    expect(await leaseOf(session, 1)).toMatchObject({ owner: 'run-a', token: a.lease.token });
  });

  test.each([
    ['a token that is not a uuid', { runId: 'run-a', tokens: ['nope'] }],
    ['no token list at all', { runId: 'run-a' } as never],
    ['an empty run id', { runId: '', tokens: [] }],
  ])('%s is refused', async (_name, input) => {
    await expect(releaseRunLeases(pool, input)).rejects.toBeInstanceOf(InvalidClaimInputError);
  });
});

describe('crash before the commit', () => {
  test('A claims and never commits: after the lease expires B reclaims, the board is exactly as before A, A\'s poll id is REUSED and B\'s commit applies once', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const boardBefore = await boardWithoutLease(session, 1);
    const [a] = await claim(pool, 'run-a');
    // run A crashes: nothing else happens. No partial rows of any kind.
    expect(await boardWithoutLease(session, 1)).toEqual(boardBefore);
    expect(await count('fetches')).toBe(0);
    expect(await count('postings')).toBe(0);

    clock.set(at(31 * MINUTE));
    const [b] = await claim(pool, 'run-b');
    expect(await boardWithoutLease(session, 1)).toEqual(boardBefore);
    expect(await count('fetches')).toBe(0);
    expect(await count('postings')).toBe(0);
    expect(b.lease.token).not.toBe(a.lease.token);
    expect(b.pollId).toBe(a.pollId);
    expect(b.pollReused).toBe(true);
    expect(await count('scheduled_polls')).toBe(1);

    // B commits with A's poll id: applied once; a replay of that poll id applies nothing more.
    const first = await commit(b, { releaseLease: false });
    expect(first).toMatchObject({ status: 'committed', outcome: 'healthy', lifecycle: { inserted: 5, updated: 0 } });
    const after = await snapshotState(session);
    expect(await commit(b, { releaseLease: false })).toEqual({ status: 'already_applied' });
    expect(await snapshotState(session)).toBe(after);
    expect((await session.query(`SELECT poll_id::text AS poll_id FROM fetches`)).rows).toEqual([{ poll_id: a.pollId }]);
  });

  test('a claim that crashed after its COMMIT but before any fetch also leaves the board and its poll reusable', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    await insertBoard(session, { id: 2, tier: 'candidate' });
    const first = await claim(pool, 'run-a');
    clock.set(at(45 * MINUTE));
    const second = await claim(pool, 'run-b');
    expect(Object.fromEntries(second.map((board) => [board.id, board.pollId]))).toEqual(Object.fromEntries(first.map((board) => [board.id, board.pollId])));
    expect(second.every((board) => board.pollReused)).toBe(true);
  });
});

describe('duplicate delivery', () => {
  test('the same poll_id committed twice: the second is already_applied and changes nothing (no second miss)', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [board] = await claim(pool, 'run-a');
    expect(await commit(board, { count: 5, releaseLease: false })).toMatchObject({ status: 'committed' });

    // a later poll sees only 4 of the 5 postings: a MISS for the fifth, applied once
    clock.set(at(3 * HOUR));
    await session.query('UPDATE boards SET next_due_at = $1', [at(2 * HOUR)]);
    await releaseLease(pool, { boardId: 1, token: board.lease.token });
    const [again] = await claim(pool, 'run-a2');
    expect(again.pollId).not.toBe(board.pollId);
    const input = commitInputFor(again, { count: 4, releaseLease: false });
    expect(await commitObservation(pool, input)).toMatchObject({ status: 'committed', lifecycle: { counts: { missing: 1 } } });
    const after = await snapshotState(session);
    expect(await commitObservation(pool, input)).toEqual({ status: 'already_applied' });
    expect(await snapshotState(session)).toBe(after);
    expect((await session.query(`SELECT miss_count FROM postings WHERE external_id = 'job-5'`)).rows[0].miss_count).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------
// AC-P4: the same fixtures twice change no state on the second run
// ---------------------------------------------------------------------------------------

describe('AC-P4: claim, commit, claim again at the same instant, replay', () => {
  test.each([
    ['the lease was released by the commit (default)', true],
    ['the lease is still held (the replay reaches the observation key)', false],
  ])('%s', async (_name, release) => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    await insertBoard(session, lateBoard(2, 'watching', 2 * HOUR));
    const claimed = await claim(pool, 'run-a');
    expect(ids(claimed)).toEqual([1, 2]); // active 1 h late (ratio 0.5) ahead of watching 2 h late (0.08)
    const inputs = claimed.map((board) => commitInputFor(board, { releaseLease: release }));
    for (const input of inputs) expect(await commitObservation(pool, input)).toMatchObject({ status: 'committed', outcome: 'healthy' });
    expect(await leaseOf(session, 1)).toEqual(release ? { owner: null, token: null, until: null } : { owner: 'run-a', token: claimed[0].lease.token, until: claimed[0].lease.until });

    // claim again at the same instant: both boards' next_due_at moved on, so nothing is due (and, when kept, nothing is free either)
    expect(await claim(pool, 'run-b')).toEqual([]);

    // replay the SAME observations (the same poll ids): no row of any table changes
    const before = await snapshotState(session);
    for (const input of inputs) expect(await commitObservation(pool, input)).toEqual({ status: release ? 'stale_lease' : 'already_applied' });
    expect(await snapshotState(session)).toBe(before);
    expect(await count('fetches')).toBe(2);
    expect(await count('postings')).toBe(10);
  });

  test('replay with the lease still held answers already_applied (the observation key), and the snapshot is identical', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [board] = await claim(pool, 'run-a');
    const input = commitInputFor(board, { releaseLease: false });
    expect(await commitObservation(pool, input)).toMatchObject({ status: 'committed' });
    expect(await claim(pool, 'run-b')).toEqual([]); // not due (next_due_at moved) and leased
    const before = await snapshotState(session);
    expect(await commitObservation(pool, input)).toEqual({ status: 'already_applied' });
    expect(await snapshotState(session)).toBe(before);
  });

  test('a board whose commit released the lease is claimable at its new next_due_at only', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [board] = await claim(pool, 'run-a');
    expect(await commit(board)).toMatchObject({ status: 'committed' }); // releaseLease defaults to true
    const dueAt = (await session.query('SELECT next_due_at FROM boards WHERE id = 1')).rows[0].next_due_at as Date;
    expect(dueAt.toISOString()).toBe(at(2 * HOUR).toISOString()); // observed at T0 + the active cadence

    clock.set(new Date(dueAt.getTime() - 1));
    expect(await claim(pool, 'run-b')).toEqual([]);
    clock.set(dueAt);
    const [next] = await claim(pool, 'run-b');
    expect(next.id).toBe(1);
    // the earlier poll has its fetches row, so the new claim has a NEW poll
    expect(next.pollId).not.toBe(board.pollId);
    expect(next.pollReused).toBe(false);
    expect(await count('scheduled_polls')).toBe(2);
  });

  test('the table snapshot helper sees every table (a sanity check on the comparison itself)', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const before = await snapshotState(session);
    await claim(pool, 'run-a');
    expect(await snapshotState(session)).not.toBe(before);
    expect(await snapshot(session, ['boards'])).toContain('run-a');
  });
});
