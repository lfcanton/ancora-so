/**
 * Parity with the `postings` table (D5a): every key a `PostingPatch` can carry is a real column of
 * the Drizzle table or a declared meta key, `PostingState` and `PostingInsert` mirror column names
 * and types, and the lifecycle union is `LIFECYCLES`. No Postgres needed: `getTableColumns` reads
 * the schema object.
 */
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { LIFECYCLES as SCHEMA_LIFECYCLES, postings } from '../../db/schema/postings.ts';
import { planLifecycle } from './plan.ts';
import {
  LIFECYCLES,
  PATCH_COLUMN_KEYS,
  PATCH_META_KEYS,
  type Lifecycle,
  type PostingInsert,
  type PostingPatch,
  type PostingState,
} from './types.ts';

const columns = getTableColumns(postings);
const columnKeys = Object.keys(columns);
const snake = (key: string) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

// ---- compile-time checks (a failure here is a typecheck error, not a test failure) ---------
type Row = typeof postings.$inferSelect;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;
type Writable<T> = { -readonly [K in keyof T]: T[K] };
type StateKeys = keyof PostingState;
/** Same column names, same types (the lifecycle is narrowed from `string` to the union, checked below). */
export type StateMatchesRow = Assert<Equal<Writable<Omit<PostingState, 'lifecycle'>>, Pick<Row, Exclude<StateKeys, 'lifecycle'>>>>;
export type LifecycleIsTheUnion = Assert<Equal<Lifecycle, (typeof SCHEMA_LIFECYCLES)[number]>>;
export type PatchKeysAreColumns = Assert<Equal<Exclude<keyof PostingPatch, 'clearDescription' | 'descriptionNeeded'>, (typeof PATCH_COLUMN_KEYS)[number]>>;
export type InsertIsAStateWithoutId = Assert<Equal<keyof PostingInsert, Exclude<StateKeys, 'id'>>>;
// A patch value has the column's type: a narrowed lifecycle is assignable to the table's text column.
export const lifecycleFitsTheColumn: Row['lifecycle'] = 'closed' satisfies Lifecycle;

describe('PostingPatch and PostingState against the postings table', () => {
  test.each(PATCH_COLUMN_KEYS.map((key) => [key] as const))('patch key %s is a column of `postings`', (key) => {
    expect(columnKeys).toContain(key);
    expect(columns[key as keyof typeof columns].name).toBe(snake(key));
  });

  test('the patch meta keys are NOT columns (they are instructions to the persister)', () => {
    expect([...PATCH_META_KEYS]).toEqual(['clearDescription', 'descriptionNeeded']);
    for (const key of PATCH_META_KEYS) expect(columnKeys).not.toContain(key);
  });

  test('a patch never writes identity, the first sighting or the fields D5b/D10 own', () => {
    const forbidden = ['id', 'boardId', 'externalId', 'firstSeenAt', 'url', 'titleRaw', 'inputHash', 'clusterKey', 'descExcerpt', 'descHash'];
    for (const key of forbidden) expect((PATCH_COLUMN_KEYS as readonly string[]).includes(key), key).toBe(false);
  });

  test('every key PostingState reads is a column too, and every patch key is a key of PostingState', () => {
    const state: Record<StateKeys, true> = { id: true, externalId: true, lifecycle: true, missCount: true, closedAt: true, firstSeenAt: true, lastSeenAt: true };
    for (const key of Object.keys(state)) expect(columnKeys, key).toContain(key);
    for (const key of PATCH_COLUMN_KEYS) expect(state[key]).toBe(true);
  });

  test('every key a real plan puts in a patch or an insert is declared (no undeclared key can slip through)', () => {
    const stored = (externalId: string, overrides: Partial<PostingState>): PostingState => ({
      id: 1,
      externalId,
      lifecycle: 'open',
      missCount: 0,
      closedAt: null,
      firstSeenAt: new Date('2026-12-01T00:00:00.000Z'),
      lastSeenAt: new Date('2026-12-01T00:00:00.000Z'),
      ...overrides,
    });
    const existing = [
      stored('a', {}),
      stored('b', { id: 2, lifecycle: 'missing', missCount: 1 }),
      stored('c', { id: 3, lifecycle: 'closed', missCount: 2, closedAt: new Date('2026-12-02T00:00:00.000Z') }),
      stored('d', { id: 4, lifecycle: 'missing', missCount: 1 }),
    ];
    const seen = [{ externalId: 'c', listed: true }, { externalId: 'd', listed: true }, { externalId: 'new', listed: true }];
    const declared = new Set<string>([...PATCH_COLUMN_KEYS, ...PATCH_META_KEYS]);
    const used = new Set<string>();
    for (const [rows, feed] of [[existing, []], [existing, seen]] as const) {
      const plan = planLifecycle(rows, feed, 'full', new Date('2026-12-05T00:00:00.000Z'));
      for (const update of plan.updates) Object.keys(update.patch).forEach((key) => used.add(key));
      for (const insert of plan.inserts) for (const key of Object.keys(insert)) expect(columnKeys, key).toContain(key);
    }
    expect([...used].sort()).toEqual([...declared].sort());
  });
});

describe('the lifecycle union is LIFECYCLES', () => {
  test('the module re-exports the schema constant itself', () => {
    expect(LIFECYCLES).toBe(SCHEMA_LIFECYCLES);
    expect([...LIFECYCLES]).toEqual(['open', 'missing', 'closed']);
  });
});
