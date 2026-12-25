/**
 * Test support for the Pinpoint adapter (D28a): a rig that builds the adapter on the REAL `guardedFetch`, with the fakes of `pipeline/core/fakes.ts` underneath (fake `fetch`, fake clock, fake permits and robots,
 * a manual timeout signal, a sleeper that never waits), and builders for feeds in the real feed's shape (key names and values as captured on 2026-12-25; the generated ones are SYNTHETIC, see
 * `fixtures/README.md`). Nothing here touches the network, a file, a clock or randomness (the fixtures are read by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import { fakeClock, fakeFetch, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { autoSleeper, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { createPinpointAdapter, pinpointFeedUrl, pinpointHost } from '../adapter.ts';

export const SLUG = 'workwithus';
export const HOST = pinpointHost(SLUG);
export const FEED_URL = pinpointFeedUrl(SLUG);
export const ROBOTS_URL = `https://${HOST}/robots.txt`;

/** What the capture of the feed carries (`docs/briefs/row-d28a-samples/list.headers.txt`). */
export const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;
export const json = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body, ...extra });
/** A `fetch` that answers 200 with these exact BYTES (a fake route holds text only): for bodies that are not valid UTF-8. */
export const bytesFetch = (bytes: Uint8Array, headers: Record<string, string> = JSON_HEADERS): FetchLike => async () => new Response(bytes as BodyInit, { status: 200, headers });
export const status = (code: number, headers: Record<string, string> = {}, body = ''): FakeRoute => ({ status: code, headers, body });

/** What the capture of an unknown tenant carries (`not-found-tenant.headers.txt`): the type, the vendor's version header and a UUID request id (the other headers are not read). */
export const NOT_FOUND_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'x-pinpoint-version': 'ae5da66d5bd7a1c086ce1ed4eb3b8dd0b13dd6da-1798148959',
  'x-request-id': '598f1be6-3560-4e99-8325-079745e40f13',
} as const;

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  const slug = overrides.slug ?? SLUG;
  return { id: 1, ats: 'pinpoint', host: pinpointHost(slug), slug, lastJobCount: null, consecutiveFailures: 0, ...overrides };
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
  /** The clock's start (`ctx.now()`). Default 2026-12-25T10:00:00Z (the day of the capture). The adapter reads no clock itself. */
  readonly now?: Date | string;
}

export interface Rig {
  readonly adapter: ReturnType<typeof createPinpointAdapter>;
  readonly board: BoardRef;
  readonly ctx: FetchContext;
  readonly clock: FakeClock;
  readonly fetcher: ReturnType<typeof fakeFetch>;
  readonly permits: FakePermits;
  /** What a poll would do: fetch the board, stamp it, classify it with the real classifier. */
  poll(): Promise<{ readonly result: FetchResult; readonly observation: FetchObservation; readonly classification: FetchClassification }>;
}

export function rig(options: RigOptions = {}): Rig {
  const clock = fakeClock(options.now ?? '2026-12-25T10:00:00.000Z');
  const policy = makeEtiquettePolicy(options.policy);
  const fetcher = fakeFetch(options.routes ?? {});
  const permits = fakePermits();
  const timeouts = timeoutControl(options.autoTimeout ? [...options.autoTimeout] : []);
  const board = boardRef(options.board);
  const ctx: FetchContext = {
    pollId: '00000000-0000-4000-8000-0000000d28a1',
    fetch: options.fetch ?? fetcher,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots: options.robots ?? fakeRobots(),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createPinpointAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: autoSleeper(clock), timeoutSignal: timeouts.timeoutSignal });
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
// Feeds in the real shape (key names and values as captured on 2026-12-25)
// ---------------------------------------------------------------------------------------

