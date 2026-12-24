/**
 * Test support for the Workday adapter (D26d): a rig that builds the adapter on the REAL `guardedFetch`, with the fakes of
 * `pipeline/core/fakes.ts` underneath (a fake `fetch` that routes the list POSTs by OFFSET and the detail GETs by URL, a fake clock, fake
 * or real permits, fake or REAL robots, a manual timeout signal, a sleeper that never waits), and builders for list entries and details in the
 * shape of research §2.1c (all SYNTHETIC: see `fixtures/README.md`). Nothing here touches the network, a file, a clock or randomness
 * (the fixtures are read by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import type { FetchPolicy } from '../../../core/policy.ts';
import { abortError, fakeClock, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { createHostPermits } from '../../../etiquette/limiter.ts';
import { createMemoryPermitStore, type MemoryPermitStore } from '../../../etiquette/memoryPermitStore.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { createMemoryRobotsCacheStore } from '../../../etiquette/robots/cacheStore.ts';
import { createRobotsGate } from '../../../etiquette/robots/gate.ts';
import { autoSleeper, sequentialIds, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { createWorkdayAdapter } from '../adapter.ts';

export const HOST = 'philips.wd3.myworkdayjobs.com';
export const TENANT = 'philips';
export const SITE = 'jobs-and-careers';
export const BASE = `https://${HOST}/wday/cxs/${TENANT}/${SITE}`;
export const LIST_URL = `${BASE}/jobs`;
export const SITE_URL = `https://${HOST}/${SITE}/`;
export const detailUrl = (externalPath: string): string => `${BASE}${externalPath}`;
export const ROBOTS_URL = `https://${HOST}/robots.txt`;

export const JSON_HEADERS = { 'content-type': 'application/json' } as const;
export const json = (value: unknown, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify(value), ...extra });
export const text = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body, ...extra });
export const status = (code: number, headers?: Record<string, string>, body?: string): FakeRoute => ({ status: code, ...(headers === undefined ? {} : { headers }), ...(body === undefined ? {} : { body }) });
/** The Cloudflare challenge the research saw: 429, `cf-mitigated: challenge`, an HTML page. */
export const challenge429 = (body = '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body></body></html>'): FakeRoute =>
  ({ status: 429, headers: { 'content-type': 'text/html; charset=UTF-8', 'cf-mitigated': 'challenge', server: 'cloudflare' }, body });

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  return { id: 1, ats: 'workday', host: HOST, slug: SITE, lastJobCount: null, consecutiveFailures: 0, ...overrides };
}

/** One recorded request. `offset` is read from a list POST's JSON body. */
export interface Call {
  readonly method: string;
  readonly url: string;
  readonly body: string | null;
  readonly offset: number | null;
  /** The injected clock when the request STARTED (ms since epoch). */
  readonly at: number;
  readonly headers: Headers;
}

/** The list answers: a function of the offset and the walk (1 for the first pass over the list, 2 for the re-run), or one route per request in order (the last repeats). */
export type ListAnswer = (offset: number, walk: number, requestNumber: number) => FakeRoute;
export interface FakeWorkday {
  readonly fetch: FetchLike;
  readonly calls: Call[];
  /** The list POSTs only, in order. */
  lists(): Call[];
  /** The URLs of the detail GETs, in order. */
  details(): string[];
}

export interface FakeWorkdayOptions {
  readonly list?: ListAnswer | readonly FakeRoute[] | FakeRoute;
  readonly details?: Readonly<Record<string, FakeRoute | readonly FakeRoute[]>>;
  readonly other?: Readonly<Record<string, FakeRoute | readonly FakeRoute[]>>;
  readonly now: () => Date;
}

