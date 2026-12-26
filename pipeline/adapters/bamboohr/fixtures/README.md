# BambooHR fixtures (row D28b)

Which of these files are REAL (recorded 2026-12-25, one `GET` per shape, User-Agent `ancora/1.0 (+https://ancora.so/about)`, no cookie, no key; the `set-cookie` and CSP header lines were scrubbed) and which are SYNTHETIC (written by a script from the real files with one thing changed, for a case the real board did not show). The sample tenant is `avolution` (Avolution, 2 postings open at the time, neither a design role: the corpus is far too small to say anything about titles). Real bodies are shortened captures: descriptions truncated to about 300 characters, structure unchanged; `*.headers.txt` hold the response headers, status line first.

The original response headers remain in `docs/briefs/row-d28b-samples/`; these fixtures are the files the tests read. Street addresses replaced, J174: none were present in the real detail fixtures; the bare UK postcode is kept.

## Real

| File | What it is |
|---|---|
| `real-list.json` | `GET https://avolution.bamboohr.com/careers/list`: 200 `application/json` (no charset), `meta.totalCount` 2, 2 items. Posting 56 has its place only in `atsLocation` (McLean, Virginia, United States); posting 59 only in `location` (London, Greater London) with `atsLocation` all null. `isRemote` null on both, `locationType` `"1"` and `"2"`. |
| `real-list.headers.txt` | Its headers (`server: cloudflare`, `cache-control: no-store, no-cache, must-revalidate`, `x-request-id`, `cf-ray`). |
| `real-detail-56.json`, `real-detail-59.json` | `GET .../careers/56/detail` and `.../careers/59/detail`: 200 `application/json`, `result.jobOpening` (status `Open`, share URL, name, labels, `location` and `atsLocation`, an HTML `description` of about 300 characters (shortened), `compensation` null, `datePosted` `2026-10-22` and `2026-12-18`) and `result.formFields` (the application form: never read, never stored). 56 has the country only in `atsLocation.country`; 59 only in `location.addressCountry`. |
| `real-detail-56.headers.txt`, `real-detail-59.headers.txt` | Their headers. |
| `real-detail-404.json` | `GET .../careers/{no such id}/detail`: 404 `application/json`, `{"type":"not_found","title":"Resource not found.","details":"...","meta":[]}` (118 bytes). |
| `real-detail-404.headers.txt` | Its headers. |
| `real-tenant-302.txt`, `real-tenant-302.headers.txt` | `GET https://ancoranosuchtenant98765.bamboohr.com/careers/list`: `302` to `https://www.bamboohr.com`, `content-type: text/html; charset=UTF-8`, an EMPTY body. A tenant whose careers page is switched off (the research saw `storyofams`) answers the same way: a wrong slug and a switched-off page look alike. |
| `real-robots.txt`, `real-robots.headers.txt` | `GET https://avolution.bamboohr.com/robots.txt`: `User-Agent: *`, an empty `Disallow:` (everything allowed). |

## Synthetic: the list (the real list with one thing changed)

| File | Case |
|---|---|
| `synthetic-list-empty.json`, `synthetic-list-empty-total-0.json` | `totalCount` 0 with `result: []`: a valid empty board (the classifier judges it). |
| `synthetic-list-total-too-high.json`, `synthetic-list-total-too-low.json` | `totalCount` 2 with one item; `totalCount` 1 with two items: the list is not whole, an INCOMPLETE run (`pagination_incomplete`), never healthy. |
| `synthetic-list-total-string.json`, `-total-negative.json`, `-total-fraction.json`, `-no-meta.json`, `-no-result.json`, `-result-null.json` | `totalCount` `"2"`, `-1`, `2.5`; no `meta`; no `result`; `result` null: all `schema_changed`. |
| `synthetic-list-duplicate-id.json`, `-missing-id.json`, `-numeric-id.json`, `-blank-id.json`, `-missing-name.json`, `-blank-name.json` | An item with a repeated id, no id, a numeric id, a blank id, no name, a blank name: all `schema_changed`. |
| `synthetic-list-bare-array.json` | The real items as a bare array: `schema_changed`, never zero jobs. |
| `synthetic-list-truncated.json` | The first 420 characters of the real list: `malformed`. |
| `synthetic-list-html-200.html`, `synthetic-list-xml-200.xml` | An HTML page and an XML document under a 200 (served with the JSON content type in some tests, with their own in others). |
| `synthetic-challenge-429.html` | A Cloudflare-style challenge page ("Just a moment..."): used with a 429 and `cf-mitigated: challenge`. NEVER SEEN on BambooHR. |
| `synthetic-404-generic.html` | The stock HTML 404 of a proxy. |

