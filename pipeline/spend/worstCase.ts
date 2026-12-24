/**
 * Cost arithmetic of the guard (contract C5 1). Integer micro-USD, one rounding, always UP:
 *
 *   worst_case(attempt) = ceil((input_tokens x input_price + max_tokens x output_price) / 1,000,000)
 *
 * The same formula prices the ACTUAL usage (`actualCost`), so for any usage within the bounds the actual cost never exceeds the reservation (the rounding is monotone). An unknown model
 * and an unusable bound are typed refusals, never a guess. Pure.
 */
import { ceilDiv, MAX_LEDGER_MICRO } from './money.ts';
import { priceFor, PRICE_TABLE, type PriceTable } from './prices.ts';

/** A token count the guard accepts: a whole number from 0 to 100 million (far above any real request, far below anything that could overflow a ledger amount). */
export const MAX_TOKENS_BOUND = 100_000_000;

export interface AttemptBounds {
  readonly model: string;
  /** An UPPER bound of the input tokens of the request (the caller bounds the prompt before sending). */
  readonly inputTokens: number;
  /** The `max_tokens` the request sends: the upper bound of the output. At least 1. */
  readonly maxTokens: number;
}

export type CostResult = { readonly ok: true; readonly micro: bigint } | { readonly ok: false; readonly reason: 'unknown_model' | 'invalid_request' };

const isCount = (value: unknown, min: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= MAX_TOKENS_BOUND;

function price(inputTokens: number, outputTokens: number, model: string, table: PriceTable): CostResult {
  const entry = priceFor(table, model);
  if (entry === null) return { ok: false, reason: 'unknown_model' };
  const micro = ceilDiv(BigInt(inputTokens) * entry.inputMicroPerMTok + BigInt(outputTokens) * entry.outputMicroPerMTok, BigInt(1_000_000));
  return micro > MAX_LEDGER_MICRO ? { ok: false, reason: 'invalid_request' } : { ok: true, micro };
}

/** The reservation of one attempt: bounded input at the input price plus `max_tokens` at the output price, rounded up. */
export function worstCase(bounds: AttemptBounds, table: PriceTable = PRICE_TABLE): CostResult {
  if (!isCount(bounds.inputTokens, 0) || !isCount(bounds.maxTokens, 1)) return { ok: false, reason: 'invalid_request' };
  return price(bounds.inputTokens, bounds.maxTokens, bounds.model, table);
}

export interface Usage {
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** What a finished request cost, from the usage the provider reports (same formula, same rounding as `worstCase`). */
export function actualCost(usage: Usage, table: PriceTable = PRICE_TABLE): CostResult {
  if (!isCount(usage.inputTokens, 0) || !isCount(usage.outputTokens, 0)) return { ok: false, reason: 'invalid_request' };
  return price(usage.inputTokens, usage.outputTokens, usage.model, table);
}
