# Job Board: product spec (Phase 2)

Date: 2026-12-19. Status: **v2, signed by the founder (J23). The red-team findings are applied (`docs/reviews/phase2-redteam.md`).**

**Sources:** `docs/concept.md` (decisions J1–J9) and `docs/research.md`. Architecture, data and cost are in `docs/architecture.md`.

Acceptance criteria carry IDs, and Phase 4 build rows cite them.

## 1. Scope of the first release (R1)

R1 is the **minimal public page** (J6):
- a results page;
- a job facts page;
- a coverage page;
- an about and privacy page;
- the measurement needed for J9.

**Not in R1:**
- alerts (designed in §5 so nothing blocks them later);
- accounts;
- SEO landing pages;
- a UI language other than English;
- employer posting;
- job boards as sources;
- sorting by salary.

## 2. Information architecture

| URL | Page | Purpose |
|---|---|---|
| `/` | Results | Home and search in one: filters, summary line, cards |
| `/jobs/{id}-{slug}` | Job facts | Extracted facts, freshness receipt, link out. Closed state |
| `/out/{id}?loc={n}` | Redirect | Counts a click-out, then sends a 302 to the original posting for that location |
| `/companies` | Coverage | Every tracked company: hiring system, last check, open roles. "Suggest a company" form |
| `/about` | About | How it works, sources, freshness rules, what we don't do, privacy notice |
| (R2) `/alerts/confirm`, `/alerts/unsubscribe` | Alerts | Double opt-in confirmation and one-click unsubscribe |

**State in the URL.** All state lives in the URL query, so every view can be shared, and the query holds no personal data.

**Region and caching.** A request to `/` without a `region` parameter is internally rewritten by middleware to one of 6 region buckets (5 regions plus `all`). Each bucket is cached separately, so a cached page never shows another visitor's region.

**Indexing.** `robots.txt` disallows URLs with parameters. Only `/`, the facts pages of open jobs, `/companies` and `/about` are indexable.

## 3. Journeys

- **J-A First visit.** A designer arrives from a community link at `/`.
  - They see their region preselected as a removable chip ("Region: Europe · from your location"), the summary line and the newest roles.
  - They narrow by level and work mode, and every option shows a count.
  - They open a card's facts page, or click "Apply at {company}", which goes through `/out/{id}` to the original posting.
- **J-B Shared link.** They arrive at `/?role=research&mode=remote&remote_from=eu`. The same filters render, with no region override.
- **J-C Stale link.** They open `/jobs/{id}` for a closed job.
  - They see "Closed on {date}" and no Apply button, plus up to 4 similar open roles.
  - The page returns HTTP 410.
- **J-D Report closed.** On a facts page they press "This job is closed?".
  - The job is queued for a recheck.
  - They see "Thanks, we'll check it at the source within a few hours."
  - The listing is never removed on a report alone.
- **J-E Suggest a company.** On `/companies` they paste a careers URL and send it. They see "Thanks. We'll add it if it posts roles we cover."
- **J-F (R2) Alert.** On results they press "Email me new roles like these".
  - **In R1:** a counted button that says alerts are coming soon and collects nothing (J9).
  - **In R2:** an email field and a privacy note, then a confirmation email, then a daily or weekly digest, each with one-click unsubscribe and the freshness receipt.

## 4. Pages

### 4.1 Results (`/`)

**Filters.** *Amended by J34–J36 (2026-12-19).* These appear in a collapsible rail, in this order. Each is multi-select unless noted. Option counts use disjunctive faceting: an option's count applies every *other* active filter, and counts are of distinct cards (clusters).

