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
- `inputHash.ts`: `postings.input_hash` (C6, plus the department).
- `seed.ts`: reference data. `testing/`: helpers used by the `*.db.test.ts` files.

## Adding a migration

1. Change `db/schema/*.ts`. 2. `npm run db:generate -- --name what_it_does`. 3. Edit the SQL into stages if it touches existing rows, and write `NNNN_name.down.sql`. 4. In `db/testing/populated.ts` add data for the schema **before** the new migration (`populate`) and checks for the migration itself (`verify`, or `'schema-only'`); `npm run test:db` fails until you do. 5. `npm run db:generate` must then report "No schema changes".

## Not here

`visible_postings` is row D1b. `alerts` and `alert_sends` (R2) and `robots_cache` are not built (no columns specified yet). The Neon-specific behaviour (connection limits, extension availability, suspend) is unproven here and is rechecked at L1.
