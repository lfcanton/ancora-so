# Job Board: build plan (Phase 4)

Date: 2026-12-20. Status: **v3, gate B first review and re-check folded in** (`docs/reviews/gate-b.md`: GB-1…GB-29; contracts in `docs/contracts.md` v2). A third gate round was not run (diminishing returns, J74): each pipeline row's Checker reads its contract, and contract defects are fixed there first. **Awaiting the founder's signature (J76): no §4 pipeline code before it.** Inputs: `docs/spec.md`, `docs/architecture.md` (§ numbers below), `docs/design-system.md` §6 (UI rows 1–15 continue in Phase 3).

**Row rules.** Every row is ≤ 2 h of agent work (GB-13); anything larger is split. Priority P0 = needed for R1 launch, P1 = R1 quality, P2 = after launch. **Deps govern**: a row starts only when every row in **Deps** is accepted (and no deploy-dependent row before its gate); **Ord** is only a tie-break among rows that are ready. Roles: **Lead** writes specs and docs; **Builder** = Flash (web and ordinary rows); **Pipeline builder** = Sonnet (all §4 stateful work); every merge gets a fresh **Checker** from another family (Sonnet work → GPT via Codex; Flash work → Sonnet). **Needs:** `keys` = the founder creates an account or token; `legal` = a legal check; `none` = keyless. Pipeline and web rows are accepted locally against fixtures and a local Postgres; deployment credentials are a separate gate (L1).

**Review depth (J66):** full Checker on D1, D5, D6, D8, D9, D12, D13, D14, D15, D16, D17, W3, W4, W12; short elsewhere.

## Track S: accounts, limits, terms

