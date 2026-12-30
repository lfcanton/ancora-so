# LOC1 rollout runbook: sweep, validate, activate `fields-2` (2026-12-30)

Status: LOC1 is accepted and committed on the local branch `loc1` (`ccfd655`), NOT pushed and NOT on `main`. This runbook is what to do when the founder agrees to the window. Evidence for every number: `docs/reviews/loc1v.md` (rehearsal on a local copy of the real data), `docs/reviews/loc1-check.md` (Check 3, what merging does by itself) and `docs/reviews/nolocation-16.md`.

## What it buys and what it risks

- **Gain:** 3 more roles published (Betterment, HackerRank, SoFi) and one existing role gains a correct city (SoFi Staff Product Designer gains San Francisco); nothing else moves; no card grouping changed in the rehearsal. The `US / Canada` fix removes a false internal value (it only becomes visible if country-only postings are ever published, see J207).
- **Risk:** the rules version label goes from `rules-role-1+fields-1` to `rules-role-1+fields-2`. The ingest only classifies new or edited postings under the label that is ACTIVE and only when the running code has a mapper for it. So, whenever the code on `main` and the active label disagree, new or edited postings get no current row and are invisible (existing unchanged postings stay visible). The runbook is built to make that disagreement last seconds, not hours.
- **Who sees it:** only the staging preview (`ancora-git-staging-luis-canton.vercel.app`, behind Vercel SSO) shows real data today. Production is the fixture and is not affected at all.

## Order (the point of the design)

The sweep writes the new label ALONGSIDE the active one and the site reads only the active one (`visible_postings` joins on the active version), so sweep and validate have no visible effect and can run BEFORE the merge. Only the pointer flip and the merge must be close together.

1. **Quiet check (1 min).** No Ingest in progress (`gh run list --workflow=ingest.yml --limit 3`) and none due in the next 30 minutes (cron minute 7 of even UTC hours, if it ever fires; manual dispatches only otherwise). Do not dispatch an Ingest until step 6.
2. **Pre-flight on the real database (read-only).** From the `loc1` checkout: `npm run --silent rollout -- status` must say active `rules-role-1+fields-1`, waiver `yes`. If the active label is anything else, stop.
3. **Sweep, from the `loc1` checkout, against the real database.** Needs the founder's explicit OK (it writes classification rows of the candidate label to the real database; the active label and the site are untouched): `DATABASE_URL=<direct, non-pooled host, TLS> ALLOW_REMOTE_DB=1 npm run --silent rollout -- sweep`. It takes a session advisory lock; the host must be the direct one, a `-pooler` host is refused.
4. **Validate:** `... rollout -- validate`. Expected, from the rehearsal: coverage 100 % (`missing: 0`, `duplicates: 0`), visible baseline = candidate, `delta: 0`, `deltaRule: within-limit`. Any other result: stop, nothing user-visible has happened, the candidate rows can stay.
5. **Merge and push `loc1` to `main` and `staging`** (fast-forward; `git branch -f main loc1` is NOT used, merge normally so the history stays readable). Vercel rebuilds staging (about 2 min, unrelated to the rules).
6. **Activate immediately after the push**, same terminal: `ALLOW_STAGING_ACTIVATION=1 ... rollout -- activate --expected-active "rules-role-1+fields-1" --staging-waiver "LOC1 location rules, staging only"`. From here the label on the database and the code on `main` agree again. The window of disagreement is the time between step 5's push and this command: seconds if done in one go.
7. **Publish a generation:** dispatch Ingest (`gh workflow run ingest.yml`, about 7 to 17 minutes by the last runs). Its publish job builds the snapshot under `fields-2` and revalidates staging.
8. **Verify:** `rollout -- status` (active `fields-2`); the publish log line for `heldOut.noLocation` is 3 lower and published is 3 higher than the previous generation (today's expectation: `noLocation` 17 to 14, published 175 to 178 on the rehearsal copy, so re-read the previous generation's numbers first); on staging, the three roles appear (Betterment Product Designer in New York City, HackerRank Senior Product Designer in Bengaluru with Hybrid, SoFi Director, Product Design in San Francisco, Seattle and New York City).
9. **Log it:** `docs/status.md` and a line in `docs/decisions.md` for the waiver reason (the waiver is the existing J184 O1 mechanism, staging only; the public launch stays blocked until D11a, D11b and L4).

## Time

Measured on a local copy of the real data (14,555 postings, local Postgres, so no network latency): sweep 3.33 s, validate 1.05 s, activate 0.90 s, rollback 0.70 s. Against the real Neon database over the internet each statement pays a round trip, so expect a multiple of that: my estimate is 1 to 5 minutes for the sweep and under a minute each for validate and activate (UNVERIFIED, no measurement against the real host). Plan for about 10 minutes of founder-approved window plus the 7 to 17 minutes of the publishing Ingest. The window of "new or edited postings invisible" is the gap between steps 5 and 6, seconds if scripted in one shell command.

## Rollback

- **The pointer:** `rollout -- rollback --to "rules-role-1+fields-1" --expected-active "rules-role-1+fields-2"` (0.7 s locally; rehearsed, the snapshot returned byte-for-byte to the BEFORE numbers: 175 published, 17 `noLocation`).
- **The code:** a rolled-back pointer plus code that only knows `fields-2` is the same disagreement as before, in the other direction (the ingest would have no mapper for `fields-1`). So a rollback is TWO steps done together: the pointer, then `git revert` of the LOC1 merge and a push, then an Ingest to publish. The label history is append-only (`pipeline/fields/rules.history.json`), so `fields-1` remains a legal rollback target.
- **When to roll back:** the verify step fails (counts do not move by exactly +3 and -3, or any other count moves), or staging shows a wrong city for a role.

## What a visitor sees

- **Before step 6 and after step 5:** nothing changes for existing roles; roles that appear or change in an Ingest that runs in the gap would be hidden until activation (no Ingest runs in the gap if the quiet check holds).
- **After step 8:** three more roles on staging and SoFi's Staff role also lists San Francisco. Freshness lines ("checked X ago") are unaffected because they come from fetches, not from classification.
- **Production** (the fixture alias) never changes.

## Founder decisions needed (none taken yet)

1. Permission to write the candidate classification rows to the real database (step 3) and to flip the active pointer (step 6). Recommended: yes, in a window when nobody is using staging.
2. Timing. Recommended: after the morning card on J205 to J207 so that one deploy window covers everything that needs the active pointer or the snapshot.
3. Whether the waiver reason above is acceptable (it is a text in the log, not a gate).

## Unverified

The live pointer label (`rules-role-1+fields-1` is implied by `docs/status.md` and by the rehearsal copy, step 2 proves it), the sweep time against the real host, and how many live postings are shaped like the `XX - something` strings (the check found none that differ in 94 real samples).
