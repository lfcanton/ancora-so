# Job Board: architecture (Phase 2)

Date: 2026-12-19. Status: **v2, signed by the founder (J23). The red-team findings are applied (`docs/reviews/phase2-redteam.md`).** The product side is in `docs/spec.md`. **(unverified)** marks vendor limits I could not confirm from a primary source. Phase 4 starts with a spike that checks every one of them.

## 1. Stack

| Part | Choice | Why |
|---|---|---|
| Web | Next.js (App Router, TypeScript) on **Vercel Hobby** | The founder's host (J5). |
| Read path | **(UPDATED 2026-12-26, contracts amendment cc and `docs/briefs/d14b-design.md`: one gzip core per publish and daily sealed detail packs on Vercel Blob, the reader pointer in the Redis hash `snapshot:current`, browsers never fetch Blob; the text below is the original design.)** **The pipeline publishes snapshots to Vercel Blob** (free Hobby quota **unverified**), split so the results page stays light (R8): (1) **results blob**: row fields only for every visible posting and the facet data; (2) **detail blobs**: one per visible posting with the peek and facts fields (J37/J39/J41/J49); (3) **company blob**: company rows, Wikidata facts and logo paths; (4) **tombstone blob**: closed postings (title, company, closed date, similar ids) kept 90 days for the HTTP 410 page (AC-D2). Web functions load these and never query Postgres | The site never queries Postgres. Neon's free compute (100 CU-hours a month) would run out if every visit or click woke it. |
| Write path (web) | **Upstash Redis** (Vercel Marketplace, free tier **unverified**): counters, rate limits, recheck requests, suggestions. The pipeline drains them into Postgres each run | Keeps visitor traffic off Neon, and gives cheap rate limiting at the edge. J22 |
| Database | **Neon Postgres, free plan**: 1 GB per project, 100 CU-hours a month ([FAQ](https://neon.com/faqs/free-plan-limits-and-quotas)) | Used only by the pipeline. |
| ORM and migrations | Drizzle, with SQL migrations | Typed, and migrations are reviewable. |
| Pipeline | TypeScript in `pipeline/`, run by **GitHub Actions** in a public repository (J12). Ingest is sharded across a matrix of parallel jobs | Vercel Hobby cron runs at most once a day ([docs](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)). |
| Classifier | Claude Haiku 5.5 via the Anthropic API, at $0.10 / $0.50 per million input/output tokens (Anthropic model table as of 2026-11-03; recheck the pricing page in the Phase 4 spike) | The cheapest current model. The eval decides whether it stays (AC-Q6). |
| Places | GeoNames `cities15000` (CC BY 4.0) | Offline normalisation of countries and cities. |
| Email (R2) | Resend free: 100 emails a day, 3,000 a month ([docs](https://resend.com/docs/knowledge-base/account-quotas-and-limits)) | Enough for an alert pilot. |
| Styling | **Tailwind 4** with `prefix(jb)`; every token in `styles/tokens.css` (`@theme`), named by the roles of the founder's other product (J55, design-system §0) | One token file per product, so the two systems merge into a shared package by swapping it. |
| Quality | Vitest, Playwright, Storybook. The token check (ESLint) blocks arbitrary utility values, raw palette classes and literals in inline styles. CI fails on a component without a story | | As the brief's working rules require. |

**Constraints to respect:**
- **Vercel Hobby** is "personal or non-commercial" use only ([terms](https://vercel.com/terms)). Any monetisation means moving to Pro first. For that reason the byline naming the founder's other product is off in R1 (J21).
- **GitHub Actions:** scheduled workflows in a public repository are disabled after 60 days without activity ([docs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)). The weekly report commit keeps it active (bot commit counts: **unverified**), and the report flags any disabled workflow. Schedules start late under load, so freshness is always shown as measured, never as scheduled.

## 2. Repository layout

```
app/                 Next.js routes
components/primitives/ Primitives compatible with the founder's other product (Button, Tabs, Field, Menu, Row, RowList, Section, Surface, Line, EmptyState, Chip, Tag, Count, Mark, TextLink, Tooltip, Checkbox, Page, Toolbar)
components/          Job Board components composed of primitives (FilterRail, AskField, JobRow, Peek, …); catalogue in Storybook
styles/tokens.css    The only file with raw values: Tailwind 4 @theme, jb prefix, role names shared with the founder's other product
pipeline/adapters/   One file per applicant tracking system (ATS); each returns RawPosting[]
pipeline/core/       Normalise, classify, cluster, state machines, leases, snapshot, drain
db/                  Drizzle schema, migrations, the visible_postings view
eval/                Public part of the gold set (labels, titles, locations), runner, thresholds
docs/                Brief, research, concept, decisions, spec, architecture, status, reviews
.github/workflows/   ingest (matrix), scan, discover, report, purge, ci
```

## 3. Data model (Postgres, pipeline only)

| Table | Key columns |
|---|---|
| `companies` | id, name, canonical_domain (unique; merges the same company across ATSs), country, blocked, **logo_blocked** (bool, R7: hides the logo without hiding roles), **industry** (nullable; frozen enum, R8: AI & data · Banking & insurance · Consumer & retail · E-commerce · Education · Energy & climate · Fintech · Gaming & media · Government & public · Health · Logistics & mobility · Hardware & robotics · Software & SaaS · Travel & hospitality · Agency & consultancy; set once at discovery by the classifier, spot-checked by the founder; amended by J36), **logo_path** (our Blob copy of the company's own apple-touch-icon or largest declared icon, ≥ 64 px, else null → initials; J42), **logo_fetched_at**, **wikidata_id**, **founded**, **hq**, **size_band**, **website** (from Wikidata, CC0, matched on the official-website property against canonical_domain; refreshed monthly; J41) |
| `boards` | id, company_id, ats, slug, host, **tier** (§4.1), next_due_at, last_fetch_at, last_healthy_fetch_at, last_job_count, consecutive_failures, not_found_count, first_not_found_at, last_in_scope_seen_at, suspect_since, suspect_streak, lease_owner, lease_until, discovered_via |
| `fetches` | id, board_id, run_id, started_at, outcome (healthy · suspect · failed · not_found), http_status, job_count, error. **Kept 30 days** |
| `postings` | id, board_id, external_id (unique per board), url, apply_url, title_raw, location_raw, workplace_raw, employment_type_raw, salary_raw, department_raw, desc_excerpt (first 8,000 characters, raised from 2,000 so the J37 facts are reachable; internal only, never shown, deleted when the posting closes), desc_hash, **team_raw**, **requisition_id**, **locations_raw** (text[], feed order), **salary** (jsonb: min, max, currency, period), **ats_revision**, ats_posted_at (nullable), first_seen_at, last_seen_at, **lifecycle** (§4.2), miss_count, closed_at, input_hash, cluster_key |
| `company_cluster_state` | D15a: per company, the durable cluster-recompute debt (`retry_marked_at`, `retry_reason`) written in the observation's own transaction, and `computed_under` (the fields label of the last complete recompute) |
| `classification_negatives`, `policy_activations` | D10c: `(posting_id, version, input_hash)` outcomes of `out_of_scope` (proof the sweep saw the posting; never read by the view) and the append-only activation audit (version, previous_version, kind, evidence, report) |
| `role_taxonomy` | family, role, enabled. Only the design family is enabled in v1 (J17) |
| `classifications` | posting_id, version, input_hash, status (classified · pending), role_family and role (foreign key to `role_taxonomy`), **track** (ic · management · not stated, J35), **experience_years** {min, max}, **languages[]**, **visa** (sponsors · no · not stated), **relocation** (supports · no · not stated), **tools[]**, **remote_hours** (text, remote roles), **key_skills[]** (≤ 5, fixed vocabulary), **reports_to**, **portfolio** (required · case study · not stated), **interview_process** (text, stages and take-home), **equity** (offered · not stated), **apply_by** (date, nullable; J49), all extracted facts for the peek (J37), each with source and confidence, **summary** (one sentence in our own words, model-written, shown only above the confidence threshold) and **focus_tags[]** (J39), seniority (IC: junior · mid · senior · staff · principal; management: manager · head · director_plus), employment_type, work_mode, remote_regions[], **remote_countries[]** (ISO codes, for "Remote · from Netherlands", R8), countries[], city_ids[], salary {min, max, currency, period}, per-field source (rule or model) and confidence, cost_usd (no stored `is_current`: the current row is the one whose `version` equals `active_policy_version.version`, C6) |
| `recheck_requests`, `suggestions` | Drained from Redis. ip_hash is set to NULL after 7 days |
| `counters` | day, kind, key, n (drained from Redis; keys validated, §6) |
| `model_spend` | month, usd, calls |
| `geo_cities` | GeoNames subset |
| (R2) `alerts`, `alert_sends` | Email, filters, cadence, tokens, timestamps. `alert_sends` records which roles each digest contained |

**Indexes and extensions:** `unaccent` and `pg_trgm` are enabled. Indexes:
- `postings (board_id, lifecycle)`
- `boards (tier, next_due_at)`
- `classifications (posting_id, version)` unique; the current row is the one whose `version` equals `active_policy_version.version` (D1a, C6)
- `fetches (started_at)`, used by the purge

**The single visibility rule** is the view `visible_postings`, and the snapshot is built from it alone. A posting is visible when all of these hold:
- lifecycle = `open`;
- its **current** classification (the one whose `version` equals `active_policy_version.version`, C6) has status `classified`, its `input_hash` equals the posting's current `input_hash`, its role's family is `enabled` in `role_taxonomy`, and role confidence is at or above the threshold (`visibility_settings.min_role_confidence`, 0.8 to start);
- `board.last_healthy_fetch_at > jb_as_of() − 8 h` (`visibility_settings.board_max_age`; `jb_as_of()` is `now()` unless a pipeline or test session sets `jb.as_of`, D1b);
- the board's tier is `active` (§4.1: every visible posting comes from an active board), it is not `blocked_by_robots` (C2), and the company is not blocked.

D1b built the view with these conditions (`db/migrations/0003_visible_postings.sql`). The view exposes `verified_at` and `expires_at = verified_at + 8 h` for C1 and never the description excerpt. `field_policy` (AC-Q6) is not applied in the view: D10/D14a apply it.

Enabling a role family is a `role_taxonomy` update plus one backfill scan, with no schema change (J17).

## 4. Ingestion pipeline: states first

### 4.1 Board tier and health (two separate dimensions)

**Tier** (what we fetch and how often):

```
candidate ──healthy fetch──▶ watching ──possibly-in-scope title seen──▶ active
                               ▲  ▲                                       │
                               │  └──────── any job appears ── dormant ◀──┘ no in-scope role 180 d
                               └─ no jobs 180 d ─▶ dormant ── possibly-in-scope title ──▶ active
any tier ── not_found on 2 fetches ≥ 24 h apart ──▶ gone (never fetched again; its postings close)
```

| Tier | Fetch | Cadence (nominal) |
|---|---|---|
| active | Index first, then full detail only for new or changed jobs (§4.4) | Every 2 h |
| watching | Index (titles) only | Daily |
| dormant | Index only | Weekly |
| candidate | Full, once | At discovery, retried daily up to 3 times |
| gone | Never | n/a |

When a watching or dormant board shows a possibly-in-scope title, it is promoted to **active in the same run** and fetched in full. That's why every visible posting comes from an active board.

**Health** is derived from `last_healthy_fetch_at` and is not a tier, so there is no state to restore.
- **Unreachable:** a board with no healthy fetch for more than 8 h. Its postings drop out of the view automatically.
- **Retry with backoff:** a failing board is still selected by its own tier's workflow, with `next_due_at` backing off 2 h, then 6 h, then 24 h.

**404 or 410 only:** these increment `not_found_count` (and set `first_not_found_at`). 5xx errors and timeouts never do.

### 4.2 Posting lifecycle and classification are separate

```
open ──healthy miss──▶ missing ──healthy miss──▶ closed
 ▲ ◀────seen again──────┘                          │
 └──────────────seen again (reopened, same id)─────┘
```

- **Misses** apply to every non-closed posting, classified or pending.
- **Classification** runs when a posting is new or its `input_hash` changes (title, location, workplace or description edited), and for every non-closed posting on a version bump.
- **Version bump:** the new version is written alongside the old one. the pointer `active_policy_version` flips only once the full new version exists and is validated (C6), so the site never drops to zero during a re-classification.
- **Re-classification** uses the stored `desc_excerpt`, so no re-fetch is needed.
- **pending** happens **only when the role itself is uncertain** and the model is unavailable or capped. Pending postings are never shown. Other uncertain fields become "Not stated" and the posting is shown.
- **Closed** postings return 410 on their facts page for 90 days, then are deleted. Their `desc_excerpt` is deleted at closing.

### 4.3 Fetch outcomes (the only input that may change lifecycle)

- **failed:** any network error, timeout, parse failure, **any page error in a paginated feed, or a page total that disagrees with the reported total** (Workday, SmartRecruiters). Lifecycle never changes.
- **not_found:** HTTP 404 or 410 on the board itself. Lifecycle never changes, and it feeds the `gone` rule.
- **suspect:** a drop to 0 jobs from any non-zero count, or a drop of more than 50% from a count of 4 or more. No misses are applied.
- **Accepting a suspect count:** the board's count is taken as real only when **3 consecutive fetches spanning at least 6 h** return it. Their misses are then applied normally (missing, then closed on the next healthy miss).
- **healthy:** everything else.

### 4.4 Throughput, concurrency and idempotency

**Index-then-detail:**
- **Greenhouse:** list without content (it has `updated_at`); fetch `jobs/{id}` content only for new or updated jobs.
- **Workday:** the paginated list, then the detail endpoint for new jobs only.
- **Lever, Ashby, Recruitee, Personio:** return full data in one call.

**Sharding:** `ingest` is a matrix of N parallel jobs (N = 4 to start), and each claims boards whose `hash(board_id) mod N` matches. Budget per shard: 15 min.

**Leases:**
- A claim is `UPDATE … SET lease_owner = run, lease_until = now() + 30 min WHERE lease_until IS NULL OR lease_until < now() … RETURNING`.
- **Network and model calls happen outside any transaction.**
- Each board's commit is one transaction **fenced by `WHERE lease_owner = $run AND lease_until > now()`**. If the fence fails, the run discards its work for that board.

**Idempotency:**
- Postings are upserted by (board_id, external_id).
- Classifications are keyed by (posting_id, version) (D1a: a changed `input_hash` under the same version updates the row; the hash is also compared by the view, C6).
- A replay of the same feed changes nothing.

**Publish:** every run ends by rebuilding the snapshot from `visible_postings`, uploading it to Blob, and calling the web app's authenticated revalidate endpoint. This happens on every run, changed or not, so the snapshot's age is the time since the last run.

### 4.5 Clustering (rewritten 2026-12-23 to match C4 and the built code, `pipeline/clustering/`; the old key `company + title + desc_hash + work_mode + salary` is dropped)

- **A card is a cluster of open (and missing) postings of ONE company**; `postings.cluster_key` = `c{smallest posting id of the cluster}` (ids are bigint text), NULL for closed postings. A posting that merges with nobody has its own `c{id}`.
- **Merging needs corroborated identity, never equal text alone** (not even on the same board; templated siblings stay separate). An edge exists only with (a) the same trimmed `requisition_id` on two DIFFERENT boards of the company, or (b) the same normalised https apply target (host without `www.`, no port, no fragment, only allow-listed id query keys, unknown query keys or duplicates give no target; a posting-specific discriminator is required: a kept id key or a digit in the last path segment) AND equal cleaned titles.
- **On every edge:** equal work mode (blank = not stated, equal only to not stated), equal salary (structured numbers compared exactly, else the normalised `salary_raw`, else both none), and a non-empty description on both (the shared blank rule). Components of the edge graph are therefore consistent.
- **Cost and writes:** linear (indexes by requisition id and by target, no pairing); `recomputeCompanyClusters` runs per company in one transaction under an advisory lock, writes only changed rows with `FOR NO KEY UPDATE ... SKIP LOCKED` and reports `deferred` rows for a retry (D15a).
- **One card per cluster:** the card lists the locations (`postings.locations_raw`, feed order; one key `{member}:{loc_hash}` per location) and the facts page lists each location with its own apply link. **Facet counts** count distinct clusters of the members that pass at request time (`countCards` over `visible_postings`; a visible row with no key counts as `u{id}`).

### 4.6 Classification

- **The taxonomy is role-agnostic** (J17). Rules and the model assign a family and a role. Only enabled families are kept and shown.
- **Rules first.** The model is called only for fields the rules return as `uncertain`. It receives the title, location, workplace fields and `desc_excerpt`, and returns strict JSON.
- **Confidence:** each field returns a value and a confidence. Below the threshold (0.8 to start, tuned on the dev split) it reads "Not stated".
- **Spend guard:** before every call, check `model_spend` against **$5 a month** (one number everywhere). A hard limit is also set in the Anthropic console.
  - **Reserve (R9):** $3 of the $5 is reserved for core role classification. Optional calls (J37/J49 extracted facts, J39 summary and focus tags, J36 company industry) stop once the month's spend reaches $2, and core classification never waits on them.
  - **Two calls, not one:** core classification reads only the title, department, team, location and workplace fields (~300 tokens). The optional extraction call reads the 8,000-character excerpt. Lead reconciliation (D10a, 2026-12-23): the "Rules first" bullet above also lists `desc_excerpt` for the core call; the rule is that the core call starts without it, and the D13 brief may add a short excerpt only for the `uncertain` results that need it (web design, hybrid engineering, a bare "Researcher"), inside the spend guard.
  - **Rules output (D10a):** `classifyRole` returns `in_scope`, `uncertain` or `out_of_scope` (`pipeline/classifier/`, version label `ROLE_RULES_VERSION`). Only `uncertain` goes to the model and becomes a `pending` classification; `out_of_scope` writes no `classifications` row (D10c); eligibility also needs the role to be enabled in `role_taxonomy` and the confidence to reach `visibility_settings.min_role_confidence` (D10c reads both, the classifier reads neither).
- **Summaries and derived text (J39, R6):**
  - They run only for sources whose `ats_terms.allow_summary` is true. It is false until each source's terms check passes, so the default is no summary.
  - **PII:** emails, phone numbers and personal names (recruiter sign-offs) are stripped from the excerpt before any model call.
  - Anthropic is listed as a processor in AC-B2.

**Runner notes (D15a, 2026-12-24).** Polls are always a full fetch: no adapter has an index-only depth, so §4.1's "index only" cadence for watching and dormant boards is not built (Greenhouse's index-then-detail is the only partial case). The runner keeps the ACTIVE label and staged candidates current per board; a version backfill is the full `sweepVersion`. "Publish" (§4.4) is D14a and D17, not the runner.

### 4.7 Adapters and source terms

**Order:** Greenhouse · Lever (global and EU hosts) · Ashby · Recruitee · Personio XML · Workable · Teamtailor · SmartRecruiters · Workday.

**Gate:** each adapter's Phase 4 row starts with a recorded **terms + robots.txt + live endpoint check** in `docs/research.md` §2.1. An ATS whose terms or robots.txt disallow our use is deferred, not built.

**robots.txt rules:**
- The robots.txt that governs is the one of **the host we request** (for example `boards-api.greenhouse.io`).
- For tenant hosts (Workday `*.myworkdayjobs.com`, Workable subdomains), it is the tenant's own robots.txt.
- Results are cached for 24 h. A Disallow on our path skips the board and logs it.

**Etiquette:**
- At most 4 concurrent requests per host.
- 20 s timeout, and 2 retries with backoff.
- A generic User-Agent naming the site and its /about URL.

### 4.7b Company enrichment (J41, J42)

It runs once at discovery and then monthly. Each company needs two polite requests: the company's home page (for icon links) and a Wikidata query.
- **Logo:** fetched from the company's own site, robots.txt respected, stored in Blob and served from there. The visitor never contacts a third party.
  - **Hardening (R7):** raster only, and SVG is never stored. Each logo is re-encoded to PNG/WebP at ≤ 256 px and ≤ 100 KB.
  - **Fetching (R7):** HTTPS only; no private or loopback IPs (SSRF guard); no redirects off the company's domain; 5 s timeout.
  - **Display:** logos show only while the legal check passes and `logo_blocked` is false.
- **Wikidata facts:** used only on an exact website match. Otherwise the fields stay null and the page shows "Not stated".
- **Cost:** no paid services ($0).
- **Unverified:** Wikidata coverage of small companies (expected low), and the legal check on showing logos to identify companies.

### 4.8 Discovery

**Sources:**
- Open slug lists.
- The Common Crawl URL index, matched against ATS URL patterns.
- Approved suggestions.
- A seed list curated by the founder and agents.

**Company merging:** companies are merged by `canonical_domain`, so two ATS boards of one company show as one company with two boards.

## 5. Acceptance criteria: freshness, classification, pipeline

**Freshness**
- **AC-F1** A posting missing from one healthy fetch moves to `missing`, which is not visible, in that run. Missing from two consecutive healthy fetches, it closes, with `closed_at` set to the second fetch's time. This applies whatever its classification status.
- **AC-F2** A posting is visible only if its board had a healthy fetch in the last 8 h. "Checked {age} ago" is computed in the browser from the ISO time of that fetch. Server-rendered HTML carries the absolute time as a fallback.
- **AC-F3** Failed and not_found fetches never change lifecycle. Suspect fetches apply no misses until accepted under §4.3. Tests cover:
  - a partial Workday pagination;
  - an empty 200 from a 10-job board for 4 h, after which nothing closes;
  - a 1-job board returning 0 once.
- **AC-F4** A posting seen again after `missing` or `closed` returns to `open` with the same id, and the reopening is logged.
- **AC-F5** Each week a script samples 50 visible postings and verifies each one **through the ATS's own single-job API**, or, where no single-job endpoint is recorded, one fresh read of the board's own public list (`board_list`, weaker; no headless browser, no HTML scraping, J109; C7 amendment bs). A separate human checklist spot-checks 10. The target is at least 98% open.
- **AC-F6** A recheck request is handled by the next scheduled run that covers its board (at most about 3 h). The page promises "within a few hours", never a time we can't guarantee.
- **AC-F7** If the snapshot is older than 6 h, the results page shows a "Data delayed, last update {time}" banner. Postings past the 8 h cutoff are filtered out at request time against the current clock. The banner is a distinct state from "no roles match".

**Classification**
- **AC-Q1** The rules are deterministic and versioned. A version bump re-classifies every non-closed posting from stored inputs. the active version flips in one transaction (C6), and the visible count never drops by more than 5% during a bump (test).
- **AC-Q2** The model is called only for `uncertain` fields. The $5 monthly guard runs before each call.
- **AC-Q3** The gold set has 300 postings (J7), split into 200 dev and 100 held-out test. Labels, titles, locations and posting references are public in `eval/`. Description excerpts live in a private store (a database table read with a CI secret), never in the repository (J3).
  - Rules-only eval runs on every pull request, forks included.
  - The model eval runs on trusted branches only, capped at $0.50 per run inside the monthly guard.
  - Pass lines on the **test split**: role precision ≥ 0.97, role recall ≥ 0.90, seniority ≥ 0.85, work mode ≥ 0.95, remote region ≥ 0.90. A metric within one item of its line counts as a warning, not a failure.
- **AC-Q4** A field below its confidence threshold displays "Not stated". A posting whose role is uncertain is never shown.
- **AC-Q5** Each week, 50 visible postings are reviewed by a human for scope. The target is at least 97% in scope.
- **AC-Q3b (R6, R8)** The gold set also labels:
  - **Fields:** track, industry, the J37/J49 extracted facts, focus tags and remote countries.
  - **Pass lines on the test split** (proposed, tuned in Phase 4): track ≥ 0.95 and industry ≥ 0.85 accuracy; each extracted fact ≥ 0.90 precision, with recall reported.
  - **Summaries:** 50 checked by a human for faithfulness, with zero tolerance for an invented fact. Any invented fact switches summaries off.
- **AC-Q6** Stop lines, one per model-assisted field (role, seniority, work mode, remote region): if the model doesn't raise that field's score by at least 2 points over rules alone on the test split, the model is switched off for that field.

**Pipeline**
- **AC-P1** Each adapter passes fixture tests: empty board, 404, 5xx, malformed body, pagination with a failing page, the Lever EU host, and an external_id change on a repost.
- **AC-P2** The gate and etiquette in §4.7 hold. An adapter without a recorded terms check is not merged.
- **AC-P3** No board is processed by two runs at once, and a run whose lease expired commits nothing. Tested with two concurrent runs and an artificially expired lease.
- **AC-P4** Running the same fixtures twice changes no state on the second run.
- **AC-P5** Each run writes a summary. The weekly report lists boards unreachable for more than 24 h, disabled workflows, and Actions minutes used.
- **AC-P6** A board becomes `active` only when a possibly-in-scope title appears. It stays active while an in-scope role was seen in the last 180 days.
- **AC-P7** Each ingest shard finishes within 15 min. At the model cap, runs continue rules-only (AC-Q4).
- **AC-P8** The site serves a new snapshot within 5 min of a run's end.
- **AC-P9** Purge: `fetches` older than 30 days are deleted; `ip_hash` older than 7 days is set to NULL; closed postings older than 90 days are deleted; salts older than 7 days are deleted.

## 6. Metrics (J9) without identifiers

All metric writes go to Redis through one edge route that validates every key, then the pipeline drains them into Postgres.

| Metric | Increments | Key rule |
|---|---|---|
| Views | `view:{day}:{region}` | Region must be one of 6 enum values |
| Clicks | `click:{day}:{posting}` | Posting must exist in the current snapshot |
| Alert interest | `alert:{day}:{filter-hash}` | Hash of the canonical, validated filter set. At most 1,000 distinct keys a day |
| Returns | J14 (§ AC-M5 in the spec) | |

Writes are rate-limited per salted IP hash (60 a minute), and known bots are skipped.

**Cost per user** = monthly cost ÷ monthly results views, reported weekly.

## 7. Monthly running cost (estimate)

| Item | Basis | Estimate |
|---|---|---|
| Vercel Hobby | Free; the snapshot is read from Blob (quota **unverified**) | $0 |
| Upstash Redis | Free tier (limits **unverified**): about 3 commands per view or click | $0 up to the free limit |
| Neon free | Pipeline only: 4 shards × 12 runs a day × about 5 min, plus scans, at 0.25 CU ≈ 20–30 of 100 CU-hours | $0 |
| GitHub Actions | Ingest 4 × 12 × 15 min, plus scan, discover, report, purge and CI, ≈ 25,000 min a month. Free for public repositories (**unverified**; checked in the spike) | $0 |
| Classifier, core (role) | ~150 new postings a day × ~300 input + 50 output tokens ≈ $0.2 a month; version-bump backfills ≈ $0.2 each | ≈ $0.5 (inside the $3 reserve) |
| Extraction + summary + tags (J37, J39, J49) | ~150 new in-scope postings a day × ~2,000 input (8,000 characters) + ~400 output ≈ $1.8 a month; first backfill of ~5,000 postings ≈ $2 once (**unverified**: volumes and Haiku pricing, rechecked in the Phase 4 spike) | ≈ $2 (stops at $2 of spend, R9) |
| Company industry (J36) | ~20 new companies a month × ~500 tokens | < $0.05 |
| CI model eval | Capped at $0.50 a run, on trusted branches only | ≤ $0.50 |
| Blob storage and egress (snapshots, detail blobs, logos) | Results blob ≈ 200 KB gzipped; detail blobs ≈ 2 KB each; logos ≤ 100 KB each, cached immutable. Inside the Hobby quota (**unverified**) | $0 |
| **Total** | Models are hard-capped at $5 by the guard, plus the domain at about €1–3 | **S2 (research §6.2, 2026-12-25): expected €10.57, worst case €15.18 a month, tax included (the domain `.so` is €7 to €9 a month, not €1–3). Hard cap €16 (J148, raised from €10 in J5)** |

## 8. Security and privacy

**Secrets** live only in GitHub Actions and Vercel settings. The web functions hold no database credentials at all: only the Blob read path and a Redis token scoped to the metric and request keys.

**Personal data:**
- **Salted IP hashes** for rate limits. The salt is random, rotated daily, and deleted after 7 days. Hashes are nulled after 7 days (AC-P9).
- **The location header** is used only to choose the default region, never stored.
- **R2** adds alert emails.

The `/about` privacy notice carries the GDPR Art. 13 information (spec AC-B2).