/** The id of the n-th generated posting (the real ones are numeric strings: `610925`, `642185`). */
export const idOf = (n: number): string => String(700_000 + n);
/** The url of the n-th generated posting on a host (`/en/postings/{uuid}`, the real shape). */
export const urlOf = (n: number, host: string = HOST): string => `https://${host}/en/postings/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** What a generated posting says. `undefined` takes the default, `null` writes JSON null where the real feed has one, and the keys listed in `omit` are left out. */
export interface PostingSpec {
  readonly id?: unknown;
  readonly title?: unknown;
  readonly url?: unknown;
  readonly description?: unknown;
  readonly description_header?: unknown;
  readonly key_responsibilities?: unknown;
  readonly key_responsibilities_header?: unknown;
  readonly skills_knowledge_expertise?: unknown;
  readonly skills_knowledge_expertise_header?: unknown;
  readonly benefits?: unknown;
  readonly benefits_header?: unknown;
  readonly employment_type?: unknown;
  readonly employment_type_text?: unknown;
  readonly workplace_type?: unknown;
  readonly workplace_type_text?: unknown;
  readonly job?: unknown;
  readonly location?: unknown;
  readonly compensation?: unknown;
  readonly compensation_minimum?: unknown;
  readonly compensation_maximum?: unknown;
  readonly compensation_currency?: unknown;
  readonly compensation_frequency?: unknown;
  readonly compensation_visible?: unknown;
  readonly deadline_at?: unknown;
  readonly reporting_to?: unknown;
  /** Extra keys written as given (an unknown key the feed may add). */
  readonly extra?: Readonly<Record<string, unknown>>;
  /** Keys of the real shape to leave out. */
  readonly omit?: readonly string[];
}

const pick = (value: unknown, fallback: unknown): unknown => (value === undefined ? fallback : value);

/** A job object in the real shape. */
export const jobOf = (n: number, overrides: { readonly requisition_id?: unknown; readonly department?: unknown } = {}): Record<string, unknown> => ({
  id: String(600_000 + n),
  requisition_id: pick(overrides.requisition_id, `REQ-${n}`),
  department: pick(overrides.department, { id: '1', name: 'Product' }),
  division: null,
  structure_custom_group_one: null,
});

/** A location object in the real shape. */
export const locationOf = (overrides: { readonly city?: unknown; readonly name?: unknown; readonly province?: unknown } = {}): Record<string, unknown> => ({
  id: '1',
  city: pick(overrides.city, 'Berlin'),
  name: pick(overrides.name, 'Germany'),
  postal_code: null,
  province: pick(overrides.province, 'Berlin'),
  street_address: null,
});

/** One posting object in the real feed's key order and shape. */
export function postingOf(n: number, spec: PostingSpec = {}): Record<string, unknown> {
  const full: Record<string, unknown> = {
    id: pick(spec.id, idOf(n)),
    benefits: pick(spec.benefits, `<div><!--block-->Benefits of role ${n}.</div>`),
    benefits_header: pick(spec.benefits_header, 'What we offer'),
    compensation: pick(spec.compensation, null),
    compensation_minimum: pick(spec.compensation_minimum, null),
    compensation_maximum: pick(spec.compensation_maximum, null),
    compensation_currency: pick(spec.compensation_currency, null),
    compensation_frequency: pick(spec.compensation_frequency, null),
    compensation_visible: pick(spec.compensation_visible, false),
    deadline_at: pick(spec.deadline_at, null),
    description: pick(spec.description, `<div><!--block-->We are hiring for role ${n}.</div>`),
    employment_type: pick(spec.employment_type, 'full_time'),
    employment_type_text: pick(spec.employment_type_text, 'Full Time'),
    key_responsibilities: pick(spec.key_responsibilities, `<ul><li><!--block-->Responsibility of role ${n}</li></ul>`),
    key_responsibilities_header: pick(spec.key_responsibilities_header, "What you'll do"),
    reporting_to: pick(spec.reporting_to, 'Head of Product'),
    skills_knowledge_expertise: pick(spec.skills_knowledge_expertise, `<ul><li><!--block-->Skill for role ${n}</li></ul>`),
    skills_knowledge_expertise_header: pick(spec.skills_knowledge_expertise_header, "What you'll bring"),
    title: pick(spec.title, `Role ${n}`),
    url: pick(spec.url, urlOf(n)),
    path: `/en/postings/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    workplace_type: pick(spec.workplace_type, 'remote'),
    workplace_type_text: pick(spec.workplace_type_text, 'Fully remote'),
    job: pick(spec.job, jobOf(n)),
    location: pick(spec.location, locationOf()),
  };
  if (spec.description_header !== undefined) full.description_header = spec.description_header;
  for (const [key, value] of Object.entries(spec.extra ?? {})) full[key] = value;
  for (const key of spec.omit ?? []) delete full[key];
  return full;
}

/** The feed object around postings: `{ "data": [...] }`, the real top level. */
export const feedOf = (postings: readonly unknown[]): string => JSON.stringify({ data: postings });
/** A feed of `count` generated postings numbered from `from`. */
export const postingsOf = (count: number, from = 1, spec: (n: number) => PostingSpec = () => ({})): Record<string, unknown>[] => Array.from({ length: count }, (_, i) => postingOf(from + i, spec(from + i)));
export const boardOf = (count: number, from = 1, spec: (n: number) => PostingSpec = () => ({})): string => feedOf(postingsOf(count, from, spec));

/** A description of about `bytes` bytes of HTML (one paragraph of words). */
export const descriptionOfSize = (bytes: number): string => `<p>${'word '.repeat(Math.max(1, Math.floor(bytes / 5)))}</p>`;

export const EMPTY_FEED: FakeRoute = json(feedOf([]));
