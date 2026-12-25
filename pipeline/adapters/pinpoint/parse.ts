/**
 * The Pinpoint postings feed, parsed (D28a). PURE: bytes or text in, a typed value or a typed problem out; no request, no clock, no randomness. What the real feed looks like is recorded in
 * `fixtures/README.md` (captured 2026-12-25, one tenant with 2 postings) and the rules below are the Lead's schema rules (row D28a, decision 3).
 *
 * `GET https://{slug}.pinpointhq.com/postings.json`: an OBJECT with ONE key we know, `data`, an ARRAY of postings (no pagination, no total, no date of any kind). Unknown extra keys, at the top and in a
 * posting, are ignored on purpose: a field Pinpoint adds must not fail every board. A field we need that disappears, or changes type, does.
 *
 * A body that is not JSON is `malformed`; JSON of the wrong shape is `schema_changed`, and its message names the first problem by PATH and index and never quotes a value (a value is the feed's text and may
 * be long, private to a posting or hostile). A 200 that is not our document (HTML, a bare array, XML) is never "zero jobs".
 *
 * Per posting (REQUIRED): `id` (a non-blank string, UNIQUE within the feed: the external id), `title` (non-blank), `url` (an `https://` URL on the board's own host `{slug}.pinpointhq.com`: a custom domain is
 * UNVERIFIED and is a schema change), at least one of the four description bodies a string, and `deadline_at` null or a valid ISO 8601 instant. Everything else the mapping uses is optional and, when present,
 * a string (or the object it lives in): `location.city`, `location.name`, `workplace_type`, `employment_type`, `employment_type_text`, `job.requisition_id`, `job.department.name`. A value of another type is a
 * schema change (the feed changed), never "not stated". The compensation fields are the one exception: their FILLED shapes were never seen (UNVERIFIED), so any value that is not exactly what the
 * mapping reads is read as "no salary" and never fails the board.
 *
 * `reporting_to` (a person's role or name) is NEVER READ: no key of this file or of the mapping names it, so it cannot reach a field, a log or a message.
 *
 * The posting count is capped at `MAX_POSTINGS`: a feed with more is `schema_changed` (it is not read by halves). A silent truncation by the server cannot be seen (BACKLOG: no large board has been read).
 */
import { isLinkOnHost } from '../teamtailor/parse.ts';
import { jobDescription, type DescriptionPart, type DescriptionSource } from './text.ts';

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/**
 * The most postings one feed may hold and still be read: 1,000. The real board has 2 and Pinpoint's whole share of UX Jobs' mix was 33 roles (docs/research.md §2.1b, Tier 2b), so 1,000 is far above
 * any employer this source will meet; the cap is there so a feed that is not what we think (an unfiltered multi-tenant list, a paginated feed whose first page we would take for the board) is refused instead
 * of stored. Over the cap is `schema_changed`, never healthy and never stored. UNVERIFIED: how a large board answers (it may page, filter or truncate without saying so).
 */
export const MAX_POSTINGS = 1_000;

/** One posting, the fields the mapping reads (everything else in the feed is dropped here). */
export interface PinpointPosting {
  /** `id`: the posting's own id (NOT `job.id`). */
  readonly id: string;
  readonly title: string;
  /** `url`: the public posting page, which is also where the application starts. */
  readonly url: string;
  readonly city: string | null;
  /** `location.name`: `Remote` or a country were seen; it is NOT always a place (the mapping decides). */
  readonly locationName: string | null;
  readonly workplaceType: string | null;
  readonly employmentType: string | null;
  readonly employmentTypeText: string | null;
  readonly department: string | null;
  readonly requisitionId: string | null;
  /** The finished description (`text.ts`), cut to 100,000 characters, or `''` for a confirmed empty one. */
  readonly descriptionText: string;
  readonly compensation: PinpointCompensation;
  /** `deadline_at` as an instant, or null when null or absent. */
  readonly deadlineAt: Date | null;
}

/** The compensation fields as the feed gave them; nothing here is a salary until `posting.ts` has checked all of it. */
export interface PinpointCompensation {
  readonly visible: boolean;
  readonly minimum: number | null;
  readonly maximum: number | null;
  readonly currency: string | null;
  readonly frequency: string | null;
}

export interface PinpointFeed {
  readonly postings: readonly PinpointPosting[];
}

type Problem = { readonly kind: 'schema_changed'; readonly message: string };

