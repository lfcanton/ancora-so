# ancora freshness sample

Sampled 2026-12-22 10:30 UTC (week 2026-W52, seed "2026-W52"): every one of the 8 visible postings was checked (fewer than 50 were visible). The drawing is stratified by source and seeded, so the same seed and data give the same sample.

**Headline: 100 % open (8 open of 8 verified). Target 98 %: met.**

Verified 8 of 8. Every posting could be verified.

| Source | Method | Sampled | Verified | Open | Closed | Unverifiable (by reason) |
| --- | --- | --- | --- | --- | --- | --- |
| greenhouse | single_job | 6 | 6 | 6 | 0 | 0 |
| lever | board_list | 2 | 2 | 2 | 0 | 0 |
| All |  | 8 | 8 | 8 | 0 | 0 |

`single_job` asks the ATS's own endpoint for that posting. A board_list check is weaker than a single_job check: it only asks whether the board's own public list still names the posting, so a board that serves a stale cached list can confirm a posting that is already closed. A source with no recorded single-posting endpoint uses it, one request per board.

## Closed postings

None: no sampled posting was found closed.

Requests: 8 for the checks, 12 on the network in all (robots.txt files included). Time budget 10 min. Finished 2026-12-22 10:34 UTC.