/** A `fetch` for one tenant: list POSTs answered by the `list` option, detail GETs by URL, anything else by `other` (a robots.txt, a stray path), else 404 text. */
export function fakeWorkday(options: FakeWorkdayOptions): FakeWorkday {
  const calls: Call[] = [];
  const used = new Map<string, number>();
  let listRequests = 0;
  const pick = (entry: FakeRoute | readonly FakeRoute[] | undefined, key: string): FakeRoute | undefined => {
    const n = used.get(key) ?? 0;
    used.set(key, n + 1);
    return Array.isArray(entry) ? (entry as readonly FakeRoute[])[Math.min(n, entry.length - 1)] : (entry as FakeRoute | undefined);
  };
  const impl: FetchLike = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : null;
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) throw signal.reason ?? abortError();
    let offset: number | null = null;
    if (body !== null) {
      try {
        const parsed: unknown = JSON.parse(body);
        offset = typeof parsed === 'object' && parsed !== null && typeof (parsed as { offset?: unknown }).offset === 'number' ? (parsed as { offset: number }).offset : null;
      } catch {
        offset = null;
      }
    }
    calls.push({ method, url, body, offset, at: options.now().getTime(), headers: new Headers(init?.headers) });

    let route: FakeRoute | undefined;
    if (method === 'POST' && url === LIST_URL) {
      const requestNumber = (listRequests += 1);
      const list = options.list;
      if (typeof list === 'function') {
        const walk = calls.filter((call) => call.method === 'POST' && call.url === LIST_URL && call.offset === 0).length; // the pass over the list this request belongs to
        route = list(offset ?? 0, walk, requestNumber);
      } else {
        route = pick(list as FakeRoute | readonly FakeRoute[] | undefined, 'list');
      }
    } else if (method === 'GET' && options.details !== undefined && url in options.details) {
      route = pick(options.details[url], url);
    } else if (options.other !== undefined && url in options.other) {
      route = pick(options.other[url], url);
    }
    if (route === undefined) return new Response('not found', { status: 404 });
    if (route.hang) {
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason ?? abortError()), { once: true });
      });
    }
    if (route.error) throw route.error;
    const code = route.status ?? 200;
    const noBody = code === 101 || code === 204 || code === 205 || code === 304;
    return new Response(noBody ? null : (route.body ?? ''), { status: code, headers: route.headers });
  };
  return Object.assign(impl, {
    fetch: impl,
    calls,
    lists: () => calls.filter((call) => call.method === 'POST' && call.url === LIST_URL),
    details: () => calls.filter((call) => call.method === 'GET' && call.url.startsWith(`${BASE}/job`)).map((call) => call.url),
  }) as unknown as FakeWorkday;
}

export interface RigOptions extends Omit<FakeWorkdayOptions, 'now'> {
  readonly fetch?: FetchLike;
  readonly known?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  readonly robots?: RobotsGate;
  /** Build the REAL robots gate over these robots.txt answers (the same text every time, or a function of the fetch count). Overrides `robots`. */
  readonly robotsText?: string | ((fetchNumber: number) => string | null);
  readonly board?: Partial<BoardRef>;
  readonly policy?: Partial<EtiquettePolicy>;
  readonly autoTimeout?: readonly number[];
  readonly pageSize?: number;
  /** The fetch policy of the adapter's deps (only `challengeHoldMs` is read by the adapter). */
  readonly fetchPolicy?: FetchPolicy;
  /** Use the REAL limiter over a memory permit store (so the 2 s gap is enforced, with the injected clock) instead of the recording fake. */
  readonly realPermits?: boolean;
  readonly now?: Date | string;
  /** The time the run has left (D15b), in ms, read when the adapter asks: a function of the fake clock. Absent: the context carries none. */
  readonly timeLeftMs?: (clock: FakeClock) => number;
}

export interface Rig {
  readonly adapter: ReturnType<typeof createWorkdayAdapter>;
  readonly board: BoardRef;
  readonly ctx: FetchContext;
  readonly clock: FakeClock;
  readonly fetcher: FakeWorkday;
  readonly permits: FakePermits;
  readonly store: MemoryPermitStore;
  /** How many times the robots.txt of the tenant was requested (real gate only). */
  readonly robotsFetches: () => number;
  /** What a poll would do: fetch the board, stamp it, classify it with the real classifier. */
  poll(): Promise<{ readonly result: FetchResult; readonly observation: FetchObservation; readonly classification: FetchClassification }>;
}

