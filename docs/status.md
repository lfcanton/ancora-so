# Status

ancora is a free aggregator of product design and UX jobs, worldwide with a Europe focus. It links out to the original posting and shows only facts it can verify. `docs/brief.md` is the source of truth for the product; `docs/architecture.md` and `docs/contracts.md` describe how it is built.

## Where the project is (2026-12-28)

- **Web (Track W)** is built and tested on fixtures: search and filters, posting detail, company panel, freshness line ("checked X ago"), report-a-closed-posting, About and Privacy pages. The web reads postings only through the `visible_postings` view or its published snapshot.
- **Pipeline (Track D)** is built: adapters for Greenhouse, Lever, Ashby, Recruitee, Personio, Workday (curated tenants), Workable, Teamtailor, Pinpoint, BambooHR and Breezy; polite fetching with robots.txt and rate limits; classification by rules; deduplication; freshness checks; the snapshot publisher (a Blob-backed generation per publish, atomic pointer in Redis); the version rollout with staged activation.
- **First live run:** a first ingest against the real database has run and a staging deployment exists behind the host's access protection. A staging activation with an explicit waiver is the only way the site shows real postings before the held-out evaluation exists; the public launch stays blocked until that evidence (D11a gold set, D11b harness, L4 activation) exists or the waiver is rolled back.

## Next steps

0. **CI-FIX1 is done (merged into `main` as PR 9, 2026-12-29).** The Linux CI is green end to end (e2e 348, Lighthouse `/` CLS 0.005). Leftovers are in `docs/backlog.md` 285. Next: the staging preview and the Vercel reconnect (waiting on the founder's Vercel token or his click), the Redis REST pair, then the scheduled workflows (J194).
1. Publish the first snapshot to staging and review the site with real data.
2. Gold set and evaluation harness (D11a, D11b), then classifier activation (L4).
3. Remaining launch work (L5): domain, scheduled workflows, monitoring and the weekly report.

## Working repository (J192)

Development happens in a normal clone of this repository. The earlier private checkout is a frozen archive and is never pushed.

## How work is organised

Work moves in small rows: a written brief, a builder, an independent check by a different model family, then acceptance with the findings triaged in `docs/backlog.md`. Decisions are numbered in `docs/decisions.md`; review notes are in `docs/reviews/`.
