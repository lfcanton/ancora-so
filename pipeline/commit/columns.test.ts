// Row D5b: the allow-lists between the machines' camel-cased keys and the table columns. No
// Postgres: `getTableColumns` reads the Drizzle schema object. A key missing from a list, or a
// column that is not in the table, fails here before any SQL runs.
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { boards, FETCH_OUTCOMES as SCHEMA_FETCH_OUTCOMES, fetches } from '../../db/schema/boards.ts';
import { postings } from '../../db/schema/postings.ts';
import { normalizePosting } from '../core/normalize.ts';
import { makePosting } from '../core/fixtures/postings.ts';
import { PATCH_COLUMN_KEYS as POSTING_PATCH_COLUMN_KEYS, PATCH_META_KEYS as POSTING_META_KEYS } from '../lifecycle/types.ts';
import { PATCH_COLUMN_KEYS as BOARD_PATCH_COLUMN_KEYS, PATCH_META_KEYS as BOARD_META_KEYS } from '../scheduling/types.ts';
import {
  BOARD_CACHE_COLUMNS,
  BOARD_COLUMNS,
  BOARD_PATCH_COLUMNS,
  CHUNK_SIZE,
  FETCH_COLUMNS,
  FETCH_ROW_OUTCOMES,
  POSTING_CONTENT_COLUMNS,
  POSTING_DESCRIPTION_COLUMNS,
  POSTING_PATCH_COLUMNS,
} from './columns.ts';

const boardColumns = getTableColumns(boards);
const postingColumns = getTableColumns(postings);
const fetchColumns = getTableColumns(fetches);

const SQL_TYPES = { text: 'text', int: 'integer', timestamptz: 'timestamp with time zone' } as const;
/** A content column that travels as JSON text and is rebuilt by the statement has its own Postgres type (D9a). */
const JSON_SQL_TYPES = { 'text[]': 'text[]', jsonb: 'jsonb' } as const;

describe('board allow-list', () => {
  test('it is total over the tier machine\'s PATCH_COLUMN_KEYS, and nothing else', () => {
    expect(Object.keys(BOARD_PATCH_COLUMNS).sort()).toEqual([...BOARD_PATCH_COLUMN_KEYS].sort());
  });

  test.each(Object.entries(BOARD_COLUMNS))('%s is the column %s of `boards`', (key, column) => {
    expect(Object.keys(boardColumns)).toContain(key);
    expect(boardColumns[key as keyof typeof boardColumns].name).toBe(column);
  });

  test('the derived suspect cache is the only addition, and no identity, ownership or lease column is writable', () => {
    expect(Object.keys(BOARD_CACHE_COLUMNS).sort()).toEqual(['suspectSince', 'suspectStreak']);
    for (const forbidden of ['id', 'companyId', 'ats', 'slug', 'host', 'discoveredVia', 'createdAt', 'leaseOwner', 'leaseToken', 'leaseUntil']) {
      expect(Object.keys(BOARD_COLUMNS), forbidden).not.toContain(forbidden);
    }
  });

  test('the meta keys are not columns and not in the list', () => {
    for (const key of BOARD_META_KEYS) {
      expect(Object.keys(boardColumns)).not.toContain(key);
      expect(Object.keys(BOARD_COLUMNS)).not.toContain(key);
    }
  });
});

describe('posting allow-lists', () => {
  test('the lifecycle list is total over the lifecycle machine\'s PATCH_COLUMN_KEYS, and nothing else', () => {
    expect(Object.keys(POSTING_PATCH_COLUMNS).sort()).toEqual([...POSTING_PATCH_COLUMN_KEYS].sort());
  });

  test.each([
    ...Object.entries(POSTING_PATCH_COLUMNS),
    ...Object.entries(POSTING_CONTENT_COLUMNS),
    ...Object.entries(POSTING_DESCRIPTION_COLUMNS),
  ])('%s is the %s column of `postings`, with the matching array type', (key, spec) => {
    const column = postingColumns[key as keyof typeof postingColumns];
    expect(column, key).toBeDefined();
    expect(column.name).toBe(spec.column);
    expect(column.getSQLType()).toBe('sql' in spec ? JSON_SQL_TYPES[spec.sql] : SQL_TYPES[spec.type]);
  });

  test('every content key is something a NormalizedPosting carries', () => {
    const normalized = normalizePosting(makePosting(1));
    for (const key of [...Object.keys(POSTING_CONTENT_COLUMNS), ...Object.keys(POSTING_DESCRIPTION_COLUMNS)]) expect(Object.keys(normalized), key).toContain(key);
  });

  test('the commit never writes identity, clustering or the lifecycle count it does not own', () => {
    const written = new Set<string>([
      ...Object.values(POSTING_PATCH_COLUMNS).map((spec) => spec.column),
      ...Object.values(POSTING_CONTENT_COLUMNS).map((spec) => spec.column),
      ...Object.values(POSTING_DESCRIPTION_COLUMNS).map((spec) => spec.column),
    ]);
    for (const never of ['id', 'board_id', 'external_id', 'first_seen_at', 'cluster_key']) expect(written.has(never), never).toBe(false);
  });

  test('the meta keys of the lifecycle machine are not columns and not in any list', () => {
    for (const key of POSTING_META_KEYS) {
      expect(Object.keys(postingColumns)).not.toContain(key);
      for (const list of [POSTING_PATCH_COLUMNS, POSTING_CONTENT_COLUMNS, POSTING_DESCRIPTION_COLUMNS]) expect(Object.keys(list)).not.toContain(key);
    }
  });

  test('an insert writes every column of the table except the generated id and the cluster key', () => {
    const inserted = new Set([
      'board_id', 'external_id', 'first_seen_at',
      ...Object.values(POSTING_PATCH_COLUMNS).map((spec) => spec.column),
      ...Object.values(POSTING_CONTENT_COLUMNS).map((spec) => spec.column),
      ...Object.values(POSTING_DESCRIPTION_COLUMNS).map((spec) => spec.column),
    ]);
    const all = Object.values(postingColumns).map((column) => column.name);
    expect(all.filter((name) => !inserted.has(name)).sort()).toEqual(['cluster_key', 'id']);
  });
});

describe('fetch row', () => {
  test('every written column exists in `fetches`, and only the generated id is left out', () => {
    for (const [key, column] of Object.entries(FETCH_COLUMNS)) {
      expect(Object.keys(fetchColumns), key).toContain(key);
      expect(fetchColumns[key as keyof typeof fetchColumns].name).toBe(column);
    }
    expect(Object.values(fetchColumns).map((c) => c.name).filter((name) => !Object.values(FETCH_COLUMNS).includes(name as never))).toEqual(['id']);
  });

  test('the four outcomes are exactly the ones the CHECK allows (defer, blocked and aborted write no row)', () => {
    expect([...FETCH_ROW_OUTCOMES]).toEqual([...SCHEMA_FETCH_OUTCOMES]);
  });
});

test('a chunk is 500 rows (decision 4)', () => {
  expect(CHUNK_SIZE).toBe(500);
});
