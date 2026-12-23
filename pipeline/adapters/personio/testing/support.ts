/**
 * Test support for the Personio adapter (D8d): a rig that builds the adapter on the REAL `guardedFetch`, with the fakes of
 * `pipeline/core/fakes.ts` underneath (fake `fetch`, fake clock, fake permits and robots, a manual timeout signal, a sleeper
 * that never waits), and builders for positions in the real feed's shape. Nothing here touches the network, a file, a clock
 * or randomness (the fixtures are read by the test files themselves). Test support only: production code never imports it.
 */
import { observe, type BoardRef, type FetchContext, type FetchLike, type FetchObservation, type FetchResult, type RobotsGate } from '../../../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../../../core/classifyFetch.ts';
import { fakeClock, fakeFetch, fakeKnown, fakePermits, fakeRobots, type FakeClock, type FakePermits, type FakeRoute } from '../../../core/fakes.ts';
import { createHostBreaker } from '../../../etiquette/breaker.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from '../../../etiquette/policy.ts';
import { autoSleeper, timeoutControl } from '../../../etiquette/testing/helpers.ts';
import { createPersonioAdapter, personioHost } from '../adapter.ts';

export const SLUG = 'socialhub';
export const HOST = personioHost(SLUG);
export const boardUrl = (slug: string = SLUG, domain?: string): string => `https://${personioHost(slug, domain)}/xml`;
export const BOARD_URL = boardUrl();

/** What the capture of the feed carries: `text/xml`, NO charset (docs/briefs/row-d8d-samples/list.headers.txt). */
export const XML_HEADERS = { 'content-type': 'text/xml' } as const;
export const xml = (body: string, extra: Partial<FakeRoute> = {}): FakeRoute => ({ status: 200, headers: XML_HEADERS, body, ...extra });
/** A `fetch` that answers 200 with these exact BYTES (a fake route holds text only): for bodies that are not valid UTF-8. */
export const bytesFetch = (bytes: Uint8Array, headers: Record<string, string> = XML_HEADERS): FetchLike => async () => new Response(bytes as BodyInit, { status: 200, headers });

/** The Content-Security-Policy of the capture, shortened to what the rule reads: it names `personio.de` hosts. */
export const PERSONIO_CSP = "default-src 'self' 'unsafe-inline' data: https://*.personio.de https://*.personio.com https://fonts.gstatic.com; img-src * data:; frame-ancestors *;";
/** What the capture of a missing board carries (docs/briefs/row-d8d-samples/not-found.headers.txt): the type and the CSP. */
export const HTML_404_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'x-powered-by': 'Express', 'content-security-policy': PERSONIO_CSP } as const;

export function boardRef(overrides: Partial<BoardRef> = {}): BoardRef {
  const slug = overrides.slug ?? SLUG;
  return { id: 1, ats: 'personio', host: personioHost(slug), slug, lastJobCount: null, consecutiveFailures: 0, ...overrides };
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
  readonly adapter: ReturnType<typeof createPersonioAdapter>;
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
    pollId: '00000000-0000-4000-8000-0000000000d9',
    fetch: options.fetch ?? fetcher,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    permits,
    robots: options.robots ?? fakeRobots(),
    ...(options.known === undefined ? {} : { known: fakeKnown(options.known) }),
  };
  const adapter = createPersonioAdapter({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: autoSleeper(clock), timeoutSignal: timeouts.timeoutSignal });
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
// Positions in the real feed's shape (element names and values as captured on 2026-12-22)
// ---------------------------------------------------------------------------------------

export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';

/** The id of the n-th generated position (the real ids are 7 digits, `2924629`). */
export const idOf = (n: number): string => String(2_000_000 + n);

/** One section of `jobDescriptions`: a `name` and a `value` (HTML, written in a CDATA block); `null` leaves the element out. */
export interface SectionSpec {
  readonly name: string | null;
  readonly value: string | null;
}

