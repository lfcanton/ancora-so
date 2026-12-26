/**
 * A Recruitee offer becomes a `RawPosting` (D8c, the Lead's mapping table). The whole feed is one request and
 * every offer carries its description, so there is no revision: `revision` is null (`updated_at` exists, but
 * the list already holds the full text, so nothing is compared with a stored stamp) and every poll is a full body.
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `workplaceRaw` is the NAME of the one work-mode flag that is true (`remote`, `hybrid` or `on_site`), and
 *   null when none or several are true (the real feed has 271 of 307 offers with `hybrid: true`, 107 with
 *   `on_site: true`, some with both: "several true" is "not stated", never a pick). D9 maps the vocabulary;
 * - `locationRaw` is `location` (the feed's own text, `Terneuzen, Zeeland, Nederland`); `locationsRaw` is the
 *   `locations[].name` list (`Terneuzen`), only when it names more than one distinct place. A `locations[].state`
 *   can disagree with the city (a real offer lists Breda in Gelderland), so only `name` is read;
 * - `teamRaw` is null (no such field; `tags` are labels, never copied);
 * - `salaryRaw` is null (the feed has no text form of the pay; one is never formatted here). `salary` is built
 *   only from an unambiguous structured source (`salaryOf`);
 * - `listed` is false when the offer is not `published`, when `close_at` is not a strict timestamp (freshness
 *   uncertain: hide), or when the close time is at or before the poll's clock. The pipeline treats a
 *   `listed: false` posting as ABSENT (never inserted, never counted; see the report of row D8c and `lifecycle/plan.ts`).
 * - `postedAt` is `published_at` as `exact` only when it is not more than one day ahead of the poll's clock
 *   (`../common/postedDate.ts`); otherwise it is unknown (backlog 255 e).
 *
 * NOT PARSED ON PURPOSE: `tags`, the translations, `city`, `country`, `state_name` and
 * `locations[].state` (D9 reads the location text), `min_hours`, `max_hours`, `experience_code`, `education_code`,
 * `category_code`, `created_at`, `updated_at`.
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting, Salary } from '../../core/rawPosting.ts';
import { isPlausiblePostedDate } from '../common/postedDate.ts';
import { parseFeedTimestamp, type RecruiteeOffer, type RecruiteeSalary } from './parse.ts';
import { offerDescription } from './text.ts';

export const RECRUITEE_SOURCE = 'recruitee';

/** The only `status` that is a public offer. Every other value (UNVERIFIED live: `archived`, `draft` ...) is hidden. */
export const PUBLISHED_STATUS = 'published';

/** A blank or absent text is nothing. */
const textOf = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value);

/**
 * The description text of an offer from its raw sources (`text.ts`, D8c-3): the usable parts of `description` and
 * `requirements` joined by one blank line, an identical part once, `''` when every source is blank (a confirmed empty
 * description). `parseBoard` has already refused an offer with a non-blank source and no usable text, and offers carry
 * the result as `descriptionText`; this function exists for callers that hold only the two sources, and THROWS on that
 * unreachable case rather than invent an empty text (an erasure) or store a `�`.
 */
export function descriptionText(offer: Pick<RecruiteeOffer, 'description' | 'requirements'>): string {
  const described = offerDescription(offer);
  if (described.kind === 'unusable') throw new Error(`the ${described.source} has no usable text (parseBoard refuses such an offer)`);
  return described.text;
}

/** The location list: `locations[].name`, blanks dropped, de-duplicated (first wins); `[]` unless more than one distinct place remains. */
export function locationsOf(names: readonly string[]): string[] {
  const distinct = [...new Set(names.filter((name) => name.trim() !== ''))];
  return distinct.length > 1 ? distinct : [];
}

/** The work-mode flags in the feed's own key names: the one that is true, or null when none or several are. */
export function workplaceOf(offer: Pick<RecruiteeOffer, 'remote' | 'hybrid' | 'onSite'>): 'remote' | 'hybrid' | 'on_site' | null {
  const set = ([['remote', offer.remote], ['hybrid', offer.hybrid], ['on_site', offer.onSite]] as const).filter(([, value]) => value === true);
  return set.length === 1 ? set[0][0] : null;
}

/** The ONLY periods that become a pay period: the feed's own word, exactly (`month` seen; the rest UNVERIFIED). Any other word or null gives no salary. */
export const RECRUITEE_SALARY_PERIODS: readonly NonNullable<Salary['period']>[] = ['year', 'month', 'week', 'day', 'hour'];

const CURRENCY = /^[A-Z]{3}$/;
/** A bound as text: digits, optionally a decimal part. No sign, no exponent, no separator, no spaces. */
const DECIMAL = /^\d+(?:\.\d+)?$/;

/** The most significant digits a bound may carry: a double holds 15 decimal digits faithfully. */
const MAX_SIGNIFICANT_DIGITS = 15;

/** The smallest non-zero bound money can carry: a non-zero bound below 0.01 is unrepresentable, so the whole salary is null. */
const MIN_POSITIVE_BOUND = 0.01;

/** The result of reading one bound: a number, `null` (the bound is simply not there) or `unrepresentable`. */
const UNREPRESENTABLE = Symbol('unrepresentable');
type Bound = number | null | typeof UNREPRESENTABLE;

