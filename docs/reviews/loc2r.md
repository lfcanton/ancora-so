# Row LOC2R: combined rollback rehearsal on a local copy (2026-12-30)

Pipeline builder report on branch `loc1` at `b7a4b1d`. No application code was changed, nothing was committed or pushed. The real database was read **once**, by one `pg_dump`; every other read and write in the row targeted a fresh local `loc2r` database. All processes started by this row were stopped by their recorded PIDs and the local database, dump and temporary state were deleted.

## Unexpected and guard notes first

- **Guard deviation, disclosed: one `npm run build` ran in the main repo root and Next loaded `.env.local` itself.** During the first attempt to get a production build for the loc1 web, I launched `npm run build` with the main repo as working directory instead of the detached clean worktree. The shell environment was still `env -i` with no credentials; Next.js 16 loaded `.env.local` into its own build process (its banner said `Environments: .env.local`). The build only compiled (no database connection, no network call, no secret printed and no file written except the git-ignored `.next` of the main root). All later builds and both production servers ran in clean worktrees that contain no `.env.local` (verified absent), and the only other process that read `.env.local` was the single `pg_dump` subshell. I am recording this because the guards bind the row.
- **`node_modules` symlink does not work with Turbopack in a worktree.** `npm run build` (Next 16, Turbopack default) in a worktree with `node_modules` symlinked to the repo root fails with `Could not find the Next.js package (next/package.json)` / `Filesystem root used for resolution: .../worktree`. The symlink was replaced for the build/server with an APFS clone (`cp -cR` of the repo's `node_modules`) in both build worktrees; the clones and worktrees were removed at cleanup. No application code or `next.config` was changed. Builds used the default `npm run build` (Turbopack), not a webpack fallback.
- **The old (pre-change) web does not crash on the new generation: it fails closed with HTTP 200 and an unavailable state.** Details in step 4 below: `/` renders 0 roles with `Roles can't be confirmed right now`, and `/jobs/<id>` renders `Role unavailable · ancora` / `We can't confirm this role is still open`. The whole core is rejected by the old strict schema because of `place_countries`.
- **The ingest gap needed a real edit to show itself.** Greenhouse is index-then-detail and the Stripe index carried the same revisions as the copy, so the first ingest of the board only sent every posting through the `unchanged` presence path (`requests: 1`, no content rewrite). To measure a new or edited posting deterministically I made one local copy edit only (posting 2007, Stripe `Product Designer, Design AI`): its stored `ats_revision` and stored/classification `input_hash` were set to an older-looking value so the next real ingest had to fetch its detail and rewrite its content. The feed itself was fetched politely (one board, index plus one detail request; see the counts below). After each gap measurement the local copy's posting/classification rows were restored to their original hash before the next step.
- The loopback publisher's revalidate call goes to the loopback server (not the Next app's `/api/revalidate`). The Next reader memoises the pointer for 30 s; in step 5 the main-tree web's memo had already expired (>30 s after the step 4 requests) by the time G_C was published, so its first request after publish read the new pointer and returned the 175-role page. With a warm memo and no app revalidate, an old web visitor could keep the previous pointer for up to 30 s; in production the publisher's revalidate invalidates that memo.
- My step 5 curl polling script had a wrong break condition (it counted the repeated `data-row-link` attribute 7x per row as 1225 instead of 175), so it kept looping for 40 s after the publish even though the saved page already held the 175-role G_C result. The 1.41 s end-to-end figure is the measured timestamp from the start of the rollback command to completion of the G_C publish; the first curl request followed immediately (the server served the 175-role page; curl latency itself was not separately logged, well under 0.1 s). Earlier note about the accidental root build: that run was not one of the two timed builds.

## Local copy and guards

