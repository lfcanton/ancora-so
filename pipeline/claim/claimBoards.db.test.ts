// Row D6: the claim on a REAL local PostgreSQL (npm run test:db): what is due, the lease, the shard,
// the SQL mirror of the D4 order against `selectDueBoards`, poll ids, release, carry-over. The
// concurrent runs, the expired writer and the replays are in `claimConcurrency.db.test.ts`.
// Tests are tables of cases in data; every instant is an injected clock, the pseudo-random
// population is seeded.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { DEFAULT_SCHEDULE_POLICY, makeSchedulePolicy } from '../scheduling/policy.ts';
import { selectDueBoards } from '../scheduling/selectDue.ts';
import { claimBoards } from './claimBoards.ts';
import { InvalidClaimInputError } from './errors.ts';
import { DEFAULT_CLAIM_POLICY, makeClaimPolicy } from './policy.ts';
import { releaseLease, releaseRunLeases } from './releaseLease.ts';
import { SHARD_MODULUS, SHARD_MULTIPLIER, shardExpressionSql, shardOf } from './shard.ts';
import { at, candidatesOf, DAY, HOUR, insertBoard, lateBoard, leaseCheckViolations, leaseOf, MINUTE, mutableClock, populationSeeds, resetTables, snapshot, T0, type Row } from './testing/support.ts';
import type { ClaimClient, ClaimPool } from './types.ts';

let db: TestDatabase;
let pool: pg.Pool;
let session: pg.Client;
const clock = mutableClock();

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  pool = new pg.Pool({ connectionString: db.url, max: 8 });
});

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

beforeEach(async () => {
  await resetTables(session);
  clock.set(T0);
});

afterEach(async () => {
  // The lease rule holds after every scenario, and no claim leaves a connection checked out.
  expect(await leaseCheckViolations(session)).toBe(0);
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

const ids = (boards: readonly { id: number }[]) => boards.map((board) => board.id);
const tokensOf = (boards: readonly { lease: { token: string } }[]) => boards.map((board) => board.lease.token);
const claim = (runId: string, extra: Partial<Parameters<typeof claimBoards>[1]> = {}) =>
  claimBoards(pool, { runId, shardIndex: 0, maxBoards: 1000, claimPolicy: makeClaimPolicy({ shardCount: 1 }), clock: clock.read, ...extra });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Spy {
  readonly pool: ClaimPool;
  readonly statements: string[];
  readonly releases: (boolean | undefined)[];
  connects: number;
}

/** A pool that records every statement and release, can run a hook before a statement, and can fail on demand. */
function spyPool(opts: { failWhen?: (text: string) => boolean; failRollback?: boolean; before?: (text: string, client: ClaimClient) => Promise<void> } = {}): Spy {
  const spy: Spy = {
    statements: [],
    releases: [],
    connects: 0,
    pool: {
      async connect(): Promise<ClaimClient> {
        spy.connects++;
        const client = await pool.connect();
        const wrapped: ClaimClient = {
          async query(text, values) {
            spy.statements.push(text);
            if (opts.failWhen?.(text)) throw new Error('injected failure');
            if (opts.failRollback === true && text === 'ROLLBACK') throw new Error('injected rollback failure');
            // The hook runs on the SAME connection, so it sees the open transaction.
            if (opts.before !== undefined) await opts.before(text, { query: (t, v) => client.query(t, v) as never, release: () => undefined });
            return (await client.query(text, values)) as never;
          },
          release(destroy) {
            spy.releases.push(destroy);
            client.release(destroy);
          },
        };
        return wrapped;
      },
    },
  };
  return spy;
}

// ---------------------------------------------------------------------------------------
// decision 1 and 3: what is due, the lease, the order
// ---------------------------------------------------------------------------------------

describe('what a claim takes', () => {
  interface Case {
    readonly name: string;
    readonly seed: Parameters<typeof insertBoard>[1];
    readonly claimed: boolean;
  }
  const cases: Case[] = [
    { name: 'due: next_due_at in the past', seed: lateBoard(1, 'active', MINUTE), claimed: true },
    { name: 'due: next_due_at exactly now', seed: lateBoard(1, 'active', 0), claimed: true },
    { name: 'not due: next_due_at 1 ms ahead', seed: lateBoard(1, 'active', -1), claimed: false },
    { name: 'not due: a gone board however late', seed: lateBoard(1, 'gone', 30 * DAY), claimed: false },
    { name: 'not due: a gone board that was never scheduled', seed: { id: 1, tier: 'gone' }, claimed: false },
    { name: 'due: never scheduled (next_due_at and last_fetch_at both null)', seed: { id: 1, tier: 'candidate' }, claimed: true },
    { name: 'not due: PARKED (next_due_at null, last_fetch_at set)', seed: { id: 1, tier: 'candidate', lastFetchAt: at(-DAY) }, claimed: false },
    {
      name: 'not due: a live lease (ends 1 ms from now)',
      seed: lateBoard(1, 'active', HOUR, T0, { leaseOwner: 'other', leaseToken: '00000000-0000-4000-8000-000000000042', leaseUntil: at(1) }),
      claimed: false,
    },
    {
      name: 'due: a lease that ends exactly now is over',
      seed: lateBoard(1, 'active', HOUR, T0, { leaseOwner: 'other', leaseToken: '00000000-0000-4000-8000-000000000042', leaseUntil: at(0) }),
      claimed: true,
    },
    {
      name: 'due: an expired lease (a crashed run)',
      seed: lateBoard(1, 'active', HOUR, T0, { leaseOwner: 'other', leaseToken: '00000000-0000-4000-8000-000000000042', leaseUntil: at(-MINUTE) }),
      claimed: true,
    },
    {
      name: 'not due: never scheduled but leased',
      seed: { id: 1, tier: 'candidate', leaseOwner: 'other', leaseToken: '00000000-0000-4000-8000-000000000042', leaseUntil: at(HOUR) },
      claimed: false,
    },
  ];

  test.each(cases.map((row) => [row.name, row] as const))('%s', async (_name, row) => {
    await insertBoard(session, row.seed);
    const before = await snapshot(session, ['boards']);
    const claimed = await claim('run-a');
    expect(ids(claimed)).toEqual(row.claimed ? [1] : []);
    if (!row.claimed) {
      // Not claimed means not touched: the row is exactly as it was, and no poll was written.
      expect(await snapshot(session, ['boards'])).toBe(before);
      expect((await session.query('SELECT count(*)::int AS n FROM scheduled_polls')).rows[0].n).toBe(0);
    }
  });
});

describe('the lease', () => {
  test('owner is the run, the token is a fresh uuid per board, lease_until is the claim time plus leaseMs; the row says the same', async () => {
    for (const id of [1, 2, 3]) await insertBoard(session, lateBoard(id, 'active', HOUR));
    const claimed = await claim('run-a');
    expect(claimed).toHaveLength(3);
    const tokens = new Set(claimed.map((board) => board.lease.token));
    expect(tokens.size).toBe(3);
    for (const board of claimed) {
      expect(board.lease.owner).toBe('run-a');
      expect(board.lease.token).toMatch(UUID);
      expect(board.lease.until.toISOString()).toBe(at(DEFAULT_CLAIM_POLICY.leaseMs).toISOString());
      const row = await leaseOf(session, board.id);
      expect(row).toEqual({ owner: 'run-a', token: board.lease.token, until: board.lease.until });
    }
  });

  test('leaseMs is policy: 10 min', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [board] = await claim('run-a', { claimPolicy: makeClaimPolicy({ shardCount: 1, leaseMs: 10 * MINUTE }) });
    expect(board.lease.until.toISOString()).toBe(at(10 * MINUTE).toISOString());
  });

  test('an expired lease is reclaimed with a NEW token and a new lease_until; the old holder cannot get it back', async () => {
    const oldToken = '00000000-0000-4000-8000-000000000042';
    await insertBoard(session, lateBoard(1, 'active', HOUR, T0, { leaseOwner: 'dead-run', leaseToken: oldToken, leaseUntil: at(-MINUTE) }));
    const [board] = await claim('run-b');
    expect(board.lease.owner).toBe('run-b');
    expect(board.lease.token).not.toBe(oldToken);
    expect(board.lease.until.toISOString()).toBe(at(30 * MINUTE).toISOString());
    expect(await leaseOf(session, 1)).toEqual({ owner: 'run-b', token: board.lease.token, until: board.lease.until });
    // while run-b holds it, nobody else claims it
    expect(await claim('run-c')).toEqual([]);
  });

  test('a lease that has not expired is never taken; once its time passes, the board is claimable again', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [first] = await claim('run-a');
    clock.set(at(30 * MINUTE - 1));
    expect(await claim('run-b')).toEqual([]);
    clock.set(at(30 * MINUTE));
    const [second] = await claim('run-b');
    expect(second.id).toBe(1);
    expect(second.lease.token).not.toBe(first.lease.token);
  });

  test('without an injected clock the lease runs on the database clock', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR, new Date(Date.parse('2026-01-01T00:00:00Z'))));
    const before = (await session.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
    const [board] = await claimBoards(pool, { runId: 'run-a', shardIndex: 0, claimPolicy: makeClaimPolicy({ shardCount: 1 }) });
    const after = (await session.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
    const startedAt = board.lease.until.getTime() - DEFAULT_CLAIM_POLICY.leaseMs;
    expect(startedAt).toBeGreaterThanOrEqual(before.getTime() - 1);
    expect(startedAt).toBeLessThanOrEqual(after.getTime());
    expect(startedAt % 1).toBe(0);
  });

  test('a claim returns what D15a needs: BoardRef and BoardState columns, the lease, the poll', async () => {
    await insertBoard(session, { ...lateBoard(7, 'watching', 2 * DAY), consecutiveFailures: 2 });
    await session.query(`UPDATE boards SET last_job_count = 12, not_found_count = 1, blocked_by_robots = false, cadence_seconds = 86400 WHERE id = 7`);
    const [board] = await claim('run-a');
    expect(board).toMatchObject({ id: 7, companyId: 1, ats: 'toy', host: 'boards.example.com', slug: 'board-7', pollReason: 'retry', pollReused: false });
    expect(board.state).toMatchObject({ id: 7, tier: 'watching', lastJobCount: 12, consecutiveFailures: 2, notFoundCount: 1, blockedByRobots: false, cadenceSeconds: 86400 });
    expect(board.state.nextDueAt?.toISOString()).toBe(at(-2 * DAY).toISOString());
    expect(board.state.createdAt).toBeInstanceOf(Date);
    expect(board.pollId).toMatch(UUID);
  });
});