/** Significant digits of a finite non-negative number as JavaScript prints it (`1.5e-7` has 2, `12000000000000000000` has 2). */
function printedDigits(value: number): number {
  const mantissa = String(value).split('e', 1)[0].replace('.', '').replace(/^0+/, '').replace(/0+$/, '');
  return mantissa.length;
}

/**
 * One bound of the pay (D8c-4). `null` is no bound. A string must be a plain decimal (`DECIMAL`), carry at most 15
 * digits once the leading zeros are gone (so `9007199254740992` and `9007199254740993` are both refused: 16 digits), and
 * convert to a safe finite number that is not 0 unless every digit is 0 (a tiny decimal that underflows is not "0").
 * A number must be finite and non-negative, and a safe integer or print with at most 15 significant digits. A non-zero
 * bound below 0.01 (string or number) is unrepresentable money too: the denormal range rounds distinct bounds to the
 * same value (6e-324 and 4e-324), which would let an inverted range pass. Anything else (blank, `1e3`, `12,5`, `-1`,
 * `Infinity`) is UNREPRESENTABLE: the caller drops the WHOLE salary, because a range that silently loses one end is false.
 */
function boundOf(value: string | number | null): Bound {
  if (value === null) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return UNREPRESENTABLE;
    if (value !== 0 && value < MIN_POSITIVE_BOUND) return UNREPRESENTABLE;
    if (!Number.isSafeInteger(value) && printedDigits(value) > MAX_SIGNIFICANT_DIGITS) return UNREPRESENTABLE;
    return value + 0; // -0 becomes 0
  }
  if (!DECIMAL.test(value)) return UNREPRESENTABLE;
  const digits = value.replace('.', '').replace(/^0+/, '');
  if (digits.length > MAX_SIGNIFICANT_DIGITS) return UNREPRESENTABLE;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount > Number.MAX_SAFE_INTEGER) return UNREPRESENTABLE;
  if (amount === 0 && digits !== '') return UNREPRESENTABLE;
  if (amount !== 0 && amount < MIN_POSITIVE_BOUND) return UNREPRESENTABLE;
  return amount;
}

/**
 * Structured pay (principle 1: nothing guessed). Built only when ALL of these hold (D8c-6):
 * - `currency` is three upper-case letters;
 * - `period` is exactly `year`, `month`, `week`, `day` or `hour` (the feed's own word). A null period gives `null`
 *   even with a min and a max: the amount alone is ambiguous (the real feed has `5086` to `8476` EUR with a null
 *   period), so it is never presented as monthly or yearly;
 * - at least one of `min` and `max` is present, and EVERY present bound converts faithfully (`boundOf`, D8c-4): a bound
 *   that is present but unrepresentable makes the whole salary `null`, never a range with one end lost; a bound that is
 *   simply null or absent stays allowed next to the other;
 * - min is not above max (a feed fault: `salary: null`, not a failure).
 * Anything else is `null`. There is no text form to keep, so `salaryRaw` is always null.
 */
export function salaryOf(salary: RecruiteeSalary | null): Salary | null {
  if (salary === null) return null;
  const { currency, period } = salary;
  if (currency === null || !CURRENCY.test(currency)) return null;
  if (period === null || !(RECRUITEE_SALARY_PERIODS as readonly string[]).includes(period)) return null;
  const min = boundOf(salary.min);
  const max = boundOf(salary.max);
  if (min === UNREPRESENTABLE || max === UNREPRESENTABLE) return null;
  if (min === null && max === null) return null;
  if (min !== null && max !== null && min > max) return null;
  return { min, max, currency, period: period as NonNullable<Salary['period']> };
}

/**
 * Is the offer on the board at `now`? False when `status` is not `published`; when `close_at` is present but is not a
 * strict `YYYY-MM-DD HH:MM:SS UTC` timestamp (the freshness is uncertain: hide); and when the close time is at or
 * before `now` (it is over). A null or absent `close_at` is an open offer (every real offer has null).
 */
export function isListed(offer: Pick<RecruiteeOffer, 'status' | 'closeAt'>, now: Date): boolean {
  if (offer.status !== PUBLISHED_STATUS) return false;
  if (offer.closeAt === null) return true;
  const closes = parseFeedTimestamp(offer.closeAt);
  if (closes === null) return false;
  return closes.getTime() > now.getTime();
}

/** `now` is the poll's clock (`ctx.now()`), read once per fetch: it is used for `close_at` and the posted-date plausibility rule. */
export function toRawPosting(offer: RecruiteeOffer, now: Date): RawPosting {
  const posted = offer.publishedAt !== null && isPlausiblePostedDate(offer.publishedAt, now) ? offer.publishedAt : null;
  return buildRawPosting({
    source: RECRUITEE_SOURCE,
    externalId: String(offer.id),
    url: offer.careersUrl,
    applyUrl: offer.careersApplyUrl,
    titleRaw: offer.title,
    locationRaw: textOf(offer.location),
    locationsRaw: locationsOf(offer.locationNames),
    workplaceRaw: workplaceOf(offer),
    employmentTypeRaw: offer.employmentTypeCode,
    salaryRaw: null,
    salary: salaryOf(offer.salary),
    departmentRaw: offer.department,
    teamRaw: null,
    descriptionText: offer.descriptionText,
    postedAt: posted === null ? { value: null, precision: 'unknown' } : { value: posted, precision: 'exact' },
    requisitionId: null,
    listed: isListed(offer, now),
    revision: null,
  });
}
