/**
 * Test support for the BambooHR adapter (D28b): a rig that builds the adapter on the REAL `guardedFetch`, with the fakes of `pipeline/core/fakes.ts` underneath (fake `fetch`, fake clock, fake or real permits,
 * fake or REAL robots, a manual timeout signal, a sleeper that never waits), and builders for list items and details in the real feed's shape (key names and values as captured on 2026-12-25; the generated ones are
 * SYNTHETIC, see `fixtures/README.md`). Nothing here touches the network, a file, a clock or randomness (the fixtures are read by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import type { FetchPolicy } from '../../../core/policy.ts';
import { fakeClock, fakeFetch, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { createHostPermits } from '../../../etiquette/limiter.ts';
import { createMemoryPermitStore, type MemoryPermitStore } from '../../../etiquette/memoryPermitStore.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { createMemoryRobotsCacheStore } from '../../../etiquette/robots/cacheStore.ts';
import { createRobotsGate } from '../../../etiquette/robots/gate.ts';
import { autoSleeper, sequentialIds, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { bamboohrDetailUrl, bamboohrListUrl, createBambooHrAdapter } from '../adapter.ts';
import { parseList } from '../parse.ts';
import { bamboohrHost } from '../tenants.ts';

export const SLUG = 'avolution';
export const HOST = bamboohrHost(SLUG);
export const LIST_URL = bamboohrListUrl(SLUG);
export const detailUrl = (id: string, slug = SLUG): string => bamboohrDetailUrl(slug, id);
export const ROBOTS_URL = `https://${HOST}/robots.txt`;
export const shareUrlOf = (id: string, slug = SLUG): string => `https://${bamboohrHost(slug)}/careers/${id}`;

/** What the captures of the list and the details carry (`fixtures/real-list.headers.txt`): the media type token alone, no charset. */
export const JSON_HEADERS = { 'content-type': 'application/json' } as const;
export const json = (value: unknown, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify(value), ...extra });
export const text = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body, ...extra });
export const status = (code: number, headers?: Record<string, string>, body?: string): FakeRoute => ({ status: code, ...(headers === undefined ? {} : { headers }), ...(body === undefined ? {} : { body }) });

/** The Cloudflare challenge of the shared D26d handling: 429, `cf-mitigated: challenge`, an HTML page (SYNTHETIC for this host: never seen on BambooHR). */
export const challenge429 = (body = '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body></body></html>'): FakeRoute =>
  ({ status: 429, headers: { 'content-type': 'text/html; charset=UTF-8', 'cf-mitigated': 'challenge', server: 'cloudflare' }, body });

/** The header lines of a captured `*.headers.txt` file as a record: the status line is skipped, a repeated name is joined with ", " (as a real `Headers` does). */
export function headersFrom(headerFile: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of headerFile.split(/\r?\n/).slice(1)) {
    const at = line.indexOf(':');
    if (at <= 0) continue;
    const name = line.slice(0, at).trim().toLowerCase();
    const value = line.slice(at + 1).trim();
    headers[name] = name in headers ? `${headers[name]}, ${value}` : value;
  }
  return headers;
}

/** A route made of a captured body and its captured headers file. */
export const captured = (code: number, headerFile: string, body: string): FakeRoute => ({ status: code, headers: headersFrom(headerFile), body });

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  const slug = overrides.slug ?? SLUG;
  return { id: 1, ats: 'bamboohr', host: bamboohrHost(slug), slug, lastJobCount: null, consecutiveFailures: 0, ...overrides };
}

export interface RigOptions {
  readonly routes?: Readonly<Record<string, FakeRoute | readonly FakeRoute[]>>;
  readonly fetch?: FetchLike;
  readonly known?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  readonly robots?: RobotsGate;
  /** Build the REAL robots gate over this robots.txt text (the same every time). Overrides `robots`. */
  readonly robotsText?: string;
  readonly board?: Partial<BoardRef>;
  readonly policy?: Partial<EtiquettePolicy>;
  readonly fetchPolicy?: FetchPolicy;
  readonly autoTimeout?: readonly number[];
  /** Use the REAL limiter over a memory permit store (so the 2 s gap is enforced, with the injected clock) instead of the recording fake. */
  readonly realPermits?: boolean;
  /** The clock's start (`ctx.now()`). Default 2026-12-25T10:00:00Z (the day of the capture). The adapter reads no clock itself. */
  readonly now?: Date | string;
  /** The time the run has left (D15b), in ms, read when the adapter asks: a function of the fake clock. Absent: the context carries none. */
  readonly timeLeftMs?: (clock: FakeClock) => number;
}

export interface Rig {
  readonly adapter: ReturnType<typeof createBambooHrAdapter>;
  readonly board: BoardRef;
  readonly ctx: FetchContext;
  readonly clock: FakeClock;
  readonly fetcher: ReturnType<typeof fakeFetch>;
  readonly permits: FakePermits;
  readonly store: MemoryPermitStore;
  /** The injected clock (ms since epoch) when each request STARTED, in order. */
  readonly starts: number[];
  /** How many times the robots.txt of the tenant was requested (real gate only). */
  readonly robotsFetches: () => number;
  /** What a poll would do: fetch the board, stamp it, classify it with the real classifier. */
  poll(): Promise<{ readonly result: FetchResult; readonly observation: FetchObservation; readonly classification: FetchClassification }>;
}

