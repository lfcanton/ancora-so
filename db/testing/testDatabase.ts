import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { assertLocalDatabaseUrl, resolveDatabaseUrl, withDatabaseName } from '../connection.ts';

export interface TestDatabase {
  readonly name: string;
  readonly url: string;
  /** A new connected client; closed automatically by `drop`. */
  connect(): Promise<pg.Client>;
  /** Closes every client it handed out and drops the database. */
  drop(): Promise<void>;
}

/**
 * Creates `jb_test_<uuid>` on the local server (JB_PG_ADMIN_URL from `npm run test:db`, or the
 * server `npm run db:start` started) and returns handles for it. Always call `drop`.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const adminUrl = process.env.JB_PG_ADMIN_URL ?? resolveDatabaseUrl();
  assertLocalDatabaseUrl(adminUrl);
  const name = `jb_test_${randomUUID().replaceAll('-', '_')}`;
  const url = withDatabaseName(adminUrl, name);

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }

  const clients: pg.Client[] = [];
  return {
    name,
    url,
    async connect() {
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      clients.push(client);
      return client;
    },
    async drop() {
      await Promise.allSettled(clients.map((client) => client.end()));
      const dropper = new pg.Client({ connectionString: adminUrl });
      await dropper.connect();
      try {
        await dropper.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      } finally {
        await dropper.end();
      }
    },
  };
}

/** The SQLSTATE and constraint name of a failed statement, for readable assertions. */
export async function failure(promise: Promise<unknown>): Promise<{ code?: string; constraint?: string; message: string }> {
  try {
    await promise;
  } catch (error) {
    const e = error as { code?: string; constraint?: string; message?: string };
    return { code: e.code, constraint: e.constraint, message: e.message ?? String(error) };
  }
  throw new Error('Expected the statement to fail, but it succeeded.');
}
