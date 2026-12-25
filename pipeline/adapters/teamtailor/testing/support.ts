/**
 * Test support for the Teamtailor adapter (D26b): a rig that builds the adapter on the REAL `guardedFetch`, with the fakes of `pipeline/core/fakes.ts` underneath (fake `fetch`, fake clock, fake permits and robots,
 * a manual timeout signal, a sleeper that never waits), and builders for feed pages in the real feed's shape (element names, namespaces and values as captured on 2026-12-25; the generated ones are SYNTHETIC, see
 * `fixtures/README.md`). Nothing here touches the network, a file, a clock or randomness (the fixtures are read by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import { fakeClock, fakeFetch, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { autoSleeper, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { createTeamtailorAdapter, PAGE_SIZE, PAGE_STEP, teamtailorHost, teamtailorPageUrl } from '../adapter.ts';

export const SLUG = 'bakkenbaeck';
export const HOST = teamtailorHost(SLUG);
/** The URL of the page at `offset` (0, 100, 200 ...) of the sample board. */
export const pageUrl = (offset = 0, slug: string = SLUG): string => teamtailorPageUrl(slug, offset);
export const PAGE_0 = pageUrl(0);
export const ROBOTS_URL = `https://${HOST}/robots.txt`;

/** What the capture of the feed carries (`docs/briefs/row-d26b-samples/list.headers.txt`). */
export const RSS_HEADERS = { 'content-type': 'application/rss+xml; charset=utf-8' } as const;
export const rss = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: RSS_HEADERS, body, ...extra });
/** A `fetch` that answers 200 with these exact BYTES (a fake route holds text only): for bodies that are not valid UTF-8. */
export const bytesFetch = (bytes: Uint8Array, headers: Record<string, string> = RSS_HEADERS): FetchLike => async () => new Response(bytes as BodyInit, { status: 200, headers });
export const status = (code: number, headers: Record<string, string> = {}, body = ''): FakeRoute => ({ status: code, headers, body });

/** What the capture of an unknown tenant carries (`not-found-tenant.headers.txt`): the type and a UUID request id (the other headers are not read). */
export const NOT_FOUND_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'x-request-id': '389084ac-7e30-4fea-9ad4-9f4e1b1531d8', server: 'nginx' } as const;

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  const slug = overrides.slug ?? SLUG;
  return { id: 1, ats: 'teamtailor', host: teamtailorHost(slug), slug, lastJobCount: null, consecutiveFailures: 0, ...overrides };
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
  /** The clock's start (`ctx.now()`). Default 2026-12-22T10:00:00Z. The adapter reads no clock itself. */
  readonly now?: Date | string;
}

export interface Rig {
  readonly adapter: ReturnType<typeof createTeamtailorAdapter>;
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
    pollId: '00000000-0000-4000-8000-0000000d26b1',
    fetch: options.fetch ?? fetcher,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots: options.robots ?? fakeRobots(),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createTeamtailorAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: autoSleeper(clock), timeoutSignal: timeouts.timeoutSignal });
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
// Pages in the real feed's shape (element names and values as captured on 2026-12-25)
// ---------------------------------------------------------------------------------------

export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';
export const RSS_OPEN = '<rss version="2.0" xmlns:tt="https://teamtailor.com/locations">';

/** The guid of the n-th generated item (the real ones are UUIDs). */
export const guidOf = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** The link of the n-th generated item on the sample board (`/jobs/{numeric id}-{slug}`, the real shape). */
export const linkOf = (n: number, host: string = HOST): string => `https://${host}/jobs/${7_000_000 + n}-role-${n}`;

/** XML text escaping for the five predefined entities (what the feed does in plain text nodes, and for the HTML of a description). */
export const esc = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** One `tt:location`. `undefined` takes the default (Amsterdam), `null` leaves the element out; an empty string writes an empty element (`<tt:zip/>`). */
export interface LocationSpec {
  readonly name?: string | null;
  readonly address?: string | null;
  readonly zip?: string | null;
  readonly city?: string | null;
  readonly country?: string | null;
}

/** What a generated item says. `undefined` takes the default, `null` leaves the element out. Text is written AS GIVEN (XML escaping is the test's job: `esc`). */
export interface ItemSpec {
  readonly guid?: string | null;
  readonly title?: string | null;
  /** The raw text of `<description>`: HTML written as escaped text (`esc('<p>x</p>')`). An empty string writes `<description/>`. */
  readonly description?: string | null;
  readonly pubDate?: string | null;
  readonly link?: string | null;
  readonly remoteStatus?: string | null;
  /** `null` leaves `tt:locations` out; `[]` writes it empty (what a fully remote job has). */
  readonly locations?: readonly LocationSpec[] | null;
  readonly department?: string | null;
  readonly role?: string | null;
  /** Raw XML appended inside the item (an unknown element, a repeated one ...). */
  readonly extra?: string;
}

const orDefault = <T>(value: T | null | undefined, fallback: T): T | null => (value === undefined ? fallback : value);
const element = (name: string, value: string | null, pad = '      '): string | null => (value === null ? null : value === '' ? `${pad}<${name}/>` : `${pad}<${name}>${value}</${name}>`);

export const DEFAULT_PUB_DATE = 'Tue, 22 Dec 2026 11:16:33 +0100';
export const DEFAULT_LOCATION: Required<LocationSpec> = { name: 'Amsterdam', address: 'Korte Prinsengracht 42', zip: '1013 GT', city: 'Amsterdam', country: 'Netherlands' };

