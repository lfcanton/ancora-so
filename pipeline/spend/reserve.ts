/**
 * Atomic admission (contract C5 1, row D12). One transaction, with this LOCK ORDER (every function of the package follows it, so no cycle can form):
 *   1. look the attempt id up (no lock): a replay of an admitted attempt returns its state and writes NOTHING, not even a period row;
 *   2. eval only: `pg_advisory_xact_lock` on the run id (the run's cap spans months, so the run is serialised across periods);
 *   3. the period's `model_spend` row: inserted when missing (`ON CONFLICT DO NOTHING`), then `SELECT ... FOR UPDATE`.
 * The clock is read AFTER the period lock is granted: if the UTC month moved while the call waited, the transaction is abandoned and retried in the new month, so a reservation is made, stamped
 * and counted in the period of the instant it was admitted. The sums the caps read are taken by a statement that STARTS AFTER the locks (in READ COMMITTED each statement gets a fresh
 * snapshot), so they include everything the previous lock holder committed. The decision is the pure `decide`; the inserts happen under the same locks.
 * Any database error is `ledger_unavailable` (fail closed, C5 3); this function never throws.
 */
import { microToUsd, usdToMicro } from './money.ts';
import { providerPeriod } from './period.ts';
import { CAP_POLICY, decide, type CapPolicy, type LedgerView } from './policy.ts';
import { PRICE_TABLE, type PriceTable } from './prices.ts';
import { text, transact, type SpendClient, type SpendSession, type TransactOptions } from './session.ts';
import { isSpendKind, type AttemptState, type ReserveRequest, type ReserveResult, type SpendKind } from './types.ts';
import { worstCase } from './worstCase.ts';

