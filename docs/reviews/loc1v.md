# Row LOC1V: local rehearsal of LOC1 (`fields-2`) and rollout timing (2026-12-30)

Pipeline builder report. Branch `loc1` at `ccfd655`. The real database was read-only: only `pg_dump` touched it. All writes went to a fresh `loc1v` database on the repo's local Postgres. Application code was not changed; nothing was committed or pushed.

## Copy and restore

- Local server: `node scripts/pg-local.mjs start` (PID 57637), then a fresh database `loc1v` with migrations `0000` to `0016` applied via `db/migrate.ts up --url <local>`.
- Dump: `pg_dump` of the schema-matching real database data, selected tables only, written to `private/qa/loc1v/restore.sql` (git-ignored), using the real `DATABASE_URL_UNPOOLED` read inside a subshell from `.env.local`. No URL or secret was printed or written.
- Restored tables and row counts (after restore):

| table | rows |
|---|---:|
| companies | 103 |
| boards | 103 |
| postings | 14,696 |
| classifications | 382 |
| classification_negatives | 14,314 |
| role_taxonomy | 8 |
| active_policy_version | 1 |
| policy_activations | 1 |
| visibility_settings | 1 |
| ats_terms | 11 |
| geo_cities | 34,306 |

- Skipped tables: `fetches`, `host_permits`, `scheduled_polls`, `counters`, `drained_batches`, `recheck_requests`, `suggestions`, `attempts`, `model_spend`, `reservations`, `robots_cache`, `gold_excerpts`, `blob_ops`, `snapshot_blob_refs`, `snapshot_blobs`, `snapshot_details`, `snapshot_generations`, `snapshot_sidecars`, `snapshot_pointer`, `migration_extensions`. The BLOB/snapshot tables, gold excerpts, spends, queues and fetch logs are big or irrelevant to rollout and the local snapshot build. `fetches` is only read by the snapshot for the 24 h HTTP-429 health counter, so that counter is 0 on the copy; it does not affect postings, held-out counts or any comparison below.
- Visibility/data check: the selected tables hold only public job, company and pipeline data (postings, boards, companies, classifications, taxonomy, policy and city reference). No visitor or user data was present, and nothing outside the selected tables was read.
- Restore note: migrations seed singleton rows in `active_policy_version` and `visibility_settings`, so the local copy truncated the listed tables and restored with `session_replication_role = replica` (disables triggers/FK checks during the data load). The dump file was deleted at cleanup.
- Environment note: the real server is PostgreSQL 18.7 and the installed `pg_dump` was 17.12, which refused the dump (server version mismatch). I installed `postgresql@18` with Homebrew (unlinked keg; not started) and used its `pg_dump` 18.7. No repo files changed for this.

## Commands (local `DATABASE_URL` points at `loc1v`; URLs omitted)

```
npm run --silent rollout -- status
DATABASE_URL=<local> SNAPSHOT_DIR=/tmp/loc1v-snap-before npm run snapshot
DATABASE_URL=<local> npm run --silent rollout -- sweep
DATABASE_URL=<local> npm run --silent rollout -- validate
DATABASE_URL=<local> ALLOW_STAGING_ACTIVATION=1 npm run --silent rollout -- activate --staging-waiver "LOC1V local rehearsal"
DATABASE_URL=<local> SNAPSHOT_DIR=/tmp/loc1v-snap-after npm run snapshot
DATABASE_URL=<local> npm run --silent rollout -- rollback --to "rules-role-1+fields-1" --expected-active "rules-role-1+fields-2"
DATABASE_URL=<local> npm run --silent rollout -- status
DATABASE_URL=<local> SNAPSHOT_DIR=/tmp/loc1v-snap-rollback npm run snapshot
```

## Timings and JSON lines

| step | wall time (`real`) | result |
|---|---:|---|
| `status` (before) | not timed | active `rules-role-1+fields-1`, candidate `rules-role-1+fields-2`, waiver `yes` (live kind `bootstrap`), field policy `{}` |
| snapshot before | 1.68 s | `postings: 175`, `heldOut.noLocation: 17`, `viewRows: 192` |
| `sweep` | **3.33 s** | `seen: 14555`, `classified: 192`, `pending: 188`, `negative: 14175`, `unchanged: 0`, `vanished: 0`, `skippedLocked: 0`, `completed: true`, `passes: 0`, `retries: 0`, `deadlineReached: false` |
| `validate` | **1.05 s** | `coverage.openPostings: 14516`, `covered: 14516`, `missing: 0`, `duplicates: 0`; `classes: {classified: 192, pending: 188, negative: 14136}`; `visible: {baseline: 192, candidate: 192}`; `comparisonSet: 13265`; `delta: 0`; `deltaPct: 0`; `deltaRule: within-limit`; `pendingShare: 0.012951226233122072`; `inScopeBelowThreshold: 0`; `inScopeRoleDisabled: 0` |
| `activate` | **0.90 s** | `version: rules-role-1+fields-2`, `previous: rules-role-1+fields-1`, `waiver: yes`, `publicLaunch: public launch blocked until real evidence (D11b, L4)`, `deltaRule: within-limit`, `visible: {baseline: 192, candidate: 192}`, `deltaPct: 0` |
| `status` (after activate) | not timed | active `rules-role-1+fields-2`, candidate same, waiver `yes`, `liveKind: activate`, `fieldPolicy: {}` |
| snapshot after | 1.84 s | `postings: 178`, `heldOut.noLocation: 14`, `viewRows: 192` |
| `rollback` | **0.70 s** | `version: rules-role-1+fields-1`, `previous: rules-role-1+fields-2`, `visible: {baseline: 192, candidate: 192}`, `coverage: {openPostings: 14516, covered: 14516, missing: 0, duplicates: 0}` |
| `status` (after rollback) | not timed | active `rules-role-1+fields-1`, candidate `rules-role-1+fields-2`, waiver `yes`, `fieldPolicy: {}` |
| snapshot rollback | 1.80 s | `postings: 175`, `heldOut.noLocation: 17`, `viewRows: 192` |