describe('the order of a claim is DUE_ORDER', () => {
  test('crafted: class rank first (D15b-3), then ratio, then tier priority, then older due date, then id', async () => {
    const seeds = [
      lateBoard(1, 'active', 2 * HOUR), // class 0, ratio 1
      lateBoard(2, 'active', 6 * HOUR), // class 0, ratio 3
      lateBoard(3, 'watching', DAY), // class 1, ratio 1
      lateBoard(4, 'dormant', 8 * DAY), // class 1, ratio 8/7
      lateBoard(5, 'active', 3 * HOUR), // class 0, ratio 1.5
      { id: 6, tier: 'candidate' as const, createdAt: at(-DAY) }, // class 2, never scheduled
    ];
    for (const seed of seeds) await insertBoard(session, seed);
    expect(ids(await claim('run-a'))).toEqual([2, 5, 1, 4, 3, 6]);
  });

  test('D15b-3: a never-scheduled candidate NEVER outranks an active board, however long it has waited; among candidates the oldest is first', async () => {
    await insertBoard(session, lateBoard(1, 'active', 4 * HOUR));
    await insertBoard(session, { id: 2, tier: 'candidate', createdAt: at(-3 * DAY) });
    await insertBoard(session, { id: 3, tier: 'candidate', createdAt: at(0) });
    await insertBoard(session, { id: 4, tier: 'candidate', createdAt: at(-400 * DAY) });
    await insertBoard(session, lateBoard(5, 'watching', 20 * DAY));
    expect(ids(await claim('run-a'))).toEqual([1, 5, 4, 2, 3]);
  });

  test('D15b-3: with spare capacity the candidates ARE claimed (no quota, the class only decides who goes first): maxBoards 20 takes 3 active, 2 watching and 15 candidates', async () => {
    for (let id = 1; id <= 3; id += 1) await insertBoard(session, lateBoard(id, 'active', 3 * HOUR));
    for (let id = 4; id <= 5; id += 1) await insertBoard(session, lateBoard(id, 'watching', 2 * DAY));
    for (let id = 6; id <= 40; id += 1) await insertBoard(session, { id, tier: 'candidate', createdAt: at(-5 * DAY) });
    const claimed = await claim('run-a', { maxBoards: 20 });
    expect(ids(claimed).slice(0, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(claimed.filter((board) => board.state.tier === 'candidate' || board.state.tier === 'watching' || board.state.tier === 'active')).toHaveLength(20);
    expect(claimed.filter((board) => board.state.lastFetchAt === null && board.state.nextDueAt === null)).toHaveLength(15);
  });

  test('the cadences come from the schedule policy passed in (a 14 d dormant cadence halves the urgency)', async () => {
    await insertBoard(session, lateBoard(1, 'dormant', 7 * DAY));
    await insertBoard(session, lateBoard(2, 'watching', 0.75 * DAY));
    expect(ids(await claim('run-a'))).toEqual([1, 2]);
    await session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL');
    const custom = makeSchedulePolicy({ cadenceMs: { dormant: 14 * DAY } });
    expect(ids(await claim('run-b', { schedulePolicy: custom }))).toEqual([2, 1]);
  });
});

describe('PARITY: the SQL claim order equals selectDueBoards on a seeded population (decision 3)', () => {
  // The precision assumption (SQL microseconds vs JS milliseconds) is in dueSql.ts: every timestamp here is a whole millisecond.
  const NOWS = [T0, at(37 * MINUTE + 11), at(2 * HOUR), at(13 * HOUR + 5), at(3 * DAY + 1), at(9 * DAY)];
  const MAX_BOARDS = [1, 2, 7, 50, 120, 300, 1000];

  test('300 boards, several instants, several maxBoards: identical ids in identical order', async () => {
    const seeds = populationSeeds(20261222, 300);
    for (const seed of seeds) await insertBoard(session, seed);
    const candidates = await candidatesOf(session);
    expect(candidates).toHaveLength(300);
    const initialLeases = (await session.query('SELECT id, lease_owner, lease_token, lease_until FROM boards ORDER BY id')).rows;
    let compared = 0;
    let dueTotal = 0;
    for (const now of NOWS) {
      for (const maxBoards of MAX_BOARDS) {
        const expected = selectDueBoards(candidates, now, { maxBoards }, DEFAULT_SCHEDULE_POLICY).selected;
        clock.set(now);
        const claimed = await claim('parity-run', { maxBoards });
        expect(ids(claimed), `now ${now.toISOString()} maxBoards ${maxBoards}`).toEqual(ids(expected));
        compared++;
        dueTotal += expected.length;
        // put the population back as it was: leases and nothing else were changed
        for (const row of initialLeases) {
          await session.query('UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = $4 WHERE id = $1', [row.id, row.lease_owner, row.lease_token, row.lease_until]);
        }
      }
    }
    expect(compared).toBe(NOWS.length * MAX_BOARDS.length);
    expect(dueTotal).toBeGreaterThan(1000);
    // the population really has the shapes it claims to
    const shapes = (await session.query(`SELECT count(*) FILTER (WHERE tier = 'gone')::int AS gone, count(*) FILTER (WHERE next_due_at IS NULL AND last_fetch_at IS NULL)::int AS never,
        count(*) FILTER (WHERE next_due_at IS NULL AND last_fetch_at IS NOT NULL)::int AS parked, count(*) FILTER (WHERE lease_until > $1)::int AS leased,
        count(*) FILTER (WHERE lease_until <= $1)::int AS expired FROM boards`, [T0])).rows[0];
    for (const [shape, count] of Object.entries(shapes)) expect(count as number, shape).toBeGreaterThan(10);
  });

  test('PROPERTY (D15b-3): over 12 random populations of every tier (never-scheduled, parked, gone, leased and expired included) the SQL order equals the pure order, and no candidate is ever claimed before a due active board', async () => {
    let compared = 0;
    for (let seed = 1; seed <= 12; seed += 1) {
      await resetTables(session);
      for (const board of populationSeeds(900 + seed, 80)) await insertBoard(session, board);
      const candidates = await candidatesOf(session);
      for (const now of [T0, at(3 * HOUR + seed), at(2 * DAY), at(11 * DAY + 7)]) {
        const expected = selectDueBoards(candidates, now, { maxBoards: 1000 }, DEFAULT_SCHEDULE_POLICY).selected;
        clock.set(now);
        const claimed = await claim('property-run', { maxBoards: 1000 });
        expect(ids(claimed), `seed ${seed} now ${now.toISOString()}`).toEqual(ids(expected));
        const tiers = claimed.map((board) => board.state.tier);
        const firstCandidate = tiers.indexOf('candidate');
        if (firstCandidate >= 0) expect(tiers.slice(firstCandidate).includes('active'), `seed ${seed}: an active board after a candidate`).toBe(false);
        const firstLower = tiers.findIndex((tier) => tier !== 'active');
        if (firstLower >= 0) expect(tiers.slice(firstLower).includes('active'), `seed ${seed}: an active board after a lower class`).toBe(false);
        compared += 1;
        await session.query(`UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE lease_owner = 'property-run'`);
      }
    }
    expect(compared).toBe(48);
  });

  test('the same holds with a non-default schedule policy (cadences come from the parameters)', async () => {
    const custom = makeSchedulePolicy({ cadenceMs: { active: 3 * HOUR, watching: 12 * HOUR, candidate: 6 * HOUR, dormant: 14 * DAY } });
    for (const seed of populationSeeds(7, 300)) await insertBoard(session, seed);
    const candidates = await candidatesOf(session);
    for (const now of [T0, at(5 * HOUR + 3), at(4 * DAY)]) {
      const expected = selectDueBoards(candidates, now, { maxBoards: 90 }, custom).selected;
      clock.set(now);
      const claimed = await claim('parity-custom', { maxBoards: 90, schedulePolicy: custom });
      expect(ids(claimed), now.toISOString()).toEqual(ids(expected));
      await session.query(`UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE lease_owner = 'parity-custom'`);
    }
  });
});

// ---------------------------------------------------------------------------------------
// decision 2: sharding
// ---------------------------------------------------------------------------------------

describe('sharding', () => {
  test('PARITY: the SQL expression and shardOf agree on 5,000 ids for shardCount 1, 4 and 7', async () => {
    for (const shardCount of [1, 4, 7]) {
      const expression = shardExpressionSql('g.id', '$1');
      const result = await session.query(`SELECT g.id::int AS id, ${expression}::int AS shard FROM generate_series(1, 5000) AS g(id)`, [shardCount]);
      expect(result.rows).toHaveLength(5000);
      const mismatches = result.rows.filter((row) => row.shard !== shardOf(row.id as number, shardCount));
      expect(mismatches, `shardCount ${shardCount}`).toEqual([]);
    }
  });

  test('numeric arithmetic cannot overflow near the bigint limit (the SQL answer is the exact integer formula)', async () => {
    const bigIds = ['9223372036854775807', '9007199254740993', '4611686018427387904', '4294967297'];
    for (const id of bigIds) {
      for (const shardCount of [4, 7]) {
        const row = (await session.query(`SELECT ${shardExpressionSql('t.id', '$2')}::int AS shard FROM (SELECT $1::bigint AS id) AS t`, [id, shardCount])).rows[0];
        const expected = Number(((BigInt(id) * BigInt(SHARD_MULTIPLIER)) % BigInt(SHARD_MODULUS)) % BigInt(shardCount));
        expect(row.shard, `${id} mod ${shardCount}`).toBe(expected);
      }
    }
  });

  test('each shard claims only its own boards; the shards are disjoint and their union is what one unsharded claim takes', async () => {
    for (let id = 1; id <= 120; id++) await insertBoard(session, lateBoard(id, id % 2 === 0 ? 'active' : 'watching', (id % 7) * HOUR + HOUR));
    const sharded: number[][] = [];
    for (const shardCount of [4, 7]) {
      const policy = makeClaimPolicy({ shardCount });
      const perShard: number[][] = [];
      for (let shardIndex = 0; shardIndex < shardCount; shardIndex++) {
        const claimed = await claim(`run-${shardCount}-${shardIndex}`, { claimPolicy: policy, shardIndex });
        for (const board of claimed) expect(shardOf(board.id, shardCount), `board ${board.id}`).toBe(shardIndex);
        perShard.push(ids(claimed));
      }
      const union = perShard.flat();
      expect(new Set(union).size, `shardCount ${shardCount}: disjoint`).toBe(union.length);
      expect(union.sort((a, b) => a - b)).toEqual(Array.from({ length: 120 }, (_, index) => index + 1));
      sharded.push(union);
      await session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL');
    }
    const single = ids(await claim('run-single'));
    expect([...single].sort((a, b) => a - b)).toEqual([...sharded[0]].sort((a, b) => a - b));
    expect([...single].sort((a, b) => a - b)).toEqual([...sharded[1]].sort((a, b) => a - b));
  });

  test('within a shard the order is still DUE_ORDER', async () => {
    for (let id = 1; id <= 60; id++) await insertBoard(session, lateBoard(id, 'active', (id % 11) * HOUR + HOUR));
    const candidates = (await candidatesOf(session)).filter((board) => shardOf(board.id, 4) === 2);
    const expected = selectDueBoards(candidates, T0, { maxBoards: 1000 }).selected;
    expect(ids(await claim('run-a', { claimPolicy: makeClaimPolicy({ shardCount: 4 }), shardIndex: 2 }))).toEqual(ids(expected));
  });
});

// ---------------------------------------------------------------------------------------
// decision 4: poll ids
// ---------------------------------------------------------------------------------------

const polls = async (): Promise<Row[]> => (await session.query('SELECT poll_id::text AS poll_id, board_id::text AS board_id, reason, due_at, created_at FROM scheduled_polls ORDER BY created_at, board_id')).rows;

describe('poll ids (C3)', () => {
  test('every claimed board gets a persisted poll: cadence by default, retry after failures; due_at is next_due_at, or the claim time when never scheduled', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    await insertBoard(session, { ...lateBoard(2, 'active', 3 * HOUR), consecutiveFailures: 2 });
    await insertBoard(session, { id: 3, tier: 'candidate' });
    const claimed = await claim('run-a');
    expect(claimed).toHaveLength(3);
    const rows = await polls();
    expect(rows).toHaveLength(3);
    const byBoard = new Map(rows.map((row) => [Number(row.board_id), row]));
    for (const board of claimed) {
      const row = byBoard.get(board.id);
      expect(row?.poll_id).toBe(board.pollId);
      expect(row?.reason).toBe(board.pollReason);
      expect((row?.due_at as Date).toISOString()).toBe(board.pollDueAt.toISOString());
      expect((row?.created_at as Date).toISOString()).toBe(T0.toISOString());
      expect(board.pollReused).toBe(false);
    }
    expect(Object.fromEntries(claimed.map((board) => [board.id, board.pollReason]))).toEqual({ 1: 'cadence', 2: 'retry', 3: 'cadence' });
    expect(byBoard.get(1)?.due_at).toEqual(at(-HOUR));
    expect(byBoard.get(3)?.due_at).toEqual(T0);
    expect(new Set(claimed.map((board) => board.pollId)).size).toBe(3);
  });

  test('the scheduled_polls rows exist INSIDE the transaction before the claim returns (checked on the same connection just before COMMIT)', async () => {
    for (let id = 1; id <= 5; id++) await insertBoard(session, lateBoard(id, 'active', id * HOUR));
    let seenBeforeCommit: string[] | null = null;
    const spy = spyPool({
      async before(text, client) {
        if (text === 'COMMIT') seenBeforeCommit = (await client.query('SELECT poll_id::text AS poll_id FROM scheduled_polls ORDER BY poll_id')).rows.map((row) => row.poll_id as string);
      },
    });
    // From another connection, nothing is visible until the commit: the claim does not leak a half-state.
    let seenOutsideBeforeCommit = -1;
    const probe = spyPool({
      async before(text) {
        if (text === 'COMMIT') seenOutsideBeforeCommit = (await session.query('SELECT count(*)::int AS n FROM scheduled_polls')).rows[0].n as number;
      },
    });
    const claimed = await claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 100, claimPolicy: makeClaimPolicy({ shardCount: 1 }), clock: clock.read });
    expect(seenBeforeCommit).toEqual(claimed.map((board) => board.pollId).sort());
    const insertIndex = spy.statements.findIndex((text) => text.includes('INSERT INTO scheduled_polls'));
    const commitIndex = spy.statements.indexOf('COMMIT');
    expect(insertIndex).toBeGreaterThan(-1);
    expect(commitIndex).toBeGreaterThan(insertIndex);
    expect(spy.statements.at(-1)).toBe('COMMIT');
    await session.query('TRUNCATE scheduled_polls');
    await session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL');
    await claimBoards(probe.pool, { runId: 'run-b', shardIndex: 0, maxBoards: 100, claimPolicy: makeClaimPolicy({ shardCount: 1 }), clock: clock.read });
    expect(seenOutsideBeforeCommit).toBe(0);
    expect((await polls()).length).toBe(5);
  });

  test('a poll whose transaction failed is not left behind: the lease and the poll roll back together', async () => {
    for (let id = 1; id <= 3; id++) await insertBoard(session, lateBoard(id, 'active', id * HOUR));
    const before = await snapshot(session, ['boards']);
    const spy = spyPool({ failWhen: (text) => text.includes('INSERT INTO scheduled_polls') });
    await expect(claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 100, claimPolicy: makeClaimPolicy({ shardCount: 1 }), clock: clock.read })).rejects.toThrow('injected failure');
    expect(await snapshot(session, ['boards'])).toBe(before);
    expect(await polls()).toEqual([]);
    expect(spy.statements.at(-1)).toBe('ROLLBACK');
    expect(spy.releases).toEqual([false]);
    // and the boards are claimable afterwards
    expect(await claim('run-b')).toHaveLength(3);
  });

  test('a connection whose ROLLBACK failed is destroyed, never reused', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const spy = spyPool({ failWhen: (text) => text.includes('INSERT INTO scheduled_polls'), failRollback: true });
    await expect(claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 100, claimPolicy: makeClaimPolicy({ shardCount: 1 }), clock: clock.read })).rejects.toThrow('injected failure');
    expect(spy.releases).toEqual([true]);
  });

  test('a pending poll is REUSED by the next claim of its board (a crashed or released run), no new row is written', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [first] = await claim('run-a');
    clock.set(at(31 * MINUTE)); // the lease expired: run-a crashed
    const [second] = await claim('run-b');
    expect(second.pollId).toBe(first.pollId);
    expect(second.pollReused).toBe(true);
    expect(second.lease.token).not.toBe(first.lease.token);
    expect(await polls()).toHaveLength(1);
  });

  test('the reuse window: reused just inside it, new at it and after it (the rule is strictly younger than pollReuseWindowMs)', async () => {
    const rows: ReadonlyArray<readonly [name: string, ageMs: number, reused: boolean]> = [
      ['0 ms', 0, true],
      ['5 h 59 min', 6 * HOUR - MINUTE, true],
      ['6 h minus 1 ms', 6 * HOUR - 1, true],
      ['exactly 6 h', 6 * HOUR, false],
      ['6 h 1 min', 6 * HOUR + MINUTE, false],
      ['2 days', 2 * DAY, false],
    ];
    for (const [name, age, reused] of rows) {
      await resetTables(session);
      clock.set(T0);
      await insertBoard(session, lateBoard(1, 'active', HOUR));
      const [first] = await claim('run-a');
      clock.set(at(age));
      await releaseRunLeases(pool, { runId: 'run-a', tokens: [first.lease.token] }); // run-a ended without committing (a clean exit, or a crash after its lease ran out)
      const [second] = await claim('run-b');
      expect(second.pollReused, name).toBe(reused);
      expect(second.pollId === first.pollId, name).toBe(reused);
      expect(await polls(), name).toHaveLength(reused ? 1 : 2);
    }
  });

  test('a poll with a fetches row is never reused, however young', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [first] = await claim('run-a');
    await session.query(`INSERT INTO fetches (board_id, poll_id, run_id, started_at, outcome) VALUES (1, $1, 'run-a', $2, 'healthy')`, [first.pollId, T0]);
    await releaseRunLeases(pool, { runId: 'run-a', tokens: [first.lease.token] });
    clock.set(at(MINUTE));
    const [second] = await claim('run-b');
    expect(second.pollId).not.toBe(first.pollId);
    expect(second.pollReused).toBe(false);
    expect(await polls()).toHaveLength(2);
  });

  test('a pending poll of another reason is not reused: a board that has started failing gets a retry poll', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [first] = await claim('run-a');
    expect(first.pollReason).toBe('cadence');
    await releaseRunLeases(pool, { runId: 'run-a', tokens: [first.lease.token] });
    await session.query('UPDATE boards SET consecutive_failures = 1 WHERE id = 1');
    const [second] = await claim('run-b');
    expect(second.pollReason).toBe('retry');
    expect(second.pollId).not.toBe(first.pollId);
    expect(second.pollReused).toBe(false);
  });

  test('with several pending polls the newest is reused', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const older = '00000000-0000-4000-8000-0000000000a1';
    const newer = '00000000-0000-4000-8000-0000000000a2';
    await session.query(`INSERT INTO scheduled_polls (poll_id, board_id, reason, due_at, created_at) VALUES ($1, 1, 'cadence', $3, $3), ($2, 1, 'cadence', $4, $4)`, [older, newer, at(-3 * HOUR), at(-2 * HOUR)]);
    const [board] = await claim('run-a');
    expect(board.pollId).toBe(newer);
  });

  test('boards are polled independently: one reused, one new, in one claim', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [first] = await claim('run-a');
    await releaseRunLeases(pool, { runId: 'run-a', tokens: [first.lease.token] });
    await insertBoard(session, lateBoard(2, 'active', 30 * MINUTE));
    const claimed = await claim('run-b');
    const byId = new Map(claimed.map((board) => [board.id, board]));
    expect(byId.get(1)?.pollId).toBe(first.pollId);
    expect(byId.get(1)?.pollReused).toBe(true);
    expect(byId.get(2)?.pollReused).toBe(false);
    expect(await polls()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------
// decision 5: release
// ---------------------------------------------------------------------------------------

describe('release', () => {
  test('releaseLease with a stale token does nothing; with the right token it frees the board, and the board is claimable again', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [held] = await claim('run-a');
    const stale = '00000000-0000-4000-8000-0000000000ff';
    expect(await releaseLease(pool, { boardId: 1, token: stale })).toBe(false);
    expect(await leaseOf(session, 1)).toEqual({ owner: 'run-a', token: held.lease.token, until: held.lease.until });
    expect(await claim('run-b')).toEqual([]);

    expect(await releaseLease(pool, { boardId: 1, token: held.lease.token })).toBe(true);
    expect(await leaseOf(session, 1)).toEqual({ owner: null, token: null, until: null });
    expect(await releaseLease(pool, { boardId: 1, token: held.lease.token })).toBe(false); // twice is safe
    const [again] = await claim('run-b');
    expect(again.id).toBe(1);
  });

  test('a stale holder cannot release a newer holder\'s lease', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [a] = await claim('run-a');
    clock.set(at(31 * MINUTE));
    const [b] = await claim('run-b');
    expect(await releaseLease(pool, { boardId: 1, token: a.lease.token })).toBe(false);
    expect(await leaseOf(session, 1)).toMatchObject({ owner: 'run-b', token: b.lease.token });
  });

  test('releaseRunLeases frees every lease of the run and only those; twice is safe', async () => {
    for (let id = 1; id <= 6; id++) await insertBoard(session, lateBoard(id, 'active', id * HOUR));
    const a = await claim('run-a', { maxBoards: 4 });
    const b = await claim('run-b', { maxBoards: 4 });
    expect(a).toHaveLength(4);
    expect(b).toHaveLength(2);
    expect(await releaseRunLeases(pool, { runId: 'run-a', tokens: tokensOf(a) })).toBe(4);
    expect(await releaseRunLeases(pool, { runId: 'run-a', tokens: tokensOf(a) })).toBe(0);
    for (const board of a) expect(await leaseOf(session, board.id)).toEqual({ owner: null, token: null, until: null });
    for (const board of b) expect(await leaseOf(session, board.id)).toMatchObject({ owner: 'run-b', token: board.lease.token });
    expect(ids(await claim('run-c')).sort()).toEqual(ids(a).sort());
  });

  test('releasing nothing is fine', async () => {
    expect(await releaseRunLeases(pool, { runId: 'nobody', tokens: ['00000000-0000-4000-8000-0000000000ff'] })).toBe(0);
    expect(await releaseLease(pool, { boardId: 999, token: '00000000-0000-4000-8000-0000000000ff' })).toBe(false);
  });

  test.each([
    ['a token that is not a uuid', () => releaseLease(pool, { boardId: 1, token: 'nope' })],
    ['a board id that is not a positive integer', () => releaseLease(pool, { boardId: 0, token: '00000000-0000-4000-8000-0000000000ff' })],
    ['an empty run id', () => releaseRunLeases(pool, { runId: '', tokens: [] })],
  ])('%s is refused before any statement', async (_name, call) => {
    await expect(call()).rejects.toBeInstanceOf(InvalidClaimInputError);
  });
});

