/**
 * Test support for the Recruitee adapter (D8c): a rig that builds the adapter on the REAL `guardedFetch`,
 * with the fakes of `pipeline/core/fakes.ts` underneath (fake `fetch`, fake clock, fake permits and
 * robots, a manual timeout signal, a sleeper that never waits), and builders for offers in the real
 * feed's shape. Nothing here touches the network, a file, a clock or randomness (the fixtures are read
 * by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import { fakeClock, fakeFetch, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { autoSleeper, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { createRecruiteeAdapter, recruiteeHost } from '../adapter.ts';

export const SLUG = 'aaff';
export const HOST = recruiteeHost(SLUG);
export const boardUrl = (slug: string = SLUG): string => `https://${recruiteeHost(slug)}/api/offers/`;
export const BOARD_URL = boardUrl();

export const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;
export const json = (value: unknown, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify(value), ...extra });
export const text = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body, ...extra });

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  const slug = overrides.slug ?? SLUG;
  return { id: 1, ats: 'recruitee', host: recruiteeHost(slug), slug, lastJobCount: null, consecutiveFailures: 0, ...overrides };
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
  /** The clock's start (`ctx.now()`): the instant `close_at` is read against. Default 2026-12-22T10:00:00Z. */
  readonly now?: Date | string;
}

export interface Rig {
  readonly adapter: ReturnType<typeof createRecruiteeAdapter>;
  readonly board: BoardRef;
  readonly ctx: FetchContext;
  readonly clock: FakeClock;
  readonly fetcher: ReturnType<typeof fakeFetch>;
  readonly permits: FakePermits;
  /** What a poll would do: fetch the board, stamp it, classify it with the real classifier. */
  poll(): Promise<{ readonly result: FetchResult; readonly observation: FetchObservation; readonly classification: FetchClassification }>;
}

export function rig(options: RigOptions = {}): Rig {
  const clock = fakeClock(options.now);
  const policy = makeEtiquettePolicy(options.policy);
  const fetcher = fakeFetch(options.routes ?? {});
  const permits = fakePermits();
  const timeouts = timeoutControl(options.autoTimeout ? [...options.autoTimeout] : []);
  const board = boardRef(options.board);
  const ctx: FetchContext = {
    pollId: '00000000-0000-4000-8000-0000000000d8',
    fetch: options.fetch ?? fetcher,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots: options.robots ?? fakeRobots(),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createRecruiteeAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: autoSleeper(clock), timeoutSignal: timeouts.timeoutSignal });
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
// Offers in the real feed's shape (field names and types as captured on 2026-12-22)
// ---------------------------------------------------------------------------------------

/** The numeric id of the n-th generated offer (the real ids are 7 digits, `2885896`). */
export const idOf = (n: number): number => 2_000_000 + n;

/** An offer: the real fields of one element of `offers` that the adapter reads, plus a few it ignores. */
export function recruiteeOffer(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const id = idOf(n);
  return {
    id,
    guid: `g${String(n).padStart(4, '0')}`,
    slug: `role-${n}`,
    title: `Role ${n}`,
    status: 'published',
    careers_url: `https://${HOST}/o/role-${n}`,
    careers_apply_url: `https://${HOST}/o/role-${n}/c/new`,
    description: '<p>We are hiring.</p>',
    requirements: null,
    department: 'Accountancy',
    tags: ['aaff'],
    company_name: 'aaff B.V.',
    employment_type_code: 'fulltime_permanent',
    experience_code: 'mid_level',
    education_code: 'bachelor_degree',
    category_code: 'accountancy',
    remote: false,
    hybrid: true,
    on_site: false,
    location: 'Eindhoven, Noord-Brabant, Nederland',
    city: 'Eindhoven',
    country: 'Nederland',
    country_code: 'NL',
    state_name: 'Noord-Brabant',
    locations: [{ id: 199_858, name: 'Eindhoven', city: 'Eindhoven', country: 'Nederland', country_code: 'NL', state: 'Noord-Brabant' }],
    salary: { min: '2655', max: '4140', period: 'month', currency: 'EUR' },
    min_hours: 32,
    max_hours: 40,
    created_at: '2026-12-10 12:27:39 UTC',
    updated_at: '2026-12-17 14:41:04 UTC',
    published_at: '2026-12-10 12:31:34 UTC',
    close_at: null,
    ...overrides,
  };
}

/** The feed's object around a list of offers. */
export const boardOf = (offers: readonly Record<string, unknown>[]): { offers: readonly Record<string, unknown>[] } => ({ offers });

/** A board of `count` generated offers. */
export const offersOf = (count: number, overrides: (n: number) => Record<string, unknown> = () => ({})): Record<string, unknown>[] =>
  Array.from({ length: count }, (_, i) => recruiteeOffer(i + 1, overrides(i + 1)));