## Synthetic: the detail (the real detail of posting 56 with one thing changed)

| File | Case |
|---|---|
| `synthetic-detail-closed.json`, `-closed-minimal.json` | `jobOpeningStatus` `Closed`; `closed` with a null description and a null `location`: the posting is NOT built (principle 1) and the rest of its detail is not read. The real shape of a closed posting is UNVERIFIED. |
| `synthetic-detail-status-upper-case.json`, `-status-missing.json`, `-status-blank.json` | `OPEN` (open: any case); no status and a blank one (`schema_changed`). |
| `synthetic-detail-date-future.json`, `-date-tomorrow.json`, `-date-day-after-tomorrow.json` | `datePosted` 2099-01-01, and the day after and two days after the observation day (2026-12-25): no date for the first and the third, a day for the second (the shared allowance of one day). |
| `synthetic-detail-date-blank.json`, `-date-malformed.json`, `-date-impossible.json`, `-date-instant.json`, `-date-null.json` | `datePosted` `""`, `22/10/2026`, `2026-02-30`, an ISO instant, null: all "no date", never a failure. |
| `synthetic-detail-place-neither.json`, `-place-city-only.json`, `-place-country-only.json`, `-place-objects-null.json`, `-place-split-across-objects.json` | No place at all; a city and no country; a country and no city; `location` and `atsLocation` both null; a city in `location` and a country in `atsLocation` (never joined). |
| `synthetic-detail-description-markup-only.json`, `-description-empty-string.json`, `-description-null.json`, `-description-absent.json`, `-description-unusable.json` | A body of markup and nothing else (`''`); an empty string (`''`); null and absent (`schema_changed`: never an erased description); only NUL and U+FFFD (`schema_changed`). |
| `synthetic-detail-share-other-tenant.json`, `-share-other-host.json`, `-share-other-id.json`, `-share-http.json`, `-share-query.json`, `-share-null.json` | A `jobOpeningShareUrl` on another tenant, another host, another id, `http`, with a query, and null: the URL is built from the slug and the id instead. |
| `synthetic-detail-name-null.json` | No `jobOpeningName`: the list's name is the title. |
| `synthetic-detail-compensation-filled.json` | `compensation` an object `{min, max, currency}` (its real shape is UNVERIFIED): the salary stays null. |
| `synthetic-detail-form-canary.json` | `formFields` and `minimumExperience` hold the canary texts `CANARY-FORM-FIELD-7f3a`, `CANARY-FORM-VALUE-91c2` and `CANARY-MIN-EXPERIENCE-5d8e`: none of them may appear in any output. |
| `synthetic-detail-no-result.json`, `-no-job-opening.json`, `-bare-array.json`, `-location-string.json`, `-department-number.json` | No `result`; no `jobOpening`; a bare array; `location` a string; `departmentLabel` a number: all `schema_changed`. |
| `synthetic-detail-labels-blank.json` | A null `employmentStatusLabel` and a blank `departmentLabel`. |
| `synthetic-detail-404-other-shape.json`, `synthetic-detail-404-type-other.json` | A 404 body that is JSON but not the vendor's (`{"error":...}`, `type` `gone`): not definitive. |

## Generated inside the tests, never stored

`isRemote` true, false, null, `"true"`, `1`; `employmentType` set and blank; boards of 5, 75, 76, 150, 300 and 1,000 postings, and of `MAX_POSTINGS` + 1; a 300 KB description; a 1 MB title; bodies at the byte cap; a detail that fails for one id among five (`details_failed`); a robots.txt that disallows `/careers/`; 429 with and without `Retry-After`; 403, 410, 500, 503 (with and without `Retry-After`), 301 and 302 on the list and on a detail; a wrong content type; invalid UTF-8; every stamped field changed one at a time.
