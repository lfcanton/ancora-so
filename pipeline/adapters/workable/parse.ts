/**
 * The Workable widget API, parsed (D26a). PURE: text in, a typed value or a typed problem out; no request, no clock, no randomness. What the real feed looks like
 * is recorded in `fixtures/README.md` (captured 2026-12-24) and the rules below are the Lead's schema rules (row D26a, decisions 3 and 4).
 *
 * Two shapes:
 * - the LIST (`GET https://apply.workable.com/api/v1/widget/accounts/{slug}`): an OBJECT `{ name, description, jobs: [...] }`, ONE ROW PER LOCATION. A job open in
 *   five cities is five rows with the same `shortcode`; they are ONE posting (`parseList` groups them: the rows must agree on `title`, `url`, `application_url` and
 *   `published_on`, and their locations are merged). No description, no salary, no total, no pagination.
 * - the DETAIL (`GET .../api/v2/accounts/{slug}/jobs/{shortcode}`): the description in three HTML parts, `state`, `isInternal`, `workplace`, `type`.
 *
 * A body that is not JSON is `malformed`; JSON of the wrong shape is `schema_changed`, and its message names the first problem by PATH and index (a shortcode,
 * cut to 40 characters, when two rows disagree) and never quotes another value (a value is the feed's text and may be long, private to a posting or hostile).
 * Unknown extra keys are ignored on purpose: a field Workable adds must not fail every board. A field we need that disappears does.
 *
 * Dates: `published_on` is a DAY (`YYYY-MM-DD`); a real calendar day from 1970 to 9999 or it is `schema_changed` (the core accepts no instant outside that range).
 */
import { fnv1a64 } from '../workday/parse.ts';
import { jobDescription, type DescriptionSource } from './text.ts';

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/** One place of a job, as the feed gives it: every text is non-blank or null. */
export interface WorkableLocation {
  readonly city: string | null;
  readonly region: string | null;
  readonly country: string | null;
  readonly countryCode: string | null;
}

/** A job: the rows of one `shortcode` merged (the first row's order). */
export interface WorkableJob {
  /** `shortcode`: the posting's external id, the same in the list, in the detail and in the URL. */
  readonly shortcode: string;
  readonly title: string;
  /** `url`: the public page (`https://apply.workable.com/j/{shortcode}`). */
  readonly url: string;
  /** `application_url`. */
  readonly applicationUrl: string;
  /** `published_on` as written (a valid `YYYY-MM-DD` day), or null when null, absent or blank. It is the posted day; the revision is `revision` below. */
  readonly publishedOn: string | null;
  /** The content stamp of what the list shows of this job (`jobStamp`): never null, never blank. It is `ats_revision` and what `FetchContext.known` compares. */
  readonly revision: string;
  /** The smallest non-blank `employment_type`, `department` and `code` of the rows (a fixed pick, so the order of the rows never changes it); null when none. */
  readonly employmentType: string | null;
  readonly department: string | null;
  readonly code: string | null;
  /** The first non-null `telecommuting` of the rows. It is read for its type only: it is NOT mapped (a boolean is no work-mode word). */
  readonly telecommuting: boolean | null;
  /** The merged places: every row's `locations[]`, hidden ones dropped, exact repeats removed (the first occurrence is kept), in row order. */
  readonly locations: readonly WorkableLocation[];
  /** How many list rows this job came from (1 for a job in one place). */
  readonly rows: number;
  /** How many `hidden: true` places the rows carried (dropped from `locations`). */
  readonly hiddenDropped: number;
}

export interface WorkableList {
  readonly jobs: readonly WorkableJob[];
  /** The number of rows the list had (one per location). */
  readonly rows: number;
}

export interface WorkableDetail {
  readonly shortcode: string;
  readonly title: string;
  /** `published` is the only public state seen; any other value is read as "not public" by the mapping. */
  readonly state: string;
  readonly isInternal: boolean;
  /** `workplace` verbatim when a non-blank string (`on_site` seen; others UNVERIFIED), else null. */
  readonly workplace: string | null;
  /** `type` verbatim when a non-blank string (`full` seen), else null. */
  readonly type: string | null;
  /** The detail's `department` names (an ARRAY here; the list has a string), blanks dropped. */
  readonly departments: readonly string[];
  /** The finished description (`text.ts`): the usable parts of `description`, `requirements`, `benefits`, or `''` for a confirmed empty one. */
  readonly descriptionText: string;
}

