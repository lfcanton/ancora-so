/**
 * The composition root of the runner (row D15a): the ONE file that builds `RunnerDeps` from real parts, so the CLI (`scripts/ingest.ts`) and a test that wants the
 * real etiquette stack on a real database build it the same way. It is the only file of `pipeline/runner` allowed a system clock (`new Date()`) and the production
 * timers (`realTimers`); everything else in the folder receives them through `RunnerDeps`.
 *
 *   permits  `createHostPermits` over the Postgres permit store (`host_permits`, at most 4 per host across every shard and process)
 *   robots   `createRobotsGate` over the Postgres robots cache (`robots_cache`, 24 h), its own request through the same guarded fetch
 *   adapters the five registered adapters on ONE breaker, policy, sleep and timeout
 *   policy   ONE `SchedulePolicy` for the claim, the classifier and the commit
 *
 * The pool must be a DIRECT connection to Postgres (not a transaction-mode pooler): the scoped sweep holds a session advisory lock on a checked-out connection.
 */
import type { FetchLike } from '../core/adapter.ts';
import { createHostBreaker } from '../etiquette/breaker.ts';
import { createHostPermits, type Sleep } from '../etiquette/limiter.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../etiquette/policy.ts';
import { createPgPermitStore, type PgPoolLike } from '../etiquette/pgPermitStore.ts';
import { realTimers } from '../etiquette/realTimers.ts';
import { createPgRobotsCacheStore } from '../etiquette/robots/pgRobotsCacheStore.ts';
import { createRobotsFetcher } from '../etiquette/robots/fetchRobots.ts';
import { createRobotsGate } from '../etiquette/robots/gate.ts';
import type { ClaimPolicy } from '../claim/policy.ts';
import type { ClaimClock } from '../claim/types.ts';
import type { PlaceIndex } from '../fields/places/index.ts';
import { rulesMapper, type Mapper } from '../rollout/mapper.ts';
import { DEFAULT_SCHEDULE_POLICY, type SchedulePolicy } from '../scheduling/policy.ts';
import { guardedRobotsFetch, newDispatchGuard, recordingPermits } from './deadline.ts';
import { meteredFetch, newMeter } from './meter.ts';
import { REQUEST_BUDGET_MS } from './constants.ts';
import { createAdapterRegistry } from './registry.ts';
import type { RobotsObserver, RunnerDeps, RunnerOptions, RunnerPool } from './types.ts';

export interface Timers {
  readonly sleep: Sleep;
  readonly newRequestId: () => string;
  readonly timeoutSignal: (ms: number) => AbortSignal;
  readonly jitter: () => number;
}

export interface ProductionInput {
  readonly pool: PgPoolLike & RunnerPool;
  /** The network (the global `fetch` in production; a fake in a test). */
  readonly fetch: FetchLike;
  readonly places: PlaceIndex;
  readonly schedulePolicy?: SchedulePolicy;
  readonly etiquettePolicy?: Partial<EtiquettePolicy>;
  readonly claimPolicy?: ClaimPolicy;
  readonly mappers?: readonly Mapper[];
  readonly options?: Partial<RunnerOptions>;
  /** The process clock (default: the system clock). */
  readonly clock?: () => Date;
  /** The claim and fence clock (default: the database's own). */
  readonly dbClock?: ClaimClock;
  readonly timers?: Timers;
}

export const systemClock = (): Date => new Date();

export function createProductionDeps(input: ProductionInput): RunnerDeps {
  const clock = input.clock ?? systemClock;
  const timers: Timers = input.timers ?? realTimers;
  const schedulePolicy = input.schedulePolicy ?? DEFAULT_SCHEDULE_POLICY;
  const policy = makeEtiquettePolicy(input.etiquettePolicy);
  const guard = { breaker: createHostBreaker({ now: clock, policy }), policy, sleep: timers.sleep, timeoutSignal: timers.timeoutSignal, jitter: timers.jitter, fetchPolicy: schedulePolicy.fetch };
  const permits = createHostPermits({ store: createPgPermitStore(input.pool), now: clock, sleep: timers.sleep, newRequestId: timers.newRequestId, policy, jitter: timers.jitter });
  // The robots side is shared by every board, so what it costs (requests, bytes, every 429, the parks it makes) is counted run-wide, not per board (D15a-7).
  const robotsObserver: RobotsObserver = { meter: newMeter(), parks: [], guard: newDispatchGuard() };
  const requestBudgetMs = input.options?.requestBudgetMs ?? REQUEST_BUDGET_MS;
  const robots = createRobotsGate({
    store: createPgRobotsCacheStore(input.pool),
    fetchRobots: createRobotsFetcher({ fetch: guardedRobotsFetch(meteredFetch(input.fetch, robotsObserver.meter), robotsObserver.guard, { requestBudgetMs, timeoutSignal: timers.timeoutSignal }), permits: recordingPermits(permits, robotsObserver.parks, 'robots'), now: clock, guard }),
    now: clock,
    policy,
  });
  return {
    pool: input.pool,
    adapters: createAdapterRegistry(guard),
    fetch: input.fetch,
    permits,
    robots,
    places: input.places,
    mappers: input.mappers ?? [rulesMapper],
    schedulePolicy,
    ...(input.claimPolicy === undefined ? {} : { claimPolicy: input.claimPolicy }),
    clock,
    ...(input.dbClock === undefined ? {} : { dbClock: input.dbClock }),
    timeoutSignal: timers.timeoutSignal,
    robotsObserver,
    ...(input.options === undefined ? {} : { options: input.options }),
  };
}
