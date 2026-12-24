import { sql } from 'drizzle-orm';
import { check, integer, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { inList } from './sql.ts';

export const SPEND_KINDS = ['core', 'optional', 'eval'] as const;
export const ATTEMPT_STATES = ['sent', 'settled', 'uncertain'] as const;

/**
 * C5 ledger, one row per provider charge period (the UTC month the request was sent,
 * `YYYY-MM`). Column names follow C5; the cap checks live in the guard (D12), not here.
 */
export const modelSpend = pgTable(
  'model_spend',
  {
    providerPeriod: text('provider_period').primaryKey(),
    billedUsd: numeric('billed_usd', { precision: 12, scale: 6 }).notNull().default('0'),
    reservedUsd: numeric('reserved_usd', { precision: 12, scale: 6 }).notNull().default('0'),
    /**
     * Exposure the provider console shows that no attempt of this ledger explains (D12 fix round, J122 d): booked by `reconcile`, never decreased, counted by the guard against the total and
     * the optional caps (worst-case attribution). Not part of `billed_usd` (the settled attempts) so that column stays auditable against `attempts`.
     */
    unattributedUsd: numeric('unattributed_usd', { precision: 12, scale: 6 }).notNull().default('0'),
    calls: integer('calls').notNull().default(0),
  },
  (t) => [
    check('model_spend_period_check', sql`${t.providerPeriod} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check('model_spend_amounts_check', sql`${t.billedUsd} >= 0 AND ${t.reservedUsd} >= 0 AND ${t.calls} >= 0`),
    check('model_spend_unattributed_check', sql`${t.unattributedUsd} >= 0`),
  ],
);

/** One row per model call attempt; settling is idempotent by `attempt_id` (C5). */
export const attempts = pgTable(
  'attempts',
  {
    attemptId: uuid('attempt_id').primaryKey(),
    providerPeriod: text('provider_period')
      .notNull()
      .references(() => modelSpend.providerPeriod, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    runId: text('run_id'),
    state: text('state').notNull().default('sent'),
    /** Actual charge once settled; null while sent or uncertain. */
    billedUsd: numeric('billed_usd', { precision: 12, scale: 6 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [
    check('attempts_kind_check', inList(t.kind, SPEND_KINDS)),
    check('attempts_state_check', inList(t.state, ATTEMPT_STATES)),
    check('attempts_billed_check', sql`${t.billedUsd} IS NULL OR ${t.billedUsd} >= 0`),
    check('attempts_settled_check', sql`(${t.state} = 'settled') = (${t.billedUsd} IS NOT NULL)`),
  ],
);

/**
 * The reserved worst case of one attempt (C5). It is held until the attempt settles,
 * or until an uncertain outcome is reconciled; `released_at` null means still held.
 * A retry is a new attempt with its own reservation.
 */
export const reservations = pgTable(
  'reservations',
  {
    attemptId: uuid('attempt_id')
      .primaryKey()
      .references(() => attempts.attemptId, { onDelete: 'cascade' }),
    providerPeriod: text('provider_period')
      .notNull()
      .references(() => modelSpend.providerPeriod, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    runId: text('run_id'),
    amountUsd: numeric('amount_usd', { precision: 12, scale: 6 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
  },
  (t) => [
    check('reservations_kind_check', inList(t.kind, SPEND_KINDS)),
    check('reservations_amount_check', sql`${t.amountUsd} >= 0`),
  ],
);
