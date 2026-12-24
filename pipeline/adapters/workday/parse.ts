/**
 * The Workday career-site JSON, parsed (D26d). PURE: text in, a typed value or a typed problem out; no request, no clock, no
 * randomness. The shapes are the field list of research §2.1c (S3i, ONE live list page and ONE live detail of one tenant,
 * 2026-12-24); everything that is only secondary-sourced is UNVERIFIED and is said so in `fixtures/README.md`.
 *
 * Two shapes:
 * - the LIST (`POST /wday/cxs/{tenant}/{site}/jobs`): `{ total, jobPostings: [...], facets, userAuthenticated }`, a posting WITHOUT its
 *   description: `title`, `externalPath`, `locationsText`, `postedOn` (a RELATIVE phrase, never a date), `bulletFields` (the requisition id);
 * - the DETAIL (`GET /wday/cxs/{tenant}/{site}{externalPath}`): `{ jobPostingInfo, hiringOrganization, similarJobs, userAuthenticated }`, with the
 *   description (`jobPostingInfo.jobDescription`, HTML).
 *
 * A body that is not JSON is `malformed`; JSON of the wrong shape is `schema_changed`, and its message names the first problem by PATH
 * and index and never quotes a value (a value is the feed's text and may be long, private to a posting or hostile). Unknown extra keys are
 * ignored on purpose (a field Workday adds must not fail every tenant). A field we need that disappears does: in particular a `null` or
 * missing `jobPostings` is `schema_changed`, NEVER an empty board (a board with nothing is `total: 0` and `jobPostings: []`).
 *
 * `postedOn`, `startDate`, `hiringOrganization`, `similarJobs`, `canApply` and the rest are never trusted and never turned into a fact here.
 */
import { checkUrl } from '../../core/url.ts';
import { jobDescription } from './description.ts';

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/** The most characters of `externalPath` (it goes into a URL we request). */
export const MAX_EXTERNAL_PATH_LENGTH = 512;
/** The most postings one list page may carry: we ask for 20, a page of more than this is not the shape we know. */
export const MAX_PAGE_ITEMS = 100;
/** The longest posted-date phrase stored (the core's `LIMITS.postedRaw`, the column's limit); a longer one is "not stated", never a failure. */
export const MAX_POSTED_RAW_LENGTH = 200;

/** One posting of a list page, in the shape the rest of the adapter uses. */
export interface WorkdayListItem {
  readonly title: string;
  /** `/job/{place}/{title-slug}_{requisition}`: unique per posting, the key of the paginated total check and of the detail URL. */
  readonly externalPath: string;
  /** `locationsText` verbatim; null when absent, null or blank ("Not stated"). */
  readonly locationsText: string | null;
  /** `postedOn` verbatim, the feed's RELATIVE phrase; null when absent, null or blank. Never a date. */
  readonly postedOn: string | null;
  /** The strings of `bulletFields`, in order (the first is the requisition id); `[]` when absent. */
  readonly bulletFields: readonly string[];
  /** The requisition id the list carries: `bulletFields[0]` when non-blank, else the number inside `externalPath`; null when neither. */
  readonly listId: string | null;
}

export interface WorkdayListPage {
  /** The feed's `total`: how many postings it says it lists. */
  readonly total: number;
  readonly items: readonly WorkdayListItem[];
}

export interface WorkdayDetail {
  /** `jobPostingInfo.title`; null when absent, null or blank (the list's title is used then). */
  readonly title: string | null;
  /** `jobPostingInfo.location` verbatim; null when absent, null or blank. */
  readonly location: string | null;
  /** `jobPostingInfo.timeType` verbatim; null when absent, null or blank. */
  readonly timeType: string | null;
  /** `jobPostingInfo.jobReqId`; null when absent, null or blank. */
  readonly jobReqId: string | null;
  /** `jobPostingInfo.externalUrl` (it passed the core URL check); null when absent, null or blank. */
  readonly externalUrl: string | null;
  /** The distinct, non-blank descriptors of `jobRequisitionLocation` and `country`, in that order. */
  readonly locationNames: readonly string[];
  /** The finished description text (`description.ts`): `''` for a confirmed empty one. Never a stored U+FFFD. */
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

/** A string, or null when the key is absent, null or blank; `undefined` marks a wrong type (the caller names the path). */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return undefined;
  return value.trim() === '' ? null : value;
}

