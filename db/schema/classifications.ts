import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { postings } from './postings.ts';
import { inList } from './sql.ts';

/**
 * The role taxonomy is data, not schema (J17, J111): families and roles are rows,
 * `enabled` switches a role on. No enum or check ever names a family.
 * A role key belongs to exactly one family (GC-3), hence the unique `role`.
 */
export const roleTaxonomy = pgTable(
  'role_taxonomy',
  {
    family: text('family').notNull(),
    role: text('role').notNull(),
    enabled: boolean('enabled').notNull().default(false),
  },
  (t) => [
    primaryKey({ name: 'role_taxonomy_pk', columns: [t.family, t.role] }),
    unique('role_taxonomy_role_uq').on(t.role),
  ],
);

export const CLASS_STATUSES = ['classified', 'pending'] as const;
export const TRACKS = ['ic', 'management', 'not_stated'] as const;
export const VISA = ['sponsors', 'no', 'not_stated'] as const;
export const RELOCATION = ['supports', 'no', 'not_stated'] as const;
export const PORTFOLIO = ['required', 'case_study', 'not_stated'] as const;
export const EQUITY = ['offered', 'not_stated'] as const;
/** IC levels, then management levels (architecture §3). Null means "Not stated". */
export const SENIORITIES = [
  'junior',
  'mid',
  'senior',
  'staff',
  'principal',
  'manager',
  'head',
  'director_plus',
] as const;
export const WORK_MODES = ['onsite', 'hybrid', 'remote'] as const;
/** `week` is a real period of the feeds (Ashby `1 WEEK`, Recruitee `week`); migration 0008 lets the column hold it. There is no conversion between periods (backlog 217). */
export const SALARY_PERIODS = ['year', 'month', 'week', 'day', 'hour'] as const;
/** At most 5 key skills (architecture §3). */
export const KEY_SKILLS_MAX = 5;

/**
 * One candidate row per (posting, version) (§4.4). A new version is written alongside the
 * old one. "Current" is not stored (D1a-1): a classification is current when its `version`
 * equals `active_policy_version.version`, so the one-row pointer is the only source of truth,
 * activation and rollback are one UPDATE of that row, and no classification row is rewritten.
 * The unique `(posting_id, version)` guarantees at most one current row per posting.
 * Per-family facts live in the `family_facts` JSON (research-marketing §5.6).
 */
