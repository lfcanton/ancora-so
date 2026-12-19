# Job Board: architecture (Phase 2)

Date: 2026-12-19. Status: **v2, signed by the founder (J23). The red-team findings are applied (`docs/reviews/phase2-redteam.md`).** The product side is in `docs/spec.md`. **(unverified)** marks vendor limits I could not confirm from a primary source. Phase 4 starts with a spike that checks every one of them.

## 1. Stack

| Part | Choice | Why |
|---|---|---|
| Web | Next.js (App Router, TypeScript) on **Vercel Hobby** | The founder's host (J5). |
| Read path | **The pipeline publishes a snapshot** (a compact JSON of every visible posting and every company row) to **Vercel Blob**. Web functions load it and filter, count facets and search in memory. Free Hobby quota is **unverified** | The site never queries Postgres. Neon's free compute (100 CU-hours a month, scale to zero after 5 min idle) would run out if every visit or click woke it. |
| Write path (web) | **Upstash Redis** (Vercel Marketplace, free tier **unverified**): counters, rate limits, recheck requests, suggestions. The pipeline drains them into Postgres each run | Keeps visitor traffic off Neon, and gives cheap rate limiting at the edge. J22 |
| Database | **Neon Postgres, free plan**: 1 GB per project, 100 CU-hours a month ([FAQ](https://neon.com/faqs/free-plan-limits-and-quotas)) | Used only by the pipeline. |
| ORM and migrations | Drizzle, with SQL migrations | Typed, and migrations are reviewable. |
| Pipeline | TypeScript in `pipeline/`, run by **GitHub Actions** in a public repository (J12). Ingest is sharded across a matrix of parallel jobs | Vercel Hobby cron runs at most once a day ([docs](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)). |
| Classifier | Claude Haiku 5.5 via the Anthropic API, at $0.10 / $0.50 per million input/output tokens (Anthropic model table as of 2026-11-03; recheck the pricing page in the Phase 4 spike) | The cheapest current model. The eval decides whether it stays (AC-Q6). |
| Places | GeoNames `cities15000` (CC BY 4.0) | Offline normalisation of countries and cities. |
| Email (R2) | Resend free: 100 emails a day, 3,000 a month ([docs](https://resend.com/docs/knowledge-base/account-quotas-and-limits)) | Enough for an alert pilot. |
| Quality | Vitest, Playwright, Storybook. ESLint and Stylelint rules against raw style values. CI fails on a component without a story | As the brief's working rules require. |

**Constraints to respect:**
- **Vercel Hobby** is "personal or non-commercial" use only ([terms](https://vercel.com/terms)). Any monetisation means moving to Pro first. For that reason the "by svolta" byline is off in R1 (J21).
- **GitHub Actions:** scheduled workflows in a public repository are disabled after 60 days without activity ([docs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)). The weekly report commit keeps it active (bot commit counts: **unverified**), and the report flags any disabled workflow. Schedules start late under load, so freshness is always shown as measured, never as scheduled.

## 2. Repository layout

```
app/                 Next.js routes and components (catalogue in Storybook)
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
| `companies` | id, name, canonical_domain (unique; merges the same company across ATSs), country, blocked |
| `boards` | id, company_id, ats, slug, host, **tier** (§4.1), next_due_at, last_fetch_at, last_healthy_fetch_at, last_job_count, consecutive_failures, not_found_count, first_not_found_at, last_in_scope_seen_at, suspect_since, suspect_streak, lease_owner, lease_until, discovered_via |
| `fetches` | id, board_id, run_id, started_at, outcome (healthy · suspect · failed · not_found), http_status, job_count, error. **Kept 30 days** |
| `postings` | id, board_id, external_id (unique per board), url, apply_url, title_raw, location_raw, workplace_raw, employment_type_raw, salary_raw, department_raw, desc_excerpt (first 2,000 characters, internal only, deleted when the posting closes), desc_hash, ats_posted_at (nullable), first_seen_at, last_seen_at, **lifecycle** (§4.2), miss_count, closed_at, input_hash, cluster_key |
| `role_taxonomy` | family, role, enabled. Only the design family is enabled in v1 (J17) |
| `classifications` | posting_id, version, input_hash, status (classified · pending), role_family and role (foreign key to `role_taxonomy`), seniority, employment_type, work_mode, remote_regions[], countries[], city_ids[], salary {min, max, currency, period}, per-field source (rule or model) and confidence, cost_usd, is_current |
| `recheck_requests`, `suggestions` | Drained from Redis. ip_hash is set to NULL after 7 days |
| `counters` | day, kind, key, n (drained from Redis; keys validated, §6) |
| `model_spend` | month, usd, calls |
| `geo_cities` | GeoNames subset |
| (R2) `alerts`, `alert_sends` | Email, filters, cadence, tokens, timestamps. `alert_sends` records which roles each digest contained |

**Indexes and extensions:** `unaccent` and `pg_trgm` are enabled. Indexes:
- `postings (board_id, lifecycle)`
- `boards (tier, next_due_at)`
- `classifications (posting_id) WHERE is_current`
- `fetches (started_at)`, used by the purge

**The single visibility rule** is the view `visible_postings`, and the snapshot is built from it alone. A posting is visible when all of these hold:
- lifecycle = `open`;
- its **current** classification has status `classified`, its role's family is `enabled` in `role_taxonomy`, and role confidence is at or above the threshold;
- `board.last_healthy_fetch_at > now() − 8 h`;
- the company is not blocked.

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
- **Version bump:** the new version is written alongside the old one. `is_current` flips per posting only once the new row exists, so the site never drops to zero during a re-classification.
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
- Classifications are keyed by (posting_id, version, input_hash).
- A replay of the same feed changes nothing.

**Publish:** every run ends by rebuilding the snapshot from `visible_postings`, uploading it to Blob, and calling the web app's authenticated revalidate endpoint. This happens on every run, changed or not, so the snapshot's age is the time since the last run.

### 4.5 Clustering

`cluster_key` = company_id + normalised title + desc_hash + work_mode + salary.

- **Normalising the title:** lowercase it, strip gender markers ("(m/w/d)", "(f/m/x)", "(all genders)"), strip a trailing location, and collapse whitespace.
- **No empty descriptions:** postings with an empty description never cluster. Their key is the posting id.
- **One card per cluster:** the card lists the locations, and the facts page lists each location with its own apply link.
- **Facet counts** count distinct clusters.

### 4.6 Classification

- **The taxonomy is role-agnostic** (J17). Rules and the model assign a family and a role. Only enabled families are kept and shown.
- **Rules first.** The model is called only for fields the rules return as `uncertain`. It receives the title, location, workplace fields and `desc_excerpt`, and returns strict JSON.
- **Confidence:** each field returns a value and a confidence. Below the threshold (0.8 to start, tuned on the dev split) it reads "Not stated".
- **Spend guard:** before every call, check `model_spend` against **$5 a month** (one number everywhere). A hard limit is also set in the Anthropic console.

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
- **AC-F5** Each week a script samples 50 visible postings and verifies each one **through the ATS's own single-job API**, or, where there is none, a headless browser check with per-ATS "closed" patterns. A separate human checklist spot-checks 10. The target is at least 98% open.
- **AC-F6** A recheck request is handled by the next scheduled run that covers its board (at most about 3 h). The page promises "within a few hours", never a time we can't guarantee.
- **AC-F7** If the snapshot is older than 6 h, the results page shows a "Data delayed, last update {time}" banner. Postings past the 8 h cutoff are filtered out at request time against the current clock. The banner is a distinct state from "no roles match".

**Classification**
- **AC-Q1** The rules are deterministic and versioned. A version bump re-classifies every non-closed posting from stored inputs. `is_current` flips per posting, and the visible count never drops by more than 5% during a bump (test).
- **AC-Q2** The model is called only for `uncertain` fields. The $5 monthly guard runs before each call.
- **AC-Q3** The gold set has 300 postings (J7), split into 200 dev and 100 held-out test. Labels, titles, locations and posting references are public in `eval/`. Description excerpts live in a private store (a database table read with a CI secret), never in the repository (J3).
  - Rules-only eval runs on every pull request, forks included.
  - The model eval runs on trusted branches only, capped at $0.50 per run inside the monthly guard.
  - Pass lines on the **test split**: role precision ≥ 0.97, role recall ≥ 0.90, seniority ≥ 0.85, work mode ≥ 0.95, remote region ≥ 0.90. A metric within one item of its line counts as a warning, not a failure.
- **AC-Q4** A field below its confidence threshold displays "Not stated". A posting whose role is uncertain is never shown.
- **AC-Q5** Each week, 50 visible postings are reviewed by a human for scope. The target is at least 97% in scope.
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
| Classifier | About 150 uncertain postings a day × (1,200 input + 150 output tokens) ≈ $1 a month, plus the CI eval and a one-off backlog of about $1 | ≈ $1–2 (guard $5) |
| Domain | J18 pending | ≈ €1–3 (**unverified**) |
| **Total** | | **≈ €2–5 a month expected. Hard cap €10 (J5)** |

## 8. Security and privacy

**Secrets** live only in GitHub Actions and Vercel settings. The web functions hold no database credentials at all: only the Blob read path and a Redis token scoped to the metric and request keys.

**Personal data:**
- **Salted IP hashes** for rate limits. The salt is random, rotated daily, and deleted after 7 days. Hashes are nulled after 7 days (AC-P9).
- **The location header** is used only to choose the default region, never stored.
- **R2** adds alert emails.

The `/about` privacy notice carries the GDPR Art. 13 information (spec AC-B2).
