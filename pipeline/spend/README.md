# pipeline/spend: the spend guard (row D12, contract C5, principle 7; fix round J122)

The one gate in front of every billable path (D13 classifier, D11b eval, enrichment). It has no provider, no key and no network: the provider is a function the caller injects into `withGuard`.

- **Pure** (`money.ts`, `prices.ts`, `period.ts`, `worstCase.ts`, `policy.ts`, `types.ts`): integer micro-USD (`bigint`), the price table as data (all entries `verified: false` until S2 and D13), the UTC `YYYY-MM` period, `worstCase`, and the four caps (`policy.ts`: $5 total, $2 optional and eval, $3 core reserve, $0.50 per eval run; "exactly at the cap" is allowed).
- **Database** (`reserve.ts`, `settle.ts`, `reconcile.ts`, `releaseHold.ts`, `status.ts`, `counters.ts`, `session.ts`): any database error is `ledger_unavailable` (fail closed); nothing here throws into a caller.
- **Seam** (`withGuard.ts`): reserve, re-read the clock, call the provider once, settle or mark uncertain.

## Rules the callers rely on

1. **Only a FRESH admission may dispatch** (`reserve` returns `fresh: true`). A replay of an attempt id the ledger holds returns its state (`fresh: false`) and `withGuard` answers `{ kind: 'replay', state }` without calling the provider. A retry that wants to send again uses a NEW attempt id. A denial is NOT sticky: nothing is recorded, the same id is evaluated again next time. A replay never writes anything, not even a period row.
2. **The period is the month of the admission, and of the send.** `reserve` reads the clock (`now` may be a function) AFTER the period row lock is granted; if the UTC month moved while it waited, it retries in the new month. `withGuard` re-reads the clock right before the send; if the month differs from the reservation's, the attempt is settled at 0 ("not sent", reservation released) and the answer is `{ kind: 'denied', reason: 'period_changed' }`.
3. **An eval run's cap spans months**: a transaction advisory lock on the run id serialises the run across periods; the run's sum covers every period.
4. **Lock order** (every function follows it, so no cycle can form): (1) look the attempt up, no lock; (2) eval only: `pg_advisory_xact_lock(hashtextextended('ancora.spend.run:' || run_id, 0))`; (3) the period's `model_spend` row `FOR UPDATE`; (4) the attempt and reservation rows. `markUncertain` takes only the attempt row.
5. **`reconcile` never releases a hold.** An aggregate console total names no attempt, kind or run and may lag. It books `max(0, console - (billed + reserved + unattributed))` into `model_spend.unattributed_usd` (migration 0012, monotone), which the guard counts against the TOTAL and the OPTIONAL cap (worst-case attribution). A hold is released only by an operator's `releaseHold(attemptId, { evidence, now })` (audited in `counters`, idempotent, refused for a settled attempt) or by that attempt's own `settle`. If the console shows a charge for an attempt, call `settle` with it.
6. **A settlement failure after a successful provider call withholds the value**: `{ kind: 'ledger_unavailable' }`, the hold is kept and the attempt is marked uncertain (best effort). C5 3: rules-only.
7. `status` reads every figure in ONE statement (one snapshot).

A caller passes: the attempt id (a UUID it makes), the kind (`core`, `optional`, `eval`), the run id (required for `eval`), the model id (must be in the price table), an UPPER bound of the input tokens, `max_tokens`, and a clock function.