| Filter | Values |
|---|---|
| All roles | A row that clears every filter and shows the total |
| Remote | Work mode: On-site · Hybrid · Remote · Not stated. "Remote open to": Anywhere · {region} · {country} · Not stated, which applies to remote roles only and is never guessed |
| Salary published | A toggle |
| Country | Region (single choice, the default view): Europe · North America · Latin America · Asia-Pacific · Middle East & Africa · Anywhere. Then the countries in that region |
| City | The cities of the chosen countries |
| Role | The roles of enabled families (J17). v1 has the design family: Product design · UX/UI · Interaction · UX research · Content design / UX writing · Design systems · Service design · Design ops (design leadership becomes a level, J35) |
| Industry | About 15 company-level industries, plus Not stated (J36) |
| Level | Individual contributor: Junior · Mid · Senior · Staff · Principal. Management: Manager · Head · Director+. Plus Not stated. Each section can be picked whole (J35) |
| Type | Full-time · Part-time · Contract · Internship · Not stated |
| Date posted | 24 h · 3 d · 7 d · 30 d · Any (single choice) |
| Source | The hiring system the posting came from |
| Search | Free text over title and company |

**How Region and Remote from combine:**
- **Region alone** matches on-site and hybrid roles located in the region, plus remote roles that are open to that region (a remote-from value covering it, or Anywhere).
- **Region plus Remote from:** Remote from narrows the remote roles only.
- **Remote roles with eligibility "Not stated"** match a region only by their listed location.

**Posted date.** "Posted" uses the employer's posted date when the feed gives one, otherwise our first-seen date. The card says which: "Posted 3 d ago" or "First seen 3 d ago".

**Sort.** Newest first, by the same date. Salary sort is out of R1, because salaries arrive in mixed currencies and periods.

**Summary line.** *Amended by J33 O1 (2026-12-19):* there is no sentence of counts under a title. The list header reads "Roles {n}", then one line without numbers: "Every role here was checked at its source in the last 8 hours. When a posting doesn't say something, it reads “Not stated”." The line is true by construction, through the 8 h cutoff (AC-F2). Counts live where they act, on the filter options (including Posted and Salary). Freshness shows per row. See `docs/design-system.md` AC-K2 and AC-K3.

**Card:**
- Title as published by the employer.
- Company.
- Location and work mode.
- Remote-eligibility chip.
- Level.
- Salary, if published, in the original currency and period.
- Posted or first-seen date (relative).
- Freshness receipt: "checked {age} ago" (computed in the browser).
- A "Posted 60+ days ago" label when it applies.

**Merged postings:**
- **The card** lists the locations ("Berlin, London +2"), with the location that matches the active filter first.
- **Apply** opens the posting for that location.

**States:**
- **Empty:** "No roles match. Widest filter to drop: {filter} ({count} roles)."
- **Data delayed:** when the data is older than 6 h, a banner reads "Data delayed, last update {time}", and roles past the freshness cutoff are hidden (AC-F7). It is distinct from the empty state.
- **Error:** the data can't be loaded. A plain message, with no stale roles shown.

### 4.2 Job facts (`/jobs/{id}-{slug}`)

- **Facts:** every card field, plus the extracted facts of J37 (experience, languages, visa, relocation, working hours for remote roles, tools named) and a company block (industry, other open roles), plus:
  - department or team, if published;
  - employment type;
  - hiring system;
  - "first seen {date}".
- **Locations:** one row per location, each with its own "Apply" link through `/out/{id}?loc={n}`. There is also a "This job is closed?" action.
- **Company block (J41):** industry, founded, headquarters, size (Wikidata, CC0, credited), the company website and a "Reviews on Glassdoor ↗" link. Glassdoor has no API (closed in 2025), and its data is never shown or scraped.
- **Logos (J42):** each company's own site icon, self-hosted, in rows, facts and coverage; grey initials when missing.
- **Similar roles:** up to 4, matched on role, level and region.
- **No copied description** (J3). A single line reads "Full description on {company}'s site." *Amended by J39:* one model-written summary sentence in our own words, labelled "Summary by Job Board, from the posting" and shown only when confident, plus 2–3 focus tags. **Before launch,** each source's terms are checked for derived summaries (unverified).
- **No JobPosting structured data** in R1.

### 4.3 Coverage (`/companies`)

- **Table:** company, hiring systems, country, open roles in scope, last checked, and status:
  - **Active:** fetched in the last 8 h.
  - **Checking:** a candidate board.
  - **Unreachable:** no healthy fetch for more than 8 h.
