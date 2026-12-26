/**
 * The Breezy HR careers list, parsed (D28c). PURE: bytes or text in, a typed value or a typed problem out; no request, no clock, no randomness. What the real feed looks like
 * is recorded in `fixtures/README.md` (captured 2026-12-26 on tenant `mapon`, 17 postings) and the rules below are the Lead's schema rules (row D28c, decision 4).
 *
 * `GET https://{slug}.breezy.hr/json`: a BARE JSON ARRAY of postings (no wrapper, no meta, no total, no pagination seen; a large board is UNVERIFIED). A body that is not
 * JSON is `malformed`; JSON of the wrong shape is `schema_changed`, and its message names the first problem by PATH and index and never quotes a value (a value is the
 * feed's text and may be long, private to a posting or hostile). A 200 that is not our document (HTML, XML, an object, `null`, a string) is never "zero jobs".
 * Unknown extra keys, at the root (there are none on an array) and in a posting, are ignored on purpose: a field Breezy adds must not fail every board. A field we need
 * that disappears, or changes type, does.
 *
 * Per posting REQUIRED: `id` (a non-blank string of `[A-Za-z0-9_-]+`, UNIQUE within the list: the external id; backlog 273 d), `name` (non-blank title), `url` (an `https://` URL on the board's own host
 * `{slug}.breezy.hr` whose path starts with `/p/`; another host is a schema change). Everything else the mapping and the stamp read is optional and, when present, a
 * string (or the object it lives in): `published_date`, `type { id, name }`, `location` and `locations[]` (each with `id`, `city`, `country { name }`, `primary`,
 * `is_remote`), `department`, `salary`. `streetAddress` and any postal data are NEVER READ: no key of this file or of the mapping names them, so they cannot reach a
 * field, a log or a message. `is_remote` is read for what it is (`true`, `false` or "not stated"; a string or other value is "not stated", never a failure: other
 * values are UNVERIFIED).
 *
 * A date is NOT a schema rule here: `published_date` is kept as written and `posting.ts` decides whether it is a real absolute instant not more than one day ahead.
 * `type.name` is the employer's label (`Full-Time`); `type.id` (`fullTime`) is stamped but never mapped as the employment type.
 *
 * The posting count is capped at `MAX_POSTINGS`: a list with more is `schema_changed` (it is not read by halves). A silent truncation by the server cannot be seen
 * (BACKLOG: no large board has been read).
 */
import { fnv1a64 } from '../workday/parse.ts';
import { isLinkOnHost } from '../teamtailor/parse.ts';

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/**
 * The most postings one list may hold and still be read: 1,000. The real board has 17 and Breezy's whole share of UX Jobs' mix was 55 roles (docs/research.md §2.1b,
 * Tier 2b), so 1,000 is far above any employer this source will meet; the cap is there so a list that is not what we think (an unfiltered multi-tenant list, a paginated
 * list whose first page we would take for the board) is refused instead of stored. Over the cap is `schema_changed`, never healthy and never stored. UNVERIFIED: how a
 * large board answers (it may page, filter or truncate without saying so).
 */
export const MAX_POSTINGS = 1_000;

/** One location of a posting, the fields the mapping and the stamp read. `streetAddress` and `postal` data are not here (never read). */
export interface BreezyLocation {
  readonly id: string | null;
  readonly city: string | null;
  /** `country.name` verbatim when non-blank, else null. `Worldwide` is filtered by the mapping (a region word, never stored as a country). */
  readonly country: string | null;
  readonly primary: boolean;
  /** `is_remote` only when it is a boolean; any other value (a string, a number, absent) is null. */
  readonly isRemote: boolean | null;
}

/** One posting, the fields the mapping and the stamp read (everything else in the feed is dropped here). */
export interface BreezyPosting {
  readonly id: string;
  /** `name`: the title, verbatim. */
  readonly name: string;
  /** `url`: the public posting page, which is also where the application starts. */
  readonly url: string;
  /** `published_date` as written when it is a string, else null (the mapping decides whether it is a usable instant). */
  readonly publishedDate: string | null;
  /** `type.id` (`fullTime`), stamped only. */
  readonly typeId: string | null;
  /** `type.name` (`Full-Time`), the vendor's employment label. */
  readonly typeName: string | null;
  /** The posting's locations: `locations[]` when it has items, else `location` when present, else `[]`. */
  readonly locations: readonly BreezyLocation[];
  readonly department: string | null;
  /** `salary`: free text (`€2,400+ / month`), never parsed into pay; stamped so a change is seen. */
  readonly salary: string | null;
  /** The content stamp of the list fields (`listStamp`): never null, never blank. It is `ats_revision`. */
  readonly revision: string;
}

