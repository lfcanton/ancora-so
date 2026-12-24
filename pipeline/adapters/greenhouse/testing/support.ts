/**
 * Test support for the Greenhouse adapter (D7b): a rig that builds the adapter on the REAL
 * `guardedFetch`, with the fakes of `pipeline/core/fakes.ts` underneath (fake `fetch`, fake clock,
 * fake permits and robots, a manual timeout signal, a sleeper that never waits), and builders for
 * records in the real feed's shape. Nothing here touches the network, a file, a clock or randomness
 * (the fixtures are read by the test files themselves). Test support only: production code never
 * imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import { fakeClock, fakeFetch, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { autoSleeper, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { createGreenhouseAdapter, GREENHOUSE_HOST } from '../adapter.ts';

export const SLUG = 'figma';
export const BASE = `https://${GREENHOUSE_HOST}/v1/boards/${SLUG}`;
export const INDEX_URL = `${BASE}/jobs`;
export const detailUrl = (id: number | string, slug = SLUG): string => `https://${GREENHOUSE_HOST}/v1/boards/${slug}/jobs/${id}`;

export const JSON_HEADERS = { 'content-type': 'application/json' } as const;
export const json = (value: unknown, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify(value), ...extra });
export const text = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body, ...extra });

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  return { id: 1, ats: 'greenhouse', host: GREENHOUSE_HOST, slug: SLUG, lastJobCount: null, consecutiveFailures: 0, ...overrides };
}

export interface RigOptions {
  readonly routes?: Readonly<Record<string, FakeRoute | readonly FakeRoute[]>>;
  readonly fetch?: FetchLike;
  readonly known?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  readonly robots?: RobotsGate;
  readonly board?: Partial<BoardRef>;
  readonly policy?: Partial<EtiquettePolicy>;
  readonly autoTimeout?: readonly number[];
  /** The time the run has left (D15b), in ms, read when the adapter asks: a function of the fake clock. Absent: the context carries none. */
  readonly timeLeftMs?: (clock: FakeClock) => number;
}

export interface Rig {
  readonly adapter: ReturnType<typeof createGreenhouseAdapter>;
  readonly board: BoardRef;
  readonly ctx: FetchContext;
  readonly clock: FakeClock;
  readonly fetcher: ReturnType<typeof fakeFetch>;
  readonly permits: FakePermits;
  /** What a poll would do: fetch the board, stamp it, classify it with the real classifier. */
  poll(): Promise<{ readonly result: FetchResult; readonly observation: FetchObservation; readonly classification: FetchClassification }>;
}

export function rig(options: RigOptions = {}): Rig {
  const clock = fakeClock();
  const policy = makeEtiquettePolicy(options.policy);
  const fetcher = fakeFetch(options.routes ?? {});
  const permits = fakePermits();
  const timeouts = timeoutControl(options.autoTimeout ? [...options.autoTimeout] : []);
  const board = boardRef(options.board);
  const ctx: FetchContext = {
    pollId: '00000000-0000-4000-8000-0000000000d7',
    fetch: options.fetch ?? fetcher,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots: options.robots ?? fakeRobots(),
    ...(options.timeLeftMs === undefined ? {} : { timeLeftMs: () => (options.timeLeftMs as (clock: FakeClock) => number)(clock) }),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createGreenhouseAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: autoSleeper(clock), timeoutSignal: timeouts.timeoutSignal });
  return {
    adapter,
    board,
    ctx,
    clock,
    fetcher,
    permits,
    async poll() {
      const result = await adapter.fetchBoard(board, ctx);
      const observation = observe(ctx, result);
      return { result, observation, classification: classifyFetch(observation, board) };
    },
  };
}

// ---------------------------------------------------------------------------------------
// Records in the real feed's shape (field names and types as captured on 2026-12-22)
// ---------------------------------------------------------------------------------------

export const STAMP = '2026-11-01T10:00:00-04:00';
export const PUBLISHED = '2026-10-01T09:30:00-04:00';

/** An index entry: the real fields of a job in `GET .../jobs`, with no description. */
export function indexJob(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const id = 7_000_000_000 + n;
  return {
    absolute_url: `https://boards.greenhouse.io/${SLUG}/jobs/${id}?gh_jid=${id}`,
    data_compliance: [{ type: 'gdpr', requires_consent: false, requires_processing_consent: false, requires_retention_consent: false, retention_period: null, demographic_data_consent_applies: false }],
    internal_job_id: 5_000_000_000 + n,
    location: { name: 'Berlin, Germany' },
    metadata: null,
    id,
    updated_at: STAMP,
    requisition_id: String(2000 + n),
    title: `Role ${n}`,
    company_name: 'Acme',
    first_published: PUBLISHED,
    language: 'en',
    application_deadline: null,
    ...overrides,
  };
}

export const indexOf = (jobs: readonly Record<string, unknown>[], total: number = jobs.length) => ({ jobs, meta: { total } });

/** A detail: the index entry plus the fields only the detail has. `content` is entity-escaped HTML, like the feed's. */
export function detailJob(job: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...job,
    content: '&lt;p&gt;We are hiring.&lt;/p&gt;',
    departments: [{ id: 1, name: 'Marketing', child_ids: [], parent_id: null }],
    offices: [],
    ai_disclaimer: null,
    include_ai_disclaimer: null,
    ai_opt_out_request_url: null,
    ...extra,
  };
}

/** Routes for a board of `count` generated jobs: the index and every detail. */
export function generatedBoard(count: number, detailOverrides: (job: Record<string, unknown>, n: number) => Record<string, unknown> = () => ({})): { routes: Record<string, FakeRoute>; jobs: Record<string, unknown>[] } {
  const jobs = Array.from({ length: count }, (_, i) => indexJob(i + 1));
  const routes: Record<string, FakeRoute> = { [INDEX_URL]: json(indexOf(jobs)) };
  jobs.forEach((job, i) => {
    routes[detailUrl(job.id as number)] = json(detailJob(job, detailOverrides(job, i + 1)));
  });
  return { routes, jobs };
}
