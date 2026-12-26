/**
 * The BambooHR careers feed, parsed (D28b). PURE: text in, a typed value or a typed problem out; no request, no clock, no randomness. What the real feed looks like is recorded in `fixtures/README.md`
 * (captured 2026-12-25 on tenant `avolution`, 2 postings) and the rules below are the Lead's schema rules (row D28b, decision 5).
 *
 * Two shapes:
 * - the LIST (`GET https://{slug}.bamboohr.com/careers/list`): an OBJECT `{ meta: { totalCount }, result: [ ... ] }`. No description, no date, no URL, no pagination seen (behaviour on a large board is UNVERIFIED).
 *   A list item needs `id` (a non-blank string of `[A-Za-z0-9_-]+`, UNIQUE within the list: the external id; anything else is refused before a detail URL is built, backlog 272 d) and `jobOpeningName` (non-blank); the other fields the mapping and the stamp read are, when present, a string or null (a value
 *   of another type is a schema change: the feed changed), except `isRemote` and `locationType`, whose real values beyond the captured ones are UNVERIFIED: they are read for what they are (`isRemote` is `true`, `false`
 *   or "not stated"; anything else is "not stated"; `locationType` is a string or a number, else null) and never fail the board.
 * - the DETAIL (`GET https://{slug}.bamboohr.com/careers/{id}/detail`): `result.jobOpening`, an object with a `jobOpeningStatus` and a `description` (a string of HTML). The sibling `result.formFields` (the
 *   application form) is NEVER READ: no key of this file or of the mapping names it, so it cannot reach a field, a log or a message. `compensation` (null on both captures) and `minimumExperience` are not read either.
 *
 * A body that is not JSON is `malformed`; JSON of the wrong shape is `schema_changed`, and its message names the first problem by PATH and index and never quotes a value (a value is the feed's text and may
 * be long, private to a posting or hostile). A 200 that is not our document (a bare array, an object without `result`) is never "zero jobs".
 *
 * The posting count is capped at `MAX_POSTINGS`: a list with more is `schema_changed` (it is not read by halves). A silent truncation by the server cannot be seen (BACKLOG: no large board has been read).
 * `meta.totalCount` is checked by the ADAPTER against the number of unique ids (`BambooHrList.total` and `items.length`): a mismatch is an incomplete run, never healthy.
 */
import { jobDescription } from '../workday/description.ts';
import { fnv1a64 } from '../workday/parse.ts';

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/**
 * The most postings one list may hold and still be read: 1,000. The real board has 2 and BambooHR's whole share of UX Jobs' mix was 100 roles over many tenants (docs/research.md §2.1b, Tier 2b), so 1,000 is far
 * above any employer this source will meet; the cap is there so a list that is not what we think (an unfiltered multi-tenant list, a paginated list whose first page we would take for the board) is refused instead
 * of stored. Over the cap is `schema_changed`, never healthy and never stored. UNVERIFIED: how a large board answers (it may page, filter or truncate without saying so).
 */
export const MAX_POSTINGS = 1_000;

/** The only status that is a public job. Every other value (UNVERIFIED live: `Draft`, `Closed`, `Filled` ...) is "not open", compared without case and without surrounding white space. */
export const OPEN_STATUS = 'open';

/** Is the posting open at the detail's word? */
export const isOpen = (status: string): boolean => status.trim().toLowerCase() === OPEN_STATUS;

/** One list item, the fields the mapping and the stamp read (everything else in the list is dropped here). */
export interface BambooHrListItem {
  /** `id`: the posting's own id (a small integer written as a string, unique per tenant, NOT globally). */
  readonly id: string;
  readonly name: string;
  readonly departmentId: string | null;
  readonly departmentLabel: string | null;
  readonly employmentStatusLabel: string | null;
  /** `employmentType` verbatim when a non-blank string (null on the two captures), else null. */
  readonly employmentType: string | null;
  /** `location.city` and `location.state`. */
  readonly city: string | null;
  readonly state: string | null;
  /** `atsLocation.country`, `.state`, `.province`, `.city`. */
  readonly atsCountry: string | null;
  readonly atsState: string | null;
  readonly atsProvince: string | null;
  readonly atsCity: string | null;
  /** `true` or `false` when the list says so; null for null, absent and every other value (UNVERIFIED beyond the captured `null`). */
  readonly isRemote: boolean | null;
  /** `locationType` as text (`"1"`, `"2"` seen; the meaning is UNVERIFIED and it is never mapped, only stamped). */
  readonly locationType: string | null;
  /** The content stamp of what the list shows of this posting (`listStamp`): never null, never blank. It is `ats_revision` and what `FetchContext.known` compares. */
  readonly revision: string;
}

export interface BambooHrList {
  readonly items: readonly BambooHrListItem[];
  /** `meta.totalCount`, a non-negative integer. The adapter compares it with `items.length`. */
  readonly total: number;
}