// ---------------------------------------------------------------------------------------
// decision 6: budget and carry-over; input validation
// ---------------------------------------------------------------------------------------

describe('the budget (maxBoards) and the carry-over', () => {
  test('50 due boards, maxBoards 20: the first 20 in DUE_ORDER are leased, the 30 left are untouched, and they are first at the next run', async () => {
    for (let id = 1; id <= 50; id++) await insertBoard(session, lateBoard(id, id % 3 === 0 ? 'watching' : 'active', ((id * 7) % 23) * HOUR + HOUR));
    const candidates = await candidatesOf(session);
    const order = ids(selectDueBoards(candidates, T0, { maxBoards: 100 }).selected);
    expect(order).toHaveLength(50);

    const untouchedBefore = await session.query('SELECT * FROM boards WHERE id <> ALL($1::bigint[]) ORDER BY id', [order.slice(0, 20)]);
    const first = await claim('run-a', { maxBoards: 20 });
    expect(ids(first)).toEqual(order.slice(0, 20));
    const untouchedAfter = await session.query('SELECT * FROM boards WHERE id <> ALL($1::bigint[]) ORDER BY id', [order.slice(0, 20)]);
    expect(untouchedAfter.rows).toEqual(untouchedBefore.rows);
    expect(untouchedAfter.rows).toHaveLength(30);
    expect((await session.query('SELECT count(*)::int AS n FROM scheduled_polls')).rows[0].n).toBe(20);

    // the next run, while run-a still holds its boards, takes the next 20 in order
    const second = await claim('run-b', { maxBoards: 20 });
    expect(ids(second)).toEqual(order.slice(20, 40));

    // run-a finishes its boards (stand-in for a commit: moved forward, lease released): the carried-over boards are first next run
    await session.query(`UPDATE boards SET next_due_at = $2, lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE id = ANY($1::bigint[])`, [order.slice(0, 20), at(2 * HOUR)]);
    await releaseRunLeases(pool, { runId: 'run-b', tokens: tokensOf(second) });
    clock.set(at(15 * MINUTE));
    const rest = selectDueBoards(await candidatesOf(session), at(15 * MINUTE), { maxBoards: 100 }).selected;
    const third = await claim('run-c', { maxBoards: 20 });
    expect(ids(third)).toEqual(ids(rest).slice(0, 20));
    // ...and every one of the 30 carried-over boards is among the 30 most overdue
    expect(new Set(ids(rest).slice(0, 30))).toEqual(new Set(order.slice(20)));
  });

  test('maxBoards 0 claims nothing and does not even take a connection', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const spy = spyPool();
    const before = await snapshot(session, ['boards', 'scheduled_polls'], { scheduled_polls: 'poll_id' });
    expect(await claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 0, clock: clock.read })).toEqual([]);
    expect(spy.connects).toBe(0);
    expect(await snapshot(session, ['boards', 'scheduled_polls'], { scheduled_polls: 'poll_id' })).toBe(before);
  });

  test('maxBoards defaults to the claim policy\'s maxBoardsDefault', async () => {
    for (let id = 1; id <= 10; id++) await insertBoard(session, lateBoard(id, 'active', id * HOUR));
    const claimed = await claimBoards(pool, { runId: 'run-a', shardIndex: 0, claimPolicy: makeClaimPolicy({ shardCount: 1, maxBoardsDefault: 4 }), clock: clock.read });
    expect(claimed).toHaveLength(4);
  });

  test('an empty table claims nothing and leaves a clean transaction behind', async () => {
    expect(await claim('run-a')).toEqual([]);
  });
});

