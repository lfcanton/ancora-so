# Row LOC1: Checker report (2026-12-30)

Checker: Claude Sonnet 5.5 (cross-family rule: the builder was Flash). Scope: the uncommitted diff of 14 files (location parser, markers, fields types and classify, rollout `toClassification` and `sweep`, tests, the `fields-1` to `fields-2` bump). I changed no application code. Probe scripts are in `private/qa/loc1check/` (git-ignored). Every output below was produced in-process by `parseLocations` or `classifyFields`, and compared with a clean copy of `HEAD` extracted to the scratchpad, so "baseline" means the parser before this row.

**Verdict: BLOCKED on one must (M1).** The four target behaviours work and the 16 raw strings resolve as the brief says. But the state-prefixed rule overrides the old parser on entries it then cannot resolve. That erases correct results that exist today, among them a resolved city and the country limit of `US - Remote`.

## Findings

### M1 (must) State-prefix rule replaces the old parse with a blank when it cannot resolve, so correct data is lost

`pipeline/fields/location/parse.ts:254` and `:256` return `[unresolvedLocation(sub.trim())]`. That is a blank location: no city, no country, no mode, no remote countries. It is returned for any entry whose every comma part looks like `XX - something`, and the code does not check that `XX` is a US state. The brief says such an entry "stays unresolved". Its evidence table shows the old parser returning a junk city for these. The code instead throws away what the old path read correctly.

The fix is to `return null` at both lines. The old path then runs, which is exactly "stay as today" and no worse than the brief's target for SoFi-like failures.

Scenarios, baseline against new, through `classifyFields` (title "Product Designer", no workplace):

| Raw location | Baseline | New |
|---|---|---|
| `ON - Toronto` | cityIds `[6167865]`, countries `["CA"]` | cityIds `[]`, countries `[]` |
| `US - Remote` | mode remote, countries `["US"]`, remote.countries `["US"]` | mode remote, countries `[]`, remote.countries `[]` |
| `UK - Remote` | remote, `["GB"]` | remote, no country |
| `DE - Remote` | remote, `["DE"]` | remote, no country |
| `DE - Berlin` | countries `["DE"]` | countries `[]` |
| `US - New York` | countries `["US"]` | countries `[]` |

(`parseLocations` view of the same: `CA - Remote, US - Remote` gave remote with countries CA and US, now gives nothing.)

Consequences after activation:
- `ON - Toronto` is published today as Toronto. It becomes held (`noLocation`).
- `US - Remote` stays a remote posting but loses its country limit. The site then shows an unrestricted "Remote" for a US-only role. That is a value that is wrong by omission (principle 1).
- The shapes `US - Remote`, `UK - Remote` and `<province> - <city>` are common on Greenhouse boards. I could not query the live database from here, so the number of affected live postings is **unverified**. The 94 distinct location entries in `REAL_SAMPLES` show no difference between baseline and new, so the existing samples do not contain this shape. That is why every test passes.

Suggested test to add: for each row above, the new output equals the baseline output.

### S1 (should) The new list rules do not apply after a prefix is stripped

The country-list and state-list rules run on the whole sub-location (`parse.ts:464`), before the company strip (`:218`, called inside `parseSubLocation`) and before the mode prefix (`markers.ts:301`). The stripped remainder goes to the old path. So the defect this row set out to fix is still reachable:

| Input | Baseline | New |
|---|---|---|
| `Betterment HQ - US / Canada` (company Betterment) | `Betterment`, country CA | city `US`, country CA (the original false value, now with a "city" named US) |
| `Hybrid in US / Canada` | country CA only, hybrid | same (US dropped) |
| `Hybrid in UK / Ireland` | country IE only | same (GB dropped) |
| `Betterment HQ - CA - San Francisco` | `Betterment` | `CA`, no id |

`Hybrid in US / Canada` is not new, but `Hybrid in <list>` is exactly the shape the mode-prefix rule claims. A country-only list is not publishable today, so nothing wrong reaches the site yet. It would if the founder later accepts country-level locations (J-code pending from `nolocation-16.md`). Fix: run the list rules on the remainder after both strips. Backlog.

### S2 (should) Two modes in one comma list: the second place is dropped

