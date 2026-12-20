# Job Board: Phase 1 research

Date: 2026-12-19. Status: draft for the founder. Every claim carries a source. **(unverified)** means I could not confirm it from a primary source, or it rests on a third party or an estimate.

## 0. Findings that change the plan

1. **A free, design-only aggregator built on ATS feeds already exists.** [UX Jobs](https://jobs.uxjobs.io/) lists about 4,089 live UX, UI and product design roles from about 2,450 companies across 43 sources (Ashby 766, Greenhouse 687, Workday 671, Workable 231, Teamtailor 203 and others). It is free for seekers and has run since 2009, first as an account on X. It is **US-heavy**: the US has 1,676 listings, against UK 364, DE 154, FR 103, ES 59 and NL 53. It has **no email alerts** (only a "coming soon" list) and **no freshness promise**: "Listings are gathered automatically and may be out of date or no longer open." (Read 2026-12-19 from its homepage and story page.) "Nobody does this" is false, so the plan needs a sharper edge: Europe depth, freshness we can prove, and alerts. → **J1**
2. **Vercel's free tier runs a cron job at most once a day** (Hobby: "once per day", ±59 min precision; [Vercel docs](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing), updated July 2026). That cannot back a freshness promise. We need an external free scheduler or Vercel Pro. (A Pro price of about $20/month is **unverified**.) → **J5**
3. **Showing the full job description is a real trade-off.** To appear in Google's job results, a page needs the full description, one job per page, and expired jobs removed. A link-out page with facts only gives up that channel but is safer and simpler (§2.3). → **J3**
4. **Europe's gap is local applicant tracking systems (ATS) and agencies, not Greenhouse.** Personio, Teamtailor, Recruitee, Workable, SmartRecruiters and JOIN carry much of continental Europe. Agencies and studios often post only on their own site or on LinkedIn (**unverified**, an inference from UX Jobs' source mix). Coverage work should start there. (After the founder pointed to Personio's docs, its public XML feed was confirmed on 2026-12-19. It carries seniority and years of experience, but no work-mode field.)

## 1. Does it already exist?

| Product | Model | Design-only | Europe | Alerts | Freshness | What it misses |
|---|---|---|---|---|---|---|
| [UX Jobs](https://jobs.uxjobs.io/) | Aggregates ATS feeds and a few boards. Free for seekers; sponsors pay | Yes | Partial: US-heavy; EMEA remote 168 | None ("coming soon") | Disclaimer only; a report link | Europe depth, alerts, proof that a listing is open, remote-from-where precision |
| [UI/UX Jobs Board](https://uiuxjobsboard.com/) | Employer-paid ($99 per post, live 45 days) | Yes | Filter exists; about 1 in 6 of a sample were in Europe | Weekly newsletter | Not stated | Volume (631 active), anything the employer didn't pay for |
| [WeLoveProduct](https://weloveproduct.co/) | Paid tier: free accounts get one weekly alert; daily alerts cost $17.95/month | No (product managers first; about 330 design roles by my category sum) | Has a Europe location page | Weekly free, daily paid | "Published in last 30 days" | Design focus; alerts sit behind a paywall |
| [Wellfound](https://wellfound.com/role/l/product-designer/western-europe) | Startup marketplace; account to apply | No | About 170 "product designer, Western Europe" | Yes, with an account | Shows recruiter activity | Startups only, needs an account |
| [Welcome to the Jungle](https://www.welcometothejungle.com/) (absorbed Otta, Jan 2024) | Employer-paid; 6,000+ companies (its claim) | No | Strong (FR, UK) | Yes, with an account | Many old pages read "no longer available" | Generic, search behind login |
| HiringCafe | Generic AI search over career pages | No | **unverified** | **unverified** | Claims several scans a day ([third-party review](https://jobright.ai/blog/hiringcafe-review-2026-features-pros-cons-and-alternatives/)) | Its site refused automated reads (403), so I couldn't check it directly. Generic |
| Dribbble Jobs, Behance, Coroflot, Krop | Employer-paid boards | Creative-wide | Mostly North America (per [roundups](https://careerfoundry.com/en/blog/ux-design/ux-job-boards/)) | Varies | Not stated | Volume, Europe |
| Working Nomads, Remotive, We Work Remotely, Himalayas | Remote boards and curators | No | Remote only | Yes | "Updated daily" | Onsite and hybrid work, design depth |
| LinkedIn, Indeed, Google Jobs, Adzuna | General aggregators | No | Yes | Yes | Mixed | The founder's complaint: about 50 relevant results among about 200 irrelevant ones |

**Verdict:** a free, design-only, Europe-first aggregator with **verified freshness and free alerts** does not exist as far as I could find. Its closest neighbour (UX Jobs) covers about 1,000 European roles (my sum of its country counts, **unverified**: the read was partial), has no alerts, and promises no freshness.

## 2. Sources

### 2.1 ATS public feeds (the core)

| ATS | Endpoint (public, no key) | Remote field | Dates | Salary | Terms found |
|---|---|---|---|---|---|
| Greenhouse | `boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true` | No (location text only) | `updated_at`, `first_published` | `pay_input_ranges` if the employer publishes it | None stated; "may be rate limited" ([docs](https://docs.greenhouse.io/job-board.html)) |
| Lever | `api.lever.co/v0/postings/{site}?mode=json` (EU: `api.eu.lever.co`) | `workplaceType` | None listed | `salaryRange` | README: published postings "may be scraped by third parties" ([repo](https://github.com/lever/postings-api)) |
| Ashby | `api.ashbyhq.com/posting-api/job-board/{name}` | `isRemote`, `workplaceType` | `publishedAt` | With `includeCompensation=true` | None stated ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)) |
| Recruitee | `{co}.recruitee.com/api/offers/` | `remote`, `hybrid`, `on_site` | created, published, updated | `salary` | None stated ([docs](https://docs.recruitee.com/reference/offers.md)) |
| SmartRecruiters | `api.smartrecruiters.com/v1/companies/{id}/postings` | `remote` boolean | `releasedDate` | Not in examples | Auth wording unclear ([docs](https://developers.smartrecruiters.com/docs/posting-api)) **(unverified)** |
| Personio | `{co}.jobs.personio.de/xml` (no auth mentioned). The Recruiting API needs a token issued per account, and its policy bars sharing that token with third parties, so the API is **not usable** by us. | **None** (text rules only) | `createdAt` (shown in the example, not the field table) | No | XML feed: none stated. API: Personio's [use policy](https://developer.personio.de/page/api-security-policy-and-api-use-policy). Fields include `seniority`, `yearsOfExperience`, `employmentType`, `schedule`, `office`, `department` and `jobDescriptions` (HTML) ([docs](https://developer.personio.de/docs/retrieving-open-job-positions)) |
| Teamtailor | `/jobs.rss` or `/jobs.json` per career site | **unverified** | **unverified** | **unverified** | Sources disagree on the format **(unverified)** |
| Workable | Documented API needs a token; the public widget endpoint is undocumented | `workplace_type` (API) | created, updated | `salary` | **unverified** |
| Workday | `POST {tenant}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs` | Text only | Relative ("Posted 3 days ago") | Rarely | Undocumented, used by third parties ([write-up](https://dev.to/udaninn/workday-job-boards-have-a-json-api-too-its-just-better-hidden-23fl)) **(unverified)** |

On terms: no ATS states terms for its public feed. Lever says outright that published postings are public. I read this as low risk, but it is **not legal advice**. We should follow each robots.txt, rate-limit politely, and identify our client with a generic User-Agent.

### 2.2 Boards with their own API (secondary, all with conditions)

- **Remotive:** attribution and a link back are required, listings are delayed 24 h, and its jobs may not be passed on to Google Jobs or LinkedIn ([API page](https://remotive.com/remote-jobs/api)).
- **Himalayas:** free, no key. Requires attribution and the `applicationLink` used unchanged. Its terms on redistribution conflict across sources ([docs](https://himalayas.app/docs/remote-jobs-api)) **(unverified)**.
- **Adzuna:** listings must be labelled "Jobs by Adzuna". Commercial use may need an agreement, and two versions of its terms disagree ([terms](https://developer.adzuna.com/docs/terms_of_service)) **(unverified)**.
- **Arbeitnow:** free, no key; its API terms are not stated ([blog](https://www.arbeitnow.com/blog/job-board-api)) **(unverified)**.
- **Excluded:** LinkedIn. Its User Agreement bans scraping, and hiQ ended under a permanent injunction in Dec 2022 ([Proskauer](https://newmedialaw.proskauer.com/2022/12/08/hiq-and-linkedin-reach-proposed-settlement-in-landmark-scraping-case/)). Also excluded: Indeed and Glassdoor (not evaluated; no plan to use them).

**Recommendation:** ATS feeds only for v1. Boards add duplicates and conditions for little gain in design roles.

### 2.3 How much of each description to show

Google's JobPosting rules ([docs](https://developers.google.com/search/docs/appearance/structured-data/job-posting)) require a "complete representation of the job" and one job per page. They allow no markup on list pages and require expired jobs to be removed or carry a past `validThrough`. A third-party site must keep the employer's title. An aggregator would likely compete with the employer's own canonical page. **Recommendation for v1:** show structured facts we extract (title, company, location, work mode, seniority, salary if published, posted date, last checked), plus a link to the original posting. No copied description, no JobPosting markup. Revisit in the growth side track. → **J3**

### 2.4 Coverage estimate (Europe)

- **Today's visible ceiling** (all estimates, **unverified**): UX Jobs about 900 to 1,100 European roles (UK 364, DE 154, FR 103, ES 59, NL 53, SE 48, PL 45, PT 32, plus others). Wellfound about 170 "product designer" roles in Western Europe. UI/UX Jobs Board about 100.
- **Our target:** 1,500 to 2,500 live European design roles once the European ATS above are covered. This is a guess to test, not a promise. The **real denominator is unknown**: LinkedIn counts can't be measured without breaking its terms.
- **Discovery** (in order):
  1. Open slug lists: [open-jobs-data](https://github.com/ConorsCode/open-jobs-data), and [LastRound AI datasets](https://datahub.io/lastroundai-hiring-data/lastroundai-hiring-data) (CC BY 4.0).
  2. Common Crawl index scans for ATS URL patterns. One project claims about 95k company IDs ([job-board-aggregator](https://awesome.ecosyste.ms/projects/github.com%2Ffeashliaa%2Fjob-board-aggregator)) **(unverified)**.
  3. A seed list of design-led European companies and agencies.
  4. Search-engine queries such as `site:jobs.personio.de "UX"`.
  5. A public "suggest a company" form.
- **Upkeep:** scan every known board weekly. Promote companies that have posted a design role in the last 90 days to the "design-active" set, which is polled often. Demote a company after 180 days without one. Drop boards that return 404 twice.

## 3. Relevance (role, seniority, work mode, location)

**Pipeline: rules first, a model only for what rules can't settle.**

1. **Role** (is this product or UX design?): a title include list and exclude list in EN, ES, DE, FR, NL, PT, IT, PL and SV. Include examples: "product designer", "UX/UI", "interaction designer", "UX researcher", "content designer", "design systems", "Produktdesigner", "diseñador de producto", "concepteur UX". Exclude examples: "graphic", "brand", "motion", "industrial", "interior", "fashion", "CAD", "PCB", "engineer" (unless paired with "design systems"). Titles with "designer" that match neither list go to the model.
2. **Seniority:** title tokens first (junior, mid, senior, lead, staff, principal, head, director, VP, I/II/III). Then a years-of-experience pattern in the text. Otherwise "not stated". **Never guess on screen.**
3. **Work mode:** the ATS structured field (Ashby, Lever, Recruitee, Workable). Then text rules ("remote", "hybrid", "x days in office", in local languages). Then the model. Otherwise "not stated".
4. **Location and remote region:** match the ATS location to a country and city using a GeoNames city list. For remote roles, extract the allowed region ("Remote, EU", "Remote, US only", time-zone bands). This was UX Jobs' explicit pain point ("roles that just say 'Remote'"). It matters most for European users.
5. **Model:** a small, cheap model returns JSON with a confidence for each field. It runs only on ambiguous items: an estimated 10 to 20% of new design-candidate postings, perhaps 50 to 200 a day. Spend: low single-digit dollars a month **(unverified estimate; to be priced in Phase 2)**.

**Eval plan:**

- **Gold set:** 300 postings, half random design candidates and half hard negatives and edge cases. Agents pre-label them and the founder corrects (about 1.5 h). → **J7**
- **Targets:**
  - Role: precision ≥ 0.97, recall ≥ 0.90.
  - Seniority: accuracy ≥ 0.85 on postings that state it.
  - Work mode: accuracy ≥ 0.95 where stated.
  - Remote region: accuracy ≥ 0.90.
- **Dollar cap:** $5 a month on model calls (one number across all docs; see `docs/architecture.md` §4.6). A hard stop in code, after which rules-only output is shown with "Not stated" (postings whose role is uncertain stay hidden).
- **Stop line:** drop the model if it doesn't raise role F1 by at least 2 points over rules alone.
- **When it runs:** the eval reruns in CI on every rule or prompt change.

## 4. Freshness

- **Detection:** ATS feeds list only published jobs. A job missing from a **healthy** fetch is closed. A fetch is healthy when it returns HTTP 200, parses, and its job count hasn't fallen more than 50% since the last fetch without a recheck. Hide the job after one healthy miss and mark it closed after two. **Never close on an error.** Hide a company's jobs if its feed has failed for more than 24 h, because we can't vouch for them.
- **Cadence** (proposed, to be sized in Phase 2):
  - Design-active companies: every 2 to 3 h.
  - All other known boards: weekly, for discovery.
  - Jobs a user has saved or been alerted to: rechecked before each alert goes out.
- **What the user sees:**
  - Each card: "Checked 2 h ago".
  - Site header: "Every listing verified in the last 6 h".
  - A closed job's page: "Closed on 12 Dec · 4 similar open roles", returning HTTP 410.
  - A "Report closed" button that triggers an immediate recheck.
- **Ghost jobs:** postings open for 60+ days get a "Posted 60+ days ago" label rather than being hidden. That is true information, and the user decides.
- **QA criterion:** each week, sample 50 shown listings and open them at the source. Target: at least 98% still open.

## 5. Reference study

Screenshots are in `docs/references/` (from Mobbin; see **J8** before committing them). UX Jobs and HiringCafe are not on Mobbin, so they are described from their sites instead.

| Reference | Best at | Take | Screenshot |
|---|---|---|---|
| **UX Jobs** | Facets with live counts (country, city, speciality, level, source) and remote shown as "remote from…" region | Counts on every filter option. Remote eligibility as its own dimension | none (site read, §1) |
| **Booking.com flights** (stand-in for Skyscanner, which isn't on Mobbin) | Filter options with counts and "from" prices. A plain-language search summary at the top. "Best" and "Cheapest" tags | A summary sentence ("212 product design roles in Europe, 38 new this week") and counts per option | `booking-flights.jpg` |
| **Glassdoor** | Chips for quick filters plus a drawer with all filters. An alert created from the current search, daily or weekly, editable in place | An alert is a saved search, one click from results | `glassdoor-filters.jpg`, `glassdoor-alert.jpg` |
| **Wellfound** | A toggle in the results header: "Get job alerts for this search". An honest note: "Hiding jobs that do not accept applications from your location". Hide and report on each card. The detail page lists remote policy, "Hires remotely in", time zones, visa and relocation | Explain filtering openly. Treat remote eligibility as structured fields | `wellfound-search.jpg`, `wellfound-detail.jpg` |
| **Remote.com** | A restriction chip on every card ("remote · GMT+6 to GMT+10 only"). A side panel on the detail page with workplace, sponsorship and an "8 days left" deadline | A chip that answers "can I apply from here?" at a glance | `remote-search.jpg`, `remote-detail.jpg` |
| **Dribbble Jobs** | A specialty checklist built from design vocabulary. "Open to remote" alongside a distance setting | Speciality taxonomy in designers' own words | `dribbble-jobs.jpg`, `dribbble-detail.jpg` |
| **Peerlist** | Dense cards: role at company, mode (country), type, years of experience, posted time, skill chips. An experience min/max range filter | Card density on desktop | `peerlist-jobs.jpg` |
| **Going** (flight-deal alerts) | Each filter is a pill with its own drop-down, and a "Save" button turns the filters into a watch | The alert model: watch a search, get only what's new | `going-filters.jpg` |

Mobbin links:
- Booking.com: [flights](https://mobbin.com/screens/438e55cf-a411-4d26-9e7b-bb80c7133df1)
- Glassdoor: [filters](https://mobbin.com/screens/0999c3d5-5fdc-431d-980a-21e0e12ff516), [alert](https://mobbin.com/screens/4250ab8b-baa2-41de-a719-e774c7fc6da1)
- Wellfound: [search](https://mobbin.com/screens/394770cc-b82e-4294-bf26-ea65c8217a98), [detail](https://mobbin.com/screens/b153fb6a-2917-482b-8e98-d2f3c662d2d6)
- Remote.com: [search](https://mobbin.com/screens/83fece5e-20a4-4391-b038-450e6b2923f7), [detail](https://mobbin.com/screens/4d5fe158-f5c2-47d4-82b3-9946b03060ef)
- Dribbble: [jobs](https://mobbin.com/screens/8325a445-cc7e-42e9-9e4a-058d6e514701), [detail](https://mobbin.com/screens/da43ef96-6751-427b-aecb-e66885bea3d0)
- Peerlist: [jobs](https://mobbin.com/screens/fe2b9f4f-78c9-4e1f-9139-6319d3ae5eec)
- Going: [filters](https://mobbin.com/screens/c72581da-8f0a-4a92-b865-7a6b14aca405)

### 5.1 Phase 3 additions (coverage page and mobile filters)

Mobbin pass on 2026-12-19 for what §5 did not cover. Images stay out of git (J8).

| Reference | Best at | Take |
|---|---|---|
| **Better Stack** status page ([screen](https://mobbin.com/screens/0d34fbf2-e4c4-451c-ad5d-de3cdf409164)) | One verdict sentence, "last updated" under it, then one row per service with a 30-day strip | Coverage page opens with a verdict ("138 of 142 companies checked in the last 8 h") and a per-company strip of recent fetches (proposed; needs fetch history in the snapshot) |
| **OpenAI Platform** service health ([screen](https://mobbin.com/screens/d605f83d-3869-4ecc-8874-b913e09e2930)) | Collapsed per-service rows with a status icon, incident history beside them | Unreachable boards listed apart, with since-when |
| **AWS Health** ([screen](https://mobbin.com/screens/7dfc6224-b707-4b99-8fe3-f25dd2d8c777)) | Day-by-day matrix per service | Too heavy for visitors. Avoid |
| **Zocdoc** filter sheet ([screen](https://mobbin.com/screens/d777d5e8-8466-4879-bbbd-4353a18a42ec)) | Count after every option ("Afternoon (418)") and "Show 491 results" as the sheet's main button | Exactly AC-R3 + AC-R7: counts inline, live total on the button |
| **Zalando** filter sheet ([screen](https://mobbin.com/screens/41272828-f1ed-4a85-b09c-86f1bb673543)) | Full-screen sheet, Reset top right, sticky "Show 1,390 results" | Sticky footer button, reset in the header |
| **Skyscanner** hotel filters ([screen](https://mobbin.com/screens/cbecfe7a-daae-4451-8d38-0ed0a5ef5af5)) | Chip groups for short single-choice sets | Chips for Posted and Work mode; checkboxes for long lists |

**Patterns to avoid** (seen across the references): account walls before search (Welcome to the Jungle), upsells inside results (Glassdoor, Uxcel), and cards that hide location or work mode (Behance).

## Sources not read, or blocked

hiringcafe.com (HTTP 403). Personio's XML help article (HTTP 403) and its Marketplace Terms of Service. The Workable widget endpoint (no documentation found). Teamtailor's public feed format. The middle part of the UX Jobs homepage (it was about 183k characters, and that part reached me only as a summary).

### 5.2 Phase 3 skin references (founder's request, J30)

| Reference | Take |
|---|---|
| **OpenAI Platform** ([projects](https://mobbin.com/screens/33fe4ddf-be14-468f-8937-d19529a4a5ce), [evaluation](https://mobbin.com/screens/1e333598-e1f1-4222-9096-006e800550e2)) | White content panel on a very light grey ground, near-invisible hairlines, quiet column headers, small pill filters |
| **Contra** ([job postings](https://mobbin.com/screens/f2d6fc94-f077-48ac-a690-681c30239080), [job feed](https://mobbin.com/screens/f3e7333b-3b2d-416a-a1c4-780ca6702862), contacts table sent by the founder) | Table in a bordered rounded card with a count row ("10 contacts"); two-line cells (name over a grey descriptor); slate-charcoal primary instead of black; soft pastel pills; generous row height and side padding |