type Problem = { readonly kind: 'schema_changed'; readonly message: string };

const schema = (message: string): Problem => ({ kind: 'schema_changed', message });
const isProblem = (value: unknown): value is Problem => typeof value === 'object' && value !== null && 'kind' in value && (value as { kind: unknown }).kind === 'schema_changed';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** A string, or null when the key is absent or null; `undefined` marks a wrong type (the caller names the path). */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

/** A text kept only when it has something in it. */
const nonBlank = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value);

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_YEAR = 1970;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** A strict `YYYY-MM-DD` calendar day from 1970 to 9999 as that day at 00:00:00.000 UTC, or null (an ISO date-time, an impossible day, `2026-02-30`, a year outside the range). */
export function parseDay(text: string): Date | null {
  const match = DAY.exec(text);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < MIN_YEAR || month < 1 || month > 12) return null;
  const daysInMonth = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
  if (day < 1 || day > daysInMonth) return null;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

/** One place of a row. `where` is the path prefix for messages (`jobs[3].locations[0]`). */
function readLocation(record: Record<string, unknown>, where: string): { readonly location: WorkableLocation; readonly hidden: boolean } | Problem {
  const texts: Record<'city' | 'region' | 'country' | 'countryCode', string | null> = { city: null, region: null, country: null, countryCode: null };
  for (const field of ['city', 'region', 'country', 'countryCode'] as const) {
    const value = optionalText(record[field]);
    if (value === undefined) return schema(`${where}.${field} is not a string`);
    texts[field] = nonBlank(value);
  }
  const hidden = record.hidden;
  if (hidden !== undefined && typeof hidden !== 'boolean') return schema(`${where}.hidden is not a boolean`);
  return { location: texts, hidden: hidden === true };
}

/** One list row, before grouping. */
interface Row {
  readonly shortcode: string;
  readonly title: string;
  readonly url: string;
  readonly applicationUrl: string;
  readonly publishedOn: string | null;
  readonly employmentType: string | null;
  readonly department: string | null;
  readonly code: string | null;
  readonly telecommuting: boolean | null;
  readonly locations: readonly WorkableLocation[];
  readonly hiddenDropped: number;
}

function readRow(record: Record<string, unknown>, where: string): Row | Problem {
  const { shortcode, title, url, application_url: applicationUrl } = record;
  if (typeof shortcode !== 'string' || shortcode.trim() === '') return schema(`${where}.shortcode is not a non-blank string`);
  if (typeof title !== 'string' || title.trim() === '') return schema(`${where}.title is not a non-blank string`);
  if (typeof url !== 'string') return schema(`${where}.url is not a string`);
  if (typeof applicationUrl !== 'string') return schema(`${where}.application_url is not a string`);

  const TEXT_FIELDS = ['employment_type', 'department', 'published_on', 'created_at'] as const;
  const texts: Record<(typeof TEXT_FIELDS)[number], string | null> = { employment_type: null, department: null, published_on: null, created_at: null };
  for (const field of TEXT_FIELDS) {
    const value = optionalText(record[field]);
    if (value === undefined) return schema(`${where}.${field} is not a string`);
    texts[field] = value;
  }
  // `published_on` is a DAY: a real one, or the feed changed. A blank one is "no date" (null), never a guess. It is the revision stamp and the posted date.
  let publishedOn: string | null = null;
  if (nonBlank(texts.published_on) !== null) {
    if (parseDay(texts.published_on as string) === null) return schema(`${where}.published_on is not a YYYY-MM-DD calendar day from 1970 to 9999`);
    publishedOn = texts.published_on;
  }

  let telecommuting: boolean | null = null;
  const remote = record.telecommuting;
  if (remote !== undefined && remote !== null) {
    if (typeof remote !== 'boolean') return schema(`${where}.telecommuting is not a boolean`);
    telecommuting = remote;
  }

  // `code` is not in the schema rules (it is `null` or `""` on every real row): a string is read, anything else is ignored (tolerant).
  const code = typeof record.code === 'string' ? nonBlank(record.code) : null;

  // ABSENT means "no places listed"; `null` and any other type are a feed change (nothing stored is erased by a missing place, but a null that stands for one is not told apart from it).
  const locations: WorkableLocation[] = [];
  let hiddenDropped = 0;
  const listed = record.locations;
  if (listed !== undefined) {
    if (!Array.isArray(listed)) return schema(`${where}.locations is not an array`);
    for (let index = 0; index < listed.length; index += 1) {
      const entry: unknown = listed[index];
      if (!isRecord(entry)) return schema(`${where}.locations[${index}] is not an object`);
      const read = readLocation(entry, `${where}.locations[${index}]`);
      if (isProblem(read)) return read;
      if (read.hidden) hiddenDropped += 1;
      else locations.push(read.location);
    }
  }

  return { shortcode, title, url, applicationUrl, publishedOn, employmentType: nonBlank(texts.employment_type), department: nonBlank(texts.department), code, telecommuting, locations, hiddenDropped };
}

