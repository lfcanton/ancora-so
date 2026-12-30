/**
 * The Personio XML feed, parsed (D8d). PURE: text in, a typed value or a typed problem out; no request, no clock, no
 * randomness. What the real feed looks like is recorded in `fixtures/README.md` (captured 2026-12-22) and the rules below
 * are the Lead's (row D8d, decision 3).
 *
 * ONE shape: `GET https://{slug}.jobs.personio.de/xml` answers `<workzag-jobs>` with one `<position>` per job, each WITH
 * its description (no detail step, no pagination, no total). `<workzag-jobs/>` (no position) is a healthy empty board
 * (UNVERIFIED live). The XML layer (`xml.ts`) refuses anything that is not well-formed, a DOCTYPE, a processing
 * instruction, a non-UTF-8 declaration and the guards; this file reads the tree it builds.
 *
 * A body that is not XML is `malformed`; a well-formed document of the wrong shape is `schema_changed`, and its message
 * names the first problem by PATH and index and never quotes a value (a value is the feed's text and may be long, private
 * to a posting or hostile). Unknown extra elements are ignored on purpose: a field Personio adds must not fail every
 * board. A field we need that disappears does.
 *
 * What is checked HERE: the root; text or a stray element where the feed has none; `id` (1 to 20 digits, once), `name`
 * (non-blank, once), `applyUrl` (once), `createdAt` (strict ISO-8601 with an explicit offset, once); the six optional
 * texts (at most once each); the description structure and its presence (`text.ts`; an empty `<jobDescriptions></jobDescriptions>`
 * is an explicit empty description, row PERS1); a repeated `id`.
 */
import { positionDescription } from './text.ts';
import { decodeUtf8, readXml, ROOT_NAME, type XmlNode } from './xml.ts';

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/** A position in the shape the rest of the adapter uses. Every optional text is a string or null (blank is NOT turned into null here). */
export interface PersonioPosition {
  /** `id`: 1 to 20 digits, the posting's external id. */
  readonly id: string;
  /** `name`, verbatim (entities decoded by the XML layer; a leading or trailing space stays). */
  readonly name: string;
  /** `applyUrl`: the one URL the feed has (the `/job/{id}` page, which is also the apply page). */
  readonly applyUrl: string;
  /** `createdAt` as an instant, strictly parsed. */
  readonly createdAt: Date;
  readonly office: string | null;
  readonly department: string | null;
  readonly employmentType: string | null;
  readonly schedule: string | null;
  /** The finished description text (`text.ts`): never a stored U+FFFD, `''` only for a confirmed empty description. */
  readonly descriptionText: string;
}

/** 1970-01-01T00:00:00.000Z and 9999-12-31T23:59:59.999Z in epoch milliseconds: the instants the core accepts (`rawPosting.ts`). */
export const MIN_TIMESTAMP_MS = 0;
export const MAX_TIMESTAMP_MS = 253_402_300_799_999;

type Problem = { readonly kind: 'schema_changed'; readonly message: string };

const schema = (message: string): Problem => ({ kind: 'schema_changed', message });

const isProblem = (value: unknown): value is Problem => typeof value === 'object' && value !== null && 'kind' in value;

/** XML white space (and nothing else) around the structure. */
const XML_BLANK = /^[ \t\r\n]*$/;
const DIGITS = /^\d{1,20}$/;

const ISO_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/;

/**
 * A strict ISO-8601 timestamp WITH an explicit offset (`2026-12-07T16:00:37+00:00`, `...Z`): a valid calendar date and
 * time, then converted to the instant. Null for anything else, and for an instant outside 1970-01-01 to the end of year 9999
 * (the range the core stores: a year above 9999 would roll the whole board's commit back in Postgres). Fractions beyond
 * milliseconds are cut, never rounded. A leap second (`:60`) and an offset past `23:59` are not accepted.
 */
export function parseCreatedAt(value: string): Date | null {
  const match = ISO_TIMESTAMP.exec(value);
  if (match === null) return null;
  const [, year, month, day, hour, minute, second, fraction, zone] = match;
  const [y, mo, d, h, mi, s] = [year, month, day, hour, minute, second].map(Number);
  if (h > 23 || mi > 59 || s > 59) return null;
  const date = new Date(0);
  // setUTCFullYear keeps years 0 to 99 as written (the `Date.UTC` constructor would read them as 19xx).
  date.setUTCFullYear(y, mo - 1, d);
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null; // 2026-02-30 and the like
  date.setUTCHours(h, mi, s, Number((fraction ?? '').slice(0, 3).padEnd(3, '0')));
  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const offsetHours = Number(zone.slice(1, 3));
    const offsetMins = Number(zone.slice(4, 6));
    if (offsetHours > 23 || offsetMins > 59) return null;
    offsetMinutes = (zone[0] === '-' ? -1 : 1) * (offsetHours * 60 + offsetMins);
  }
  const instant = date.getTime() - offsetMinutes * 60_000;
  if (!Number.isFinite(instant) || instant < MIN_TIMESTAMP_MS || instant > MAX_TIMESTAMP_MS) return null;
  return new Date(instant);
}

const isXmlSpace = (code: number): boolean => code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;

/**
 * Removes XML white space (space, tab, line feed, carriage return) from BOTH ends and nothing else (D8d-1). One bounded scan
 * from each end, in linear time whatever sits in the middle: a regular expression with a failing trailing match would rescan
 * the interior white space from every start (quadratic on a 1 MB id of blanks).
 */
export function trimXmlSpace(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isXmlSpace(value.charCodeAt(start))) start += 1;
  while (end > start && isXmlSpace(value.charCodeAt(end - 1))) end -= 1;
  return value.slice(start, end);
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

