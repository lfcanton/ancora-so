/**
 * A Workable job (the merged list rows plus its detail) becomes a `RawPosting` (D26a, the Lead's mapping table). The list says WHO and WHERE (title, links, places,
 * the day it was published); the detail says WHAT (the description in three parts, the state, the work mode).
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `salary` and `salaryRaw` are null: no field of the list or of the detail holds a pay (employers may write one in the description; the text is never parsed here);
 * - `teamRaw` is null (no such field);
 * - `workplaceRaw` is the detail's `workplace` VERBATIM (`on_site` seen; `remote`, `hybrid` and any other word UNVERIFIED), null when blank or absent. The list's
 *   boolean `telecommuting` is NOT turned into a word: `false` means "not remote", not "on site", and `true` has never been seen. The detail's `remote` boolean is not read either;
 * - `employmentTypeRaw` is the list's `employment_type` (`Full-time` seen; empty on 5 of 6 sample rows) and, when that is blank, the detail's `type` (`full` seen): two vocabularies, both verbatim;
 * - `departmentRaw` is the list's `department` (a string); only when that is blank the detail's names (an array) joined with " | ";
 * - `requisitionId` is the list's `code` when it has text (`null` and `""` seen: so null);
 * - `postedAt` is the list's `published_on`, a DAY: `day` precision, 00:00:00 UTC, never an instant; a day later than the observation day plus one day is NO date (`unknown`, row D27c). The detail's `published` is the same day at midnight and is not read;
 * - `locationRaw` is the FIRST non-hidden place and `locationsRaw` all of them (hidden ones are dropped by the parser), only when there is more than one (`placeText`);
 * - `revision` is the content stamp of the LIST (`jobStamp`, `parse.ts`): a versioned hash of the shortcode, title, links, published day, places, employment type, department and code. Never null.
 *   There is NO updated date anywhere in the feed, so a change the list shows (a title, a place, a department, a republish) moves the stamp and fetches the detail again, while an EDIT of the
 *   description alone, with an unchanged list, cannot be seen (backlog 244a: re-fetch details on a slow schedule). A stamp that equals the stored one is presence only (`FetchContext.known`).
 * - `listed` is false when the detail's `state` is not `published` or `isInternal` is true: the pipeline treats a `listed: false` posting as ABSENT (never inserted, never
 *   counted in the listed count, never shown; a stored open one that turns unlisted is a miss, then closed: `lifecycle/plan.ts`, as for Ashby and Recruitee).
 *
 * NOT PARSED ON PURPOSE: the row's own `city`, `state`, `country` (they repeat `locations[]`), `country code` as text (the place text has none), `education`, `experience`, `function`,
 * `industry`, `shortlink`, `created_at` (typed only), the detail's `location`, `locations`, `language`, `approvalStatus`, `accountUid`, `id`, `remote`, `published`.
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { isPlausiblePostedDate } from '../common/postedDate.ts';
import { parseDay, type WorkableDetail, type WorkableJob, type WorkableLocation } from './parse.ts';

export const WORKABLE_SOURCE = 'workable';

/** The only `state` that is a public job. Every other value (UNVERIFIED live: `draft`, `closed`, `archived` ...) is hidden. */
export const PUBLISHED_STATE = 'published';

/**
 * The text of one place from its structured parts: city, region, country, in that order, blanks dropped, a part equal to the one before it dropped (`Berlin`, `Berlin`,
 * `Germany` is `Berlin, Germany`), joined with ", ". Null when no part has text. Nothing is added: no country from a code, no region from a city.
 */
export function placeText(location: WorkableLocation): string | null {
  const parts: string[] = [];
  for (const part of [location.city, location.region, location.country]) {
    if (part === null) continue;
    if (parts.at(-1) === part) continue;
    parts.push(part);
  }
  return parts.length === 0 ? null : parts.join(', ');
}

/** The distinct place texts of a job in order (a place with no text is dropped). */
export function placeTexts(locations: readonly WorkableLocation[]): string[] {
  const texts: string[] = [];
  for (const location of locations) {
    const text = placeText(location);
    if (text !== null && !texts.includes(text)) texts.push(text);
  }
  return texts;
}

/** The department names in order, each once, joined with " | "; null when there is none (the Greenhouse rule). */
export function departmentOf(names: readonly string[]): string | null {
  const unique = [...new Set(names)];
  return unique.length === 0 ? null : unique.join(' | ');
}

/** Is the job public at the detail's word? False for any `state` but `published` and for an internal job. */
export const isListed = (detail: Pick<WorkableDetail, 'state' | 'isInternal'>): boolean => detail.state === PUBLISHED_STATE && !detail.isInternal;

/** `observedAt` is the observation instant (`ctx.now()`): a `published_on` later than its day plus one day is no date (`../common/postedDate.ts`). */
export function toRawPosting(job: WorkableJob, detail: WorkableDetail, observedAt: Date): RawPosting {
  const places = placeTexts(job.locations);
  const day = job.publishedOn === null ? null : parseDay(job.publishedOn);
  const posted = day !== null && isPlausiblePostedDate(day, observedAt) ? day : null;
  return buildRawPosting({
    source: WORKABLE_SOURCE,
    externalId: job.shortcode,
    url: job.url,
    applyUrl: job.applicationUrl,
    titleRaw: job.title,
    locationRaw: places[0] ?? null,
    locationsRaw: places.length > 1 ? places : [],
    workplaceRaw: detail.workplace,
    employmentTypeRaw: job.employmentType ?? detail.type,
    salaryRaw: null,
    salary: null,
    departmentRaw: job.department ?? departmentOf(detail.departments),
    teamRaw: null,
    descriptionText: detail.descriptionText,
    postedAt: posted === null ? { value: null, precision: 'unknown' } : { value: posted, precision: 'day' },
    requisitionId: job.code,
    listed: isListed(detail),
    revision: job.revision,
  });
}
