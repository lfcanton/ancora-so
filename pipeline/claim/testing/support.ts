/**
 * Test support for the claim (D6): a board inserter, the seeded population of the parity test, a
 * movable clock and table snapshots. Pure and deterministic: every instant is a fixed value, the
 * pseudo-random sequence is seeded, nothing reads a JS clock. No `pg` and no `vitest` here: the
 * database is a structural `Queryable`, which a `pg.Client` or a `pg.Pool` satisfies.
 * Family-neutral: no word of any job family appears (J17).
 */
import type { BoardTier, DueCandidate } from '../../scheduling/types.ts';

export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const T0 = new Date('2026-12-22T10:00:00.000Z');
export const at = (ms: number, base: Date = T0): Date => new Date(base.getTime() + ms);

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export type Row = Record<string, unknown>;

/** A clock the test moves by hand; hand its `read` to the claim (`clock`) and to the commit (`fenceClock`). */
export function mutableClock(start: Date = T0) {
  let now = start.getTime();
  return {
    read: (): Date => new Date(now),
    set: (value: Date): void => {
      now = value.getTime();
    },
    advance: (ms: number): void => {
      now += ms;
    },
  };
}

/** mulberry32: a fixed pseudo-random sequence (the tests never use Math.random). */
export function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const TABLES_TO_CLEAR = 'postings, fetches, scheduled_polls, boards, companies, role_taxonomy';

export async function resetTables(db: Queryable): Promise<void> {
  await db.query(`TRUNCATE ${TABLES_TO_CLEAR} RESTART IDENTITY CASCADE`);
  await db.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
}

export interface BoardSeed {
  readonly id: number;
  readonly tier?: BoardTier;
  readonly nextDueAt?: Date | null;
  readonly lastFetchAt?: Date | null;
  readonly createdAt?: Date;
  readonly consecutiveFailures?: number;
  readonly leaseOwner?: string | null;
  readonly leaseToken?: string | null;
  readonly leaseUntil?: Date | null;
}

/** Inserts one board (company 1); columns not named keep the table's defaults. */
export async function insertBoard(db: Queryable, seed: BoardSeed): Promise<void> {
  const row: Row = {
    id: seed.id,
    company_id: 1,
    ats: 'toy',
    slug: `board-${seed.id}`,
    host: 'boards.example.com',
    tier: seed.tier ?? 'active',
    next_due_at: seed.nextDueAt ?? null,
    last_fetch_at: seed.lastFetchAt ?? null,
    created_at: seed.createdAt ?? at(-30 * DAY),
    consecutive_failures: seed.consecutiveFailures ?? 0,
    lease_owner: seed.leaseOwner ?? null,
    lease_token: seed.leaseToken ?? null,
    lease_until: seed.leaseUntil ?? null,
  };
  const keys = Object.keys(row);
  await db.query(`INSERT INTO boards (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`, Object.values(row));
}

/** A scheduled board that is `lateMs` late at `base` (negative: not due yet). */
export const lateBoard = (id: number, tier: BoardTier, lateMs: number, base: Date = T0, extra: Partial<BoardSeed> = {}): BoardSeed => ({
  id,
  tier,
  nextDueAt: at(-lateMs, base),
  lastFetchAt: at(-lateMs - HOUR, base),
  ...extra,
});

/** The `DueCandidate` of every board in the table, as the TypeScript scheduler reads them. */
export async function candidatesOf(db: Queryable): Promise<DueCandidate[]> {
  const result = await db.query('SELECT id::text AS id, tier, next_due_at, last_fetch_at, lease_until, created_at FROM boards ORDER BY id');
  return result.rows.map((row) => ({
    id: Number(row.id),
    tier: row.tier as BoardTier,
    nextDueAt: row.next_due_at as Date | null,
    lastFetchAt: row.last_fetch_at as Date | null,
    leaseUntil: row.lease_until as Date | null,
    createdAt: row.created_at as Date,
  }));
}

/** The lease columns of one board. */
export async function leaseOf(db: Queryable, id: number): Promise<{ owner: string | null; token: string | null; until: Date | null }> {
  const result = await db.query('SELECT lease_owner, lease_token::text AS lease_token, lease_until FROM boards WHERE id = $1', [id]);
  const row = result.rows[0];
  return { owner: row.lease_owner as string | null, token: row.lease_token as string | null, until: row.lease_until as Date | null };
}

