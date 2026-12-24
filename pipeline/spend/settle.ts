/**
 * Settle and uncertain (contract C5 2, GB-21, row D12).
 *
 * `settle` is idempotent by attempt id and works in the attempt's OWN provider period (the period of its send time, stored at reserve): success sets the attempt `settled` with `billed_usd`, moves
 * exactly that attempt's reservation from `reserved` to `billed` and stamps `released_at`; a second call finds the attempt settled and changes NOTHING (no UPDATE is issued, so `xmin` stays). An
 * actual above the reservation is recorded in full (billed is truth) and reported as `overspendMicro`. `markUncertain` (a timeout, an unknown outcome) keeps the reservation held: only a
 * settle of THIS attempt or a reconcile releases it. A retry is a NEW attempt with its own reservation, so an uncertain-then-success never releases the earlier attempt's exposure.
 * Neither function throws.
 */
import { microToUsd, usdToMicro } from './money.ts';
import { bump } from './counters.ts';
import { isUuid } from './reserve.ts';
import { text, transact, type SpendClient, type TransactOptions } from './session.ts';
import type { SettleOutcome, UncertainOutcome } from './types.ts';

const FIND_PERIOD_SQL = `SELECT provider_period AS period FROM attempts WHERE attempt_id = $1`;
const LOCK_PERIOD_SQL = `SELECT 1 FROM model_spend WHERE provider_period = $1 FOR UPDATE`;
const LOAD_SQL = `
SELECT a.state AS state, a.billed_usd::text AS billed, r.amount_usd::text AS amount, r.released_at IS NOT NULL AS released
FROM attempts a JOIN reservations r ON r.attempt_id = a.attempt_id WHERE a.attempt_id = $1 FOR UPDATE OF a, r`;

export interface SettleOptions extends TransactOptions {
  /** The clock of `settled_at` and `released_at` (the guard never reads one). */
  readonly now: Date;
}

export async function settle(client: SpendClient, attemptId: string, actualMicro: bigint, options: SettleOptions): Promise<SettleOutcome> {
  try {
    if (!isUuid(attemptId) || typeof actualMicro !== 'bigint' || actualMicro < BigInt(0) || !(options?.now instanceof Date) || Number.isNaN(options.now.getTime())) return { ok: false, reason: 'invalid_request' };
    const id = attemptId.toLowerCase();
    const actualText = microToUsd(actualMicro);
    const outcome = await transact(client, options, async (session): Promise<SettleOutcome> => {
      const found = (await session.query(FIND_PERIOD_SQL, [id])).rows[0];
      if (!found) return { ok: false, reason: 'unknown_attempt' };
      const period = text(found.period);
      // The same lock reserve and reconcile take, so a settle never interleaves with an admission or a release of its period.
      await session.query(LOCK_PERIOD_SQL, [period]);
      const row = (await session.query(LOAD_SQL, [id])).rows[0];
      if (!row) return { ok: false, reason: 'unknown_attempt' };
      const reservation = usdToMicro(text(row.amount));
      if (text(row.state) === 'settled') {
        return { ok: true, attemptId: id, period, billedMicro: usdToMicro(text(row.billed)), replayed: true, overspendMicro: BigInt(0), releasedMicro: BigInt(0) };
      }
      const released = row.released === true;
      const releasedMicro = released ? BigInt(0) : reservation;
      // Billed is truth: what the provider charged above what is still reserved for this attempt is an overspend (a reservation already released by a reconcile leaves ALL of it unreserved).
      const overspendMicro = actualMicro > releasedMicro ? actualMicro - releasedMicro : BigInt(0);
      await session.query(`UPDATE attempts SET state = 'settled', billed_usd = $2::numeric, settled_at = $3 WHERE attempt_id = $1`, [id, actualText, options.now]);
      if (!released) await session.query(`UPDATE reservations SET released_at = $2 WHERE attempt_id = $1 AND released_at IS NULL`, [id, options.now]);
      await session.query(`UPDATE model_spend SET billed_usd = billed_usd + $2::numeric, reserved_usd = reserved_usd - $3::numeric WHERE provider_period = $1`, [period, actualText, microToUsd(releasedMicro)]);
      return { ok: true, attemptId: id, period, billedMicro: actualMicro, replayed: false, overspendMicro, releasedMicro };
    });
    // An overspend is logged in the counters AFTER the commit (best effort: a counter never changes the settle).
    if (outcome.ok && outcome.overspendMicro > BigInt(0)) {
      await bump(client, options.now, 'overspend');
      if (outcome.overspendMicro <= BigInt(Number.MAX_SAFE_INTEGER)) await bump(client, options.now, 'overspend_micro', Number(outcome.overspendMicro));
    }
    return outcome;
  } catch {
    return { ok: false, reason: 'ledger_unavailable' };
  }
}

/** A timeout or an unknown outcome: the attempt becomes `uncertain` and its reservation STAYS HELD. A settled attempt is never downgraded; a second call changes nothing. */
export async function markUncertain(client: SpendClient, attemptId: string, options: TransactOptions = {}): Promise<UncertainOutcome> {
  try {
    if (!isUuid(attemptId)) return { ok: false, reason: 'invalid_request' };
    const id = attemptId.toLowerCase();
    return await transact(client, options, async (session): Promise<UncertainOutcome> => {
      const changed = await session.query(`UPDATE attempts SET state = 'uncertain' WHERE attempt_id = $1 AND state = 'sent' RETURNING attempt_id`, [id]);
      if ((changed.rowCount ?? changed.rows.length) > 0) return { ok: true, attemptId: id, state: 'uncertain', changed: true };
      const row = (await session.query(`SELECT state FROM attempts WHERE attempt_id = $1`, [id])).rows[0];
      if (!row) return { ok: false, reason: 'unknown_attempt' };
      return { ok: true, attemptId: id, state: text(row.state) === 'settled' ? 'settled' : 'uncertain', changed: false };
    });
  } catch {
    return { ok: false, reason: 'ledger_unavailable' };
  }
}