- Every command except the single dump ran with `env -i HOME=... PATH=... LC_ALL=C` and only the variables it needed (local `DATABASE_URL`, or the local DB plus `RUN_ID`/`SHARD_INDEX`/`SHARD_COUNT`, or the `SNAPSHOT_*`/`NODE_OPTIONS` variables for the live web servers). No production credential or Vercel token was in any shell environment.
- Local Postgres started with `node scripts/pg-local.mjs start` (PID **49965**, port **60962**); fresh database `loc2r`; migrations `0000` to `0016` applied with `node db/migrate.ts up --url <local loc2r>`.
- The real database was read once: one `pg_dump` 18.7 subshell (`set -a; . ./.env.local; set +a; pg_dump ... "$DATABASE_URL_UNPOOLED"`), `--data-only --no-owner --no-privileges`, tables `companies`, `boards`, `postings`, `classifications`, `classification_negatives`, `role_taxonomy`, `active_policy_version`, `policy_activations`, `visibility_settings`, `ats_terms`, `geo_cities`, written mode 0600 to `private/qa/loc2r/dump.sql`; no URL or secret was printed. Restored into `loc2r` after truncating those tables with `session_replication_role = replica` and `CASCADE`. Restored rows: companies 103, boards 103, postings 14,698, classifications 382, classification_negatives 14,316, role_taxonomy 8, active_policy_version 1, policy_activations 1, visibility_settings 1, ats_terms 11, geo_cities 34,306. Same tables and skip policy as LOC2V; no visitor or private data was present or seen.
- Worktrees: `private/qa/loc2r/main-tree` from `main` (`192220e`, pre-change tree, `FIELD_RULES_VERSION = fields-1`); a detached `private/qa/loc2r/loc1-web` at `loc1` (`b7a4b1d`) for the clean loc1 build/web server so Next could not load the main root's `.env.local`. Both were removed with `git worktree remove --force` at cleanup.
- Publisher guard: the copied loopback publishers (`private/qa/loc2r/publish-loc1.mjs` and the main-tree copy) print `publisher destination check: host 127.0.0.1 is exactly 127.0.0.1 (loopback only) OK` before any request and exit before any request if the loopback destination's host is not exactly `127.0.0.1`. The loopback server binds `127.0.0.1` only and stores blobs/pointer under `private/qa/loc2r/pubstate`.

## Commands (URLs omitted)

```
node scripts/pg-local.mjs start
psql <local postgres> -c "CREATE DATABASE loc2r"
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON db/migrate.ts up --url <local loc2r>
# single dump, own subshell:
#   set -a; . ./.env.local; set +a; pg_dump 18.7 --data-only --no-owner --no-privileges -t ... "$DATABASE_URL_UNPOOLED" > private/qa/loc2r/dump.sql
psql <local loc2r> -v ON_ERROR_STOP=1 -q -f private/qa/loc2r/restore.sql
git worktree add private/qa/loc2r/main-tree main
git worktree add --detach private/qa/loc2r/loc1-web loc1
node private/qa/loc2r/loopback-server.mjs private/qa/loc2r/pubstate private/qa/loc2r/loopback.url

# STATE A (main-tree publisher = pre-change tree)
DATABASE_URL=<local loc2r> LOC2R_LABEL=G_A node --import tsx private/qa/loc2r/main-tree/_loc2r_publish.mjs

# STATE B (loc1 tree)
DATABASE_URL=<local loc2r> npm run --silent rollout -- status
DATABASE_URL=<local loc2r> npm run --silent rollout -- sweep
DATABASE_URL=<local loc2r> npm run --silent rollout -- validate
DATABASE_URL=<local loc2r> ALLOW_STAGING_ACTIVATION=1 npm run --silent rollout -- activate --staging-waiver "LOC2R local rehearsal"
DATABASE_URL=<local loc2r> LOC2R_LABEL=G_B node --import tsx private/qa/loc2r/publish-loc1.mjs

# loc1 web (in the clean loc1-web worktree; node_modules cloned, no .env.local)
npm run build
SNAPSHOT_SOURCE=live SNAPSHOT_BLOB_ORIGIN=<test origin> SNAPSHOT_TEST_LOOPBACK_FILE=<loopback url file> \
  NODE_OPTIONS=--require=<worktree>/e2e/live-snapshot-preload.cjs node node_modules/next/dist/bin/next start --port <free>
curl <loopback web>/                                               # 200
curl <loopback web>/jobs/7820-sr-product-designer                  # 200, "Peloton · Poland"

# GAP a: pointer back first, code still loc1
DATABASE_URL=<local loc2r> npm run --silent rollout -- rollback --to "rules-role-1+fields-1" --expected-active "rules-role-1+fields-2"
# local-only prep: make Stripe board 56 the only due board; simulate an edited row 2007
DATABASE_URL=<local loc2r> RUN_ID=loc2r-gap-a2 SHARD_INDEX=0 SHARD_COUNT=1 npm run --silent ingest

# reset local copy: restore posting 2007 hash, re-activate fields-2, make Stripe due, simulate edit again
DATABASE_URL=<local loc2r> ALLOW_STAGING_ACTIVATION=1 npm run --silent rollout -- activate --staging-waiver "LOC2R local rehearsal gap-b"

# GAP b: code back first, pointer still fields-2 (run in main-tree worktree)
DATABASE_URL=<local loc2r> RUN_ID=loc2r-gap-b SHARD_INDEX=0 SHARD_COUNT=1 npm run --silent ingest

# main-tree web (in the main-tree worktree; built there, live mode on the same loopback pointer G_B)
npm run build
SNAPSHOT_SOURCE=live SNAPSHOT_BLOB_ORIGIN=<test origin> SNAPSHOT_TEST_LOOPBACK_FILE=<loopback url file> \
  NODE_OPTIONS=--require=<worktree>/e2e/live-snapshot-preload.cjs node node_modules/next/dist/bin/next start --port <free>
curl <loopback web>/                                               # 200, unavailable state
curl <loopback web>/jobs/7820-sr-product-designer                  # 200, Role unavailable
curl <loopback web>/jobs/2007-product-designer-design-ai           # 200, Role unavailable

# END STATE C
DATABASE_URL=<local loc2r> npm run --silent rollout -- rollback --to "rules-role-1+fields-1" --expected-active "rules-role-1+fields-2"
DATABASE_URL=<local loc2r> LOC2R_LABEL=G_C node --import tsx private/qa/loc2r/main-tree/_loc2r_publish.mjs
curl <loopback web>/                                               # 200, 175 rows, no Peloton/Poland
```