export function rig(options: RigOptions = {}): Rig {
  const clock = fakeClock(options.now ?? '2026-12-25T10:00:00.000Z');
  const policy = makeEtiquettePolicy(options.policy);
  const store = createMemoryPermitStore();
  const fetcher = fakeFetch(options.routes ?? {});
  const starts: number[] = [];
  const timed: FetchLike = async (input, init) => {
    starts.push(clock.now().getTime());
    return fetcher(input, init);
  };
  const recording = fakePermits();
  const sleeper = autoSleeper(clock);
  const permits = options.realPermits === true ? createHostPermits({ store, now: clock.now, sleep: sleeper, newRequestId: sequentialIds('b'), policy }) : recording;
  const timeouts = timeoutControl(options.autoTimeout ? [...options.autoTimeout] : []);
  const board = boardRef(options.board);
  let robotsFetchCount = 0;
  let robots: RobotsGate = options.robots ?? fakeRobots();
  if (options.robotsText !== undefined) {
    const body = options.robotsText;
    robots = createRobotsGate({
      store: createMemoryRobotsCacheStore(),
      fetchRobots: async () => {
        robotsFetchCount += 1;
        return { kind: 'response', status: 200, body, truncated: false };
      },
      now: clock.now,
      policy,
    });
  }
  const ctx: FetchContext = {
    pollId: '00000000-0000-4000-8000-0000000d28b1',
    fetch: options.fetch ?? timed,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots,
    ...(options.timeLeftMs === undefined ? {} : { timeLeftMs: () => (options.timeLeftMs as (clock: FakeClock) => number)(clock) }),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createBambooHrAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: sleeper, timeoutSignal: timeouts.timeoutSignal, ...(options.fetchPolicy === undefined ? {} : { fetchPolicy: options.fetchPolicy }) });
  return {
    adapter,
    board,
    ctx,
    clock,
    fetcher,
    permits: recording,
    store,
    starts,
    robotsFetches: () => robotsFetchCount,
    async poll() {
      const result = await adapter.fetchBoard(board, ctx);
      const observation = observe(ctx, result);
      return { result, observation, classification: classifyFetch(observation, board) };
    },
  };
}

// ---------------------------------------------------------------------------------------
// Records in the real feed's shape (SYNTHETIC values, the real field names and types)
// ---------------------------------------------------------------------------------------

/** The id of the n-th generated posting: a small integer written as a string, like the real ones (`56`, `59`). */
export const idOf = (n: number): string => String(100 + n);

/** A list item in the shape of the real one: a posting in Berlin (the place only in `location`), `Full Time`, `isRemote` null. */
export function listItem(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: idOf(n),
    jobOpeningName: `Role ${n}`,
    departmentId: '18651',
    departmentLabel: 'Product',
    employmentStatusLabel: 'Full Time',
    employmentType: null,
    location: { city: 'Berlin', state: 'Berlin' },
    atsLocation: { country: null, state: null, province: null, city: null },
    isRemote: null,
    locationType: '2',
    ...overrides,
  };
}

/** The list body: `meta.totalCount` (the number of items unless a test says otherwise) and `result`. */
export const listOf = (items: readonly Record<string, unknown>[], total: number = items.length): Record<string, unknown> => ({ meta: { totalCount: total }, result: items });

/** A detail in the shape of the real one for the posting of `item`. `opening` changes keys of `result.jobOpening`; `result` changes keys of `result` (a `formFields` canary, for instance). */
export function detailOf(item: Record<string, unknown>, opening: Record<string, unknown> = {}, result: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    meta: {},
    result: {
      jobOpening: {
        jobOpeningShareUrl: shareUrlOf(String(item.id)),
        jobOpeningName: item.jobOpeningName,
        jobOpeningStatus: 'Open',
        jobCategoryId: null,
        departmentId: item.departmentId,
        departmentLabel: item.departmentLabel,
        employmentStatusLabel: item.employmentStatusLabel,
        employmentType: null,
        location: { city: 'Berlin', state: 'Berlin', postalCode: '10115', addressCountry: 'Germany' },
        atsLocation: { country: null, countryId: null, state: null, city: null },
        description: `<p>We are hiring ${String(item.jobOpeningName)}.</p>`,
        compensation: null,
        datePosted: '2026-12-01',
        minimumExperience: 'Experienced',
        locationType: item.locationType,
        seekPromoted: false,
        aiProcessingDisclosureEnabled: false,
        ...opening,
      },
      formFields: {},
      ...result,
    },
  };
}

/** The stored revisions a board would hold after one healthy run over `items` (id to list stamp): what `FetchContext.known` carries on the next one. */
export function stampsOf(items: readonly Record<string, unknown>[]): Record<string, string> {
  const parsed = parseList(JSON.stringify(listOf(items)));
  if (parsed.kind !== 'ok') throw new Error(`the items are not a valid list: ${parsed.message}`);
  return Object.fromEntries(parsed.value.items.map((item) => [item.id, item.revision]));
}

export interface GeneratedBoard {
  readonly routes: Record<string, FakeRoute>;
  readonly items: Record<string, unknown>[];
  /** The list answer alone, to swap after a change. */
  readonly list: () => FakeRoute;
}

/** Routes for a board of `count` generated postings: the list and every detail. */
export function generatedBoard(count: number, openingChange: (item: Record<string, unknown>, n: number) => Record<string, unknown> = () => ({}), itemChange: Record<string, unknown> = {}): GeneratedBoard {
  const items = Array.from({ length: count }, (_, i) => listItem(i + 1, itemChange));
  const routes: Record<string, FakeRoute> = { [LIST_URL]: json(listOf(items)) };
  items.forEach((item, i) => {
    routes[detailUrl(String(item.id))] = json(detailOf(item, openingChange(item, i + 1)));
  });
  return { routes, items, list: () => json(listOf(items)) };
}
