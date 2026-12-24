# db/ — Postgres schema, migrations and local database (row D1a)

The pipeline's database (architecture §3). **Local only until L1**: nothing here talks to Neon or any network database. Every entry point (`db/connection.ts`, `db/migrate.ts`, `scripts/test-db.mjs`, `scripts/pg-local.mjs url`) runs `scripts/local-url-guard.mjs`, which judges the host the driver will really use (the URL is parsed with `pg-connection-string`, pg's own parser): loopback or a socket inside `.pgdata/` only, and any `host`/`hostaddr` query parameter is refused. The scripts never read `.env*` files.

## Start, test, migrate

| Command | What it does |
|---|---|
| `npm run db:start` | Starts PostgreSQL 17 from `/opt/homebrew/opt/postgresql@17/bin` (keg-only; `brew install postgresql@17`) under `nice -n 10`, on a free port bound to `127.0.0.1`. First use runs `initdb` in `.pgdata/` (git-ignored). Prints the URL. Writes the PID to `.pgdata/pid`. |
| `npm run db:url` | Prints the URL of the running server. |
| `npm run db:stop` | Stops only the PID in `.pgdata/pid` (and only if it is that data directory's postmaster and the process start time recorded next to it still matches). Never by name. |
| `npm run db:migrate` | Applies every pending migration to the local server. `-- <id>` stops at a migration (it must be later than the current state); `-- --url postgres://…@127.0.0.1/…` picks another local database (a `--url` without a value is an error). |
| `npm run db:rollback` | Rolls back one migration. `-- zero` rolls back everything, `-- <id>` back to that migration (kept; it must be earlier than the current state). A target in the wrong direction (`up zero`, `down <pending id>`) is refused before any SQL runs. |
| `npm run db:seed` | Inserts reference data (taxonomy, `ats_terms`), missing rows only. Never part of a migration. |
| `npm run db:generate` | `drizzle-kit generate`: writes the next **up** migration from `db/schema/` into `db/migrations/`. Write the `.down.sql` yourself (see below). |
| `npm run test:db` | Starts the local server if it is not running, runs `db/**/*.db.test.ts` with Vitest (`--maxWorkers=2`, `nice -n 10`), and stops the server **only if this run started it** (by the PID and start time its own `start` returned, not the shared PID file), also on failure or Ctrl-C. If startup fails after the server launched, `start` stops that server before it exits non-zero. Each test file creates `jb_test_<uuid>` and drops it afterwards. |
| `npm test` | Does not need Postgres: `*.db.test.ts` is excluded. It still runs `db/inputHash.test.ts` and `db/migrate.test.ts`. |

## Layout

- `schema/*.ts`: the Drizzle schema, the source for `db:generate`. One file per area (`boards.ts` also holds `scheduled_polls`, `fetches`, `host_permits`).
- `migrations/NNNN_name.sql` + `NNNN_name.down.sql`: reviewable plain SQL. `0000_init.sql` is drizzle-kit output plus hand-written extensions (with a `migration_extensions` marker so the rollback drops only the extensions 0000 itself installed), triggers and the two single-row inserts; later migrations are generated, then edited into stages (backfill → add constraint `NOT VALID` → validate). `meta/` is drizzle-kit's snapshot, needed for the next `db:generate`.
- `migrate.ts`: our runner. drizzle-kit's migrator has no rollback, so each migration runs in one transaction with its row in `schema_migrations`. Files must be contiguous from `0000`, one `down` per `up`.
- "Current" classification is derived (0002): `classifications.version = active_policy_version.version`; activation and rollback are one UPDATE of the pointer row. There is no `is_current` column.
- `visible_postings` (0003) is hand-written SQL, declared `.existing()` in `schema/visibility.ts` so drizzle-kit never touches it; `visibility_settings` is a normal table there.
- `inputHash.ts`: `postings.input_hash` (C6, plus the department).
- `robots_cache` (migration 0004, `schema/robots.ts`): one row per host with its robots.txt body and 24 h expiry, read and written only by the robots gate (D3b).
- `postings.ats_revision` (migration 0005, D7a): the feed's own change stamp, verbatim, of the revision whose content is stored (NULL when the feed has none). Not part of `input_hash`. It is what lets an index-then-detail adapter report an unchanged posting as presence only (`UnchangedPosting`), so the commit keeps its stored description; `loadKnownPostings` (`pipeline/commit`) reads it.
- `postings.team_raw` (migration 0006, D8a, backlog 167): the feed's team text, verbatim (Lever `categories.team`; NULL when the feed has none, and the department is never copied into it). At most 500 characters (a CHECK). Part of `input_hash` from `INPUT_HASH_VERSION` 2 (`db/inputHash.ts`, right after `department_raw`), so a changed team reclassifies the posting. There is no deployed data: a row written before keeps its version 1 hash until its next full write.
- `postings.requisition_id`, `locations_raw`, `salary` (migration 0007, D9a; backlog 166, 201, 214): what clustering (C4) and the rules classifier read. The feed's requisition id (trimmed, NULL when absent), every listed location in feed order without exact repeats (`text[]`, `'{}'` when none; `/out/{id}?loc={n}` indexes into it), and the core's structured pay `{min, max, currency, period}` (`jsonb`, NULL when none). `locations_raw` and `salary` are part of `input_hash` from `INPUT_HASH_VERSION` 3 (D9a-1: `visible_postings` shows the classified pay, so a changed amount must hide the posting until it is reclassified; a row written before keeps its version 2 hash until its next full write); the requisition id is not. A difference in any of the three still triggers a content write. The migration also resets every `ats_revision` to NULL so that stored Greenhouse rows are fetched in full and fill the columns. The CHECKs state shapes only; the allowed salary periods stay the core's business.
- `classification_negatives` and `policy_activations` (migration 0009, `schema/classificationNegatives.ts` and `schema/policyActivations.ts`, D10c). The first is the marker a rules sweep writes for a posting the rules read as `out_of_scope` (which gets NO `classifications` row): one row per `(posting_id, version)` with the posting's `input_hash` it was computed from, so coverage ("every open posting has an answer for this version") is provable without a row that pretends to be a classification; a posting is in at most one of `classifications` and this table per version; `visible_postings` never reads it. The second is the APPEND-ONLY audit trail of `active_policy_version`: one row per switch (`bootstrap`, `activate`, `rollback`) written in the pointer's own statement, with the label switched to and from, the evidence as given and the numbers the decision read (coverage, deltaPct, comparison set size, baseline); a trigger refuses every UPDATE and DELETE, and a rollback target must have an earlier `bootstrap` or `activate` row (a label that was only staged was never live). Rollback of 0009 drops both tables and the trigger function; a sweep writes the markers again, the audit rows are lost (no deployed data).
- `pipeline/rollout/` (D10c) is the only writer of `active_policy_version` after the seed: `activateVersion`, `rollbackVersion` and `setFieldPolicy` each lock the single row (`FOR UPDATE`) and bump `activated_at` in the same UPDATE, so a reader that watches `activated_at` sees every change of the version AND of a field flag (compare it at microsecond precision: a JS `Date` keeps milliseconds). An activation or rollback takes `expectedActive` (the label the caller validated against: a pointer that moved gives `stale_baseline`), then `LOCK TABLE` of EVERY table the gate reads (`GATE_LOCK_TABLES`: the classification tables, `postings`, `boards`, `companies`, `ats_terms`, `role_taxonomy`, `visibility_settings`) `IN SHARE MODE` under a `lock_timeout` (`LOCK_TIMEOUT_MS`, a miss is `busy`), so no writer, an ingest board commit included, can change what the gate read before the pointer moves (it waits for the activation, about 0.3 s on 99,534 postings); the order is the pointer row, the classification tables, `postings`, then `boards` and the rest (NOT alphabetical: the ingest commit locks `boards` then `postings` then `boards`, and `postings` before `boards` keeps the two from crossing), and the sweep takes its two classification tables in that order before any row lock and never waits for a row lock (`FOR SHARE SKIP LOCKED`). `pipeline/rollout/candidateSql.ts` holds a parameterised copy of the `visible_postings` WHERE (migration 0003) that takes the version as a parameter; a DB test proves it returns exactly the view's rows at the active version and pins the view's definition, so a later migration that changes the view fails that test until the copy follows. `sweepVersion` holds a SESSION advisory lock for the whole sweep: it needs a dedicated, direct (non-pooled) connection, because a transaction-mode pooler (a Neon pooled endpoint) would hand each statement to another session and lose the lock.
- `seed.ts`: reference data. `testing/`: helpers used by the `*.db.test.ts` files.

## Adding a migration

1. Change `db/schema/*.ts`. 2. `npm run db:generate -- --name what_it_does`. 3. Edit the SQL into stages if it touches existing rows, and write `NNNN_name.down.sql`. 4. In `db/testing/populated.ts` add data for the schema **before** the new migration (`populate`) and checks for the migration itself (`verify`, or `'schema-only'`); `npm run test:db` fails until you do. 5. `npm run db:generate` must then report "No schema changes".

## The visibility rule: `visible_postings` (row D1b, migration 0003)

The ONE rule (principle 6): the snapshot builder (D14a) reads postings only through this view. A posting is visible only if **all** hold (a missing row anywhere means invisible):

1. `postings.lifecycle = 'open'`.
2. Its **current** classification (`classifications.version = active_policy_version.version`, C6) has `status = 'classified'` and `input_hash` equal to the posting's current `input_hash` (an edited posting is hidden until reclassified). At most one row per posting by the unique `(posting_id, version)`.
3. Its `(role_family, role)` is `enabled` in `role_taxonomy` (a family is switched on by data, J17).
4. `role_confidence >= visibility_settings.min_role_confidence` (0.8; a NULL confidence fails).
5. `boards.last_healthy_fetch_at > jb_as_of() - visibility_settings.board_max_age` (8 h, strictly younger).
6. The board is `tier = 'active'` and not `blocked_by_robots` (C2), and the company is not `blocked`. Why `active` and not just "not gone": every visible posting comes from an active board (architecture §4.1), and the tier machine promotes a board to active in the same run a possibly-in-scope title is seen, so a `candidate`, `watching`, `dormant` or `gone` board has nothing in scope to show.

**Thresholds, one place:** the single row of `visibility_settings` (`min_role_confidence`, `board_max_age`). `UPDATE` it and the view follows; no migration. `expires_at = verified_at + board_max_age`; the C1 zod schema still asserts 8 h, so changing it is a contract change too.

**Controlled clock (GB-12):** `jb_as_of()` is `coalesce(nullif(current_setting('jb.as_of', true), '')::timestamptz, now())`. Only the pipeline and test sessions set it (`SELECT set_config('jb.as_of', '2026-12-22T10:00:00Z', false)`, or `true` for one transaction). **Production sessions must not set `jb.as_of`**: without it the view uses the real transaction start time, which is also what C1's repeatable-read cut wants. The web never connects to Postgres.

**Columns** (what the C1 builder needs, nothing else; typed in `db/schema/visibility.ts`):

| Columns | Why |
|---|---|
| `posting_id`, `board_id`, `company_id`, `policy_version` | identity, receipts per board, company join, the version it was classified under (C6 fence) |
| `title`, `url`, `apply_url`, `department`, `ats_posted_at`, `first_seen_at`, `cluster_key`, `source` (= `boards.ats`) | result row and detail blob fields; `apply_url` is the click-out target (C1) and `cluster_key` feeds `card_id` (C4) |
| `company_name`, `company_logo_path` (NULL when `logo_blocked`), `company_industry` | result row (`company`, `logo`, `industry`); a blocked logo hides without hiding the role (R7) |
| `allow_summary` | `ats_terms.allow_summary`, false when the source has no row (J102) |
| `verified_at`, `expires_at` | the receipt (C1) |
| `role_family`, `role`, `track`, `seniority`, `employment_type`, `work_mode`, `remote_regions`, `remote_countries`, `countries`, `city_ids`, salary (4), `experience_min/max`, `languages`, `visa`, `relocation`, `tools`, `remote_hours`, `key_skills`, `reports_to`, `portfolio`, `interview_process`, `equity`, `apply_by`, `summary`, `focus_tags`, `field_meta` | the classified fields the results and detail blobs carry (J37, J39, J49); `field_meta` carries per-field source and confidence (AC-Q4, `summary_confident`) |

**Left out on purpose:** `desc_excerpt`, `desc_hash`, `input_hash`, `external_id`, the `*_raw` posting columns, `last_seen_at`, `miss_count`, `closed_at`, the classification `id`/`status`/`role_confidence`/`cost_usd`/`created_at`, `family_facts`, and every lease, health and counter column of `boards`. `active_policy_version.field_policy` is not joined: the builder reads the pointer row in the same transaction.

## Not here

`alerts` and `alert_sends` (R2) are not built (no columns specified yet). The Neon-specific behaviour (connection limits, extension availability, suspend) and the view's performance on a large table are unproven here and are rechecked at L1 and benchmarked in D14a.
