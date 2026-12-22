/**
 * Test support for the Lever adapter (D8a): a rig that builds the adapter on the REAL `guardedFetch`,
 * with the fakes of `pipeline/core/fakes.ts` underneath (fake `fetch`, fake clock, fake permits and
 * robots, a manual timeout signal, a sleeper that never waits), and builders for postings in the real
 * feed's shape. Nothing here touches the network, a file, a clock or randomness (the fixtures are read
 * by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import { fakeClock, fakeFetch, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { autoSleeper, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { createLeverAdapter, LEVER_EU_HOST, LEVER_HOST } from '../adapter.ts';

export const SLUG = 'palantir';
export const boardUrl = (host: string = LEVER_HOST, slug: string = SLUG): string => `https://${host}/v0/postings/${slug}?mode=json`;
export const BOARD_URL = boardUrl();
export const EU_BOARD_URL = boardUrl(LEVER_EU_HOST);

export const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;
export const json = (value: unknown, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify(value), ...extra });
export const text = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body, ...extra });

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  return { id: 1, ats: 'lever', host: LEVER_HOST, slug: SLUG, lastJobCount: null, consecutiveFailures: 0, ...overrides };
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
  readonly adapter: ReturnType<typeof createLeverAdapter>;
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
    pollId: '00000000-0000-4000-8000-0000000000d8',
    fetch: options.fetch ?? fetcher,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots: options.robots ?? fakeRobots(),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createLeverAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: autoSleeper(clock), timeoutSignal: timeouts.timeoutSignal });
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
// Postings in the real feed's shape (field names and types as captured on 2026-12-22)
// ---------------------------------------------------------------------------------------

/** 2026-08-11T... as the feed's `createdAt` (ms since the epoch). */
export const CREATED_AT = 1_786_469_891_368;

/** The id of the n-th generated posting (a uuid-shaped string). */
export const idOf = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A posting: the real fields of one element of `GET /v0/postings/{slug}?mode=json`. */
export function leverPosting(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const id = idOf(n);
  return {
    additional: '<div>Equal opportunity employer.</div>',
    additionalPlain: 'Equal opportunity employer.',
    applyUrl: `https://jobs.lever.co/${SLUG}/${id}/apply`,
    categories: { commitment: 'Full-time', location: 'Berlin, Germany', team: 'Brand', allLocations: ['Berlin, Germany'] },
    country: 'DE',
    createdAt: CREATED_AT + n,
    description: '<div>We are hiring.</div>',
    descriptionBody: '<div>We are hiring.</div>',
    descriptionBodyPlain: 'We are hiring.',
    descriptionPlain: 'We are hiring.',
    hostedUrl: `https://jobs.lever.co/${SLUG}/${id}`,
    id,
    lists: [{ text: 'What you will do', content: '<li>Ship the thing</li>' }],
    opening: '',
    openingPlain: '',
    text: `Role ${n}`,
    workplaceType: 'hybrid',
    ...overrides,
  };
}

/** A board of `count` generated postings, as the feed's bare array. */
export const boardOf = (count: number, overrides: (n: number) => Record<string, unknown> = () => ({})): Record<string, unknown>[] =>
  Array.from({ length: count }, (_, i) => leverPosting(i + 1, overrides(i + 1)));
