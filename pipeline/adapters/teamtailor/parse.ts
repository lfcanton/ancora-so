/**
 * One page of the Teamtailor RSS feed, parsed (D26b). PURE: text in, a typed value or a typed problem out; no request, no clock, no randomness. What the real feed looks like is recorded in
 * `fixtures/README.md` (captured 2026-12-25); the rules below are the Lead's (row D26b, decisions 3 and 5).
 *
 * ONE shape: `GET https://{slug}.teamtailor.com/jobs.rss?offset={N}&per_page=100` answers `<rss version="2.0" xmlns:tt="https://teamtailor.com/locations">` with exactly one `<channel>`
 * holding one `<item>` per job, each WITH its description (no detail step, no total). A channel with no item is a valid EMPTY page (live-confirmed past the end of a 7-job board): it is how
 * the end of the list looks, and the adapter (`adapter.ts`) decides what a short or empty page means. The XML layer (`xml.ts`) refuses everything that is not well-formed, a DOCTYPE, a
 * processing instruction, a non-UTF-8 declaration and the guards; this file reads the tree it builds.
 *
 * A body that is not XML is `malformed`; a well-formed document of the wrong shape is `schema_changed`, and its message names the first problem by PATH and index and never quotes a value (a value
 * is the feed's text and may be long, private to a posting or hostile). Unknown extra elements are ignored on purpose (`tt:role` is read by nobody: its meaning is unverified): a field Teamtailor
 * adds must not fail every board. A field we need that disappears does.
 *
 * What is checked HERE: the root (`rss`, `version="2.0"`), exactly ONE channel, text or a stray element where the feed has none; per item `guid` (non-blank, once), `title` (non-blank, once),
 * `link` (an `https://` URL on the board's own host, no credentials and no port, once), `pubDate` (RFC 822, strict, once: `parsePubDate`), `description` (the element must exist, once; its text may be empty:
 * `text.ts`), `remoteStatus` and `tt:department` (at most once each), `tt:locations` (once; it may be empty, as it is for the fully remote jobs), each `tt:location` and its five parts; a repeated
 * `guid`; more than `PAGE_SIZE` items (the page was asked at 100: a feed that ignores `per_page` would make every later page repeat the first).
 */
import { itemDescription } from './text.ts';
import { decodeUtf8, readXml, ROOT_NAME, type XmlNode } from './xml.ts';
import { trimXmlSpace } from '../personio/parse.ts';

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/** The page size we ask for (`per_page`): 100 is the vendor's own default ("the first 100 jobs"); a page with MORE items than this is a schema change. */
export const PAGE_SIZE = 100;

/** One `tt:location`: every part is a trimmed non-blank text or null. */
export interface TeamtailorLocation {
  readonly name: string | null;
  readonly address: string | null;
  readonly zip: string | null;
  readonly city: string | null;
  readonly country: string | null;
}

/** An item in the shape the rest of the adapter uses. */
export interface TeamtailorItem {
  /** `guid`: a UUID, `isPermaLink` false; the posting's external id. It is NOT the number in the link (see `posting.ts`). */
  readonly guid: string;
  /** `title`, verbatim (entities decoded by the XML layer; a leading or trailing space stays). */
  readonly title: string;
  /** `link`: the public job page (`https://{host}/jobs/{id}-{slug}`), which is also where the application starts. */
  readonly link: string;
  /** `pubDate` as an instant, strictly parsed. */
  readonly pubDate: Date;
  /** `remoteStatus` trimmed, verbatim (`none`, `fully`, `hybrid` seen), or null when absent or blank. */
  readonly remoteStatus: string | null;
  readonly locations: readonly TeamtailorLocation[];
  /** `tt:department` verbatim, or null when absent or blank. */
  readonly department: string | null;
  /** The finished description text (`text.ts`): never a stored U+FFFD, `''` for a confirmed empty description. */
  readonly descriptionText: string;
}

export interface TeamtailorPage {
  readonly items: readonly TeamtailorItem[];
}

/** 1970-01-01T00:00:00.000Z and 9999-12-31T23:59:59.999Z in epoch milliseconds: the instants the core accepts (`rawPosting.ts`). */
export const MIN_TIMESTAMP_MS = 0;
export const MAX_TIMESTAMP_MS = 253_402_300_799_999;

type Problem = { readonly kind: 'schema_changed'; readonly message: string };
const schema = (message: string): Problem => ({ kind: 'schema_changed', message });
const isProblem = (value: unknown): value is Problem => typeof value === 'object' && value !== null && 'kind' in value;

/** The English weekday and month abbreviations of RFC 822, indexed by `Date#getUTCDay` and `Date#getUTCMonth`. Case-sensitive: the feed writes them exactly so. */
export const WEEKDAYS: readonly string[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTHS: readonly string[] = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The zone words accepted besides a numeric offset (`+0100`): all are UTC. The US zone names (`EST`) are ambiguous and are NOT accepted. */
export const ZONE_WORDS: Readonly<Record<string, number>> = { GMT: 0, UT: 0, Z: 0 };

const RFC_822 = /^([A-Za-z]{3}), (\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-]\d{4}|[A-Z]{1,3})$/;

