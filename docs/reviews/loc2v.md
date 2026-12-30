# Row LOC2V: country-only roles end to end on a local copy, with screenshots (2026-12-30)

Pipeline builder report on branch `loc1` at `5b7cf2d` (includes LOC2a and LOC2b). No application code was changed, nothing was committed or pushed. The real database was read **once**, by a single `pg_dump`; every write went to a local `loc2v` database on the repo's local Postgres. The dump, the local database, the temporary snapshot directories and the publisher state directories were deleted, and all processes this row started were stopped by their recorded PIDs.

## Local copy and guards

- Every command of the row ran without production credentials or a Vercel token: `env -i PATH=... HOME=... LC_ALL=C` plus only the minimum variables needed (`DATABASE_URL` pointing at the local copy, and the listed `SNAPSHOT_*` / `NODE_OPTIONS` variables for the web server). `LC_ALL=C` was added because Postgres 17 refuses to start under a fully stripped environment without a locale. Only the single `pg_dump` command read `.env.local`, inside its own subshell, and it received the URL as an argument; no URL or secret was printed or written to a file.
- Local Postgres: `node scripts/pg-local.mjs start` (PID 39954), fresh database `loc2v`, all migrations `0000` to `0016` applied with `db/migrate.ts up --url <local>`.
- Dump: `pg_dump` 18.7 (`--data-only --no-owner --no-privileges`), selected tables only, written to `private/qa/loc2v/restore.sql` (git-ignored, mode 0600), using the real `DATABASE_URL_UNPOOLED` read inside the subshell from `.env.local`.
- Restored tables and row counts after restore (copy):

| table | rows |
|---|---:|
| companies | 103 |
| boards | 103 |
| postings | 14,698 |
| classifications | 382 |
| classification_negatives | 14,316 |
| role_taxonomy | 8 |
| active_policy_version | 1 (`rules-role-1+fields-1`) |
| policy_activations | 1 |
| visibility_settings | 1 |
| ats_terms | 11 |
| geo_cities | 34,306 |

- Skipped tables (same policy as LOC1V): `fetches`, `host_permits`, `scheduled_polls`, `counters`, `drained_batches`, `recheck_requests`, `suggestions`, `attempts`, `model_spend`, `reservations`, `robots_cache`, `gold_excerpts`, `blob_ops`, `snapshot_blob_refs`, `snapshot_blobs`, `snapshot_details`, `snapshot_generations`, `snapshot_sidecars`, `snapshot_pointer`, `migration_extensions`. They are queues, logs, private excerpts, spend or Blob/snapshot state not needed for the rollout or the local build; the fresh local schema created the snapshot/publication tables empty. The selected tables hold only public job, company, board, taxonomy, policy and city reference data; no visitor or user data was present and nothing else was read.
- Restore note: the local copy truncated the selected tables with `session_replication_role = replica` (disabling FK checks/triggers during the load) and restored with `CASCADE` for the truncation. The dump's `setval` calls restored the sequences (`postings_id_seq`, etc.). The dump file and its combined restore wrapper were deleted at cleanup.

## Step 1: rollout on the copy and BEFORE / AFTER snapshots

Commands on the copy (URLs omitted; `DATABASE_URL` is the local `loc2v` database):

```
npm run --silent rollout -- status
SNAPSHOT_DIR=/tmp/loc2v-snap-before npm run --silent snapshot
npm run --silent rollout -- sweep
npm run --silent rollout -- validate
ALLOW_STAGING_ACTIVATION=1 npm run --silent rollout -- activate --staging-waiver "LOC2V local rehearsal"
SNAPSHOT_DIR=/tmp/loc2v-snap-after npm run --silent snapshot
npm run --silent rollout -- status
```

