/**
 * The Ashby job board API, parsed (D8b). PURE: text in, a typed value or a typed problem out; no
 * request, no clock, no randomness. What the real feed looks like is recorded in `fixtures/README.md`
 * (captured 2026-12-22) and the rules below are the Lead's schema rules (row D8b, decision 2).
 *
 * ONE shape: `GET /posting-api/job-board/{slug}?includeCompensation=true` answers an OBJECT
 * `{ "jobs": [...], "apiVersion": "1" }`, each job WITH its description (no index-then-detail step,
 * no change stamp, no pagination). A board that does not exist answers `404 text/plain` `Not Found`;
 * an empty board is expected to be `{"jobs":[], ...}` (UNVERIFIED live).
 *
 * A body that is not JSON is `malformed`; JSON of the wrong shape is `schema_changed`, and its message
 * names the first problem by PATH and index and never quotes a value (a value is the feed's text and may
 * be long, private to a posting or hostile). Unknown extra keys are ignored on purpose: a field Ashby
 * adds must not fail every board. A field we need that disappears does.
 *
 * `isRemote` is NOT read on purpose: it is a company-wide flag that disagrees with `workplaceType` on
 * real postings (`isRemote: true` with `workplaceType: "Hybrid"`). The work mode is `workplaceType` only.
 */

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/** One entry of `compensation.summaryComponents` (only the fields the mapping reads). */
export interface AshbyComponent {
  /** `Salary`, `EquityCashValue`, `EquityPercentage` ... (the vocabulary is the feed's; absent is null). */
  readonly compensationType: string | null;
  /** `1 YEAR`, `1 MONTH`, `NONE` ... verbatim; absent is null. */
  readonly interval: string | null;
  readonly currencyCode: string | null;
  readonly minValue: number | null;
  readonly maxValue: number | null;
  /** `summary` (the words the vendor wrote, for example `OTE $260K`); absent is null. The top-level components of the real feed have none; the tiers' components do. */
  readonly summary: string | null;
}

/** One entry of `compensation.compensationTiers` (only what the salary rule reads: a tier is one pay band of one place). */
export interface AshbyTier {
  readonly title: string | null;
  readonly tierSummary: string | null;
  /** The `summary` of each of the tier's components whose type is `Salary` (blank and absent ones left out). */
  readonly salarySummaries: readonly string[];
}

/** The part of `compensation` the mapping reads. */
export interface AshbyCompensation {
  /** `scrapeableCompensationSalarySummary` verbatim (for example `£92K - £126K`); null when absent or null. */
  readonly salarySummary: string | null;
  readonly summaryComponents: readonly AshbyComponent[];
  /** `compensationTiers`; null when the key is ABSENT (an unverified shape: no structured salary), an array otherwise. */
  readonly tiers: readonly AshbyTier[] | null;
}

/** A job in the shape the rest of the adapter uses. Every optional text is a string or null. */
export interface AshbyPosting {
  /** Ashby's job id (a uuid string); the posting's external id. */
  readonly id: string;
  /** `title`, verbatim (it can have a leading space: the real feed has one). */
  readonly title: string;
  readonly jobUrl: string;
  readonly applyUrl: string;
  /** `isListed`: false for a job that is not publicly listed (J103). */
  readonly isListed: boolean;
  /** `publishedAt` (the first publication, not a change stamp) as an instant. */
  readonly publishedAt: Date;
  readonly department: string | null;
  readonly team: string | null;
  readonly employmentType: string | null;
  readonly location: string | null;
  /** `secondaryLocations[].location`, as the feed wrote them (the mapping de-duplicates). An entry with no `location` is not here. */
  readonly secondaryLocations: readonly string[];
  /** `workplaceType` verbatim (`Remote`, `Hybrid`, `OnSite` seen). Never `isRemote`. */
  readonly workplaceType: string | null;
  readonly descriptionPlain: string | null;
  readonly descriptionHtml: string | null;
  readonly compensation: AshbyCompensation | null;
}

/** 1970-01-01T00:00:00.000Z and 9999-12-31T23:59:59.999Z in epoch milliseconds: the instants the core accepts (`rawPosting.ts`). */
export const MIN_PUBLISHED_AT_MS = 0;
export const MAX_PUBLISHED_AT_MS = 253_402_300_799_999;

type Problem = { readonly kind: 'schema_changed'; readonly message: string };

const schema = (message: string): Problem => ({ kind: 'schema_changed', message });

const isProblem = (value: unknown): value is Problem => typeof value === 'object' && value !== null && 'kind' in value;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A string, or null when the key is absent or null; `undefined` marks a wrong type (the caller names the path). */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

/** A string, or null when the key is ABSENT; a `null` and any other type is `undefined` (the caller names the path). */
function textOrAbsent(value: unknown): string | null | undefined {
  if (value === undefined) return null;
  return typeof value === 'string' ? value : undefined;
}