`rollout status` before B: active `rules-role-1+fields-1`, candidate `rules-role-1+fields-2`, waiver yes, liveKind bootstrap, fieldPolicy `{}`.

## Timings and counts

| step | wall time | result |
|---|---:|---|
| A: preview + publish G_A (main-tree) | **1.22 s** | preview counts 175 / 17; publisher outcome `served`, g=1, `planned {core:1,packs:1,deletes:0,total:2}`, blob puts 2, pointer g=1 |
| B: `rollout sweep` | **9.01 s** | seen 14543, classified 192, pending 188, negative 14163, unchanged 0, vanished 0, skippedLocked 0, completed true, uncoveredAfter 0, retries 0 |
| B: `rollout validate` | **0.50 s** | coverage openPostings 14507 / covered 14507 / missing 0 / duplicates 0; classes 192/188/14127; visible baseline 192 = candidate 192; comparisonSet 13256; delta 0; deltaRule within-limit; pendingShare 0.012959261046391397 |
| B: `rollout activate` | **0.49 s** | version `rules-role-1+fields-2`, previous `rules-role-1+fields-1`, waiver yes, visible 192/192, deltaPct 0; stderr note used `fields-1` as expected-active |
| B: preview + publish G_B (loc1) | **1.12 s** | preview counts 190 / 2 / countryOnly 12; `served`, g=2, `planned {core:1,packs:0,deletes:0,total:1}`, pointer g=2 |
| B: loc1 web `npm run build` (clean worktree) | **24.37 s** | Turbopack, no `.env.local` in project dir |
| gap a: `rollout rollback` to fields-1 | **0.53 s** | active fields-1, coverage 14507/14507, visible 192/192 |
| gap a: first Stripe ingest (baseline, unchanged index) | **2.34 s** | claimed 1, healthy 1, updated 720, requests 1, robots 1, bytes 449510, activeUnmapped true, swept 0, written 0; posting stays visible (presence only) |
| gap a: Stripe ingest with edited posting 2007 (loc1 code) | **2.03 s** | claimed 1, healthy 1, updated 720, requests 2 (index + 1 detail), robots 0, bytes 455961, activeUnmapped true, swept 0, written 0; posting 2007 rewritten to current hash then **invisible**, view rows 191 |
| reset: activate fields-2 again + restore copy | **0.44 s** | active fields-2; visible 192/192 |
| gap b: Stripe ingest with edited posting 2007 (main-tree code) | **2.13 s** | claimed 1, healthy 1, updated 720, requests 2 (index + 1 detail), robots 0, bytes 455961, activeUnmapped true, swept 0, written 0; posting 2007 rewritten to current hash then **invisible**, view rows 191 |
| main-tree web `npm run build` (clean worktree) | **20.21 s** | Turbopack, no `.env.local` in project dir |
| C: `rollout rollback` to fields-1 | **0.62 s** (time real 0.60) | active fields-1, coverage 14507/14507, visible 192/192 |
| C: preview + publish G_C (main-tree) | **0.80 s** (time real 0.78) | preview 175 / 17; `served`, g=3, `planned {core:1,packs:0,deletes:0,total:1}`, pointer g=3 |
| C: total from start of rollback command to curl showing old numbers | **1.41 s** (measured to publish completion; immediate curl) | rollback 0.62 s + publish 0.80 s = 1.42 s wall (1.41 s measured between timestamps); the first curl after publish returned the 175-role page with no Peloton; excluding both `npm run build` runs (24.37 s + 20.21 s local, 44.58 s total if both counted) |

