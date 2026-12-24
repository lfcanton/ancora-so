/**
 * The rig of the spend-guard tests (row D12): a REAL local PostgreSQL (npm run test:db), the migrated schema, a pool of connections and one session, plus a seeded random generator and
 * a fake provider. No network, no key, no model call. Test support only: production code never imports it.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrateTo } from '../../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../../db/testing/testDatabase.ts';
import { attachPoolErrorHandler } from '../../core/checkout.ts';
import { PRICE_TABLE, type PriceTable } from '../prices.ts';
import type { GuardOptions } from '../reserve.ts';
import type { ReserveRequest, SpendKind } from '../types.ts';

export const MODEL = 'test-model';
/** A price table for the tests: USD 1 per million input tokens and USD 1 per million output tokens, so `inputTokens + maxTokens` is the worst case in micro-USD (easy to read). */
export const TEST_PRICES: PriceTable = {
  ...PRICE_TABLE,
  [MODEL]: { inputMicroPerMTok: BigInt(1_000_000), outputMicroPerMTok: BigInt(1_000_000), source: 'test table', verified: false },
};
export const OPTIONS: GuardOptions = { prices: TEST_PRICES };
export const usd = (dollars: number): bigint => BigInt(Math.round(dollars * 1_000_000));

export const T0 = new Date('2026-12-15T10:00:00.000Z');
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export interface SpendRig {
  readonly db: TestDatabase;
  readonly session: pg.Client;
  readonly pool: pg.Pool;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function createRig(poolSize = 8): Promise<SpendRig> {
  const db = await createTestDatabase();
  const session = await db.connect();
  await migrateTo(session, 'latest');
  const pool = attachPoolErrorHandler(new pg.Pool({ connectionString: db.url, max: poolSize }));
  return {
    db,
    session,
    pool,
    async reset() {
      await session.query(`TRUNCATE reservations, attempts, model_spend, counters RESTART IDENTITY CASCADE`);
    },
    async close() {
      await pool.end().catch(() => undefined);
      await db.drop();
    },
  };
}

/** A request whose worst case is exactly `micro` micro-USD under `TEST_PRICES` (all of it as `max_tokens`, no input). */
export function request(kind: SpendKind, micro: bigint, extra: Partial<ReserveRequest> = {}): ReserveRequest {
  return { attemptId: randomUUID(), kind, runId: kind === 'eval' ? 'run-1' : null, model: MODEL, inputTokens: 0, maxTokens: Number(micro), now: T0, ...extra };
}

/** mulberry32: a small seeded generator, so a failing sequence replays from its seed. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Row = Record<string, unknown>;
export async function one(session: pg.Client, text: string, values?: unknown[]): Promise<Row> {
  const result = await session.query(text, values);
  const row = result.rows[0];
  if (!row) throw new Error(`no row: ${text}`);
  return row as Row;
}
export const ledger = (session: pg.Client, period: string) => one(session, `SELECT billed_usd::text AS billed, reserved_usd::text AS reserved, calls, xmin::text AS xmin FROM model_spend WHERE provider_period = $1`, [period]);