| step | wall time | result (counts) |
|---|---:|---|
| `rollout status` (before) | not timed | active `rules-role-1+fields-1`, candidate `rules-role-1+fields-2`, waiver `yes`, liveKind `bootstrap`, fieldPolicy `{}` |
| snapshot BEFORE (`g1`) | 1.71 s | `viewRows: 192`, `postings: 188`, `heldOut.noLocation: 4`, `mapped.countryOnly: 13` |
| `rollout sweep` | 7.99 s | `version: rules-role-1+fields-2`, `seen: 14543`, `classified: 192`, `pending: 188`, `negative: 14163`, `unchanged: 0`, `vanished: 0`, `skippedLocked: 0`, `completed: true`, `uncoveredAfter: 0` |
| `rollout validate` | 0.46 s | `coverage: {openPostings: 14507, covered: 14507, missing: 0, duplicates: 0}`, `classes: {classified: 192, pending: 188, negative: 14127}`, `visible: {baseline: 192, candidate: 192}`, `comparisonSet: 13256`, `delta: 0`, `deltaRule: within-limit`, `pendingShare: 0.012959` |
| `rollout activate` | 0.51 s | `version: rules-role-1+fields-2`, `previous: rules-role-1+fields-1`, `waiver: yes`, `publicLaunch: public launch blocked until real evidence (D11b, L4)`, `visible: {baseline: 192, candidate: 192}`, `deltaPct: 0` |
| snapshot AFTER (`g2`) | 2.60 s | `viewRows: 192`, `postings: 190`, `heldOut.noLocation: 2`, `mapped.countryOnly: 12` |
| `rollout status` (after) | not timed | active `rules-role-1+fields-2`, candidate same, waiver `yes`, liveKind `activate` |

`activate` printed the same non-fatal stderr note as LOC1V: `rollout activate: the active version was rules-role-1+fields-1; it was used as --expected-active`.

### BEFORE / AFTER numbers and the expectation

| metric | real BEFORE on this tree (active `fields-1`) | real AFTER | brief expectation | difference explained |
|---|---:|---:|---:|---|
| `postings` | 188 | **190** | — | +2 after activation |
| `heldOut.noLocation` | **4** | **2** | 17 → 6 or fewer | See below: on this branch BEFORE is already 4 because LOC2a's mapping is present; the final 2 is ≤ 6 and is also the drop from LOC1V's pre-LOC2 17 to 2. |
| `mapped.countryOnly` | **13** | **12** | 12 | Exact after activation; BEFORE is 13 for the reason below. |
| `heldOut.noApplyUrl / receiptAhead / schema / taxonomy` | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 | — | unchanged |

Why BEFORE differs from the brief's 17: the tree already contains LOC2a, so the BEFORE snapshot (active classification rows `rules-role-1+fields-1`, old rules, new mapping) already publishes country-only rows. Under `fields-1` it finds 13 country-only rows: the 11 from `nolocation-16.md` (Peloton + 10 Stripe) plus **Flo Health (PL)** plus **HackerRank (IN)** — HackerRank had no city id under `fields-1` and a country `IN`, so the new mapping reads it as country-only India before the sweep. The remaining `noLocation` 4 are Betterment, SoFi, Discord and Proton. After `sweep`/`validate`/`activate` to `rules-role-1+fields-2`:

- **Betterment, HackerRank and SoFi** publish with cities (HackerRank becomes a Bengaluru hybrid city role, no longer counted in `countryOnly`);
- **Flo Health — Senior UI Designer — Poland** becomes publishable as country-only (`place_countries: ["PL"]`), the extra role in the brief's "11 + Flo Health";
- **Stripe's 6 `US / Canada` rows** become `["CA","US"]` and read **Canada, United States** instead of `Canada` (their `fields-1` classification had only `CA`);
- **Discord** and **Proton** stay held as `noLocation` (final 2).

So the AFTER result matches the brief exactly: `heldOut.noLocation` is 2 (6 or fewer), `mapped.countryOnly` is 12, and the 190 published rows are the 192 visible rows less only Discord and Proton. Compared with LOC1V's pre-LOC2 BEFORE of 17 `noLocation`, the final drop is 17 → 2.

## Step 2: real ingest of the Stripe board into the copy

Command (local `DATABASE_URL`, local copy only):

```
RUN_ID=loc2v-stripe-ingest SHARD_INDEX=0 SHARD_COUNT=1 npm run --silent ingest
```