export function rig(options: RigOptions = {}): Rig {
  const clock = fakeClock(options.now);
  const policy = makeEtiquettePolicy(options.policy);
  const store = createMemoryPermitStore();
  const fetcher = fakeWorkday({ ...options, now: clock.now });
  const recording = fakePermits();
  const sleeper = autoSleeper(clock);
  const permits = options.realPermits === true ? createHostPermits({ store, now: clock.now, sleep: sleeper, newRequestId: sequentialIds('w'), policy }) : recording;
  const timeouts = timeoutControl(options.autoTimeout ? [...options.autoTimeout] : []);
  const board = boardRef(options.board);
  let robotsFetchCount = 0;
  let robots: RobotsGate = options.robots ?? fakeRobots();
  if (options.robotsText !== undefined) {
    const textOf = options.robotsText;
    robots = createRobotsGate({
      store: createMemoryRobotsCacheStore(),
      fetchRobots: async () => {
        robotsFetchCount += 1;
        const body = typeof textOf === 'function' ? textOf(robotsFetchCount) : textOf;
        return body === null ? { kind: 'response', status: 404, body: '', truncated: false } : { kind: 'response', status: 200, body, truncated: false };
      },
      now: clock.now,
      policy,
    });
  }
  const ctx: FetchContext = {
    pollId: '00000000-0000-4000-8000-0000000000d6',
    fetch: options.fetch ?? fetcher.fetch,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots,
    ...(options.timeLeftMs === undefined ? {} : { timeLeftMs: () => (options.timeLeftMs as (clock: FakeClock) => number)(clock) }),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createWorkdayAdapter(
    { breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: sleeper, timeoutSignal: timeouts.timeoutSignal, ...(options.fetchPolicy === undefined ? {} : { fetchPolicy: options.fetchPolicy }) },
    options.pageSize === undefined ? {} : { pageSize: options.pageSize },
  );
  return {
    adapter,
    board,
    ctx,
    clock,
    fetcher,
    permits: recording,
    store,
    robotsFetches: () => robotsFetchCount,
    async poll() {
      const result = await adapter.fetchBoard(board, ctx);
      const observation = observe(ctx, result);
      return { result, observation, classification: classifyFetch(observation, board) };
    },
  };
}

// ---------------------------------------------------------------------------------------
// Records in the shape of research §2.1c (SYNTHETIC)
// ---------------------------------------------------------------------------------------

/** The requisition id of the n-th synthetic posting. */
export const reqOf = (n: number): string => `R-${300000 + n}`;
export const pathOf = (n: number): string => `/job/Eindhoven-Netherlands/Role-${n}_${reqOf(n)}`;

/** A list entry. */
export function listItem(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { title: `Role ${n}`, externalPath: pathOf(n), locationsText: 'Eindhoven, Netherlands', postedOn: 'Posted Today', bulletFields: [reqOf(n)], ...overrides };
}

export const listPage = (items: readonly Record<string, unknown>[], total: number): Record<string, unknown> => ({ total, jobPostings: items, facets: [], userAuthenticated: false });

/** A detail in the shape of §2.1c for list entry `n`. */
export function detailOf(n: number, overrides: Record<string, unknown> = {}, info: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    jobPostingInfo: {
      id: `id-${n}`,
      title: `Role ${n}`,
      jobDescription: `<p>We are hiring role ${n}.</p>`,
      location: 'Eindhoven, Netherlands',
      postedOn: 'Posted Today',
      startDate: '2026-12-24',
      timeType: 'Full time',
      jobReqId: reqOf(n),
      jobPostingId: `${reqOf(n)}-1`,
      jobPostingSiteId: SITE,
      country: { descriptor: 'Netherlands', id: 'nl' },
      canApply: true,
      posted: true,
      includeResumeParsing: true,
      jobRequisitionLocation: { descriptor: 'Eindhoven, Netherlands', country: { descriptor: 'Netherlands', id: 'nl' } },
      externalUrl: `https://${HOST}/en-US/${SITE}${pathOf(n)}`,
      questionnaireId: 'q',
      ...info,
    },
    hiringOrganization: { name: 'Example Holding B.V.' },
    similarJobs: [],
    userAuthenticated: false,
    ...overrides,
  };
}

/** Routes for a tenant of `count` generated postings in pages of `pageSize` (default 20): the list answers and every detail. */
export function generatedTenant(count: number, pageSize = 20, detailInfo: (n: number) => Record<string, unknown> = () => ({})): { list: ListAnswer; details: Record<string, FakeRoute>; items: Record<string, unknown>[] } {
  const items = Array.from({ length: count }, (_, i) => listItem(i + 1));
  const list: ListAnswer = (offset) => json(listPage(items.slice(offset, offset + pageSize), count));
  const details: Record<string, FakeRoute> = {};
  items.forEach((item, i) => {
    details[detailUrl(item.externalPath as string)] = json(detailOf(i + 1, {}, detailInfo(i + 1)));
  });
  return { list, details, items };
}
