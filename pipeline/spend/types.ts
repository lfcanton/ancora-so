/** Types of the spend guard (row D12, contract C5). The pure files import this; it has no runtime code but the kind list. */
export const SPEND_KINDS = ['core', 'optional', 'eval'] as const;
export type SpendKind = (typeof SPEND_KINDS)[number];

export const isSpendKind = (value: unknown): value is SpendKind => typeof value === 'string' && (SPEND_KINDS as readonly string[]).includes(value);

/** What a failed call of the guard says (never an exception: C5 3, the caller falls back to rules-only). */
export type Refusal = 'total_cap' | 'optional_cap' | 'core_reserve' | 'eval_run_cap' | 'unknown_model' | 'ledger_unavailable' | 'invalid_request';

export interface ReserveRequest {
  /** The attempt's id (a UUID the CALLER makes: the guard has no randomness). A second call with the same id returns the first result and reserves once. */
  readonly attemptId: string;
  readonly kind: SpendKind;
  /** The eval run (required for kind eval, optional otherwise). */
  readonly runId?: string | null;
  readonly model: string;
  readonly inputTokens: number;
  readonly maxTokens: number;
  /**
   * The clock of the send. A function is read INSIDE the critical section, after the period's row lock is granted (so a wait for the lock never leaves the reservation in a month that has
   * already ended); a plain `Date` is a fixed instant (tests). The instant read under the lock picks the provider period (UTC month) and stamps the rows.
   */
  readonly now: Date | (() => Date);
}

export type AttemptState = 'sent' | 'settled' | 'uncertain';

/**
 * `fresh: true` is the ONLY result that authorises a send: this call made the reservation. `fresh: false` is a replay of an attempt id the ledger already holds (its first result, with the
 * attempt's CURRENT state): the provider must not be called again for it. A denial is never recorded (it is evaluated again on the next call, and a denial never dispatches).
 */
export type ReserveResult =
  | { readonly ok: true; readonly fresh: boolean; readonly state: AttemptState; readonly attemptId: string; readonly period: string; readonly reservedMicro: bigint }
  | { readonly ok: false; readonly reason: Refusal };

export interface SettleResult {
  readonly ok: true;
  readonly attemptId: string;
  readonly period: string;
  /** What the ledger holds for this attempt after the call (the FIRST settle's amount on a replay). */
  readonly billedMicro: bigint;
  /** `true` when this attempt was already settled: nothing changed. */
  readonly replayed: boolean;
  /** `actual - reservation` when the provider charged more than was still reserved for this attempt (billed is truth: the whole actual is recorded; when a reconcile had already released the reservation, ALL of the actual is unreserved); 0 otherwise. */
  readonly overspendMicro: bigint;
  /** What this call took off `reserved` (0 when the reservation was already released). */
  readonly releasedMicro: bigint;
}
export type SettleOutcome = SettleResult | { readonly ok: false; readonly reason: 'unknown_attempt' | 'invalid_request' | 'ledger_unavailable' };

export type UncertainOutcome =
  | { readonly ok: true; readonly attemptId: string; /** The state after the call: `uncertain`, or `settled` (a settled attempt is never downgraded). */ readonly state: 'uncertain' | 'settled'; readonly changed: boolean }
  | { readonly ok: false; readonly reason: 'unknown_attempt' | 'invalid_request' | 'ledger_unavailable' };

export interface ReconcileResult {
  readonly ok: true;
  readonly period: string;
  readonly billedMicro: bigint;
  readonly consoleMicro: bigint;
  /** Everything open in `reserved` (sent and uncertain attempts). */
  readonly heldMicro: bigint;
  /** The part of it held by attempts whose outcome is unknown (they stay held until an operator calls `releaseHold` with evidence, or they settle). */
  readonly heldUncertainMicro: bigint;
  /** `unattributed_usd` AFTER this call (monotone: it never decreases). */
  readonly bookedMicro: bigint;
  /** What THIS call added to it: `max(0, console - (billed + held + booked before))`. 0 on a repeat of the same console total. */
  readonly shortfallMicro: bigint;
  /** The console total is below the settled spend of the ledger: the console lags or is wrong. Nothing is booked, nothing is released (a console total never releases anything). */
  readonly consoleBehind: boolean;
  /** `sent` attempts older than the stale window that this call turned `uncertain` (their reservation stays held). */
  readonly staleSent: number;
}
export type ReconcileOutcome = ReconcileResult | { readonly ok: false; readonly reason: 'invalid_request' | 'ledger_unavailable' };

export type ReleaseHoldOutcome =
  | {
      readonly ok: true;
      readonly attemptId: string;
      readonly period: string;
      /** What this call took off `reserved` (0 on a repeat: the hold was already released). */
      readonly releasedMicro: bigint;
      readonly replayed: boolean;
      /** The operator's evidence, echoed for the audit (the counters hold the count and the amount; the text is not stored). */
      readonly evidence: string;
    }
  | { readonly ok: false; readonly reason: 'unknown_attempt' | 'settled' | 'invalid_request' | 'ledger_unavailable' };

export interface KindFigures {
  readonly billedMicro: bigint;
  readonly reservedMicro: bigint;
}
export interface StatusResult {
  readonly ok: true;
  readonly period: string;
  readonly billedMicro: bigint;
  readonly reservedMicro: bigint;
  /** Console exposure no attempt explains (counted against the total and optional caps). */
  readonly unattributedMicro: bigint;
  readonly byKind: Readonly<Record<SpendKind, KindFigures>>;
  /** The largest worst case a new request of each kind could reserve now (eval: before its per-run cap). */
  readonly headroomMicro: Readonly<Record<SpendKind, bigint>>;
  /** Attempts whose outcome is unknown and whose reservation is still held. */
  readonly uncertainCount: number;
  readonly caps: { readonly totalMicro: bigint; readonly optionalMicro: bigint; readonly coreReserveMicro: bigint; readonly evalRunMicro: bigint };
}
export type StatusOutcome = StatusResult | { readonly ok: false; readonly reason: 'invalid_request' | 'ledger_unavailable' };
