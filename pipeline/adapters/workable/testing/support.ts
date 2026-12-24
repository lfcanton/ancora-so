/**
 * Test support for the Workable adapter (D26a): a rig that builds the adapter on the REAL `guardedFetch`, with the fakes of `pipeline/core/fakes.ts` underneath (fake
 * `fetch`, fake clock, fake permits and robots, a manual timeout signal, a sleeper that never waits), and builders for list rows and details in the real feed's shape
 * (field names and types as captured on 2026-12-24; the generated ones are SYNTHETIC, see `fixtures/README.md`). Nothing here touches the network, a file, a clock or
 * randomness (the fixtures are read by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import { fakeClock, fakeFetch, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { autoSleeper, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { createWorkableAdapter, WORKABLE_HOST } from '../adapter.ts';
import { parseList } from '../parse.ts';

export const SLUG = 'airhelp';
export const LIST_URL = `https://${WORKABLE_HOST}/api/v1/widget/accounts/${SLUG}`;
export const jobUrl = (shortcode: string, slug = SLUG): string => `https://${WORKABLE_HOST}/api/v2/accounts/${slug}/jobs/${shortcode}`;
export const ROBOTS_URL = `https://${WORKABLE_HOST}/robots.txt`;

export const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;
/** The three headers every captured Workable answer carries (`x-sv` is the same value on all four captures: a build tag). */
export const ORIGIN_HEADERS = { 'x-sv': '937c2fd34e9bf1ab26776b33cf81a156e89b3989dc216f286d21567de7ac4f2c', 'x-kb': 'false', 'x-ts': '0', server: 'cloudflare' } as const;
export const PLAIN_404_HEADERS = { 'content-type': 'text/plain; charset=utf-8', ...ORIGIN_HEADERS } as const;

export const json = (value: unknown, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: { ...JSON_HEADERS, ...ORIGIN_HEADERS }, body: JSON.stringify(value), ...extra });
export const text = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: { ...JSON_HEADERS, ...ORIGIN_HEADERS }, body, ...extra });
export const status = (code: number, headers: Record<string, string> = {}, body = ''): FakeRoute => ({ status: code, headers, body });

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  return { id: 1, ats: 'workable', host: WORKABLE_HOST, slug: SLUG, lastJobCount: null, consecutiveFailures: 0, ...overrides };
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
  readonly now?: Date | string;
  /** The time the run has left (D15b), in ms, read when the adapter asks: a function of the fake clock. Absent: the context carries none. */
  readonly timeLeftMs?: (clock: FakeClock) => number;
}

export interface Rig {
  readonly adapter: ReturnType<typeof createWorkableAdapter>;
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
    pollId: '00000000-0000-4000-8000-0000000d26a1',
    fetch: options.fetch ?? fetcher,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots: options.robots ?? fakeRobots(),
    ...(options.timeLeftMs === undefined ? {} : { timeLeftMs: () => (options.timeLeftMs as (clock: FakeClock) => number)(clock) }),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createWorkableAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: autoSleeper(clock), timeoutSignal: timeouts.timeoutSignal });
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
// Records in the real feed's shape (SYNTHETIC values, the real field names and types)
// ---------------------------------------------------------------------------------------

export const PUBLISHED_ON = '2026-09-29';

/** The shortcode of the n-th generated job: 10 upper-case hex-like characters, like the real ones. */
export const shortcodeOf = (n: number): string => `F${String(n).padStart(9, '0')}`;

/** One place in the shape of the feed. */
export const place = (city: string | null, region: string | null, country: string | null, countryCode: string | null, hidden = false): Record<string, unknown> => ({ country, countryCode, city, region, hidden });

/** A list row: one job in one place (the feed has one row per location). */
export function listRow(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const shortcode = shortcodeOf(n);
  return {
    title: `Role ${n}`,
    shortcode,
    code: null,
    employment_type: 'Full-time',
    telecommuting: false,
    department: 'Product',
    url: `https://${WORKABLE_HOST}/j/${shortcode}`,
    shortlink: `https://${WORKABLE_HOST}/j/${shortcode}`,
    application_url: `https://${WORKABLE_HOST}/j/${shortcode}/apply`,
    published_on: PUBLISHED_ON,
    created_at: '2026-09-28',
    country: 'Spain',
    city: 'Barcelona',
    state: 'Catalonia',
    education: null,
    experience: null,
    function: null,
    industry: 'Information Technology and Services',
    locations: [place('Barcelona', 'Catalonia', 'Spain', 'ES')],
    ...overrides,
  };
}

/** The list body: the company's own text and the rows. */
export const listOf = (rows: readonly Record<string, unknown>[]): Record<string, unknown> => ({ name: 'AirHelp', description: '<p>About the company.</p>', jobs: rows });

/** A detail in the shape of the real one for the job of `row`. */
export function detailOf(row: Record<string, unknown>, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 6_156_067,
    shortcode: row.shortcode,
    title: row.title,
    remote: false,
    location: { city: 'Barcelona', country: 'Spain', countryCode: 'ES', region: 'Catalonia' },
    locations: [{ city: 'Barcelona', country: 'Spain', countryCode: 'ES', hidden: false, region: 'Catalonia' }],
    state: 'published',
    isInternal: false,
    code: null,
    published: `${String(row.published_on)}T00:00:00.000Z`,
    type: 'full',
    language: 'en',
    department: ['Product'],
    accountUid: '00000000-0000-4000-8000-000000000000',
    approvalStatus: 'approved',
    workplace: 'on_site',
    description: `<p>We are hiring ${String(row.title)}.</p>`,
    requirements: '<ul><li>Experience.</li></ul>',
    benefits: '',
    ...overrides,
  };
}

/** The stored revisions a board would hold after one healthy run over `rows` (shortcode to content stamp): what `FetchContext.known` carries on the next one. */
export function stampsOf(rows: readonly Record<string, unknown>[]): Record<string, string> {
  const parsed = parseList(JSON.stringify(listOf(rows)));
  if (parsed.kind !== 'ok') throw new Error(`the rows are not a valid list: ${parsed.message}`);
  return Object.fromEntries(parsed.value.jobs.map((job) => [job.shortcode, job.revision]));
}

export interface GeneratedBoard {
  readonly routes: Record<string, FakeRoute>;
  readonly rows: Record<string, unknown>[];
  /** The list answer alone, to swap after a change. */
  readonly list: () => FakeRoute;
}

/** Routes for a board of `count` generated jobs (one place each): the list and every detail. */
export function generatedBoard(count: number, detailOverrides: (row: Record<string, unknown>, n: number) => Record<string, unknown> = () => ({}), rowChange: Record<string, unknown> = {}): GeneratedBoard {
  const rows = Array.from({ length: count }, (_, i) => listRow(i + 1, rowChange));
  const routes: Record<string, FakeRoute> = { [LIST_URL]: json(listOf(rows)) };
  rows.forEach((row, i) => {
    routes[jobUrl(row.shortcode as string)] = json(detailOf(row, detailOverrides(row, i + 1)));
  });
  return { routes, rows, list: () => json(listOf(rows)) };
}
