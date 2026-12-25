/**
 * A Teamtailor item becomes a `RawPosting` (D26b, the Lead's mapping table). The whole feed page carries every description, so there is no revision: `revision` is null and every poll is a full body.
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `externalId` is the item's `guid` (a UUID, `isPermaLink="false"`). The numeric id inside the link (`/jobs/8933753-ai-product-manager`) is the job's id on Teamtailor's site and is NOT used: the feed
 *   offers it only inside a URL, a link is an address and not an identity (a slug could change; the vendor's own pages redirect on it), and the `guid` is the field the feed marks as the global id
 *   ("a global ID number" in the vendor's list of metadata). How the two relate is UNVERIFIED (a re-created job may keep one and change the other);
 * - `url` and `applyUrl` are both `link`: the feed holds ONE URL per job, the job page, which is also where the application form is;
 * - `locationRaw` is the first `tt:location` as text (`locationText`), `locationsRaw` all of them (distinct texts) only when there is MORE than one: `[]` for one or none;
 * - `workplaceRaw` is `remoteStatus` through `WORKPLACE_WORDS` (a table in data, below), null for a missing, blank or other value;
 * - `employmentTypeRaw`, `teamRaw` (`tt:role` is NOT read: its meaning is unverified, it was empty on all 7 real items), `salaryRaw`, `salary`, `requisitionId` are null (the feed has no such field);
 * - `departmentRaw` is `tt:department` (blank is null);
 * - `postedAt` is `pubDate` as `exact`: the vendor calls it the publication date and the 7 real dates run from September 2025 to December 2026, so it behaves like the first publication, but whether a republish
 *   moves it is UNVERIFIED (the same caveat as Lever's `createdAt`);
 * - `listed` is always true (the feed lists the published jobs of the career site only: a closed job is presumed absent, UNVERIFIED).
 *
 * NOT MAPPED ON PURPOSE (no field on `RawPosting`): a location's `address` and `zip`.
 */
import { buildRawPosting } from '../../core/normalize.ts';
import { isPlausiblePostedDate } from '../common/postedDate.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import type { TeamtailorItem, TeamtailorLocation } from './parse.ts';

export const TEAMTAILOR_SOURCE = 'teamtailor';

/**
 * `remoteStatus` (`none`, `fully`, `hybrid` seen in 1, 4 and 2 of the 7 real items; other values UNVERIFIED) to the words `pipeline/fields/workModeData.ts` `STRUCTURED_ROWS` understands (the table matches on the
 * lower-cased LETTERS of the text). `fully` is the vendor's word for "fully remote" and is NOT in that table, so it is mapped to `remote`; `hybrid` is already `hybrid`. `none` is NOT mapped (D26b-3): it means "no
 * remote option set", and may be the field's default for an employer that never touched it, which is not a statement that the job is on site (the work-mode rule says it outright: `onsite` is never inferred from the
 * absence of a remote marker); a structured value outranks the title and the location, so `on_site` would also have beaten a "(Remote)" in the title. `none` reads "Not stated": `workplaceRaw` is null, and the title
 * and the location speak.
 */
export const WORKPLACE_WORDS: Readonly<Record<string, string>> = { fully: 'remote', hybrid: 'hybrid' };

export function workplaceOf(remoteStatus: string | null): string | null {
  if (remoteStatus === null) return null;
  const word = remoteStatus.trim().toLowerCase();
  // An own key only: a feed value such as `constructor` or `__proto__` must never read a member of Object.prototype.
  return Object.hasOwn(WORKPLACE_WORDS, word) ? WORKPLACE_WORDS[word] : null;
}

/**
 * The text of one location from its parts: the city (or, when the feed has none, the location's `name`), then the country, blanks dropped, a part equal to the one before it dropped, joined with ", "
 * (`Amsterdam`, `Netherlands` is `Amsterdam, Netherlands`; a location with only a country is `Germany`; one with only a name is the name). Null when nothing has text. Nothing is added: no country from a city, no
 * city from an address.
 */
export function locationText(location: TeamtailorLocation): string | null {
  const parts: string[] = [];
  for (const text of [location.city ?? location.name, location.country]) {
    if (text === null) continue;
    if (parts.at(-1) === text) continue;
    parts.push(text);
  }
  return parts.length === 0 ? null : parts.join(', ');
}

/** The distinct location texts of an item in order (a location with no text is dropped). */
export function locationTexts(locations: readonly TeamtailorLocation[]): string[] {
  const texts: string[] = [];
  for (const location of locations) {
    const text = locationText(location);
    if (text !== null && !texts.includes(text)) texts.push(text);
  }
  return texts;
}

/** `observedAt` is the observation instant (`ctx.now()`): a `pubDate` later than its day plus one day is no date (`../common/postedDate.ts`). */
export function toRawPosting(item: TeamtailorItem, observedAt: Date): RawPosting {
  const places = locationTexts(item.locations);
  return buildRawPosting({
    source: TEAMTAILOR_SOURCE,
    externalId: item.guid,
    url: item.link,
    applyUrl: item.link,
    titleRaw: item.title,
    locationRaw: places[0] ?? null,
    locationsRaw: places.length > 1 ? places : [],
    workplaceRaw: workplaceOf(item.remoteStatus),
    employmentTypeRaw: null,
    salaryRaw: null,
    salary: null,
    departmentRaw: item.department === null || item.department.trim() === '' ? null : item.department,
    teamRaw: null,
    descriptionText: item.descriptionText,
    postedAt: isPlausiblePostedDate(item.pubDate, observedAt) ? { value: item.pubDate, precision: 'exact' } : { value: null, precision: 'unknown' },
    requisitionId: null,
    listed: true,
    revision: null,
  });
}
