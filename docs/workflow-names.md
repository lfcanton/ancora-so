# Workflow secret and variable names

The one stable list of GitHub Actions secret and variable names that `.github/workflows/*.yml` may use, plus the environment names the CLI and web adapters read outside them. `scripts/check-workflows.mjs` (`npm run check:workflows`) reads this file and nothing else for the names: a `secrets.X` in a workflow must be a `secret` row here, a `vars.X` must be a `variable` row, and every `secret` and `variable` row must be wired into at least one workflow. Rows of kind `env` are set outside the workflows (Vercel Production env, or a workflow step for its own run) and are not wired into one. Names only: no value is ever written here. Add a row here in the same change that wires a new name into a workflow.

| kind | name | where it is set | note |
|---|---|---|---|
| secret | `DATABASE_URL` | GitHub Actions secret | direct (unpooled) Neon connection string; the purge refuses a `-pooler` host (`docs/briefs/row-l1.md` A2) |
| secret | `BLOB_READ_WRITE_TOKEN` | GitHub Actions secret and Vercel env | Vercel Blob read-write token for the publisher (A3) |
| secret | `KV_REST_API_URL` | GitHub Actions secret and Vercel env | Upstash Redis REST URL (A4) |
| secret | `KV_REST_API_TOKEN` | GitHub Actions secret and Vercel env | Upstash Redis REST token (A4) |
| secret | `REVALIDATE_SECRET` | GitHub Actions secret and Vercel env | bearer for the authenticated revalidate endpoint (A6) |
| secret | `VERCEL_AUTOMATION_BYPASS_SECRET` | GitHub Actions secret and Vercel env | optional `x-vercel-protection-bypass` value for the staging preview's revalidate endpoint (J201) |
| variable | `ALLOW_REMOTE_DB` | GitHub Actions variable (`1`) | not a secret: allows the pipeline to use the remote database (A2) |
| variable | `SNAPSHOT_REVALIDATE_URL` | GitHub variable (`vars.SNAPSHOT_REVALIDATE_URL`) | exact https URL of `/api/revalidate` (A10, `docs/briefs/row-d14b-5.md`) |
| env | `SNAPSHOT_SOURCE` | Vercel Production env | `live` reads the published snapshot instead of the fixture (D14b-5, `docs/briefs/row-l1.md` A9) |
| env | `SNAPSHOT_BLOB_ORIGIN` | Vercel Production env | exact https origin of the Blob store (A9) |
| env | `KV_REST_API_READ_ONLY_TOKEN` | Vercel Production env | Upstash read-only token (A9) |
| env | `SNAPSHOT_DIR` | GitHub Actions (set for each run in the publish step) | `${{ runner.temp }}/ancora-snapshot`, not a stored secret or variable (A10) |