/**
 * An `externalPath` is spliced into a URL we request, so it is checked as strictly as a path can be: it starts with exactly one `/`, has
 * no query, fragment, backslash, white space or control character, only RFC 3986 path characters, no dot segment and no encoded `.`, `/` or `\`
 * (a server may decode them), no empty segment, and is at most `MAX_EXTERNAL_PATH_LENGTH` long.
 */
const PATH_CHARACTERS = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%]+(?:\/[A-Za-z0-9\-._~!$&'()*+,;=:@%]+)*$/;
const ENCODED_SEPARATORS = /%(?:2e|2f|5c)/i;

export function isSafeExternalPath(path: string): boolean {
  if (path.length > MAX_EXTERNAL_PATH_LENGTH) return false;
  if (!PATH_CHARACTERS.test(path)) return false;
  if (ENCODED_SEPARATORS.test(path)) return false;
  return !path.split('/').some((segment) => segment === '.' || segment === '..');
}

/**
 * The requisition number inside an `externalPath`: the text after the last `_` of the last segment (`/job/Eindhoven/Role_R-123` is `R-123`);
 * null when there is none. A fallback only: the id the posting is stored under is the detail's `jobReqId`, else `bulletFields[0]`, else this.
 */
export function requisitionFromPath(path: string): string | null {
  const last = path.slice(path.lastIndexOf('/') + 1);
  const match = /_([A-Za-z0-9][A-Za-z0-9-]{0,127})$/.exec(last);
  return match === null ? null : match[1];
}

/** One posting of a list page. `where` is the path prefix for messages (`jobPostings[3]`). */
function readItem(record: Record<string, unknown>, where: string): WorkdayListItem | Problem {
  const { title, externalPath } = record;
  if (typeof title !== 'string' || title.trim() === '') return schema(`${where}.title is not a non-blank string`);
  if (typeof externalPath !== 'string' || !isSafeExternalPath(externalPath)) return schema(`${where}.externalPath is not a safe path`);
  const locationsText = optionalText(record.locationsText);
  if (locationsText === undefined) return schema(`${where}.locationsText is not a string`);
  const postedOn = optionalText(record.postedOn);
  if (postedOn === undefined) return schema(`${where}.postedOn is not a string`);

  // Array-or-ABSENT: a null array is a schema change (a null must never erase what is stored).
  const bullets = record.bulletFields;
  const bulletFields: string[] = [];
  if (bullets !== undefined) {
    if (!Array.isArray(bullets)) return schema(`${where}.bulletFields is not an array`);
    for (let index = 0; index < bullets.length; index += 1) {
      const bullet: unknown = bullets[index];
      if (typeof bullet !== 'string') return schema(`${where}.bulletFields[${index}] is not a string`);
      bulletFields.push(bullet);
    }
  }
  const first = bulletFields[0];
  const listId = first !== undefined && first.trim() !== '' ? first : requisitionFromPath(externalPath);
  return { title, externalPath, locationsText, postedOn, bulletFields, listId };
}

/** `POST /wday/cxs/{tenant}/{site}/jobs`. */
export function parseListPage(text: string): ParseResult<WorkdayListPage> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the list body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the list body is not an object');
  const total = body.total;
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) return schema('total is not a non-negative integer');
  const postings = body.jobPostings;
  if (!Array.isArray(postings)) return schema('jobPostings is not an array'); // missing and null land here: never an empty board
  if (postings.length > MAX_PAGE_ITEMS) return schema(`jobPostings has more than ${MAX_PAGE_ITEMS} entries`);

  const items: WorkdayListItem[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < postings.length; index += 1) {
    const entry: unknown = postings[index];
    if (!isRecord(entry)) return schema(`jobPostings[${index}] is not an object`);
    const item = readItem(entry, `jobPostings[${index}]`);
    if (isProblem(item)) return item;
    if (seen.has(item.externalPath)) return schema(`jobPostings[${index}].externalPath repeats an earlier posting of the page`);
    seen.add(item.externalPath);
    items.push(item);
  }
  return { kind: 'ok', value: { total, items } };
}

