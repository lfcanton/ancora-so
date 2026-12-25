/**
 * A Pinpoint posting becomes a `RawPosting` (D28a, the Lead's mapping table). The feed is ONE request and every posting carries its whole text, so there is no revision: `revision` is null and every poll is a
 * full body, which is what lets `input_hash` see an edit.
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `externalId` is the POSTING `id`, never `job.id`: one job can have several postings (the vendor says "every job posting for each job"), and each posting is its own page with its own `url`. Postings of one
 *   job are NOT grouped here. The 2 real postings belong to 2 different jobs, so what a multi-posting board looks like (a posting per language or per location, the same title twice) is UNVERIFIED; the D9
 *   clustering deduplicates what it can, and a job shown twice is the known cost;
 * - `url` and `applyUrl` are both `url`: the feed has no apply field, the application starts on that page;
 * - `locationRaw` is the `city` and, when the feed has a `location.name` that is NOT the word `Remote` (any case), that name after it (`Washington, DC, United States`; the real `name` was `Remote` or a country);
 *   with no city it is that name alone, and `Remote` alone is no place: null (the work mode says it). `locationsRaw` is `[]` (one location a posting). The `province` is not read (`Maryland` for Washington, `London`
 *   for London: a region we would only repeat), nor are `street_address`, `postal_code` and the ids. UNVERIFIED: a tenant whose `name` is an OFFICE label (`Head Office`): the text would read `London, Head Office`,
 *   and the location parser reads a trailing part it does not know as no country (it keeps the city);
 * - `workplaceRaw` is `workplace_type` through `WORKPLACE_WORDS`: only `remote` (the one value seen, with `Fully remote` as its text) reads as `remote`; every other or missing value is null (UNVERIFIED which
 *   other values exist: `hybrid` and `on_site` are the likely ones and are NOT mapped on a guess, the title and the location speak);
 * - `employmentTypeRaw` is `employment_type_text` (the vendor's label, `Full Time`) and, when that is blank, the code `employment_type` (`full_time`): the D10b table squashes both to `fulltime`;
 * - `departmentRaw` is `job.department.name`; `teamRaw` is null (`job.division` and `job.structure_custom_group_one` were null on both postings and their meaning is unverified);
 * - `postedAt` is ALWAYS `unknown` with a null value: the feed has no posted, created or updated date (J139 b). `deadline_at` is a closing date, never a posted date, and nothing is derived from the id or the url;
 * - `requisitionId` is `job.requisition_id` (`PIN-0415`), blank is null;
 * - `salary` only when `compensation_visible` is `true` AND `compensation_minimum` or `compensation_maximum`, `compensation_currency` (three upper-case letters) and `compensation_frequency` (exactly one of the
 *   periods `RawPosting.salary` accepts: `year`, `month`, `week`, `day`, `hour`) are all filled and consistent (min not above max); anything else is null. The `compensation` TEXT is never read or parsed, so
 *   `salaryRaw` is null. UNVERIFIED live: no tenant was seen with a filled compensation, so the vendor's own frequency words (`yearly`?) may all read "no salary" until one is;
 * - `listed` is true: the feed lists the open postings of the careers site, and a posting whose `deadline_at` has passed is dropped by the adapter before it gets here (`isOpenAt`);
 * - NEVER READ: `reporting_to` (a person's role or name), the four `*_header` labels outside the description, `path`, `workplace_type_text`, `compensation` (text), `deadline_at` beyond the filter above.
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting, Salary } from '../../core/rawPosting.ts';
import { SALARY_PERIODS } from '../../core/rawPosting.ts';
import type { PinpointCompensation, PinpointPosting } from './parse.ts';

export const PINPOINT_SOURCE = 'pinpoint';

/**
 * `workplace_type` to the words `pipeline/fields/workModeData.ts` `STRUCTURED_ROWS` understands (the table matches on the lower-cased LETTERS of the text). ONLY the value that was seen is mapped. A table in
 * data so the Lead can extend it the day another value is captured.
 */
export const WORKPLACE_WORDS: Readonly<Record<string, string>> = { remote: 'remote' };

export function workplaceOf(workplaceType: string | null): string | null {
  if (workplaceType === null) return null;
  const word = workplaceType.trim().toLowerCase();
  // An own key only: a feed value such as `constructor` or `__proto__` must never read a member of Object.prototype.
  return Object.hasOwn(WORKPLACE_WORDS, word) ? WORKPLACE_WORDS[word] : null;
}

/** Is this `location.name` the word `Remote` (any case, white space around)? It is a work mode, never a place. */
export const isRemoteWord = (name: string): boolean => name.trim().toLowerCase() === 'remote';

/** The text of the posting's one location: the city, then the name when it is a place that is not the city; the name alone with no city; null when nothing is left. */
export function locationText(city: string | null, name: string | null): string | null {
  const place = name !== null && !isRemoteWord(name) ? name : null;
  if (city === null) return place;
  return place === null || place === city ? city : `${city}, ${place}`;
}

const CURRENCY = /^[A-Z]{3}$/;

/** The structured pay (see the header): all of it or nothing. */
export function salaryOf(compensation: PinpointCompensation): Salary | null {
  if (!compensation.visible) return null;
  const { minimum: min, maximum: max, currency, frequency } = compensation;
  if (min === null && max === null) return null;
  if (min !== null && max !== null && min > max) return null;
  if (currency === null || !CURRENCY.test(currency)) return null;
  const period = SALARY_PERIODS.find((candidate) => candidate === frequency);
  if (period === undefined) return null;
  return { min, max, currency, period };
}

/**
 * Is the posting still open for applications at `observedAt`? A posting whose `deadline_at` is a valid instant at or before the observation time is NOT open and the adapter does not emit it (principle 1: a job
 * closed for applications is not a job to show; it simply stops being listed and the normal closing rule applies). No deadline, or one in the future, is open.
 */
export function isOpenAt(posting: Pick<PinpointPosting, 'deadlineAt'>, observedAt: Date): boolean {
  return posting.deadlineAt === null || posting.deadlineAt.getTime() > observedAt.getTime();
}

export function toRawPosting(posting: PinpointPosting): RawPosting {
  return buildRawPosting({
    source: PINPOINT_SOURCE,
    externalId: posting.id,
    url: posting.url,
    applyUrl: posting.url,
    titleRaw: posting.title,
    locationRaw: locationText(posting.city, posting.locationName),
    locationsRaw: [],
    workplaceRaw: workplaceOf(posting.workplaceType),
    employmentTypeRaw: posting.employmentTypeText ?? posting.employmentType,
    salaryRaw: null,
    salary: salaryOf(posting.compensation),
    departmentRaw: posting.department,
    teamRaw: null,
    descriptionText: posting.descriptionText,
    postedAt: { value: null, precision: 'unknown' },
    requisitionId: posting.requisitionId,
    listed: true,
    revision: null,
  });
}