/** A container (root, position, jobDescriptions, jobDescription) holds elements and white space only. */
function containerProblem(element: XmlNode, where: string): Problem | null {
  if (element.misplaced) return schema(`${where} contains a position element`);
  if (!XML_BLANK.test(element.text)) return schema(`${where} contains text outside its elements`);
  return null;
}

/**
 * One position. `where` is the path prefix for messages (`position[3]`). Returns the position or the first problem. The
 * `jobDescriptions` tree is read here too, so every description path has its own message.
 */
function readPosition(element: XmlNode, where: string): PersonioPosition | Problem {
  const container = containerProblem(element, where);
  if (container !== null) return container;

  const idText = requiredLeaf(element, 'id', where);
  if (isProblem(idText)) return idText;
  const id = trimXmlSpace(idText);
  if (!DIGITS.test(id)) return schema(`${where}.id is not 1 to 20 digits`);

  const name = requiredLeaf(element, 'name', where);
  if (isProblem(name)) return name;
  if (name.trim() === '') return schema(`${where}.name is blank`);

  const applyUrlText = requiredLeaf(element, 'applyUrl', where);
  if (isProblem(applyUrlText)) return applyUrlText;
  const applyUrl = trimXmlSpace(applyUrlText);

  const createdAtText = requiredLeaf(element, 'createdAt', where);
  if (isProblem(createdAtText)) return createdAtText;
  const createdAt = parseCreatedAt(trimXmlSpace(createdAtText));
  if (createdAt === null) return schema(`${where}.createdAt is not an ISO-8601 timestamp with an offset, from 1970 to the end of year 9999`);

  const texts: Record<'office' | 'department' | 'employmentType' | 'schedule' | 'seniority' | 'recruitingCategory', string | null> = {
    office: null, department: null, employmentType: null, schedule: null, seniority: null, recruitingCategory: null,
  };
  for (const field of Object.keys(texts) as (keyof typeof texts)[]) {
    const value = optionalLeaf(element, field, where);
    if (isProblem(value)) return value;
    texts[field] = value;
  }

  const sections: { name: string | null; value: string | null }[] = [];
  const containers = childrenNamed(element, 'jobDescriptions');
  if (element.repeated.has('jobDescriptions')) return schema(`${where}.jobDescriptions is repeated`);
  if (containers.length === 1) {
    const list = containers[0];
    const listProblem = containerProblem(list, `${where}.jobDescriptions`);
    if (listProblem !== null) return listProblem;
    for (const [index, section] of list.children.entries()) {
      const at = `${where}.jobDescriptions.jobDescription[${index}]`;
      const sectionProblem = containerProblem(section, at);
      if (sectionProblem !== null) return sectionProblem;
      const sectionName = optionalLeaf(section, 'name', at);
      if (isProblem(sectionName)) return sectionName;
      const sectionValue = optionalLeaf(section, 'value', at);
      if (isProblem(sectionValue)) return sectionValue;
      sections.push({ name: sectionName, value: sectionValue });
    }
  }
  const combined = optionalLeaf(element, 'jobDescriptionCombined', where);
  if (isProblem(combined)) return combined;

  // D8b-1, D8c-3 and D8d-5: at least one description source is a string; a non-blank source whose text is only markup, NUL,
  // lone surrogates or U+FFFD, with no usable part beside it, is a feed fault, never an erased description and never a
  // stored U+FFFD.
  const described = positionDescription({ sections, sectionsPresent: containers.length === 1, combined });
  if (described.kind === 'absent') return schema(`${where}.jobDescriptions and ${where}.jobDescriptionCombined carry no description`);
  if (described.kind === 'unusable') {
    const source = described.source === 'combined' ? `${where}.jobDescriptionCombined` : `${where}.jobDescriptions.jobDescription[${described.source}].value`;
    return schema(`${source} has text but none of it is usable (only markup, NUL, lone surrogates or U+FFFD)`);
  }

  return {
    id,
    name,
    applyUrl,
    createdAt,
    office: texts.office,
    department: texts.department,
    employmentType: texts.employmentType,
    schedule: texts.schedule,
    descriptionText: described.text,
  };
}

/** `GET /xml`, from the body's TEXT (the adapter decodes the bytes as strict UTF-8 first: `parseFeedBytes`). */
export function parseFeed(text: string): ParseResult<readonly PersonioPosition[]> {
  const read = readXml(text);
  if (read.kind === 'malformed') return read;
  if (read.kind === 'wrong_root') return schema(`the root element is not ${ROOT_NAME}`);
  const root = read.root;
  const container = containerProblem(root, ROOT_NAME);
  if (container !== null) return container;

  const parsed: PersonioPosition[] = [];
  const seen = new Set<string>();
  for (const [index, element] of root.children.entries()) {
    const position = readPosition(element, `position[${index}]`);
    if (isProblem(position)) return position;
    if (seen.has(position.id)) return schema(`position[${index}].id repeats an earlier position`);
    seen.add(position.id);
    parsed.push(position);
  }
  return { kind: 'ok', value: parsed };
}

/** Bytes to the body text: strict UTF-8 (a BOM is dropped). A body that is not valid UTF-8 is `malformed`, never partly read. */
export function parseFeedBytes(bytes: ArrayBuffer | Uint8Array): ParseResult<readonly PersonioPosition[]> {
  const text = decodeUtf8(bytes);
  if (text === null) return { kind: 'malformed', message: 'the body is not valid UTF-8' };
  return parseFeed(text);
}
