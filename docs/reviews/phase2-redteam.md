# Phase 2 red-team: triage

**Date:** 2026-12-19.
**Reviewer:** the Checker role, cross-family (Gemini, J19), on spec v1 and architecture v1.
**Triage:** the Lead.
**Result:** 18 "must" findings, all accepted and fixed in v2. 7 "should" findings, moved to the backlog below, with no new review round.

## Must findings: disposition

| # | Finding (short) | Fix | Where |
|---|---|---|---|
| 1 | The view could read an old classification version; re-classification needed the description we don't store | `is_current` flips per posting after the new row exists. Re-classification uses a stored internal `desc_excerpt` | arch §3, §4.2, AC-Q1 |
| 2 | Web traffic would keep Neon awake and burn its free compute | The site reads a Blob snapshot, never Postgres. Writes go to Redis and are drained by the pipeline. Recheck rides the next scheduled run | arch §1, §4.4, §6; spec AC-M1. **J22** (new account) |
| 3 | Board states couldn't be restored after `unreachable`, and some states were never scheduled | Tier and health split into separate dimensions. Health is derived; every tier has a cadence and a backoff | arch §4.1 |
| 4 | Cached pages would show a false "checked X ago"; AC-F3 was cited wrongly for staleness | Age computed in the browser from ISO times. New AC-F7 for the data-delayed banner | arch AC-F2, AC-F7; spec §4.1 |
| 5 | The geo default broke caching and indexing | Middleware rewrites to 6 region buckets; `region=all`; robots.txt disallows parameter URLs | spec §2, AC-R4 |
| 6 | Misses skipped `pending` and `out_of_scope` postings; edits didn't trigger re-classification | Lifecycle separated from classification. Misses apply to all; `input_hash` change re-classifies | arch §4.2, AC-F1 |
| 7 | A partial pagination or an empty 200 could close real jobs | Any page error fails the whole fetch. A drop to 0 needs 3 fetches over 6 h; small boards are covered | arch §4.3, AC-F3 |
| 8 | Throughput: full fetches of every board would not fit; leases didn't fence commits | Index-then-detail, sharded matrix, no network calls inside transactions, commits fenced on the lease | arch §4.4, AC-P3, AC-P7 |
| 9 | Names and columns were design-specific, against J17 | `active` and `last_in_scope_seen_at`; scope derived from `role_taxonomy.enabled` via a foreign key | arch §3, §4.1 |
| 10 | The model cap was $10 in research and $5 in architecture | $5 everywhere. `pending` only when the role is uncertain | research §3, arch §4.6 |
| 11 | Clustering could merge different jobs; apply links and facet counts were ambiguous | Non-empty description hash, same work mode and salary required. Per-location apply links; counts over clusters | arch §4.5; spec §4.1, AC-R6 |
| 12 | No fallback if J14 fails; the "returning" count could fire on the first day | Counted only after the first-visit day, at most once a day. Fallback is **J20** | spec AC-M5 |
| 13 | Gold-set descriptions in a public repo; a single split; fork PRs could spend money | Descriptions in a private store; dev and test splits; rules-only on forks; $0.50 CI cap; stop line per field | arch AC-Q3, AC-Q6 |
| 14 | `fetches` grows without bound; counter keys unvalidated; public writes unthrottled | 30-day purge; key enums and limits; per-IP-hash rate limits | arch §6, AC-P9 |
| 15 | No terms check per ATS; unclear which robots.txt applies | A recorded terms, robots.txt and live-endpoint gate per adapter; the requested host's robots.txt | arch §4.7, AC-P2 |
| 16 | AC-F5 couldn't detect closed jobs that still return 200; the report mixed automated and human work | Checks through the ATS single-job API or a headless browser; automated report and human checklist split | arch AC-F5; spec AC-M4 |
| 17 | The privacy notice lacked GDPR Art. 13 content; the salt and hashes had no retention | AC-B2; daily rotated salt; hashes nulled after 7 days | spec AC-B2; arch §8, AC-P9 |
| 18 | Salary sort across currencies; no employment type; Region + Remote from undefined; posted date conflated with first seen | Salary sort dropped from R1; employment filter added; combination rules and AC-R10; the two dates separated | spec §4.1, AC-R10; arch §3 |

## Should findings: backlog (no new round)

| # | Item | When |
|---|---|---|
| 19 | Tune the 8 h visibility cutoff against measured run delays | After 2 weeks of production runs |
| 20 | Verify the vendor limits marked unverified: Blob, Upstash, Actions minutes, Haiku pricing | Phase 4 spike, first row |
| 21 | AC gaps: loading-state timing, sheet focus trap, and 404 page content | Phase 3 design specs |
| 22 | 410 responses cached at the edge | Done in v2 (AC-D2: at most 1 h) |
| 23 | Company dedup across ATSs by domain | Done in v2 (`canonical_domain`) |
| 24 | byline naming the founder's other product vs Vercel Hobby's non-commercial clause | Decided: **J21 O2**, byline removed for now |
| 25 | Postgres indexes and extensions | Done in v2 (arch §3) |