/**
 * A strict RFC 822 date (`Tue, 22 Dec 2026 11:16:33 +0100`) as the instant it names: the weekday must be one of the table and AGREE with the written date; the day, hour, minute and second must exist
 * (no `31 Feb`, no leap second); the zone is `+hhmm`/`-hhmm` (at most 23:59) or one of `ZONE_WORDS`; the offset is applied. Null for anything else, and for an instant outside 1970-01-01 to the end of year 9999
 * (the range the core stores: a year above 9999 would roll the whole board's commit back in Postgres). A date in ISO form is not RFC 822 and is null.
 */
export function parsePubDate(value: string): Date | null {
  const match = RFC_822.exec(value);
  if (match === null) return null;
  const [, weekday, dayText, monthName, yearText, hourText, minuteText, secondText, zone] = match;
  const month = MONTHS.indexOf(monthName);
  if (month === -1 || !WEEKDAYS.includes(weekday)) return null;
  const [year, day, hour, minute, second] = [yearText, dayText, hourText, minuteText, secondText].map(Number);
  if (hour > 23 || minute > 59 || second > 59) return null;
  const date = new Date(0);
  // setUTCFullYear keeps years 0 to 99 as written (the `Date.UTC` constructor would read them as 19xx).
  date.setUTCFullYear(year, month, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null; // 31 Feb and the like
  if (WEEKDAYS[date.getUTCDay()] !== weekday) return null; // the weekday must be the written date's own
  date.setUTCHours(hour, minute, second, 0);
  let offsetMinutes: number;
  if (zone[0] === '+' || zone[0] === '-') {
    const [offsetHours, offsetMins] = [Number(zone.slice(1, 3)), Number(zone.slice(3, 5))];
    if (offsetHours > 23 || offsetMins > 59) return null;
    offsetMinutes = (zone[0] === '-' ? -1 : 1) * (offsetHours * 60 + offsetMins);
  } else {
    if (!Object.hasOwn(ZONE_WORDS, zone)) return null;
    offsetMinutes = ZONE_WORDS[zone];
  }
  const instant = date.getTime() - offsetMinutes * 60_000;
  if (!Number.isFinite(instant) || instant < MIN_TIMESTAMP_MS || instant > MAX_TIMESTAMP_MS) return null;
  return new Date(instant);
}

/** True for an `https://` URL on exactly `host` (no port, no credentials, no fragment needed to be absent). */
export function isLinkOnHost(link: string, host: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.host === host && url.username === '' && url.password === '' && url.hostname === host;
}

/** The children of `parent` called `name` (at most one for a singleton: the XML layer keeps no second one; see `repeated`). */
const childrenNamed = (parent: XmlNode, name: string): XmlNode[] => parent.children.filter((child) => child.name === name);

/** A leaf element's text, or a problem when it has an element inside. */
function leafText(element: XmlNode, where: string): string | Problem {
  if (element.stray) return schema(`${where} contains an element (the feed has text there)`);
  return element.text;
}

/** At most one `name` child: its text; `null` when absent; a problem when repeated or not a leaf. */
function optionalLeaf(parent: XmlNode, name: string, where: string): string | null | Problem {
  if (parent.repeated.has(name)) return schema(`${where}.${name} is repeated`);
  const found = childrenNamed(parent, name);
  if (found.length === 0) return null;
  return leafText(found[0], `${where}.${name}`);
}

/** Exactly one `name` child: its text; a problem when absent, repeated or not a leaf. */
function requiredLeaf(parent: XmlNode, name: string, where: string): string | Problem {
  if (parent.repeated.has(name)) return schema(`${where}.${name} is repeated`);
  const found = childrenNamed(parent, name);
  if (found.length === 0) return schema(`${where}.${name} is missing`);
  return leafText(found[0], `${where}.${name}`);
}

/** A container (root, channel, item, locations, location) holds elements and white space only. */
function containerProblem(element: XmlNode, where: string): Problem | null {
  if (element.misplaced) return schema(`${where} contains an item element where none belongs`);
  if (!/^[ \t\r\n]*$/.test(element.text)) return schema(`${where} contains text outside its elements`);
  return null;
}

/** A trimmed part, or null when blank. */
const part = (value: string | null): string | null => {
  if (value === null) return null;
  const trimmed = trimXmlSpace(value);
  return trimmed === '' ? null : trimmed;
};

function readLocation(element: XmlNode, where: string): TeamtailorLocation | Problem {
  const container = containerProblem(element, where);
  if (container !== null) return container;
  const texts: Record<'name' | 'address' | 'zip' | 'city' | 'country', string | null> = { name: null, address: null, zip: null, city: null, country: null };
  for (const field of Object.keys(texts) as (keyof typeof texts)[]) {
    const value = optionalLeaf(element, `tt:${field}`, where);
    if (isProblem(value)) return value;
    texts[field] = part(value);
  }
  return texts;
}

/** One item. `where` is the path prefix for messages (`channel.item[3]`). Returns the item or the first problem. */
function readItem(element: XmlNode, where: string, host: string): TeamtailorItem | Problem {
  const container = containerProblem(element, where);
  if (container !== null) return container;

  const guidText = requiredLeaf(element, 'guid', where);
  if (isProblem(guidText)) return guidText;
  const guid = trimXmlSpace(guidText);
  if (guid === '') return schema(`${where}.guid is blank`);

  const title = requiredLeaf(element, 'title', where);
  if (isProblem(title)) return title;
  if (title.trim() === '') return schema(`${where}.title is blank`);

  const linkText = requiredLeaf(element, 'link', where);
  if (isProblem(linkText)) return linkText;
  const link = trimXmlSpace(linkText);
  if (!isLinkOnHost(link, host)) return schema(`${where}.link is not an https URL on the board's own host`);

  const pubDateText = requiredLeaf(element, 'pubDate', where);
  if (isProblem(pubDateText)) return pubDateText;
  const pubDate = parsePubDate(trimXmlSpace(pubDateText));
  if (pubDate === null) return schema(`${where}.pubDate is not an RFC 822 date with a zone, from 1970 to the end of year 9999 (or its weekday disagrees with its date)`);

  // The description ELEMENT must exist (an explicit empty one is a confirmed empty description): an absent one must never become '' (the commit would erase the stored text).
  const descriptionHtml = requiredLeaf(element, 'description', where);
  if (isProblem(descriptionHtml)) return descriptionHtml;
  const described = itemDescription(descriptionHtml);
  if (described.kind === 'unusable') return schema(`${where}.description has text but none of it is usable (only NUL, lone surrogates or U+FFFD)`);

  const remote = optionalLeaf(element, 'remoteStatus', where);
  if (isProblem(remote)) return remote;
  const department = optionalLeaf(element, 'tt:department', where);
  if (isProblem(department)) return department;

  // `tt:locations` must exist (it is present and empty for a fully remote job): an element that disappears is a schema change, never "no location".
  if (element.repeated.has('tt:locations')) return schema(`${where}.tt:locations is repeated`);
  const holders = childrenNamed(element, 'tt:locations');
  if (holders.length === 0) return schema(`${where}.tt:locations is missing`);
  const holder = holders[0];
  const holderProblem = containerProblem(holder, `${where}.tt:locations`);
  if (holderProblem !== null) return holderProblem;
  const locations: TeamtailorLocation[] = [];
  for (const [index, entry] of holder.children.entries()) {
    const location = readLocation(entry, `${where}.tt:locations.tt:location[${index}]`);
    if (isProblem(location)) return location;
    locations.push(location);
  }

  return {
    guid,
    title,
    link,
    pubDate,
    remoteStatus: part(remote),
    locations,
    department: department === null || department.trim() === '' ? null : department,
    descriptionText: described.text,
  };
}

/** One page, from the body's TEXT (the adapter decodes the bytes as strict UTF-8 first: `parsePageBytes`). `host` is the board's host: every `link` must be on it. */
export function parsePage(text: string, host: string): ParseResult<TeamtailorPage> {
  const read = readXml(text);
  if (read.kind === 'malformed') return read;
  if (read.kind === 'wrong_root') return schema(`the root element is not ${ROOT_NAME}`);
  const root = read.root;
  if (root.version !== '2.0') return schema(`${ROOT_NAME} has no version="2.0"`);
  const rootProblem = containerProblem(root, ROOT_NAME);
  if (rootProblem !== null) return rootProblem;
  if (root.repeated.has('channel')) return schema(`${ROOT_NAME} has more than one channel`);
  const channels = childrenNamed(root, 'channel');
  if (channels.length !== 1) return schema(`${ROOT_NAME} has no channel`);
  const channel = channels[0];
  const channelProblem = containerProblem(channel, 'channel');
  if (channelProblem !== null) return channelProblem;
  if (channel.children.length > PAGE_SIZE) return schema(`channel has more than ${PAGE_SIZE} items (per_page=${PAGE_SIZE} was asked)`);

  const items: TeamtailorItem[] = [];
  const seen = new Set<string>();
  for (const [index, element] of channel.children.entries()) {
    const item = readItem(element, `channel.item[${index}]`, host);
    if (isProblem(item)) return item;
    if (seen.has(item.guid)) return schema(`channel.item[${index}].guid repeats an earlier item of the page`);
    seen.add(item.guid);
    items.push(item);
  }
  return { kind: 'ok', value: { items } };
}

/** Bytes to the body text: strict UTF-8 (a BOM is dropped). A body that is not valid UTF-8 is `malformed`, never partly read. */
export function parsePageBytes(bytes: ArrayBuffer | Uint8Array, host: string): ParseResult<TeamtailorPage> {
  const text = decodeUtf8(bytes);
  if (text === null) return { kind: 'malformed', message: 'the body is not valid UTF-8' };
  return parsePage(text, host);
}
