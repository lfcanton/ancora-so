/**
 * Reconcile against the provider console (contract C5 2, GB-21, row D12; fix round, J122 d). The console total of a period is a PARAMETER (the call to the console is not built here).
 *
 * An aggregate console total cannot name the attempt, the kind or the eval run that a charge belongs to, and the console may lag behind a call that was already made. So `reconcile`
 * NEVER releases a hold. It only raises the exposure the ledger knows about:
 *
 *   exposure   = billed + held + unattributed       (settled attempts, every open reservation, console exposure booked earlier)
 *   booked now = max(0, console - exposure)         added to `model_spend.unattributed_usd`, which never decreases
 *
 * The guard counts `unattributed` against the total cap AND the optional cap (worst-case attribution), so exposure is never below what the console proves. A hold of an uncertain attempt is
 * released only by `releaseHold` (an operator, with evidence) or by that attempt's own `settle`. Idempotent: the same console total again books nothing more. `sent` attempts older than
 * the stale window are first turned `uncertain` (a crashed caller, a lost commit acknowledgement): their reservation stays held. Never throws.
 */
import { microToUsd, usdToMicro } from './money.ts';
import { bump } from './counters.ts';
import { isProviderPeriod } from './period.ts';
import { text, transact, type SpendClient, type TransactOptions } from './session.ts';
import type { ReconcileOutcome } from './types.ts';

/** A `sent` attempt older than this has no live caller any more (the shard budget is 15 minutes): it becomes `uncertain`. */
export const STALE_SENT_MS = 60 * 60 * 1000;

export interface ReconcileOptions extends TransactOptions {
  readonly now: Date;
  /** `sent` attempts at least this old become `uncertain` first (default `STALE_SENT_MS`). */
  readonly staleSentMs?: number;
}

const INSERT_PERIOD_SQL = `INSERT INTO model_spend (provider_period) VALUES ($1) ON CONFLICT DO NOTHING`;
const LOCK_PERIOD_SQL = `SELECT billed_usd::text AS billed, reserved_usd::text AS reserved, unattributed_usd::text AS unattributed FROM model_spend WHERE provider_period = $1 FOR UPDATE`;
const UNCERTAIN_SQL = `SELECT COALESCE(SUM(r.amount_usd), 0)::text AS held FROM attempts a JOIN reservations r ON r.attempt_id = a.attempt_id WHERE a.provider_period = $1 AND a.state = 'uncertain' AND r.released_at IS NULL`;

export async function reconcile(client: SpendClient, period: string, consoleTotalMicro: bigint, options: ReconcileOptions): Promise<ReconcileOutcome> {
  try {
    if (!isProviderPeriod(period) || typeof consoleTotalMicro !== 'bigint' || consoleTotalMicro < BigInt(0) || !(options?.now instanceof Date) || Number.isNaN(options.now.getTime())) return { ok: false, reason: 'invalid_request' };
    const now = options.now;
    const staleBefore = new Date(now.getTime() - Math.max(0, options.staleSentMs ?? STALE_SENT_MS));
    const result = await transact(client, options, async (session): Promise<ReconcileOutcome> => {
      await session.query(INSERT_PERIOD_SQL, [period]);
      const locked = (await session.query(LOCK_PERIOD_SQL, [period])).rows[0];
      if (!locked) throw new Error('the period row is missing after its insert');
      const billed = usdToMicro(text(locked.billed));
      const held = usdToMicro(text(locked.reserved));
      const booked = usdToMicro(text(locked.unattributed));
      const stale = await session.query(`UPDATE attempts SET state = 'uncertain' WHERE provider_period = $1 AND state = 'sent' AND created_at <= $2 RETURNING attempt_id`, [period, staleBefore]);
      const heldUncertain = usdToMicro(text((await session.query(UNCERTAIN_SQL, [period])).rows[0]?.held));
      const exposure = billed + held + booked;
      const shortfall = consoleTotalMicro > exposure ? consoleTotalMicro - exposure : BigInt(0);
      if (shortfall > BigInt(0)) await session.query(`UPDATE model_spend SET unattributed_usd = unattributed_usd + $2::numeric WHERE provider_period = $1`, [period, microToUsd(shortfall)]);
      return {
        ok: true,
        period,
        billedMicro: billed,
        consoleMicro: consoleTotalMicro,
        heldMicro: held,
        heldUncertainMicro: heldUncertain,
        bookedMicro: booked + shortfall,
        shortfallMicro: shortfall,
        consoleBehind: consoleTotalMicro < billed,
        staleSent: stale.rowCount ?? stale.rows.length,
      };
    });
    if (result.ok) {
      if (result.shortfallMicro > BigInt(0)) {
        await bump(client, now, 'reconcile_shortfall');
        if (result.shortfallMicro <= BigInt(Number.MAX_SAFE_INTEGER)) await bump(client, now, 'reconcile_booked_micro', Number(result.shortfallMicro));
      }
      if (result.consoleBehind) await bump(client, now, 'reconcile_console_behind');
    }
    return result;
  } catch {
    return { ok: false, reason: 'ledger_unavailable' };
  }
}