/** How many boards break the `boards_lease_check` rule (all three lease columns null or all three set). Always 0. */
export async function leaseCheckViolations(db: Queryable): Promise<number> {
  const result = await db.query(
    `SELECT count(*)::int AS n FROM boards
      WHERE NOT ((lease_owner IS NULL) = (lease_token IS NULL) AND (lease_owner IS NULL) = (lease_until IS NULL))`,
  );
  return result.rows[0].n as number;
}

/** Every row of the given tables, ordered, as one comparable string. */
export async function snapshot(db: Queryable, tables: readonly string[], order: Readonly<Record<string, string>> = {}): Promise<string> {
  const rows: Row[][] = [];
  for (const table of tables) {
    if (!/^[a-z_]+$/.test(table)) throw new Error(`not a table name: ${table}`);
    rows.push((await db.query(`SELECT * FROM ${table} ORDER BY ${order[table] ?? 'id'}`)).rows);
  }
  return JSON.stringify(rows);
}

export const STATE_TABLES = ['boards', 'postings', 'fetches', 'scheduled_polls'] as const;
export const STATE_ORDER = { scheduled_polls: 'poll_id' } as const;
export const snapshotState = (db: Queryable): Promise<string> => snapshot(db, STATE_TABLES, STATE_ORDER);

/** The board row without the three lease columns (what a crashed run must leave exactly as it found it). */
export async function boardWithoutLease(db: Queryable, id: number): Promise<Row> {
  const row = (await db.query('SELECT * FROM boards WHERE id = $1', [id])).rows[0];
  return Object.fromEntries(Object.entries(row).filter(([column]) => !['lease_owner', 'lease_token', 'lease_until'].includes(column)));
}

const TIERS: readonly BoardTier[] = ['active', 'watching', 'candidate', 'dormant', 'gone'];
const CADENCE: Readonly<Record<string, number>> = { active: 2 * HOUR, watching: DAY, candidate: DAY, dormant: 7 * DAY };
/** Fractions of a cadence a board can be late by: few values on purpose, so ratios tie within and across tiers. */
const LATE_FRACTIONS = [0.25, 0.5, 1, 1.5, 2, 3] as const;

/**
 * The population of the order-parity test: `count` boards of every tier with millisecond
 * timestamps, many ties on purpose (equal ratios within a tier and across tiers at `base`),
 * never-scheduled boards (some created exactly one candidate cadence before `base`), parked boards, gone
 * boards, live leases (they outlast every instant the test asks about) and expired leases.
 */
export function populationSeeds(seed: number, count: number, base: Date = T0): BoardSeed[] {
  const rand = mulberry32(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)];
  return Array.from({ length: count }, (_, index): BoardSeed => {
    const id = index + 1;
    const tier = pick(TIERS);
    const shape = rand();
    const lease: Partial<BoardSeed> =
      rand() < 0.08
        ? { leaseOwner: 'other-run', leaseToken: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`, leaseUntil: at(DAY, base) }
        : rand() < 0.1
          ? { leaseOwner: 'dead-run', leaseToken: `00000000-0000-4000-9000-${String(id).padStart(12, '0')}`, leaseUntil: at(-DAY, base) }
          : {};
    const cadence = CADENCE[tier] ?? DAY;
    if (shape < 0.2) {
      // never scheduled; created exactly one CANDIDATE cadence before base (ties at ratio 1), or at a random age
      const createdAt = rand() < 0.4 ? at(-CADENCE.candidate, base) : at(-Math.floor(rand() * 20 * DAY), base);
      return { id, tier, nextDueAt: null, lastFetchAt: null, createdAt, ...lease };
    }
    if (shape < 0.28) {
      // parked: next_due_at null, last_fetch_at set
      return { id, tier, nextDueAt: null, lastFetchAt: at(-Math.floor(rand() * 5 * DAY), base), createdAt: at(-30 * DAY, base), ...lease };
    }
    // scheduled: late by a fraction of its cadence (ties), or at a random millisecond, or not due yet
    const lateness = shape < 0.85 ? Math.round(pick(LATE_FRACTIONS) * cadence) : shape < 0.93 ? Math.floor(rand() * 4 * cadence) : -Math.floor(rand() * cadence) - 1;
    return { id, tier, nextDueAt: at(-lateness, base), lastFetchAt: at(-lateness - HOUR, base), createdAt: at(-30 * DAY, base), consecutiveFailures: rand() < 0.15 ? 1 : 0, ...lease };
  });
}