const schema = (message: string): Problem => ({ kind: 'schema_changed', message });
const isProblem = (value: unknown): value is Problem => typeof value === 'object' && value !== null && 'kind' in value && (value as { kind: unknown }).kind === 'schema_changed';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A text kept only when it has something in it. */
const nonBlank = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value);

/** A string, or null when the key is absent or null; `undefined` marks a wrong type (the caller names the path). */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

/** An object, or null when absent or null; `undefined` marks a wrong type. */
function optionalRecord(value: unknown): Record<string, unknown> | null | undefined {
  if (value === undefined || value === null) return null;
  return isRecord(value) ? value : undefined;
}

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;
const MIN_YEAR = 1970;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/**
 * A STRICT ISO 8601 instant as a `Date`: `YYYY-MM-DDTHH:MM:SS`, an optional fraction of 1 to 9 digits (read to the millisecond), and `Z` or `+HH:MM` / `-HH:MM`, every part a real one (month 1 to 12, a day
 * that exists in that month of that year, hour 0 to 23, minute and second 0 to 59, offset hour 0 to 23, offset minute 0 to 59), the year from 1970 to 9999. `Date.parse` is NOT used: V8 reads `2026-02-30` as
 * 2 March and `+0100` as an offset. A date without a time, a lower-case `t` or `z`, a space, an offset without its colon and anything else is null.
 */
export function parseInstant(text: string): Date | null {
  const match = INSTANT.exec(text);
  if (match === null) return null;
  const [year, month, day, hour, minute, second] = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])];
  if (year < MIN_YEAR || month < 1 || month > 12) return null;
  const daysInMonth = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
  if (day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59) return null;
  const millis = match[7] === undefined ? 0 : Number(match[7].padEnd(3, '0').slice(0, 3));
  let offsetMinutes = 0;
  const zone = match[8];
  if (zone !== 'Z') {
    const [offsetHour, offsetMinute] = [Number(zone.slice(1, 3)), Number(zone.slice(4, 6))];
    if (offsetHour > 23 || offsetMinute > 59) return null;
    offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (offsetHour * 60 + offsetMinute);
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millis);
  const instant = new Date(date.getTime() - offsetMinutes * 60_000);
  // The instant must stay inside what the core accepts for any date (year 1970 to 9999): an offset can push the first and last hours out of the range.
  return instant.getUTCFullYear() >= MIN_YEAR && instant.getUTCFullYear() <= 9999 ? instant : null;
}

const NUMBER_TEXT = /^\d+(?:\.\d+)?$/;

