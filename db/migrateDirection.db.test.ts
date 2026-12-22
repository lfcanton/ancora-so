// D1a-5: a target in the wrong direction is refused BEFORE any migration SQL runs, through
// `migrateTo` and through the real command line. Real local PostgreSQL (npm run test:db).

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { afterAll, describe, expect, test } from 'vitest';
import { appliedIds, listMigrations, migrateTo } from './migrate.ts';
import { schemaSignature } from './testing/introspect.ts';
import { createTestDatabase, failure, type TestDatabase } from './testing/testDatabase.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ids = listMigrations().map((migration) => migration.id);
const last = ids[ids.length - 1];
const databases: TestDatabase[] = [];

async function database(upTo: string | null): Promise<{ db: TestDatabase; client: pg.Client }> {
  const db = await createTestDatabase();
  databases.push(db);
  const client = await db.connect();
  if (upTo !== null) await migrateTo(client, upTo);
  return { db, client };
}

afterAll(async () => {
  await Promise.all(databases.map((db) => db.drop()));
});

function cli(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(
    'node',
    ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'db/migrate.ts', ...args],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, JB_DATABASE_URL: '', ...env } },
  );
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('migrateTo with a direction', () => {
  test('"up zero" is refused and nothing changes', async () => {
    const { client } = await database('latest');
    const before = await schemaSignature(client);
    const failed = await failure(migrateTo(client, 'zero', { direction: 'up' }));
    expect(failed.message).toMatch(/Refusing "up zero"/);
    expect(await appliedIds(client)).toEqual(ids);
    expect(await schemaSignature(client)).toBe(before);
  });

  test('"up zero" on an empty database is refused too (zero is never an up target)', async () => {
    const { client } = await database(null);
    expect((await failure(migrateTo(client, 'zero', { direction: 'up' }))).message).toMatch(/Refusing "up zero"/);
  });

  test('"up <earlier applied id>" is refused', async () => {
    const { client } = await database('latest');
    const failed = await failure(migrateTo(client, ids[0], { direction: 'up' }));
    expect(failed.message).toMatch(new RegExp(`Refusing "up ${ids[0]}".*earlier`));
    expect(await appliedIds(client)).toEqual(ids);
  });

  test('"down <pending id>" is refused and does not apply it', async () => {
    const { client } = await database(ids[0]);
    const failed = await failure(migrateTo(client, last, { direction: 'down' }));
    expect(failed.message).toMatch(new RegExp(`Refusing "down ${last}".*pending`));
    expect(await appliedIds(client)).toEqual([ids[0]]);
  });

  test('"down latest" is refused', async () => {
    const { client } = await database(ids[0]);
    expect((await failure(migrateTo(client, 'latest', { direction: 'down' }))).message).toMatch(/Refusing "down latest"/);
    expect(await appliedIds(client)).toEqual([ids[0]]);
  });

  test('the right directions work, and a target equal to the current state is a no-op', async () => {
    const { client } = await database(ids[0]);
    expect(await migrateTo(client, last, { direction: 'up' })).toEqual({ up: ids.slice(1), down: [] });
    expect(await migrateTo(client, last, { direction: 'up' })).toEqual({ up: [], down: [] });
    expect(await migrateTo(client, 'latest', { direction: 'up' })).toEqual({ up: [], down: [] });
    expect(await migrateTo(client, ids[0], { direction: 'down' })).toEqual({ up: [], down: [...ids.slice(1)].reverse() });
    expect(await migrateTo(client, ids[0], { direction: 'down' })).toEqual({ up: [], down: [] });
    expect(await migrateTo(client, 'zero', { direction: 'down' })).toEqual({ up: [], down: [ids[0]] });
  });
});

describe('the command line', () => {
  test('"up zero" exits 1 with a clear message and drops nothing', async () => {
    const { db, client } = await database('latest');
    const before = await schemaSignature(client);
    const result = cli(['up', 'zero', '--url', db.url]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Refusing "up zero"/);
    expect(result.stdout).not.toMatch(/rolled back/);
    expect(await appliedIds(client)).toEqual(ids);
    expect(await schemaSignature(client)).toBe(before);
  });

  test('"down <pending migration>" exits 1 and applies nothing', async () => {
    const { db, client } = await database(ids[0]);
    const result = cli(['down', last, '--url', db.url]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Refusing "down .*pending/);
    expect(result.stdout).not.toMatch(/applied/);
    expect(await appliedIds(client)).toEqual([ids[0]]);
  });

  test('the right directions still work from the command line', async () => {
    const { db, client } = await database(null);
    expect(cli(['up', ids[0], '--url', db.url]).status).toBe(0);
    expect(await appliedIds(client)).toEqual([ids[0]]);
    expect(cli(['up', '--url', db.url]).status).toBe(0);
    expect(await appliedIds(client)).toEqual(ids);
    expect(cli(['down', '--url', db.url]).status).toBe(0);
    expect(await appliedIds(client)).toEqual(ids.slice(0, -1));
    expect(cli(['down', 'zero', '--url', db.url]).status).toBe(0);
    expect(await appliedIds(client)).toEqual([]);
  });

  test('a valueless --url fails instead of falling back to the default database', async () => {
    // JB_DATABASE_URL names a real, empty test database: the old behaviour would have migrated it.
    const { db, client } = await database(null);
    for (const args of [['up', '--url'], ['up', '--url', '--url', db.url], ['status', '--url=']]) {
      const result = cli(args, { JB_DATABASE_URL: db.url });
      expect(result.status, args.join(' ')).toBe(1);
      expect(result.stderr).toMatch(/--url needs a value|Unknown option/);
    }
    expect(await appliedIds(client)).toEqual([]);
  });

  test('a non-local --url is refused before any connection', () => {
    for (const url of ['postgres://u@localhost/db?host=evil.example', 'postgres://u@localhost/db?hostaddr=203.0.113.9']) {
      const result = cli(['status', '--url', url]);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/Refusing/);
    }
  });
});