describe('input validation (before a connection is taken)', () => {
  const rows: ReadonlyArray<readonly [name: string, input: Partial<Parameters<typeof claimBoards>[1]>]> = [
    ['an empty run id', { runId: '' }],
    ['a run id of 201 characters', { runId: 'x'.repeat(201) }],
    ['a negative shard index', { shardIndex: -1 }],
    ['a shard index equal to shardCount', { shardIndex: 4 }],
    ['a fractional shard index', { shardIndex: 1.5 }],
    ['a negative maxBoards', { maxBoards: -1 }],
    ['a fractional maxBoards', { maxBoards: 1.5 }],
    ['NaN maxBoards', { maxBoards: Number.NaN }],
    ['an infinite maxBoards', { maxBoards: Number.POSITIVE_INFINITY }],
  ];

  test.each(rows.map((row) => [row[0], row[1]] as const))('%s is refused', async (_name, input) => {
    const spy = spyPool();
    await expect(claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 10, clock: clock.read, ...input })).rejects.toBeInstanceOf(InvalidClaimInputError);
    expect(spy.connects).toBe(0);
  });

  test('a nonsensical claim policy is refused', async () => {
    const spy = spyPool();
    await expect(claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, claimPolicy: { ...DEFAULT_CLAIM_POLICY, leaseMs: 0 } })).rejects.toBeInstanceOf(RangeError);
    expect(spy.connects).toBe(0);
  });

  test('an invalid clock reading rolls the transaction back and releases the connection', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const spy = spyPool();
    await expect(claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, clock: () => new Date('x') })).rejects.toBeInstanceOf(InvalidClaimInputError);
    expect(spy.statements.at(-1)).toBe('ROLLBACK');
    expect(spy.releases).toEqual([false]);
    expect(await leaseOf(session, 1)).toEqual({ owner: null, token: null, until: null });
  });
});

