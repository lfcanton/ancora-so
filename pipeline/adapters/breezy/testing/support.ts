/**
 * Test support for the Breezy HR adapter (D28c): a rig that builds the adapter on the REAL `guardedFetch`, with the fakes of `pipeline/core/fakes.ts` underneath (fake
 * `fetch`, fake clock, fake or real permits, fake or REAL robots, a manual timeout signal, a sleeper that never waits), and builders for lists in the real feed's
 * shape (key names and values as captured on 2026-12-26; the generated ones are SYNTHETIC, see `fixtures/README.md`). Nothing here touches the network, a file, a
 * clock or randomness (the fixtures are read by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import type { FetchPolicy } from '../../../core/policy.ts';
import { fakeClock, fakeFetch, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { createHostPermits } from '../../../etiquette/limiter.ts';
import { createMemoryPermitStore, type MemoryPermitStore } from '../../../etiquette/memoryPermitStore.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { createMemoryRobotsCacheStore } from '../../../etiquette/robots/cacheStore.ts';
import { createRobotsGate } from '../../../etiquette/robots/gate.ts';
import { autoSleeper, sequentialIds, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { breezyFeedUrl, createBreezyAdapter } from '../adapter.ts';
import { breezyHost } from '../tenants.ts';

export const SLUG = 'mapon';
export const HOST = breezyHost(SLUG);
export const FEED_URL = breezyFeedUrl(SLUG);
export const ROBOTS_URL = `https://${HOST}/robots.txt`;

/** What the capture of the list carries (`fixtures/real-list.headers.txt`). */
export const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;
export const json = (value: unknown, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify(value), ...extra });
export const text = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body, ...extra });
export const status = (code: number, headers?: Record<string, string>, body?: string): FakeRoute => ({ status: code, ...(headers === undefined ? {} : { headers }), ...(body === undefined ? {} : { body }) });

/** A `fetch` that answers 200 with these exact BYTES (a fake route holds text only): for bodies that are not valid UTF-8. */
export const bytesFetch = (bytes: Uint8Array, headers: Record<string, string> = JSON_HEADERS): FetchLike => async () => new Response(bytes as BodyInit, { status: 200, headers });

/** The Cloudflare-style challenge of the shared D26d handling: 429, `cf-mitigated: challenge`, an HTML page (SYNTHETIC for this host: never seen on Breezy). */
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
  return { id: 1, ats: 'breezy', host: breezyHost(slug), slug, lastJobCount: null, consecutiveFailures: 0, ...overrides };
}

export interface RigOptions {
  readonly routes?: Readonly<Record<string, FakeRoute | readonly FakeRoute[]>>;
  readonly fetch?: FetchLike;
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
  /** The clock's start (`ctx.now()`). Default 2026-12-26T10:00:00Z (the day of the capture). The adapter reads no clock itself. */
  readonly now?: Date | string;
  /** The time the run has left (D15b), in ms, read when the adapter asks: a function of the fake clock. Absent: the context carries none. */
  readonly timeLeftMs?: (clock: FakeClock) => number;
}

export interface Rig {
  readonly adapter: ReturnType<typeof createBreezyAdapter>;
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
  const clock = fakeClock(options.now ?? '2026-12-26T10:00:00.000Z');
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
    pollId: '00000000-0000-4000-8000-0000000d28c1',
    fetch: options.fetch ?? timed,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots,
    ...(options.timeLeftMs === undefined ? {} : { timeLeftMs: () => (options.timeLeftMs as (clock: FakeClock) => number)(clock) }),
  };
  const adapter = createBreezyAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: sleeper, timeoutSignal: timeouts.timeoutSignal, ...(options.fetchPolicy === undefined ? {} : { fetchPolicy: options.fetchPolicy }) });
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

/** The id of the n-th generated posting: 12 hex characters, like the real ones (`11ae0295dd26`). */
export const idOf = (n: number): string => (0x400000000000 + n).toString(16);
const locationIdOf = (n: number): string => (0x500000000000 + n).toString(16);
export const urlOf = (n: number, host: string = HOST): string => `https://${host}/p/${idOf(n)}-role-${n}`;
export const STREET_CANARY = 'CANARY-STREET-ADDRESS-9c1e';

/** A location object in the real feed's shape (the `streetAddress` carries a canary that must never reach any output). */
export function locationOf(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const city = Object.hasOwn(overrides, 'city') ? overrides.city : 'Rīga';
  const country = Object.hasOwn(overrides, 'country') ? overrides.country : { name: 'Latvia', id: 'LV' };
  return {
    id: locationIdOf(n),
    country,
    city,
    primary: true,
    is_remote: false,
    ...(Object.hasOwn(overrides, 'streetAddress') ? { streetAddress: overrides.streetAddress } : { streetAddress: { location: 'Other', isOther: true, custom: STREET_CANARY } }),
    name: `${city ?? 'Remote'}, LV`,
    ...overrides,
  };
}

export interface PostingSpec {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly url?: unknown;
  readonly published_date?: unknown;
  readonly type?: unknown;
  readonly location?: unknown;
  readonly locations?: unknown;
  readonly department?: unknown;
  readonly salary?: unknown;
  readonly company?: unknown;
  readonly extra?: Readonly<Record<string, unknown>>;
  readonly omit?: readonly string[];
}

const pick = (value: unknown, fallback: unknown): unknown => (value === undefined ? fallback : value);

/** One posting object in the real list's key order and shape. */
export function postingOf(n: number, spec: PostingSpec = {}): Record<string, unknown> {
  const id = pick(spec.id, idOf(n));
  const location = pick(spec.location, locationOf(n));
  const full: Record<string, unknown> = {
    id,
    friendly_id: `${String(id)}-role-${n}`,
    name: pick(spec.name, `Role ${n}`),
    url: pick(spec.url, urlOf(n)),
    published_date: pick(spec.published_date, '2026-12-20T12:00:00.000Z'),
    type: pick(spec.type, { id: 'fullTime', name: 'Full-Time' }),
    location,
    department: pick(spec.department, ''),
    salary: pick(spec.salary, '€2,000 / month'),
    company: pick(spec.company, { name: 'Mapon', logo_url: null, friendly_id: 'mapon', isMultipleLocationsEnabled: true }),
    locations: pick(spec.locations, [location]),
  };
  for (const [key, value] of Object.entries(spec.extra ?? {})) full[key] = value;
  for (const key of spec.omit ?? []) delete full[key];
  return full;
}

/** A list of `count` generated postings numbered from `from`. */
export const postingsOf = (count: number, from = 1, spec: (n: number) => PostingSpec = () => ({})): Record<string, unknown>[] => Array.from({ length: count }, (_, i) => postingOf(from + i, spec(from + i)));
/** A list body of `count` generated postings numbered from `from` (the bare JSON array the feed answers). */
export const boardOf = (count: number, from = 1, spec: (n: number) => PostingSpec = () => ({})): string => JSON.stringify(postingsOf(count, from, spec));

export const EMPTY_FEED: FakeRoute = json([]);
