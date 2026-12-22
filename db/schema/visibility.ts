import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, integer, interval, jsonb, numeric, pgTable, pgView, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * The two numbers of the visibility rule, in ONE place (D1b, architecture §3, §4.6, C1):
 * `min_role_confidence` (0.8 to start) and `board_max_age` (8 h: a posting is visible only while
 * its board's last healthy fetch is younger than this, and `expires_at = verified_at + board_max_age`).
 * A single row (the migration inserts it; a trigger keeps it). `visible_postings` reads it, nothing
 * else does: change a number here and the view changes with it, no migration. A missing row would
 * make the view return nothing (fail closed). The web app never reads Postgres; the C1 zod schema
 * still asserts `expires_at = verified_at + 8 h`, so a change here is also a contract change.
 */
export const visibilitySettings = pgTable(
  'visibility_settings',
  {
    id: boolean('id').primaryKey().default(true),
    minRoleConfidence: numeric('min_role_confidence', { precision: 4, scale: 3 }).notNull().default('0.800'),
    boardMaxAge: interval('board_max_age').notNull().default('8 hours'),
  },
  (t) => [
    check('visibility_settings_single_row_check', sql`${t.id}`),
    check('visibility_settings_confidence_check', sql`${t.minRoleConfidence} BETWEEN 0 AND 1`),
    check('visibility_settings_max_age_check', sql`${t.boardMaxAge} > interval '0'`),
  ],
);

/**
 * `visible_postings` (the ONE visibility rule, principle 6): created by hand-written SQL in
 * migration 0003 (it joins five tables, filters on `jb_as_of()` and the settings row), so it is
 * declared `.existing()`: drizzle-kit never generates or drops it, and it gives the snapshot
 * builder (D14a) typed columns. `db/visibleView.db.test.ts` asserts these columns are exactly
 * the view's columns. Columns are listed in `db/README.md` with the reason for each.
 */
export const visiblePostings = pgView('visible_postings', {
  postingId: bigint('posting_id', { mode: 'number' }).notNull(),
  boardId: bigint('board_id', { mode: 'number' }).notNull(),
  companyId: bigint('company_id', { mode: 'number' }).notNull(),
  policyVersion: text('policy_version').notNull(),
  title: text('title').notNull(),
  url: text('url').notNull(),
  applyUrl: text('apply_url'),
  department: text('department'),
  atsPostedAt: timestamp('ats_posted_at', { withTimezone: true }),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull(),
  clusterKey: text('cluster_key'),
  source: text('source').notNull(),
  allowSummary: boolean('allow_summary').notNull(),
  companyName: text('company_name').notNull(),
  companyLogoPath: text('company_logo_path'),
  companyIndustry: text('company_industry'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  roleFamily: text('role_family').notNull(),
  role: text('role').notNull(),
  track: text('track').notNull(),
  seniority: text('seniority'),
  employmentType: text('employment_type'),
  workMode: text('work_mode'),
  remoteRegions: text('remote_regions').array(),
  remoteCountries: text('remote_countries').array(),
  countries: text('countries').array(),
  cityIds: integer('city_ids').array(),
  salaryMin: integer('salary_min'),
  salaryMax: integer('salary_max'),
  salaryCurrency: text('salary_currency'),
  salaryPeriod: text('salary_period'),
  experienceMin: integer('experience_min'),
  experienceMax: integer('experience_max'),
  languages: text('languages').array(),
  visa: text('visa').notNull(),
  relocation: text('relocation').notNull(),
  tools: text('tools').array(),
  remoteHours: text('remote_hours'),
  keySkills: text('key_skills').array(),
  reportsTo: text('reports_to'),
  portfolio: text('portfolio').notNull(),
  interviewProcess: text('interview_process'),
  equity: text('equity').notNull(),
  applyBy: date('apply_by', { mode: 'string' }),
  summary: text('summary'),
  focusTags: text('focus_tags').array(),
  fieldMeta: jsonb('field_meta').notNull(),
}).existing();
