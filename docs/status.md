# Status

ancora is a free aggregator of product design and UX jobs, worldwide with a Europe focus. It links out to the original posting and shows only facts it can verify. `docs/brief.md` is the source of truth for the product; `docs/architecture.md` and `docs/contracts.md` describe how it is built.

## Where the project is (2026-12-28)

- **Web (Track W)** is built and tested on fixtures: search and filters, posting detail, company panel, freshness line ("checked X ago"), report-a-closed-posting, About and Privacy pages. The web reads postings only through the `visible_postings` view or its published snapshot.
- **Pipeline (Track D)** is built: adapters for Greenhouse, Lever, Ashby, Recruitee, Personio, Workday (curated tenants), Workable, Teamtailor, Pinpoint, BambooHR and Breezy; polite fetching with robots.txt and rate limits; classification by rules; deduplication; freshness checks; the snapshot publisher (a Blob-backed generation per publish, atomic pointer in Redis); the version rollout with staged activation.
- **First live run:** a first ingest against the real database has run and a staging deployment exists behind the host's access protection. A staging activation with an explicit waiver is the only way the site shows real postings before the held-out evaluation exists; the public launch stays blocked until that evidence (D11a gold set, D11b harness, L4 activation) exists or the waiver is rolled back.

## Next steps

0. **CI-FIX1 (next row):** the first CI run on the public repository passes everything except `npm run e2e` (slow-runner timeouts and viewport differences are suspected, not yet separated from real defects); the Lighthouse budget step is skipped until it passes. Backlog 284. Diagnosis done (five specs: slow-runner timeout, a 6 px panel width difference, two lost row clicks below 900 px, a lost report click, a Meta-click platform difference); brief `docs/briefs/row-ci-fix1.md`; the builder finished (all five addressed; spec 3 was a real defect: a layout shift from the Filters button added after hydration; full local e2e 346 green, uncommitted). The Codex check BLOCKED round 1 with four musts (FilterRail natural-width measure, row-click waits in the mobile case, a 899-900 px breakpoint mismatch, Report-as-closed enabled before hydration); all accepted. Round 2 was built (full e2e 348 green) and the Codex re-check BLOCKED it on three more musts (keep the macOS 244 guard, header rail toggle at 899.5 px, a missing readiness wait in the Escape reopen path); round 3 was blocked again by Codex (header toggle measured the container instead of the viewport; one locator for wait and click); round 4 was ACCEPTED by Codex and pushed as branch `ci-fix1` (draft PR 9, J195); the Linux CI passes `npm run e2e` (all five fixed) and fails only the Lighthouse budget, `/` mobile CLS 0.121 vs 0.100 (deterministic, report in the CI artifact). Round 5 (a metric-matched "Inter Fallback" font face plus a layout-shift diagnostic in the Lighthouse report) was pushed as 19bf66a: the whole Linux CI is GREEN, `/` CLS 0.121 to 0.005, so the font swap was the cause. Codex's round 5 check left one must (a Peek keyboard-listener readiness race in a test, fixed in round 6 in the same builder thread, local, not yet pushed) "CI-FIX1 fix round 2 (Sonnet)" (working tree uncommitted). When it ends: a fresh check (Codex, then Opus 5.5 if round 3 is blocked again), then commit and the founder's go to push branch `ci-fix1` (J193 O1) and run CI.
1. Publish the first snapshot to staging and review the site with real data.
2. Gold set and evaluation harness (D11a, D11b), then classifier activation (L4).
3. Remaining launch work (L5): domain, scheduled workflows, monitoring and the weekly report.

## Working repository (J192)

Development happens in a normal clone of this repository. The earlier private checkout is a frozen archive and is never pushed.

## How work is organised

Work moves in small rows: a written brief, a builder, an independent check by a different model family, then acceptance with the findings triaged in `docs/backlog.md`. Decisions are numbered in `docs/decisions.md`; review notes are in `docs/reviews/`.
