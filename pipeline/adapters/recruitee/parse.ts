/**
 * The Recruitee offers API, parsed (D8c). PURE: text in, a typed value or a typed problem out; no
 * request, no clock, no randomness. What the real feed looks like is recorded in `fixtures/README.md`
 * (captured 2026-12-22) and the rules below are the Lead's schema rules (row D8c, decision 2).
 *
 * ONE shape: `GET https://{slug}.recruitee.com/api/offers/` answers an OBJECT `{ "offers": [...] }`, each
 * offer WITH its description (no index-then-detail step, no pagination, no total). A board that does not
 * exist answers `404 application/json` `{"error":"Not Found"}`; an empty board is expected to be
 * `{"offers":[]}` (UNVERIFIED live).
 *
 * A body that is not JSON is `malformed`; JSON of the wrong shape is `schema_changed`, and its message
 * names the first problem by PATH and index and never quotes a value (a value is the feed's text and may
 * be long, private to a posting or hostile). Unknown extra keys are ignored on purpose: a field Recruitee
 * adds must not fail every board. A field we need that disappears does.
 *
 * What is checked HERE and what is not: the TYPE of every field the mapping reads, the id, the strict
 * format of `published_at`, and the presence of at least one description source with usable text or only blank text (D8c-3). The format of `close_at`
 * is NOT a schema rule (decision 2): a close date we cannot read keeps the board healthy and hides that one
 * offer (`listed: false`, see `posting.ts`), because hiding is the safe side of uncertain freshness.
 */
import { offerDescription } from './text.ts';

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/** `salary` as the feed writes it: `min` and `max` are numeric STRINGS (or numbers, or null), `period` and `currency` text or null. Nothing is converted here. */
export interface RecruiteeSalary {
  readonly min: string | number | null;
  readonly max: string | number | null;
  /** `month` seen; `null` seen together with a min and a max (a salary with no period is not presentable). Others UNVERIFIED. */
  readonly period: string | null;
  readonly currency: string | null;
}

/** An offer in the shape the rest of the adapter uses. Every optional text is a string or null. */
export interface RecruiteeOffer {
  /** The offer's numeric id (the posting's external id is `String(id)`). A finite non-negative safe integer. */
  readonly id: number;
  /** `title`, verbatim. */
  readonly title: string;
  /** `careers_url`: the public page of the offer. */
  readonly careersUrl: string;
  /** `careers_apply_url`: the apply page. */
  readonly careersApplyUrl: string;
  /** `status`: `published` on every real offer; other values UNVERIFIED. */
  readonly status: string;
  /** `published_at` strictly parsed, or null when null or absent. */
  readonly publishedAt: Date | null;
  /** `close_at` AS THE FEED WROTE IT (null when null or absent). The mapping reads it against the clock (`closeInstant`). */
  readonly closeAt: string | null;
  readonly department: string | null;
  readonly location: string | null;
  readonly employmentTypeCode: string | null;
  /** The three work-mode booleans, null when absent or null. They are unreliable as one value: the mapping reads them together. */
  readonly remote: boolean | null;
  readonly hybrid: boolean | null;
  readonly onSite: boolean | null;
  /** `locations[].name`, as the feed wrote them (the mapping drops blanks and de-duplicates). An entry with no `name` is not here. */
  readonly locationNames: readonly string[];
  /** `description` and `requirements` (HTML): null when absent or null. At least one of them is a string (parse rule). */
  readonly description: string | null;
  readonly requirements: string | null;
  /** The finished description text (`text.ts`, D8c-3): the usable parts of `description` and `requirements`, or `''` for a confirmed empty one. Never a stored `�`. */
  readonly descriptionText: string;
  readonly salary: RecruiteeSalary | null;
}

/** 1970-01-01T00:00:00.000Z and 9999-12-31T23:59:59.999Z in epoch milliseconds: the instants the core accepts (`rawPosting.ts`). */
export const MIN_TIMESTAMP_MS = 0;
export const MAX_TIMESTAMP_MS = 253_402_300_799_999;

