/**
 * A Lever posting becomes a `RawPosting` (D8a, the Lead's mapping table). The whole feed is one
 * request and every posting carries its description, so there is no revision: `revision` is null
 * (Lever sends no change stamp) and every poll is a full body.
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `departmentRaw` is `categories.department` (a category the docs list and the captured board does
 *   not use) and NEVER the team: Lever's `categories.team` is a field of its own, `teamRaw`;
 * - `workplaceRaw` is `workplaceType` verbatim (`hybrid`, `onsite` seen; `remote` and `unspecified` are
 *   in the docs, unverified here). D9 maps the vocabulary; `unspecified` stays as the feed wrote it;
 * - `salaryRaw` and `salary` are null: the `salaryRange` shape is unverified (absent on all 315
 *   captured postings), so it is a backlog line and never guessed;
 * - the location is `categories.location` verbatim; `allLocations` is a list only when it has more
 *   than one distinct entry (a board with one place says it twice: `location` and `allLocations`).
 *
 * NOT PARSED ON PURPOSE: `country` (an ISO code the location parser will read from the text),
 * `salaryRange`, `opening`/`descriptionBody` (their plain twins are inside `descriptionPlain`).
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { finishDescription } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';
import type { LeverPosting } from './parse.ts';

export const LEVER_SOURCE = 'lever';

/** A blank or absent text is nothing. */
const textOf = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value);

/**
 * The description: `descriptionPlain` (the opening plus the body), then for each list its heading and
 * its bullets, then `additionalPlain`; each part trimmed, empty parts dropped, joined by a blank line.
 * The `lists` and the `additional` text are NOT inside `descriptionPlain` (captured 2026-12-22).
 * When a plain text is absent its HTML twin is used (`htmlToText`: Lever's HTML is real HTML, not
 * entity-escaped like Greenhouse's, so there is no first decode). Lever always sends the fields, and
 * there is no unchanged path here, so an all-empty description is `''`, not an erased one.
 */
export function descriptionText(posting: Pick<LeverPosting, 'descriptionPlain' | 'descriptionHtml' | 'lists' | 'additionalPlain' | 'additionalHtml'>): string {
  const parts: string[] = [];
  parts.push(posting.descriptionPlain ?? (posting.descriptionHtml === null ? '' : htmlToText(posting.descriptionHtml)));
  for (const list of posting.lists) {
    if (list.text !== null) parts.push(list.text);
    if (list.content !== null) parts.push(htmlToText(list.content));
  }
  parts.push(posting.additionalPlain ?? (posting.additionalHtml === null ? '' : htmlToText(posting.additionalHtml)));
  return finishDescription(
    parts
      .map((part) => part.trim())
      .filter((part) => part !== '')
      .join('\n\n'),
  );
}

/** `allLocations` as a list of places: de-duplicated (first occurrence wins), blanks dropped, and only when it names MORE than one. */
export function locationsOf(allLocations: readonly string[]): string[] {
  const distinct = [...new Set(allLocations.filter((location) => location.trim() !== ''))];
  return distinct.length > 1 ? distinct : [];
}

export function toRawPosting(posting: LeverPosting): RawPosting {
  return buildRawPosting({
    source: LEVER_SOURCE,
    externalId: posting.id,
    url: posting.hostedUrl,
    applyUrl: posting.applyUrl,
    titleRaw: posting.title,
    locationRaw: textOf(posting.location),
    locationsRaw: locationsOf(posting.allLocations),
    workplaceRaw: posting.workplaceType,
    employmentTypeRaw: posting.commitment,
    salaryRaw: null,
    salary: null,
    departmentRaw: posting.department,
    teamRaw: posting.team,
    descriptionText: descriptionText(posting),
    postedAt: { value: posting.createdAt, precision: 'exact' },
    requisitionId: null,
    listed: true,
    revision: null,
  });
}