// ---------------------------------------------------------------------------------------
// D6-2: a reused poll reports the PERSISTED due_at
// ---------------------------------------------------------------------------------------

describe('the poll due time is the persisted one (D6-2)', () => {
  const dueOfRow = async (): Promise<Date> => (await session.query('SELECT due_at FROM scheduled_polls')).rows[0].due_at as Date;

  test('reuse after a robots defer: the board\'s next_due_at moved on, the reused poll still reports the due_at of its row', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const [first] = await claim('run-a');
    expect(first.pollDueAt.toISOString()).toBe(at(-HOUR).toISOString());
    expect(first.claimedAt.toISOString()).toBe(T0.toISOString());
    // run-a deferred the board (a robots recheck): its next_due_at moved 15 min on and its lease was released
    await session.query('UPDATE boards SET next_due_at = $1 WHERE id = 1', [at(15 * MINUTE)]);
    expect(await releaseLease(pool, { boardId: 1, token: first.lease.token })).toBe(true);
    clock.set(at(15 * MINUTE));
    const [second] = await claim('run-b');
    expect(second.pollReused).toBe(true);
    expect(second.pollId).toBe(first.pollId);
    expect(second.state.nextDueAt?.toISOString()).toBe(at(15 * MINUTE).toISOString()); // the board's own due time is the new one...
    expect(second.pollDueAt.toISOString()).toBe((await dueOfRow()).toISOString()); // ...the poll's is the row's, never recomputed
    expect(second.pollDueAt.toISOString()).toBe(at(-HOUR).toISOString());
    expect(second.claimedAt.toISOString()).toBe(at(15 * MINUTE).toISOString());
    expect(await polls()).toHaveLength(1);
  });

  test('a never-scheduled board reclaimed later keeps its FIRST pollDueAt (the first claim instant); claimedAt is the new instant', async () => {
    await insertBoard(session, { id: 1, tier: 'candidate' });
    const [first] = await claim('run-a');
    expect(first.pollDueAt.toISOString()).toBe(T0.toISOString());
    expect(await releaseLease(pool, { boardId: 1, token: first.lease.token })).toBe(true);
    clock.set(at(2 * HOUR));
    const [second] = await claim('run-b');
    expect(second.pollReused).toBe(true);
    expect(second.pollDueAt.toISOString()).toBe(T0.toISOString());
    expect(second.pollDueAt.toISOString()).toBe((await dueOfRow()).toISOString());
    expect(second.claimedAt.toISOString()).toBe(at(2 * HOUR).toISOString());
  });

  test('a new poll: pollDueAt is the board\'s next_due_at, or the claim instant for a never-scheduled board; always the row\'s due_at', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    await insertBoard(session, { id: 2, tier: 'candidate' });
    const claimed = await claim('run-a');
    const rows = new Map((await polls()).map((row) => [Number(row.board_id), row.due_at as Date]));
    for (const board of claimed) expect(board.pollDueAt.toISOString(), `board ${board.id}`).toBe(rows.get(board.id)?.toISOString());
    expect(Object.fromEntries(claimed.map((board) => [board.id, board.pollDueAt.toISOString()]))).toEqual({ 1: at(-HOUR).toISOString(), 2: T0.toISOString() });
  });
});