- Made only the Stripe board due on the **copy** before running, by SQL on the local database only: board id 56 (`greenhouse`, slug `stripe`, host `boards-api.greenhouse.io`, tier `active`) set `next_due_at = now() - 1 minute`, lease columns cleared; the other 102 local boards set `next_due_at = now() + 10 years` so the shard could claim only Stripe. This is data in the local copy, no application code edited, and nothing touched the real database.
- Wall time about 2 s. Summary: `claimed: 1`, `committed: 1`, `outcomes: {healthy: 1}`, `requests: 1`, `robotsRequests: 1`, `bytes: 449510`, `lifecycle: {inserted: 0, updated: 720, opened: 0, missing: 0, closed: 0, reopened: 0}`, `classification: {swept: 0, written: 0, uncoveredAfter: 0}`, `clusters: {recomputed: 25, deferred: 0, failed: 0, drained: 25}`, `versions: {active: "rules-role-1+fields-2", candidates: []}`, `failed: []`, `phaseIssues: []`.
- Only one board request (`GET` Stripe index; plus one robots.txt request) was made; no detail requests were needed because the stored revisions matched the index, so it was polite and fast. No posting was inserted, closed or re-classified.
- **No application code change was needed**; the unmodified `npm run ingest` worked against the local copy.

## Step 3: publishing the copy to a local live snapshot