/** The `descriptor` of an object that may carry one: null when the object or the key is absent or null or blank; `undefined` marks a wrong type. */
function descriptorOf(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return undefined;
  return optionalText(value.descriptor);
}

/** `GET /wday/cxs/{tenant}/{site}{externalPath}`. The caller checks the id against the list's. */
export function parseDetail(text: string): ParseResult<WorkdayDetail> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the detail body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the detail body is not an object');
  const info = body.jobPostingInfo;
  if (!isRecord(info)) return schema('jobPostingInfo is not an object');

  const title = optionalText(info.title);
  if (title === undefined) return schema('jobPostingInfo.title is not a string');
  const location = optionalText(info.location);
  if (location === undefined) return schema('jobPostingInfo.location is not a string');
  const timeType = optionalText(info.timeType);
  if (timeType === undefined) return schema('jobPostingInfo.timeType is not a string');
  const jobReqId = optionalText(info.jobReqId);
  if (jobReqId === undefined) return schema('jobPostingInfo.jobReqId is not a string');
  const externalUrl = optionalText(info.externalUrl);
  if (externalUrl === undefined) return schema('jobPostingInfo.externalUrl is not a string');
  if (externalUrl !== null && checkUrl(externalUrl) !== null) return schema('jobPostingInfo.externalUrl is not a usable URL');

  const requisition = descriptorOf(info.jobRequisitionLocation);
  if (requisition === undefined) return schema('jobPostingInfo.jobRequisitionLocation is not an object with a string descriptor');
  const country = descriptorOf(info.country);
  if (country === undefined) return schema('jobPostingInfo.country is not an object with a string descriptor');
  const locationNames = [...new Set([requisition, country].filter((name): name is string => name !== null))];

  // The description is REQUIRED as a string (an explicit "" is a confirmed empty one): a missing key or a null is a feed change we do
  // not understand, never an empty description (a changed posting must never lose its stored text because a key went missing).
  const html = info.jobDescription;
  if (typeof html !== 'string') return schema('jobPostingInfo.jobDescription is not a string');
  const described = jobDescription(html);
  if (described.kind === 'unusable') return schema('jobPostingInfo.jobDescription has no usable text');

  return { kind: 'ok', value: { title, location, timeType, jobReqId, externalUrl, locationNames, descriptionText: described.text } };
}

/**
 * The stamp of a list posting's CONTENT (`ats_revision`, what `FetchContext.known` compares): the title, the places and the path. It leaves
 * out `postedOn` on purpose: that phrase changes every day for every young posting, and a stamp that moved with it would refetch every
 * detail every day. A 64-bit FNV-1a of the JSON of those three values (plus its length), prefixed with a version: `pipeline/adapters`
 * may not import `node:crypto`, and a stamp only has to tell "the same list entry" from "another" (it is compared with the stored
 * stamp of the SAME posting, never trusted as an identity). Always 3 to 40 characters, never blank.
 */
export const LIST_STAMP_VERSION = 'w1';

export function fnv1a64(text: string): string {
  let high = 0xcbf29ce4;
  let low = 0x84222325;
  for (let index = 0; index < text.length; index += 1) {
    low = (low ^ text.charCodeAt(index)) >>> 0;
    // multiply the 64-bit state by the FNV prime 0x100000001b3 (high 0x100, low 0x1b3), keeping 64 bits
    const lowProduct = low * 0x1b3;
    const carry = Math.floor(lowProduct / 0x1_0000_0000);
    const newLow = lowProduct >>> 0;
    high = (Math.imul(high, 0x1b3) + low * 0x100 + carry) >>> 0;
    low = newLow;
  }
  return `${high.toString(16).padStart(8, '0')}${low.toString(16).padStart(8, '0')}`;
}

export function listStamp(item: Pick<WorkdayListItem, 'title' | 'locationsText' | 'externalPath'>): string {
  const content = JSON.stringify([item.title, item.locationsText, item.externalPath]);
  return `${LIST_STAMP_VERSION}:${content.length.toString(36)}:${fnv1a64(content)}`;
}