/**
 * The stamp of a job's LIST content (`ats_revision`, what `FetchContext.known` compares), built like Workday's `listStamp`: a 64-bit FNV-1a of the JSON of the fields, its length, and a version
 * prefix (`pipeline/adapters` may not import `node:crypto`; the stamp is only compared with the stored stamp of the SAME posting). It covers `shortcode`, `title`, `url`, `application_url`,
 * `published_on` (`''` when absent), the merged non-hidden places in a canonical (sorted) order, `employment_type`, `department` and `code` (`''` when blank). So a change in anything the list
 * shows refetches the detail and rewrites the posting, and the stamp is NEVER null: it does not depend on `published_on` being present. It does NOT cover the description, the requirements,
 * the benefits, `state`, `isInternal` or `workplace` (detail only): an edit of those with an unchanged list stays unseen until the list changes (backlog 244a). It does not move with the order
 * of the rows of a job or of its places. Always 3 to 40 characters (the column allows 256).
 */
export const STAMP_VERSION = 'k1';

export function jobStamp(job: Omit<WorkableJob, 'revision'>): string {
  const places = job.locations.map((place) => JSON.stringify([place.city, place.region, place.country, place.countryCode])).sort();
  const content = JSON.stringify([job.shortcode, job.title, job.url, job.applicationUrl, job.publishedOn ?? '', places, job.employmentType ?? '', job.department ?? '', job.code ?? '']);
  return `${STAMP_VERSION}:${content.length.toString(36)}:${fnv1a64(content)}`;
}

/** The smallest of the non-null values (code-unit order), so the pick never depends on the order of the rows; null when there is none. */
const smallest = (values: readonly (string | null)[]): string | null => values.reduce<string | null>((best, value) => (value === null ? best : best === null || value < best ? value : best), null);

const SHORTCODE_IN_MESSAGE = 40;
const named = (shortcode: string): string => JSON.stringify(shortcode.length > SHORTCODE_IN_MESSAGE ? `${shortcode.slice(0, SHORTCODE_IN_MESSAGE)}...` : shortcode);

/** The key that makes two places the same place. */
const locationKey = (location: WorkableLocation): string => JSON.stringify([location.city, location.region, location.country, location.countryCode]);

/** The fields every row of one shortcode must agree on (decision 3), in the order they are checked. */
const AGREE_ON = [
  ['title', (row: Row) => row.title],
  ['url', (row: Row) => row.url],
  ['application_url', (row: Row) => row.applicationUrl],
  ['published_on', (row: Row) => row.publishedOn],
] as const;