// ---------------------------------------------------------------------------------------
// D6-3: a never-scheduled board's ratio is max(1, age / CANDIDATE cadence)
// ---------------------------------------------------------------------------------------

describe('the never-scheduled ratio divides by the candidate cadence (D6-3)', () => {
  // D15b-3: the ratio orders boards INSIDE a class (active; watching and dormant; candidate), so each case compares boards of one class.
  test('a never-scheduled ACTIVE board aged 10 h scores 1 (not 5): an active board 3 h late (1.5) goes first', async () => {
    await insertBoard(session, { id: 1, tier: 'active', createdAt: at(-10 * HOUR) });
    await insertBoard(session, lateBoard(2, 'active', 3 * HOUR));
    expect(ids(await claim('run-a'))).toEqual([2, 1]);
  });

  test('a never-scheduled WATCHING board aged 48 h scores 2: it goes ahead of a watching board 1.5 days late (1.5), which is ahead of one aged 10 h (1)', async () => {
    await insertBoard(session, { id: 1, tier: 'watching', createdAt: at(-48 * HOUR) });
    await insertBoard(session, lateBoard(2, 'watching', 1.5 * DAY));
    await insertBoard(session, { id: 3, tier: 'watching', createdAt: at(-10 * HOUR) });
    expect(ids(await claim('run-a'))).toEqual([1, 2, 3]);
  });

  test('the candidate cadence comes from the schedule policy passed in', async () => {
    await insertBoard(session, { id: 1, tier: 'watching', createdAt: at(-4 * DAY) });
    await insertBoard(session, lateBoard(2, 'watching', 3 * DAY)); // ratio 3
    expect(ids(await claim('run-a'))).toEqual([1, 2]); // default: the never-scheduled board is 4 cadences old
    await session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL');
    const slower = makeSchedulePolicy({ cadenceMs: { candidate: 2 * DAY } });
    expect(ids(await claim('run-b', { schedulePolicy: slower }))).toEqual([2, 1]); // 2 cadences old now
  });
});

