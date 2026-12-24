/**
 * The cap policy of the spend guard (row D12, contract C5 1, principle 7), in ONE file. Pure: `decide` takes the ledger as numbers and answers allow or the FIRST refused rule.
 *
 * C5 1 says: "refuse if billed + reserved + worst_case > cap(kind). Caps: $5 total; optional kinds <= $2 billed-plus-reserved; core keeps the $3 reserve; trusted CI eval has a per-run $0.50
 * cap in the same statement; all four enforced together." As built (a request of kind K with worst case W; `total` = billed + reserved of every kind in the period):
 *
 *   1. total cap      every kind:       total + W <= $5.
 *   2. optional cap   optional and eval: (billed + reserved of optional and eval) + W <= $2.
 *   3. core reserve   optional and eval: total + W + max(0, $3 - core) <= $5, with `core` = billed + reserved of kind core. Optional spending can never eat what core has still to spend of its $3.
 *   4. eval run cap   eval only:         (billed + reserved of that run id, every period) + W <= $0.50.
 *
 * "Exactly at the cap" is ALLOWED: C5 refuses only when the sum is strictly GREATER than the cap. `eval` is one of the "optional kinds" (it is not core: it must not eat the $3 reserve and it
 * shares the $2). With these constants rule 3 is implied by rules 1 and 2 (5 - 3 = 2): it stays as its own rule, with its own refusal reason, so a change of one constant cannot silently drop it.
 */
import type { SpendKind } from './types.ts';

export interface CapPolicy {
  /** Monthly total, micro-USD. */
  readonly totalCap: bigint;
  /** Billed plus reserved of the non-core kinds (optional and eval), micro-USD. */
  readonly optionalCap: bigint;
  /** What core keeps for itself: optional spending may never push the total past `totalCap - max(0, coreReserve - coreUsed)`. */
  readonly coreReserve: bigint;
  /** Per eval run id (billed plus reserved over the whole run), micro-USD. */
  readonly evalRunCap: bigint;
}

export const CAP_POLICY: CapPolicy = {
  totalCap: BigInt(5_000_000),
  optionalCap: BigInt(2_000_000),
  coreReserve: BigInt(3_000_000),
  evalRunCap: BigInt(500_000),
};

/** Which kinds count as "optional kinds" for the $2 cap and the core reserve: everything that is not core. */
export const NON_CORE_KINDS: readonly SpendKind[] = ['optional', 'eval'];
export const isNonCore = (kind: SpendKind): boolean => NON_CORE_KINDS.includes(kind);

/** The ledger as the cap rules see it, all in micro-USD (billed plus reserved: what is spent or may still be spent). */
export interface LedgerView {
  /** Every kind, the `model_spend` row of the period: billed + reserved. */
  readonly total: bigint;
  /** Kind core only. */
  readonly core: bigint;
  /** Kinds optional and eval together. */
  readonly nonCore: bigint;
  /** The request's own eval run (all periods); 0 for any other kind. */
  readonly evalRun: bigint;
}

export type Denial = 'total_cap' | 'optional_cap' | 'core_reserve' | 'eval_run_cap';

export type Decision = { readonly ok: true } | { readonly ok: false; readonly reason: Denial };

const max0 = (value: bigint): bigint => (value > BigInt(0) ? value : BigInt(0));

/** What core may still claim of its reserve: `max(0, coreReserve - coreUsed)`. */
export const reserveLeft = (policy: CapPolicy, view: LedgerView): bigint => max0(policy.coreReserve - view.core);

/** All four caps together; the first refused rule (order: eval run, total, optional, core reserve) is the reason. Allowed means every rule holds with `<=`. */
export function decide(policy: CapPolicy, view: LedgerView, kind: SpendKind, worst: bigint): Decision {
  if (kind === 'eval' && view.evalRun + worst > policy.evalRunCap) return { ok: false, reason: 'eval_run_cap' };
  if (view.total + worst > policy.totalCap) return { ok: false, reason: 'total_cap' };
  if (isNonCore(kind)) {
    if (view.nonCore + worst > policy.optionalCap) return { ok: false, reason: 'optional_cap' };
    if (view.total + worst + reserveLeft(policy, view) > policy.totalCap) return { ok: false, reason: 'core_reserve' };
  }
  return { ok: true };
}

/** The largest worst case a new request of `kind` could still reserve now (never negative). For eval it ignores the per-run cap, which needs a run id. */
export function headroom(policy: CapPolicy, view: LedgerView, kind: SpendKind): bigint {
  const total = policy.totalCap - view.total;
  if (!isNonCore(kind)) return max0(total);
  const optional = policy.optionalCap - view.nonCore;
  const reserve = policy.totalCap - view.total - reserveLeft(policy, view);
  return max0([total, optional, reserve].reduce((least, value) => (value < least ? value : least)));
}
