// Row D14b-2, AC-PUB-7: migration 0016 `publish_ledger` on a REAL local PostgreSQL (npm run test:db). Up, down, up; the six tables, their keys, columns and states are exactly design 4.1 plus the
// additions of the row (`detail_count`, `created_g` kept, and `sealed_day`); a mutation that renames a state fails the shape check; the CHECKs that keep a detail or a results file out of
// `snapshot_sidecars` (AC-PUB-9) and tie every path to its hash hold.
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { afterAll, describe, expect, test } from 'vitest';
import { CORE_PATH_PREFIX as LIB_CORE_PREFIX, PACK_PATH_PREFIX as LIB_PACK_PREFIX } from '../lib/data/schema.ts';
import { MIGRATIONS_DIR, migrateTo } from './migrate.ts';
import { BLOB_KINDS, BLOB_OPS, BLOB_OP_OUTCOMES, BLOB_STATES, CORE_PATH_PREFIX, GENERATION_STATES, PACK_PATH_PREFIX, SIDECAR_FILES } from './schema/publication.ts';
import { expectedFromDrizzle, readActual, schemaSignature, tableDigests } from './testing/introspect.ts';
import { createTestDatabase, failure, type TestDatabase } from './testing/testDatabase.ts';

const ID = '0016_publish_ledger';
const PREVIOUS = '0015_source_switch';
const databases: TestDatabase[] = [];
const scratch: string[] = [];

async function freshDatabase(): Promise<{ db: TestDatabase; client: pg.Client }> {
  const db = await createTestDatabase();
  databases.push(db);
  return { db, client: await db.connect() };
}