### Published generation counts

| generation | tree | active label | g | `postings` | `heldOut.noLocation` | `mapped.countryOnly` |
|---|---|---|---:|---:|---:|---:|
| G_A | main-tree (pre-change) | `rules-role-1+fields-1` | 1 | **175** | **17** | field does not exist (old builder/report) |
| G_B | loc1 | `rules-role-1+fields-2` | 2 | **190** | **2** | **12** |
| G_C | main-tree (pre-change) | `rules-role-1+fields-1` | 3 | **175** | **17** | field does not exist (old builder/report) |

Counts were read from the real builder report at publish time and confirmed against the published `results.json` (`G_B` rows 190, 12 with non-empty `place_countries`, field present; `G_A`/`G_C` rows 175, field absent). `G_B` is exactly LOC2V's AFTER state: 192 visible rows, 190 published, 2 held (`noLocation`: Discord and Proton), 12 country-only.

## Step 2: loc1 web on G_B (curl check)

Loc1 production server built from `loc1` (`b7a4b1d`) in live mode against loopback pointer G_B. Observed:

```
/ -> 200; "Peloton · Poland" in job detail; "Location: Poland" in the list; "Peloton" row present
/jobs/7820-sr-product-designer -> 200; place line "Peloton · Poland"; Work mode "Not stated"
```

So a Poland role reads `Poland` on the loc1 web.

## Step 3: the gap, both orders (same board, same edited posting)

The local copy's Stripe board (id 56) was made the only due board (all other 102 boards `next_due_at` +10 years). Posting 2007 (`Product Designer, Design AI`, country-only `["CA","US"]`, visible in `visible_postings`) was given locally an older-looking stored hash and revision and its classification rows carried that old hash, then the real ingest was run. In both orders the postings commit accepted the detail, rewrote posting 2007 to the current feed hash/revision, and the classification phase wrote nothing because the running code has no mapper for the active label:

| order | active label | code tree | ingest summary (key fields) | posting 2007 after ingest |
|---|---|---|---|---:|
| a. pointer back first | `rules-role-1+fields-1` | loc1 (`fields-2` mapper) | `activeUnmapped: true`, `swept: 0`, `written: 0`, `uncoveredAfter: 0`, `lifecycle.updated: 720`, `requests: 2`, `bytes: 455961`, `outcomes: {healthy: 1}` | **invisible** (`visible_postings` 0; view rows 191; classification rows keep old hash) |
| b. code back first | `rules-role-1+fields-2` | main-tree (`fields-1` mapper) | `activeUnmapped: true`, `swept: 0`, `written: 0`, `uncoveredAfter: 0`, `lifecycle.updated: 720`, `requests: 2`, `bytes: 455961`, `outcomes: {healthy: 1}` | **invisible** (`visible_postings` 0; view rows 191; classification rows keep old hash) |

