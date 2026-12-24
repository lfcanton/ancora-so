/**
 * A Workday posting becomes a `RawPosting` (D26d, the Lead's mapping table): from the list entry AND its detail, so the posting's content
 * and its `revision` (the list stamp) come from the same fetch. What the feed does not say stays null; nothing is guessed:
 * - `externalId` is the detail's `jobReqId`, else `bulletFields[0]`, else the requisition number inside `externalPath`;
 * - `url` and `applyUrl` are `jobPostingInfo.externalUrl` (one URL: the public page is also where one applies), else the tenant site URL built
 *   from the host, the site and `externalPath`;
 * - `titleRaw` is the detail's `title`, else the list's, verbatim; `locationRaw` is the detail's `location`, else the list's `locationsText`;
 *   `locationsRaw` is the distinct `jobRequisitionLocation` and `country` descriptors, only when there are at least two (the one-place
 *   case stays in `locationRaw`, like the other adapters);
 * - `employmentTypeRaw` is `timeType` verbatim; `workplaceRaw`, `departmentRaw`, `teamRaw`, `salaryRaw` and `salary` are null (no field was
 *   seen; a remote-type field on another tenant is UNVERIFIED and ignored, backlog);
 * - `postedAt` is `unknown` ALWAYS (W-AC4): the list gives a RELATIVE phrase, which is stored verbatim in `postedRaw` with the instant it was read
 *   and never turned into a date; `startDate` is not a posting date (its meaning is unverified) and is not read;
 * - the company comes from the board: `hiringOrganization.name` was a legal-entity label and is not used.
 * NOT PARSED ON PURPOSE: `hiringOrganization`, `similarJobs`, `startDate`, `canApply`, `posted`, `questionnaireId`, `jobPostingId`, `jobPostingSiteId`.
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { listStamp, MAX_POSTED_RAW_LENGTH, type WorkdayDetail, type WorkdayListItem } from './parse.ts';

export const WORKDAY_SOURCE = 'workday';

/** The tenant site URL of a posting when the detail has no `externalUrl`: `https://{host}/{site}{externalPath}`. */
export function fallbackUrl(host: string, site: string, externalPath: string): string {
  return `https://${host}/${site}${externalPath}`;
}

/** The id the posting is stored under: the detail's `jobReqId`, else the list's (`bulletFields[0]`, else the number inside `externalPath`); null when none exists. */
export function externalIdOf(item: Pick<WorkdayListItem, 'listId'>, detail: Pick<WorkdayDetail, 'jobReqId'> | null): string | null {
  return detail?.jobReqId ?? item.listId;
}

/** Two or more distinct places, in the feed's order; otherwise `[]` (one place is the `locationRaw`). */
export function locationsOf(names: readonly string[]): string[] {
  const distinct = [...new Set(names.filter((name) => name.trim() !== ''))];
  return distinct.length > 1 ? distinct : [];
}

/** The phrase to store with the instant it was read, or null when there is none to keep (absent, blank, or longer than the limit: "not stated", never a failure). */
export function postedRawOf(item: Pick<WorkdayListItem, 'postedOn'>, readAt: Date): { readonly text: string; readonly readAt: Date } | null {
  const text = item.postedOn;
  if (text === null || text.trim() === '' || text.length > MAX_POSTED_RAW_LENGTH) return null;
  return { text, readAt };
}

/** `externalId` must be known: the caller (the adapter) refuses a posting with none before it gets here. */
export function toRawPosting(host: string, site: string, item: WorkdayListItem, detail: WorkdayDetail, externalId: string, readAt: Date): RawPosting {
  const url = detail.externalUrl ?? fallbackUrl(host, site, item.externalPath);
  return buildRawPosting({
    source: WORKDAY_SOURCE,
    externalId,
    url,
    applyUrl: url,
    titleRaw: detail.title ?? item.title,
    locationRaw: detail.location ?? item.locationsText,
    locationsRaw: locationsOf(detail.locationNames),
    workplaceRaw: null,
    employmentTypeRaw: detail.timeType,
    salaryRaw: null,
    salary: null,
    departmentRaw: null,
    teamRaw: null,
    descriptionText: detail.descriptionText,
    postedAt: { value: null, precision: 'unknown' },
    requisitionId: null,
    listed: true,
    revision: listStamp(item),
    postedRaw: postedRawOf(item, readAt),
  });
}
