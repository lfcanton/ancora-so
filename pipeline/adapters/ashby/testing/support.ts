/**
 * Test support for the Ashby adapter (D8b): a rig that builds the adapter on the REAL `guardedFetch`,
 * with the fakes of `pipeline/core/fakes.ts` underneath (fake `fetch`, fake clock, fake permits and
 * robots, a manual timeout signal, a sleeper that never waits), and builders for jobs in the real
 * feed's shape. Nothing here touches the network, a file, a clock or randomness (the fixtures are read
 * by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import { fakeClock, fakeFetch, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { autoSleeper, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { ASHBY_HOST, createAshbyAdapter } from '../adapter.ts';

export const SLUG = 'ramp';
export const boardUrl = (slug: string = SLUG): string => `https://${ASHBY_HOST}/posting-api/job-board/${slug}?includeCompensation=true`;
export const BOARD_URL = boardUrl();

export const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;
export const json = (value: unknown, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify(value), ...extra });
export const text = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body, ...extra });

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  return { id: 1, ats: 'ashby', host: ASHBY_HOST, slug: SLUG, lastJobCount: null, consecutiveFailures: 0, ...overrides };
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
}

export interface Rig {
  readonly adapter: ReturnType<typeof createAshbyAdapter>;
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
    pollId: '00000000-0000-4000-8000-0000000000d9',
    fetch: options.fetch ?? fetcher,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots: options.robots ?? fakeRobots(),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createAshbyAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: autoSleeper(clock), timeoutSignal: timeouts.timeoutSignal });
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
// Jobs in the real feed's shape (field names and types as captured on 2026-12-22)
// ---------------------------------------------------------------------------------------

/** The id of the n-th generated job (a uuid-shaped string). */
export const idOf = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A job: the real fields of one element of `jobs`. */
export function ashbyJob(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const id = idOf(n);
  return {
    id,
    title: `Role ${n}`,
    department: 'Marketing',
    team: 'Brand',
    employmentType: 'FullTime',
    location: 'Berlin, Germany',
    shouldDisplayCompensationOnJobPostings: true,
    secondaryLocations: [],
    publishedAt: '2026-12-19T06:47:34.720+00:00',
    isListed: true,
    isRemote: false,
    workplaceType: 'OnSite',
    address: { postalAddress: { addressCountry: 'Germany', addressLocality: 'Berlin' } },
    jobUrl: `https://jobs.ashbyhq.com/${SLUG}/${id}`,
    applyUrl: `https://jobs.ashbyhq.com/${SLUG}/${id}/application`,
    descriptionHtml: '<p>We are hiring.</p>',
    descriptionPlain: 'We are hiring.',
    ...overrides,
  };
}

/** The feed's object around a list of jobs. */
export const boardOf = (jobs: readonly Record<string, unknown>[]): { jobs: readonly Record<string, unknown>[]; apiVersion: string } => ({ jobs, apiVersion: '1' });

/** A board of `count` generated jobs. */
export const jobsOf = (count: number, overrides: (n: number) => Record<string, unknown> = () => ({})): Record<string, unknown>[] =>
  Array.from({ length: count }, (_, i) => ashbyJob(i + 1, overrides(i + 1)));