Full ingest summary lines (exact stdout):

```
# gap a (loc2r-gap-a2, loc1 tree)
{"runId":"loc2r-gap-a2","shard":{"index":0,"count":1},"startedAt":"2026-12-30T14:59:28.539Z","finishedAt":"2026-12-30T14:59:29.703Z","budgetUsedMs":1164,"claimed":1,"committed":1,"alreadyApplied":0,"staleLease":0,"skipped":[],"dropped":[],"failed":[],"outcomes":{"healthy":1},"convergence":{"converging":{"boards":0,"added":0},"stalled":[],"neverFits":[]},"lifecycle":{"inserted":0,"updated":720,"opened":0,"missing":0,"closed":0,"reopened":0},"reopened":{"total":0,"logged":0,"truncated":false,"events":[]},"classification":{"swept":0,"written":0,"uncoveredAfter":0,"skippedLocked":0,"failed":0,"busy":0,"activeUnmapped":true,"drainedBoards":0},"sweepBusy":[],"sweepIncomplete":[],"sweepFailed":[],"candidatesSkipped":[],"phaseIssues":[],"phasesDeferred":[],"clusters":{"recomputed":26,"deferred":0,"failed":0,"drained":25},"requests":2,"robotsRequests":0,"bytes":455961,"rateLimited":0,"robotsBlocked":0,"parked":[],"parkedBoards":[],"fleetHeld":{"total":0,"sources":{}},"leasesUnreleased":[],"versions":{"active":"rules-role-1+fields-1","candidates":[]},"waves":[{"claimed":1,"estimatedMs":7000,"actualMs":695}],"carryOver":{"due":0,"overdue8h":0}}

# gap b (loc2r-gap-b, main-tree)
{"runId":"loc2r-gap-b","shard":{"index":0,"count":1},"startedAt":"2026-12-30T14:59:42.291Z","finishedAt":"2026-12-30T14:59:43.425Z","budgetUsedMs":1134,"claimed":1,"committed":1,"alreadyApplied":0,"staleLease":0,"skipped":[],"dropped":[],"failed":[],"outcomes":{"healthy":1},"convergence":{"converging":{"boards":0,"added":0},"stalled":[],"neverFits":[]},"lifecycle":{"inserted":0,"updated":720,"opened":0,"missing":0,"closed":0,"reopened":0},"reopened":{"total":0,"logged":0,"truncated":false,"events":[]},"classification":{"swept":0,"written":0,"uncoveredAfter":0,"skippedLocked":0,"failed":0,"busy":0,"activeUnmapped":true,"drainedBoards":0},"sweepBusy":[],"sweepIncomplete":[],"sweepFailed":[],"candidatesSkipped":[],"phaseIssues":[],"phasesDeferred":[],"clusters":{"recomputed":26,"deferred":0,"failed":0,"drained":25},"requests":2,"robotsRequests":0,"bytes":455961,"rateLimited":0,"robotsBlocked":0,"parked":[],"parkedBoards":[],"fleetHeld":{"total":0,"sources":{}},"leasesUnreleased":[],"versions":{"active":"rules-role-1+fields-2","candidates":[]},"waves":[{"claimed":1,"estimatedMs":7000,"actualMs":611}],"carryOver":{"due":0,"overdue8h":0}}
```

The first baseline run of gap a (`loc2r-gap-a`, no local edit) is not a gap measurement: Stripe's index revisions matched the copy, so the adapter sent 720 unchanged presence entries, `requests: 1`, `robotsRequests: 1`, `bytes: 449510`, and posting 2007 stayed visible; it is why the edit above was needed. Three polite ingest runs of the same Stripe board were made in total (baseline + one per gap order), each about 2 s; no other board was fetched.

