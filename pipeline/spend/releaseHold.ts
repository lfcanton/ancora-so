/**
 * The only way to release a hold without settling it (J122 d, row D12 fix round): an operator read the provider console, found no charge for ONE attempt, and says so with evidence.
 * An aggregate console total never releases anything (`reconcile`); this does, per attempt, audited. What it does:
 *   - takes the attempt's whole reservation off `reserved` and stamps `released_at`; the attempt stays `uncertain` (its charge is unknown to the ledger, not known to be zero);
 *   - refuses a `settled` attempt (its charge is known: nothing is held), and an attempt that does not exist;
 *   - is idempotent: a second call finds the hold released and changes nothing (no UPDATE, so `xmin` stays);
 *   - audits: the counters `spend/release_hold` (calls) and `spend/release_hold_micro` (amount released), and the returned result echoes the evidence text (the text itself is not stored:
 *     the ledger has no column for it, and a free-text counter key is not safe).
 * If the console DOES show a charge for the attempt, the operator calls `settle` with it instead. Never throws.
 */
import { microToUsd, usdToMicro } from './money.ts';
import { bump } from './counters.ts';
import { isUuid } from './reserve.ts';
import { text, transact, type SpendClient, type TransactOptions } from './session.ts';
import type { ReleaseHoldOutcome } from './types.ts';

export interface ReleaseHoldOptions extends TransactOptions {
  /** What the operator read in the console that proves this attempt was not charged (a console view, a request id, a date): required, at most 500 characters. */
  readonly evidence: string;
  /** The clock of `released_at`. */
  readonly now: Date;
}

const FIND_PERIOD_SQL = `SELECT provider_period AS period FROM attempts WHERE attempt_id = $1`;
const LOCK_PERIOD_SQL = `SELECT 1 FROM model_spend WHERE provider_period = $1 FOR UPDATE`;
const LOAD_SQL = `
SELECT a.state AS state, r.amount_usd::text AS amount, r.released_at IS NOT NULL AS released
FROM attempts a JOIN reservations r ON r.attempt_id = a.attempt_id WHERE a.attempt_id = $1 FOR UPDATE OF a, r`;

export async function releaseHold(client: SpendClient, attemptId: string, options: ReleaseHoldOptions): Promise<ReleaseHoldOutcome> {
  try {
    const evidence = typeof options?.evidence === 'string' ? options.evidence.trim() : '';
    if (!isUuid(attemptId) || evidence.length === 0 || evidence.length > 500 || !(options?.now instanceof Date) || Number.isNaN(options.now.getTime())) return { ok: false, reason: 'invalid_request' };
    const id = attemptId.toLowerCase();
    const outcome = await transact(client, options, async (session): Promise<ReleaseHoldOutcome> => {
      const found = (await session.query(FIND_PERIOD_SQL, [id])).rows[0];
      if (!found) return { ok: false, reason: 'unknown_attempt' };
      const period = text(found.period);
      await session.query(LOCK_PERIOD_SQL, [period]);
      const row = (await session.query(LOAD_SQL, [id])).rows[0];
      if (!row) return { ok: false, reason: 'unknown_attempt' };
      if (text(row.state) === 'settled') return { ok: false, reason: 'settled' };
      if (row.released === true) return { ok: true, attemptId: id, period, releasedMicro: BigInt(0), replayed: true, evidence };
      const amount = usdToMicro(text(row.amount));
      await session.query(`UPDATE reservations SET released_at = $2 WHERE attempt_id = $1 AND released_at IS NULL`, [id, options.now]);
      await session.query(`UPDATE attempts SET state = 'uncertain' WHERE attempt_id = $1 AND state = 'sent'`, [id]);
      await session.query(`UPDATE model_spend SET reserved_usd = reserved_usd - $2::numeric WHERE provider_period = $1`, [period, microToUsd(amount)]);
      return { ok: true, attemptId: id, period, releasedMicro: amount, replayed: false, evidence };
    });
    if (outcome.ok && !outcome.replayed) {
      await bump(client, options.now, 'release_hold');
      if (outcome.releasedMicro <= BigInt(Number.MAX_SAFE_INTEGER)) await bump(client, options.now, 'release_hold_micro', Number(outcome.releasedMicro));
    }
    return outcome;
  } catch {
    return { ok: false, reason: 'ledger_unavailable' };
  }
}
