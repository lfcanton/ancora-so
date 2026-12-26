/**
 * An Ashby job becomes a `RawPosting` (D8b, the Lead's mapping table). The whole feed is one request and
 * every job carries its description, so there is no revision: `revision` is null (Ashby sends no change
 * stamp: `publishedAt` is the first publication) and every poll is a full body.
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `workplaceRaw` is `workplaceType` verbatim (`Remote`, `Hybrid`, `OnSite`), NEVER `isRemote` (a
 *   company-wide flag: the real feed has `isRemote: true` with `workplaceType: "Hybrid"`). D9 maps the vocabulary;
 * - `departmentRaw` is `department` and `teamRaw` is `team`, two fields of their own;
 * - `salaryRaw` is `compensation.scrapeableCompensationSalarySummary` verbatim (NOT `compensationTierSummary`,
 *   which carries tier text and equity words). `salary` is built only from ONE unambiguous Salary component
 *   of a posting with ONE pay tier and no OTE or variable-pay words (`salaryOf`); anything else is `null` and
 *   `salaryRaw` stays;
 * - `listed` is `isListed`: a `false` job is passed through as `listed: false` and the pipeline treats it as
 *   ABSENT (never inserted, never counted; see the report of row D8b and `lifecycle/plan.ts`).
 * - `postedAt` is `publishedAt` as `exact` only when it is not more than one day ahead of the observation day
 *   (`../common/postedDate.ts`); otherwise it is unknown (backlog 255 e).
 *
 * NOT PARSED ON PURPOSE: `isRemote`, `address` (D9 reads the location text), `shouldDisplayCompensationOnJobPostings`,
 * the per-tier amounts of `compensationTiers` (a per-tier, per-location pay is not summarised into one number;
 * only the tier count, its title and its summary texts are read, to decide whether a salary may be built).
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting, Salary } from '../../core/rawPosting.ts';
import { finishDescription, repairText, usablePlainText } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';
import { isPlausiblePostedDate } from '../common/postedDate.ts';
import type { AshbyComponent, AshbyCompensation, AshbyPosting } from './parse.ts';

export const ASHBY_SOURCE = 'ashby';

/** A blank or absent text is nothing. */
const textOf = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value);

/**
 * The description (D8b-1): `descriptionPlain` when its SANITIZED text (NUL dropped, a lone surrogate repaired,
 * then trimmed) still has real text after removing every U+FFFD; otherwise the HTML twin through `htmlToText`
 * (Ashby's HTML is real HTML, not entity-escaped, so there is no first decode), sanitized and trimmed the same
 * way; otherwise `''`. So a NUL-only or U+FFFD-only plain field falls back to the HTML. The parser guarantees
 * that at least one of the two keys was a string (both absent is `schema_changed`: the commit overwrites the
 * stored description, so an omitted one must never reach here), which makes `''` a CONFIRMED empty description.
 * Cut to the shared 100,000 characters.
 */
export function descriptionText(posting: Pick<AshbyPosting, 'descriptionPlain' | 'descriptionHtml'>): string {
  const plain = usablePlainText(posting.descriptionPlain ?? '');
  if (plain !== null) return finishDescription(plain);
  return finishDescription(repairText(posting.descriptionHtml === null ? '' : htmlToText(posting.descriptionHtml)).trim());
}

/** The location list: `location` first, then each secondary location; de-duplicated (first wins), blanks dropped; `[]` when there is no usable secondary entry. */
export function locationsOf(location: string | null, secondaryLocations: readonly string[]): string[] {
  if (!secondaryLocations.some((entry) => entry.trim() !== '')) return [];
  return [...new Set([location ?? '', ...secondaryLocations].filter((entry) => entry.trim() !== ''))];
}

/** The ONLY intervals that become a pay period: an explicit table, never a parse of the text. */
export const INTERVAL_PERIODS: Readonly<Record<string, NonNullable<Salary['period']>>> = {
  '1 YEAR': 'year',
  '1 MONTH': 'month',
  '1 WEEK': 'week',
  '1 DAY': 'day',
  '1 HOUR': 'hour',
};

