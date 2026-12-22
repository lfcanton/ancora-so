/**
 * `RawPosting` (D2, J109): what an adapter returns for ONE posting, whatever the source is
 * (an ATS feed today, a `schema.org/JobPosting` page or a board API later). `source` is a
 * string key (the `boards.ats` column), never an enum of the five ATS. No field here says
 * anything about a role family: the core stays family-neutral (principle: J17, J111).
 *
 * Every key is REQUIRED. A feed that lacks a field says `null` (or `[]`): "unknown" is
 * explicit, so an adapter cannot forget to fill the department or the requisition id, and
 * nothing is invented (principle 1).
 *
 * The description is plain text: the ADAPTER strips markup. The core keeps the first 8,000
 * characters as `descExcerpt` (internal only) and a stable `descHash` (see normalize.ts).
 */
import { z } from 'zod';
import { checkUrl } from './url.ts';

export const SOURCE_KEY = /^[a-z][a-z0-9_]*$/; // same rule as `boards_ats_check`

export const LIMITS = {
  externalId: 256,
  title: 500,
  text: 500,
  locations: 100,
  requisitionId: 256,
  /** The feed's own change stamp, verbatim (`postings.ats_revision_check` has the same limit). */
  revision: 256,
  /** The adapter strips markup; anything beyond this is a feed gone wrong, not a posting. */
  description: 1_000_000,
} as const;

export const POSTED_PRECISIONS = ['exact', 'day', 'unknown'] as const;
export const SALARY_PERIODS = ['year', 'month', 'week', 'day', 'hour'] as const;

const MS_PER_DAY = 86_400_000;

/** Postgres text cannot hold NUL, and a lone surrogate does not survive UTF-8. */
function isStorable(value: string): boolean {
  return !value.includes('\u0000') && value.isWellFormed();
}

function nonBlank(value: string): boolean {
  return value.trim().length > 0;
}

const STORABLE = 'contains NUL or an ill-formed (lone surrogate) character';

function text(max: number) {
  return z.string().max(max).refine(isStorable, STORABLE);
}

function urlField() {
  return z.string().superRefine((value, ctx) => {
    const problem = checkUrl(value);
    if (problem !== null) ctx.addIssue({ code: 'custom', message: `url ${problem}` });
  });
}

/**
 * `postedAt` never invents a time (principle 1, J110):
 * - `exact`: the feed gave a timestamp;
 * - `day`: the feed gave only a date (or a relative day such as Workday's "Posted 3 days
 *   ago"): `value` is that day at 00:00:00.000 UTC and nothing finer is claimed;
 * - `unknown`: `value` is null ("Posted 30+ days ago", or no date at all).
 */
export const postedAtSchema = z
  .strictObject({
    value: z.date().nullable(),
    precision: z.enum(POSTED_PRECISIONS),
  })
  .superRefine((postedAt, ctx) => {
    if (postedAt.precision === 'unknown') {
      if (postedAt.value !== null) ctx.addIssue({ code: 'custom', message: 'unknown precision needs a null value' });
      return;
    }
    if (postedAt.value === null) {
      ctx.addIssue({ code: 'custom', message: `${postedAt.precision} precision needs a date` });
    } else if (postedAt.precision === 'day' && postedAt.value.getTime() % MS_PER_DAY !== 0) {
      ctx.addIssue({ code: 'custom', message: 'day precision must be 00:00:00.000 UTC' });
    }
  });

/** Structured pay when the feed has it. `salaryRaw` keeps the feed's own text. */
export const salarySchema = z
  .strictObject({
    min: z.number().finite().nonnegative().nullable(),
    max: z.number().finite().nonnegative().nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
    period: z.enum(SALARY_PERIODS).nullable(),
  })
  .superRefine((salary, ctx) => {
    if (salary.min !== null && salary.max !== null && salary.min > salary.max) {
      ctx.addIssue({ code: 'custom', message: 'salary min is above max' });
    }
  });

export const rawPostingSchema = z.strictObject({
  source: z.string().regex(SOURCE_KEY),
  /** Unique per board (validate.ts). The feed's own id, as a string. */
  externalId: text(LIMITS.externalId).refine(nonBlank, 'externalId is blank'),
  url: urlField(),
  /** The posting's own apply link (C4); an adapter whose feed has none repeats `url`. */
  applyUrl: urlField(),
  /** Exactly as the feed gave it. Never edited, never lower-cased. */
  titleRaw: text(LIMITS.title).refine(nonBlank, 'titleRaw is blank'),
  /** `cleanTitle(titleRaw, locations)`; build it with `buildRawPosting` (normalize.ts). */
  titleClean: text(LIMITS.title).refine(nonBlank, 'titleClean is blank'),
  locationRaw: text(LIMITS.text).nullable(),
  /** Every location when the feed has several (empty when it has one or none). */
  locationsRaw: z.array(text(LIMITS.text).refine(nonBlank, 'location is blank')).max(LIMITS.locations),
  workplaceRaw: text(LIMITS.text).nullable(),
  employmentTypeRaw: text(LIMITS.text).nullable(),
  salaryRaw: text(LIMITS.text).nullable(),
  salary: salarySchema.nullable(),
  /** Greenhouse `departments`, Lever `categories.team`, Personio `department`. Null when the feed lacks it. */
  departmentRaw: text(LIMITS.text).nullable(),
  teamRaw: text(LIMITS.text).nullable(),
  descriptionText: text(LIMITS.description),
  postedAt: postedAtSchema,
  /** A requisition id the feed shows separately from its own id (C4). */
  requisitionId: text(LIMITS.requisitionId).refine(nonBlank, 'requisitionId is blank').nullable(),
  /** False for a posting the feed marks as not publicly listed (Ashby `isListed: false`, J103). */
  listed: z.boolean(),
  /**
   * The feed's own change stamp of THIS revision of the posting, verbatim (Greenhouse `updated_at`);
   * null for a feed that has none. An index-then-detail adapter compares it with `FetchContext.known`
   * to decide which details to fetch (architecture §4.4). It is stored (`postings.ats_revision`) but is
   * NOT part of `input_hash`: a new stamp with identical content must not reclassify the posting.
   */
  revision: text(LIMITS.revision).refine(nonBlank, 'revision is blank').nullable(),
});

/** `UnchangedPosting` (adapter.ts): presence only, an id and the stamp it was listed at. Strict: no other key. */
export const unchangedPostingSchema = z.strictObject({
  externalId: text(LIMITS.externalId).refine(nonBlank, 'externalId is blank'),
  revision: text(LIMITS.revision).refine(nonBlank, 'revision is blank'),
});

export type RawPosting = z.infer<typeof rawPostingSchema>;
export type PostedAt = z.infer<typeof postedAtSchema>;
export type Salary = z.infer<typeof salarySchema>;
export type PostedPrecision = (typeof POSTED_PRECISIONS)[number];
