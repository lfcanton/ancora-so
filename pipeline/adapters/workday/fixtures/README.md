# Workday fixtures (row D26d): ALL SYNTHETIC

There is **no real capture** of a Workday response in this repository: the row made no network request. Every file below was written by hand
from the field list of `docs/research.md` §2.1c (S3i, one live list page and one live detail of the Philips tenant on 2026-12-24, read by the
Lead and not stored). A shape that is only secondary-sourced is **UNVERIFIED** and says so. Company names, titles, ids and texts are invented
(the requisition numbers `R-1000nn` and `R-2000nn` are not real). A real capture of the first live run must replace or sit beside these.

| File | What it is | Basis |
|---|---|---|
| `list-page-1.json`, `list-page-2.json` | A 3-posting board in two pages of 2 (`total` 3; the test sets the page size to 2, the real `limit` is 20) | field list of §2.1c (`total`, `jobPostings`, `facets`, `userAuthenticated`; `title`, `externalPath`, `locationsText`, `postedOn`, `bulletFields`) |
| `list-empty.json` | `total: 0`, `jobPostings: []`: a healthy empty board | UNVERIFIED (expected shape) |
| `list-missing-jobpostings.json`, `list-null-jobpostings.json` | `jobPostings` absent / `null`: a schema change, never an empty board | synthetic fault |
| `list-duplicate-path.json`, `list-total-string.json` | duplicate `externalPath`; `total` as a string | synthetic faults |
| `list-title-entities.json` | a title with `&amp;`, `&lt;`, a dash and quotes (stays verbatim) | synthetic |
| `list-posted-forms.json` | every `postedOn` form: `Posted Today`, `Posted Yesterday`, `Posted 3 Days Ago`, `Posted 1 Day Ago`, `Posted 30+ Days Ago`, lower case, a Spanish phrase, an empty string | `Today` and `Yesterday` seen live; `N Days Ago` and `30+` are secondary-sourced: UNVERIFIED |
| `detail-R-100001.json`, `-100002`, `-100003` | a detail with EVERY field of §2.1c (`jobPostingInfo.id`, `title`, `jobDescription`, `location`, `postedOn`, `startDate`, `timeType`, `jobReqId`, `jobPostingId`, `jobPostingSiteId`, `country`, `canApply`, `posted`, `includeResumeParsing`, `jobRequisitionLocation`, `externalUrl`, `questionnaireId`; `hiringOrganization`, `similarJobs`, `userAuthenticated`); `-100002` has two distinct places, `-100003` is part time | field list of §2.1c; the extra places, `Part time` and an HTML description with entities are synthetic |
| `detail-R-100004-minimal.json` | no `externalUrl` and no `title` (the tenant site URL and the list's title are used) | synthetic |
| `detail-no-description.json`, `detail-null-description.json`, `detail-no-info.json` | `jobDescription` missing / null, `jobPostingInfo` missing: a schema change | synthetic faults |
| `challenge-429.html` | a Cloudflare-style "Just a moment..." page (served with 429 + `cf-mitigated: challenge`, or under 200, or 403) | the real one was seen on NVIDIA (§2.1c) and not kept; this text is invented |
| `html-404.html`, `json-404.json`, `json-422.json` | a generic HTML 404; a JSON 404 and a JSON 422 | the REAL error body of a 404 or 422 is UNVERIFIED (secondary sources only: wrong tenant 422, wrong site 404); these bodies are invented |
| `robots-allow.txt`, `robots-disallow-wday.txt`, `robots-disallow-site.txt`, `robots-nvidia-style.txt`, `robots-philips-style.txt` | five robots.txt files for the site `jobs-and-careers`: allow all; disallow `/wday/cxs/`; disallow the site path; a NVIDIA-style `Disallow: /{site}Research/` beside `Allow: /{site}/` (must NOT block the site: prefix semantics, RFC 9309); a Philips-style `Disallow: /Internal-Job-Postings-.../` | the two real files (§2.1c) in outline, rewritten for the test site |

Cases built inside the tests instead of stored (each is a table of data in the test): a full page of 20, drift inside and outside the allowance, an empty
page before `total`, a `total` above the cap, 200 pages, invalid UTF-8, a BOM, a 1 MB title, a body over the cap, 403, 410, 429 with and without
`Retry-After`, 503, 500, a detail that fails.