type Problem = { readonly kind: 'schema_changed'; readonly message: string };

const schema = (message: string): Problem => ({ kind: 'schema_changed', message });

const isProblem = (value: unknown): value is Problem => typeof value === 'object' && value !== null && 'kind' in value;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A string, or null when the key is absent or null; `undefined` marks a wrong type (the caller names the path). */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

/** A boolean, or null when the key is absent or null; `undefined` marks a wrong type. */
function optionalBoolean(value: unknown): boolean | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === 'boolean' ? value : undefined;
}

/** A string, a number, or null when absent or null; `undefined` marks a wrong type (a boolean, an object). A JSON number need not be finite here (`1e309` parses to Infinity): the mapping refuses it as a bound (D8c-4), keeping the board healthy. */
function optionalAmount(value: unknown): string | number | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? value : undefined;
}

/** The feed's timestamp: `2026-12-21 13:20:28 UTC` (NOT ISO: a space, no `T`, the word UTC, second precision, always UTC). */
const FEED_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC$/;

/**
 * A strict `YYYY-MM-DD HH:MM:SS UTC` timestamp: a valid calendar date and time, then the instant. Null for
 * anything else (an ISO form, a missing `UTC`, lower case, an impossible date such as 2026-02-30, a leap
 * second `:60`, hour 24), and for an instant outside 1970-01-01 to the end of year 9999 (the range the core
 * stores: a year above 9999 would roll the whole board's commit back in Postgres).
 */
export function parseFeedTimestamp(value: string): Date | null {
  const match = FEED_TIMESTAMP.exec(value);
  if (match === null) return null;
  const [y, mo, d, h, mi, s] = match.slice(1, 7).map(Number);
  if (h > 23 || mi > 59 || s > 59) return null;
  const date = new Date(0);
  // setUTCFullYear keeps years 0 to 99 as written (the `Date.UTC` constructor would read them as 19xx).
  date.setUTCFullYear(y, mo - 1, d);
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null; // 2026-02-30 and the like
  date.setUTCHours(h, mi, s, 0);
  const instant = date.getTime();
  if (!Number.isFinite(instant) || instant < MIN_TIMESTAMP_MS || instant > MAX_TIMESTAMP_MS) return null;
  return date;
}

/** `salary`: only the fields the mapping reads are checked. `where` is the path prefix (`offers[3].salary`). */
function readSalary(record: Record<string, unknown>, where: string): RecruiteeSalary | Problem {
  const min = optionalAmount(record.min);
  if (min === undefined) return schema(`${where}.min is not a string or a finite number`);
  const max = optionalAmount(record.max);
  if (max === undefined) return schema(`${where}.max is not a string or a finite number`);
  const period = optionalText(record.period);
  if (period === undefined) return schema(`${where}.period is not a string`);
  const currency = optionalText(record.currency);
  if (currency === undefined) return schema(`${where}.currency is not a string`);
  return { min, max, period, currency };
}

/**
 * One offer. `where` is the path prefix for messages (`offers[3]`). Returns the offer or the first problem.
 * The text fields are read by one table so every one gets the same rule.
 */
