# Status

ancora is a free aggregator of product design and UX jobs, worldwide with a Europe focus. It links out to the original posting and shows only facts it can verify. `docs/brief.md` is the source of truth for the product; `docs/architecture.md` and `docs/contracts.md` describe how it is built.

## Where the project is (2026-12-30)

- **Web (Track W)** is built and tested on fixtures: search and filters, posting detail, company panel, freshness line ("checked X ago"), report-a-closed-posting, About and Privacy pages. The web reads postings only through the `visible_postings` view or its published snapshot.
- **Pipeline (Track D)** is built: adapters for Greenhouse, Lever, Ashby, Recruitee, Personio, Workday (curated tenants), Workable, Teamtailor, Pinpoint, BambooHR and Breezy; polite fetching with robots.txt and rate limits; classification by rules; deduplication; freshness checks; the snapshot publisher (a Blob-backed generation per publish, atomic pointer in Redis); the version rollout with staged activation.
- **First live run:** a first ingest against the real database has run and a staging deployment exists behind the host's access protection. A staging activation with an explicit waiver is the only way the site shows real postings before the held-out evaluation exists; the public launch stays blocked until that evidence (D11a gold set, D11b harness, L4 activation) exists or the waiver is rolled back.

## Next steps

0. **Lead 24 night (2026-12-29, J198 to J204).** Done: Vercel reconnected to `ancora-so`; Redis REST pair and bypass set (GitHub secrets, never in the repo); Ingest, Purge and Weekly report enabled and two manual Ingest runs checked (J194 done); RV1 (publisher sends the bypass header) merged; **staging** is the branch `staging`, preview `https://ancora-git-staging-luis-canton.vercel.app` behind Vercel SSO with real data (161 roles, 55 companies); Production stays on the fixture and its alias `ancora-lyart.vercel.app` is public (Hobby plan). `REVALIDATE_SECRET` was rotated in Vercel and GitHub together.
1. **QA sweep 1 (J202), rows closed 2026-12-29/30:** Q4 (Companies top, 9ead611), Q5 (reset scroll and compact alert, a5c74ac), Q1 (tooltips on keyboard focus only, portal, 4a574fe), Q2 (double click on a row no longer blanks the page, ea98f92), Q2b (J/K and prev/next probed, not reproduced, closed without code, 9a725bc). All built by Flash and accepted by a Sonnet check, no musts. Visual OK of Q1 and Q2 from the oversight thread. Pushed: main and staging (push needs the oversight OK from now on). Shoulds are in `docs/backlog.md` 286 to 293 (291 S2 stale pending ref, 292 flaky e2e W4b-3, 293 Q2b).
2. **Waiting for the founder:** J207 (country-level locations: O1 keep city required, O2 allow country, O3 country only with a stated work mode), the LOC1 rollout window, J205 (freshness bar in the Peek, row Q3), J206 (logo size), J203 position of the theme control then row Q6 (it must also fix the privacy text "nothing is stored on your device"), PRIV-1 signature (`docs/reviews/priv-1-draft.md`), default Latin America region chip, the public production alias, L4 and gold set decisions.
3. **Night rows after QA (2026-12-30):** PERS1 (Personio adapter accepts empty `jobDescriptions`, f525861, pushed; the board `personio` id 1 is next due 2026-12-31 03:02Z, then report healthy yes/no and how many of its 68 are in scope). LOC1 (three location rules and the `US / Canada` fix, rules `fields-1` to `fields-2`) is accepted and sits on the LOCAL branch `loc1` (ccfd655), NOT on main and NOT pushed: it needs the rollout window in `docs/reviews/loc1-rollout.md` (sweep, validate, push, activate within seconds, publish); rehearsal on a local copy in `docs/reviews/loc1v.md` (noLocation 17 to 14, published +3, rollback restores). `main` must never receive `loc1` by accident; push main with a normal `git push`, which is safe while main stays at a commit without LOC1.
   **Cron watch:** the scheduled Ingest has never fired (0 runs with `event=schedule`; config audited and fine). **Plan B ACTIVE since 09:30Z (D65):** T3 scheduled task `scheduled-task:b5443ba4-1e88-4916-9a6f-3e6c8fffa674` (bound to the Lead thread; the thread id is in the task) dispatches `gh workflow run ingest.yml` every 2 hours (first run 11:30Z; it skips when an Ingest is running or was created less than 60 minutes ago). REMOVE it (`delete_scheduled_task`) once the GitHub cron has fired twice in a row (`gh api 'repos/lfcanton/ancora-so/actions/runs?event=schedule' -q .total_count` is 2 or more with consecutive slots). If the Lead thread is archived, re-bind or recreate it first. Manual Ingest runs so far: 52667333190, 52670670079, 52705425837 (88 boards, 0 failures, g=5).
   **Running delegated tasks:** none.
4. **Still owed to the founder:** revoke the one-day Vercel token (J105) at the very end of the night work.
5. Backlog from the first real runs: Personio adapter "schema changed" (1 board), 16 `noLocation` held-out postings, 184 pending postings (L4 resolves them).
6. After that: gold set and harness (D11a, D11b), classifier activation (L4), launch work (L5).

## Working repository (J192)

Development happens in a normal clone of this repository. The earlier private checkout is a frozen archive and is never pushed.

## How work is organised

Work moves in small rows: a written brief, a builder, an independent check by a different model family, then acceptance with the findings triaged in `docs/backlog.md`. Decisions are numbered in `docs/decisions.md`; review notes are in `docs/reviews/`.
