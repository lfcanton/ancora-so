/**
 * Parity with the `boards` table (D4): every key a `BoardPatch` can carry is a real column of the
 * Drizzle table, `BoardState` and `DueCandidate` mirror column names and types, and the tier union
 * is `BOARD_TIERS`. No Postgres needed: `getTableColumns` reads the schema object.
 */
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { BOARD_TIERS as SCHEMA_TIERS, boards } from '../../db/schema/boards.ts';
import { CADENCE_TIERS } from './policy.ts';
import { TIER_PRIORITY } from './selectDue.ts';
import { BOARD_TIERS, PATCH_COLUMN_KEYS, PATCH_META_KEYS, type BoardPatch, type BoardState, type BoardTier, type DueCandidate } from './types.ts';

const columns = getTableColumns(boards);
const columnKeys = Object.keys(columns);
const snake = (key: string) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

// ---- compile-time checks (a failure here is a typecheck error, not a test failure) ---------
type Row = typeof boards.$inferSelect;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;
type Writable<T> = { -readonly [K in keyof T]: T[K] };
type StateKeys = keyof BoardState;
type DueKeys = keyof DueCandidate;
/** Same column names, same types (the tier is narrowed from `string` to the union, checked below). */
export type StateMatchesRow = Assert<Equal<Writable<Omit<BoardState, 'tier'>>, Pick<Row, Exclude<StateKeys, 'tier'>>>>;
export type DueMatchesRow = Assert<Equal<Writable<Omit<DueCandidate, 'tier'>>, Pick<Row, Exclude<DueKeys, 'tier'>>>>;
export type TierIsTheUnion = Assert<Equal<BoardTier, (typeof SCHEMA_TIERS)[number]>>;
export type PatchKeysAreColumns = Assert<Equal<Exclude<keyof BoardPatch, 'report' | 'reason' | 'parkedReason' | 'heldByFleetGuard' | 'fleetHoldNote'>, (typeof PATCH_COLUMN_KEYS)[number]>>;
// A patch value has the column's type: a narrowed tier is assignable to the table's text column.
export const tierFitsTheColumn: Row['tier'] = 'gone' satisfies BoardTier;

describe('BoardPatch and BoardState against the boards table', () => {
  test.each(PATCH_COLUMN_KEYS.map((key) => [key] as const))('patch key %s is a column of `boards`', (key) => {
    expect(columnKeys).toContain(key);
    expect(columns[key as keyof typeof columns].name).toBe(snake(key));
  });

  test('the patch meta keys are NOT columns (they are for the run summary)', () => {
    for (const key of PATCH_META_KEYS) expect(columnKeys).not.toContain(key);
  });

  test('a patch never writes the identity, ownership or lease columns', () => {
    const forbidden = ['id', 'companyId', 'ats', 'slug', 'host', 'discoveredVia', 'createdAt', 'suspectSince', 'suspectStreak', 'leaseOwner', 'leaseToken', 'leaseUntil'];
    for (const key of forbidden) expect((PATCH_COLUMN_KEYS as readonly string[]).includes(key), key).toBe(false);
  });

  test('every key BoardState and DueCandidate read is a column too', () => {
    const stateKeys = Object.keys({
      id: 1, tier: 1, nextDueAt: 1, lastFetchAt: 1, lastHealthyFetchAt: 1, lastJobCount: 1, consecutiveFailures: 1, notFoundCount: 1,
      firstNotFoundAt: 1, lastInScopeSeenAt: 1, blockedByRobots: 1, cadenceSeconds: 1, createdAt: 1,
    } satisfies Record<StateKeys, 1>);
    const dueKeys = Object.keys({ id: 1, tier: 1, nextDueAt: 1, lastFetchAt: 1, leaseUntil: 1, createdAt: 1 } satisfies Record<DueKeys, 1>);
    for (const key of [...stateKeys, ...dueKeys]) expect(columnKeys, key).toContain(key);
  });

  test('every patch key is a key of BoardState (the tier machine only writes what it reads)', () => {
    const state: Record<StateKeys, true> = {
      id: true, tier: true, nextDueAt: true, lastFetchAt: true, lastHealthyFetchAt: true, lastJobCount: true, consecutiveFailures: true,
      notFoundCount: true, firstNotFoundAt: true, lastInScopeSeenAt: true, blockedByRobots: true, cadenceSeconds: true, createdAt: true,
    };
    for (const key of PATCH_COLUMN_KEYS) expect(state[key]).toBe(true);
  });
});

describe('the tier union is BOARD_TIERS', () => {
  test('the scheduling module re-exports the schema constant itself', () => {
    expect(BOARD_TIERS).toBe(SCHEMA_TIERS);
    expect([...BOARD_TIERS]).toEqual(['candidate', 'watching', 'active', 'dormant', 'gone']);
  });

  test('the cadence tiers and the priority list are the tiers minus gone, and the schema check accepts exactly them', () => {
    const expected = [...BOARD_TIERS].filter((tier) => tier !== 'gone').sort();
    expect([...CADENCE_TIERS].sort()).toEqual(expected);
    expect([...TIER_PRIORITY].sort()).toEqual(expected);
  });
});
