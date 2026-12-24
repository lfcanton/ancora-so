/**
 * Normalisation (D2): ONE shared `cleanTitle()` used by validation now and by clustering and
 * the classifier later, plus the description excerpt and hash, and the `input_hash` helper.
 *
 * Pure: deterministic, no clock, no randomness, no I/O.
 *
 * Unicode: every output of this file is NFC. Raw values are never rewritten: `titleRaw` keeps
 * the feed's bytes, only `titleClean` and the description forms are normalised.
 */
import { createHash } from 'node:crypto';
import { canonicalLocations, canonicalSalary, computeInputHash } from '../../db/inputHash.ts';
import { LIMITS, type RawPosting, type Salary } from './rawPosting.ts';

/** `postings.desc_excerpt` holds the first 8,000 characters (db/schema/postings.ts, architecture §3). */
export const DESC_EXCERPT_MAX = 8000;
/** Bump when the description normal form or the hashed encoding changes (a rehash migration). */
export const DESC_HASH_VERSION = 1;

// ---------------------------------------------------------------------------------------
// cleanTitle
// ---------------------------------------------------------------------------------------

/** Soft hyphen, zero-width space, word joiner and BOM carry no meaning in a title. */
const INVISIBLE = /[\u00AD\u200B\u2060\uFEFF]/g;
/** One separator the cleaner drops from either end of a title: white space, `, ; : | / \\` and the three dashes. */
const DANGLING_CHAR = /^[\s,;:|/\\\-–—]$/u;
const MAX_CLEAN_PASSES = 6;

function collapse(value: string): string {
  return value.normalize('NFC').replace(INVISIBLE, '').replace(/\s+/gu, ' ').trim();
}

/** Letters used in gender markers: m, w, f, d, x, h, v, n. At least one of m, w, f, h, v is required. */
const MARKER_PART = /^(?:[mwfdxhvn]\*?|\*|divers\*?|diverse|non-?binary)$/;
const MARKER_ANCHOR = /^(?:[mwfhv]\*?)$/;
const MARKER_WORDS = /^(?:all genders?|alle geschlechter|gn|gender[- ]neutral)$/;

/** True for the inside of "(m/f/d)", "[w/m/divers]", "(all genders)" and their cousins. */
function isGenderGroup(content: string): boolean {
  const value = content.trim().toLowerCase().replace(/\s+/g, ' ');
  if (MARKER_WORDS.test(value)) return true;
  const parts = value.split(/\s*[/／,]\s*/);
  if (parts.length < 2 || parts.length > 5) return false;
  return parts.every((part) => MARKER_PART.test(part)) && parts.some((part) => MARKER_ANCHOR.test(part));
}

const BRACKET_GROUP = /\(([^()]*)\)|\[([^[\]]*)\]/g;
/** A marker with no brackets at the very end: "Product Manager m/w/d", "Chef de projet H/F". */
const BARE_TRAILING_MARKER = /(?:^|\s)([a-z*]+(?:\s*[/／]\s*[a-z*]+){1,4})$/i;
const EMPTY_BRACKETS = /\(\s*\)|\[\s*\]/g;

function stripGenderMarkers(title: string): string {
  let result = title.replace(BRACKET_GROUP, (whole, round: string | undefined, square: string | undefined) =>
    isGenderGroup(round ?? square ?? '') ? ' ' : whole,
  );
  const bare = BARE_TRAILING_MARKER.exec(result);
  if (bare && isGenderGroup(bare[1])) result = result.slice(0, bare.index);
  return result.replace(EMPTY_BRACKETS, ' ');
}

/** Characters that NFKD does not split into base letter plus mark. */
const FOLD_MAP: Readonly<Record<string, string>> = {
  ß: 'ss',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ł: 'l',
  đ: 'd',
  ı: 'i',
};