function readOffer(record: Record<string, unknown>, where: string): RecruiteeOffer | Problem {
  const { id, title, careers_url: careersUrl, careers_apply_url: careersApplyUrl, status } = record;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) return schema(`${where}.id is not a non-negative integer`);
  if (typeof title !== 'string' || title.trim() === '') return schema(`${where}.title is not a non-blank string`);
  if (typeof careersUrl !== 'string') return schema(`${where}.careers_url is not a string`);
  if (typeof careersApplyUrl !== 'string') return schema(`${where}.careers_apply_url is not a string`);
  if (typeof status !== 'string') return schema(`${where}.status is not a string`);

  const TEXT_FIELDS = ['published_at', 'close_at', 'department', 'location', 'employment_type_code', 'description', 'requirements'] as const;
  const texts: Record<(typeof TEXT_FIELDS)[number], string | null> = {
    published_at: null, close_at: null, department: null, location: null, employment_type_code: null, description: null, requirements: null,
  };
  for (const field of TEXT_FIELDS) {
    const value = optionalText(record[field]);
    if (value === undefined) return schema(`${where}.${field} is not a string`);
    texts[field] = value;
  }
  // D8b-1 and D8c-8: an offer must carry at least one description source as a STRING (an empty string is a confirmed
  // empty description). Both absent or null is a feed fault, never an erased description: the commit overwrites the stored text.
  if (texts.description === null && texts.requirements === null) {
    return schema(`${where}.description and ${where}.requirements are both absent or null`);
  }
  // D8c-3: a source with text that is only NUL, lone surrogates or U+FFFD, and no usable part beside it, is a feed fault:
  // `''` would erase the stored description and a stored `�` would be false. Blank sources stay a confirmed empty text.
  const described = offerDescription({ description: texts.description, requirements: texts.requirements });
  if (described.kind === 'unusable') return schema(`${where}.${described.source} has text but none of it is usable (only NUL, lone surrogates or U+FFFD)`);

  let publishedAt: Date | null = null;
  if (texts.published_at !== null) {
    publishedAt = parseFeedTimestamp(texts.published_at);
    if (publishedAt === null) return schema(`${where}.published_at is not a "YYYY-MM-DD HH:MM:SS UTC" timestamp from 1970 to the end of year 9999`);
  }

  const flags: Record<'remote' | 'hybrid' | 'on_site', boolean | null> = { remote: null, hybrid: null, on_site: null };
  for (const field of ['remote', 'hybrid', 'on_site'] as const) {
    const value = optionalBoolean(record[field]);
    if (value === undefined) return schema(`${where}.${field} is not a boolean`);
    flags[field] = value;
  }

  // ABSENT and `null` both mean "no places listed" (decision 2: nothing stored is erased by it, unlike a description).
  // Any other type, and a member that is not an object, is a feed change.
  const locationNames: string[] = [];
  const locations = record.locations;
  if (locations !== undefined && locations !== null) {
    if (!Array.isArray(locations)) return schema(`${where}.locations is not an array`);
    for (let index = 0; index < locations.length; index += 1) {
      const entry: unknown = locations[index];
      if (!isRecord(entry)) return schema(`${where}.locations[${index}] is not an object`);
      const name = optionalText(entry.name);
      if (name === undefined) return schema(`${where}.locations[${index}].name is not a string`);
      if (name !== null) locationNames.push(name);
    }
  }

  let salary: RecruiteeSalary | null = null;
  const rawSalary = record.salary;
  if (rawSalary !== undefined && rawSalary !== null) {
    if (!isRecord(rawSalary)) return schema(`${where}.salary is not an object`);
    const read = readSalary(rawSalary, `${where}.salary`);
    if (isProblem(read)) return read;
    salary = read;
  }

  return {
    id,
    title,
    careersUrl,
    careersApplyUrl,
    status,
    publishedAt,
    closeAt: texts.close_at,
    department: texts.department,
    location: texts.location,
    employmentTypeCode: texts.employment_type_code,
    remote: flags.remote,
    hybrid: flags.hybrid,
    onSite: flags.on_site,
    locationNames,
    description: texts.description,
    requirements: texts.requirements,
    descriptionText: described.text,
    salary,
  };
}

function parseJson(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** `GET /api/offers/`. */
export function parseBoard(text: string): ParseResult<readonly RecruiteeOffer[]> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the body is not an object');
  const offers = body.offers;
  if (!Array.isArray(offers)) return schema('the body has no offers array');

  const parsed: RecruiteeOffer[] = [];
  const seen = new Set<number>();
  for (let index = 0; index < offers.length; index += 1) {
    const entry: unknown = offers[index];
    if (!isRecord(entry)) return schema(`offers[${index}] is not an object`);
    const offer = readOffer(entry, `offers[${index}]`);
    if (isProblem(offer)) return offer;
    if (seen.has(offer.id)) return schema(`offers[${index}].id repeats an earlier offer`);
    seen.add(offer.id);
    parsed.push(offer);
  }
  return { kind: 'ok', value: parsed };
}