/** The detail of one posting, the fields the mapping reads. */
export interface BambooHrDetail {
  /** `jobOpeningStatus` verbatim (`Open` seen; every other value is UNVERIFIED and means "not open" for the mapping). */
  readonly status: string;
  /** `jobOpeningName` verbatim when non-blank, else null (the mapping then uses the list's). */
  readonly name: string | null;
  /** `jobOpeningShareUrl` when a string, else null; `posting.ts` decides whether it is the posting's own public URL. */
  readonly shareUrl: string | null;
  readonly departmentLabel: string | null;
  readonly employmentStatusLabel: string | null;
  /** `location.city` and `location.addressCountry`. */
  readonly city: string | null;
  readonly addressCountry: string | null;
  /** `atsLocation.city` and `atsLocation.country`. */
  readonly atsCity: string | null;
  readonly atsCountry: string | null;
  /** `datePosted` as written when a string, else null; `posting.ts` reads it as a day. */
  readonly datePosted: string | null;
  /** The finished description (`workday/description.ts`), cut to 100,000 characters, or `''` for a confirmed empty one. */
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

/** An object, or null when absent or null; `undefined` marks a wrong type. */
function optionalRecord(value: unknown): Record<string, unknown> | null | undefined {
  if (value === undefined || value === null) return null;
  return isRecord(value) ? value : undefined;
}

/** The text fields of one nested object (`location`, `atsLocation`), each a string or null; the first wrong type is a problem naming its path. */
function readTexts<K extends string>(record: Record<string, unknown> | null, keys: readonly K[], where: string): Record<K, string | null> | Problem {
  const texts = {} as Record<K, string | null>;
  for (const key of keys) {
    const value = optionalText(record?.[key]);
    if (value === undefined) return schema(`${where}.${key} is not a string`);
    texts[key] = nonBlank(value);
  }
  return texts;
}

/** A scalar the feed may write as a string or as a number, as text; null for anything else (never a reason to fail the board). */
function scalarText(value: unknown): string | null {
  if (typeof value === 'string') return nonBlank(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/**
 * The stamp of a list item's CONTENT (`ats_revision`, what `FetchContext.known` compares), built like Workable's and Workday's: a 64-bit FNV-1a of the JSON of the fields, its length, and a version prefix
 * (`pipeline/adapters` may not import `node:crypto`; the stamp is only compared with the stored stamp of the SAME posting). It covers `id`, `jobOpeningName`, `departmentId`, `departmentLabel`,
 * `employmentStatusLabel`, `employmentType`, `location.city` and `.state`, `atsLocation.country`, `.state`, `.province` and `.city`, `isRemote` (true, false or null) and `locationType`, each VERBATIM
 * (`''` for null), so a change in anything the list shows refetches the detail and rewrites the posting. It is NEVER null and does not depend on any date: the feed has no updated date. It does NOT cover the
 * description, the posted date, the share URL, the detail's own location fields or the status (detail only): an EDIT of those with an unchanged list stays unseen until the list changes (backlog, as 251 b
 * for Workable). Always 3 to 40 characters (the column allows 256).
 */
export const STAMP_VERSION = 'b1';

export function listStamp(item: Omit<BambooHrListItem, 'revision'>): string {
  const content = JSON.stringify([
    item.id,
    item.name,
    item.departmentId ?? '',
    item.departmentLabel ?? '',
    item.employmentStatusLabel ?? '',
    item.employmentType ?? '',
    item.city ?? '',
    item.state ?? '',
    item.atsCountry ?? '',
    item.atsState ?? '',
    item.atsProvince ?? '',
    item.atsCity ?? '',
    item.isRemote === null ? '' : item.isRemote ? 'true' : 'false',
    item.locationType ?? '',
  ]);
  return `${STAMP_VERSION}:${content.length.toString(36)}:${fnv1a64(content)}`;
}

function readItem(record: Record<string, unknown>, where: string): BambooHrListItem | Problem {
  const { id, jobOpeningName: name } = record;
  if (typeof id !== 'string' || id.trim() === '') return schema(`${where}.id is not a non-blank string`);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return schema(`${where}.id is not an id of letters, digits, "_" or "-"`);
  if (typeof name !== 'string' || name.trim() === '') return schema(`${where}.jobOpeningName is not a non-blank string`);

  const labels = readTexts(record, ['departmentLabel', 'employmentStatusLabel', 'employmentType'] as const, where);
  if (isProblem(labels)) return labels;

  const location = optionalRecord(record.location);
  if (location === undefined) return schema(`${where}.location is not an object`);
  const place = readTexts(location, ['city', 'state'] as const, `${where}.location`);
  if (isProblem(place)) return place;

  const atsLocation = optionalRecord(record.atsLocation);
  if (atsLocation === undefined) return schema(`${where}.atsLocation is not an object`);
  const atsPlace = readTexts(atsLocation, ['country', 'state', 'province', 'city'] as const, `${where}.atsLocation`);
  if (isProblem(atsPlace)) return atsPlace;

  const item: Omit<BambooHrListItem, 'revision'> = {
    id,
    name,
    departmentId: scalarText(record.departmentId),
    departmentLabel: labels.departmentLabel,
    employmentStatusLabel: labels.employmentStatusLabel,
    employmentType: labels.employmentType,
    city: place.city,
    state: place.state,
    atsCountry: atsPlace.country,
    atsState: atsPlace.state,
    atsProvince: atsPlace.province,
    atsCity: atsPlace.city,
    isRemote: typeof record.isRemote === 'boolean' ? record.isRemote : null,
    locationType: scalarText(record.locationType),
  };
  return { ...item, revision: listStamp(item) };
}

/** `GET /careers/list`. An empty `result` with `totalCount` 0 is a valid empty board: the classifier judges it (the suspect rule), not this file. */
export function parseList(text: string): ParseResult<BambooHrList> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the list body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the list body is not an object');
  const meta = body.meta;
  if (!isRecord(meta)) return schema('the list body has no meta object');
  const total = meta.totalCount;
  if (typeof total !== 'number' || !Number.isInteger(total) || total < 0) return schema('meta.totalCount is not a non-negative integer');
  const result = body.result;
  if (!Array.isArray(result)) return schema('the list body has no result array');
  if (result.length > MAX_POSTINGS) return schema(`the result array holds ${result.length} postings, more than the ${MAX_POSTINGS} this adapter reads`);

  const items: BambooHrListItem[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < result.length; index += 1) {
    const entry: unknown = result[index];
    const where = `result[${index}]`;
    if (!isRecord(entry)) return schema(`${where} is not an object`);
    const item = readItem(entry, where);
    if (isProblem(item)) return item;
    if (seen.has(item.id)) return schema(`${where}.id repeats the id of an earlier posting`);
    seen.add(item.id);
    items.push(item);
  }
  return { kind: 'ok', value: { items, total } };
}

/** `GET /careers/{id}/detail`. The status is read, not judged: `posting.ts` and the adapter decide what a status other than `Open` means. */
export function parseDetail(text: string): ParseResult<BambooHrDetail> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the detail body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the detail body is not an object');
  const result = body.result;
  if (!isRecord(result)) return schema('the detail body has no result object');
  const opening = result.jobOpening;
  if (!isRecord(opening)) return schema('result.jobOpening is not an object');
  const status = opening.jobOpeningStatus;
  if (typeof status !== 'string' || status.trim() === '') return schema('result.jobOpening.jobOpeningStatus is not a non-blank string');
  // A posting that is not open is never built (principle 1), so nothing else of its detail is read: the shape of a closed posting was never captured (UNVERIFIED) and must not fail the board.
  if (!isOpen(status)) {
    return { kind: 'ok', value: { status, name: null, shareUrl: null, departmentLabel: null, employmentStatusLabel: null, city: null, addressCountry: null, atsCity: null, atsCountry: null, datePosted: null, descriptionText: '' } };
  }

  // The description: a string (an explicit "" is a confirmed empty one); absent or null is a feed fault, never an erased description (the commit overwrites the stored text).
  const description = opening.description;
  if (typeof description !== 'string') return schema('result.jobOpening.description is not a string');
  const described = jobDescription(description);
  if (described.kind === 'unusable') return schema('result.jobOpening.description has text but none of it is usable (only NUL, lone surrogates or U+FFFD)');

  const texts = readTexts(opening, ['jobOpeningName', 'jobOpeningShareUrl', 'departmentLabel', 'employmentStatusLabel'] as const, 'result.jobOpening');
  if (isProblem(texts)) return texts;

  const location = optionalRecord(opening.location);
  if (location === undefined) return schema('result.jobOpening.location is not an object');
  const place = readTexts(location, ['city', 'addressCountry'] as const, 'result.jobOpening.location');
  if (isProblem(place)) return place;

  const atsLocation = optionalRecord(opening.atsLocation);
  if (atsLocation === undefined) return schema('result.jobOpening.atsLocation is not an object');
  const atsPlace = readTexts(atsLocation, ['city', 'country'] as const, 'result.jobOpening.atsLocation');
  if (isProblem(atsPlace)) return atsPlace;

  return {
    kind: 'ok',
    value: {
      status,
      name: texts.jobOpeningName,
      shareUrl: texts.jobOpeningShareUrl,
      departmentLabel: texts.departmentLabel,
      employmentStatusLabel: texts.employmentStatusLabel,
      city: place.city,
      addressCountry: place.addressCountry,
      atsCity: atsPlace.city,
      atsCountry: atsPlace.country,
      datePosted: typeof opening.datePosted === 'string' ? opening.datePosted : null,
      descriptionText: described.text,
    },
  };
}