/** A non-negative finite number from a JSON number or a plain decimal string (a Rails decimal is written as a string); anything else is null. */
function amountOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && NUMBER_TEXT.test(value.trim())) {
    const number = Number(value.trim());
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

/** The compensation fields, TOLERANT: a shape that is not exactly what the mapping reads is "no salary" (never a schema change). `compensation` (a text) is not read: `salaryRaw` stays null. */
function readCompensation(record: Record<string, unknown>): PinpointCompensation {
  const text = (value: unknown): string | null => (typeof value === 'string' ? nonBlank(value.trim()) : null);
  return {
    visible: record.compensation_visible === true,
    minimum: amountOf(record.compensation_minimum),
    maximum: amountOf(record.compensation_maximum),
    currency: text(record.compensation_currency),
    frequency: text(record.compensation_frequency),
  };
}

function readPosting(record: Record<string, unknown>, where: string, host: string): PinpointPosting | Problem {
  const { id, title, url } = record;
  if (typeof id !== 'string' || id.trim() === '') return schema(`${where}.id is not a non-blank string`);
  if (typeof title !== 'string' || title.trim() === '') return schema(`${where}.title is not a non-blank string`);
  if (typeof url !== 'string') return schema(`${where}.url is not a string`);
  if (!isLinkOnHost(url, host)) return schema(`${where}.url is not an https URL on the board's own host`);

  const TEXT_KEYS = ['workplace_type', 'employment_type', 'employment_type_text'] as const;
  const texts: Record<(typeof TEXT_KEYS)[number], string | null> = { workplace_type: null, employment_type: null, employment_type_text: null };
  for (const key of TEXT_KEYS) {
    const value = optionalText(record[key]);
    if (value === undefined) return schema(`${where}.${key} is not a string`);
    texts[key] = nonBlank(value);
  }

  const location = optionalRecord(record.location);
  if (location === undefined) return schema(`${where}.location is not an object`);
  const place: Record<'city' | 'name', string | null> = { city: null, name: null };
  for (const key of ['city', 'name'] as const) {
    const value = optionalText(location?.[key]);
    if (value === undefined) return schema(`${where}.location.${key} is not a string`);
    place[key] = nonBlank(value);
  }

  const job = optionalRecord(record.job);
  if (job === undefined) return schema(`${where}.job is not an object`);
  const requisition = optionalText(job?.requisition_id);
  if (requisition === undefined) return schema(`${where}.job.requisition_id is not a string`);
  const departmentRecord = optionalRecord(job?.department);
  if (departmentRecord === undefined) return schema(`${where}.job.department is not an object`);
  const departmentName = optionalText(departmentRecord?.name);
  if (departmentName === undefined) return schema(`${where}.job.department.name is not a string`);

  // The description: each body and label a string, null or absent; at least ONE body a string (an explicit "" is a confirmed empty part; all four absent is a feed fault, never an erased description: the
  // commit overwrites the stored text).
  const parts = {} as Record<DescriptionSource, DescriptionPart>;
  let anyBody = false;
  for (const key of ['description', 'key_responsibilities', 'skills_knowledge_expertise', 'benefits'] as const) {
    const html = optionalText(record[key]);
    if (html === undefined) return schema(`${where}.${key} is not a string`);
    const header = optionalText(record[`${key}_header`]);
    if (header === undefined) return schema(`${where}.${key}_header is not a string`);
    if (typeof record[key] === 'string') anyBody = true;
    parts[key] = { html, header };
  }
  if (!anyBody) return schema(`${where}.description, key_responsibilities, skills_knowledge_expertise and benefits are all absent or null`);
  const described = jobDescription(parts);
  if (described.kind === 'unusable') return schema(`${where}.${described.source} has text but none of it is usable (only NUL, lone surrogates or U+FFFD)`);

  // `deadline_at`: null or absent is "no deadline"; a string must be a real ISO 8601 instant (a posting that is closed for applications must never be read as open because its date did not parse).
  let deadlineAt: Date | null = null;
  const deadline = record.deadline_at;
  if (deadline !== undefined && deadline !== null) {
    deadlineAt = typeof deadline === 'string' ? parseInstant(deadline) : null;
    if (deadlineAt === null) return schema(`${where}.deadline_at is not an ISO 8601 instant from 1970 to 9999`);
  }

  return {
    id,
    title,
    url,
    city: place.city,
    locationName: place.name,
    workplaceType: texts.workplace_type,
    employmentType: texts.employment_type,
    employmentTypeText: texts.employment_type_text,
    department: nonBlank(departmentName),
    requisitionId: nonBlank(requisition),
    descriptionText: described.text,
    compensation: readCompensation(record),
    deadlineAt,
  };
}

/** From the body's TEXT. `host` is the board's host: every `url` must be on it. An empty `data` is a valid empty board: the classifier judges it (the suspect rule), not this file. */
export function parseFeed(text: string, host: string): ParseResult<PinpointFeed> {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { kind: 'malformed', message: 'the body is not valid JSON' };
  }
  if (!isRecord(body)) return schema('the body is not an object');
  const data = body.data;
  if (!Array.isArray(data)) return schema('the body has no data array');
  if (data.length > MAX_POSTINGS) return schema(`the data array holds ${data.length} postings, more than the ${MAX_POSTINGS} this adapter reads`);

  const postings: PinpointPosting[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < data.length; index += 1) {
    const entry: unknown = data[index];
    const where = `data[${index}]`;
    if (!isRecord(entry)) return schema(`${where} is not an object`);
    const posting = readPosting(entry, where, host);
    if (isProblem(posting)) return posting;
    if (seen.has(posting.id)) return schema(`${where}.id repeats the id of an earlier posting`);
    seen.add(posting.id);
    postings.push(posting);
  }
  return { kind: 'ok', value: { postings } };
}

/** From the body's BYTES: strict UTF-8 (a byte that is not valid is `malformed`, never a replacement character), one leading byte order mark stripped by the decoder (a second one is not JSON). */
export function parseFeedBytes(bytes: ArrayBuffer | Uint8Array, host: string): ParseResult<PinpointFeed> {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { kind: 'malformed', message: 'the body is not valid UTF-8' };
  }
  return parseFeed(text, host);
}
