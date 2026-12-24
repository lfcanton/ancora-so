/**
 * The rules-only fallback seam (contract C5 3, AC-P7, principle 7, row D12; fix round J122 a, b, e). Every billable path (the D13 classifier, the D11b eval, enrichment) calls the provider ONLY
 * through `withGuard`:
 *
 *   reserve -> denied:        `{ kind: 'denied', reason }`, the provider is NEVER called (the caller keeps the role `pending` and the optional fields "Not stated", rules-only)
 *           -> replay:        the attempt id is already in the ledger (a retried call, a lost commit acknowledgement): `{ kind: 'replay', state }`, the provider is NEVER called; only a
 *                             FRESH admission authorises a send, and a retry that wants to send again uses a NEW attempt id
 *           -> fresh:         re-read the clock IMMEDIATELY before the send; if the UTC month is no longer the reservation's, the attempt is settled at 0 as "not sent" (reservation released)
 *                             and the answer is `{ kind: 'denied', reason: 'period_changed' }` (the caller retries as a NEW attempt, which is reserved in the new month)
 *                             otherwise call the injected provider function ONCE, then
 *                 `ok`        -> settle with the actual cost of the reported usage. If the ledger cannot record it the value is WITHHELD: `{ kind: 'ledger_unavailable' }` (C5 3: rules-only),
 *                                the hold is kept and the attempt is marked uncertain, best effort
 *                 `rejected`  -> the provider says the request was refused BEFORE any processing: settle with 0 (the only way to release without a charge)
 *                 `unknown`, or the function throws or rejects -> mark the attempt uncertain: its reservation stays held until it settles or an operator calls `releaseHold`
 *
 * It never retries by itself (a retry is a NEW attempt id, so a NEW reservation) and never throws.
 */
import { markUncertain, settle } from './settle.ts';
import { reserve, type GuardOptions } from './reserve.ts';
import type { SpendClient } from './session.ts';
import { providerPeriod } from './period.ts';
import type { AttemptState, Refusal, ReserveRequest, ReserveResult, SettleOutcome, SpendKind, UncertainOutcome } from './types.ts';
import { actualCost } from './worstCase.ts';
import { PRICE_TABLE } from './prices.ts';

export interface GuardDeps extends GuardOptions {
  readonly client: SpendClient;
  /** The injected clock: the send time (period) of every attempt and the stamps of its settle. */
  readonly now: () => Date;
}

/** What the guard hands the provider function. */
export interface GuardedAttempt {
  readonly attemptId: string;
  readonly period: string;
  readonly kind: SpendKind;
  readonly model: string;
  readonly maxTokens: number;
  readonly runId: string | null;
}

/** What the provider function reports. `rejected` is a PROMISE by the provider that nothing was processed or charged; anything unclear is `unknown`. */
export type ProviderOutcome<T> =
  | { readonly status: 'ok'; readonly value: T; readonly usage: { readonly inputTokens: number; readonly outputTokens: number } }
  | { readonly status: 'rejected'; readonly error?: unknown }
  | { readonly status: 'unknown'; readonly error?: unknown };

export type GuardedResult<T> =
  | { readonly kind: 'denied'; readonly reason: Refusal | 'period_changed' }
  | { readonly kind: 'replay'; readonly attemptId: string; readonly state: AttemptState }
  | { readonly kind: 'ok'; readonly attemptId: string; readonly value: T; readonly settle: SettleOutcome }
  | { readonly kind: 'rejected'; readonly attemptId: string; readonly settle: SettleOutcome; readonly error?: unknown }
  | { readonly kind: 'uncertain'; readonly attemptId: string; readonly mark: UncertainOutcome; readonly error?: unknown }
  /** The provider answered but the ledger could not record the charge: the value is withheld and the hold kept (the caller falls back to rules-only). */
  | { readonly kind: 'ledger_unavailable'; readonly attemptId: string; readonly mark: UncertainOutcome };

export type GuardedRequest = Omit<ReserveRequest, 'now'>;

export async function withGuard<T>(deps: GuardDeps, request: GuardedRequest, call: (attempt: GuardedAttempt) => Promise<ProviderOutcome<T>>): Promise<GuardedResult<T>> {
  let reserved: ReserveResult;
  try {
    reserved = await reserve(deps.client, { ...request, now: deps.now }, deps);
  } catch {
    return { kind: 'denied', reason: 'ledger_unavailable' };
  }
  if (!reserved.ok) return { kind: 'denied', reason: reserved.reason };
  const attemptId = reserved.attemptId;
  if (!reserved.fresh) return { kind: 'replay', attemptId, state: reserved.state };

  // The month of the SEND: if the clock crossed a month boundary between the admission and now, the reservation sits in the wrong period. Cancel it, never send.
  let sendPeriod: string | null = null;
  try {
    sendPeriod = providerPeriod(deps.now());
  } catch {
    sendPeriod = null;
  }
  if (sendPeriod !== reserved.period) {
    const cancelled = await settleSafely(deps, attemptId, BigInt(0));
    if (!cancelled.ok) await mark(deps, attemptId); // could not even cancel: the hold stays, as uncertain
    return { kind: 'denied', reason: 'period_changed' };
  }
  const attempt: GuardedAttempt = { attemptId, period: reserved.period, kind: request.kind, model: request.model, maxTokens: request.maxTokens, runId: request.runId ?? null };

  let outcome: ProviderOutcome<T>;
  try {
    outcome = await call(attempt);
  } catch (error) {
    return { kind: 'uncertain', attemptId, mark: await mark(deps, attemptId), error };
  }

  if (outcome?.status === 'ok') {
    const cost = actualCost({ model: request.model, inputTokens: outcome.usage?.inputTokens as number, outputTokens: outcome.usage?.outputTokens as number }, deps.prices ?? PRICE_TABLE);
    // Usage that cannot be priced is an unknown charge, never a free one.
    if (!cost.ok) return { kind: 'uncertain', attemptId, mark: await mark(deps, attemptId), error: new Error(`usage cannot be priced: ${cost.reason}`) };
    const settled = await settleSafely(deps, attemptId, cost.micro);
    // The money is spent but the ledger cannot record it: C5 3 says rules-only, so the value is WITHHELD; the reservation stays held and the attempt is marked uncertain (best effort).
    if (!settled.ok) return { kind: 'ledger_unavailable', attemptId, mark: await mark(deps, attemptId) };
    return { kind: 'ok', attemptId, value: outcome.value, settle: settled };
  }
  if (outcome?.status === 'rejected') {
    const settled = await settleSafely(deps, attemptId, BigInt(0));
    if (!settled.ok) await mark(deps, attemptId);
    return { kind: 'rejected', attemptId, settle: settled, error: outcome.error };
  }
  return { kind: 'uncertain', attemptId, mark: await mark(deps, attemptId), error: outcome?.status === 'unknown' ? outcome.error : new Error('the provider function returned no recognised outcome') };
}

async function settleSafely(deps: GuardDeps, attemptId: string, micro: bigint): Promise<SettleOutcome> {
  try {
    return await settle(deps.client, attemptId, micro, { ...deps, now: deps.now() });
  } catch {
    return { ok: false, reason: 'ledger_unavailable' };
  }
}

async function mark(deps: GuardDeps, attemptId: string): Promise<UncertainOutcome> {
  try {
    return await markUncertain(deps.client, attemptId, deps);
  } catch {
    return { ok: false, reason: 'ledger_unavailable' };
  }
}