/** A finite number, or null when absent or null; `undefined` marks a wrong type (a string, a boolean, `Infinity` from `1e999`). */
function optionalNumber(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

const ISO_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/;

/**
 * A strict ISO-8601 timestamp WITH an explicit offset (`2026-12-19T06:47:34.720+00:00`, `...Z`): a valid
 * calendar date and time, then converted to the instant. Null for anything else, and for an instant outside
 * 1970-01-01 to the end of year 9999 (the range the core stores: a year above 9999 would roll the whole
 * board's commit back in Postgres). Fractions beyond milliseconds are cut, never rounded. A leap second
 * (`:60`) and an offset past `23:59` are not accepted.
 */
export function parsePublishedAt(value: string): Date | null {
  const match = ISO_TIMESTAMP.exec(value);
  if (match === null) return null;
  const [, year, month, day, hour, minute, second, fraction, zone] = match;
  const [y, mo, d, h, mi, s] = [year, month, day, hour, minute, second].map(Number);
  if (h > 23 || mi > 59 || s > 59) return null;
  const date = new Date(0);
  // setUTCFullYear keeps years 0 to 99 as written (the `Date.UTC` constructor would read them as 19xx).
  date.setUTCFullYear(y, mo - 1, d);
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null; // 2026-02-30 and the like
  date.setUTCHours(h, mi, s, Number((fraction ?? '').slice(0, 3).padEnd(3, '0')));
  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const offsetHours = Number(zone.slice(1, 3));
    const offsetMins = Number(zone.slice(4, 6));
    if (offsetHours > 23 || offsetMins > 59) return null;
    offsetMinutes = (zone[0] === '-' ? -1 : 1) * (offsetHours * 60 + offsetMins);
  }
  const instant = date.getTime() - offsetMinutes * 60_000;
  if (!Number.isFinite(instant) || instant < MIN_PUBLISHED_AT_MS || instant > MAX_PUBLISHED_AT_MS) return null;
  return new Date(instant);
}

/** `compensation`: only the fields the mapping reads are checked. `where` is the path prefix (`jobs[3].compensation`). */
function readCompensation(record: Record<string, unknown>, where: string): AshbyCompensation | Problem {
  const salarySummary = optionalText(record.scrapeableCompensationSalarySummary);
  if (salarySummary === undefined) return schema(`${where}.scrapeableCompensationSalarySummary is not a string`);
  const components: AshbyComponent[] = [];
  const listed = record.summaryComponents;
  // ABSENT is fine, `null` is not (D8a-2): an array that turned into null is a feed change, never "no components".
  if (listed !== undefined) {
    if (!Array.isArray(listed)) return schema(`${where}.summaryComponents is not an array`);
    for (let index = 0; index < listed.length; index += 1) {
      const entry: unknown = listed[index];
      const at = `${where}.summaryComponents[${index}]`;
      if (!isRecord(entry)) return schema(`${at} is not an object`);
      const compensationType = textOrAbsent(entry.compensationType);
      if (compensationType === undefined) return schema(`${at}.compensationType is not a string`);
      const interval = textOrAbsent(entry.interval);
      if (interval === undefined) return schema(`${at}.interval is not a string`);
      const currencyCode = optionalText(entry.currencyCode);
      if (currencyCode === undefined) return schema(`${at}.currencyCode is not a string`);
      const minValue = optionalNumber(entry.minValue);
      if (minValue === undefined) return schema(`${at}.minValue is not a finite number`);
      const maxValue = optionalNumber(entry.maxValue);
      if (maxValue === undefined) return schema(`${at}.maxValue is not a finite number`);
      const summary = optionalText(entry.summary);
      if (summary === undefined) return schema(`${at}.summary is not a string`);
      components.push({ compensationType, interval, currencyCode, minValue, maxValue, summary });
    }
  }
  const tiers = readTiers(record.compensationTiers, `${where}.compensationTiers`);
  if (isProblem(tiers)) return tiers;
  return { salarySummary, summaryComponents: components, tiers };
}

/**
 * `compensationTiers` (D8b-6): ABSENT reads as null (the salary rule then builds nothing), an array is read, and
 * `null` or any other type is a feed change (the same rule as `summaryComponents`: an array that turned into
 * null must never read as "no tiers"). A tier is an object; its `title`, `tierSummary` and its components'
 * `summary` are text or null; a tier without `components` has no Salary summaries.
 */
function readTiers(listed: unknown, where: string): readonly AshbyTier[] | null | Problem {
  if (listed === undefined) return null;
  if (!Array.isArray(listed)) return schema(`${where} is not an array`);
  const tiers: AshbyTier[] = [];
  for (let index = 0; index < listed.length; index += 1) {
    const entry: unknown = listed[index];
    const at = `${where}[${index}]`;
    if (!isRecord(entry)) return schema(`${at} is not an object`);
    const title = optionalText(entry.title);
    if (title === undefined) return schema(`${at}.title is not a string`);
    const tierSummary = optionalText(entry.tierSummary);
    if (tierSummary === undefined) return schema(`${at}.tierSummary is not a string`);
    const salarySummaries: string[] = [];
    const components = entry.components;
    if (components !== undefined) {
      if (!Array.isArray(components)) return schema(`${at}.components is not an array`);
      for (let position = 0; position < components.length; position += 1) {
        const component: unknown = components[position];
        const inside = `${at}.components[${position}]`;
        if (!isRecord(component)) return schema(`${inside} is not an object`);
        const compensationType = textOrAbsent(component.compensationType);
        if (compensationType === undefined) return schema(`${inside}.compensationType is not a string`);
        const summary = optionalText(component.summary);
        if (summary === undefined) return schema(`${inside}.summary is not a string`);
        if (compensationType === 'Salary' && summary !== null && summary.trim() !== '') salarySummaries.push(summary);
      }
    }
    tiers.push({ title, tierSummary, salarySummaries });
  }
  return tiers;
}

