/**
 * A Personio position becomes a `RawPosting` (D8d, the Lead's mapping table). The whole feed is one request and every
 * position carries its description, so there is no revision: `revision` is null and every poll is a full body.
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `url` and `applyUrl` are both `applyUrl` of the feed: it holds ONE URL per position, the `/job/{id}` page, which is
 *   also where the application starts;
 * - `locationRaw` is `office` (the feed's own text, `Ingolstadt (HQ)`); `locationsRaw` is `[]` (the docs list
 *   `additionalOffices` and `subcompany`: UNVERIFIED, absent in the captures, ignored if present: backlog);
 * - `workplaceRaw` is null: the feed has no work-mode field, and "(Remote/Homeoffice)" inside a title is a hint for D10b,
 *   never read here;
 * - `employmentTypeRaw` is `employmentType` and `schedule` joined by ` | ` (verbatim, in that order, blanks dropped);
 * - `departmentRaw` is `department`; `teamRaw` is null;
 * - `salaryRaw` and `salary` are null (the feed has no pay);
 * - `postedAt` is `createdAt` as `exact`, only when it is not more than one day ahead of the observation day
 *   (`../common/postedDate.ts`; otherwise unknown, backlog 255 e): it is the feed's creation time of the position, so
 *   "posted" may be older than the publication (the same caveat as Lever's `createdAt`);
 * - `listed` is always true (the feed lists published positions only; there is no other state).
 *
 * NOT MAPPED ON PURPOSE (no field on `RawPosting`): `seniority`, `yearsOfExperience`, `occupation`,
 * `occupationCategory`, `keywords`, `recruitingCategory`.
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { isPlausiblePostedDate } from '../common/postedDate.ts';
import type { PersonioPosition } from './parse.ts';

export const PERSONIO_SOURCE = 'personio';

/** A blank or absent text is nothing. */
const textOf = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value);

/** The separator between the employment type and the schedule in `employmentTypeRaw`. */
export const EMPLOYMENT_SEPARATOR = ' | ';

/** `employmentType` and `schedule` as the feed wrote them, blanks dropped, joined; null when neither is there. */
export function employmentOf(position: Pick<PersonioPosition, 'employmentType' | 'schedule'>): string | null {
  const parts = [position.employmentType, position.schedule].map(textOf).filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(EMPLOYMENT_SEPARATOR);
}

/** `observedAt` is the observation instant (`ctx.now()`): a `createdAt` more than one day ahead of its day is no date (`../common/postedDate.ts`). */
export function toRawPosting(position: PersonioPosition, observedAt: Date): RawPosting {
  const posted = isPlausiblePostedDate(position.createdAt, observedAt) ? position.createdAt : null;
  return buildRawPosting({
    source: PERSONIO_SOURCE,
    externalId: position.id,
    url: position.applyUrl,
    applyUrl: position.applyUrl,
    titleRaw: position.name,
    locationRaw: textOf(position.office),
    locationsRaw: [],
    workplaceRaw: null,
    employmentTypeRaw: employmentOf(position),
    salaryRaw: null,
    salary: null,
    departmentRaw: textOf(position.department),
    teamRaw: null,
    descriptionText: position.descriptionText,
    postedAt: posted === null ? { value: null, precision: 'unknown' } : { value: posted, precision: 'exact' },
    requisitionId: null,
    listed: true,
    revision: null,
  });
}