export interface GuardOptions extends TransactOptions {
  /** The price table (default `PRICE_TABLE`). Tests pass their own. */
  readonly prices?: PriceTable;
  /** The caps (default `CAP_POLICY`). */
  readonly policy?: CapPolicy;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/** Everything `reserve` and `status` read under the lock: the kind sums of the period and the run's eval sum, as a `LedgerView`, plus the per-kind figures. */
export interface LedgerSums {
  readonly billed: Record<SpendKind, bigint>;
  readonly held: Record<SpendKind, bigint>;
  readonly runBilled: bigint;
  readonly runHeld: bigint;
}

const SUMS_SQL = `
SELECT 'billed' AS src, kind, COALESCE(SUM(billed_usd), 0)::text AS usd FROM attempts WHERE provider_period = $1 AND state = 'settled' GROUP BY kind
UNION ALL
SELECT 'held', kind, COALESCE(SUM(amount_usd), 0)::text FROM reservations WHERE provider_period = $1 AND released_at IS NULL GROUP BY kind
UNION ALL
SELECT 'run_billed', 'eval', COALESCE(SUM(billed_usd), 0)::text FROM attempts WHERE $2::text IS NOT NULL AND run_id = $2 AND kind = 'eval' AND state = 'settled'
UNION ALL
SELECT 'run_held', 'eval', COALESCE(SUM(amount_usd), 0)::text FROM reservations WHERE $2::text IS NOT NULL AND run_id = $2 AND kind = 'eval' AND released_at IS NULL`;

const zeroKinds = (): Record<SpendKind, bigint> => ({ core: BigInt(0), optional: BigInt(0), eval: BigInt(0) });

export { SUMS_SQL };

/** Parses the rows of `SUMS_SQL` (rows of other sources, as `status` adds them in the same statement, are ignored). */
export function parseSums(rows: readonly Record<string, unknown>[]): LedgerSums {
  const sums: LedgerSums = { billed: zeroKinds(), held: zeroKinds(), runBilled: BigInt(0), runHeld: BigInt(0) };
  let runBilled = BigInt(0);
  let runHeld = BigInt(0);
  for (const row of rows) {
    const kind = text(row.kind);
    switch (text(row.src)) {
      case 'billed':
        if (isSpendKind(kind)) sums.billed[kind] += usdToMicro(text(row.usd));
        break;
      case 'held':
        if (isSpendKind(kind)) sums.held[kind] += usdToMicro(text(row.usd));
        break;
      case 'run_billed':
        runBilled += usdToMicro(text(row.usd));
        break;
      case 'run_held':
        runHeld += usdToMicro(text(row.usd));
        break;
    }
  }
  return { ...sums, runBilled, runHeld };
}

export async function readSums(session: SpendSession, period: string, runId: string | null): Promise<LedgerSums> {
  return parseSums((await session.query(SUMS_SQL, [period, runId])).rows);
}

/**
 * The caps' view of the ledger. `total` is `billed + reserved + unattributed` of the period's `model_spend` row; the kind figures come from the attempts and open reservations (they agree: the
 * property test pins it). The console exposure no attempt explains (`unattributed`) is attributed to the NON-core kinds in the worst case, so it also counts against the optional cap.
 */
export function viewOf(billedPlusReserved: bigint, unattributed: bigint, sums: LedgerSums): LedgerView {
  const kindTotal = (kind: SpendKind): bigint => sums.billed[kind] + sums.held[kind];
  return {
    total: billedPlusReserved + unattributed,
    core: kindTotal('core'),
    nonCore: kindTotal('optional') + kindTotal('eval') + unattributed,
    evalRun: sums.runBilled + sums.runHeld,
  };
}

const INSERT_PERIOD_SQL = `INSERT INTO model_spend (provider_period) VALUES ($1) ON CONFLICT DO NOTHING`;
const LOCK_PERIOD_SQL = `SELECT billed_usd::text AS billed, reserved_usd::text AS reserved, unattributed_usd::text AS unattributed FROM model_spend WHERE provider_period = $1 FOR UPDATE`;
const REPLAY_SQL = `SELECT a.provider_period AS period, a.state AS state, r.amount_usd::text AS amount FROM attempts a JOIN reservations r ON r.attempt_id = a.attempt_id WHERE a.attempt_id = $1`;
const RUN_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtextextended('ancora.spend.run:' || $1::text, 0))`;
const ADMIT_SQL = `
WITH a AS (
  INSERT INTO attempts (attempt_id, provider_period, kind, run_id, state, created_at) VALUES ($1, $2, $3, $4, 'sent', $5) ON CONFLICT (attempt_id) DO NOTHING RETURNING attempt_id
), r AS (
  INSERT INTO reservations (attempt_id, provider_period, kind, run_id, amount_usd, created_at) SELECT attempt_id, $2, $3, $4, $6::numeric, $5 FROM a RETURNING attempt_id
), u AS (
  UPDATE model_spend SET reserved_usd = reserved_usd + $6::numeric, calls = calls + 1 WHERE provider_period = $2 AND EXISTS (SELECT 1 FROM a) RETURNING 1
)
SELECT (SELECT COUNT(*) FROM a)::int AS admitted, (SELECT COUNT(*) FROM r)::int AS reserved, (SELECT COUNT(*) FROM u)::int AS updated`;

/** The abandoned attempt of a transaction: it is rolled back and tried again (the attempt id was taken by a concurrent call, or the month changed while the call waited for the lock). */
class Retry extends Error {}
class BadClock extends Error {}

const asState = (value: unknown): AttemptState => (value === 'settled' || value === 'uncertain' ? value : 'sent');

export async function reserve(client: SpendClient, request: ReserveRequest, options: GuardOptions = {}): Promise<ReserveResult> {
  try {
    if (request === null || typeof request !== 'object' || !isUuid(request.attemptId) || !isSpendKind(request.kind)) return { ok: false, reason: 'invalid_request' };
    const runId = request.runId === undefined || request.runId === null ? null : request.runId;
    if (runId !== null && (typeof runId !== 'string' || runId.length === 0 || runId.length > 200)) return { ok: false, reason: 'invalid_request' };
    if (request.kind === 'eval' && runId === null) return { ok: false, reason: 'invalid_request' };
    const cost = worstCase({ model: request.model, inputTokens: request.inputTokens, maxTokens: request.maxTokens }, options.prices ?? PRICE_TABLE);
    if (!cost.ok) return { ok: false, reason: cost.reason };
    const readClock = (): Date => {
      const value = typeof request.now === 'function' ? request.now() : request.now;
      if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new BadClock('the clock returned no valid instant');
      return value;
    };
    const policy = options.policy ?? CAP_POLICY;
    const attemptId = request.attemptId.toLowerCase();

    for (let round = 0; round < 6; round += 1) {
      try {
        return await transact(client, options, async (session): Promise<ReserveResult> => {
          // 1. A replay of an admitted attempt returns its first result with its CURRENT state and writes nothing (no period row either).
          const replay = (await session.query(REPLAY_SQL, [attemptId])).rows[0];
          if (replay) return { ok: true, fresh: false, state: asState(replay.state), attemptId, period: text(replay.period), reservedMicro: usdToMicro(text(replay.amount)) };
          // 2. An eval run's cap spans months: one advisory lock per run, taken BEFORE any period row.
          if (request.kind === 'eval') await session.query(RUN_LOCK_SQL, [runId]);
          // 3. The period row. The month is chosen from the clock BEFORE the lock only to know which row to lock; the instant that counts is read after the lock is granted.
          const guess = providerPeriod(readClock());
          await session.query(INSERT_PERIOD_SQL, [guess]);
          const locked = await session.query(LOCK_PERIOD_SQL, [guess]);
          const row = locked.rows[0];
          if (!row) throw new Error('the period row is missing after its insert');
          const sentAt = readClock();
          const period = providerPeriod(sentAt);
          if (period !== guess) throw new Retry('the month changed while waiting for the period lock');
          const sums = await readSums(session, period, runId);
          const view = viewOf(usdToMicro(text(row.billed)) + usdToMicro(text(row.reserved)), usdToMicro(text(row.unattributed)), sums);
          const decision = decide(policy, view, request.kind, cost.micro);
          if (!decision.ok) return { ok: false, reason: decision.reason };
          const admitted = (await session.query(ADMIT_SQL, [attemptId, period, request.kind, runId, sentAt, microToUsd(cost.micro)])).rows[0];
          if (!admitted || Number(admitted.admitted) !== 1 || Number(admitted.reserved) !== 1 || Number(admitted.updated) !== 1) throw new Retry('the attempt id was taken by a concurrent call');
          return { ok: true, fresh: true, state: 'sent', attemptId, period, reservedMicro: cost.micro };
        });
      } catch (error) {
        if (error instanceof Retry) continue;
        throw error;
      }
    }
    return { ok: false, reason: 'ledger_unavailable' };
  } catch (error) {
    return { ok: false, reason: error instanceof BadClock ? 'invalid_request' : 'ledger_unavailable' };
  }
}