- **Search:** by company name.
- **Suggest form:** URL (required) and an optional note. It is protected by a honeypot field and a limit of 5 per IP hash per day.

### 4.4 About (`/about`)

- **How it works:** sources, check cadence, what "checked" means, how closed jobs are removed.
- **Exclusions:** no LinkedIn, and no copied descriptions.
- **Data credits:** GeoNames (CC BY 4.0) and Wikidata (CC0, company facts, J41).
- **Privacy notice:** the GDPR Art. 13 disclosures (AC-B2).
- **Footer:** no byline naming the founder's other product in R1 (J21 removes it until the founder's other product launches or the site moves to Vercel Pro).

## 5. Alerts (R2, designed now)

- **Alert:** a saved results query, sent daily or weekly.
- **Signup:** double opt-in. The confirmation link expires after 48 h, and an unconfirmed address gets no further emails.
- **Each email:**
  - only roles first listed since the last send;
  - each role rechecked at the source within 2 h before sending;
  - "Closed since your last email" for roles **included in a previous email to this person** (from `alert_sends`, not click tracking);
  - a one-click unsubscribe (a link plus the List-Unsubscribe header);
  - a link to edit the filters.
- **Data:** the email, filters, cadence and timestamps are stored, and deleted 30 days after unsubscribing.
- **Limit:** the free email tier allows 100 emails a day (Resend; **unverified** beyond its docs). R2 must cap signups or move to a paid tier first.

## 6. Acceptance criteria

### Results

- **AC-R1** `/` renders with no account, cookie or consent prompt. First load with 50 cards is under 1.5 s LCP on a mid-range phone over 4G (Lighthouse mobile).
- **AC-R2** Every filter value round-trips through the URL. Reloading a URL gives the same results.
- **AC-R3** Option counts equal the number of cards that option would show, given the other active filters. Options with zero results show "0" and are disabled, not hidden.
- **AC-R4** Default region:
  - It comes from the request's country only when the URL has no `region` parameter. The chip says it came from location and can be removed.
  - An unknown country means Worldwide (`region=all`).
  - A cached response for one region bucket is never served to another (test with two countries).
- **AC-R5** Results show only postings in `visible_postings` (open, in scope, fresh: AC-F2). Ordering is stable, with ties broken by id.
- **AC-R6** Merged cards follow `docs/architecture.md` §4.5:
  - Postings with an empty description are never merged.
  - Postings with different work modes or salaries are never merged.
  - Apply opens the posting for the location that matches the active filter.
- **AC-R7** Narrow widths: at 320 px there is no horizontal scroll, and filters move into a full-screen sheet with "Show {n} roles".
- **AC-R8** Text search on title and company is case- and accent-insensitive ("diseñador" = "disenador").
- **AC-R9** The empty, loading, error and data-delayed states each exist in the component catalogue.
- **AC-R10** Region and Remote from combine as defined in §4.1, with tests for:
  - an on-site Berlin role;
  - a remote-EU role;
  - a remote-anywhere role;
  - a remote role with "Not stated" eligibility.

### Job facts

- **AC-D1** An open job shows every fact. Each location's "Apply" points to `/out/{id}?loc={n}`.
- **AC-D2** A closed job returns HTTP 410 (cached at most 1 h) and shows the closed date and up to 4 similar open roles. It has no Apply button.
- **AC-D3** An unknown id returns 404.
- **AC-D4** "This job is closed?" creates a recheck request. Duplicates within an hour for the same job are merged. Limit: 10 per IP hash per day.
- **AC-D5** Fields we don't know read "Not stated". Nothing is inferred on screen unless the classifier marked it at or above the confidence threshold (AC-Q4).

### Click-out and metrics (J9)

- **AC-M1** `/out/{id}` resolves the target from the snapshot and responds with a 302 in under 300 ms at the 95th percentile.
  - **It never touches Postgres.** The click counter is written to Redis.
  - Known bot user agents are not counted.
  - An id not in the snapshot redirects to the facts page.
