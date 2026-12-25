# Automated freshness sample (row D22, AC-F5)

`npm run freshness` checks 50 postings that are visible on the site against the ATS they came from, and says how many are still open. The target is 98 % open (AC-F5). The weekly report (`npm run report -- --freshness <file>`) shows the result. "This week" there is the report's rolling 7-day window (the 168 elapsed hours before the report's clock), not the ISO week: only the draw's seed is the ISO week (below). **Without `--live` it makes no request at all**: it prints the plan and exits 2 (`dry mode: pass --live (workflow only)`). Only the weekly workflow (D17) passes `--live`.

| File | What it is |
|---|---|
| `sampling.ts` | The query layer: ONE `REPEATABLE READ, READ ONLY` transaction in UTC with `jb.as_of` = the sample's clock; two statements whatever the data. Membership comes from `visible_postings` only (principle 6). |
| `select.ts`, `shuffle.ts` | The draw: stratified by ATS (every ATS at least once, then in proportion), a pure seeded shuffle (no `random()`), seed = the ISO week unless `FRESHNESS_SEED`. |
| `methods.ts` | THE table `METHOD_BY_ATS`: per ATS the method, the URL builder, the open test and the closed test, all from the adapters' own code. The verdict functions. |
| `run.ts` | `runFreshnessSample({ client, fetchImpl, now, timers, seed })`: every request through `guardedFetch` (robots first, permits, breaker, 20 s timeout), no retry, no redirect followed, a 10 minute budget. |
| `summary.ts`, `render.ts` | The headline (`open / (open + closed)` over the verified ones) and the Markdown. |
| `checklist.ts` | The 10-posting human checklist (`freshness-checklist.md`). Nothing reads it back. |
| `validate.ts` | Reads a result file back, strictly (the weekly report trusts nothing in it). |
| `plan.ts`, `env.ts` | The dry-mode plan, and the environment and arguments of the CLI. |
| `testing/` | Hand-made results, the fake database client, the populated database, the goldens. |

## How each ATS is checked

| ATS | Method | Why |
|---|---|---|
| greenhouse | `single_job`: `GET /v1/boards/{slug}/jobs/{id}` | the adapter already calls it; its 200 and its 404 are recorded in `docs/briefs/row-d7-samples/` |
| workday | `single_job`: `GET /wday/cxs/{tenant}/{site}{externalPath}` | the adapter already calls it. The path is read back from the posting URL (unverified live). The adapter never reports a definitive not-found (D26d-4), so it can say `open` or `unverifiable`, never `closed`. |
| lever, ashby, recruitee, personio | `board_list`: one fresh GET of the board's public list, shared by every sampled posting of the board | no single-posting endpoint is recorded in the repo for them and none is guessed. **Weaker:** a board that serves a stale cached list can confirm a posting that is already closed. |

No headless browser and no HTML scraping (J109, principle 9). To use a documented single-posting endpoint for another ATS later, change its entry in `METHOD_BY_ATS` and nothing else.

## Verdicts

`open` (the ATS names the posting), `closed` (the adapter's own definitive not-found for a single job, or a COMPLETE usable list that does not name it), `unverifiable` (anything else, with a reason of a closed enum: network, timeout, rate_limited, challenge, malformed, robots_blocked, redirect, empty_list, suspect_list...). An unverifiable posting is **never** counted as open or as closed. A 200 with an empty list, or a list the classifier's own suspect rule would doubt, makes every posting of that board unverifiable. With fewer than 80 % of the sample verified (40 of 50) the headline is `unavailable: too few verified (n of N)`.

## What it writes and what it does not

Its only output is the result file (`--out`, default stdout), its Markdown (`--markdown`) and the checklist (`--checklist`). It writes nothing to the database: the permits and the robots.txt cache are in memory (the Postgres stores would write `host_permits` and `robots_cache`). Because of that this limiter does not see the ingest shards' permits (other processes): **do not run it at the same time as an ingest shard on the same host.**

`ALLOW_REMOTE_DB=1` is the designed D17/L1 switch for the DATABASE (read only); `--live` is the separate switch for the NETWORK.