`Hybrid in London, Remote in Paris` gives London only (GB), no mode. `Hybrid in Berlin, Remote in Paris` gives Berlin only. Baseline: unresolved. The old comma logic reads the second part as an admin or country text, so Paris is dropped silently, and the posting now shows one of its two cities. The same loose comma reading already exists at baseline (`London, Paris` gives London; `Paris, Berlin` gives Paris in admin BE of DE), so the row did not introduce the mechanism. But with the `;` and `|` separators the same text resolves correctly as two locations, which shows what the text means. Fix option: when more than one segment of a sub carries a mode prefix, leave the entry unresolved. Backlog.

### S3 (should) `Onsite in X` and `On-site in X` read the mode and discard it

`Onsite in Berlin` resolves Berlin and sets `workMode` null (`markers.ts:306` sets `onsite` only, and the existing `Onsite - Berlin` behaves the same). This is consistent with how the repo already treats onsite (a marker "read as nothing"). It is not false, just a missed stated fact. No change needed for this row; noted so nobody expects an onsite signal.

### S4 (should) No DB test proves the company name travels through the sweep

`LOCK_ROWS_SQL` now joins `boards` and `companies` (`sweep.ts:168-174`). I ran the three affected DB suites (below) and they pass, but no test asserts that a `company_name` read from the database reaches the parser. Only the mapper-level unit test does (`toClassification.test.ts:111`). Add one sweep DB test with a Betterment-like row. The join is safe (see check 4), so this is test coverage only.

### Observations that are pre-existing (no action in this row)

