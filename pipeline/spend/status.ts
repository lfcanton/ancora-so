/**
 * The ledger of one period at a glance (contract C5, row D12): billed, reserved, unattributed, headroom per kind, uncertain exposure and the caps. Read only; never throws.
 * Everything is read in ONE statement (one snapshot): a concurrent reserve can never show up in one figure and not in another (D12-7).
 */
import { isProviderPeriod } from './period.ts';
import { CAP_POLICY, headroom, type CapPolicy } from './policy.ts';
import { parseSums, SUMS_SQL, viewOf } from './reserve.ts';
import { usdToMicro } from './money.ts';
import { text, transact, type SpendClient, type TransactOptions } from './session.ts';
import { SPEND_KINDS, type SpendKind, type StatusOutcome, type StatusResult } from './types.ts';

export interface StatusOptions extends TransactOptions {
  readonly policy?: CapPolicy;
}

export const STATUS_SQL = `${SUMS_SQL}
UNION ALL
SELECT 'row', 'billed', billed_usd::text FROM model_spend WHERE provider_period = $1
UNION ALL
SELECT 'row', 'reserved', reserved_usd::text FROM model_spend WHERE provider_period = $1
UNION ALL
SELECT 'row', 'unattributed', unattributed_usd::text FROM model_spend WHERE provider_period = $1
UNION ALL
SELECT 'uncertain', 'count', COUNT(*)::text FROM attempts a JOIN reservations r ON r.attempt_id = a.attempt_id WHERE a.provider_period = $1 AND a.state = 'uncertain' AND r.released_at IS NULL`;

/**
 * The figures of `STATUS_SQL`'s rows as a `StatusResult`: pure, so the weekly report (row D20) can run the same statement inside its own read-only transaction (`status` opens a transaction
 * of its own, which cannot nest) and read the very figures the guard reports.
 */
export function statusFromRows(rows: readonly Record<string, unknown>[], period: string, policy: CapPolicy = CAP_POLICY): StatusResult {
  const figure = (name: string): bigint => {
    const row = rows.find((candidate) => text(candidate.src) === 'row' && text(candidate.kind) === name);
    return row ? usdToMicro(text(row.usd)) : BigInt(0);
  };
  const billed = figure('billed');
  const reserved = figure('reserved');
  const unattributed = figure('unattributed');
  const uncertainCount = Number(rows.find((candidate) => text(candidate.src) === 'uncertain')?.usd ?? 0);
  const sums = parseSums(rows);
  const view = viewOf(billed + reserved, unattributed, sums);
  const byKind = {} as Record<SpendKind, { billedMicro: bigint; reservedMicro: bigint }>;
  const headroomMicro = {} as Record<SpendKind, bigint>;
  for (const kind of SPEND_KINDS) {
    byKind[kind] = { billedMicro: sums.billed[kind], reservedMicro: sums.held[kind] };
    headroomMicro[kind] = headroom(policy, view, kind);
  }
  return {
    ok: true,
    period,
    billedMicro: billed,
    reservedMicro: reserved,
    unattributedMicro: unattributed,
    byKind,
    headroomMicro,
    uncertainCount,
    caps: { totalMicro: policy.totalCap, optionalMicro: policy.optionalCap, coreReserveMicro: policy.coreReserve, evalRunMicro: policy.evalRunCap },
  };
}

export async function status(client: SpendClient, period: string, options: StatusOptions = {}): Promise<StatusOutcome> {
  try {
    if (!isProviderPeriod(period)) return { ok: false, reason: 'invalid_request' };
    const policy = options.policy ?? CAP_POLICY;
    return await transact(client, options, async (session): Promise<StatusOutcome> => statusFromRows((await session.query(STATUS_SQL, [period, null])).rows, period, policy));
  } catch {
    return { ok: false, reason: 'ledger_unavailable' };
  }
}
