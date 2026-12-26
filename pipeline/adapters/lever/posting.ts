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
 * - `postedAt` is `createdAt` as `exact` only when it is not more than one day ahead of the observation
 *   day (`../common/postedDate.ts`); otherwise it is unknown (backlog 255 e);
 * - the location is `categories.location` verbatim; `allLocations` is a list only when it has more
 *   than one distinct entry (a board with one place says it twice: `location` and `allLocations`).
 *
 * NOT PARSED ON PURPOSE: `country` (an ISO code the location parser will read from the text),
 * `salaryRange`, `opening`/`descriptionBody` (their plain twins are inside `descriptionPlain`).
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { finishDescription, repairText, usablePlainText } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';
import { isPlausiblePostedDate } from '../common/postedDate.ts';
import type { LeverPosting } from './parse.ts';

export const LEVER_SOURCE = 'lever';

/** A blank or absent text is nothing. */
const textOf = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value);

/**
 * One part of the description (D8b-1): the plain text when its SANITIZED text (NUL dropped, a lone surrogate
 * repaired, trimmed) still has real text after removing every U+FFFD, otherwise its HTML twin through
 * `htmlToText` (Lever's HTML is real HTML, not entity-escaped like Greenhouse's, so there is no first decode),
 * sanitized and trimmed the same way, otherwise `''`.
 */
function partText(plain: string | null, html: string | null): string {
  const text = usablePlainText(plain ?? '');
  if (text !== null) return text;
  return repairText(html === null ? '' : htmlToText(html)).trim();
}

/**
 * The description: `descriptionPlain` (the opening plus the body), then for each list its heading and
 * its bullets, then `additionalPlain`; each part trimmed, empty parts dropped, joined by a blank line.
 * The `lists` and the `additional` text are NOT inside `descriptionPlain` (captured 2026-12-22).
 * A plain part that is blank after sanitizing falls back to its HTML twin (`partText`). The parser
 * guarantees the posting carried at least one description part or list as a string (none at all is
 * `schema_changed`: the commit overwrites the stored description, so an omitted one must never reach
 * here), which makes an all-empty description `''` a CONFIRMED empty one.
 */
export function descriptionText(posting: Pick<LeverPosting, 'descriptionPlain' | 'descriptionHtml' | 'lists' | 'additionalPlain' | 'additionalHtml'>): string {
  const parts: string[] = [];
  parts.push(partText(posting.descriptionPlain, posting.descriptionHtml));
  for (const list of posting.lists) {
    if (list.text !== null) parts.push(list.text);
    if (list.content !== null) parts.push(htmlToText(list.content));
  }
  parts.push(partText(posting.additionalPlain, posting.additionalHtml));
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

/** `observedAt` is the observation instant (`ctx.now()`): a `createdAt` more than one day ahead of its day is no date (`../common/postedDate.ts`). */
export function toRawPosting(posting: LeverPosting, observedAt: Date): RawPosting {
  const posted = isPlausiblePostedDate(posting.createdAt, observedAt) ? posting.createdAt : null;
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
    postedAt: posted === null ? { value: null, precision: 'unknown' } : { value: posted, precision: 'exact' },
    requisitionId: null,
    listed: true,
    revision: null,
  });
}