/** What a generated position says. `undefined` takes the default, `null` leaves the element out. Text is written AS GIVEN (XML escaping is the test's job: `esc`). */
export interface PositionSpec {
  readonly id?: string | null;
  readonly name?: string | null;
  readonly office?: string | null;
  readonly department?: string | null;
  readonly employmentType?: string | null;
  readonly schedule?: string | null;
  readonly createdAt?: string | null;
  readonly applyUrl?: string | null;
  readonly sections?: readonly SectionSpec[] | null;
  readonly combined?: string | null;
  /** Raw XML appended inside the position (an unknown element, a repeated one ...). */
  readonly extra?: string;
}

/** The default sections: two, as in the real feed (a heading and HTML). */
export const DEFAULT_SECTIONS: readonly SectionSpec[] = [
  { name: 'About us', value: '<p>We build things.</p>' },
  { name: 'Your tasks', value: '<ul><li>Make them.</li></ul>' },
];
export const DEFAULT_COMBINED = '<p>We build things.</p><ul><li>Make them.</li></ul>';

/** XML text escaping for the five predefined entities (what the feed does in plain text nodes). */
export const esc = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const cdata = (html: string): string => `<![CDATA[${html}]]>`;

/** `undefined` takes the default, `null` stays null. */
const orDefault = <T>(value: T | null | undefined, fallback: T): T | null => (value === undefined ? fallback : value);
const element = (name: string, value: string | null): string | null => (value === null ? null : `  <${name}>${value}</${name}>`);

export function positionXml(n: number, spec: PositionSpec = {}): string {
  const id = orDefault(spec.id, idOf(n));
  const sections = orDefault(spec.sections, DEFAULT_SECTIONS);
  const combined = orDefault(spec.combined, DEFAULT_COMBINED);
  const lines: (string | null)[] = [
    '<position>',
    element('id', id),
    element('office', orDefault(spec.office, 'Ingolstadt (HQ)')),
    element('department', orDefault(spec.department, 'Marketing')),
    '  <recruitingCategory>[Marketing] Vollzeit</recruitingCategory>',
    element('name', orDefault(spec.name, `Role ${n}`)),
  ];
  if (sections !== null && sections.length > 0) {
    lines.push('  <jobDescriptions>');
    for (const section of sections) {
      lines.push('    <jobDescription>');
      if (section.name !== null) lines.push(`      <name>${section.name}</name>`);
      if (section.value !== null) lines.push(`      <value>\n        ${cdata(section.value)}\n      </value>`);
      lines.push('    </jobDescription>');
    }
    lines.push('  </jobDescriptions>');
  }
  if (combined !== null) lines.push(`  <jobDescriptionCombined>\n    ${cdata(combined)}\n  </jobDescriptionCombined>`);
  lines.push(
    element('employmentType', orDefault(spec.employmentType, 'permanent')),
    '  <seniority>experienced</seniority>',
    element('schedule', orDefault(spec.schedule, 'full-time')),
    '  <yearsOfExperience>2-5</yearsOfExperience>',
    '  <keywords>one,two</keywords>',
    '  <occupation>marketing_communications</occupation>',
    element('createdAt', orDefault(spec.createdAt, '2026-12-07T16:00:37+00:00')),
    element('applyUrl', orDefault(spec.applyUrl, `https://${HOST}/job/${id ?? n}`)),
    spec.extra ?? null,
    '</position>',
  );
  return lines.filter((line): line is string => line !== null).join('\n');
}

/** The feed's root around a list of positions. */
export const feedOf = (positions: readonly string[], declaration: string = XML_DECLARATION): string => `${declaration}<workzag-jobs>\n\n${positions.join('\n\n')}\n\n</workzag-jobs>`;

/** A board of `count` generated positions. */
export const positionsOf = (count: number, spec: (n: number) => PositionSpec = () => ({})): string[] => Array.from({ length: count }, (_, i) => positionXml(i + 1, spec(i + 1)));