Shortest honest path found, with **no application code change**: a script under `private/qa/loc2v/` (`publish-local.ts`) calls the real `publishGeneration` (real builder, real `planPublication` packer, real `createLedger` / `createFileStore`, real `compositeStore`) with real- shaped Blob/Pointer/Revalidate ports that talk only to a local HTTP server on `127.0.0.1` (`private/qa/loc2v/loopback-server.mjs`), and passes `urlOf = "https://blob.ancora.test/<path>"` so the pointer's URLs use the same `SNAPSHOT_BLOB_ORIGIN` the reader's test preload expects. The loopback server stores uploaded files by their publication path, serves them on `GET /s/v1/...`, serves `GET /pointer` with the current pointer JSON, and serves the in-memory pointer state (`hget`/`get`/`set`/CAS matching the `snapshot:current` compare-and-set). Revalidation was one local `POST /__revalidate` to the same loopback server (not the app's real route).

Guard check printed by the publisher script before any request: `publisher destination check: host 127.0.0.1 is exactly 127.0.0.1 (loopback only) OK`. The script exits before doing anything if the loopback URL's host is not exactly `127.0.0.1`.

Command and result:

```
node private/qa/loc2v/loopback-server.mjs private/qa/loc2v/pubstate private/qa/loc2v/loopback.url
DATABASE_URL=<local> node --import tsx private/qa/loc2v/publish-local.ts
```

- Wall time about 1 s; `outcome: "served"`, `exit_code: 0`, `g: 3`, `cut_at: 2026-12-30T14:40:52.751Z`, `planned: {core: 1, packs: 1, deletes: 0, total: 2}`, `blob_calls: {put: 2, del: 0, list: 0}`, `uploaded: {created: 2, existed: 0}`, `cas_path: "eval"`, `revalidated: true`, `reported: {attempt: true, health: true}`, `retention: audit ok`. The core file hash was `1c1f8bf7be5eb28863ad7c8ba081b9351b1b8f9efb1c4dd9cc69cc798b9c4f3e` and the pack was written first, then the core.
- The served core (`g3`) holds **190 result rows** and **12 country-only rows**, matching the AFTER snapshot; `snapshot_generations` has row `g=3, state=served`. The pointer served at `/pointer` points at that core under `https://blob.ancora.test/` (URL used only as pointer content; every actual request from the publisher and from the Next server's preload went to `127.0.0.1`).
- **The publish-to-web path worked unmodified**: no application code was edited, and the real packer/publisher/ledger code ran against local ports.

## Step 4 and 5: production web server in live mode + browser assertions

Built once with `npm run build` (4 s) and started the production server with the exact live-mode environment of the brief (no production credentials passed):

```
SNAPSHOT_SOURCE=live
SNAPSHOT_BLOB_ORIGIN=https://blob.ancora.test
SNAPSHOT_TEST_LOOPBACK_FILE=<repo>/private/qa/loc2v/loopback.url
NODE_OPTIONS=--require=<repo>/e2e/live-snapshot-preload.cjs
node node_modules/next/dist/bin/next start --port <free port>
```

The browser check ran one headless Chromium in dark theme through `scripts/with-browser-slot.sh node private/qa/loc2v/browser-check.mjs` (1 browser, no worker fan-out, slot taken and released by the wrapper). The list checks used the real URL filter state `/?modes=none&levels=Senior%2CNot+stated&countries=PL%2CCA&q=product+designer` (10 rows, including all three comparison roles: Peloton Poland, Stripe Canada/United States, Asana Vancouver). Filter-country and filter-region checks drove the real UI menus at 1440, then took 390 captures of the resulting URLs.

### Assertion list with observed text (39/39 passed)

```
PASS | list-1440: server response | observed: status=200
PASS | list-1440: poland place text | observed: Peloton "Sr. Product Designer" location="Poland" mode="Work mode not stated"
PASS | list-1440: canadaUs place text | observed: Stripe "Product Designer, Design AI" location="Canada, United States" mode="Work mode not stated"
PASS | list-1440: city place text | observed: Asana "Senior Product Designer, Platform (Integrations & Permissions)" location="Vancouver" mode="Work mode not stated"
PASS | list-390: server response | observed: status=200
PASS | list-390: poland place text | observed: Peloton "Sr. Product Designer" location="Poland" mode="Work mode not stated"
PASS | list-390: canadaUs place text | observed: Stripe "Product Designer, Design AI" location="Canada, United States" mode="Work mode not stated"
PASS | list-390: city place text | observed: Asana "Senior Product Designer, Platform (Integrations & Permissions)" location="Vancouver" mode="Work mode not stated"
PASS | detail-poland-peek-1440: place line | observed: [data-fsub]="Peloton · Poland"
PASS | detail-poland-peek-1440: work mode | observed: Work mode="Not stated"
PASS | detail-poland-direct-390: response and title | observed: status=200 h1="Sr. Product Designer" path=/jobs/7820-sr-product-designer
PASS | detail-poland-direct-390: place line | observed: [data-fsub]="Peloton · Poland"
PASS | detail-poland-direct-390: work mode | observed: Work mode="Not stated"
PASS | detail-poland-direct-1440: response and title | observed: status=200 h1="Sr. Product Designer" path=/jobs/7820-sr-product-designer
PASS | detail-poland-direct-1440: place line | observed: [data-fsub]="Peloton · Poland"
PASS | detail-poland-direct-1440: work mode | observed: Work mode="Not stated"
PASS | detail-canadaUs-peek-1440: place line | observed: [data-fsub]="Stripe · Canada, United States"
PASS | detail-canadaUs-peek-1440: work mode | observed: Work mode="Not stated"
PASS | detail-canadaUs-direct-390: response and title | observed: status=200 h1="Product Designer, Design AI" path=/jobs/2007-product-designer-design-ai
PASS | detail-canadaUs-direct-390: place line | observed: [data-fsub]="Stripe · Canada, United States"
PASS | detail-canadaUs-direct-390: work mode | observed: Work mode="Not stated"
PASS | detail-canadaUs-direct-1440: response and title | observed: status=200 h1="Product Designer, Design AI" path=/jobs/2007-product-designer-design-ai
PASS | detail-canadaUs-direct-1440: place line | observed: [data-fsub]="Stripe · Canada, United States"
PASS | detail-canadaUs-direct-1440: work mode | observed: Work mode="Not stated"
PASS | detail-city-peek-1440: place line | observed: [data-fsub]="Asana · Vancouver"
PASS | detail-city-peek-1440: work mode | observed: Work mode="Not stated"
PASS | detail-city-direct-390: response and title | observed: status=200 h1="Senior Product Designer, Platform (Integrations & Permissions)" path=/jobs/4500-senior-product-designer-platform-integrations-permissions
PASS | detail-city-direct-390: place line | observed: [data-fsub]="Asana · Vancouver"
PASS | detail-city-direct-390: work mode | observed: Work mode="Not stated"
PASS | detail-city-direct-1440: response and title | observed: status=200 h1="Senior Product Designer, Platform (Integrations & Permissions)" path=/jobs/4500-senior-product-designer-platform-integrations-permissions
PASS | detail-city-direct-1440: place line | observed: [data-fsub]="Asana · Vancouver"
PASS | detail-city-direct-1440: work mode | observed: Work mode="Not stated"
PASS | filter-country: facet count for Poland read | observed: aria-label="Poland, 6" facetCount=6
PASS | filter-country: facet count matches list count | observed: facet=6 listRows=6
PASS | filter-country: Poland lists the Peloton Poland role | observed: Peloton location="Poland"
PASS | filter-region Europe: includes the Peloton Poland role | observed: aria-label="All of Europe, 25" facet=25 rows=25 Peloton location="Poland"
PASS | filter-region North America: includes the Stripe Canada, United States role | observed: aria-label="All of North America, 144" facet=144 rows=144 Stripe location="Canada, United States"
PASS | out-poland: /out/7820 redirect | observed: status=302 location=matches detail apply_url cache-control=no-store set-cookie=none
PASS | out-canadaUs: /out/2007 redirect | observed: status=302 location=matches detail apply_url cache-control=no-store set-cookie=none
SUMMARY assertions=39 passed=39 failed=0
```

`/out/<id>` was requested with redirects disabled (`maxRedirects: 0`) and its `Location` was compared byte-for-byte with the posting's `apply_url` in the published detail blob (not followed, not printed). No assertion failed; screenshots were taken in every section.

### Screenshots (`private/shots/loc2v/`)

- List: `list-1440.png`, `list-390.png` (whole `[data-roles-list]` region including all three target rows), plus viewport captures `list-viewport-1440.png`, `list-viewport-390.png`.
- Detail (peek at 1440, direct URL at 1440 and full page at 390):
  - Poland (Peloton 7820): `detail-poland-peek-1440.png`, `detail-poland-direct-1440.png`, `detail-poland-page-390.png`
  - Canada, United States (Stripe 2007): `detail-canadaUs-peek-1440.png`, `detail-canadaUs-direct-1440.png`, `detail-canadaUs-page-390.png`
  - City comparison (Asana 4500, Vancouver): `detail-city-peek-1440.png`, `detail-city-direct-1440.png`, `detail-city-page-390.png`
- Filters:
  - Country Poland: `filter-country-open-1440.png` (menu open with Poland checkbox and facet count), `filter-country-1440.png`, `filter-country-390.png`
  - Region Europe / North America: `filter-region-europe-1440.png`, `filter-region-europe-390.png`, `filter-region-north-america-1440.png`, `filter-region-north-america-390.png`

## Unexpected / notes

- The main "difference from expectation" is the BEFORE snapshot numbers on this branch (188 published, `noLocation` 4, `countryOnly` 13 instead of 17/0), explained above: the tree already includes LOC2a's mapping, so the LOC2 code publishes the 11 country-only roles, Flo Health and HackerRank (as country-only India under `fields-1`) before the `fields-2` rule fix moves HackerRank to Bengaluru. After activation the counts match the brief exactly: 190 published, 2 `noLocation` (Discord, Proton), 12 `countryOnly` (11 + Flo Health).
- The country filter facet "Poland" read 6 and matched the 6-row list at the default visitor region (Europe); the list URL with broad filters (`countries=PL,CA` etc.) showed all 10 comparison rows at both widths.
- `next build` type-checks files under `private/qa/` because `tsconfig.json` includes `**/*.ts`; the first build stopped on a type error in the new private publisher script (not application code), which was fixed before the successful build. The browser script is `.mjs` so it is not part of the Next build type-check.
- No other unexpected behaviour: the real ingest, the real publisher and the live reader served the copy end to end without modifying application code.

## Cleanup

- Web production server stopped by its captured PID (42850, `next-server`); loopback server stopped by its captured PID (42510). Both verified gone.
- Local `loc2v` database dropped, then local Postgres stopped with `node scripts/pg-local.mjs stop` (recorded PID 39954, `Postgres stopped (PID 39954)`); the unrelated Postgres process already running on the Mac was left untouched.
- Dump (`private/qa/loc2v/restore.sql`), restore wrapper, publisher state/work directories (`pubstate`, `pubwork`), and temporary snapshot directories `/tmp/loc2v-snap-before`, `/tmp/loc2v-snap-after` were deleted. The scripts `loopback-server.mjs`, `publish-local.ts`, `browser-check.mjs` and `browser.log` remain under the git-ignored `private/qa/loc2v/`.
- No application code changed, no commit, no push.
