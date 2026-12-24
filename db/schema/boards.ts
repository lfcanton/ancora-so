import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { companies } from './companies.ts';
import { inList } from './sql.ts';

/** Board tier (architecture §4.1). Matches `BOARD_TIERS` in lib/data/schema.ts. */
export const BOARD_TIERS = ['candidate', 'watching', 'active', 'dormant', 'gone'] as const;

/** Fetch outcomes, the only input that may change lifecycle (architecture §4.3, C2). */
export const FETCH_OUTCOMES = ['healthy', 'suspect', 'failed', 'not_found'] as const;

/** Why a poll was scheduled (C3). */
export const POLL_REASONS = ['cadence', 'recheck', 'retry'] as const;

export const boards = pgTable(
  'boards',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    companyId: bigint('company_id', { mode: 'number' })
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    /** Source key, lower-case (greenhouse, lever, …). `ats_terms.ats` carries its terms row. */
    ats: text('ats').notNull(),
    slug: text('slug').notNull(),
    /** The host we request (robots.txt, permits and rate limits are per host, C2). */
    host: text('host').notNull(),
    tier: text('tier').notNull().default('candidate'),
    nextDueAt: timestamp('next_due_at', { withTimezone: true }),
    lastFetchAt: timestamp('last_fetch_at', { withTimezone: true }),
    /** The receipt: visibility needs `last_healthy_fetch_at > now() - 8 h` (AC-F2). */
    lastHealthyFetchAt: timestamp('last_healthy_fetch_at', { withTimezone: true }),
    lastJobCount: integer('last_job_count'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    notFoundCount: integer('not_found_count').notNull().default(0),
    firstNotFoundAt: timestamp('first_not_found_at', { withTimezone: true }),
    lastInScopeSeenAt: timestamp('last_in_scope_seen_at', { withTimezone: true }),
    suspectSince: timestamp('suspect_since', { withTimezone: true }),
    suspectStreak: integer('suspect_streak').notNull().default(0),
    /** Lease (C3): claim = owner + token + wall-clock expiry; all three set or all three null. */
    leaseOwner: text('lease_owner'),
    leaseToken: uuid('lease_token'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    /** C2: robots.txt now disallows our path; the board's postings are suppressed by the view. */
    blockedByRobots: boolean('blocked_by_robots').notNull().default(false),
    /** C7: actual cadence of the last scheduling decision, in seconds (null until scheduled). */
    cadenceSeconds: integer('cadence_seconds'),
    discoveredVia: text('discovered_via'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('boards_ats_host_slug_uq').on(t.ats, t.host, t.slug),
    index('boards_company_id_idx').on(t.companyId),
    index('boards_tier_next_due_at_idx').on(t.tier, t.nextDueAt),
    check('boards_tier_check', inList(t.tier, BOARD_TIERS)),
    check('boards_ats_check', sql`${t.ats} ~ '^[a-z][a-z0-9_]*$'`),
    check('boards_counters_check', sql`${t.consecutiveFailures} >= 0 AND ${t.notFoundCount} >= 0 AND ${t.suspectStreak} >= 0 AND (${t.lastJobCount} IS NULL OR ${t.lastJobCount} >= 0)`),
    check(
      'boards_lease_check',
      sql`(${t.leaseOwner} IS NULL) = (${t.leaseToken} IS NULL) AND (${t.leaseOwner} IS NULL) = (${t.leaseUntil} IS NULL)`,
    ),
    check('boards_cadence_check', sql`${t.cadenceSeconds} IS NULL OR ${t.cadenceSeconds} > 0`),
  ],
);

/**
 * One row per logical poll, written before dispatch; a retry of the same poll reuses
 * its `poll_id` (C3). A cadence poll and a recheck in one window are different polls.
 */
export const scheduledPolls = pgTable(
  'scheduled_polls',
  {
    pollId: uuid('poll_id').primaryKey(),
    boardId: bigint('board_id', { mode: 'number' })
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('scheduled_polls_board_id_due_at_idx').on(t.boardId, t.dueAt),
    // The purge (D19, backlog 190) deletes by age, oldest first.
    index('scheduled_polls_created_at_idx').on(t.createdAt),
    check('scheduled_polls_reason_check', inList(t.reason, POLL_REASONS)),
  ],
);

/** Kept 30 days (AC-P9). `poll_id` unique: a replayed commit conflicts and stops (C3). */
export const fetches = pgTable(
  'fetches',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    boardId: bigint('board_id', { mode: 'number' })
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    pollId: uuid('poll_id').notNull().unique('fetches_poll_id_uq'),
    runId: text('run_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    outcome: text('outcome').notNull(),
    httpStatus: integer('http_status'),
    jobCount: integer('job_count'),
    /** Total the feed itself reported; suspect acceptance compares observations on it (C2). */
    reportedTotal: integer('reported_total'),
    error: text('error'),
  },
  (t) => [
    index('fetches_started_at_idx').on(t.startedAt),
    index('fetches_board_id_started_at_idx').on(t.boardId, t.startedAt),
    check('fetches_outcome_check', inList(t.outcome, FETCH_OUTCOMES)),
    check('fetches_http_status_check', sql`${t.httpStatus} IS NULL OR ${t.httpStatus} BETWEEN 100 AND 599`),
    check('fetches_counts_check', sql`(${t.jobCount} IS NULL OR ${t.jobCount} >= 0) AND (${t.reportedTotal} IS NULL OR ${t.reportedTotal} >= 0)`),
  ],
);

/** Per-host request permits (C2): at most 4 live permits per host, enforced by the acquirer. */
export const hostPermits = pgTable(
  'host_permits',
  {
    host: text('host').notNull(),
    requestId: text('request_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'host_permits_pk', columns: [t.host, t.requestId] }),
    index('host_permits_host_expires_at_idx').on(t.host, t.expiresAt),
  ],
);
