# Ashby fixtures (D8b)

**Recorded** (`real-*`): one GET per shape on 2026-12-22 against a public board (`ramp`; User-Agent
`ancora/1.0 (+https://ancora.so/about)`), shortened captures: descriptions truncated to about 300 characters, structure unchanged (from `docs/briefs/row-d8b-samples/`). Field names and shapes are
the feed's. The capture kept 6 of the board's 180 jobs and re-serialised the body (the `_note` key the capture
added was dropped), so the exact bytes on the wire are unverified; the full body was 3.3 MB.

| File | What it is |
|---|---|
| `real-board.json` | `GET /posting-api/job-board/ramp?includeCompensation=true`: 6 of 180 jobs (`{ jobs, apiVersion: "1" }`). Variety: `OnSite`, `Remote`, `Hybrid`; `isRemote: true` with `Hybrid` (a company-wide flag, never read); 0 to 3 secondary locations; a leading-space title; a per-month intern pay whose scrapeable summary is `null`; an equity component with `currencyCode: null` and interval `NONE`; two pay tiers under one summary |
| `real-titles.json` | the 180 titles with their `location` and `secondary` places of the whole captured board (titles and places only) |
| `real-board-404.txt` | the body of a 404 for a board that does not exist: exactly `Not Found` (9 bytes; `404 text/plain; charset=utf-8`, Cloudflare in front). The same response carries the header `x-ashby-request-id` (a ULID-looking value; `docs/briefs/row-d8b-samples/not-found.headers.txt`), and so does the 200 of a real board. **The definitive-not-found evidence is the header PLUS this body** (D8b-3): a proxy that only sends the text is not Ashby. The headers are not a file here; the tests build them (`new Headers({ 'x-ashby-request-id': ... })`). |

**Synthetic** (`synthetic-*`): made by hand or by editing the recorded jobs, because the real failure or value was
not captured. They say what a failure of that kind would plausibly look like; none is evidence of what Ashby really sends.

| File | What it is |
|---|---|
| `synthetic-empty.json` | an empty board: `{"jobs":[],"apiVersion":"1"}` (UNVERIFIED live) |
| `synthetic-generic-404.html`, `synthetic-html-200.html` | a proxy's HTML 404 and an HTML page served with a 200 |
| `synthetic-truncated.json` | the real board cut in the middle |
| `synthetic-schema-*.json` | one thing wrong each: an array as the root, `{"jobs":null}`, an error object under a 200, a job without `id`, `publishedAt` without an offset and with an invalid date, `isListed` as a string, a repeated `id`, `summaryComponents` not an array. A job with no description key at all is built inside the tests (D8b-1), not stored |
| `synthetic-content-cases.json` | 13 jobs of the real shape for the text and mapping rules: HTML-only description, an empty one, a leading-space title, `isListed: false`, `Remote` with `isRemote: false`, `Hybrid` with `isRemote: true`, secondary locations with a duplicate of the primary and a blank, padded plain text, no primary location, every optional text null, an empty plain text with a null HTML (a CONFIRMED empty description, D8b-1), a secondary entry with no `location`, a NUL-only plain text with an HTML twin (D8b-1: the HTML is the description) |
| `synthetic-salary-cases.json` | 28 jobs for the salary rules (every case that should map carries exactly ONE clean tier, D8b-6): one Salary component per interval (year, month, week, day, hour), two Salary components, a non-USD currency, a null min, a null max, an unknown interval, `compensation: null`, `compensation` absent, both values null, min above max, a null and a lower-case currency, equity only, a blank summary, the real intern shape, a `Bonus` component; then no tier, two tiers, `compensationTiers` absent, OTE in the tier summary, OTE in the tier title, on-target earnings in a tier component summary, commission in a top-level component summary, and one tier of nulls with a clean component summary |

**Real salary shapes, D8b-6** (`real-board.json`): four of the six jobs have ONE pay tier and map to a structured salary (London, the intern, the security engineer, Canada). Two do not: the Account Manager (two tiers, `OTE $260K` and `OTE $234K`, a 60/40 variable split) and the Partner Consultant (two tiers, Nationwide and SF/NY). Their `salaryRaw` stays the vendor's summary (`$234K - $260K`, `$151K - $231K`), their `salary` is `null`.

Generated inside the tests, not stored: a 5.6 MB board and a 33 MiB one (the response-cap tests), a body of exactly
32 MiB and one byte more (streamed), a 300 KB description, a 1 MB title, statuses (410, 429, 503, 500, 206) and
`Retry-After` headers (a status and a header need no file).