export interface BreezyFeed {
  readonly postings: readonly BreezyPosting[];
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

/** One location object (`location` or an entry of `locations[]`). */
function readLocation(record: Record<string, unknown>, where: string): BreezyLocation | Problem {
  const id = optionalText(record.id);
  if (id === undefined) return schema(`${where}.id is not a string`);
  const city = optionalText(record.city);
  if (city === undefined) return schema(`${where}.city is not a string`);
  const countryRecord = optionalRecord(record.country);
  if (countryRecord === undefined) return schema(`${where}.country is not an object`);
  const country = optionalText(countryRecord?.name);
  if (country === undefined) return schema(`${where}.country.name is not a string`);
  return {
    id: nonBlank(id),
    city: nonBlank(city),
    country: nonBlank(country),
    primary: record.primary === true,
    // Any non-boolean value is "not stated": the real shapes beyond true/false are UNVERIFIED and must not fail the board.
    isRemote: typeof record.is_remote === 'boolean' ? record.is_remote : null,
  };
}

function readPosting(record: Record<string, unknown>, where: string, host: string): Omit<BreezyPosting, 'revision'> | Problem {
  const { id, name, url } = record;
  if (typeof id !== 'string' || id.trim() === '') return schema(`${where}.id is not a non-blank string`);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return schema(`${where}.id is not an id of letters, digits, "_" or "-"`);
  if (typeof name !== 'string' || name.trim() === '') return schema(`${where}.name is not a non-blank string`);
  if (typeof url !== 'string') return schema(`${where}.url is not a string`);
  if (!isLinkOnHost(url, host)) return schema(`${where}.url is not an https URL on the board's own host`);
  if (!new URL(url).pathname.startsWith('/p/')) return schema(`${where}.url is not a /p/ posting path`);

  // The optional texts: a value of another type is a feed change, never "not stated" (except the date and is_remote, which are read for what they are).
  const TEXTS = ['department', 'salary'] as const;
  const texts: Record<(typeof TEXTS)[number], string | null> = { department: null, salary: null };
  for (const key of TEXTS) {
    const value = optionalText(record[key]);
    if (value === undefined) return schema(`${where}.${key} is not a string`);
    texts[key] = nonBlank(value);
  }
  const publishedDate = typeof record.published_date === 'string' ? record.published_date : null;

  const typeRecord = optionalRecord(record.type);
  if (typeRecord === undefined) return schema(`${where}.type is not an object`);
  const typeId = optionalText(typeRecord?.id);
  if (typeId === undefined) return schema(`${where}.type.id is not a string`);
  const typeName = optionalText(typeRecord?.name);
  if (typeName === undefined) return schema(`${where}.type.name is not a string`);

  // `locations[]` is the authoritative list; `location` is read and validated too and used when the list is absent or empty (state the fallback rule in `posting.ts`).
  const listed: BreezyLocation[] = [];
  if (record.locations !== undefined && record.locations !== null) {
    if (!Array.isArray(record.locations)) return schema(`${where}.locations is not an array`);
    for (let index = 0; index < record.locations.length; index += 1) {
      const entry: unknown = record.locations[index];
      if (!isRecord(entry)) return schema(`${where}.locations[${index}] is not an object`);
      const location = readLocation(entry, `${where}.locations[${index}]`);
      if (isProblem(location)) return location;
      listed.push(location);
    }
  }
  const singleRecord = optionalRecord(record.location);
  if (singleRecord === undefined) return schema(`${where}.location is not an object`);
  let single: BreezyLocation | null = null;
  if (singleRecord !== null) {
    const location = readLocation(singleRecord, `${where}.location`);
    if (isProblem(location)) return location;
    single = location;
  }
  const locations = listed.length > 0 ? listed : single === null ? [] : [single];

  return {
    id,
    name,
    url,
    publishedDate,
    typeId: nonBlank(typeId),
    typeName: nonBlank(typeName),
    locations,
    department: texts.department,
    salary: texts.salary,
  };
}

/**
 * The stamp of a list posting's CONTENT (`ats_revision`, what the postings table remembers): built like Workable's and BambooHR's, a 64-bit FNV-1a of the JSON of the
 * fields plus its length, prefixed with a version (`pipeline/adapters` may not import `node:crypto`; the stamp is only compared with the stored stamp of the SAME
 * posting). It covers the list fields that can change: `id`, `name`, `url`, `published_date`, `type.id`, every location's `id`, `city`, `country` and `is_remote`,
 * `department` and `salary`. It does NOT cover `type.name`, `friendly_id`, `company`, the location's `name`, `primary` or `streetAddress` (never read). It is NEVER
 * null and does not depend on any clock. Always 3 to 40 characters (the column allows 256).
 */
export const STAMP_VERSION = 'br1';

export function listStamp(item: Omit<BreezyPosting, 'revision'>): string {
  const content = JSON.stringify([
    item.id,
    item.name,
    item.url,
    item.publishedDate ?? '',
    item.typeId ?? '',
    item.locations.map((location) => [
      location.id ?? '',
      location.city ?? '',
      location.country ?? '',
      location.isRemote === null ? '' : location.isRemote ? 'true' : 'false',
    ]),
    item.department ?? '',
    item.salary ?? '',
  ]);
  return `${STAMP_VERSION}:${content.length.toString(36)}:${fnv1a64(content)}`;
}

/** From the body's TEXT. `host` is the board's host: every `url` must be on it. An empty array is a valid empty board: the classifier judges it (the suspect rule), not this file. */
export function parseFeed(text: string, host: string): ParseResult<BreezyFeed> {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { kind: 'malformed', message: 'the body is not valid JSON' };
  }
  if (!Array.isArray(body)) return schema('the body is not an array');
  if (body.length > MAX_POSTINGS) return schema(`the body holds ${body.length} postings, more than the ${MAX_POSTINGS} this adapter reads`);

  const postings: BreezyPosting[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < body.length; index += 1) {
    const entry: unknown = body[index];
    const where = `postings[${index}]`;
    if (!isRecord(entry)) return schema(`${where} is not an object`);
    const posting = readPosting(entry, where, host);
    if (isProblem(posting)) return posting;
    if (seen.has(posting.id)) return schema(`${where}.id repeats the id of an earlier posting`);
    seen.add(posting.id);
    postings.push({ ...posting, revision: listStamp(posting) });
  }
  return { kind: 'ok', value: { postings } };
}

/** From the body's BYTES: strict UTF-8 (a byte that is not valid is `malformed`, never a replacement character), one leading byte order mark stripped by the decoder (a second one is not JSON). */
export function parseFeedBytes(bytes: ArrayBuffer | Uint8Array, host: string): ParseResult<BreezyFeed> {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { kind: 'malformed', message: 'the body is not valid UTF-8' };
  }
  return parseFeed(text, host);
}