/**
 * One job. `where` is the path prefix for messages (`jobs[3]`). Returns the job or the first problem.
 * The text fields are read by one table so every one gets the same rule.
 */
function readJob(record: Record<string, unknown>, where: string): AshbyPosting | Problem {
  const { id, title, jobUrl, applyUrl, isListed, publishedAt } = record;
  if (typeof id !== 'string' || id.trim() === '') return schema(`${where}.id is not a non-blank string`);
  if (typeof title !== 'string' || title.trim() === '') return schema(`${where}.title is not a non-blank string`);
  if (typeof jobUrl !== 'string') return schema(`${where}.jobUrl is not a string`);
  if (typeof applyUrl !== 'string') return schema(`${where}.applyUrl is not a string`);
  if (typeof isListed !== 'boolean') return schema(`${where}.isListed is not a boolean`);
  if (typeof publishedAt !== 'string') return schema(`${where}.publishedAt is not a string`);
  const published = parsePublishedAt(publishedAt);
  if (published === null) return schema(`${where}.publishedAt is not an ISO-8601 timestamp with an offset, from 1970 to the end of year 9999`);

  const TEXT_FIELDS = ['department', 'team', 'location', 'employmentType', 'workplaceType', 'descriptionPlain', 'descriptionHtml'] as const;
  const texts: Record<(typeof TEXT_FIELDS)[number], string | null> = {
    department: null, team: null, location: null, employmentType: null, workplaceType: null, descriptionPlain: null, descriptionHtml: null,
  };
  for (const field of TEXT_FIELDS) {
    const value = optionalText(record[field]);
    if (value === undefined) return schema(`${where}.${field} is not a string`);
    texts[field] = value;
  }
  // D8b-1: a job must carry at least one description key as a STRING (an empty string is a confirmed empty description).
  // Both keys absent or null is a feed fault, never an erased description: the commit would overwrite the stored text.
  if (texts.descriptionPlain === null && texts.descriptionHtml === null) {
    return schema(`${where}.descriptionPlain and ${where}.descriptionHtml are both absent or null`);
  }

  const secondaryLocations: string[] = [];
  const secondary = record.secondaryLocations;
  // ABSENT and `null` both mean "no secondary places" (D8b-4, the brief's decision 2): nothing stored is erased by it.
  // Any other type, and a non-object member, is a feed change.
  if (secondary !== undefined && secondary !== null) {
    if (!Array.isArray(secondary)) return schema(`${where}.secondaryLocations is not an array`);
    for (let index = 0; index < secondary.length; index += 1) {
      const entry: unknown = secondary[index];
      if (!isRecord(entry)) return schema(`${where}.secondaryLocations[${index}] is not an object`);
      const location = textOrAbsent(entry.location);
      if (location === undefined) return schema(`${where}.secondaryLocations[${index}].location is not a string`);
      if (location !== null) secondaryLocations.push(location);
    }
  }

  let compensation: AshbyCompensation | null = null;
  const rawCompensation = record.compensation;
  if (rawCompensation !== undefined && rawCompensation !== null) {
    if (!isRecord(rawCompensation)) return schema(`${where}.compensation is not an object`);
    const read = readCompensation(rawCompensation, `${where}.compensation`);
    if (isProblem(read)) return read;
    compensation = read;
  }

  return {
    id,
    title,
    jobUrl,
    applyUrl,
    isListed,
    publishedAt: published,
    department: texts.department,
    team: texts.team,
    employmentType: texts.employmentType,
    location: texts.location,
    secondaryLocations,
    workplaceType: texts.workplaceType,
    descriptionPlain: texts.descriptionPlain,
    descriptionHtml: texts.descriptionHtml,
    compensation,
  };
}

function parseJson(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** `GET /posting-api/job-board/{slug}?includeCompensation=true`. */
export function parseBoard(text: string): ParseResult<readonly AshbyPosting[]> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the body is not valid JSON' };
  const body = json.value;
  if (!isRecord(body)) return schema('the body is not an object');
  const jobs = body.jobs;
  if (!Array.isArray(jobs)) return schema('the body has no jobs array');

  const postings: AshbyPosting[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < jobs.length; index += 1) {
    const entry: unknown = jobs[index];
    if (!isRecord(entry)) return schema(`jobs[${index}] is not an object`);
    const job = readJob(entry, `jobs[${index}]`);
    if (isProblem(job)) return job;
    if (seen.has(job.id)) return schema(`jobs[${index}].id repeats an earlier job`);
    seen.add(job.id);
    postings.push(job);
  }
  return { kind: 'ok', value: postings };
}