**Which order is safer:** pointer (label) back first, then code revert, then publish G_C. The ingest gap itself measured identically in both orders (new/edited postings invisible, `activeUnmapped: true`, 0 swept, 0 written, 191 visible), and after both steps are complete the next ingest's detection drain under active `fields-1` repairs the gap automatically because the old code has the `fields-1` mapper. Pointer-first is safer for the web and the publish: once the label is back to `fields-1`, reverting/deploying the old tree immediately gives the old publisher a matching active mapper, so G_C can be published under `fields-1` without any extra wait or a second rollback step; in code-first order the old tree would run while the active label is still `fields-2` (old web + active fields-2 + G_B all mismatched) until the label rollback is done. Also while G_B is still the served snapshot, the old web rejects it regardless (step 4); keeping the label rollback first makes the window between "old code live" and "G_C served" as short as one fast publish (0.80 s local), with no label step left in it.

## Step 4: the main-tree (old) web on new data G_B

Main-tree production server built from `main` (`192220e`), started in live mode against loopback pointer G_B (`place_countries` present in the core/details):

| request | HTTP status | rendered roles | exact visible state |
|---|---:|---:|---|
| `/` | **200** | **0** (`data-role-row` 0, `data-job-location` 0, facets total 0, `initialView.status="unavailable"`, rows `[]`) | `Design roles` page shell; **"Roles can't be confirmed right now"**; **"Data delayed, last update Dec 30, 14:54 UTC"** (the G_B cut at) |
| `/jobs/7820-sr-product-designer` | **200** | no detail | title `Role unavailable · ancora`, h1 `We can't confirm this role is still open`, `data-job-state="unavailable"` |
| `/jobs/2007-product-designer-design-ai` | **200** | no detail | title `Role unavailable · ancora`, h1 `We can't confirm this role is still open`, `data-job-state="unavailable"` |

The server log had no errors; the failure is fail-closed in the old reader: the strict core schema rejects `place_countries`, so the whole generation is unavailable and no roles render. This is the exact "what does the old web show when it meets the new data" answer: HTTP 200 with the unavailable/empty state everywhere, not a 500.

## Step 5: rollback end state G_C and measured duration

After restoring posting 2007's classification rows and rolling the label back to `fields-1` (0.62 s), publishing G_C with the pre-change main-tree publisher took 0.80 s (`served`, g=3). The already-running main-tree web then served G_C on the first curl after publish:

- `/` -> HTTP **200**, **175** roles (`data-job-location` 175), `Roles can't be confirmed right now` absent, **no Peloton**, **no location exactly `Poland`** (0 rows); role count and facets show 175 Roles.
- Counts returned to STATE A: `postings` 175, `heldOut.noLocation` 17, view rows 192, `countryOnly` field absent (pre-change builder). No `Poland` row.

**Total measured time from the start of the rollback command to curl showing the old numbers: 1.41 s** (label rollback 0.62 s wall + publish G_C 0.80 s wall = 1.42 s; the first curl request after publish returned the 175-role page immediately, with the polling-loop caveat in the notes above), **excluding the Vercel build**. For the oversight's Vercel estimate the two local production builds were: loc1 tree **24.37 s**, pre-change main tree **20.21 s** (Turbopack, clean worktrees; 44.58 s sum if both are counted). Recommended rollback order for the runbook: (1) `rollout rollback` label to `fields-1`; (2) revert/push the code merge and let the old web build/deploy; (3) publish G_C with the old tree; (4) verify `/` shows 175 roles/no Peloton and `/jobs/<id>` loads. Until step 3's publish flips the pointer to G_C, an old web that is serving G_B shows the unavailable state of step 4; in production the publisher's revalidate also clears the 30 s pointer memo.

## Cleanup

- Stopped the loc1 web server PID 55064, main-tree web server PID 56674 and loopback server PID 51928 (all verified gone), dropped `loc2r`, and stopped local Postgres with `node scripts/pg-local.mjs stop` (`Postgres stopped (PID 49965)`, verified gone).
- Deleted `private/qa/loc2r/dump.sql`, the restore SQL/scratch files, `pubstate`, `pubwork`, the temporary snapshot output and captured HTML/log files. The temporary helper scripts (`loopback-server.mjs`, `publish-loc1.mjs`) remain under the git-ignored `private/qa/loc2r/` as LOC2V did. Removed both worktrees (and their temporary `node_modules` clones/symlinks) with `git worktree remove --force`.
- No application code changed, nothing committed, nothing pushed.