const CURRENCY = /^[A-Z]{3}$/;

/**
 * The words that mark pay that is not plain base pay (D8b-6): `OTE` (on-target earnings, variable pay included),
 * `on-target`, `on target`, `commission`, `variable`. One table; matched case-insensitively on word boundaries
 * (a plural also counts). Edit the list here only.
 */
export const VARIABLE_PAY_WORDS: readonly string[] = ['OTE', 'on-target', 'on target', 'commission', 'variable'];

const VARIABLE_PAY = new RegExp(`\\b(?:${VARIABLE_PAY_WORDS.map((word) => word.replace(/[-\s]/g, '[-\\s]')).join('|')})s?\\b`, 'i');

/**
 * Structured pay (principle 1: nothing guessed). Built only when ALL of these hold (D8b-6):
 * - `compensationTiers` is an array with EXACTLY ONE tier (absent, empty or several tiers is `null`: several
 *   tiers are several places or bands, and one summary range across them is not one person's pay);
 * - none of the tier's `tierSummary`, its `title` or the Salary components' `summary` texts (the component
 *   itself and the tier's) holds a word of `VARIABLE_PAY_WORDS` (an OTE range is not base pay);
 * - `summaryComponents` has EXACTLY ONE `Salary` component with a three-letter upper-case `currencyCode`, an
 *   interval in `INTERVAL_PERIODS` and finite, non-negative `minValue`/`maxValue` (one may be null when the
 *   other is a number; both null is no salary; min above max is a feed fault and is also no salary, not a failure).
 * Anything else is `null`, and `salaryRaw` stays the vendor's summary. Equity, bonus and hours components are ignored.
 */
export function salaryOf(compensation: Pick<AshbyCompensation, 'summaryComponents' | 'tiers'> | null): Salary | null {
  if (compensation === null) return null;
  if (compensation.tiers === null || compensation.tiers.length !== 1) return null;
  const [tier] = compensation.tiers;
  const salaries = compensation.summaryComponents.filter((component: AshbyComponent) => component.compensationType === 'Salary');
  if (salaries.length !== 1) return null;
  const [component] = salaries;
  const words = [tier.tierSummary, tier.title, component.summary, ...tier.salarySummaries];
  if (words.some((text) => text !== null && VARIABLE_PAY.test(text))) return null;
  if (component.currencyCode === null || !CURRENCY.test(component.currencyCode)) return null;
  // `hasOwn`: an interval of "constructor" or "toString" must not find a property of Object.prototype.
  if (component.interval === null || !Object.hasOwn(INTERVAL_PERIODS, component.interval)) return null;
  const period = INTERVAL_PERIODS[component.interval];
  const { minValue: min, maxValue: max } = component;
  if (min === null && max === null) return null;
  if ((min !== null && min < 0) || (max !== null && max < 0)) return null;
  if (min !== null && max !== null && min > max) return null;
  return { min, max, currency: component.currencyCode, period };
}

/** `observedAt` is the observation instant (`ctx.now()`): a `publishedAt` more than one day ahead of its day is no date (`../common/postedDate.ts`). */
export function toRawPosting(posting: AshbyPosting, observedAt: Date): RawPosting {
  const posted = isPlausiblePostedDate(posting.publishedAt, observedAt) ? posting.publishedAt : null;
  return buildRawPosting({
    source: ASHBY_SOURCE,
    externalId: posting.id,
    url: posting.jobUrl,
    applyUrl: posting.applyUrl,
    titleRaw: posting.title,
    locationRaw: textOf(posting.location),
    locationsRaw: locationsOf(posting.location, posting.secondaryLocations),
    workplaceRaw: posting.workplaceType,
    employmentTypeRaw: posting.employmentType,
    salaryRaw: textOf(posting.compensation?.salarySummary ?? null),
    salary: salaryOf(posting.compensation),
    departmentRaw: posting.department,
    teamRaw: posting.team,
    descriptionText: descriptionText(posting),
    postedAt: posted === null ? { value: null, precision: 'unknown' } : { value: posted, precision: 'exact' },
    requisitionId: null,
    listed: posting.isListed,
    revision: null,
  });
}