/** Case, accent and width-insensitive form used only to COMPARE a title tail with a location. */
function foldForMatch(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[ßøæœłđı]/g, (ch) => FOLD_MAP[ch] ?? ch)
    .replace(/\s+/gu, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PART_SPLIT = /\s*[,/&;+]\s*|\s+(?:and|und|et|y|e|en)\s+/;

/**
 * A trailing tail counts as "the posting's own location" only when EVERY part of it
 * ("Berlin", "Berlin, Germany", "Berlin / Munich") appears, as whole words, in one of the
 * posting's own location texts. Anything else stays in the title.
 */
function tailIsOwnLocation(tail: string, folded: readonly string[]): boolean {
  const parts = foldForMatch(tail)
    .split(PART_SPLIT)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0) return false;
  return parts.every(
    (part) =>
      part.length >= 2 &&
      folded.some((location) =>
        new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(part)}(?![\\p{L}\\p{N}])`, 'u').test(location),
      ),
  );
}

const TRAILING_PARENS = /\s*\(([^()]+)\)\s*$/;
// A dash or pipe with a space on both sides: "Designer – Berlin", "Designer | Berlin". "Jean-Paul" is safe.
const TRAILING_AFTER_SEPARATOR = /\s+[-–—|]\s+([^-–—|]+?)\s*$/;

function stripTrailingLocation(title: string, folded: readonly string[]): string {
  if (folded.length === 0) return title;
  for (const pattern of [TRAILING_PARENS, TRAILING_AFTER_SEPARATOR]) {
    const match = pattern.exec(title);
    if (match && tailIsOwnLocation(match[1], folded)) {
      const rest = title.slice(0, match.index).trim();
      if (rest !== '') return rest;
    }
  }
  return title;
}

/**
 * Drops dangling separators from both ends. LINEAR on purpose (D8a-5): an unanchored `/[...]+$/` regex
 * rescans a long run of separators from every start of the run when the run is not at the end, which is
 * quadratic; this walks inward from each end once.
 */
function trimDangling(title: string): string {
  let start = 0;
  let end = title.length;
  while (start < end && DANGLING_CHAR.test(title[start])) start += 1;
  while (end > start && DANGLING_CHAR.test(title[end - 1])) end -= 1;
  return title.slice(start, end).trim();
}

/**
 * The shared title cleaner (D2 item 4, research-marketing §5.6 D2-2).
 *
 * Removes, in this order, repeated until nothing changes (so the result is a fixed point:
 * `cleanTitle(cleanTitle(t, l), l) === cleanTitle(t, l)`):
 * 1. gender markers: "(m/f/d)", "(m/w/d)", "(f/m/x)", "(h/f)", "(w/m/d)", "(m/v)", "[w/m/divers]",
 *    "(all genders)", "(gn)" and variants, in round or square brackets anywhere in the title,
 *    or bare at the very end ("... m/w/d", "... H/F"). A group needs at least two parts, all
 *    gender letters or words, and at least one of m, w, f, h, v: "(UX/UI)" and "(A/B)" stay;
 * 2. a trailing location in parentheses ("(Berlin)") or after a spaced dash or pipe
 *    (" - Berlin", " | Berlin"), ONLY when every part of it appears, as whole words and
 *    ignoring case and accents, in the posting's own location text(s). "Designer (Remote)"
 *    for a posting located in Berlin keeps "(Remote)".
 * Then it collapses whitespace and drops separators left dangling by the removals.
 *
 * It never lower-cases (display case is kept) and never returns an empty string: a title that
 * is nothing but a marker comes back as its collapsed self. The raw title is the caller's
 * to keep; this function only returns a new string.
 *
 * Unicode: input is normalised to NFC first; soft hyphen, zero-width space, word joiner and
 * BOM are dropped; every Unicode space collapses to one U+0020. Location comparison folds
 * accents (NFKD), case and a few letters NFKD leaves alone (ß, ø, æ, œ, ł, đ, ı).
 */
export function cleanTitle(
  titleRaw: string,
  locations?: string | null | readonly (string | null | undefined)[],
): string {
  const locationTexts = (Array.isArray(locations) ? locations : [locations]) as readonly (string | null | undefined)[];
  // D8a-5: never run the cleaner on an unbounded string. A raw title or location above its core validation limit
  // (`LIMITS`) is a posting that validation refuses anyway (`invalid_posting`), so it is handed back untouched and
  // never scanned; so is a list of locations longer than the core accepts. Every adapter inherits this.
  if (titleRaw.length > LIMITS.title || locationTexts.length > LIMITS.locations + 1) return titleRaw;
  if (locationTexts.some((location) => typeof location === 'string' && location.length > LIMITS.text)) return titleRaw;
  const folded = locationTexts
    .filter((location): location is string => typeof location === 'string' && location.trim() !== '')
    .map(foldForMatch);

  const original = collapse(titleRaw);
  let current = original;
  for (let pass = 0; pass < MAX_CLEAN_PASSES; pass += 1) {
    let next = collapse(stripGenderMarkers(current));
    next = trimDangling(next);
    next = trimDangling(stripTrailingLocation(next, folded));
    if (next === '') return original;
    if (next === current) return current;
    current = next;
  }
  return current;
}

// ---------------------------------------------------------------------------------------
// Description
// ---------------------------------------------------------------------------------------

/**
 * The description normal form: NFC, CRLF and CR to LF, NUL dropped, runs of spaces and tabs
 * to one space, spaces around line breaks removed, three or more line breaks to two, trimmed.
 * The excerpt and the hash are both taken from this form, so reflowed whitespace never
 * changes `desc_hash` (and so never triggers a reclassification).
 */
export function normalizeDescription(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The first `max` CHARACTERS as Postgres counts them (code points), never splitting a surrogate pair. */
export function firstCharacters(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = 0;
  let count = 0;
  while (end < text.length && count < max) {
    const code = text.codePointAt(end) ?? 0;
    end += code > 0xffff ? 2 : 1;
    count += 1;
  }
  return text.slice(0, end);
}

export interface DescriptionFacts {
  /** First 8,000 characters of the normal form; null for an empty description. Internal only. */
  readonly descExcerpt: string | null;
  /** sha256 (hex) of the excerpt, versioned; null for an empty description. */
  readonly descHash: string | null;
}

/**
 * `descHash` is taken over the EXCERPT, not the whole text: the classifier only ever reads the
 * excerpt, so an edit past character 8,000 changes nothing it can see and must not trigger a
 * reclassification (and a model call). An empty description gives null for both, so "no
 * description" is one check for clustering (C4, architecture §4.5).
 */
export function describe(descriptionText: string): DescriptionFacts {
  const excerpt = firstCharacters(normalizeDescription(descriptionText), DESC_EXCERPT_MAX);
  if (excerpt === '') return { descExcerpt: null, descHash: null };
  const hash = createHash('sha256').update(`ancora.desc.v${DESC_HASH_VERSION}\n`).update(excerpt, 'utf8').digest('hex');
  return { descExcerpt: excerpt, descHash: hash };
}

// ---------------------------------------------------------------------------------------
// RawPosting construction and normalisation
// ---------------------------------------------------------------------------------------

export type RawPostingInput = Omit<RawPosting, 'titleClean'>;

/** The locations a title tail is compared with: the single text and every listed location. */
export function locationTexts(posting: Pick<RawPosting, 'locationRaw' | 'locationsRaw'>): string[] {
  return [posting.locationRaw, ...posting.locationsRaw].filter(
    (location): location is string => typeof location === 'string' && location.trim() !== '',
  );
}

/** Adapters build every posting through this, so `titleClean` always comes from `cleanTitle`. */
export function buildRawPosting(input: RawPostingInput): RawPosting {
  return { ...input, titleClean: cleanTitle(input.titleRaw, locationTexts(input)) };
}

/** Blank text is absent: `postings` columns hold null, never an empty string. */
function orNull(value: string | null | undefined): string | null {
  return value === null || value === undefined || value.trim() === '' ? null : value;
}

function formatSalary(salary: Salary): string | null {
  const { min, max, currency, period } = salary;
  if (min === null && max === null) return null;
  const range = min !== null && max !== null ? (min === max ? `${min}` : `${min}-${max}`) : `${min ?? max}`;
  return [range, currency, period === null ? null : `/${period}`].filter((part) => part !== null).join(' ');
}

export interface NormalizedPosting {
  readonly source: string;
  readonly externalId: string;
  readonly url: string;
  readonly applyUrl: string;
  readonly titleRaw: string;
  readonly titleClean: string;
  /** The ONE text stored in `postings.location_raw` and hashed: the listed locations joined by " | ", else the feed's single text. */
  readonly locationRaw: string | null;
  /**
   * `postings.locations_raw` (migration 0007, D9a): every listed location in the feed's order, entries that are
   * blank dropped and exact repeats removed (the first occurrence is kept), each entry exactly as the feed gave it
   * (D9b derives one location key per entry, C4, from the normalised string; the facts page lists them in this
   * order and `/out/{id}?loc={n}` indexes into it, C1). When the feed lists none it is `[locationRaw]` when the
   * feed's single text is non-blank, else `[]`. Joined with " | " it equals `locationRaw` whenever the feed gave a
   * list, except for a list that held an exact repeat (`locationRaw` keeps joining the repeat, which keeps its hash
   * where it was). One entry whose own text contains " | " joins to itself, but it is indistinguishable from two
   * entries in `locationRaw`, hence in the hash.
   * Part of `inputHash` from version 3 (`locationsRaw`, D9a-1).
   */
  readonly locationsRaw: readonly string[];
  readonly workplaceRaw: string | null;
  readonly employmentTypeRaw: string | null;
  /** The feed's text, or a canonical rendering of the structured pay when the feed has only numbers. */
  readonly salaryRaw: string | null;
  /** `postings.salary` (migration 0007, D9a): the core's validated structured pay, null when the feed has none. Part of `inputHash` from version 3 (`salaryStruct`, D9a-1). */
  readonly salary: Salary | null;
  readonly departmentRaw: string | null;
  /** `postings.team_raw` (migration 0006, D8a) and part of `input_hash` from `INPUT_HASH_VERSION` 2. */
  readonly teamRaw: string | null;
  readonly descExcerpt: string | null;
  readonly descHash: string | null;
  readonly atsPostedAt: Date | null;
  readonly atsPostedPrecision: RawPosting['postedAt']['precision'];
  /** `postings.ats_posted_raw` (migration 0014, D26d): the feed's own relative posted-date text, verbatim; null when the feed gave none. NOT part of `inputHash`. */
  readonly atsPostedRaw: string | null;
  /** `postings.ats_posted_raw_at` (migration 0014): the instant the adapter read `atsPostedRaw`; null exactly when that is null. */
  readonly atsPostedRawAt: Date | null;
  /** `postings.requisition_id` (migration 0007, D9a): the feed's requisition id, trimmed; null when absent or blank. NOT part of `inputHash` (an identity hint, C4). */
  readonly requisitionId: string | null;
  readonly listed: boolean;
  /** `postings.ats_revision`: the feed's change stamp, verbatim. NOT part of `inputHash`. */
  readonly atsRevision: string | null;
  readonly inputHash: string;
}

/**
 * Turns a valid `RawPosting` into the values the commit row (D5b) writes. The input hash
 * REUSES `db/inputHash.ts` (it is imported, not copied): title, location, workplace,
 * employment, salary, department, team and the description hash.
 */
export function normalizePosting(raw: RawPosting): NormalizedPosting {
  const locations = raw.locationsRaw.filter((location) => location.trim() !== '');
  const locationRaw = locations.length > 0 ? locations.join(' | ') : orNull(raw.locationRaw);
  // The stored list (D9a): the listed locations without exact repeats, else the feed's single text. `locationRaw`
  // above keeps joining every non-blank entry, repeats included, so its hash does not move.
  const locationsList = locations.length > 0 ? [...new Set(locations)] : locationRaw === null ? [] : [locationRaw];
  const salaryRaw = orNull(raw.salaryRaw) ?? (raw.salary === null ? null : formatSalary(raw.salary));
  const { descExcerpt, descHash } = describe(raw.descriptionText);
  const workplaceRaw = orNull(raw.workplaceRaw);
  const employmentTypeRaw = orNull(raw.employmentTypeRaw);
  const departmentRaw = orNull(raw.departmentRaw);
  const teamRaw = orNull(raw.teamRaw);
  return {
    source: raw.source,
    externalId: raw.externalId,
    url: raw.url,
    applyUrl: raw.applyUrl,
    titleRaw: raw.titleRaw,
    titleClean: raw.titleClean,
    locationRaw,
    locationsRaw: locationsList,
    workplaceRaw,
    employmentTypeRaw,
    salaryRaw,
    salary: raw.salary,
    departmentRaw,
    teamRaw,
    descExcerpt,
    descHash,
    atsPostedAt: raw.postedAt.value,
    atsPostedPrecision: raw.postedAt.precision,
    atsPostedRaw: raw.postedRaw?.text ?? null,
    atsPostedRawAt: raw.postedRaw?.readAt ?? null,
    requisitionId: raw.requisitionId === null || raw.requisitionId.trim() === '' ? null : raw.requisitionId.trim(),
    listed: raw.listed,
    atsRevision: raw.revision,
    inputHash: computeInputHash({
      titleRaw: raw.titleRaw,
      locationRaw,
      workplaceRaw,
      employmentTypeRaw,
      salaryRaw,
      departmentRaw,
      teamRaw,
      descHash,
      salaryStruct: canonicalSalary(raw.salary),
      locationsRaw: canonicalLocations(locationsList),
    }),
  };
}
