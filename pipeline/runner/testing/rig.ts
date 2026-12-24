/**
 * The rig of the runner tests (row D15a): a REAL local PostgreSQL (npm run test:db), the REAL adapters, `guardedFetch`, `classifyFetch`, `commitObservation`, `claimBoards`,
 * the scoped sweeps and the cluster recompute, with a FAKE `fetch` serving recorded bodies, a fake clock and fake timers. No network, no `.env`, no model call.
 * Test support only: production code never imports it.
 */
import pg from 'pg';
import { migrateTo } from '../../../db/migrate.ts';
import { seedReferenceData } from '../../../db/seed.ts';
import { createTestDatabase, type TestDatabase } from '../../../db/testing/testDatabase.ts';
import { attachPoolErrorHandler } from '../../core/checkout.ts';
import { fakeClock, fakeFetch, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../core/fakes.ts';
import type { RobotsGate } from '../../core/adapter.ts';
import { createHostBreaker } from '../../etiquette/breaker.ts';
import { makeEtiquettePolicy } from '../../etiquette/policy.ts';
import { autoSleeper, timeoutControl } from '../../etiquette/testing/helpers.ts';
import { loadPlaceIndex } from '../../classifier-guard/placeIndex.ts';
import { rulesMapper } from '../../rollout/mapper.ts';
import { RULES_VERSION } from '../../rollout/version.ts';
import { DEFAULT_SCHEDULE_POLICY, type SchedulePolicy } from '../../scheduling/policy.ts';
import { createProductionDeps } from '../production.ts';
import { createAdapterRegistry } from '../registry.ts';
import { runShard, type ShardInput } from '../runShard.ts';
import type { RunSummary, RunnerClient, RunnerDeps, RunnerPool } from '../types.ts';

export type Row = Record<string, unknown>;
export const T0 = new Date('2026-12-22T10:00:00.000Z');
export const HOUR = 3_600_000;
export const MINUTE = 60_000;

export interface BoardSpec {
  readonly id: number;
  readonly companyId?: number;
  readonly feed: { readonly ats: string; readonly slug: string; readonly host: string };
  readonly tier?: string;
  readonly extra?: Row;
}

/** A pool wrapper that counts every statement that goes through it (the runner's, not the permit store's). */
export interface CountingPool extends RunnerPool {
  readonly counts: { statements: number; connections: number };
  readonly log: string[];
  reset(): void;
}

function countingPool(pool: pg.Pool): CountingPool {
  const counts = { statements: 0, connections: 0 };
  const log: string[] = [];
  return {
    counts,
    log,
    reset() {
      counts.statements = 0;
      counts.connections = 0;
      log.length = 0;
    },
    async connect(): Promise<RunnerClient> {
      const client = await pool.connect();
      counts.connections += 1;
      return {
        query: async (text, values) => {
          counts.statements += 1;
          log.push(text.trim().split(/\s+/).slice(0, 4).join(' '));
          return (await client.query(text, values)) as never;
        },
        release: (destroy) => client.release(destroy),
        // the wrapper forwards the error events too, so the checkout guards of the runner listen on the REAL client
        on: (event, listener) => client.on(event, listener),
        removeListener: (event, listener) => client.removeListener(event, listener),
      };
    },
  };
}

export interface Rig {
  readonly db: TestDatabase;
  /** A direct session of the test, for fixtures and assertions. */
  readonly session: pg.Client;
  readonly pool: pg.Pool;
  readonly counted: CountingPool;
  readonly clock: FakeClock;
  /** The routes of the fake `fetch`: mutate them between runs like the ATS would. */
  readonly routes: Record<string, FakeRoute | readonly FakeRoute[]>;
  readonly fetcher: ReturnType<typeof fakeFetch>;
  readonly permits: FakePermits;
  /** The signals the runner asked for (`deps.timeoutSignal`): fire one to abort a shard budget or a board deadline. */
  readonly runnerTimeouts: ReturnType<typeof timeoutControl>;
  reset(): Promise<void>;
  addCompany(id: number): Promise<void>;
  addBoard(spec: BoardSpec): Promise<void>;
  /** The deps of a run over fakes; `overrides` replace any of them. */
  deps(overrides?: Partial<RunnerDeps>): RunnerDeps;
  /** The deps built the way the CLI builds them: Postgres permits and robots cache, same fake fetch and clock. */
  productionDeps(overrides?: Partial<RunnerDeps>): RunnerDeps;
  shard(input?: Partial<ShardInput>, deps?: RunnerDeps): Promise<RunSummary>;
  /** Sets the active classification version label. */
  setActive(version: string): Promise<void>;
  /** Puts `jb.as_of` (the view's controlled clock) `afterMs` after the fake clock. */
  syncViewClock(afterMs?: number): Promise<void>;
  visibleExternalIds(): Promise<string[]>;
  rows(sql: string, values?: unknown[]): Promise<Row[]>;
  close(): Promise<void>;
}

export async function createRig(): Promise<Rig> {
  const db = await createTestDatabase();
  const session = await db.connect();
  await migrateTo(session, 'latest');
  const pool = attachPoolErrorHandler(new pg.Pool({ connectionString: db.url, max: 6 }));
  const counted = countingPool(pool);
  const clock = fakeClock(T0);
  const routes: Record<string, FakeRoute | readonly FakeRoute[]> = {};
  const fetcher = fakeFetch(routes);
  const permits = fakePermits();
  const places = loadPlaceIndex();
  const policy = makeEtiquettePolicy();
  const guardTimeouts = timeoutControl();
  const runnerTimeouts = timeoutControl();
  const robots: RobotsGate = fakeRobots();
  let requestIds = 0;

  const guard = { breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: autoSleeper(clock), timeoutSignal: guardTimeouts.timeoutSignal, fetchPolicy: DEFAULT_SCHEDULE_POLICY.fetch };
  const schedulePolicy: SchedulePolicy = DEFAULT_SCHEDULE_POLICY;

  const base = (): RunnerDeps => ({
    pool: counted,
    adapters: createAdapterRegistry(guard),
    fetch: fetcher,
    permits,
    robots,
    places,
    mappers: [rulesMapper],
    schedulePolicy,
    clock: clock.now,
    dbClock: clock.now,
    timeoutSignal: runnerTimeouts.timeoutSignal,
  });

  return {
    db,
    session,
    pool,
    counted,
    clock,
    routes,
    fetcher,
    permits,
    runnerTimeouts,
    async reset() {
      await session.query(
        `TRUNCATE company_cluster_state, policy_activations, classification_negatives, classifications, postings, scheduled_polls, fetches, host_permits, robots_cache, boards, companies, role_taxonomy, ats_terms RESTART IDENTITY CASCADE`,
      );
      await seedReferenceData(session);
      await session.query(`UPDATE active_policy_version SET version = '0', field_policy = '{}'::jsonb, activated_at = '2026-12-01T00:00:00Z'`);
      await session.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
      for (const key of Object.keys(routes)) delete routes[key];
      fetcher.calls.length = 0;
      permits.acquired.length = 0;
      permits.released.length = 0;
      permits.parked.length = 0;
      clock.set(T0);
      counted.reset();
      requestIds = 0;
      for (const control of [runnerTimeouts, guardTimeouts]) {
        control.requested.length = 0;
        control.controllers.length = 0;
      }
      await session.query(`SELECT set_config('jb.as_of', $1, false)`, [new Date(T0.getTime() + 30 * MINUTE).toISOString()]);
    },
    async addCompany(id) {
      await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES ($1, $2, $3)`, [id, `Company ${id}`, `c${id}.example`]);
    },
    async addBoard(spec) {
      const row: Row = {
        id: spec.id,
        company_id: spec.companyId ?? spec.id,
        ats: spec.feed.ats,
        slug: spec.feed.slug,
        host: spec.feed.host,
        tier: spec.tier ?? 'candidate',
        created_at: '2026-12-01T00:00:00Z',
        ...spec.extra,
      };
      const keys = Object.keys(row);
      await session.query(`INSERT INTO boards (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`, Object.values(row));
    },
    deps: (overrides = {}) => ({ ...base(), ...overrides }),
    productionDeps(overrides = {}) {
      requestIds = 0;
      const timers = { sleep: autoSleeper(clock), newRequestId: () => `req-${(requestIds += 1)}`, timeoutSignal: guardTimeouts.timeoutSignal, jitter: () => 0 };
      return {
        ...createProductionDeps({ pool: pool as unknown as Parameters<typeof createProductionDeps>[0]['pool'], fetch: fetcher, places, clock: clock.now, dbClock: clock.now, timers }),
        timeoutSignal: runnerTimeouts.timeoutSignal,
        ...overrides,
      };
    },
    shard(input = {}, deps = base()) {
      return runShard(deps, { runId: 'run-1', shardIndex: 0, shardCount: 1, ...input });
    },
    async setActive(version) {
      await session.query(`UPDATE active_policy_version SET version = $1`, [version]);
    },
    async syncViewClock(afterMs = 30 * MINUTE) {
      await session.query(`SELECT set_config('jb.as_of', $1, false)`, [new Date(clock.now().getTime() + afterMs).toISOString()]);
    },
    async visibleExternalIds() {
      const rows = await session.query<{ external_id: string }>(`SELECT p.external_id FROM visible_postings v JOIN postings p ON p.id = v.posting_id ORDER BY p.external_id`);
      return rows.rows.map((row) => row.external_id);
    },
    async rows(sql, values) {
      return (await session.query(sql, values)).rows;
    },
    async close() {
      await pool.end();
      await db.drop();
    },
  };
}

/** The label the rules of this tree write. */
export const LABEL = RULES_VERSION;
