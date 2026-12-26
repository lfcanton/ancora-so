# Workable fixtures (row D26a)

Which of these files are REAL (recorded 2026-12-24, one `GET` per shape, User-Agent `ancora/1.0 (+https://ancora.so/about)`, no cookie, no key) and which are SYNTHETIC (written by hand or by a script for a case the real board did not show). The sample board is `airhelp` (AirHelp, 2 distinct jobs open at the time, neither a design role: the corpus is far too small to say anything about titles). Cookies the live detail answer set were not kept. Real bodies are shortened captures: descriptions truncated to about 300 characters, structure unchanged; the 404 bodies and header files are verbatim, with the header values as they were (`x-sv` is the same value on all four).

## Real

| File | What it is |
|---|---|
| `real-list.json` | `GET https://apply.workable.com/api/v1/widget/accounts/airhelp`: 200 `application/json; charset=utf-8`, 4,161 bytes, 6 ROWS = 2 distinct jobs (`42280F3F66` once, `7522F59670` in 5 cities). |
| `real-list.headers.txt` | Its response headers. |
| `real-detail.json` | `GET https://apply.workable.com/api/v2/accounts/airhelp/jobs/42280F3F66`: 200, 1,197 bytes (`state` `published`, `workplace` `on_site`, `department` an ARRAY, `benefits` empty). |
| `real-detail.headers.txt` | Its headers (it also set cookies; not kept). |
| `real-list-404.txt` | An unknown list slug: 404 `text/plain; charset=utf-8`, the body is exactly `Not Found` (9 bytes, no newline). |
| `real-list-404.headers.txt` | Its headers (`x-sv`, `x-kb`, `x-ts`, `server: cloudflare`). |
| `real-detail-404.txt` | An unknown shortcode: 404 `text/plain; charset=utf-8`, exactly `Job not found` (13 bytes). |
| `real-detail-404.headers.txt` | Its headers. |

## Synthetic (the real shapes with one thing changed)

| File | Case |
|---|---|
| `synthetic-list-group-of-five.json` | One job in 5 rows: Paris, Lyon, Lyon again (a repeated place), Nice (`hidden: true`) and Lille, plus a second job: 3 places remain, 1 hidden dropped. |
| `synthetic-list-title-disagrees.json` | Two rows of one shortcode with different titles: `schema_changed`. |
| `synthetic-list-published-on-disagrees.json` | Two rows of one shortcode with different `published_on`: `schema_changed`. |
| `synthetic-list-empty.json` | `{"jobs":[]}`: a valid empty board (the classifier judges it). |
| `synthetic-list-no-locations.json` | A row with no `locations` key: no place. |
| `synthetic-list-blank-published-on.json` | `published_on` is `""`: no date, no revision. |
| `synthetic-schema-array-root.json`, `-jobs-null.json`, `-row-without-shortcode.json`, `-locations-null.json` | The root is an array; `jobs` is null; a row has no `shortcode`; `locations` is null: all `schema_changed`. |
| `synthetic-schema-published-on-invalid.json`, `-published-on-iso.json` | `2026-02-30`; an ISO date-time instead of a day: `schema_changed`. |
| `synthetic-404-generic.html` | The stock HTML 404 of a proxy. |
| `synthetic-html-200.html`, `synthetic-challenge-200.html` | An HTML page and a bot-challenge-like page under a 200: `malformed`. |
| `synthetic-truncated.json` | The first 3,000 characters of the real list: `malformed`. |
| `synthetic-detail-draft.json`, `-internal.json` | `state: "draft"`; `isInternal: true`: the posting is `listed: false`. |
| `synthetic-detail-shortcode-mismatch.json` | The detail answers another shortcode: `schema_changed`. |
| `synthetic-detail-all-parts-absent.json` | No `description`, `requirements` or `benefits` key: `schema_changed` (never an erased description). |
| `synthetic-detail-description-empty-string.json` | `description: ""`, the others null: a confirmed empty description (`''`). |
| `synthetic-detail-only-benefits.json` | Only `benefits` has text. |
| `synthetic-detail-workplace-remote.json`, `-hybrid.json`, `-unknown.json` | `workplace` `remote`, `hybrid` and a word never seen: all verbatim. |
| `synthetic-detail-title-blank.json`, `-state-missing.json`, `-department-string.json` | `schema_changed`. |

Generated inside the tests, never stored: a 300 KB description, a 1 MB title, boards of 300, 750 and 5,000 distinct jobs, bodies at the byte cap.
