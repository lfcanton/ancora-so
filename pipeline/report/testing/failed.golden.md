# ancora weekly report

Week: 2026-12-21 06:00 UTC to 2026-12-28 06:00 UTC (168 elapsed hours). Previous week: 2026-12-14 06:00 UTC to 2026-12-21 06:00 UTC. Built at 2026-12-28 06:00 UTC. All times are UTC.

Every figure comes from a table or says why it is unavailable. Nothing is estimated.

## Needs a human

- **1 board is failing, not found or blocked by robots.txt and has had no healthy fetch for more than 7 days (gone boards are not counted here).**
- **2 boards are more than 8 h past their due time (2 active, worst 11 h late).**
- Could not check: uncertain model-call holds (Money could not be read).
- Could not check: unattributed model spend (Money could not be read).
- Could not check: policy activations (Policy could not be read).

Checked and fine: Every source with active boards had a healthy fetch in the last 24 h.

## Views, clicks and alert interest

**This section could not be read: error 42703.** The other sections are not affected.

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

## Money

**This section could not be read: error 57014.** The other sections are not affected.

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

**This section could not be read: error connection_lost.** The other sections are not affected.

## Not available yet

These need an account, a network or a row that is not built. Each says what supplies it.

- **GitHub Actions minutes used:** unavailable (needs the GitHub API (a network call and a token), which the D17 workflow does not call).
- **Disabled workflows:** unavailable (needs the GitHub API (a network call and a token), which the D17 workflow does not call).
- **Snapshot generation and last publish:** unavailable (the publish and the served pointer are row D14b; nothing is published yet).
- **Automated freshness sample (AC-F5):** unavailable (the sampler is row D22).
- **Coverage measurement:** unavailable (the method is not defined yet (backlog 147)).
- **Rows purged by the weekly purge:** unavailable (the purge prints its summary to its job summary only (D17); the report artifact does not include it).