export function locationXml(spec: LocationSpec = {}): string {
  const lines = [
    '        <tt:location>',
    element('tt:name', orDefault(spec.name, DEFAULT_LOCATION.name), '          '),
    element('tt:address', orDefault(spec.address, DEFAULT_LOCATION.address), '          '),
    element('tt:zip', orDefault(spec.zip, DEFAULT_LOCATION.zip), '          '),
    element('tt:city', orDefault(spec.city, DEFAULT_LOCATION.city), '          '),
    element('tt:country', orDefault(spec.country, DEFAULT_LOCATION.country), '          '),
    '        </tt:location>',
  ];
  return lines.filter((line): line is string => line !== null).join('\n');
}

export function itemXml(n: number, spec: ItemSpec = {}): string {
  const locations = spec.locations === undefined ? [{}] : spec.locations;
  const lines: (string | null)[] = [
    '    <item>',
    element('title', orDefault(spec.title, `Role ${n}`)),
    element('description', orDefault(spec.description, esc(`<p>We are hiring for role ${n}.</p>`))),
    element('pubDate', orDefault(spec.pubDate, DEFAULT_PUB_DATE)),
    element('link', orDefault(spec.link, linkOf(n))),
    element('remoteStatus', orDefault(spec.remoteStatus, 'none')),
    element('guid', orDefault(spec.guid, guidOf(n))),
  ];
  if (locations !== null) {
    lines.push(locations.length === 0 ? '      <tt:locations>\n      </tt:locations>' : `      <tt:locations>\n${locations.map(locationXml).join('\n')}\n      </tt:locations>`);
  }
  lines.push(element('tt:department', orDefault(spec.department, 'Product')), element('tt:role', orDefault(spec.role, '')), spec.extra ?? null, '    </item>');
  return lines.filter((line): line is string => line !== null).join('\n');
}

/** The feed's root and channel around a list of items (the channel's own title, description and link are the real ones). */
export const pageOfItems = (items: readonly string[], declaration: string = XML_DECLARATION): string =>
  `${declaration}${RSS_OPEN}\n  <channel>\n    <title>Bakken &amp; Bæck</title>\n    <description>Current job openings</description>\n    <link>https://${HOST}/jobs</link>\n${items.join('\n')}\n  </channel>\n</rss>\n`;

/** A page of `count` generated items numbered from `from`. */
export const itemsOf = (count: number, from = 1, spec: (n: number) => ItemSpec = () => ({})): string[] => Array.from({ length: count }, (_, i) => itemXml(from + i, spec(from + i)));
export const pageOf = (count: number, from = 1, spec: (n: number) => ItemSpec = () => ({})): string => pageOfItems(itemsOf(count, from, spec));

/** A description of about `bytes` bytes of escaped HTML (paragraphs of 100 characters). */
export const descriptionOfSize = (bytes: number): string => esc(`<p>${'word '.repeat(Math.max(1, Math.floor(bytes / 5)))}</p>`);

/** The channel of a page with no item: how the end of the list looks (the capture `real-page-past-end.xml` has the same shape). */
export const EMPTY_PAGE: FakeRoute = rss(pageOfItems([]));

export interface ServerOptions {
  /** The most items the server returns whatever `per_page` says (a `per_page` cap): UNVERIFIED for the real vendor, the case D26b-2 is about. */
  readonly cap?: number;
  /** A request at this offset answers this instead. */
  readonly overrides?: Readonly<Record<number, FakeRoute>>;
}

/**
 * A server MODEL of the feed: the routes of `fakeFetch` computed from the URL, over a LIVE array of item XML (a test mutates it between requests, like the ATS). `offset` and `per_page` are read from the query, the page is
 * `items.slice(offset, offset + min(per_page, cap))`, and an offset past the end is a valid empty channel (live-confirmed). Any URL that is not the board's `/jobs.rss` has no route.
 */
export function servedRoutes(items: readonly string[], options: ServerOptions = {}): Record<string, FakeRoute> {
  return new Proxy({} as Record<string, FakeRoute>, {
    get(_target, key) {
      if (typeof key !== 'string') return undefined;
      let url: URL;
      try {
        url = new URL(key);
      } catch {
        return undefined;
      }
      if (url.host !== HOST || url.pathname !== '/jobs.rss') return undefined;
      const offset = Number(url.searchParams.get('offset'));
      const perPage = Math.min(Number(url.searchParams.get('per_page')), options.cap ?? Number.POSITIVE_INFINITY);
      return options.overrides?.[offset] ?? rss(pageOfItems(items.slice(offset, offset + perPage)));
    },
  });
}

/** A board of `total` generated jobs served as a real server would (overlapping pages are the ADAPTER's business: the server only slices). */
export const boardRoutes = (total: number, spec: (n: number) => ItemSpec = () => ({}), options: ServerOptions = {}): Record<string, FakeRoute> => servedRoutes(itemsOf(total, 1, spec), options);

/** The offsets the adapter asks for on a board of `total` jobs when nothing moves: 0, 99, 198 ... while the pages are full, then the confirming request after the short page. */
export function expectedOffsets(total: number): number[] {
  const offsets: number[] = [];
  let offset = 0;
  for (;;) {
    offsets.push(offset);
    const n = Math.max(0, Math.min(PAGE_SIZE, total - offset));
    if (n === PAGE_SIZE) {
      offset += PAGE_STEP;
      continue;
    }
    if (n > 0) offsets.push(offset + n);
    return offsets;
  }
}
