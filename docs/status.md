# Status

ancora is a free aggregator of product design and UX jobs, worldwide with a Europe focus. It links out to the original posting and shows only facts it can verify. `docs/brief.md` is the source of truth for the product; `docs/architecture.md` and `docs/contracts.md` describe how it is built.

## Where the project is (2026-12-28)

- **Web (Track W)** is built and tested on fixtures: search and filters, posting detail, company panel, freshness line ("checked X ago"), report-a-closed-posting, About and Privacy pages. The web reads postings only through the `visible_postings` view or its published snapshot.
- **Pipeline (Track D)** is built: adapters for Greenhouse, Lever, Ashby, Recruitee, Personio, Workday (curated tenants), Workable, Teamtailor, Pinpoint, BambooHR and Breezy; polite fetching with robots.txt and rate limits; classification by rules; deduplication; freshness checks; the snapshot publisher (a Blob-backed generation per publish, atomic pointer in Redis); the version rollout with staged activation.
- **First live run:** a first ingest against the real database has run and a staging deployment exists behind the host's access protection. A staging activation with an explicit waiver is the only way the site shows real postings before the held-out evaluation exists; the public launch stays blocked until that evidence (D11a gold set, D11b harness, L4 activation) exists or the waiver is rolled back.

## Next steps

0. **Lead 24 night (2026-12-29, J198 to J204).** Done: Vercel reconnected to `ancora-so`; Redis REST pair and bypass set (GitHub secrets, never in the repo); Ingest, Purge and Weekly report enabled and two manual Ingest runs checked (J194 done); RV1 (publisher sends the bypass header) merged; **staging** is the branch `staging`, preview `https://ancora-git-staging-luis-canton.vercel.app` behind Vercel SSO with real data (161 roles, 55 companies); Production stays on the fixture and its alias `ancora-lyart.vercel.app` is public (Hobby plan). `REVALIDATE_SECRET` was rotated in Vercel and GitHub together.
1. **QA.** `docs/reviews/qa-sweep-1.md` and the Lead triage `docs/reviews/qa-triage-1.md`: rows Q1 (rail collapse and tooltips, needs a repro on a production build first), Q2 (double click, repro first), Q3 (freshness bar: a taste call, waits for the founder), Q4 and Q5 (briefs in `docs/briefs/row-q4.md`, `row-q5.md`), Q6 (theme switch, J203, waits for the founder's OK of the control position).
2. **Running delegated tasks:** Q5 builder (Flash). When it ends: Sonnet check, one fix round at most, commit at close (J117, J197).
3. **Still owed to the founder:** revoke the one-day Vercel token (J105); decide the default Latin America region chip (shows 1 of 161 roles in staging); J203 control position.
4. Backlog from the first real runs: Personio adapter "schema changed" (1 board), 16 `noLocation` held-out postings, 184 pending postings (L4 resolves them).
5. After that: gold set and harness (D11a, D11b), classifier activation (L4), launch work (L5).

## Working repository (J192)

Development happens in a normal clone of this repository. The earlier private checkout is a frozen archive and is never pushed.

## How work is organised

Work moves in small rows: a written brief, a builder, an independent check by a different model family, then acceptance with the findings triaged in `docs/backlog.md`. Decisions are numbered in `docs/decisions.md`; review notes are in `docs/reviews/`.
