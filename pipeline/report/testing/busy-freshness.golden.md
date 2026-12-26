# ancora weekly report

Week: 2026-12-21 06:00 UTC to 2026-12-28 06:00 UTC (168 elapsed hours). Previous week: 2026-12-14 06:00 UTC to 2026-12-21 06:00 UTC. Built at 2026-12-28 06:00 UTC. All times are UTC.

Every figure comes from a table or says why it is unavailable. Nothing is estimated.

## Needs a human

- **2 uncertain model-call holds older than 1 h keep $0.031 reserved. An operator releases each one against the provider console (releaseHold, J122); the list is in the Money section.**
- **1 board is failing, not found or blocked by robots.txt and has had no healthy fetch for more than 7 days (gone boards are not counted here).**
- **Unattributed model spend is booked: $0.02 in 2026-12. It counts against the caps; a human reconciles it with the provider console.**
- **2 boards are more than 8 h past their due time (2 active, worst 11 h late).**

Checked and fine: Every source with active boards had a healthy fetch in the last 24 h. The active classification version did not change this week.

## Views, clicks and alert interest

Daily counters of the 7 complete UTC days 2026-12-21 to 2026-12-27 (the day in progress is not counted).

| Measure | This week | Previous week | Change |
| --- | --- | --- | --- |
| Results views | 1,500 | 1,000 | +500 (+50%) |
| Click-outs | 90 | 70 | +20 (+28.6%) |
| Clicks per view | 0.06 | 0.07 | -0.01 (-14.3%) |
| Alert interest (clicks on the alert button) | 12 | 8 | +4 (+50%) |
| Distinct alert filters | 5 | 4 | +1 (+25%) |

### Views by region

| Region | This week | Previous week | Change |
| --- | --- | --- | --- |
| europe | 1,200 | 800 | +400 (+50%) |
| north-america | 300 | 0 | +300 |
| asia | 0 | 200 | -200 (-100%) |

Click-outs by region: unavailable (click counters are keyed by posting, not by region (architecture §6), so there is no per-region click figure).

Views over the last 30 complete UTC days: 6,000.
Cost per view (monthly cost divided by those views; the product keeps no identifier, so a "user" is a results view): 0.000583 EUR (3.5 EUR over 6,000 views).

## Ingest health

### Boards

500 boards by tier:

| Tier | Boards |
| --- | --- |
| candidate | 12 |
| watching | 120 |
| active | 65 |
| dormant | 300 |
| gone | 3 |

Oldest healthy fetch of the active boards, per source:

| Source | Active boards | Never healthy | Oldest healthy fetch | Age |
| --- | --- | --- | --- | --- |
| greenhouse | 40 | 0 | 2026-12-28 04:10 UTC | 1.8 h |
| lever | 25 | 1 | 2026-12-28 01:30 UTC | 4.5 h |

Unreachable boards (AC-P5): 2 without a healthy fetch for more than 24 h, 1 for more than 7 days (gone boards are counted apart). By reason: 1 failing, 0 not found, 1 blocked by robots.txt, 3 gone.

| Board | Source | Tier | Reasons | Failures in a row | Since a healthy fetch |
| --- | --- | --- | --- | --- | --- |
| 17 | greenhouse | active | failing | 9 | 9.0 days |
| 21 | greenhouse | watching | robots-blocked | 0 | 30 h (never healthy: counted from creation) |
| 90 | recruitee | gone | gone | 0 | 50.0 days |
| 91 | recruitee | gone | gone | 0 | 51.0 days |
| 92 | recruitee | gone | gone | 0 | 52.0 days |

Overdue boards: 2 more than 8 h past their due time (2 active, worst 11 h late).

### Fetches

Outcomes of this week, per source:

| Source | Healthy | Suspect | Failed | Not found | Total | HTTP 429 | Non-2xx statuses | Healthy in last 24 h |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| greenhouse | 780 | 1 | 10 | 0 | 791 | 4 | 429: 4, 503: 6 | 24 |
| lever | 150 | 0 | 3 | 2 | 155 | 0 | 404: 2 | 12 |

Previous week, all sources: 820 healthy, 0 suspect, 1 failed, 0 not found (821 in all).

Per UTC day (the first and last day are cut by the edges of the week):

| Day | Healthy | Suspect | Failed | Not found | Total |
| --- | --- | --- | --- | --- | --- |
| 2026-12-21 (partial) | 300 | 0 | 0 | 0 | 300 |
| 2026-12-22 | 480 | 0 | 6 | 0 | 486 |
| 2026-12-23 | 0 | 1 | 4 | 0 | 5 |
| 2026-12-24 | 0 | 0 | 0 | 0 | 0 |
| 2026-12-25 | 0 | 0 | 0 | 0 | 0 |
| 2026-12-26 | 0 | 0 | 0 | 0 | 0 |
| 2026-12-27 | 150 | 0 | 0 | 2 | 152 |
| 2026-12-28 (partial) | 0 | 0 | 3 | 0 | 3 |

### Postings

