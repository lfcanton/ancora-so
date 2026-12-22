/**
 * The connection handling of the Postgres permit store, against a FAKE pool (no Postgres): what a
 * connection that failed its ROLLBACK must never do is go back to the pool (backlog 172). The
 * real-database behaviour is in `pgPermitStore.db.test.ts` (npm run test:db).
 */
import { describe, expect, test } from 'vitest';
import { createPgPermitStore, type PgPoolLike } from './pgPermitStore.ts';

interface FakeClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(destroy?: boolean | Error): void;
}

function fakePool(fail: (text: string) => Error | null) {
  const statements: string[] = [];
  const releases: (boolean | Error | undefined)[] = [];
  const client: FakeClient = {
    async query(text) {
      statements.push(text);
      const error = fail(text);
      if (error) throw error;
      return { rows: [{ live: 0 }] };
    },
    release(destroy) {
      releases.push(destroy);
    },
  };
  const pool = { connect: async () => client, query: async () => ({ rows: [] }) } as unknown as PgPoolLike;
  return { pool, statements, releases };
}

const request = { host: 'boards.example.com', requestId: 'r1', now: new Date('2026-12-22T10:00:00Z'), ttlMs: 60_000, maxPermits: 4 };

describe('pgPermitStore: a connection that cannot roll back is destroyed (backlog 172)', () => {
  test('an ordinary failure rolls back cleanly and the connection goes back to the pool', async () => {
    const { pool, statements, releases } = fakePool((text) => (text.startsWith('DELETE') ? new Error('boom') : null));
    await expect(createPgPermitStore(pool).tryAcquire(request)).rejects.toThrow('boom');
    expect(statements).toContain('ROLLBACK');
    expect(releases).toEqual([false]);
  });

  test('a failed ROLLBACK destroys the connection (release(true)) and the first error still surfaces', async () => {
    const { pool, releases } = fakePool((text) => (text.startsWith('DELETE') ? new Error('boom') : text === 'ROLLBACK' ? new Error('connection lost') : null));
    await expect(createPgPermitStore(pool).tryAcquire(request)).rejects.toThrow('boom');
    expect(releases).toEqual([true]);
  });

  test('a failed COMMIT is rolled back; when that fails too the connection is destroyed', async () => {
    const { pool, releases } = fakePool((text) => (text === 'COMMIT' ? new Error('commit failed') : text === 'ROLLBACK' ? new Error('gone') : null));
    await expect(createPgPermitStore(pool).tryAcquire(request)).rejects.toThrow('commit failed');
    expect(releases).toEqual([true]);
  });

  test('a gap is written inside the same transaction as the permit, only when one is asked for', async () => {
    const without = fakePool(() => null);
    await createPgPermitStore(without.pool).tryAcquire(request);
    const withGap = fakePool(() => null);
    await createPgPermitStore(withGap.pool).tryAcquire({ ...request, minGapMs: 1_000 });
    const inserts = (statements: string[]) => statements.filter((text) => text.trimStart().startsWith('INSERT'));
    expect(inserts(without.statements)).toHaveLength(1);
    expect(inserts(withGap.statements)).toHaveLength(2);
    expect(inserts(withGap.statements)[1]).toContain('GREATEST');
    expect(withGap.statements.at(-1)).toBe('COMMIT');
    expect(withGap.statements.indexOf('BEGIN')).toBeLessThan(withGap.statements.findIndex((text) => text.includes('pg_advisory_xact_lock')));
    // A failure while writing the gap rolls the permit back with it.
    const failing = fakePool((text) => (text.includes('ON CONFLICT') ? new Error('gap write failed') : null));
    await expect(createPgPermitStore(failing.pool).tryAcquire({ ...request, minGapMs: 1_000 })).rejects.toThrow('gap write failed');
    expect(failing.statements).toContain('ROLLBACK');
    expect(failing.releases).toEqual([false]);
  });

  test('a failed BEGIN destroys the connection too', async () => {
    const { pool, releases } = fakePool((text) => (text === 'BEGIN' ? new Error('no transaction') : null));
    await expect(createPgPermitStore(pool).tryAcquire(request)).rejects.toThrow('no transaction');
    expect(releases).toEqual([true]);
  });

  test('a clean run releases the connection normally', async () => {
    const { pool, releases } = fakePool(() => null);
    await createPgPermitStore(pool).tryAcquire(request);
    expect(releases).toEqual([false]);
  });
});

describe('pgPermitStore: the clock is read after the advisory lock, and bad instants write nothing (D7c-1, D7c-6)', () => {
  test('a clock function is called once, AFTER the lock statement and BEFORE the first write or read of the host rows', async () => {
    const { pool, statements } = fakePool(() => null);
    await createPgPermitStore(pool).tryAcquire({
      ...request,
      now: () => {
        statements.push('<clock>');
        return request.now;
      },
      minGapMs: 1_000,
    });
    const lock = statements.findIndex((text) => text.includes('pg_advisory_xact_lock'));
    const clock = statements.indexOf('<clock>');
    expect(statements.filter((text) => text === '<clock>')).toHaveLength(1);
    expect(clock).toBeGreaterThan(lock);
    expect(clock).toBeLessThan(statements.findIndex((text) => text.startsWith('DELETE')));
  });

  test.each([
    ['an invalid Date as now', { now: new Date(Number.NaN) }],
    ['a clock that returns an invalid Date', { now: () => new Date(Number.NaN) }],
    ['a gap that overflows the Date range', { minGapMs: Number.MAX_VALUE }],
    ['a gap above the caller\'s cap', { minGapMs: 2_000, maxGapMs: 1_000 }],
    ['a ttl that overflows', { ttlMs: Number.MAX_VALUE }],
  ])('%s: RangeError before any DELETE or INSERT, and the transaction is rolled back', async (_name, over) => {
    const { pool, statements, releases } = fakePool(() => null);
    await expect(createPgPermitStore(pool).tryAcquire({ ...request, ...over })).rejects.toThrow(RangeError);
    expect(statements.some((text) => text.startsWith('DELETE') || text.startsWith('INSERT'))).toBe(false);
    expect(statements).toContain('ROLLBACK');
    expect(releases).toEqual([false]);
  });

  test('a park with an invalid end or now throws before it takes a connection', async () => {
    const { pool, statements } = fakePool(() => null);
    const store = createPgPermitStore(pool);
    await expect(store.park('boards.example.com', new Date(Number.NaN), request.now)).rejects.toThrow(RangeError);
    await expect(store.park('boards.example.com', request.now, new Date(Number.NaN))).rejects.toThrow(RangeError);
    expect(statements).toEqual([]);
  });
});