afterAll(async () => {
  await Promise.all(databases.map((db) => db.drop()));
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const A = sha('a');
const B = sha('b');
const corePath = (hash: string): string => `s/v1/core/${hash}.json.gz`;
const packPath = (hash: string): string => `s/v1/pack/${hash}.json.gz`;

/** Design 4.1, column by column (name, type, NOT NULL), plus the additions. The order is the migration's. */
const COLUMNS: Record<string, string[]> = {
  snapshot_generations: [
    'g bigint NOT NULL',
    'cut_at timestamp with time zone NOT NULL',
    'core_path text NOT NULL',
    'core_sha256 text NOT NULL',
    'core_bytes_gz integer NOT NULL',
    'core_bytes_raw integer NOT NULL',
    'pointer jsonb NOT NULL',
    'state text NOT NULL',
    'fenced_at timestamp with time zone',
    'served_at timestamp with time zone',
    'superseded_at timestamp with time zone',
    'sealed_day date', // the addition beyond the design (the packer's `lastSealDay`)
  ],
  snapshot_blobs: [
    'path text NOT NULL',
    'kind text NOT NULL',
    'sha256 text NOT NULL',
    'bytes integer NOT NULL',
    'state text NOT NULL',
    'created_g bigint', // kept (null only for an orphan)
    'detail_count integer', // addition 1: null for a core
    'staged_at timestamp with time zone NOT NULL',
    'uploaded_at timestamp with time zone',
    'deleted_at timestamp with time zone',
  ],
  snapshot_blob_refs: ['g bigint NOT NULL', 'path text NOT NULL'],
  snapshot_details: ['posting_id bigint NOT NULL', 'sha256 text NOT NULL', 'location text NOT NULL', 'since_g bigint NOT NULL'],
  snapshot_sidecars: ['path text NOT NULL', 'bytes bytea NOT NULL', 'sha256 text NOT NULL', 'g bigint NOT NULL', 'created_at timestamp with time zone NOT NULL'],
  blob_ops: ['id bigint NOT NULL', 'at timestamp with time zone NOT NULL', 'op text NOT NULL', 'n integer NOT NULL', 'path text', 'outcome text NOT NULL', 'g bigint'],
};
const KEYS: Record<string, string[]> = {
  snapshot_generations: ['g'],
  snapshot_blobs: ['path'],
  snapshot_blob_refs: ['g', 'path'],
  snapshot_details: ['posting_id'],
  snapshot_sidecars: ['path'],
  blob_ops: ['id'],
};
/** Design 4.1's states, spelled out here so that a renamed state in the migration, the Drizzle schema or the constants fails a test. */
const STATES: Record<string, string[]> = {
  'snapshot_generations_state_check': ['staged', 'fenced', 'served', 'abandoned'],
  'snapshot_blobs_kind_check': ['core', 'pack'],
  'snapshot_blobs_state_check': ['staged', 'uploaded', 'deleted', 'orphan'],
  'blob_ops_op_check': ['put', 'del', 'list', 'head', 'get'],
  'blob_ops_outcome_check': ['started', 'ok', 'failed', 'quota', 'exists'],
};

/** What is wrong with the ledger tables of a database, as plain text; empty when it is exactly design 4.1 plus the additions. */
async function shapeProblems(client: pg.Client): Promise<string[]> {
  const problems: string[] = [];
  for (const [table, expected] of Object.entries(COLUMNS)) {
    const rows = (
      await client.query(
        `SELECT a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END AS def
           FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE c.relname = $1 AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
        [table],
      )
    ).rows.map((row) => row.def as string);
    if (JSON.stringify(rows) !== JSON.stringify(expected)) problems.push(`${table}: columns ${JSON.stringify(rows)}`);
    const key = (
      await client.query(
        `SELECT array(SELECT a.attname FROM unnest(i.indkey) WITH ORDINALITY k(attnum, ord) JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum ORDER BY k.ord)::text[] AS columns
           FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid WHERE c.relname = $1 AND i.indisprimary`,
        [table],
      )
    ).rows[0]?.columns as string[] | undefined;
    if (JSON.stringify(key) !== JSON.stringify(KEYS[table])) problems.push(`${table}: primary key ${JSON.stringify(key)}`);
  }
  for (const [constraint, states] of Object.entries(STATES)) {
    const def = (await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = $1`, [constraint])).rows[0]?.def as string | undefined;
    const found = def === undefined ? [] : [...def.matchAll(/'([a-z]+)'/g)].map((match) => match[1] as string);
    if (JSON.stringify([...found].sort()) !== JSON.stringify([...states].sort())) problems.push(`${constraint}: states ${JSON.stringify(found)}`);
  }
  return problems;
}

describe('AC-PUB-7: migration 0016 on a real local PostgreSQL', () => {
  test('up from empty: the six tables are exactly design 4.1 plus the additions, every state is a CHECK, and the Drizzle schema agrees column for column, index for index, check for check', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    expect(await shapeProblems(client)).toEqual([]);
    const actual = await readActual(client);
    const expected = expectedFromDrizzle();
    for (const table of Object.keys(COLUMNS)) {
      const have = actual.tables.get(table);
      const want = expected.tables.get(table);
      expect(have, table).toBeDefined();
      expect(want, table).toBeDefined();
      const h = have as NonNullable<typeof have>;
      const w = want as NonNullable<typeof want>;
      const entries = <T,>(map: Map<string, T>): [string, T][] => [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      expect(entries(h.columns), `${table} columns`).toEqual(entries(w.columns));
      expect(entries(h.indexes), `${table} indexes`).toEqual(entries(w.indexes));
      expect([...h.checks].sort(), `${table} checks`).toEqual([...w.checks].sort());
      expect([...h.foreignKeys].sort(), `${table} foreign keys`).toEqual([...w.foreignKeys].sort());
    }
    // The constants the code reads are the states of the design, and the constraint in the database lists exactly them.
    expect([...GENERATION_STATES]).toEqual(STATES['snapshot_generations_state_check']);
    expect([...BLOB_KINDS]).toEqual(STATES['snapshot_blobs_kind_check']);
    expect([...BLOB_STATES]).toEqual(STATES['snapshot_blobs_state_check']);
    expect([...BLOB_OPS]).toEqual(STATES['blob_ops_op_check']);
    expect([...BLOB_OP_OUTCOMES]).toEqual(STATES['blob_ops_outcome_check']);
    expect([...SIDECAR_FILES].sort()).toEqual(['details-index.json', 'manifest.candidate.json', 'policy.json']);
    // `db/` does not import `lib/`: the path prefixes are written twice and pinned equal here.
    expect(CORE_PATH_PREFIX).toBe(LIB_CORE_PREFIX);
    expect(PACK_PATH_PREFIX).toBe(LIB_PACK_PREFIX);
    // The files carry the row's header and the one column beyond the design is declared.
    expect(readFileSync(path.join(MIGRATIONS_DIR, `${ID}.sql`), 'utf8')).toContain('`sealed_day`');
    const journal = JSON.parse(readFileSync(path.join(MIGRATIONS_DIR, 'meta/_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries[16]).toMatchObject({ idx: 16, tag: ID });
    const snapshot = JSON.parse(readFileSync(path.join(MIGRATIONS_DIR, 'meta/0016_snapshot.json'), 'utf8'));
    expect(Object.keys(snapshot.tables).filter((name) => name.startsWith('public.snapshot_') || name === 'public.blob_ops').sort()).toEqual([
      'public.blob_ops',
      'public.snapshot_blob_refs',
      'public.snapshot_blobs',
      'public.snapshot_details',
      'public.snapshot_generations',
      'public.snapshot_pointer',
      'public.snapshot_sidecars',
    ]);
    await client.end();
  });

  test('up, down, up: the rollback leaves the schema as it was at 0015 (the fence row included) and the second up is the first one again', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, PREVIOUS);
    const before = await schemaSignature(client);
    const digests = await tableDigests(client);
    await migrateTo(client, ID);
    const up = await schemaSignature(client);
    expect(up).not.toBe(before);
    const down = await migrateTo(client, PREVIOUS);
    expect(down.down).toEqual([ID]);
    expect(await schemaSignature(client)).toBe(before);
    expect(await tableDigests(client)).toEqual(digests);
    for (const table of Object.keys(COLUMNS)) expect((await client.query(`SELECT to_regclass($1) AS t`, [table])).rows[0]?.t, table).toBeNull();
    await migrateTo(client, ID);
    expect(await schemaSignature(client)).toBe(up);
    expect(await shapeProblems(client)).toEqual([]);
    // the fence is untouched by all of it
    expect((await client.query(`SELECT g::text, cut_at::text FROM snapshot_pointer`)).rows).toEqual([{ g: '0', cut_at: '-infinity' }]);
    await migrateTo(client, 'zero');
    await migrateTo(client, 'latest');
    expect(await shapeProblems(client)).toEqual([]);
    await client.end();
  });

  test('a mutation that renames a state in the migration is caught by the shape check (and the unmutated copy is clean)', async () => {
    const mutate = async (from: string, to: string): Promise<string[]> => {
      const dir = mkdtempSync(path.join(tmpdir(), 'jb-mut-'));
      scratch.push(dir);
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      const file = path.join(dir, `${ID}.sql`);
      const body = readFileSync(file, 'utf8');
      expect(body).toContain(from);
      writeFileSync(file, body.replace(from, to));
      const { client } = await freshDatabase();
      await migrateTo(client, 'latest', { dir });
      const problems = await shapeProblems(client);
      await client.end();
      return problems;
    };
    expect(await mutate("'staged', 'fenced', 'served', 'abandoned'", "'staged', 'fenced', 'served', 'abandoned'")).toEqual([]); // the control: an identical copy
    expect((await mutate("'staged', 'fenced', 'served', 'abandoned'", "'staged', 'fenced', 'serving', 'abandoned'"))[0]).toContain('snapshot_generations_state_check');
    expect((await mutate("IN ('staged', 'uploaded', 'deleted', 'orphan')", "IN ('staged', 'uploaded', 'removed', 'orphan')"))[0]).toContain('snapshot_blobs_state_check');
    expect((await mutate("IN ('put', 'del', 'list', 'head', 'get')", "IN ('put', 'delete', 'list', 'head', 'get')"))[0]).toContain('blob_ops_op_check');
    expect((await mutate('"bytes" integer NOT NULL,', '"bytes" bigint NOT NULL,'))[0]).toContain('snapshot_blobs: columns'); // a changed column type too
  });
});

describe('the CHECKs of the ledger tables (what Postgres itself refuses)', () => {
  async function migrated(): Promise<pg.Client> {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    return client;
  }

  const generation = (extra: Record<string, unknown> = {}): { text: string; values: unknown[] } => {
    const row = { g: 1, cut_at: '2026-12-24T12:00:00Z', core_path: corePath(A), core_sha256: A, core_bytes_gz: 10, core_bytes_raw: 20, pointer: '{}', state: 'staged', ...extra };
    const keys = Object.keys(row);
    return { text: `INSERT INTO snapshot_generations (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, values: Object.values(row) };
  };

  test('snapshot_generations: the state says which instants are set, the core path is the core hash, the seal day is the UTC day of the cut', async () => {
    const client = await migrated();
    const insert = async (extra: Record<string, unknown>) => failure(client.query(generation(extra).text, generation(extra).values));
    expect((await insert({ state: 'weird' })).constraint).toBe('snapshot_generations_state_check');
    expect((await insert({ core_path: corePath(B) })).constraint).toBe('snapshot_generations_core_path_check');
    expect((await insert({ core_sha256: 'XYZ', core_path: 's/v1/core/XYZ.json.gz' })).constraint).toBe('snapshot_generations_core_sha256_check');
    expect((await insert({ pointer: '[]' })).constraint).toBe('snapshot_generations_pointer_check');
    expect((await insert({ g: 0 })).constraint).toBe('snapshot_generations_g_check');
    expect((await insert({ core_bytes_gz: 0 })).constraint).toBe('snapshot_generations_core_bytes_check');
    expect((await insert({ state: 'fenced' })).constraint).toBe('snapshot_generations_times_check'); // fenced without a fence instant
    expect((await insert({ state: 'staged', fenced_at: '2026-12-24T12:00:00Z' })).constraint).toBe('snapshot_generations_times_check');
    expect((await insert({ state: 'fenced', fenced_at: '2026-12-24T12:00:00Z', served_at: '2026-12-24T12:00:00Z' })).constraint).toBe('snapshot_generations_times_check');
    expect((await insert({ state: 'fenced', fenced_at: '2026-12-24T12:00:00Z', superseded_at: '2026-12-24T12:00:00Z' })).constraint).toBe('snapshot_generations_times_check'); // only a served one is superseded
    expect((await insert({ state: 'abandoned', sealed_day: '2026-12-24' })).constraint).toBe('snapshot_generations_sealed_day_check'); // only a fenced one sealed
    expect((await insert({ state: 'fenced', fenced_at: '2026-12-24T12:00:00Z', sealed_day: '2026-12-23' })).constraint).toBe('snapshot_generations_sealed_day_check'); // the day of the cut
    await client.query(generation({ state: 'served', fenced_at: '2026-12-24T12:00:00Z', served_at: '2026-12-24T12:01:00Z', sealed_day: '2026-12-24' }).text, generation({ state: 'served', fenced_at: '2026-12-24T12:00:00Z', served_at: '2026-12-24T12:01:00Z', sealed_day: '2026-12-24' }).values);
    await client.end();
  });

  test('snapshot_blobs: the path is the kind prefix, the hash and .json.gz; a pack in flight has a detail count, a core never; only an orphan (swept or not) may have no generation; the state says which instants are set', async () => {
    const client = await migrated();
    const base = { path: packPath(A), kind: 'pack', sha256: A, bytes: 10, state: 'staged', created_g: 1, detail_count: 5 };
    const insert = async (extra: Record<string, unknown>) => {
      const row = { ...base, ...extra };
      const keys = Object.keys(row);
      return failure(client.query(`INSERT INTO snapshot_blobs (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row)));
    };
    expect((await insert({ path: packPath(B) })).constraint).toBe('snapshot_blobs_path_check');
    expect((await insert({ kind: 'core', detail_count: null })).constraint).toBe('snapshot_blobs_path_check'); // a core path for a pack hash
    expect((await insert({ path: corePath(A), kind: 'core' })).constraint).toBe('snapshot_blobs_detail_count_check'); // a core has no detail count
    expect((await insert({ detail_count: null })).constraint).toBe('snapshot_blobs_detail_count_check'); // a pack in flight has
    expect((await insert({ detail_count: 0 })).constraint).toBe('snapshot_blobs_detail_count_check');
    expect((await insert({ created_g: null })).constraint).toBe('snapshot_blobs_created_g_known_check');
    expect((await insert({ state: 'weird' })).constraint).toBe('snapshot_blobs_state_check');
    expect((await insert({ kind: 'blob' })).constraint).toBe('snapshot_blobs_kind_check');
    expect((await insert({ bytes: 0 })).constraint).toBe('snapshot_blobs_bytes_check');
    expect((await insert({ state: 'uploaded' })).constraint).toBe('snapshot_blobs_times_check'); // uploaded without an instant
    expect((await insert({ state: 'deleted' })).constraint).toBe('snapshot_blobs_times_check');
    await client.query(`INSERT INTO snapshot_blobs (path, kind, sha256, bytes, state, created_g, detail_count) VALUES ($1, 'pack', $2, 10, 'orphan', NULL, NULL)`, [packPath(B), B]); // an orphan: no generation, no count
    await client.end();
  });

  test('D14b-4 (backlog 264 a): an orphan recorded by the audit (no generation) can become `deleted` with its `created_g` still null; a staged or uploaded row without a generation is still refused', async () => {
    const client = await migrated();
    await client.query(`INSERT INTO snapshot_blobs (path, kind, sha256, bytes, state, created_g, detail_count) VALUES ($1, 'pack', $2, 10, 'orphan', NULL, NULL)`, [packPath(B), B]);
    // the sweep's own statement (`markBlobsDeleted`): orphan -> deleted, no generation
    const swept = await client.query(`UPDATE snapshot_blobs SET state = 'deleted', deleted_at = now() WHERE path = $1 AND state <> 'deleted' RETURNING path`, [packPath(B)]);
    expect(swept.rowCount).toBe(1);
    expect((await client.query(`SELECT state, created_g FROM snapshot_blobs WHERE path = $1`, [packPath(B)])).rows).toEqual([{ state: 'deleted', created_g: null }]);
    // a null generation never makes a staged or an uploaded row
    expect((await failure(client.query(`UPDATE snapshot_blobs SET state = 'staged', deleted_at = NULL, detail_count = 5 WHERE path = $1`, [packPath(B)]))).constraint).toBe('snapshot_blobs_created_g_known_check');
    expect((await failure(client.query(`UPDATE snapshot_blobs SET state = 'uploaded', deleted_at = NULL, uploaded_at = now(), detail_count = 5 WHERE path = $1`, [packPath(B)]))).constraint).toBe('snapshot_blobs_created_g_known_check');
    await client.end();
  });

  test('snapshot_sidecars holds ONLY the three sidecar files of a generation, with the number of the generation and the hash of the bytes (AC-PUB-9, last line of defence)', async () => {
    const client = await migrated();
    const put = (path: string, g: number, bytes: string, hash = sha(bytes)) => failure(client.query(`INSERT INTO snapshot_sidecars (path, bytes, sha256, g) VALUES ($1, convert_to($2, 'UTF8'), $3, $4)`, [path, bytes, hash, g]));
    for (const refused of ['g1/results.json', 'g1/receipts.json', 'g1/companies.json', 'g1/tombstones.json', 'g1/health.json', 'd/12/' + A + '.json', 'g1/details-index.json.bak', 'g1/sub/policy.json', 'x/g1/policy.json', 'g/policy.json']) {
      expect((await put(refused, 1, 'x')).constraint, refused).toBe('snapshot_sidecars_path_check');
    }
    expect((await put('g2/policy.json', 1, 'x')).constraint).toBe('snapshot_sidecars_path_check'); // the path says generation 2, the column says 1
    expect((await put('g1/policy.json', 1, 'x', B)).constraint).toBe('snapshot_sidecars_sha256_check'); // not the hash of the bytes
    expect((await put('g1/policy.json', 1, 'x', 'ABC')).constraint).toBe('snapshot_sidecars_sha256_check');
    for (const accepted of ['g1/details-index.json', 'g1/policy.json', 'g1/manifest.candidate.json']) {
      await client.query(`INSERT INTO snapshot_sidecars (path, bytes, sha256, g) VALUES ($1, convert_to($2, 'UTF8'), $3, 1)`, [accepted, accepted, sha(accepted)]);
    }
    expect((await client.query(`SELECT count(*)::int AS n FROM snapshot_sidecars`)).rows[0]?.n).toBe(3);
    await client.end();
  });

  test('snapshot_details: a location is `rolling` or a pack path; refs need their generation and their blob; blob_ops takes only the five operations and a positive count', async () => {
    const client = await migrated();
    expect((await failure(client.query(`INSERT INTO snapshot_details VALUES (1, $1, 'g1/x', 1)`, [A]))).constraint).toBe('snapshot_details_location_check');
    expect((await failure(client.query(`INSERT INTO snapshot_details VALUES (1, $1, $2, 1)`, [A, corePath(A)]))).constraint).toBe('snapshot_details_location_check'); // a core is not a place for a detail
    expect((await failure(client.query(`INSERT INTO snapshot_details VALUES (0, $1, 'rolling', 1)`, [A]))).constraint).toBe('snapshot_details_posting_id_check');
    expect((await failure(client.query(`INSERT INTO snapshot_details VALUES (1, 'nope', 'rolling', 1)`))).constraint).toBe('snapshot_details_sha256_check');
    await client.query(`INSERT INTO snapshot_details VALUES (1, $1, 'rolling', 1), (2, $1, $2, 1)`, [A, packPath(B)]);
    expect((await failure(client.query(`INSERT INTO snapshot_blob_refs VALUES (1, $1)`, [packPath(A)]))).constraint).toBe('snapshot_blob_refs_g_fk');
    expect((await failure(client.query(`INSERT INTO blob_ops ("at", op) VALUES (now(), 'copy')`))).constraint).toBe('blob_ops_op_check');
    expect((await failure(client.query(`INSERT INTO blob_ops ("at", op, n) VALUES (now(), 'put', 0)`))).constraint).toBe('blob_ops_n_check');
    expect((await failure(client.query(`INSERT INTO blob_ops ("at", op, outcome) VALUES (now(), 'put', 'maybe')`))).constraint).toBe('blob_ops_outcome_check');
    await client.end();
  });
});
