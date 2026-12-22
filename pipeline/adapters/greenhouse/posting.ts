/**
 * A Greenhouse DETAIL becomes a `RawPosting` (D7b, the Lead's mapping table). The posting is built
 * from the detail response ONLY, so its content and its `revision` come from the same answer.
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `workplaceRaw`, `employmentTypeRaw`, `salaryRaw`, `salary` and `teamRaw` have no field;
 * - the location is `location.name` verbatim (several places in one " • " joined string); splitting
 *   it is the location parser's job (D9, D10b), not the adapter's.
 *
 * NOT PARSED ON PURPOSE (each is a backlog line): `metadata` (customer-defined fields that may hold
 * a workplace or an employment type), `pay_input_ranges` (shape unverified), `offices`,
 * `application_deadline`, `data_compliance` (applicant consent, not posting freshness: that reading
 * of the docs is unverified), `language`, and the `ai_*` fields.
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { finishDescription, MAX_DESCRIPTION_CHARS } from '../common/description.ts';
import { decodeEntities, htmlToText } from '../common/htmlText.ts';
import type { GreenhouseDetail } from './parse.ts';

export const GREENHOUSE_SOURCE = 'greenhouse';

/** The description cut (100,000 characters) is shared with the other adapters: `../common/description.ts`. */
export { MAX_DESCRIPTION_CHARS };

/** Greenhouse's `content` is entity-escaped HTML: decode, strip the tags, decode again (see `htmlToText`). */
export function descriptionText(content: string): string {
  return finishDescription(htmlToText(decodeEntities(content)));
}

/** The department names in order, each once, joined with " | "; null when there is none. */
export function departmentOf(names: readonly string[]): string | null {
  const unique = [...new Set(names)];
  return unique.length === 0 ? null : unique.join(' | ');
}

export function toRawPosting(detail: GreenhouseDetail): RawPosting {
  return buildRawPosting({
    source: GREENHOUSE_SOURCE,
    externalId: String(detail.id),
    url: detail.absoluteUrl,
    applyUrl: detail.absoluteUrl,
    titleRaw: detail.title,
    locationRaw: detail.locationName,
    locationsRaw: [],
    workplaceRaw: null,
    employmentTypeRaw: null,
    salaryRaw: null,
    salary: null,
    departmentRaw: departmentOf(detail.departments),
    teamRaw: null,
    descriptionText: descriptionText(detail.content),
    postedAt: detail.firstPublished === null ? { value: null, precision: 'unknown' } : { value: detail.firstPublished, precision: 'exact' },
    requisitionId: detail.requisitionId,
    listed: true,
    revision: detail.updatedAt,
  });
}
