# ancora freshness sample

Sampled 2026-12-22 10:30 UTC (week 2026-W52, seed "2026-W52"): 50 of 612 visible postings were drawn. The drawing is stratified by source and seeded, so the same seed and data give the same sample.

**Headline: 97.7 % open (44 open of 45 verified). Target 98 %: not met.**

Verified 45 of 50. 5 could not be verified and are counted neither as open nor as closed (timeout 1, rate_limited 1, not_found_unconfirmed 2, empty_list 1).

| Source | Method | Sampled | Verified | Open | Closed | Unverifiable (by reason) |
| --- | --- | --- | --- | --- | --- | --- |
| ashby | board_list | 10 | 10 | 10 | 0 | 0 |
| greenhouse | single_job | 16 | 15 | 14 | 1 | 1 (rate_limited 1) |
| lever | board_list | 10 | 9 | 9 | 0 | 1 (empty_list 1) |
| personio | board_list | 2 | 2 | 2 | 0 | 0 |
| recruitee | board_list | 6 | 5 | 5 | 0 | 1 (timeout 1) |
| workday | single_job | 6 | 4 | 4 | 0 | 2 (not_found_unconfirmed 2) |
| All |  | 50 | 45 | 44 | 1 | 5 |

`single_job` asks the ATS's own endpoint for that posting. A board_list check is weaker than a single_job check: it only asks whether the board's own public list still names the posting, so a board that serves a stale cached list can confirm a posting that is already closed. A source with no recorded single-posting endpoint uses it, one request per board.

## Closed postings

These are visible on the site and the ATS says they are gone. Check the board and its last fetch.

| Board | Source | Method | Posting (ATS id) | Last seen by us | Board last healthy |
| --- | --- | --- | --- | --- | --- |
| 41 (board41) | greenhouse | single_job | 6000015 | 9 h ago | 35 min ago |

Requests: 33 for the checks, 38 on the network in all (robots.txt files included). Time budget 10 min. Finished 2026-12-22 10:34 UTC.
