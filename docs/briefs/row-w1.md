You are the Builder for Job Board. Repo: .. Work only inside this repo. This is web row W1 (docs/plan.md Track W): the data layer `lib/data/` (no UI, no pages, no components): zod schema, the `lib/data` interface and a fixture implementation built from the sample data. Keyless: no accounts, no network.

Read first:
- CLAUDE.md (principles 1, 2, 6, 7; ground rules);
- docs/contracts.md C1 (whole section: generation, receipts, expiry, unavailable vs closed, known-ID index, the "Schema" paragraph) and C7 only for the coverage status words;
- docs/plan.md Track W intro and rows W1, W3b, W4a, W4b, W5, W8 (to know who will call what);
- docs/architecture.md §3 (visibility rule, `visible_postings`) and §4.1/§4.2 only for vocabulary (lifecycle, board status);
- docs/spec.md §4.1 (what a result row holds) and docs/design-system.md §0.3 `RoleRow`-related notes plus components/product/JobRow/ if it exists (the row data type the UI already uses);
- prototypes/data.js (the sample: `window.SAMPLE`: companies, postings, closed, levelGroups, countryNames): READ-ONLY reference, never edit; `lib/filters` and `lib/ask` for existing filter/facet types you must stay compatible with.

Build:
1. `npm install zod` (pin an exact version, at least two weeks old; public package, the only allowed new dependency).
2. `lib/data/schema.ts`: zod schemas and inferred types for `ResultsBlob` (row fields, facets, receipts index), `DetailBlob` (posting facts only, no receipts embedded), `CompanyBlob`, `TombstoneBlob`, `Receipts` (per board and per member `verified_at` and `expires_at = verified_at + 8 h`), `Manifest` (generation id, cut time, pointer, bounded known-ID index with state `unavailable` | `closed`) and the compact `HealthRecord`. Every field C1 names; nothing C1 does not name beyond what UI rows already need (note each such addition in your report). Unknown values are explicit (`null` or a `notStated` marker as the UI expects: check JobRow and lib/filters), never an empty string.
3. `lib/data/index.ts`: the interface the web reads and nothing else reads postings: `getResults(query, {now})`, `getJob(id, {now})`, `getCompanies({now})`, `getTombstone(id)`, each taking the current time explicitly (pure, testable) and returning a discriminated result: `ok` | `unavailable` (expired but known; carries last-checked time) | `closed` (confirmed closure, tombstone) | `notFound` (in neither the snapshot nor the known-ID index) | `error`. Expiry is enforced inside these functions against `now`: expired members are excluded from results, counts, facets, company role totals and similar roles (C1 "Expiry, everywhere"). The returned objects include `verified_at`/`expires_at` so a client can re-check freshness later; export a small pure `isExpired(member, now)` helper.
4. `lib/data/fixture.ts`: the fixture implementation, built from `prototypes/data.js` copied into a fixture module under `lib/data/fixtures/` (a TypeScript copy of the sample, not an import from `prototypes/`), parsed through the zod schema at build time of the module (a schema violation fails loudly). Derive realistic receipts from the sample's `checkedHoursAgo` relative to a fixed fixture clock exported as `FIXTURE_NOW`, so tests are deterministic; include at least one expired posting, one unavailable, one closed (tombstone) and one unknown id so every result state is reachable. The module is the only place that knows the sample shape (W10 will swap it for the Blob reader by changing one file).
5. Tests (`lib/data/*.test.ts`, vitest, behaviour not class strings): schema accepts valid blobs and rejects each missing required field and a non-8 h `expires_at`; every `getX` result state; expiry boundary at exactly 8 h (expired at `>=`; say which in the test name) and one minute either side; counts and facets exclude expired members; known-ID index gives `unavailable`/`closed` and unknown gives `notFound`; reopened posting is not in the tombstone; determinism (same input same output); no function reads the system clock (grep test or injected `now` only).

Rules:
- Pure TypeScript: no React, no Next imports, no `Date.now()` inside lib/data (the caller passes `now`).
- Tokens/lint rules for UI do not apply, but `npm run lint` and `npm run typecheck` must pass.
- No new top-level folders besides `lib/data/`. Do not touch docs/ or prototypes/. Do not commit. Do not read outside the repo.
- Do not run `npm run e2e` or `build-storybook`: this row has no UI.

Done means, with the real output pasted: `npm run lint`, `npm run typecheck`, `npm test` pass; the list of files changed; the exported API (function signatures and result types) as a short table; every addition beyond C1 and why; any contradiction you found between C1 and the sample data.