export const classifications = pgTable(
  'classifications',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    postingId: bigint('posting_id', { mode: 'number' })
      .notNull()
      .references(() => postings.id, { onDelete: 'cascade' }),
    /** Rules or model version label (C6). */
    version: text('version').notNull(),
    /** The posting's `input_hash` this row was computed from (C6). */
    inputHash: text('input_hash').notNull(),
    status: text('status').notNull(),
    /** Null only while `status = 'pending'` (role uncertain, §4.2); both or neither. */
    roleFamily: text('role_family'),
    role: text('role'),
    roleConfidence: numeric('role_confidence', { precision: 4, scale: 3 }),
    track: text('track').notNull().default('not_stated'),
    experienceMin: integer('experience_min'),
    experienceMax: integer('experience_max'),
    languages: text('languages').array(),
    visa: text('visa').notNull().default('not_stated'),
    relocation: text('relocation').notNull().default('not_stated'),
    tools: text('tools').array(),
    remoteHours: text('remote_hours'),
    keySkills: text('key_skills').array(),
    reportsTo: text('reports_to'),
    portfolio: text('portfolio').notNull().default('not_stated'),
    interviewProcess: text('interview_process'),
    equity: text('equity').notNull().default('not_stated'),
    /** J49 */
    applyBy: date('apply_by', { mode: 'string' }),
    /** Model-written, shown only above the confidence threshold; null when not allowed (J39). */
    summary: text('summary'),
    focusTags: text('focus_tags').array(),
    seniority: text('seniority'),
    employmentType: text('employment_type'),
    workMode: text('work_mode'),
    remoteRegions: text('remote_regions').array(),
    /** ISO codes, for "Remote · from Netherlands" (R8). */
    remoteCountries: text('remote_countries').array(),
    countries: text('countries').array(),
    /** `geo_cities.geoname_id` values (no foreign key: Postgres cannot reference array elements). */
    cityIds: integer('city_ids').array(),
    salaryMin: integer('salary_min'),
    salaryMax: integer('salary_max'),
    salaryCurrency: text('salary_currency'),
    salaryPeriod: text('salary_period'),
    /** Per-field source (rule | model) and confidence: `{ field: { source, confidence } }`. */
    fieldMeta: jsonb('field_meta').notNull().default(sql`'{}'::jsonb`),
    /** Per-family facts keyed by family (for example marketing channels); null when none. */
    familyFacts: jsonb('family_facts'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull().default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'classifications_role_fk',
      columns: [t.roleFamily, t.role],
      foreignColumns: [roleTaxonomy.family, roleTaxonomy.role],
    }).onDelete('restrict'),
    // One candidate per posting and version (D1a-1). With "current" derived from the pointer
    // (version = active_policy_version.version) this is what makes at most one current row per
    // posting, and its index serves the view's join. A replay of the same inputs conflicts here
    // (§4.4: it writes nothing new); a new input_hash under the same version updates the row.
    unique('classifications_posting_version_uq').on(t.postingId, t.version),
    check('classifications_status_check', inList(t.status, CLASS_STATUSES)),
    check('classifications_role_pair_check', sql`(${t.roleFamily} IS NULL) = (${t.role} IS NULL)`),
    check('classifications_status_role_check', sql`(${t.status} = 'classified') = (${t.role} IS NOT NULL)`),
    check('classifications_role_confidence_check', sql`${t.roleConfidence} IS NULL OR ${t.roleConfidence} BETWEEN 0 AND 1`),
    check('classifications_input_hash_check', sql`${t.inputHash} ~ '^[0-9a-f]{64}$'`),
    check('classifications_track_check', inList(t.track, TRACKS)),
    check('classifications_visa_check', inList(t.visa, VISA)),
    check('classifications_relocation_check', inList(t.relocation, RELOCATION)),
    check('classifications_portfolio_check', inList(t.portfolio, PORTFOLIO)),
    check('classifications_equity_check', inList(t.equity, EQUITY)),
    check('classifications_seniority_check', sql`${t.seniority} IS NULL OR ${inList(t.seniority, SENIORITIES)}`),
    check('classifications_work_mode_check', sql`${t.workMode} IS NULL OR ${inList(t.workMode, WORK_MODES)}`),
    check('classifications_salary_period_check', sql`${t.salaryPeriod} IS NULL OR ${inList(t.salaryPeriod, SALARY_PERIODS)}`),
    check('classifications_salary_currency_check', sql`${t.salaryCurrency} IS NULL OR ${t.salaryCurrency} ~ '^[A-Z]{3}$'`),
    check(
      'classifications_salary_range_check',
      sql`(${t.salaryMin} IS NULL OR ${t.salaryMin} >= 0) AND (${t.salaryMax} IS NULL OR ${t.salaryMax} >= COALESCE(${t.salaryMin}, 0))`,
    ),
    check(
      'classifications_experience_check',
      sql`(${t.experienceMin} IS NULL OR ${t.experienceMin} >= 0) AND (${t.experienceMax} IS NULL OR ${t.experienceMax} >= COALESCE(${t.experienceMin}, 0))`,
    ),
    check(
      'classifications_key_skills_check',
      sql`${t.keySkills} IS NULL OR cardinality(${t.keySkills}) <= ${sql.raw(String(KEY_SKILLS_MAX))}`,
    ),
    check('classifications_cost_check', sql`${t.costUsd} >= 0`),
  ],
);