| Ord | # | Row | Pri | Role | AC | Deps | Needs |
|---|---|---|---|---|---|---|---|
| 1 | S3a–e | Terms + robots.txt + live endpoint check, **one row per ATS** (Greenhouse, Lever, Ashby, Recruitee, Personio), recorded in `docs/research.md` §2.1; a deferred ATS gets its own row later (S3i Workday first (J110), then S3f–h: Workable, Teamtailor, SmartRecruiters); **S4a/S4b (J109, after the first coverage measurement, backlog 147): terms, robots and live check for `schema.org/JobPosting` on company career pages and for official board APIs, before any adapter** | P0 | Lead | AC-P2 | none | none |
| 2 | S1a | Accounts on **free or hard-stop tiers with no payment method**: Vercel, Neon, Upstash, Vercel Blob, public GitHub repo + Actions secrets (Resend later, R2) | P0 | Founder | arch §1, §8 | signature | keys |
| 3b | S1b | Anthropic key + console cap equal to the guard cap, issued **only after S2 passes** (GB-22) | P0 | Founder | AC-Q2 | S2 | keys |
| 3 | S2 | Limits spike (billable paths stay off, C5): verify every **unverified** figure (Blob quota, writes and transfer; Upstash commands/day; Vercel function duration and invocations; Neon connections and suspend; Actions minutes for public repos; Haiku price; bot commits keep schedules alive). Create `docs/research.md` §6 "Vendor limits" and the **R1 envelope** (boards by tier and host, bytes, request rates, headroom, from gate B's arithmetic). Also the EUR budget: fixed charges, tax, conservative currency conversion; paid usage stays off where €10 could be breached (GB-6). **One tax-inclusive EUR budget incl. Blob, compute and Actions overages; repeated on any tier change.** **A pre-launch capacity gate (L2)** | P0 | Lead | arch §1, §7 | S1a | keys |

## Track C: contracts (Lead, docs only, keyless; amend `docs/architecture.md` to v3 before pipeline rows start)

| Ord | # | Row | Pri | Role | AC | Deps |
|---|---|---|---|---|---|---|
| 4 | C1 | **Snapshot contract** (GB-4, GB-7): one consistent generation, staged blobs, atomic versioned manifest with a monotonic fence; readers pin one generation and fail closed; per-member `verified_at` and `expires_at` (8 h) from `visible_postings`; results, counts, coverage totals, details, similar roles, sitemap and click-outs all enforce expiry (cache lifetimes bounded by expiry or request-time reads); unavailable state vs confirmed-closure 410; immutable reuse of unchanged blobs and retention (publish budget, GB-1); zod schema shared by D14 and W1 | P0 | Lead | AC-F2, F7, P8, D2, R5 | none |
| 5 | C2 | **Fetch state and retry matrix** (GB-2): outcomes incl. 429 (honor `Retry-After`), robots refresh failure (defer), incomplete details, schema change, empty board; required-field and unique-id validation; healthy only after details for new/changed revisions; suspect acceptance on comparable complete observations and streak reset; `gone` counts only definitive board-level 404/410 with 24 h spacing and reset on recovery; per-host limit shared across shards; backoff with jitter and circuit breaker; a confirmed Disallow suppresses rows | P0 | Lead | AC-F1–F3, P2 | none |
| 6 | C3 | **Observation, lease and drain idempotency** (GB-3): unique observation key per logical poll and board, lease token per attempt, transaction lock + fence, one write set (fetch audit, miss counters, timers, receipts, rechecks) per observation; Redis drain batches with unique IDs, ack after commit, replayable; pending rechecks stay visible to the scheduler | P0 | Lead | AC-P3, P4, F6 | none |
| 7 | C4 | **Identity and clustering** (GB-5): source-posting identity separate from card grouping; merge across boards only on corroborated requisition identity or a verified shared apply target, plus work-mode, salary and non-empty description; ambiguous = separate cards; stable member ids for Apply; reposts with changed ids stay new occurrences; same-id reopen keeps the id | P0 | Lead | AC-R6, F4, P1 | none |
| 8 | C5 | **Spend guard, reservation model** (GB-6): reserve worst-case cost atomically before every billable call (input, output, retries), $5 billed-plus-reserved cap, $2 optional stop, $3 core reserve, nested $0.50 eval cap in the same path; idempotent reconciliation; uncertain billing keeps the reservation; ledger unavailable ⇒ rules-only, uncertain roles pending, optional unknown ⇒ "Not stated" | P0 | Lead | AC-Q2, Q4, P7 | none |
| 9 | C6 | **Visibility and classifier activation** (GB-7, GB-8): unique current classification per posting and matching `input_hash` in the view (input hash covers all relevant inputs; a changed row is hidden until safely classified); staged migrations with rollback; fork-CI inputs (public features, sanitized); paired rules-only vs model eval with production inputs on trusted branches; activation gates per field and for summaries (AC-Q3, Q3b, Q6, zero invented facts in 50 summaries) | P0 | Lead | AC-Q1, Q3, Q3b, Q6 | none |
| 10 | C7 | **Company roll-up and recheck priority** (GB-10, GB-11): per-board last healthy check, documented company status (candidate, delayed, mixed-source), actual cadence shown on Coverage; recheck requests prioritised by the scheduler; independent missed-run and publish probe (not on the same scheduler), source-level health metrics | P0 | Lead | AC-C1, F6, P5 | none |

Gate B re-check: after C1–C7 are written, a short Checker (Codex) reads architecture v3 against GB-1…GB-10 before the signature.

## Track D: data and pipeline (Pipeline builder; **starts only after the founder's signature and C1–C7**)

Local Postgres and recorded fixtures until L1. Fault-injection and a controlled clock are part of every row's tests (GB-12).

| Ord | # | Row | Pri | AC | Deps |
|---|---|---|---|---|---|
| 11 | D1a | `db/`: Drizzle schema + SQL migrations, extensions, indexes (staged, with rollback, tested from empty and from a prior populated schema) | P0 | arch §3 | C3, C6 |
| 12 | D1b | `visible_postings` view with unique current classification, expiry columns, view tests incl. input-hash change and reopen | P0 | AC-R5, Q1 | D1a, C1, C6 |
| 13 | D2 | `pipeline/core` types, `RawPosting`, adapter interface, fetch-outcome classifier and validation (pure, state-table tests) | P0 | AC-F3 | C2 |
| 14 | D3a | Etiquette 1: shared per-host permit limiter (memory + Postgres `host_permits`, 4 per host), abort contract (`aborted`), `Retry-After` for 429 and 503, host parking, per-host circuit breaker, `guardedFetch` helper (UA, 20 s timeout, 2 retries) | P0 | AC-P2 | D2 |
| 14b | D3b | Etiquette 2: robots.txt parser (RFC 9309), 24 h cache (new `robots_cache` table, staged migration), `RobotsGate`, defer on refresh failure with expired rules, blocked on Disallow | P0 | AC-P2 | D3a, S3a |
| 15 | D4 | Board tier machine, backoff, `gone` rule, tier scheduler with fair carry-over of overdue work | P0 | AC-P6 | D2, C7 |
| 16 | D5a | Posting lifecycle machine (pure) | P0 | AC-F1, F4 | D2 |
| 17 | D5b | Lifecycle applied in one transaction with observation key, receipt update, suspect acceptance (3 fetches over 6 h on comparable observations) | P0 | AC-F1–F3 | D5a, D1a, C3 |
| 18 | D6 | Leases: claim, fence, lease token, sharding by `hash(board_id) mod N`; two-run, expired-writer, duplicate-delivery, crash-before-commit tests | P0 | AC-P3, P4 | D1a, C3 |
| 19 | D7 | Greenhouse adapter + fixtures (empty, 404, 429, 5xx, malformed, failing page, schema change) | P0 | AC-P1, P2 | D3, D2, S3a (passed) |
| 20 | D8a | Lever adapter (global + EU host) | P0 | AC-P1 | D7, S3b (passed) |
| 21 | D8b | Ashby adapter | P0 | AC-P1 | D7, S3c (passed) |
| 22 | D8c | Recruitee adapter | P0 | AC-P1 | D7, S3d (passed) |
| 23 | D8d | Personio XML adapter | P0 | AC-P1 | D7, S3e (passed) |
| 24 | D9 | Clustering and facet counts per C4, with fixtures: mirrored jobs, templated siblings, changed and reused ids, stale member in a multi-location cluster | P0 | AC-R6 | D1b, C4 |
| 25 | D10a | Rules classifier v1: role family and role (pure, versioned) | P0 | AC-Q1 | D2, C6 |
| 26 | D10b | Rules classifier: seniority, work mode, locations, remote region and countries, salary | P0 | AC-Q1 | D10a |
| 27 | D10c | Version rollout per C6: write alongside, validate (5% delta + eval), activate in one transaction by `active_policy_version`, rollback / field-disable rebuilds snapshots | P0 | AC-Q1 | D10b, D1b |
| 28 | D11a | **Gold set creation**: 300 labelled postings from the approved feeds (public labels in `eval/`, private excerpts in a table), pinned 200/100 split, founder spot-check of 20 | P0 | AC-Q3, Q3b | D8b, D10b, S3 |
| 28b | D11b | Eval harness: loader, runner, thresholds, fork-CI public sanitized features, rules-only on every PR; paired rules-only vs model eval on trusted branches **incl. the optional extraction path** | P0 | AC-Q3, Q3b, Q6 | D11a, D12, C6 |
| 29 | D12 | Spend guard: ledger, atomic reservation, reconcile, nested eval cap, rules-only fallback; concurrency and uncertain-billing tests | P0 | AC-Q2, P7 | C5, D1a |
| 30 | D13 | Model classifier (core role call only): strict JSON, PII stripping, guard integration | P0 | AC-Q2, Q4 | D12, D10b, S1b |
| 31 | D14a | Snapshot builder: staged generation from `visible_postings`, immutable reuse of unchanged blobs, deterministic output test | P0 | AC-P8, F2 | C1, D1b, D9, W1 |
| 32 | D14b | Atomic manifest advance with monotonic fence, revalidate call, generation retention | P0 | AC-P8, F7 | D14a, S1a |
| 33 | D15a | Ingest runner (single board): claim → fetch → validate → classify → commit, run summary | P0 | AC-P3, P4, P5 | D5b, D6, D7, D10b |
| 34 | D15b | Sharded matrix runner, 15 min budget, overdue carry-over | P0 | AC-P7 | D15a, D4 |
| 35 | D16 | Redis drain: replayable batches, ack after commit, key validation, `ip_hash` nulling, rechecks to the scheduler | P0 | AC-D4, C2, M2, P9 | C3, D1a, S1a |
| 36 | D17 | Workflows: ci, ingest, scan, report, purge, discover; secrets wiring | P0 | AC-P5 | D15b, D19, D20, D22, S1a |
| 37 | D18 | **Seed import** of approved boards (founder + agents curated list) with terms status, and recheck prioritisation in the scheduler | P0 | §4.8, AC-F6 | D4, S3, C7 |
| 38 | D19 | **Retention and purge**: description deletion at closure, fetches 30 d, ip_hash 7 d, closed postings 90 d, salts 7 d, `scheduled_polls` 7 d (backlog 190) | P0 | AC-P9 | D1a |
| 39 | D20 | **Weekly report core** (views, clicks **and clicks per view**, alert interest, unreachable boards, disabled workflows, Actions minutes) | P0 | AC-M4, P5 | D15a, D16 |
| 40 | D21 | Independent probe (C7: not on Actions; pointer reconciler, missed run, oldest receipt per source, 429s, robots, schema errors, recovery signal) and the snapshot sweep for unreferenced blobs | P0 | AC-F7, P5 | D14b, C7 |
| 41 | D22 | Automated freshness sample (50 jobs via single-job API) + human checklist file (**P0, part of the launch report**, GB-28) | P0 | AC-F5, M4, Q5 | D20, D8a |
| 42 | D23 | Discovery: slug lists, Common Crawl match, approved suggestions, `canonical_domain` merge | P1 | §4.8 | D18 |
| 43 | D24 | Company enrichment: logo fetch (SSRF hardening, re-encode), Wikidata exact match | P1 | §4.7b | D23, legal |
| 44 | D25 | Optional extraction call (facts, summary, focus tags, industry) with `allow_summary` gate and $2 stop; runs in production only after L4 passes for it | P1 | J37, J39, J49, AC-Q3b | D13, D11b, legal, L4 |
| 45 | D26a–d | Adapters 2, one row each: Workday (D26d, DONE), then **Workable (D26a) and Teamtailor (D26b)** (S3f, S3g passed, J134); **SmartRecruiters (D26c) dropped** (S3h: robots Disallow, J134) | P2 | AC-P1 | D8d, S3f–h done |

## Track W: web (Builder; keyless on fixtures; may run before the signature, it touches no pipeline code)

The web reads only the snapshot through `lib/data` (`getResults`, `getJob`, `getCompanies`, `getTombstone`). The fixture module is built from `prototypes/data.js` and **implements C1's schema** (zod), so swapping it for the Blob reader changes one file (W10).

| Ord | # | Row | Pri | AC | Deps |
|---|---|---|---|---|---|
| 11 (parallel) | W1 | `lib/data` interface + fixture module + zod schema from C1 (incl. `expires_at`, unavailable vs closed states) | P0 | AC-R5, D5 | C1 |
| 12 | W2a | URL state: filters ↔ query string, round-trip tests | P0 | AC-R2 | rows 7, 9 |
| 13 | W2b | Region bucket middleware (6 buckets, separate caches, test with two countries) | P0 | AC-R4, R10 | W2a |
| 14 | W3a | Roles page `/`: assemble StickyBar, FilterRail/Sheet, RowList, summary line | P0 | AC-R1–R3, R5–R8 | UI rows 10–12, W1, W2a |
| 15 | W3b | Roles page states: empty, loading, error, **data delayed** (> 6 h banner), expiry enforced at request time (> 8 h filtered) | P0 | AC-R9, F2, F7 | W3a |
| 16 | W4a | Job page `/jobs/{id}-{slug}` for open jobs: FactsBody, canonical, metadata under the signed R1 indexing rules (**no JobPosting structured data in R1**) | P0 | AC-D1, D5, K24 | UI rows 13–14, W1 |
| 17 | W4b | Closed (410, confirmed closure only), unavailable (expired or unverified), unknown (404), peek route interception (R11) | P0 | AC-D2, D3 | W4a |
| 18 | W5 | `/out/{id}?loc=n`: resolve from the pinned snapshot with a stable member id, 302 < 300 ms, bot filter, Redis counter (mock until S1); an expired posting redirects to its facts page | P0 | AC-M1 | W1 |
| 19 | W6 | Metrics beacon route + client hook, enum-validated keys, rate limit per salted IP hash | P0 | AC-M2, M3 | W1 |
| 20 | W7 | Report-closed API + Suggest-company API (honeypot, rate limit, merge duplicates within 1 h) | P0 | AC-D4, C2 | W1 |
| 21 | W8 | Companies page with list, company panel, CTA, SuggestForm wired; status per C7 (signed 8 h rule; cadence shown as text; the cadence-aware status is a founder proposal) | P0 | AC-C1, C2, K15, K16 | UI row 15, W1, C7 |
| 22 | W9 | `/about` (sources, cadence, freshness rules, exclusions, GDPR Art. 13 notice) + robots.txt + sitemap (expiry-safe) | P0 | AC-B1, B2, A1 | legal (text review) |
| after D14b | W10 | Blob snapshot reader replacing the fixture; pinned generation; client freshness re-check on render/resume/navigation/click (C1); authenticated revalidate endpoint; fail closed on a missing asset | P0 | AC-P8, F2, F7 | D14b, S1a |
| 24 | W11 | Playwright journeys J-A…J-E against fixtures; one test per hand-found bug | P0 | AC-A3 | W3b, W4b, W8 |
| 25 | W12 | Return-visit counter (J14) behind a flag | P1 | AC-M5 | legal |
| 26 | W13 | Lighthouse budget in CI (LCP < 1.5 s mobile), axe on every page | P1 | AC-R1, A1 | W3b |

## Track F: field scope (J78–J84; expansion beyond R1, J17 decides when it ships; seams F0, W1b and the W3a controller are built with R1)

Spec: `docs/field-scope.md` (whole; §12 overrides the sections it names), decisions J78–J84, red-team `docs/reviews/field-scope-redteam.md` + triage. Review: **gate C** (`docs/briefs/gate-c.md`, `docs/reviews/gate-c.md`, GC-1…GC-10; its musts are folded below, no second round, J74). The prototype is `prototypes/families.html`. **J17 sets the date.** Until then R1 has one live field (`design`), the same component degrades to R1's flat Role list (field-scope §3) and `/` is the only public results path: R1 reserves the field syntax, emits only today's `/?roles=…`, and publishes no field page.

**R1 order (replaces the earlier seam table).** UI rows → **W3s** (SiteHeader + AppShell, a gap) → **F0** (taxonomy + scope transitions + codec fixed point; also fixes W2a's explicit-region rule, GC-1/GC-2) → **W1b** (card identity, field, retained catalog, distinct-card facets; C1 amendment "Card identity, field and facets", GC-3) → W2b extension (field-path matcher reserved, cache key = public scope path + canonical query + effective bucket + snapshot/taxonomy revision, GC-2) → **W3a/b** (page with the controller below) → W4, W8, W9 adapters. What each R1 row must already do:

| R1 row | Requirement from gate C |
|---|---|
| F0 + W2a codec | One versioned field/role taxonomy (labels, aliases, status live/later, config order); shared pure transitions (`normaliseScope`, last-child removal as a reducer action before normalisation, §12.3); a codec with a fixed point (parse → serialise → parse), fixed parameter order, **taxonomy order** for `roles`/`fields` instead of alphabetical, W2a's encoding; path status resolved first (a known path owns scope and drops foreign roles and `fields`; at `/` any `fields` key counts as explicit, even empty; role-owner inference only when absent). **Explicit region stays in the public URL** (including `all`, and including a value equal to the visitor's default): omission means "region from location" (fixes W2a: a link pinned to Europe must not become location-dependent). R1 emits no field path and no `fields`. |
| W1b `lib/data` | `card_id` + unique `role` + field on rows, details, company rows; configured catalog with retained zeroes; facets over distinct cards in one shared pass; taxonomy revision in the manifest; benchmark at ~3,000 members; a multi-field fixture case with mirrored members and partial expiry. |
| W2b proxy | The bucket rewrite stays on `/` for R1; the matcher is a static suffix matcher plus runtime taxonomy lookup, ready for `/{field}-jobs`; `/r/*` private; geo responses stay **private** until the production two-country test (backlog 89) verifies the host cache key for root and field paths with varied queries and explicit regions. |
| W3a Roles page | **One page-owned controller** holds scope, W2a filters, text, entry baseline and the explicit-region flag; the rail, sheet, chips, Reset, "All roles" and the alert all read/write it. `fields` stays outside `MULTI_FILTER_KEYS` (a whole scope never makes a chip or badge). Reset restores the entry query; "All roles {n}" shows the distinct-card total for the same scope with no filters or narrowing. Every response is bound to a **request sequence** plus normalised scope, filters, `q`, resolved region and snapshot/taxonomy revision; stale responses are discarded (A → B → A); while pending, failed or refreshing after expiry, controls and focus stay and only numbers go blank; the phone CTA and announcement use the filtered distinct-card total. Title, h1, subline, empty state, AlertCard and `lib/ask` role words come from one `scopeCopy(scope)` + taxonomy (no literal "design" outside the taxonomy, grep test); the alert interest key uses the resolved query including scope and region. The bucket page uses the same renderer, is not `force-static` and ignores nothing in the query. |
| W4 / W8 / W9 | Peek related roles are queried in the list's scope; the job page's "See all roles" link is built from the job's own field (`/` in R1); Companies counts take the scope from the URL and `getCompanies`; a shared route-eligibility input feeds metadata and sitemap, and generated `{key}-jobs` paths are tested against app routes. |
| Alerts (R2) | The alert stores fields, roles, every filter, text and the **effective region**, behind an opaque edit reference; explicit Design for a Design-only signup, dynamic All only when the signup says it follows live fields; paused with one email when every chosen field is unavailable (gate C GC-8, FS-11/12). |

**After J17 (each subrow ≤ 2 h at briefing; full review on F0, F1, F2, F3, F5 and the lifecycle/cache check, short elsewhere):**

| # | Row | Pri | Source | Deps |
|---|---|---|---|---|
| F0 | taxonomy + transitions + codec (R1 seam, above) | P0 | §1–3, §9, §12.1/12.3/12.8; GC-1, GC-2 | W2a |
| F2 | = W1b (R1 seam, above) | P0 | §12.6; GC-3 | W1, F0 |
| F1a | Public routing and status: `/{field}-jobs` for live fields, "not covered yet" page for later fields, 404 unknown, history rule (field change pushes, §12.9) | P1 | §2, §3, §12.8 | F0, F2, W3a, W2b |
| F1b | Withdrawal and redirects: true 301 at the routing layer with a validated public notice code (variant noindex, canonical `/`, code stripped after display), taxonomy revision invalidating HTML/RSC, metadata and sitemap before cache reuse, client re-resolve on navigation/resume | P1 | §3, §11; GC-6 | F1a |
| F1c | Metadata, robots and sitemap: clean home and live field pages self-canonical and indexable; multi-field and filtered URLs (explicit region too) `noindex, follow` with the scope canonical; **spec §2 amendment: robots.txt must not disallow parameter URLs, or crawlers never see the noindex** (to sign at J17); titles/descriptions/totals from the same fresh projection; reserved-word test | P1 | §11; GC-6 | F1a |
| F3a | `Menu` primitive: controlled mixed (tri-state) section option, search from 8 items, checked/mixed zero options removable | P1 | §12.4, §12.11; GC-4 | UI rows |
| F3b | Role group as one dropdown per field in FilterRail and the phone sheet; with one live field the flat R1 list | P1 | AC-K6 amended, AC-R3 amended, §4 | F0, F2, F3a |
| F4a / F4b | Chips for narrowed fields (J81) / Reset to the entry baseline and live-region announcement | P1 | §6, §12.5 | F3b |
| F5a / F5b | Header switcher + palette dialog (tri-state tiles, Tab moves focus, §12.10) / history: preview in the controller, one canonical entry on close including Esc, Back while open abandons the preview | P2 | J61, §5, §12.9–12.10; GC-7 | F3b |
| F6a / F6b | Pending/failed handling by request sequence (if not already in W3a) / copy from scope on every surface (§7) | P1 | §7, §12.7 | F3b, W3b, W8 |
| F7 | Phrase search with fields (J46, FS-13); a word that fits two fields stays text; may be deferred as its own row | P2 | §7 | F0, row 9 |
| F8a / F8b / F8c | Journeys: URL, lifecycle and cache (warmed-cache withdrawal, two-country HTML and counts) / UI, history and counts (duplicate members, partial expiry, one-field degradation) / search | P1 | §9 | F1c, F2–F6, F7 |

Cut: per-field blobs and any public field alias before J17. Founder-side: which fields go live and when (J17); J85 (region default vs crawlers; gate C GC-9 recommends keeping server geo, O2, for now, pending a crawl check); amendments to sign at J17: AC-R3, AC-K6, the J61 keyboard line, spec §2 robots rule.

## Track L: launch gates

| # | Gate | Role | Deps |
|---|---|---|---|
| L1 | Deployment: accounts, secrets, Vercel + Neon + Upstash + Blob wired; staging snapshot to rendered results and Apply (inside the S2 EUR budget); **two-country smoke test of the region bucket cache (AC-R4, backlog 89)** | Founder + Pipeline | S1a, S2, D17, W10 |
| L2 | **Capacity gate**: load test against the R1 envelope (shard skew, slow hosts, scan overlap, publish budget) | Pipeline | S2, L1 |
| L3 | **Integration gate**: recorded fixtures through migrated Postgres → fetch, commit, receipt, publish, details, counts, click-out, with fault injection; then (after L1) a low-volume approved **real-feed smoke per ATS** through staging (GB-12) | Pipeline + Checker | D13–D16, D17, W10, L1 for the real-feed stage |
| L4 | **Classifier activation** per C6: AC-Q3/Q3b/Q6 per field **including the optional extraction path** on the held-out split; 50 human-reviewed summaries with zero invented facts; a field stays off until it passes | Lead + Checker | D11b, D13 |
| L5 | Launch checklist (founder): public name (J18), legal checks (J14 marker, J39 summaries, J42 logos), domain, Vercel Pro if monetised, first seed run healthy; requires L1–L4 | Founder | L1–L4, all P0 |

## Risks

- Unverified vendor limits (S2) may change the publish path; C1 isolates the snapshot format so the host can change.
- Model price or eval outcome (AC-Q6) may switch the model off per field; the product must still work rules-only (principle 7).
- Source terms (S3) may defer an adapter; D7, D8a–d are ordered so the first adapters cover most of the European design market (`docs/research.md` §2).

## For the founder's signature (spec amendments proposed by gate B)

1. **AC-R6 / architecture §4.5 (clustering):** merge only on corroborated requisition identity (C4); the same-description key is dropped.
2. **AC-F6:** the recheck promise is "within a few hours" with a stated worst case of about 4 h (C3), not 3 h.
3. **AC-C1 (optional):** a cadence-aware Coverage status for daily/weekly boards (C7). Until decided the signed 8 h rule applies.
4. **Nothing billable before S2** (C5): accounts open on free or hard-stop tiers only; the Anthropic key is issued after the EUR budget passes.