- **AC-M2** A results view sends one anonymous beacon (no identifier) that increments the (day, region) view counter. Keys are validated against fixed enums (architecture §6).
- **AC-M3** The R1 alert button increments the (day, filter-hash) interest counter and shows "Alerts are coming soon." It has no email field.
- **AC-M4** The weekly report is a markdown file written automatically by the pipeline. It gives:
  - views, click-outs and clicks per view;
  - alert interest;
  - the automated freshness sample (AC-F5);
  - unreachable boards and disabled workflows (AC-P5).

  The human samples (AC-F5's 10 spot checks, AC-Q5's 50 scope reviews) are a separate checklist file that the founder or an agent fills in.
- **AC-M5** Return visits (J14):
  - **Storage:** localStorage holds the first-visit date and the last day a count was sent, with no identifier.
  - **Counting:** a visit counts as "returning" only when today is after the first-visit date and is within 14 days of it. It is sent at most once a day.
  - **Gate:** the feature ships only after the legal check passes. If it fails, J9 criterion 3 is dropped (J20 O1).
  - **Fallback:** the page works fully when storage is blocked.

### Coverage

- **AC-C1** Each company's last-checked time equals its board's last healthy fetch. Status follows the 8 h rule in §4.3.
- **AC-C2** Suggestions are stored with status "new". The form survives a basic bot (honeypot) and enforces its rate limit.

### About and privacy

- **AC-B1** `/about` states the sources, the check cadence, the freshness rules and the exclusions in plain words.
- **AC-B2** The privacy notice gives the GDPR Art. 13 information:
  - **Controller and contact:** who runs the site and how to reach them.
  - **Data processed and why:** salted IP hashes (rate limits, legitimate interest), the request's country (default region, not stored), the local first-visit marker (J14), and suggestion text.
  - **Retention:** IP hashes 7 days; suggestions until handled.
  - **Processors:** Vercel, Upstash, Neon, GitHub, and Anthropic (model calls on posting text, after personal data is stripped; J39, R6).
  - **Rights:** the visitor's rights and the right to complain to a supervisory authority.

  The legal check (J14) reviews this text too.

### Freshness, classification, pipeline

These are defined with their states in `docs/architecture.md` §4–§5: **AC-F1–F7**, **AC-Q1–Q6**, **AC-P1–P9**.

### Quality bar (all pages)

- **AC-A1** Accessibility: WCAG 2.2 AA contrast, full keyboard use of the filters and the sheet, visible focus, and labelled controls.
- **AC-A2** No raw colour, spacing or type values outside tokens (lint rule). Every shared component has a catalogue story.
- **AC-A3** Every bug found by hand gets an end-to-end journey test (Playwright) before its fix merges.
- **AC-A4** Theme choice (J203): a three-state control, System, Light and Dark. With no choice made, the default is System (`prefers-color-scheme`). A choice is stored only on the device (one local key with the three values), is never sent to the server, never appears in any request, log or metric, and identifies nobody; it is set only by the user's own action, like the J14 marker. The saved theme is applied before the first paint, with no flash of the other theme and with no layout shift, including on the first server-rendered response (inline script in `<head>` that sets `data-theme` on the root element; if storage is unavailable or throws, System applies and the control still works for the session). "System" removes the saved choice. The control is a labelled, keyboard-operable group (arrow keys, visible focus), announces the state, and works at 320 px. The legal check that J14 requires before launch also covers this stored value (L5).

## 7. Decisions for this phase

**Decided by me** (within the brief):
- The R1 interface language is **English only**. Job titles stay in their original language, and search matches both.
- The classifier is the cheapest current model, behind the spend guard.
- Salary sort is dropped from R1, and an employment-type filter is added.
- The site reads a published snapshot and never queries Postgres (red-team finding 2).

**Answered by the founder** (see `docs/decisions.md`):
- J12 O1: public repository.
- J13 O1: placeholder name (overtaken by J18).
- J14 O1: local-only marker, after a legal check.
- J15 O1: the founder is the user.

**Answered with the red-team results:**
- J20 O1: if the legal check fails, J9 criterion 3 is dropped.
- J21 O2: no byline naming the founder's other product for now.
- J22 O1: Upstash Redis on its free tier.
- J23 O1: Phase 2 signed.
