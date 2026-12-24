# ancora freshness sample

Sampled 2026-12-22 10:30 UTC (week 2026-W52, seed "2026-W52"): 50 of 120 visible postings were drawn. The drawing is stratified by source and seeded, so the same seed and data give the same sample.

**Headline: unavailable: too few verified (31 of 50).** A percentage of so few checks would read as a measurement and is not one.

Verified 31 of 50. 19 could not be verified and are counted neither as open nor as closed (network 19).

| Source | Method | Sampled | Verified | Open | Closed | Unverifiable (by reason) |
| --- | --- | --- | --- | --- | --- | --- |
| greenhouse | single_job | 50 | 31 | 30 | 1 | 19 (network 19) |
| All |  | 50 | 31 | 30 | 1 | 19 |

`single_job` asks the ATS's own endpoint for that posting. A board_list check is weaker than a single_job check: it only asks whether the board's own public list still names the posting, so a board that serves a stale cached list can confirm a posting that is already closed. A source with no recorded single-posting endpoint uses it, one request per board.

## Closed postings

These are visible on the site and the ATS says they are gone. Check the board and its last fetch.

| Board | Source | Method | Posting (ATS id) | Last seen by us | Board last healthy |
| --- | --- | --- | --- | --- | --- |
| 31 (board31) | greenhouse | single_job | 6000031 | 2 h ago | 40 min ago |

Requests: 50 for the checks, 54 on the network in all (robots.txt files included). Time budget 10 min: it ran out, the postings not reached are unverifiable (budget). Finished 2026-12-22 10:34 UTC.
