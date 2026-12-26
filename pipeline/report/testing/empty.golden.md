# ancora weekly report

Week: 2026-12-21 06:00 UTC to 2026-12-28 06:00 UTC (168 elapsed hours). Previous week: 2026-12-14 06:00 UTC to 2026-12-21 06:00 UTC. Built at 2026-12-28 06:00 UTC. All times are UTC.

Every figure comes from a table or says why it is unavailable. Nothing is estimated.

## Needs a human

Nothing needs a human this week.

Checked and fine: No uncertain model-call hold older than 1 h. No failing, not-found or blocked board has been without a healthy fetch for more than 7 days. Every source with active boards had a healthy fetch in the last 24 h. No unattributed model spend in this or the previous period. The active classification version did not change this week. No board is more than 8 h past its due time.

## Views, clicks and alert interest

Daily counters of the 7 complete UTC days 2026-12-21 to 2026-12-27 (the day in progress is not counted).

| Measure | This week | Previous week | Change |
| --- | --- | --- | --- |
| Results views | unavailable (no drained counters yet (D16)) | unavailable (no drained counters in the previous week (D16)) | unavailable (no drained counters yet (D16)) |
| Click-outs | unavailable (no drained counters yet (D16)) | unavailable (no drained counters in the previous week (D16)) | unavailable (no drained counters yet (D16)) |
| Clicks per view | unavailable (no drained counters yet (D16)) | unavailable (no drained counters in the previous week (D16)) | unavailable (no drained counters yet (D16)) |
| Alert interest (clicks on the alert button) | unavailable (no drained counters yet (D16)) | unavailable (no drained counters in the previous week (D16)) | unavailable (no drained counters yet (D16)) |
| Distinct alert filters | unavailable (no drained counters yet (D16)) | unavailable (no drained counters in the previous week (D16)) | unavailable (no drained counters yet (D16)) |

### Views by region

Unavailable: no drained counters yet (D16).

Click-outs by region: unavailable (click counters are keyed by posting, not by region (architecture §6), so there is no per-region click figure).

Views over the last 30 complete UTC days: unavailable (no view counters in the last 30 complete UTC days (D16)).
Cost per view (monthly cost divided by those views; the product keeps no identifier, so a "user" is a results view): unavailable (no monthly cost estimate was given (REPORT_MONTHLY_COST_EUR); the report never makes one up).

## Ingest health

### Boards

0 boards by tier:

| Tier | Boards |
| --- | --- |
| candidate | 0 |
| watching | 0 |
| active | 0 |
| dormant | 0 |
| gone | 0 |

Oldest healthy fetch of the active boards, per source:

No source has an active board.

Unreachable boards (AC-P5): 0 without a healthy fetch for more than 24 h, 0 for more than 7 days (gone boards are counted apart). By reason: 0 failing, 0 not found, 0 blocked by robots.txt, 0 gone.

Overdue boards: none (a board is overdue when it is more than 8 h past its due time).

### Fetches

Outcomes of this week, per source:

No fetch was recorded this week.

Previous week, all sources: 0 healthy, 0 suspect, 0 failed, 0 not found (0 in all).

Per UTC day (the first and last day are cut by the edges of the week):

| Day | Healthy | Suspect | Failed | Not found | Total |
| --- | --- | --- | --- | --- | --- |
| 2026-12-21 (partial) | 0 | 0 | 0 | 0 | 0 |
| 2026-12-22 | 0 | 0 | 0 | 0 | 0 |
| 2026-12-23 | 0 | 0 | 0 | 0 | 0 |
| 2026-12-24 | 0 | 0 | 0 | 0 | 0 |
| 2026-12-25 | 0 | 0 | 0 | 0 | 0 |
| 2026-12-26 | 0 | 0 | 0 | 0 | 0 |
| 2026-12-27 | 0 | 0 | 0 | 0 | 0 |
| 2026-12-28 (partial) | 0 | 0 | 0 | 0 | 0 |

### Postings

Visible now (through the one visibility rule): 0 postings in 0 cards; 0 of them were first seen this week.
Visible seven days ago: unavailable (visibility is not stored: the view is the current state only, so a count "as of seven days ago" would be today's postings under an older clock; the generation health records (D14b) will carry it).

| Measure | This week | Previous week | Change |
| --- | --- | --- | --- |
| Postings first seen | 0 | 0 | 0 |
| Closed in the week and still closed | 0 | 0 | 0 |

A posting that closed and then reopened is not counted, because no close event is stored: only postings that are closed now count, in the week of their last close.

Postings reopened: unavailable (no reopening is stored: it is logged in the ingest run summary only (AC-F4), shown in the ingest job summary for 90 days (D17); it is not in the report artifact).

## Money

| Period (UTC month) | Billed | Reserved | Unattributed | Calls |
| --- | --- | --- | --- | --- |
| 2026-12 (no model call yet) | $0 | $0 | $0 | 0 |

Headroom in 2026-12: what one more request of each kind could still reserve. Caps: $5 a month in total, $2 for optional and eval together, $3 kept for core, $0.5 per eval run.

| Kind | Billed | Reserved | Headroom |
| --- | --- | --- | --- |
| core | $0 | $0 | $5 |
| optional | $0 | $0 | $2 |
| eval | $0 | $0 | $0.5 |

**Held uncertain attempts older than 1 h:** none.

Uncertain attempts still held in 2026-12 (the guard's status): 0. Attempts still marked sent after 1 h, not yet reconciled: 0 ($0 reserved).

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
- **Automated freshness sample (AC-F5):** unavailable (the sampler is row D22).
- **Coverage measurement:** unavailable (the method is not defined yet (backlog 147)).
- **Rows purged by the weekly purge:** unavailable (the purge prints its summary to its job summary only (D17); the report artifact does not include it).
