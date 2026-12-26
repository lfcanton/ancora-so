/**
 * A Breezy HR posting becomes a `RawPosting` (D28c, the Lead's mapping table). The list has ONE request and no description, no detail route and no updated date: every
 * poll reads the same list, `revision` is the content stamp of the list item (never null) and `descriptionText` is always `''`.
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `externalId` is `id`, and `url` and `applyUrl` are both `url` (the list has no apply field: the application starts on the posting page);
 * - `locationRaw` and `locationsRaw` are built from the posting's locations (`locations[]`, else `location` when the list is absent or empty): city plus country name
 *   when both are known, else the one that is known, joined with ", " and with an exact repeat of the previous part dropped. A country whose name is the region word
 *   `Worldwide` (or another whole-world word of the D10b vocabulary: `Global`, `Globally`, `Anywhere`) is NEVER emitted as a country and is not stored: it is a region
 *   word, not a place. A remote posting with no city therefore has no `locationRaw` and an empty `locationsRaw`; the snapshot (D14c, J144 O1; W14 amendment `ca`)
 *   publishes that remote role with `locations: []` and reads "Remote · <region or countries, else Not stated>" (the title's own words are never mapped into a field),
 *   never a country from this word. `locationsRaw` lists the distinct place texts in feed order only when there is MORE than one (Workable and Teamtailor's rule);
 *   `streetAddress` and any postal data are NEVER read or stored;
 * - `workplaceRaw` is `remote` ONLY when the boolean `is_remote` is `true` on the primary location (the first location with `primary: true`): false, null, a string
 *   and every other value are null, and the title text "remote (EU)" is never read as a work mode (the classifier's own title rules may still speak when the field is
 *   null). `remote_details` is not read (a hybrid label sits beside `is_remote: true` on real postings; the field is the boolean, never the label);
 * - `employmentTypeRaw` is `type.name` (the vendor's label, `Full-Time` on all 17 real postings) when it is a non-blank string, else null. `type.id` (`fullTime`) is
 *   stamped but never mapped: the D10b table squashes both `Full-Time` and `fullTime` to `fulltime`;
 * - `departmentRaw` is `department` (blank or null is null: all 17 real postings are blank or null); `teamRaw` is null (no such field);
 * - `postedAt` is `published_date` ONLY when it is a valid absolute ISO 8601 instant with an offset (the shared `parseInstant` of D28a) AND not later than the
 *   observation day plus one day (`../common/postedDate.ts`): then `exact` with that instant. Absent, blank, malformed, relative or too far in the future is
 *   `unknown` with null value, never a schema failure and never a guess. Whether `published_date` is the first publication or the last republish is UNVERIFIED (backlog);
 * - `requisitionId` is null (no such field);
 * - `salary` and `salaryRaw` are ALWAYS null: the feed's `salary` is free text (`€2,400+ / month`, `kr27,000+ / month`) and is never parsed, stored or shown as pay
 *   (backlog);
 * - `descriptionText` is `''`: the list has no description, and nothing is invented from the title or any other field. `rawPostingSchema` accepts `''` (not blanked
 *   by the validator), `normalizePosting` turns it into `descExcerpt: null` and `descHash: null` (the "no description" state the core uses), and the snapshot never
 *   publishes a description (details blobs carry facts only, C1) and never reads it in the rules classifier (the description is a model input, D13);
 * - `revision` is the list stamp of the item (`listStamp`, `parse.ts`): never null;
 * - `listed` is true: the feed lists the public postings of the careers site; a closed posting's absence is UNVERIFIED (never seen).
 *
 * `company` data (name, logo_url, friendly_id, isMultipleLocationsEnabled) is ignored: the board's own company row is the company.
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { isPlausiblePostedDate } from '../common/postedDate.ts';
import { parseInstant } from '../pinpoint/parse.ts';
import type { BreezyLocation, BreezyPosting } from './parse.ts';
import { BREEZY_SOURCE } from './tenants.ts';

export { BREEZY_SOURCE } from './tenants.ts';

/**
 * Country names that are really a region word, never a country to store: the D10b whole-world words (`workModeData.ts` `WORLDWIDE_WORDS`: `worldwide`, `global`,
 * `globally`, `anywhere`). The real feed puts `Worldwide` in `country.name` with `id: "worldwide"` on three postings. The adapter may not import pipeline/fields
 * (the dependency points one way), so the one-word list is repeated here; the only value seen live is `Worldwide`.
 */
export const REGION_WORDS: readonly string[] = ['worldwide', 'global', 'globally', 'anywhere'];

const REGION_WORD_SET = new Set(REGION_WORDS.map((word) => word.toLowerCase()));

/** The country name to store, or null when it is blank or a region word (`Worldwide`). */
export function countryOf(location: BreezyLocation): string | null {
  if (location.country === null) return null;
  const trimmed = location.country.trim();
  if (trimmed === '' || REGION_WORD_SET.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

/** The text of one location: the city and the country when known, one of them when only one is known, no repeat of the previous part, null when neither is a place. */
export function placeText(location: BreezyLocation): string | null {
  const parts: string[] = [];
  for (const part of [location.city, countryOf(location)]) {
    if (part === null) continue;
    const trimmed = part.trim();
    if (trimmed === '' || parts.at(-1) === trimmed) continue;
    parts.push(trimmed);
  }
  return parts.length === 0 ? null : parts.join(', ');
}

/** The distinct non-null place texts of the posting's locations, in feed order (exact repeats dropped). */
export function locationTexts(locations: readonly BreezyLocation[]): string[] {
  const texts: string[] = [];
  for (const location of locations) {
    const text = placeText(location);
    if (text !== null && !texts.includes(text)) texts.push(text);
  }
  return texts;
}

/** `remote` ONLY when the primary location's `is_remote` is the boolean `true`; every other value is null (never derived from the title). */
export function workplaceOf(locations: readonly BreezyLocation[]): string | null {
  const primary = locations.find((location) => location.primary);
  return primary !== undefined && primary.isRemote === true ? 'remote' : null;
}

/** `published_date` as an `exact` instant when it is a real absolute ISO instant and not later than the observation day plus one day, else `unknown` with null. */
export function postedAtOf(publishedDate: string | null, observedAt: Date): RawPosting['postedAt'] {
  if (publishedDate === null) return { value: null, precision: 'unknown' };
  const instant = parseInstant(publishedDate);
  if (instant === null || !isPlausiblePostedDate(instant, observedAt)) return { value: null, precision: 'unknown' };
  return { value: instant, precision: 'exact' };
}

/** `observedAt` is the observation instant (`ctx.now()`): `published_date` beyond its day plus one day is no date. */
export function toRawPosting(posting: BreezyPosting, observedAt: Date): RawPosting {
  const places = locationTexts(posting.locations);
  return buildRawPosting({
    source: BREEZY_SOURCE,
    externalId: posting.id,
    url: posting.url,
    applyUrl: posting.url,
    titleRaw: posting.name,
    locationRaw: places[0] ?? null,
    locationsRaw: places.length > 1 ? places : [],
    workplaceRaw: workplaceOf(posting.locations),
    employmentTypeRaw: posting.typeName,
    salaryRaw: null,
    salary: null,
    departmentRaw: posting.department,
    teamRaw: null,
    descriptionText: '',
    postedAt: postedAtOf(posting.publishedDate, observedAt),
    requisitionId: null,
    listed: true,
    revision: posting.revision,
  });
}
