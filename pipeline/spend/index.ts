/** Spend guard (row D12, contract C5, principle 7): the one gate in front of every billable path. See `withGuard.ts` for the seam and `policy.ts` for the caps. */
export { ceilDiv, formatUsd, MAX_LEDGER_MICRO, MICRO_PER_USD, microToUsd, usdToMicro } from './money.ts';
export { priceFor, PRICE_TABLE, type ModelPrice, type PriceTable } from './prices.ts';
export { isProviderPeriod, PERIOD_PATTERN, providerPeriod } from './period.ts';
export { actualCost, MAX_TOKENS_BOUND, worstCase, type AttemptBounds, type CostResult, type Usage } from './worstCase.ts';
export { CAP_POLICY, decide, headroom, isNonCore, NON_CORE_KINDS, reserveLeft, type CapPolicy, type Decision, type Denial, type LedgerView } from './policy.ts';
export { reserve, type GuardOptions } from './reserve.ts';
export { markUncertain, settle, type SettleOptions } from './settle.ts';
export { reconcile, STALE_SENT_MS, type ReconcileOptions } from './reconcile.ts';
export { releaseHold, type ReleaseHoldOptions } from './releaseHold.ts';
export { status, STATUS_SQL, statusFromRows, type StatusOptions } from './status.ts';
export { withGuard, type GuardDeps, type GuardedAttempt, type GuardedRequest, type GuardedResult, type ProviderOutcome } from './withGuard.ts';
export { LOCK_TIMEOUT_MS, STATEMENT_TIMEOUT_MS, type SpendClient, type SpendPool, type SpendSession } from './session.ts';
export { SPEND_COUNTER_KIND } from './counters.ts';
export { isSpendKind, SPEND_KINDS } from './types.ts';
export type { KindFigures, AttemptState, ReconcileOutcome, ReconcileResult, Refusal, ReleaseHoldOutcome, ReserveRequest, ReserveResult, SettleOutcome, SettleResult, SpendKind, StatusOutcome, StatusResult, UncertainOutcome } from './types.ts';
