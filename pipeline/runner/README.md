# pipeline/runner: the ingest runner for one shard (row D15a)

`runShard(deps, { runId, shardIndex, shardCount })` claims the due boards of one shard, runs each through the phases of `runBoard`, and returns the run summary (AC-P5). `scripts/ingest.ts` (`npm run ingest`) is the thin CLI around it. Everything is dependency-injected (`RunnerDeps`, `types.ts`); `production.ts` is the one composition root that builds the real deps (Postgres permits and robots cache, the five adapters, the system clock and the production timers).

**Guiding policy (fix round D15a-1 to D15a-9):** every claimed board ends in exactly ONE terminal state; every unfinished post-commit duty is DURABLE or DETECTABLE by the next run; no request leaves after the lease or the budget is gone; an already-applied poll changes nothing.

```
claim (ONE schedule policy)  ->  lease ledger (a token stays pending until its release is CONFIRMED)
  -> DRAINS before any fetch: classification gaps of this shard (due or not), then the cluster recompute of marked companies of the claimed boards
  -> worker pool (4): runBoard per board, isolated
  -> DRAINS again with budget left (classification gaps, owed companies)  ->  final lease cleanup (budget-exempt)  ->  summary
runBoard: already applied? (fetches.poll_id) -> adapter (registry) -> lease window -> known -> context (deadline fetch, recording permits, robots)
  -> fetchBoard -> classifyFetch (+ the classifier's host park) -> validatePostings -> possiblyInScopeSeen
  -> commitObservation WITH the cluster mark inside its transaction (only when a posting changed)
  -> after the commit, inside the shard budget: scoped sweeps (targets read again for this board), recompute of the marked company
```

## Terminal states and debts (D15a-9)

`claimed = committed + alreadyApplied + staleLease + skipped + failed + dropped`. `skipped` is a board this build cannot fetch (no adapter); `dropped` is a board the run could not fetch in time and left unfetched and uncommitted (`lease_too_short`, `lease_deadline`, `shard_budget`, `shard_aborted`); `failed` is a board whose own processing failed (an adapter that threw, an unchanged mismatch that persisted, a throw out of the board). A later phase of a committed board that failed or did not finish is a `phaseIssues` entry (`sweep_busy`, `sweep_incomplete`, `sweep_failed`, `cluster_failed`, `cluster_deferred`, `budget_spent`), never a second state; busy, incomplete and failed sweeps also have their own lists (`sweepBusy`, `sweepIncomplete`, `sweepFailed`) and are never folded into `uncoveredAfter`. AC-F4: `reopened = { total, logged, truncated, events }`, the log holds every event up to 5,000.

## How each duty is made durable or detectable

| Duty | Mechanism |
|---|---|
| Lease release (D15a-1) | The ledger keeps every claimed token pending until a release is confirmed (`releaseLease` ran, or the commit released it). The final cleanup (`releaseRunLeases`, exempt from the budget, two tries) returns the rest; what is still unconfirmed is `leasesUnreleased: [boardId]` and the lease expires by itself after 30 minutes. |
| No request after the lease (D15a-2) | `deadlineFetch` runs immediately before each dispatch, after the permit is held, for every request behind the adapter: the clock plus the request budget (20 s) must fit before `lease.until - 30 s`, else the request is not sent, the board's signal aborts, the adapter returns `aborted` and the board is `dropped: lease_deadline` (no `fetches` row, no backoff). The request's timeout is computed from the time left AT DISPATCH. The lease is also re-read after the known-postings query. |
| Cluster debt (D15a-3) | `company_cluster_state` is marked INSIDE the commit transaction (`CommitInput.inTransaction`), and only when the commit changed a posting (`CommittedResult.postingsChanged`: an insert, a lifecycle event, or a content rewrite; receipts and stamps are not changes). A kill after COMMIT finds the mark. It is cleared only by a recompute that finished with `deferred = 0` and nobody re-marked meanwhile. The next run repeats marked companies of its claimed boards FIRST, and a bounded drain (25) repairs the companies of the shard that are marked, have no row, or whose `computed_under` differs from `FIELD_RULES_VERSION`. |
| Already-applied poll (D15a-6) | `SELECT 1 FROM fetches WHERE poll_id` right after the claim: no context, no permit, no robots read, no request, no mark; the lease is released and the board counts `alreadyApplied`. AC-P4 compares every table except the transient lease columns of `boards` (a claim and a release write them by design). |
| Classification gaps (D15a-4) | The detection drain: one grouped query (`GAP_BOARDS_SQL`, an index probe per posting into each outcome table, 13 ms on 5,000 postings) finds the boards of this shard with non-closed postings that have no current row of a label this build keeps current, due or not, and sweeps them (scoped), at the start of the shard and again at the end, 25 boards per call. The gap IS the marker: no new table. |
| Staged candidates (D15a-5) | The target list (active and staged labels) is read again for every board's sweep phase and for each drain. At most 3 candidates are swept; the rest are `candidatesSkipped` (the activation gate's `incomplete_coverage` is their safety). |
| Rate limits (D15a-7) | `rateLimited` counts every 429 the guard saw, a robots.txt one included (`RobotsObserver`, built by `production.ts`); `parked` lists host parks (host name only, `source: feed | robots`); the classifier's `parkHost` is applied to the host through the same `permits.park` as the guard's (a park only extends), so a headerless 429 parks the host for the ladder step, not the one-minute floor; a board park (`parkedBoards`) carries its reason and until. |
| Budget (D15a-8) | No post-commit phase starts once the 15-minute budget is spent (`phasesDeferred`, `budget_spent`); a sweep stops between batches (`stopWhen`, `deadlineReached`); the recompute and the sweep batches wait for a lock at most `min(remaining budget, 5 s)` (`lock_timeout`), and a lock timeout is a `deferred` result with the mark kept. **The bound:** the shard runs past the budget only by the final lease cleanup and the one database statement in flight; `budgetUsedMs` says how long it did run. |

## What the runner does NOT do

The snapshot (D14a), Blob, Redis, the workflows (D17) and the matrix (D15b), the model call (D13), the spend guard (D12), the seed import (D18), retention (D19), real network. An unexpected adapter throw stays an operational error that repeats every run (no backoff, no fetch row): backlog.

## Running it

`DATABASE_URL=… RUN_ID=… SHARD_INDEX=0 SHARD_COUNT=4 npm run ingest` prints one JSON line (the summary) and exits 0 unless the run could not start. A non-local `DATABASE_URL` is refused without `ALLOW_REMOTE_DB=1` (Track D is local-only until L1). The connection must be DIRECT (no transaction-mode pooler): the scoped sweep holds a session advisory lock on a checked-out connection.
