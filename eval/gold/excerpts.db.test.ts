// Row D11a: the private excerpt table on a REAL local PostgreSQL (npm run test:db): the 2,000-character limit counts code points the way `saveExcerpt` cuts them, an upsert replaces, and
// `loadExcerpts` is one statement for many ids.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { loadExcerpts, saveExcerpt, type ExcerptClient } from './excerpts.ts';

let db: TestDatabase;
let client: pg.Client;
const statements: string[] = [];
const counting: ExcerptClient = {
  query: (text, values) => {
    statements.push(text);
    return client.query(text, values as unknown[]);
  },
};

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
});
afterAll(async () => {
  await db?.drop();
});

describe('gold_excerpts through saveExcerpt and loadExcerpts', () => {
  test('the table is created empty by the migration', async () => {
    expect((await client.query(`SELECT count(*)::int AS n FROM gold_excerpts`)).rows).toEqual([{ n: 0 }]);
  });

  test('a text over 2,000 characters is cut to exactly 2,000 code points (the database check agrees)', async () => {
    expect(await saveExcerpt(counting, 'g0001', 'é'.repeat(2500))).toBe(2000);
    expect((await client.query(`SELECT char_length(excerpt) AS n FROM gold_excerpts WHERE id = 'g0001'`)).rows).toEqual([{ n: 2000 }]);
    // astral characters: 3,000 emoji are cut to 2,000 whole emoji, never a half pair
    await saveExcerpt(counting, 'g0002', '😀'.repeat(3000));
    const row = (await client.query(`SELECT char_length(excerpt) AS n, excerpt FROM gold_excerpts WHERE id = 'g0002'`)).rows[0];
    expect(row.n).toBe(2000);
    expect(Array.from(row.excerpt as string).every((point) => point === '😀')).toBe(true);
    // the database itself refuses what saveExcerpt would have cut
    await expect(client.query(`INSERT INTO gold_excerpts (id, excerpt) VALUES ('g0003', $1)`, ['a'.repeat(2001)])).rejects.toMatchObject({ code: '23514', constraint: 'gold_excerpts_excerpt_check' });
  });

  test('saving again replaces the excerpt and keeps one row', async () => {
    await saveExcerpt(counting, 'g0004', 'first');
    await saveExcerpt(counting, 'g0004', 'second');
    expect((await client.query(`SELECT excerpt FROM gold_excerpts WHERE id = 'g0004'`)).rows).toEqual([{ excerpt: 'second' }]);
    expect((await client.query(`SELECT count(*)::int AS n FROM gold_excerpts WHERE id = 'g0004'`)).rows).toEqual([{ n: 1 }]);
  });

  test('loadExcerpts reads many ids in ONE statement; an unknown id is absent', async () => {
    statements.length = 0;
    const loaded = await loadExcerpts(counting, ['g0001', 'g0002', 'g0004', 'g0099']);
    expect(statements).toHaveLength(1);
    expect([...loaded.keys()].sort()).toEqual(['g0001', 'g0002', 'g0004']);
    expect(loaded.get('g0004')).toBe('second');
    expect(Array.from(loaded.get('g0001') as string)).toHaveLength(2000);
    expect(loaded.has('g0099')).toBe(false);
  });

  test('a posting purge cannot take an excerpt with it: the table references nothing', async () => {
    const references = await client.query(`SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'gold_excerpts'::regclass AND contype = 'f'`);
    expect(references.rows).toEqual([{ n: 0 }]);
  });
});
