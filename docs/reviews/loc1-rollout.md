# LOC1 rollout runbook: sweep, validate, activate `fields-2` (2026-12-30)

Status (updated after J207 O2): LOC1, LOC2a and LOC2b are accepted and committed on the local branch `loc1` (LOC1 `ccfd655`, LOC2a `a2620d4`, LOC2b `74ad355`), NOT pushed and NOT on `main`. One rollout covers all three. This runbook is what to do when the founder agrees to the window. Evidence for every number: `docs/reviews/loc1v.md` (LOC1 rehearsal), `docs/reviews/loc2v.md` (end to end rehearsal of LOC1 plus country-only places, with screenshots in `private/shots/loc2v/`), `docs/reviews/loc1-check.md` (Check 3, what merging does by itself) and `docs/reviews/nolocation-16.md`.

## What it buys and what it risks

- **Gain (rehearsal on a fresh copy of today's data, `loc2v.md`):** published roles go from 175 to 190 (+15) and `heldOut.noLocation` from 17 to 2 (only Discord "San Francisco Bay Area" and Proton "Barcelona, Geneva" stay held, on purpose). The +15 are: 11 country-only roles from J207 O2 (Stripe and Peloton, shown as `Poland` or `Canada, United States`), Flo Health (Poland), and the 3 LOC1 rescues (Betterment, HackerRank, SoFi) plus SoFi Staff gaining San Francisco. The `US / Canada` fix means those Stripe roles read both countries instead of one. Re-read the previous generation's numbers before the window, the data moves.
- **Risk 1, the label:** the rules version goes from `rules-role-1+fields-1` to `rules-role-1+fields-2`. The ingest only classifies new or edited postings under the ACTIVE label and only when the running code has a mapper for it. When the code on `main` and the active label disagree, new or edited postings get no current row and are invisible (existing unchanged ones stay visible). Built to last seconds.
- **Risk 2, the schema (checker LOC2a S3):** every published blob now carries `place_countries` and the readers are `strictObject`: a web build that does not know the field rejects the WHOLE generation. So the web must be deployed (Vercel Ready on the pushed commit) before the first publish with the new code. Old generations stay readable (the field defaults to `[]`).
- **Who sees it:** only the staging preview (`ancora-git-staging-luis-canton.vercel.app`, behind Vercel SSO) shows real data today. Production is the fixture and is not affected at all.

## Order (the point of the design)

The sweep writes the new label ALONGSIDE the active one and the site reads only the active one (`visible_postings` joins on the active version), so sweep and validate have no visible effect and can run BEFORE the merge. Only the pointer flip and the merge must be close together.

1. **Quiet check (1 min).** No Ingest in progress (`gh run list --workflow=ingest.yml --limit 3`). While the Plan B scheduled task (`scheduled-task:b5443ba4-1e88-4916-9a6f-3e6c8fffa674`) or the GitHub cron is active, PAUSE the task (`enabled=false`) and expect that a `schedule` run may still arrive: check again right before step 5 and wait for it to finish. Do not dispatch an Ingest until step 7. Re-enable the task at the end.
2. **Pre-flight on the real database (read-only).** From the `loc1` checkout: `npm run --silent rollout -- status` must say active `rules-role-1+fields-1`, waiver `yes`. If the active label is anything else, stop.
3. **Sweep, from the `loc1` checkout, against the real database.** Needs the founder's explicit OK (it writes classification rows of the candidate label to the real database; the active label and the site are untouched): `DATABASE_URL=<direct, non-pooled host, TLS> ALLOW_REMOTE_DB=1 npm run --silent rollout -- sweep`. It takes a session advisory lock; the host must be the direct one, a `-pooler` host is refused.
4. **Validate:** `... rollout -- validate`. Expected, from the rehearsal: coverage 100 % (`missing: 0`, `duplicates: 0`), visible baseline = candidate, `delta: 0`, `deltaRule: within-limit`. Any other result: stop, nothing user-visible has happened, the candidate rows can stay.
5. **Merge and push `loc1` to `main` and `staging`** (a normal merge, `git branch -f main loc1` is NOT used). Vercel rebuilds staging (about 2 min). WAIT until the preview of the pushed commit is Ready before step 7 (the web must know `place_countries` before any generation carries it).
6. **Activate immediately after the push**, same terminal: `ALLOW_STAGING_ACTIVATION=1 ... rollout -- activate --expected-active "rules-role-1+fields-1" --staging-waiver "LOC1 location rules, staging only"`. From here the label on the database and the code on `main` agree again. The window of disagreement is the time between step 5's push and this command: seconds if done in one go.
7. **Publish a generation:** dispatch Ingest (`gh workflow run ingest.yml`, about 7 to 17 minutes by the last runs). Its publish job builds the snapshot under `fields-2` and revalidates staging.
8. **Verify:** `rollout -- status` (active `fields-2`); the publish log line: `heldOut.noLocation` falls to 2 and published rises by 15 against the previous generation (rehearsal: 175 to 190, `mapped.countryOnly` 12; re-read the previous numbers first). On staging check by eye what `loc2v.md` asserts: a `Poland` row (Peloton Sr. Product Designer) and `Canada, United States` rows (Stripe) in the list, the same text in the peek and on the job page with Work mode `Not stated`, the country filter Poland, the region filters Europe and North America containing them, and `/out/<id>` redirecting. Betterment Product Designer reads New York City, HackerRank Senior Product Designer reads Bengaluru with Hybrid, SoFi Director reads San Francisco, Seattle, New York City.
9. **Log it:** `docs/status.md` and a line in `docs/decisions.md` for the waiver reason (the waiver is the existing J184 O1 mechanism, staging only; the public launch stays blocked until D11a, D11b and L4).

## Time

Measured on a local copy of the real data (14,555 postings, local Postgres, so no network latency): sweep 3.33 s, validate 1.05 s, activate 0.90 s, rollback 0.70 s. Against the real Neon database over the internet each statement pays a round trip, so expect a multiple of that: my estimate is 1 to 5 minutes for the sweep and under a minute each for validate and activate (UNVERIFIED, no measurement against the real host). Plan for about 10 minutes of founder-approved window plus the 7 to 17 minutes of the publishing Ingest (the last real runs took 3 to 17 minutes). The window of "new or edited postings invisible" is the gap between steps 5 and 6, seconds if scripted in one shell command.

## Rollback

- **The pointer:** `rollout -- rollback --to "rules-role-1+fields-1" --expected-active "rules-role-1+fields-2"` (0.7 s locally; rehearsed, the snapshot returned byte-for-byte to the BEFORE numbers: 175 published, 17 `noLocation`).
- **The code:** a rolled-back pointer plus code that only knows `fields-2` is the same disagreement as before, in the other direction (the ingest would have no mapper for `fields-1`). So a rollback is TWO steps done together: the pointer, then `git revert` of the merge (LOC1, LOC2a, LOC2b) and a push, then an Ingest to publish. A generation already published with `place_countries` stays readable by the reverted web only if that web still knows the field: so revert the web and the data TOGETHER, never the web alone. The label history is append-only (`pipeline/fields/rules.history.json`), so `fields-1` remains a legal rollback target.
- **When to roll back:** the verify step fails (counts do not move by exactly +3 and -3, or any other count moves), or staging shows a wrong city or country for a role.

## What a visitor sees

- **Before step 6 and after step 5:** nothing changes for existing roles; roles that appear or change in an Ingest that runs in the gap would be hidden until activation (no Ingest runs in the gap if the quiet check holds).
- **After step 8:** three more roles on staging and SoFi's Staff role also lists San Francisco. Freshness lines ("checked X ago") are unaffected because they come from fetches, not from classification.
- **Production** (the fixture alias) never changes.

## Founder decisions needed (none taken yet)

1. Permission to write the candidate classification rows to the real database (step 3) and to flip the active pointer (step 6). Recommended: yes, in a window when nobody is using staging.
2. Timing. Recommended: after the morning card on J205 and J206 so that one deploy window covers everything that needs the active pointer or the snapshot. J207 is decided (O2).
3. Whether the waiver reason above is acceptable (it is a text in the log, not a gate).

## Unverified

The live pointer label (`rules-role-1+fields-1` is implied by `docs/status.md` and by the rehearsal copy, step 2 proves it), the sweep time against the real host (7.99 s on the local copy in LOC2V, 3.33 s in LOC1V, so the order of seconds locally), what the web shows on a failed parse of a generation, how many live postings are shaped like the `XX - something` strings (the check found none that differ in 94 real samples), and bare location texts such as `IL`, `CO` or `Georgia` that the parser may read as countries (backlog 296 S2: look at the real list of country-only roles once on staging).

## Rehearsal results (LOC2V, local copy, loopback publisher, production web in live mode)

BEFORE (active `fields-1`, new code) `postings 188`, `noLocation 4`, `countryOnly 13`; AFTER activation of `fields-2` `postings 190`, `noLocation 2`, `countryOnly 12`. The BEFORE differs from the real current generation because the new code already publishes country-only roles under `fields-1`; against the real pre-LOC state it is 175 published and 17 held. The Stripe board ingest ran unmodified against the copy (1 board, healthy, 1 request). The real packer and publisher ran against `127.0.0.1` ports (destination guard printed OK), outcome `served`. 39 of 39 browser assertions passed at 1440 and 390: list place texts `Poland` and `Canada, United States`, peek, direct page and full page place lines and Work mode `Not stated`, country filter (facet 6 equals list 6), region Europe (25) and North America (144) including the new roles, `/out/<id>` redirects (302, no cookie). Screenshots: `private/shots/loc2v/` (git-ignored). Gaps: no `loc` check on multi-location roles beyond the existing tests.