// ---------------------------------------------------------------------------------------
// D6-4: one board-id domain, the positive safe integers
// ---------------------------------------------------------------------------------------

describe('board ids outside 1 … 2^53 - 1 are never claimed and never abort a batch (D6-4)', () => {
  const OUTSIDE = ['-1', '0', '9007199254740992', '9223372036854775807'] as const; // -1, 0, 2^53, 2^63 - 1
  const insertOutside = async (id: string): Promise<void> => {
    await session.query(
      `INSERT INTO boards (id, company_id, ats, slug, host, tier, next_due_at, last_fetch_at, created_at)
       VALUES ($1::bigint, 1, 'toy', $2, 'boards.example.com', 'active', $3, $4, $5)`,
      [id, `outside-${id}`, at(-HOUR), at(-2 * HOUR), at(-30 * DAY)],
    );
  };

  test('every shard skips them without error; a normal board in the same batch is still claimed by its shard', async () => {
    for (const id of OUTSIDE) await insertOutside(id);
    await insertBoard(session, lateBoard(5, 'active', 2 * HOUR));
    await insertBoard(session, lateBoard(6, 'active', HOUR));
    const before = await snapshot(session, ['boards']);
    const policy = makeClaimPolicy({ shardCount: 4 });
    const claimedBy: Record<number, number[]> = {};
    for (let shardIndex = 0; shardIndex < 4; shardIndex++) {
      claimedBy[shardIndex] = ids(await claim(`run-${shardIndex}`, { claimPolicy: policy, shardIndex }));
    }
    expect(Object.values(claimedBy).flat().sort((a, b) => a - b)).toEqual([5, 6]);
    expect(claimedBy[shardOf(5, 4)]).toContain(5);
    expect(claimedBy[shardOf(6, 4)]).toContain(6);
    // the rows outside the domain are exactly as they were: no lease, no poll
    const outside = await session.query('SELECT id::text AS id, lease_owner FROM boards WHERE id <= 0 OR id > 9007199254740991 ORDER BY id');
    expect(outside.rows).toHaveLength(OUTSIDE.length);
    for (const row of outside.rows) expect(row.lease_owner).toBeNull();
    expect((await session.query('SELECT count(*)::int AS n FROM scheduled_polls WHERE board_id <= 0 OR board_id > 9007199254740991')).rows[0].n).toBe(0);
    expect(await snapshot(session, ['boards'])).not.toBe(before); // (the two normal boards were leased)
  });

  test('with one shard (the whole table) the claim returns only the normal boards, and a maxBoards that fits them all still does not touch the others', async () => {
    for (const id of OUTSIDE) await insertOutside(id);
    await insertBoard(session, lateBoard(7, 'active', HOUR));
    expect(ids(await claim('run-a', { maxBoards: 2 }))).toEqual([7]);
  });

  test.each([
    ['0', 0],
    ['-1', -1],
    ['2^53', 2 ** 53],
    ['1.5', 1.5],
    ['NaN', Number.NaN],
  ])('releaseLease of board id %s throws the typed error before any statement', async (_name, boardId) => {
    const spy = spyPool();
    await expect(releaseLease(spy.pool, { boardId, token: '00000000-0000-4000-8000-0000000000ff' })).rejects.toBeInstanceOf(InvalidClaimInputError);
    expect(spy.connects).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------
// D6-5: a lease that cannot be used is not returned
// ---------------------------------------------------------------------------------------

describe('a lease with too little left is un-claimed inside the transaction and not returned (D6-5)', () => {
  /** A clock whose first reading is T0 and every later one `jump` ms later: time passes inside the transaction. */
  const jumping = (jump: number) => {
    let reads = 0;
    return { read: () => at(reads++ === 0 ? 0 : jump), count: () => reads };
  };
  const seed = async (count = 3): Promise<void> => {
    for (let id = 1; id <= count; id++) await insertBoard(session, lateBoard(id, 'active', id * HOUR));
  };
  const unleased = { owner: null, token: null, until: null };

  test('a 20 ms lease with a clock that advances 50 ms inside the transaction returns nothing and leaves every board claimable and unleased', async () => {
    await seed();
    const policy = makeClaimPolicy({ shardCount: 1, leaseMs: 20, minRemainingLeaseMs: 10 });
    const time = jumping(50);
    expect(await claim('run-a', { claimPolicy: policy, clock: time.read })).toEqual([]);
    expect(time.count()).toBe(2);
    for (const id of [1, 2, 3]) expect(await leaseOf(session, id), `board ${id}`).toEqual(unleased);
    // The poll rows are KEPT (pending polls like any other) ...
    expect(await polls()).toHaveLength(3);
    // ... and the boards are claimable at once, by a claim that reuses those polls.
    const again = await claim('run-b');
    expect(ids(again).sort()).toEqual([1, 2, 3]);
    expect(again.every((board) => board.pollReused)).toBe(true);
    expect(await polls()).toHaveLength(3);
  });

  test('a normal lease returns everything, with the same advancing clock', async () => {
    await seed();
    const time = jumping(50);
    const claimed = await claim('run-a', { clock: time.read });
    expect(ids(claimed).sort()).toEqual([1, 2, 3]);
    for (const board of claimed) expect(await leaseOf(session, board.id)).toEqual({ owner: 'run-a', token: board.lease.token, until: board.lease.until });
    expect(claimed[0].lease.until.toISOString()).toBe(at(DEFAULT_CLAIM_POLICY.leaseMs).toISOString()); // the lease is still counted from the FIRST reading
    expect(claimed[0].claimedAt.toISOString()).toBe(T0.toISOString());
  });

  test('the boundary: exactly minRemainingLeaseMs left is kept, one millisecond less is not', async () => {
    await seed(1);
    const policy = makeClaimPolicy({ shardCount: 1, leaseMs: 100, minRemainingLeaseMs: 50 });
    expect(ids(await claim('run-a', { claimPolicy: policy, clock: jumping(50).read }))).toEqual([1]); // 100 - 50 = 50 left
    await session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL');
    expect(await claim('run-b', { claimPolicy: policy, clock: jumping(51).read })).toEqual([]); // 49 left
    expect(await leaseOf(session, 1)).toEqual(unleased);
  });

  test('D6R-1: a 20 ms lease whose final clock read is exactly 20 ms later is not returned, and the board stays unleased and claimable', async () => {
    await seed();
    for (const minRemainingLeaseMs of [1, 10]) {
      const policy = makeClaimPolicy({ shardCount: 1, leaseMs: 20, minRemainingLeaseMs });
      expect(await claim('run-a', { claimPolicy: policy, clock: jumping(20).read }), `minimum ${minRemainingLeaseMs}`).toEqual([]);
      for (const id of [1, 2, 3]) expect(await leaseOf(session, id), `board ${id}`).toEqual(unleased);
    }
    expect(ids(await claim('run-b')).sort()).toEqual([1, 2, 3]);
  });

  test('D6R-1: a policy with minRemainingLeaseMs 0 is refused before any connection is taken, so an exactly-expired lease cannot be returned', async () => {
    await seed();
    const spy = spyPool();
    const policy = { ...DEFAULT_CLAIM_POLICY, shardCount: 1, leaseMs: 20, minRemainingLeaseMs: 0 };
    await expect(claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 100, claimPolicy: policy, clock: jumping(20).read })).rejects.toBeInstanceOf(RangeError);
    expect(spy.connects).toBe(0);
    for (const id of [1, 2, 3]) expect(await leaseOf(session, id), `board ${id}`).toEqual(unleased);
  });

  test('the clock is read again AFTER the lease and the poll writes and right before the COMMIT', async () => {
    await seed();
    const spy = spyPool();
    const reads: number[] = [];
    const clockSpy = () => {
      reads.push(spy.statements.length);
      return T0;
    };
    await claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 100, claimPolicy: makeClaimPolicy({ shardCount: 1 }), clock: clockSpy });
    expect(reads).toHaveLength(2);
    const beforeSecondRead = spy.statements.slice(0, reads[1]);
    expect(beforeSecondRead.some((text) => text.startsWith('UPDATE boards SET lease_owner'))).toBe(true);
    expect(beforeSecondRead.some((text) => text.includes('INSERT INTO scheduled_polls'))).toBe(true);
    expect(spy.statements.slice(reads[1])).toEqual(['COMMIT']);
  });

  test('on the database clock: time spent inside the transaction is counted too (a 20 ms lease, 80 ms spent before the COMMIT)', async () => {
    await seed(2);
    let clockReads = 0;
    const spy = spyPool({
      async before(text, client) {
        if (text.includes('clock_timestamp()') && ++clockReads === 2) await client.query('SELECT pg_sleep(0.08)');
      },
    });
    const policy = makeClaimPolicy({ shardCount: 1, leaseMs: 20, minRemainingLeaseMs: 10 });
    expect(await claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 100, claimPolicy: policy })).toEqual([]);
    expect(clockReads).toBe(2);
    for (const id of [1, 2]) expect(await leaseOf(session, id)).toEqual(unleased);
  });

  test('un-claiming and the claim\'s own writes are one transaction: a failure after them rolls everything back', async () => {
    await seed();
    const policy = makeClaimPolicy({ shardCount: 1, leaseMs: 20, minRemainingLeaseMs: 10 });
    const spy = spyPool({ failWhen: (text) => text === 'COMMIT' });
    await expect(claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 100, claimPolicy: policy, clock: jumping(50).read })).rejects.toThrow('injected failure');
    expect(await polls()).toEqual([]);
    for (const id of [1, 2, 3]) expect(await leaseOf(session, id)).toEqual(unleased);
  });
});

