# PRIV-1 draft: what the privacy notice must say tonight (Lead, 2026-12-29)

Status: DRAFT for the founder's signature. Nothing here is published and no code was changed. This is a factual inventory plus proposed wording, not legal advice; the notice stays "a draft pending legal review" (`PRIVACY_DRAFT_LINE`) until the L5 legal check. Source file of the current text: `app/about/page.tsx` (lines about 187 to 330).

## 1. What is true today (2026-12-29), with the evidence

| Item | Production alias (`ancora-lyart.vercel.app`, public) | Staging (`ancora-git-staging-luis-canton.vercel.app`, behind Vercel SSO) | Evidence |
|---|---|---|---|
| Site hosted on Vercel | **Live**, serves the fixture | **Live**, serves real postings | deployments READY (Vercel API, `dpl_9T6x…` and the staging preview) |
| Country of the request read to pick the default region | **Live**, not stored | **Live**, not stored | `lib/region.ts` reads the host's country header; the "Region … from your location" chip shows in both |
| Report-a-closed-posting form stores anything (hashed IP, report) | **No.** The sink is `UnavailableRecheckSink` when `NODE_ENV=production`; the API answers 503 `unavailable` and nothing is saved | same | `lib/requests/recheck.ts` `createDefaultRecheckSink`; `app/api/report-closed` |
| Suggest-a-company stores anything | **No** (`UnavailableSuggestionSink`) | same | `lib/requests/suggestion.ts` `getSuggestionSink` |
| Click-out and view counters record anything | **No** (`getClickSink` unavailable in production) | same | `lib/metrics/sink.ts` |
| Cookies or device storage by the site | **None** | **None** | no `Set-Cookie` in the app code; `lib/requests/http.ts` states no cookie; `grep localStorage|document.cookie` finds nothing |
| Upstash Redis | **Not read by the web** (fixture source) | Web reads the snapshot pointer with the read-only token (public job data, no visitor data); the pipeline writes the pointer from GitHub Actions | `SNAPSHOT_SOURCE=live` exists only in the Preview environment; `lib/data/snapshot/redisPointer.ts` |
| Vercel Blob | holds the public snapshot files (job data) | read by staging | `BLOB_READ_WRITE_TOKEN`, `SNAPSHOT_BLOB_ORIGIN`; publish run `served g=3` |
| Neon Postgres | pipeline only: public job postings, boards, companies, classifications; **no visitor data**; the suggestions table is empty and nothing writes to it | same database | `fetches`, `postings` counts (14,223 postings); no request sink writes to it |
| GitHub Actions | **Live**: ingest every 2 hours, purge, weekly report | | workflows enabled 2026-12-29; two manual runs succeeded |
| Anthropic (model calls) | **Not live**: no model code (no `anthropic` in `pipeline/`, `scripts/`, `lib/`), no `ANTHROPIC_API_KEY` secret, no account (J149) | | repo grep, `gh secret list` |
| Visitor IP addresses | Vercel, as the host, processes request metadata (including the IP address) in its own infrastructure logs; the app itself stores none | same | nature of the host; **retention by Vercel is unverified**, the founder or the legal check must read Vercel's DPA and log retention |

Consequence: today the only processor of visitor personal data is the host (Vercel). Upstash, Neon, Blob and GitHub hold public job data only and receive no visitor data. They will receive hashed IPs and suggestions only when the request sinks go live (S1).

## 2. Proposed replacement text (exact), by block

Keep as is: the draft line, "Controller and contact", "Your rights". Change these three blocks.

**Intro paragraph** (replaces "This notice covers ancora. Some processing described below is not live yet: today the report and suggest forms are not connected to storage …"):

> This notice covers ancora. The site is live. The report and suggest forms are not connected to storage yet: they answer that nothing has been saved, and the counters record nothing. Items marked "Not live yet" describe what will be stored when that storage goes live.

**Country** (replaces "When the site is hosted, the country of the request is read …"):

> **Country.** The country of the request, as sent by our host, is read to choose the default region for the results page and is not stored.

**Hosting logs** (new bullet in "Data we process and why"; legal basis is for the legal check to confirm):

> **Hosting logs.** Our host receives the technical data of every request, including your IP address, to deliver the site and keep it secure. We do not receive or store your IP address ourselves.

**Device block** (replaces "We set no cookies, and nothing is stored on your device today."). Today's wording stays true until Q6 ships. When the theme switch (J203) ships, replace with:

> We set no cookies. If you choose Light or Dark in the theme control, that choice is kept on your device only, in one local value; it is never sent to us and does not identify you. Choosing System removes it.

**Processors** (replaces the intro and the list):

> Today one processor receives data from visitors: Vercel (hosting and delivery of the site, including the request logs above). The services below hold only public job data, not data about visitors, and will receive visitor data only when the matching feature above goes live:
> - **Vercel** — hosting and delivery. Live.
> - **Neon** — database for job data. Live (job data only). Will also keep suggestions (not live yet).
> - **Upstash** — storage for the published snapshot pointer. Live (job data only). Will also keep rate-limit and counter storage (not live yet).
> - **GitHub** — runs the automated pipeline every two hours. Live (job data only).
> - **Anthropic** — model calls on posting text with personal data removed. Not live yet.

Vercel Blob is part of Vercel and is covered by the Vercel line (it holds the published job snapshot). Wording for the hosting-logs retention and the legal basis stays open until the founder or the legal check reads Vercel's terms (unverified).

## 3. Rows and checks this creates

- **PRIV-1 (P1, S, about 45 min with a Sonnet check):** apply sections 2, edit `app/about/page.tsx`, the tests that pin the old strings (`app/about/*.test.tsx`, `data-processors-intro`, `data-privacy-device`), and the e2e that reads them. Flash builds from this document; the founder signs the text first. The device block change travels with Q6.
- The public alias serves the fixture and shows the site as live with fictional postings ("Gridline Analytics"): the notice is the least of it; the founder decides separately whether that alias stays public (decision J201 context).
- L5 legal check list: J14 marker (not built), the theme value (J203), hosting-log retention at Vercel, the lawful basis for the hosting logs.
