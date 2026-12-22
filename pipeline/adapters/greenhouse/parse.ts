/**
 * The Greenhouse Job Board API, parsed (D7b). PURE: text in, a typed value or a typed problem out;
 * no request, no clock, no randomness. What the real feed looks like is recorded in
 * `fixtures/README.md` (captured 2026-12-22) and the rules below are the Lead's schema rules.
 *
 * Two shapes, one job record:
 * - the INDEX (`GET /v1/boards/{slug}/jobs`): `{ jobs: [...], meta: { total } }`, a job WITHOUT its
 *   description, its departments or its offices;
 * - the DETAIL (`GET /v1/boards/{slug}/jobs/{id}`): the same record plus `content` (HTML, entity
 *   escaped) and `departments`.
 *
 * A body that is not JSON is `malformed`; JSON of the wrong shape is `schema_changed`, and its
 * message names the first problem by PATH and index and never quotes a value (a value is the feed's
 * text and may be long, private to a posting or hostile). Unknown extra keys are ignored on purpose:
 * a field Greenhouse adds must not fail every board. A field we need that disappears does.
 */

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/** The fields the index and the detail share, in the shape the rest of the adapter uses. */
export interface GreenhouseJob {
  /** Greenhouse's job post id; the posting's external id is `String(id)`. */
  readonly id: number;
  readonly title: string;
  readonly absoluteUrl: string;
  /** The feed's change stamp, verbatim: the revision. */
  readonly updatedAt: string;
  /** `first_published`; null when the feed has none. */
  readonly firstPublished: Date | null;
  /** `location.name` verbatim (several places are joined with " • " in one string); null when absent, null or whitespace only ("Not stated"). */
  readonly locationName: string | null;
  /** `requisition_id` as a string (a number as the shortest form JavaScript round-trips); null when absent or blank. */
  readonly requisitionId: string | null;
}

export interface GreenhouseIndex {
  readonly jobs: readonly GreenhouseJob[];
  /** `meta.total`: what the feed says it lists. */
  readonly total: number;
}

export interface GreenhouseDetail extends GreenhouseJob {
  /**
   * The HTML description, still entity-escaped. Always a string: an explicit `""` is a confirmed empty
   * description; a missing key, `null` or a non-string is `schema_changed` (D7b-2), so a changed
   * posting never loses its stored description because a key went missing.
   */
  readonly content: string;
  /** The `departments[].name` values, in order, blank names dropped (not yet de-duplicated). */
  readonly departments: readonly string[];
}

type Problem = { readonly kind: 'schema_changed'; readonly message: string };

const schema = (message: string): Problem => ({ kind: 'schema_changed', message });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * An ISO 8601 date-time WITH an offset (or Z): a time without one would depend on the machine's zone.
 * Groups: year, month, day, hour, minute, second, fraction, offset sign, offset hours, offset minutes.
 */
const ISO_WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:Z|([+-])(\d{2}):?(\d{2}))$/;

const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/**
 * `first_published` as an instant, or null when it is not a REAL calendar date and time (D7b-4).
 * `Date.parse` rolls an impossible day over (`2026-02-30` is March 2), so each part is checked
 * first: month 1 to 12, a day within its month (leap years included), hour 0 to 23 (24 is
 * invalid), minute and second 0 to 59 (a leap second `60` is refused: unverified that the feed
 * could send one), offset hours 0 to 23 and offset minutes 0 to 59. `-00:00` is UTC.
 */
function parseFirstPublished(text: string): Date | null {
  const match = ISO_WITH_OFFSET.exec(text);
  if (match === null) return null;
  const [year, month, day, hour, minute] = [match[1], match[2], match[3], match[4], match[5]].map(Number);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const millisecond = match[7] === undefined ? 0 : Number(match[7].padEnd(3, '0').slice(0, 3));
  if (month < 1 || month > 12) return null;
  const daysInMonth = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
  if (day < 1 || day > daysInMonth) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  let offsetMinutes = 0;
  if (match[8] !== undefined) {
    const offsetHours = Number(match[9]);
    const offsetRest = Number(match[10]);
    if (offsetHours > 23 || offsetRest > 59) return null;
    offsetMinutes = (match[8] === '-' ? -1 : 1) * (offsetHours * 60 + offsetRest);
  }
  const instant = new Date(0);
  instant.setUTCFullYear(year, month - 1, day); // setUTCFullYear: Date.UTC reads years 0 to 99 as 1900 to 1999
  instant.setUTCHours(hour, minute, second, millisecond);
  return new Date(instant.getTime() - offsetMinutes * 60_000);
}