// ---------------------------------------------------------------------------------------
// D6-7: maxBoards is an int32
// ---------------------------------------------------------------------------------------

describe('maxBoards is capped at the int32 of the SQL limit (D6-7)', () => {
  test('2^31 is refused before any connection is taken', async () => {
    const spy = spyPool();
    await expect(claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, maxBoards: 2 ** 31, clock: clock.read })).rejects.toBeInstanceOf(InvalidClaimInputError);
    expect(spy.connects).toBe(0);
  });

  test('the policy default accepts the same maximum and refuses one above it (D6R-2)', async () => {
    const spy = spyPool();
    await expect(claimBoards(spy.pool, { runId: 'run-a', shardIndex: 0, clock: clock.read, claimPolicy: { ...DEFAULT_CLAIM_POLICY, maxBoardsDefault: 2 ** 31 } })).rejects.toBeInstanceOf(RangeError);
    expect(spy.connects).toBe(0);
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    const policy = makeClaimPolicy({ shardCount: 1, maxBoardsDefault: 2 ** 31 - 1 });
    expect(ids(await claimBoards(pool, { runId: 'run-a', shardIndex: 0, claimPolicy: policy, clock: clock.read }))).toEqual([1]);
  });

  test('2^31 - 1, the largest int32, is accepted and claims what is due', async () => {
    await insertBoard(session, lateBoard(1, 'active', HOUR));
    expect(ids(await claim('run-a', { maxBoards: 2 ** 31 - 1 }))).toEqual([1]);
  });
});
