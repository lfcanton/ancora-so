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