- `Jordan / Amman` gives city Jordan in HK (#8224045). The new country-list rule correctly does not fire (Amman is not a country), and the old path is unchanged. A city named like a country is still mis-read at baseline.
- `AL / MS`, `MD / VA`, `ID / MT`, `IL / MN`, `NA / LA` read as two country codes (Albania and Montserrat, and so on). Baseline gave one location (city `AL`), so the new rule does turn these into two country-only locations, which is wrong when the text means US states. Today country-only postings are held, so nothing is shown. I rate it S1-class (same trigger as S1: it matters only if country-level publishing is accepted). `CA / US` is the same: baseline California in US, new Canada and US.
- `US & Canada` gives nothing (`&` is not a separator of the new rule); unchanged.

## What passed (adversarial inputs, no wrong place found)

Company-HQ strip (`Betterment HQ - New York City`):
- Company `Better` does not strip `Betterment HQ -` (the pattern needs `\s+HQ` right after the name): output city `Betterment`, no id. Company `Betterment Inc`, empty, blank or `.*` also do not strip (the name is regex-escaped).
- `Betterment HQ - ` and `Betterment HQ -` (empty remainder) return null, so the text is not stripped. `Betterment HQ - Betterment` and `Betterment HQ - Stripe` stay city `Betterment` and `Stripe`, no ids (no company-name list in code, as specified).
- Case-insensitive match (`betterment`) works. An en dash, `HQ-` or `HQ -New` do not strip. `Notion HQ - Paris` with company `Not` does not strip. `Berlin HQ - Paris` with company `Berlin` strips and gives Paris, FR; that is the board's own fact.
- `Betterment HQ - Springfield` resolves Springfield US (#4409896); that is the ambiguity rule that already exists for `Springfield`, not a new rule.

Work-mode prefix:
- `Hybrid in Bangalore, India` gives Bengaluru IN #1277333, mode hybrid. `Remote in Berlin` gives Berlin DE, mode remote (the REMOTE flag is set). `HYBRID IN BERLIN` and `hybrid in berlin` work.
- Nothing is invented: `Hybrid at Berlin office`, `Hybrid Berlin`, `Remote Sensing` and `Office in London` are unchanged (not a prefix). `Hybrid in` and `Hybrid in Remote` give no place. `Hybrid in Cooking Bay` gives the unknown city with no id.
- `Hybrid in Springfield, US` and `Hybrid in Springfield` resolve Springfield (#4409896) by the existing dominance rule, same as `Springfield` alone at baseline. `Hybrid in Paris, Texas` gives Paris TX (#4717560). `Hybrid in San Francisco Bay Area` and `Hybrid in Barcelona, Geneva` stay unresolved (city text kept, no id), hybrid mode read.

State-prefixed list (when it fully matches):
- The SoFi string gives San Francisco CA #5391959, Seattle WA #5809844, New York City NY #5128581.
- `CA - Paris`, `IN - Mumbai`, `CA - Seattle`, `CA - San Francisco, ON - Toronto`, `CA - San Francisco, WA - Springfield` and `CA - San Francisco, Seattle` produce no partial guess (see M1 for the cost of how they stay unresolved). A trailing comma (`CA - San Francisco, WA - Seattle,`) does not match the rule and stays `CA`, no id. Lowercase codes do not match.
- `IL - Springfield, MO - Springfield` gives two different cities (#4250542 and #4409896). `DE - Wilmington` gives Wilmington, Delaware (#4145381). `ME - Portland` and `OR - Portland` resolve to their own states.

Country list:
- `US / Canada` and `US and Canada`: two country-only locations (US, CA), no city. `UK / Ireland` gives GB and IE. `Georgia / Armenia` gives GE and AM. `Turkey / Germany`, `US / Canada / Mexico` (baseline gave US and MX), `Germany and Austria` and `Jersey and Guernsey` give the right countries. `US` gives one location.
- `Remote / Canada`, `Mexico / Remote` and `Canada / Remote` still read as remote with a country (rule not used). `Paris / France` and `Berlin / Germany` give the city with its country, not a country list.
- `Trinidad and Tobago`, `Bosnia and Herzegovina`, `Saint Kitts and Nevis` and `Antigua and Barbuda` stay one country each (unchanged).

## Check 2: must-stay-unchanged cases

- `Barcelona, Geneva`: city `Barcelona`, no id, no country, same as baseline. `San Francisco Bay Area`: city = whole text, no id, no country, same as baseline. Both are pinned by a test (`location.test.ts` block (i)).
- Country-only still held: `mapping.ts` is untouched (no diff). The only change there is one added case in `mapping.test.ts` (`cutRow({ cityIds: null, countries: ['US','CA'], workMode: null })` expects held `noLocation`). It extends a table and weakens nothing. Legitimate.
- Existing tests edited by the builder, all legitimate: `rollout/version.test.ts`, `cli.db.test.ts` and `realData.db.test.ts` change the label string `fields-1` to `fields-2` (and keep the same pinned counts: 25 classified, 12 pending, 902 negative, 939 posts, which still hold, see check 5); `location.test.ts` only adds a new block; `toClassification.test.ts` only adds a test. No existing assertion was relaxed.
- A 94-entry differential over every distinct location string of `REAL_SAMPLES` shows no change at all between baseline and new.

## Check 3: does merging publish anything? (version bump `fields-1` to `fields-2`)

The new label (`rules-role-1+fields-2`) reclassifies nothing and shows nothing by itself. Specifically:

1. **What the site reads.** `visible_postings` joins `classifications` on `version = active_policy_version.version` (`db/migrations/0003_visible_postings.sql:95-96`). Only the pointer row decides which classifications are visible.
2. **The only writer of the pointer** is `activateVersion` / `rollbackVersion` in `pipeline/rollout/activate.ts`. It is manual: the CLI `scripts/rollout.ts`, with validation gates (coverage 100%, the 5% delta, evidence or the staging waiver, which also needs `ALLOW_STAGING_ACTIVATION=1` and an explicit flag). Nothing in `.github/workflows` or in the runner calls `activateVersion` (grep over non-test code finds none).
3. **A full sweep of the new label is also manual.** `sweepVersion` is called by the CLI (`rollout sweep`). The scheduled ingest only does scoped, per-board sweeps for the active label (when it has a mapper for it) and for staged candidates. A candidate counts as staged only when rows of its label already exist and it was never live (`pipeline/runner/versions.ts:44-58`). With no rows for `fields-2`, the ingest does not stage it and writes no `fields-2` rows.
4. **So the step that publishes new classifications** is: manual full sweep of `rules-role-1+fields-2`, then manual `rollout validate`, then manual `rollout activate` (with a waiver today). After activation the next snapshot publish picks it up. Nothing here runs without the founder.

What merging (and pushing to `main`, which the founder does; I did not push) does change by itself, on the next scheduled ingest (every 2 hours, cron `7 */2 * * *`):

- **A. New and edited postings may disappear until the sweep and activation are done.** The ingest sweeps the active label only if this build has the mapper for it (`versions.ts:55`, `mappers` defaults to `[rulesMapper]`, label `RULES_VERSION`). If the live pointer still holds `rules-role-1+fields-1`, the build has no mapper for it, so `activeMapper` is null and the run reports `activeUnmapped: true`. A posting that is new or whose `input_hash` changed then has no current row, and the view is fail-closed, so it is invisible. Existing, unchanged postings keep their `fields-1` rows and stay visible. This is a **sequence risk, not a defect of this diff**: the same would happen for any rules bump. The working order is: merge, sweep and activate before the next push to `main`, or accept a gap. I did not read the live pointer value (no database access from this review): **unverified that the live label is `fields-1`**, but `docs/status.md` says a staging activation has been done, which implies it.
- **B. Cluster keys are recomputed automatically.** `drainOwed` (`pipeline/runner/clusters.ts`, called at the end of each shard) recomputes every company whose `computed_under` differs from `FIELD_RULES_VERSION`. Clustering reads the work mode through `classifyWorkMode`, which uses `scanSub`, which now has the mode-prefix rule. So postings with `Hybrid in X`, `Remote in X` or `In office in X` texts can get a different `cluster_key` (and so a different card grouping) on the next publish, independent of the active pointer. The effect is limited to those texts; a real count is unverified.

Rollback is cheap if needed: the label history is append-only in `rules.history.json`, and a rollback target needs a label that was live.

## Check 4: `companyName` plumbing

- Source: `co.name` from `companies` through `postings.board_id` to `boards.company_id` (`sweep.ts:168-174`). `boards.company_id` is `NOT NULL` with a foreign key (`db/schema/boards.ts:31`), so the inner joins cannot drop a posting. It is the curated company name stored by the pipeline, never user input and never read from the location text.
- Optional everywhere: `RolloutPosting.companyName?` (`toClassification.ts:42`), `FieldInput.companyName?` (`types.ts:49`), `parseLocations(..., options?)` and `parseSubLocation(..., options?)`. `classify.ts` passes it only when it is a string; the sweep maps `row.company_name ?? null`.
- A missing, empty, whitespace-only or non-matching name degrades safely: `stripCompanyHeadquarters` returns null and the text is parsed as before (tested with `''`, `'   '`, `'.'`, `'.*'`, `undefined`).
- Regex safety: words are escaped, joined with `\s+`, anchored at the start; linear, no catastrophic backtracking.
- Small note: `companyName` is not part of `input_hash`, so a company rename does not trigger a reclassification. Immaterial for the rule (the text would need to change too).
- The only other consumer of `RolloutPosting` rows in production code is this one SQL; tests and the clustering path do not need the name.

## Check 5: tests

- `nice -n 10 npx vitest run pipeline/fields pipeline/snapshot pipeline/rollout --maxWorkers=2`: **27 files, 2917 tests, all passed.** The `*.db.test.ts` files are excluded by `vitest.config` (`'**/*.db.test.ts'`), so that command did not run them.
- Because the builder edited `sweep.ts` SQL and the DB tests, I also ran them with the repo's own local Postgres: `nice -n 10 npm run test:db -- pipeline/rollout/sweep.db.test.ts pipeline/rollout/cli.db.test.ts pipeline/rollout/realData.db.test.ts`: **3 files, 112 tests, all passed** (the pinned `classified 25 / pending 12 / negative 902 / 939 posts` hold under `fields-2`). The server was started and stopped by the script itself.
- I did not run lint, typecheck or the full `npm test`; the builder reports those, and they are not in my brief.
- Re-run of the 16 raw strings (`private/qa/loc1/rerun.ts`): 16 rows, 0 failures. Betterment is New York City #5128581; HackerRank is Bengaluru #1277333 and hybrid; SoFi is three locations (#5391959, #5809844, #5128581); the 6 `US / Canada` rows are US and CA country-only; Proton, Discord, Peloton and the other Stripe rows are as before.

## Decision

Fix M1 (two lines: `return null` instead of the blank at `parse.ts:254` and `:256`, plus a test that pins the baseline output for `ON - Toronto`, `US - Remote`, `UK - Remote`, `DE - Berlin`). S1 to S4 go to the backlog. Re-check of M1 needs only the 4 scenarios above and the unit suites.

**BLOCKED**