function parseJson(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/**
 * One job record (an index entry or a detail). `where` is the path prefix for messages
 * (`jobs[3]`, `detail`). Returns the job or the first problem.
 */
function readJob(record: Record<string, unknown>, where: string): GreenhouseJob | Problem {
  const { id, title, absolute_url: absoluteUrl, updated_at: updatedAt } = record;
  if (typeof id !== 'number' || !Number.isSafeInteger(id)) return schema(`${where}.id is not a safe integer`);
  if (typeof title !== 'string' || title.trim() === '') return schema(`${where}.title is not a non-blank string`);
  if (typeof absoluteUrl !== 'string') return schema(`${where}.absolute_url is not a string`);
  if (typeof updatedAt !== 'string' || updatedAt.trim() === '') return schema(`${where}.updated_at is not a non-blank string`);

  let firstPublished: Date | null = null;
  const published = record.first_published;
  if (published !== undefined && published !== null) {
    const instant = typeof published === 'string' ? parseFirstPublished(published) : null;
    if (instant === null) return schema(`${where}.first_published is not an ISO date-time with an offset`);
    firstPublished = instant;
  }

  let locationName: string | null = null;
  const location = record.location;
  if (location !== undefined && location !== null) {
    if (!isRecord(location)) return schema(`${where}.location is not an object`);
    const name = location.name;
    if (name !== undefined && name !== null) {
      if (typeof name !== 'string') return schema(`${where}.location.name is not a string`);
      locationName = name.trim() === '' ? null : name;
    }
  }

  let requisitionId: string | null = null;
  const requisition = record.requisition_id;
  if (requisition !== undefined && requisition !== null) {
    // A finite number is accepted (342.5 too) as the shortest string JavaScript round-trips (D7b-5); NaN and Infinity (1e999 in JSON) are not.
    if (typeof requisition === 'number' && Number.isFinite(requisition)) requisitionId = String(requisition);
    else if (typeof requisition === 'string') requisitionId = requisition.trim() === '' ? null : requisition;
    else return schema(`${where}.requisition_id is not a string or a finite number`);
  }

  return { id, title, absoluteUrl, updatedAt, firstPublished, locationName, requisitionId };
}

const isProblem = (value: GreenhouseJob | Problem): value is Problem => 'message' in value;

/** `GET /v1/boards/{slug}/jobs`. */
export function parseIndex(text: string): ParseResult<GreenhouseIndex> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the index body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the index body is not an object');
  if (!Array.isArray(body.jobs)) return schema('jobs is not an array');
  const meta = body.meta;
  if (!isRecord(meta)) return schema('meta is not an object');
  const total = meta.total;
  if (typeof total !== 'number' || !Number.isInteger(total) || total < 0) return schema('meta.total is not a non-negative integer');

  const jobs: GreenhouseJob[] = [];
  const seen = new Set<number>();
  for (let index = 0; index < body.jobs.length; index += 1) {
    const entry: unknown = body.jobs[index];
    if (!isRecord(entry)) return schema(`jobs[${index}] is not an object`);
    const job = readJob(entry, `jobs[${index}]`);
    if (isProblem(job)) return job;
    if (seen.has(job.id)) return schema(`jobs[${index}].id repeats an earlier job`);
    seen.add(job.id);
    jobs.push(job);
  }
  return { kind: 'ok', value: { jobs, total } };
}

/** `GET /v1/boards/{slug}/jobs/{id}`. The caller checks that `id` is the one it asked for. */
export function parseDetail(text: string): ParseResult<GreenhouseDetail> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the detail body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the detail body is not an object');
  const job = readJob(body, 'detail');
  if (isProblem(job)) return job;

  // D7b-2: the description is required. A detail without `content` is a feed change we do not understand, never an empty description.
  const content = body.content;
  if (typeof content !== 'string') return schema('detail.content is not a string');

  const departments: string[] = [];
  const listed = body.departments;
  if (listed !== undefined && listed !== null) {
    if (!Array.isArray(listed)) return schema('detail.departments is not an array');
    for (let index = 0; index < listed.length; index += 1) {
      const department: unknown = listed[index];
      if (!isRecord(department)) return schema(`detail.departments[${index}] is not an object`);
      const name = department.name;
      if (name === undefined || name === null) continue;
      if (typeof name !== 'string') return schema(`detail.departments[${index}].name is not a string`);
      if (name.trim() !== '') departments.push(name);
    }
  }
  return { kind: 'ok', value: { ...job, content, departments } };
}