`activate` printed one stderr note, no failure: `rollout activate: the active version was rules-role-1+fields-1; it was used as --expected-active`. (The brief's exact command omits `--expected-active`, so this is the documented default-path note.) `validate` classes `negative: 14136` vs sweep `negative: 14175` is the 39-row difference between sweep's non-closed postings (`seen: 14555`) and validate's `openPostings: 14516`.

### Snapshot counts

| metric | BEFORE (`fields-1`, g1) | AFTER (`fields-2`, g2) | ROLLBACK (`fields-1`, g3) |
|---|---:|---:|---:|
| `viewRows` | 192 | 192 | 192 |
| published `postings` | **175** | **178** (+3) | **175** |
| `cards` | 175 | 178 | 175 |
| `heldOut.noLocation` | **17** | **14** (-3) | **17** |
| `heldOut.noApplyUrl / receiptAhead / schema / taxonomy` | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| `perSource.ashby` view/published | 47 / 47 | 47 / 47 | 47 / 47 |
| `perSource.greenhouse` view/published | 132 / 115 | 132 / 118 (+3) | 132 / 115 |
| `perSource.lever` view/published | 13 / 13 | 13 / 13 | 13 / 13 |
| `detailsWritten` / `bytesWritten` | 175 / 290,866 | 178 / 296,401 | 175 / 290,866 |
| `writes` / `statements` | 183 / 35 | 186 / 35 | 183 / 35 |
| `mapped.remoteFromUnmapped` | CA+US 6, GB+IL+PL 2, emea 3 | same | same |
| `unknownCounts.health` | 5 / 5 / 5 | 5 / 5 / 5 | 5 / 5 / 5 |
| `knownIds` / `tombstones` | 0 / 0 | 0 / 0 | 0 / 0 |

The absolute BEFORE numbers differ from the brief's earlier expectation (16 held, 161 published): the real database moved since the `nolocation-16.md` read. The copy has 192 visible rows, not 177; its 17 `noLocation` rows are the 16 in `nolocation-16.md` plus **Flo Health — Senior UI Designer — Poland** (country-only, still held). The relative result matches the brief exactly: 3 rescued, published +3, `noLocation` -3. Rollback returned every count and the published result/receipt/company/tombstone/health files to the BEFORE values (same SHA-256 for `results.json`, `receipts.json`, `companies.json`, `tombstones.json`, `health.json`; only generation/policy-timestamp-dependent files differ).

## The three rescued postings

| company | title | published city/cities | work mode |
|---|---|---|---|
| Betterment | Product Designer | New York City (US) | Not stated (`null`) |
| HackerRank | Senior Product Designer | Bengaluru (IN) | hybrid |
| SoFi | Director, Product Design | San Francisco, Seattle, New York City (US) | Not stated (`null`) |

## Other count changes after activation (all explainable)

- The three additions explain greenhouse +3, product role +3, Design +3, Not stated employment type +3, hybrid +1 (HackerRank) and Not stated work mode +2 (Betterment, SoFi), United States +2 and India +1, Bengaluru +1, New York City +2 and Seattle +1, region North America +2 and Asia-Pacific +1, and levels Senior +1, Director+ +1, Not stated +1. `remote` (50), `onsite` (12), salary (35), `remoteFrom` and all other facet values are unchanged.
- One existing posting also changed: **SoFi — Staff Product Designer (id 12201)** went from locations Seattle + New York City to San Francisco + Seattle + New York City. That is the `fields-2` state-prefixed list rule resolving the previously dropped first city; its `card_id` did not change.
- No existing `card_id`/cluster grouping changed and no posting was removed. `details-index` and `manifest` hashes changed only with the new generation and policy activation timestamp. No other count moved.

## The rollout gap at real size

Measured sweep: **3.33 s** wall, covering **14,555 postings** (all non-closed; 14,516 open per validate) in one run. With validate (1.05 s) and activate (0.90 s) run back to back, the full sweep → validate → activate window is about **5.28 s** (3.33 + 1.05 + 0.90). So on today's real data the "new or edited postings are invisible until activation" exposure from merge to activation is measured in seconds (about 5.3 s plus operator/dispatch overhead), not hours.

## Cleanup

- Local Postgres stopped via `node scripts/pg-local.mjs stop` (recorded PID 57637, stopped cleanly); the temporary local `loc1v` database was dropped before stopping.
- The dump (`private/qa/loc1v/restore.sql`) and the `private/qa/loc1v/` working directory were deleted.
- Temporary snapshot directories `/tmp/loc1v-snap-before`, `/tmp/loc1v-snap-after` and `/tmp/loc1v-snap-rollback` were deleted.
- No commit, no push, no application code changes.