Visible now (through the one visibility rule): 640 postings in 590 cards; 51 of them were first seen this week.
Visible seven days ago: unavailable (visibility is not stored: the view is the current state only, so a count "as of seven days ago" would be today's postings under an older clock; the generation health records (D14b) will carry it).

| Measure | This week | Previous week | Change |
| --- | --- | --- | --- |
| Postings first seen | 88 | 130 | -42 (-32.3%) |
| Closed in the week and still closed | 60 | 0 | +60 |

A posting that closed and then reopened is not counted, because no close event is stored: only postings that are closed now count, in the week of their last close.

Postings reopened: unavailable (no reopening is stored: it is logged in the ingest run summary only (AC-F4), shown in the ingest job summary for 90 days (D17); it is not in the report artifact).

## Freshness sample (AC-F5)

Sampled 2026-12-24 10:00 UTC (week 2026-W52, seed "2026-W52"): 50 of 120 visible postings were drawn. The drawing is stratified by source and seeded, so the same seed and data give the same sample.

**Headline: 98 % open (49 open of 50 verified). Target 98 %: met.**

Verified 50 of 50. Every posting could be verified.

| Source | Method | Sampled | Verified | Open | Closed | Unverifiable (by reason) |
| --- | --- | --- | --- | --- | --- | --- |
| greenhouse | single_job | 50 | 50 | 49 | 1 | 0 |
| All |  | 50 | 50 | 49 | 1 | 0 |

`single_job` asks the ATS's own endpoint for that posting. A board_list check is weaker than a single_job check: it only asks whether the board's own public list still names the posting, so a board that serves a stale cached list can confirm a posting that is already closed. A source with no recorded single-posting endpoint uses it, one request per board.

### Closed postings

These are visible on the site and the ATS says they are gone. Check the board and its last fetch.

| Board | Source | Method | Posting (ATS id) | Last seen by us | Board last healthy |
| --- | --- | --- | --- | --- | --- |
| 50 (board50) | greenhouse | single_job | 6000050 | 2.1 days ago | 2 days ago |

Requests: 50 for the checks, 54 on the network in all (robots.txt files included). Time budget 10 min. Finished 2026-12-24 10:00 UTC.

## Money

| Period (UTC month) | Billed | Reserved | Unattributed | Calls |
| --- | --- | --- | --- | --- |
| 2026-12 (current) | $1.25 | $0.04 | $0.02 | 520 |
| 2026-11 | $0.41 | $0 | $0 | 300 |

Headroom in 2026-12: what one more request of each kind could still reserve. Caps: $5 a month in total, $2 for optional and eval together, $3 kept for core, $0.5 per eval run.

| Kind | Billed | Reserved | Headroom |
| --- | --- | --- | --- |
| core | $0.9 | $0.03 | $3.69 |
| optional | $0.35 | $0.01 | $0.64 |
| eval | $0 | $0 | $0.5 |

**Held uncertain attempts older than 1 h:** 2, together $0.031 reserved.

An operator releases a hold with `releaseHold(attemptId, evidence)` after reading the provider console.

| Attempt | Kind | Period | Amount | Age |
| --- | --- | --- | --- | --- |
| 3f2c9a52-5b1d-4d83-9a0f-2c6b1f0e7a11 | core | 2026-12 | $0.021 | 2.1 days |
| 9a0e8d44-6c27-41a5-bb7d-0d8e5b6a3c22 | optional | 2026-12 | $0.01 | 3 h |

Uncertain attempts still held in 2026-12 (the guard's status): 2. Attempts still marked sent after 1 h, not yet reconciled: 1 ($0.009 reserved).

## Retention and growth

Database size: 205.0 MiB of 1.00 GiB (20%).

Biggest tables (rows are the planner's estimate, not a count):

| Table | Rows (estimated) | Size |
| --- | --- | --- |
| postings | 52,000 | 92.0 MiB |
| fetches | 210,000 | 40.0 MiB |
| classifications | 60,000 | 29.0 MiB |

Tables the purge does not purge (the growth figures the purge reports):

| Table | Rows (estimated) | Size |
| --- | --- | --- |
| counters | 4,200 | 640.0 KiB |
| model_spend | not analyzed yet | 16.0 KiB |
| robots_cache | 310 | 96.0 KiB |

Hosts in the robots.txt cache: 310.
Rows purged: unavailable (rows purged are stored nowhere: the purge prints its summary to its job summary only (D17); the report artifact does not include it).

## Classification version

Active version: rules-role-1+fields-1, since 2026-12-10 09:00 UTC. Activations this week: none. Previous week: 1.

## Not available yet

These need an account, a network or a row that is not built. Each says what supplies it.

- **GitHub Actions minutes used:** unavailable (needs the GitHub API (a network call and a token), which the D17 workflow does not call).
- **Disabled workflows:** unavailable (needs the GitHub API (a network call and a token), which the D17 workflow does not call).
- **Snapshot generation and last publish:** unavailable (the publish and the served pointer are row D14b; nothing is published yet).
- **Coverage measurement:** unavailable (the method is not defined yet (backlog 147)).
- **Rows purged by the weekly purge:** unavailable (the purge prints its summary to its job summary only (D17); the report artifact does not include it).
