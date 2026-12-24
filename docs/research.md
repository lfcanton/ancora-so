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
| Workday | `POST {tenant}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs` | Text only | Relative ("Posted 3 days ago") | Rarely | Undocumented, used by third parties ([write-up](https://dev.to/udaninn/workday-job-boards-have-a-json-api-too-its-just-better-hidden-23fl)) **(unverified)**. Terms, robots and live check done: see §2.1c (S3i, **Unclear, medium risk**) |

### 2.1a Terms and live check (S3a–e, 2026-12-21)

All pages read and all requests made on 2026-12-21. One GET per board, User-Agent `ancora-research-check`, no keys. Not legal advice.

| ATS | Verdict | Conditions found | robots.txt | Live check (status, field names only) | Rate limit | URLs read |
|---|---|---|---|---|---|---|
| Greenhouse (S3a) | **Unclear** (no terms for the public feed; low risk) | None stated. The customer agreement (updated 2026-02-01) has no clause on public feeds or scraping and binds customers only. | `boards-api.greenhouse.io` and `boards.greenhouse.io`: `User-agent: *` `Disallow: /embed/`. The endpoint is allowed. | `boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true`: **200**, 732 jobs. Fields: `first_published`, `updated_at`, `title`, `location.name`, `departments`, `offices`, `content`, `absolute_url`, `data_compliance`, `ai_opt_out_request_url`, `company_name`. No remote field. `pay_input_ranges` absent from all 732 jobs. | "Requests may be rate limited for security and traffic reasons." No figure. | [docs](https://docs.greenhouse.io/job-board.html), [legal index](https://www.greenhouse.com/legal), [agreement](https://www.greenhouse.com/master-subscription-agreement), robots of both hosts |
| Lever (S3b) | **Allowed, with conditions** (scraping is explicit; republishing is not addressed) | README: "These jobs may be scraped by third parties." Only `published` postings are exposed. The jobs site `jobs.lever.co` carries Cloudflare content signals `search=yes,ai-train=no,use=reference` and an EU copyright reservation. | `api.lever.co` and `api.eu.lever.co`: `Allow: /`, `Crawl-delay: 1`. `jobs.lever.co`: `User-agent: *` `Allow: /`, `Crawl-delay: 1`, a list of named bots barred. | `api.lever.co/v0/postings/palantir?mode=json`: **200**, 315 postings (`spotify` returned `[]`). Fields: `createdAt`, `workplaceType` (`hybrid`, `onsite` seen), `categories.location`, `categories.allLocations`, `categories.team`, `categories.commitment`, `country`, `hostedUrl`, `applyUrl`. `salaryRange` is documented but absent on this board. | `Crawl-delay: 1` (one second). The documented 429 applies to application POSTs (2 per second), which we never send. "may also be changed without warning". | [README](https://github.com/lever/postings-api), [terms](https://www.lever.co/legal/terms-of-service), [legal center](https://www.lever.co/legal/), robots of 3 hosts |
| Ashby (S3c) | **Unclear** (docs describe the employer's own page; low risk) | Docs: "If you host your own careers page, you can use this data to populate it." Postings with `isListed: false` "should only be available via direct link". Terms (2025-09-29) have no clause on scraping or third-party use. | `api.ashbyhq.com`: no robots.txt (401 on that path). `jobs.ashbyhq.com` (careers host): `Disallow: /api/`, `/b/`, `/meeting/`. | `api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true`: **200**, 182 jobs. Fields: `publishedAt`, `isRemote`, `workplaceType` (`Remote`, `Hybrid`, `OnSite`), `isListed`, `location`, `address`, `secondaryLocations`, `compensation` (`compensationTierSummary`, `scrapeableCompensationSalarySummary`, ...), `jobUrl`, `applyUrl`. | None stated. | [docs](https://developers.ashbyhq.com/docs/public-job-posting-api), [terms](https://www.ashbyhq.com/resources/terms), [llms.txt](https://developers.ashbyhq.com/llms.txt), robots of both hosts |
| Recruitee (S3d) | **Unclear** (no terms for the feed; low risk) | The help article says the careers site API is for showing jobs on your own website and "only works when API access is switched on for your company". Our check worked with no token. Tellent terms (2026-06-15): the careers site is "not intended to be private". Nothing on scraping or rate limits. | `aaff.recruitee.com`: `User-Agent: *` `Disallow: /v/`. `/api/offers/` is allowed. `recruitee.com`: tracking and preview paths only. | `aaff.recruitee.com/api/offers/`: **200**, 306 offers, root key `offers`. Fields: `created_at`, `published_at`, `updated_at`, `close_at`, `remote`, `hybrid`, `on_site`, `salary` (`min`, `max`, `period`, `currency`), `city`, `country_code`, `careers_url`, `careers_apply_url`, `status`. A made-up board returned 404. | None stated. | [reference](https://docs.recruitee.com/reference/offers.md), [help](https://support.recruitee.com/en/articles/1066286-show-jobs-on-your-own-website), [terms](https://tellent.com/terms), robots of 2 hosts |
| Personio (S3e) | **Unclear** (public XML feed, no terms found; low risk) | The feed is public, no auth: "Current open job postings can be retrieved in XML format under myaccount.jobs.personio.de/xml." The employer must activate it. The API use policy covers tokens only (route ruled out). Personio's own website terms are **unverified** (see notes). | `socialhub.jobs.personio.de`: `User-agent: *` `Allow: /`. `personio.de` and `.com`: not read (429). | `socialhub.jobs.personio.de/xml`: **200** `text/xml`, 2 positions, root `workzag-jobs`. Fields: `id`, `name`, `office`, `department`, `recruitingCategory`, `employmentType`, `seniority`, `schedule`, `yearsOfExperience`, `occupation`, `occupationCategory`, `keywords`, `createdAt`, `applyUrl`, `jobDescriptions`. No remote, no salary. | None stated. | [docs](https://developer.personio.de/docs/retrieving-open-job-positions), [use policy](https://developer.personio.de/page/api-security-policy-and-api-use-policy), robots of 3 hosts |

Notes:

- No ATS publishes terms that cover third-party use of its public feed. Lever alone says third parties may scrape. The Greenhouse, Lever, Ashby and Tellent documents I read are customer contracts, and we are not a customer.
- Nothing addresses AI processing of postings (relevant to J39). The only AI-related text is Lever's content signal on its jobs site. We use the API, not those pages, and we do not train models. Whether a summary counts is **unclear**.
- No feed endpoint is disallowed by robots.txt. Lever's `Crawl-delay: 1` sets the floor: at least 1 s between requests per host (D3).
- No `Retry-After` or `X-RateLimit` header appeared on the 200 responses. Treat 429 and 5xx as the signal (D3).
- Rules for adapters: skip Ashby `isListed: false`; Recruitee `close_at` and Greenhouse `data_compliance` need a freshness rule. Employers can switch off Recruitee API access and Personio's XML, so 403 or 404 means "board gone", not an error. **Correction (D8c/D8d, 2026-12-23):** a switched-off feed has never been observed (**unverified**); the adapters treat only a 404 with source-specific evidence as "not found" (and after two polls 24 h apart as `gone`), and a 403 or 410 is an ordinary failure (C2 amendments bc and bf, backlog 213, 216, 219).
- Corrections to the table above: Lever does return `createdAt` (the README lists no dates). Greenhouse docs moved to `docs.greenhouse.io`. Ashby's compensation field includes `scrapeableCompensationSalarySummary`.
- Personio's main site answered one request with 429 (Vercel check). I did not retry, so its website terms and robots.txt are unread.

**Needs the founder:** (codes to be assigned by the Lead)
- **F1. AI summaries (J39) and the five sources.** No source forbids them and none permits them. Options: O1 ship J39 for all five with a per-source off switch (recommended; low risk, reversible); O2 hold summaries until each vendor confirms in writing; O3 switch summaries off for Lever only (its jobs site states `ai-train=no`).
- **F2. Written confirmation from the vendors.** Options: O1 the Lead drafts one short email to Greenhouse, Ashby, Recruitee and Personio and you send it from hello@ancora.so before launch, without blocking the build (recommended); O2 send nothing and act only if someone objects; O3 ask for a call-back before ingestion starts (delays D7–D8).

On terms: no ATS states terms for its public feed. Lever says outright that published postings are public. I read this as low risk, but it is **not legal advice**. We should follow each robots.txt, rate-limit politely, and identify our client with a generic User-Agent.

### 2.1b Which sources are worth adding (2026-12-22)

Evidence: the founder read UX Jobs' "Source" filter on 2026-12-22 (screenshots, not stored in the repo): live design roles per source, 45 sources, **4,264 roles in total** (my sum of the visible counts; unverified that no row was missed). This is UX Jobs' mix (US-heavy, see §1), not the market: the real denominator stays unknown.

| Group | Sources (roles) | Share of that mix | Decision |
|---|---|---|---|
| Tier 1, first adapters (D7, D8a–d) | Ashby 777, Greenhouse 705, Lever 131, Recruitee 103, Personio 68 | 1,784 (41.8 %) | In the plan. |
| Tier 2, Europe-relevant, public feed, P2 rows (D26a–c + S3f–h, after Workday) | Workable 235, Teamtailor 212, SmartRecruiters 165 | 612 (14.4 %) | After Tier 1 is live; Tier 1 + 2 = 2,396 (56.2 %). Workable's public endpoint is undocumented and Teamtailor's feed format is unverified: the S3 row decides. |
| Tier 2b, small ATS, cheap if the public JSON is stable (unverified) | BambooHR 100, JazzHR 69, Rippling 69, Breezy 55, Pinpoint 33 (UK), JOIN 31 (DACH), HiBob 14, Gem 54 | about 425 (10 %) | Terms and endpoint check first (S3 rows); add only the ones that pass. JOIN and Pinpoint weigh more in Europe than this mix shows. |
| Workday, first of the second batch (J110) | Workday 686 (16.1 %) | | Undocumented per-tenant API (§2.1), enterprise roles, tenant discovery, relative dates. Own S3i row first (terms, robots, live check); enters only if it passes. Tier 1 + 2 + Workday = 3,082 (72.3 % of that mix). |
| Skip | Enterprise ATS with no public feed (SuccessFactors 96, Oracle Cloud 65, Avature 34, Jobvite 26, Phenom 24, iCIMS 21, Paylocity 21, ServiceNow 14, Eightfold 4); aggregators and boards, not ATS feeds (Direct Corp 117, Recruiters 55, Dribbble 4, We Work Remotely 3, Start-Ups & VC 11, USAJOBS 1); out of the Europe focus (Keka 84 India, HERP 57, HRMOS 40 and Japan Dev 2 Japan, DOU 20 Ukraine) | | Principle 9 (ATS feeds only) and the Europe focus. Revisit if the founder widens the region. |

### 2.1c Workday terms and live check (S3i, 2026-12-24)

All pages read and all requests made on 2026-12-24. Same method as §2.1a, with User-Agent `ancora-research-check`, no keys, no login, no HTML pages parsed. **8 requests in total to `*.myworkdayjobs.com` hosts**, at least 2 s apart, one host at a time: 3 `curl` GETs of robots.txt (nvidia.wd5 twice, salesforce.wd12 once), 1 POST on nvidia.wd5, 1 POST and 1 detail GET on philips.wd3, and 2 robots.txt reads through the fetch tool (nvidia.wd5, philips.wd3). Not legal advice.

**Verdict: Unclear, and medium risk** (the S3a–e "Unclear" rows were low risk; this one is not). It is **not Forbidden**: nothing I read forbids the per-tenant career-site JSON, and no tenant robots.txt I read disallows `/wday/cxs/`. But the endpoint is undocumented, Workday's website terms ban bots and scraping on "our Sites" (whether tenant-hosted sites are "our Sites" is not stated), and one tenant host answered our client with a bot challenge. Per J110 this goes to the founder as a decision, not as an automatic yes.

| Item | Finding |
|---|---|
| Terms read | **Workday Online Terms of Service** (Last Updated 08/13/2026) apply to "(a) the website located at www.workday.com and all associated web pages…, (b) any web pages, websites… that directly reference these Terms, (c) the Community…, and (d) the Workday APIs" (together "the Sites"). Section 2 "Prohibited Conduct and Content" bars: "Use any data mining, robots or similar data gathering or extraction methods designed to scrape or extract data from our Sites"; "Develop or use any applications that interact with our Sites without our prior written consent"; "Bypass or ignore instructions contained in our robots.txt file"; "bypass or circumvent measures employed to prevent or limit access to any part of our Sites"; "Use our Sites other than for their intended purpose". APIs: "you may not use any Workday APIs without authorization under a separate agreement with Workday", where "Workday APIs" are APIs Workday "makes available to you on or through the Sites". No sentence mentions career sites, job postings, `myworkdayjobs`, tenants, or AI processing of content. |
| Scope reading | The terms name no `*.myworkdayjobs.com` host. Those hosts are customer career sites run by Workday for each employer. Whether they are "Sites" under (b) depends on whether the tenant page "directly references these Terms": **unverified** (I did not read a tenant page's footer or terms, because that means parsing HTML pages). The `/wday/cxs/` endpoint is not offered or documented as a Workday API, so the API clause probably does not apply either: **unverified**. If the terms did apply, the bot, scraping and "applications that interact" bullets would forbid us. |
| Other documents | Legal index lists website terms, customer terms (index page with PDFs; PDFs not read), privacy, IP, trust. No careers or job-applicant terms and no acceptable-use policy there. Customer terms index has no clause on public job sites. Not read: Workday API Terms, Community terms (search snippet only, says automated scripts are not allowed on the Community), "Candidate Experience Adoption Services Program Terms" PDF, any tenant's own site terms. A vendor blog (JobsPipe, a commercial seller of job data, 2025-12-07) says Workday's customer terms "cover the customer's data, not you as a scraper" and that tenants may add own terms: secondary, **unverified**. |
| robots.txt | `www.workday.com/robots.txt`: one `User-agent: *` group, no `Crawl-delay`, no mention of `myworkdayjobs` or `/wday/`. **Tenant hosts have their own file:** `nvidia.wd5.myworkdayjobs.com/robots.txt`: `Allow: /NVIDIAExternalCareerSite/`, `Disallow: /NVIDIAExternalCareerSiteResearch/`, `/talentcommunity/`, `/NVIDIARecruitAds/`, `/refreshFacet/`, a `Sitemap:` line for the site's `siteMap.xml`, no `Crawl-delay`. `philips.wd3.myworkdayjobs.com/robots.txt`: `Allow: /jobs-and-careers/`, `Disallow: /Internal-Job-Postings-List-for-Philips-Contingent-Workers/`, `/refreshFacet/`, a `Sitemap:` line, no `Crawl-delay`. **Neither disallows `/wday/cxs/`**; under the standard (RFC 9309) an unlisted path is allowed. Each tenant sets its own file, so a third tenant may differ: **unverified**. Salesforce's file was fetched (200) but I did not read it. |
| Live check, Philips (`philips.wd3.myworkdayjobs.com`, tenant `philips`, site `jobs-and-careers`) | POST `/wday/cxs/philips/jobs-and-careers/jobs`, body `{"appliedFacets":{},"limit":20,"offset":0,"searchText":""}`: **200** `application/json`, `total` 727, 20 postings returned. Top-level keys: `total`, `jobPostings`, `facets`, `userAuthenticated`. List item fields: `title`, `externalPath`, `locationsText`, `postedOn`, `bulletFields` (array holding the requisition number). `postedOn` values on page 1: `Posted Today`, `Posted Yesterday`. One detail GET of the first posting: **200**. Top-level: `jobPostingInfo`, `hiringOrganization`, `similarJobs`, `userAuthenticated`. `jobPostingInfo` fields: `id`, `title`, `jobDescription` (HTML), `location`, `postedOn`, `startDate`, `timeType`, `jobReqId`, `jobPostingId`, `jobPostingSiteId`, `country` (`descriptor`, `id`), `canApply`, `posted`, `includeResumeParsing`, `jobRequisitionLocation` (`descriptor`, `country`), `externalUrl`, `questionnaireId`. |
| Live check, NVIDIA (`nvidia.wd5.myworkdayjobs.com`, tenant `nvidia`, site `NVIDIAExternalCareerSite`) | **Blocked.** The first two robots.txt GETs (nvidia.wd5, salesforce.wd12) returned 200. Minutes later a third robots.txt GET and then the POST on nvidia.wd5 both returned **429** with `cf-mitigated: challenge` and an HTML challenge page, `server: cloudflare`. I did not retry, solve or work around it. Cause unknown (rate, client fingerprint or per-tenant setting): **unverified**. Salesforce was not checked further (no POST made). |
| Fields we need | Posting id: `jobReqId` (also `bulletFields[0]`) and `jobPostingId`; stable path `externalPath` (contains the requisition number). Apply/posting URL: `externalUrl` (plus `canApply`). Location: `locationsText` (list), `location`, `jobRequisitionLocation.descriptor`, `country.descriptor`. Time type: `timeType` (`Full time` seen). **Remote type: no field in the one detail I read** (other tenants may expose one: **unverified**). **Pay: no field** in that detail. Company: `hiringOrganization.name` was a legal-entity label, not the brand (**unverified** how it varies). Only one posting was read in detail, so optional fields (e.g. extra locations) may exist on others. |
| Dates | List: **relative strings only** (`Posted Today`, `Posted Yesterday` seen; "Posted 3 Days Ago" and "Posted 30+ Days Ago" are reported by secondary sources, **unverified**). Detail: `postedOn` again as a string, plus **`startDate`, an absolute date** (`YYYY-MM-DD`, here equal to the fetch day for a "Posted Today" job). No timestamp or time zone anywhere. What `startDate` means (posting start, role start, or something else) is **unverified** from one sample. |
| Pagination | Saw: `limit` 20 accepted, 20 rows returned of `total` 727, page 1 only (offset 0). I did not try other limits. Secondary sources (**unverified**): `limit` above 20 gives HTTP 400 or an empty list (they disagree); page by `offset` until `offset >= total`; a hard cap of roughly 2,000 or 10,000 results per query on big tenants, passed by splitting with `appliedFacets` or `searchText`. |
| Rate limit | No `Retry-After`, `X-RateLimit` or similar header on the 200 responses (headers seen: `server: cloudflare`, `x-wd-request-id`). The only throttling signal seen is the 429 challenge above. Secondary sources say Akamai throttles sustained fetching from one IP (**unverified**; we saw Cloudflare). Not provoked. |
| Discovery | URL shape `https://{tenant}.wd{N}.myworkdayjobs.com/{locale?}/{site}`. No public directory (secondary, **unverified**). The `wdN` number (seen: wd3, wd5, wd12, wd1, wd103; more exist) and the site slug cannot be guessed. Reliable route: take the employer's own careers link (host, tenant, site in the URL). A tenant's `robots.txt` also names the site in its `Allow:` and `Sitemap:` lines. Wrong tenant gives 422 and wrong site 404 (secondary, **unverified**). Third-party lists of hundreds of sites exist (a GitHub CSV, 880 rows); not used or licence-checked. A second host form `wdN.myworkdaysite.com/recruiting/{company}/{site}` exists (secondary, **unverified**). |

**URLs read:** [Workday Online Terms of Service](https://www.workday.com/en-us/legal/site-terms.html), [Legal index](https://www.workday.com/en-us/legal.html), [Universal Contract Terms index](https://www.workday.com/en-us/legal/universal-contract-terms-and-conditions/index.html), [workday.com robots.txt](https://www.workday.com/robots.txt), [nvidia.wd5 robots.txt](https://nvidia.wd5.myworkdayjobs.com/robots.txt), [philips.wd3 robots.txt](https://philips.wd3.myworkdayjobs.com/robots.txt), the Philips list and detail endpoints above; secondary: [JobsPipe API guide](https://jobspipe.dev/blog/workday-api-guide), [JobsPipe legality post](https://jobspipe.dev/blog/scrape-workday-jobs-legally), and a web search for the endpoint shape and tenant examples (Philips site slug and wd3 come from that search, then were confirmed live).

**What an adapter must do (inputs to D26d):**

- **Opt-in tenants only.** A curated list of `{host, tenant, site}` the founder or Lead has checked, never a crawl of tenants. Each entry is verified once: its robots.txt allows the site path and does not disallow `/wday/cxs/`, and the site slug is not in a `Disallow:` line (NVIDIA's `...Research` and Philips' `Internal-Job-Postings...` sites are examples to skip). Re-read the tenant's robots.txt on a schedule.
- **Stop on a challenge.** Any 429 with `cf-mitigated`, an HTML body where JSON is expected, or a 403 means: stop that host, mark the tenant `blocked`, back off for at least 24 h, never solve or bypass a challenge. This is also what the terms' "circumvent measures" bullet points at. A blocked tenant must show as "not checked", never as zero jobs, and its postings stop being visible once they are past the freshness limit (principle 1).
- **Polite rate.** One request at a time per host, at least 2 s apart (no `Crawl-delay` is stated; our D3 floor is 1 s). List pages at `limit` 20; fetch a detail only for postings we have not seen or whose list data changed.
- **Relative dates (principle 1).** Store the raw `postedOn` string, the fetch time, and the detail `startDate`. Derive at most a date range from `fetch day − N days` (N from the string; "30+" is only a lower bound), and never show it as an exact "posted on". What the page may say: a relative statement anchored to the check, such as "Listed as 'Posted today' when checked 2 h ago", or "First seen by ancora on {date}". "Checked X ago" stays the real time since the last healthy fetch. `startDate` must not be shown as the posting date until its meaning is verified. Time zone of "Today" is unknown (**unverified**), so treat day boundaries as ±1 day.
- **Paginated total check.** Page by `offset` 0, 20, 40… until the offset reaches `total`. Accept the run only if the number of unique `externalPath` values equals `total` (allow a small drift if postings change mid-run, then re-run once). If `total` exceeds the unverified result cap (about 2,000), or a page comes back empty before `total`, mark the run partial: a partial run must never close or hide postings (D8c-style "gone" needs two complete runs). Re-fetching `total` on every run gives the live count.
- **Discovery.** Seed list from employers' careers URLs; no auto-discovery. Record `wdN`, tenant and site together, and treat a changed host (tenant moved datacenter) as a 404 or redirect, not as "gone".
- **Output.** Facts only, link out via `externalUrl` (principle 2). No remote field and no pay were seen: both read "Not stated" unless the text rules (§3) find them in the description.

**Unverified / not done:** whether tenant career sites fall under the Workday website terms; any tenant's own terms; Workday's API Terms and the Candidate Experience Program Terms; whether the Cloudflare challenge is per tenant, per IP or per client (only NVIDIA and Philips were tried); `startDate` meaning; time zone of relative dates; the "Posted N Days Ago" format and the limit and result caps; remote and pay fields on other tenants; Salesforce's robots.txt content; robots.txt of other tenants.

**Needs the founder:** (codes to be assigned by the Lead)
- **F1. Workday under J110.** Options: O1 enter with the conditions above, a short curated tenant list first, and a written question to Workday from hello@ancora.so before launch, without blocking the build (recommended: not forbidden by anything read, reversible per tenant); O2 hold Workday until Workday answers in writing; O3 drop Workday (the 686 roles, 16.1 % of UX Jobs' mix, stay out; Tier 1 + 2 = 56.2 %).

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

1. **Role** (is this product or UX design?): a title include list and exclude list in EN, ES, DE, FR, NL, PT, IT, PL and SV. Include examples: "product designer", "UX/UI", "interaction designer", "UX researcher", "content designer", "design systems", "Produktdesigner", "diseñador de producto", "concepteur UX". Exclude examples: "graphic", "brand", "motion", "industrial", "interior", "fashion", "CAD", "PCB", "engineer" (unless paired with "design systems": that pair is NOT included automatically, it goes to the model as `uncertain`, because a Design Systems Engineer is often a front-end role; D10a, 2026-12-23). A title that matches an include and an exclude term is `uncertain`, never visible. Titles with "designer" that match neither list go to the model.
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