/** `GET /api/v1/widget/accounts/{slug}`. An empty `jobs` is a valid empty board: the classifier judges it (the suspect rule), not this file. */
export function parseList(text: string): ParseResult<WorkableList> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the list body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the list body is not an object');
  const jobs = body.jobs;
  if (!Array.isArray(jobs)) return schema('the list body has no jobs array');

  const groups = new Map<string, { first: Row; rows: Row[] }>();
  for (let index = 0; index < jobs.length; index += 1) {
    const entry: unknown = jobs[index];
    if (!isRecord(entry)) return schema(`jobs[${index}] is not an object`);
    const row = readRow(entry, `jobs[${index}]`);
    if (isProblem(row)) return row;
    const group = groups.get(row.shortcode);
    if (group === undefined) {
      groups.set(row.shortcode, { first: row, rows: [row] });
      continue;
    }
    for (const [field, read] of AGREE_ON) {
      if (read(row) !== read(group.first)) return schema(`jobs[${index}] and an earlier row of shortcode ${named(row.shortcode)} disagree on ${field}`);
    }
    group.rows.push(row);
  }

  const merged: WorkableJob[] = [];
  for (const { first, rows } of groups.values()) {
    const seen = new Set<string>();
    const locations: WorkableLocation[] = [];
    let hiddenDropped = 0;
    for (const row of rows) {
      hiddenDropped += row.hiddenDropped;
      for (const location of row.locations) {
        const key = locationKey(location);
        if (seen.has(key)) continue;
        seen.add(key);
        locations.push(location);
      }
    }
    const job: Omit<WorkableJob, 'revision'> = {
      shortcode: first.shortcode,
      title: first.title,
      url: first.url,
      applicationUrl: first.applicationUrl,
      publishedOn: first.publishedOn,
      employmentType: smallest(rows.map((row) => row.employmentType)),
      department: smallest(rows.map((row) => row.department)),
      code: smallest(rows.map((row) => row.code)),
      telecommuting: rows.map((row) => row.telecommuting).find((value) => value !== null) ?? null,
      locations,
      rows: rows.length,
      hiddenDropped,
    };
    merged.push({ ...job, revision: jobStamp(job) });
  }
  return { kind: 'ok', value: { jobs: merged, rows: jobs.length } };
}

/** `GET /api/v2/accounts/{slug}/jobs/{shortcode}`. `expected` is the shortcode that was asked for: another one is `schema_changed`. */
export function parseDetail(text: string, expected: string): ParseResult<WorkableDetail> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the detail body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the detail body is not an object');
  const { shortcode, title, state, isInternal } = body;
  if (typeof shortcode !== 'string' || shortcode.trim() === '') return schema('detail.shortcode is not a non-blank string');
  if (shortcode !== expected) return schema(`the detail of shortcode ${named(expected)} answered another shortcode`);
  if (typeof title !== 'string' || title.trim() === '') return schema('detail.title is not a non-blank string');
  if (typeof state !== 'string') return schema('detail.state is not a string');
  if (typeof isInternal !== 'boolean') return schema('detail.isInternal is not a boolean');

  // The description: each source a string, null or absent; at least ONE a string (an explicit "" is a confirmed empty description; all three absent is a feed
  // fault, never an erased description: the commit overwrites the stored text).
  const sources: Record<DescriptionSource, string | null> = { description: null, requirements: null, benefits: null };
  for (const source of ['description', 'requirements', 'benefits'] as const) {
    const value = optionalText(body[source]);
    if (value === undefined) return schema(`detail.${source} is not a string`);
    sources[source] = value;
  }
  if (sources.description === null && sources.requirements === null && sources.benefits === null) {
    return schema('detail.description, detail.requirements and detail.benefits are all absent or null');
  }
  const described = jobDescription(sources);
  if (described.kind === 'unusable') return schema(`detail.${described.source} has text but none of it is usable (only NUL, lone surrogates or U+FFFD)`);

  // Tolerant scalars: a value of another type is "not stated", never a reason to fail the board.
  const scalar = (value: unknown): string | null => (typeof value === 'string' ? nonBlank(value) : null);

  const departments: string[] = [];
  const listed = body.department;
  if (listed !== undefined && listed !== null) {
    if (!Array.isArray(listed)) return schema('detail.department is not an array');
    for (let index = 0; index < listed.length; index += 1) {
      const name: unknown = listed[index];
      if (typeof name !== 'string') return schema(`detail.department[${index}] is not a string`);
      if (name.trim() !== '') departments.push(name);
    }
  }

  return { kind: 'ok', value: { shortcode, title, state, isInternal, workplace: scalar(body.workplace), type: scalar(body.type), departments, descriptionText: described.text } };
}
