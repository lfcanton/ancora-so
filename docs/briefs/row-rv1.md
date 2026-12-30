# Row RV1 (Builder): the publisher sends the Vercel automation bypass header

Why (J201): staging is a Vercel preview behind SSO. `/api/revalidate` there is reachable from GitHub Actions only with the header `x-vercel-protection-bypass: <secret>`. Today `pipeline/publish/adapters/revalidate.ts` sends only `authorization: Bearer`. Production is not protected and must keep working with no bypass set.

Read first: `pipeline/publish/adapters/revalidate.ts`, `pipeline/publish/adapters/revalidate.test.ts`, `scripts/publish.ts` (around lines 57, 321, 547), `scripts/check-workflows.mjs` (EXPECTED_SECRETS and the publish-step env pins near line 660), `.github/workflows/ingest.yml` (job `publish`).

Do, nothing else:
1. **Adapter.** Add an optional `bypassSecret?: string` to `RevalidateAdapterOptions`. When it is set and not blank after trim, add the header `x-vercel-protection-bypass` with that value to the POST; when unset or blank, send exactly the headers sent today. The fixed error texts never contain the bypass secret, the Bearer secret or the URL.
2. **CLI.** In `scripts/publish.ts` read the optional env `VERCEL_AUTOMATION_BYPASS_SECRET` (constant next to the other env names) and pass it to the adapter. Absent is fine and is not an error. Print it nowhere (summary, logs, errors).
3. **Workflow.** In `.github/workflows/ingest.yml` job `publish` step "Run publish" add `VERCEL_AUTOMATION_BYPASS_SECRET: ${{ secrets.VERCEL_AUTOMATION_BYPASS_SECRET }}` in the env. Update `scripts/check-workflows.mjs` and its test so the guard knows the new secret (as an allowed optional secret, only in that step) and still fails on any other secret use.
4. **Tests.** Adapter: with the option the loopback server sees both headers; without it (and with `'  '`) the header is absent; no error text contains either secret. CLI: the env is passed through and never appears in the output. Guard: the new secret passes only in the publish step.

Gates: lint (0 warnings), typecheck, `npm test -- --maxWorkers=2`, `npm run check:workflows`. No browser tests, no e2e (shared Mac, CLAUDE.md). Do not touch other files. Do not commit: the Lead commits after the check. Report: files changed, test counts, anything you did not do.
