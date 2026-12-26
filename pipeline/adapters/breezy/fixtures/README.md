# Breezy HR fixtures (row D28c)

Which of these files are REAL (recorded 2026-12-26 on tenant `mapon`, User-Agent `ancora/1.0 (+https://ancora.so/about)`, no cookie, no key; the `set-cookie` and CSP header lines were scrubbed; `list` live 200 on 2026-12-25 and 2026-12-26) and which are SYNTHETIC (written by the row's builder from the real list, changing one thing each, for a case the real feed did not show). The sample tenant is `mapon` (Mapon, 17 postings, none a design role: the corpus is far too small to say anything about titles). Bodies are verbatim except the street-address redaction (J174); `*.headers.txt` hold the response headers, status line first.

The original response headers remain in `docs/briefs/row-d28c-samples/`; these fixtures are the files the tests read. Street addresses replaced, J174: `streetAddress.custom` is `Street 1`, `streetAddress.location` is city-level (`Rīga, Latvia`) and route `components` are `Example Street 1` in the real list; the synthetic copies carry `Street 1`.

## Real

| File | What it is |
|---|---|
| `real-list.json` | `GET https://mapon.breezy.hr/json`: `200 application/json; charset=utf-8`, `server: envoy`, weak `etag`, `via` CloudFront, no `Retry-After`, no rate-limit header. A **bare JSON array** of 17 postings, 16,927 bytes after the redaction (about 1 KB a posting, no description). Each is `{ id, friendly_id, name, url, published_date, type { id, name }, location { id, country { name, id }, city, primary, is_remote, streetAddress?, name }, locations[], department, salary, company }`. Three postings have `country.name` `Worldwide`, a null `city`, `is_remote: true`; five have a city with `is_remote: true` (Rīga, Tallinn, Vantaa, Barcelona); `department` is `""` on 16 and null on 1; `salary` is free text. **No description, no apply URL beyond `url`, no updated date.** |
| `real-list.headers.txt` | Its headers. |
| `real-tenant-404.html`, `real-tenant-404.headers.txt` | `GET https://ancoranosuchtenant98765.breezy.hr/json`: `404 text/html; charset=utf-8`, `server: envoy`, `x-robots-tag: noindex`, `cache-control: public, max-age=300`, 3,265 bytes of HTML whose `<title>` is `Career portal not found \| Breezy HR`. A switched-off feed, a 403, a challenge, a 429 and a closed job were NEVER seen. |
| `real-robots.txt`, `real-robots.headers.txt` | `GET https://mapon.breezy.hr/robots.txt`: `User-Agent: *`, an empty `Disallow:`; `User-Agent: AhrefsBot` `Disallow: /`. `/json` is allowed. |

## Synthetic: shape, status and list cases (each derived from `real-list.json` or written from the captured shapes)

| File | Case |
|---|---|
| `synthetic-empty.json` | `[]`: a valid empty board (the classifier judges it). |
| `synthetic-object-root.json` | `{ "jobs": [] }`: an object root, `schema_changed`, never zero jobs. |
| `synthetic-string-root.json` | `"[]"` (a JSON string root), `schema_changed`. |
| `synthetic-null.json` | `null`, `schema_changed`. |
| `synthetic-truncated.json` | The first 240 characters of the real list: `malformed`. |
| `synthetic-wrong-content-type.json` | The valid JSON of one posting, used with `text/plain`: `malformed` (wrong content type). |
| `synthetic-html-200.html` | An HTML maintenance page under a 200 (HTML where JSON was expected: the shared D26d challenge sign; also served under a JSON type). |
| `synthetic-xml-200.xml` | An XML document under a 200 (its own XML type: `malformed`; under a JSON type: the shared markup challenge sign). |
| `synthetic-404-generic.html` | The stock HTML 404 of a proxy (`server: envoy` without the vendor title): not definitive. |
| `synthetic-challenge-429.html` | A Cloudflare-style challenge page ("Just a moment..."): used with a 429 and `cf-mitigated: challenge`. NEVER SEEN on Breezy. |
| `synthetic-duplicate-id.json` | Two postings with the same id: `schema_changed`. |
| `synthetic-missing-id.json` | A posting with no id: `schema_changed`. |
| `synthetic-missing-name.json` | A posting with no name: `schema_changed`. |
| `synthetic-url-other-host.json` | A posting whose `url` is on `other.breezy.hr`: `schema_changed`. |
| `synthetic-published-date-future.json` | `2099-01-01T00:00:00.000Z`: healthy, posted date unknown. |
| `synthetic-published-date-blank.json` | `""`: healthy, posted date unknown. |
| `synthetic-published-date-malformed.json` | `2026-02-30T25:61:61Z`: healthy, posted date unknown. |
| `synthetic-published-date-relative.json` | `2 days ago`: healthy, posted date unknown. |
| `synthetic-is-remote-true.json`, `-false.json`, `-null.json`, `-string.json` | `is_remote` `true`, `false`, `null`, `"true"`: only the boolean `true` is mapped to remote. |
| `synthetic-country-worldwide.json` | `country.name` `Worldwide`, no city, `is_remote` true: healthy, no location emitted, remote. |
| `synthetic-country-empty.json` | `country.name` `""` and a city: healthy, the city alone. |
| `synthetic-country-missing.json` | a country object without `name` and a city: healthy, the city alone. |
| `synthetic-locations-empty.json` | `locations: []` with `location` present: healthy, the `location` fallback is used. |
| `synthetic-locations-two.json` | `locations[]` with two items (Saurieši primary, not remote; Tallinn secondary, remote): `locationRaw` the first, `locationsRaw` both, remote only from the primary. |
| `synthetic-blank-type.json` | `type` with a blank `name`: healthy, no employment type (`type.id` is never mapped as the label). |
| `synthetic-department-filled.json` | A filled `department` and a salary string: department mapped, salary and salaryRaw stay null. |

## Generated inside the tests, never stored

`MAX_POSTINGS` and `MAX_POSTINGS + 1` (and 5,000) postings; a generated list of `MAX_POSTINGS` at about 1 KB a posting; a 1 MB title; a 501-character department; a posting with a canary `streetAddress`; a posting whose primary location is the second one; `is_remote` `true`, `false`, `null`, `"true"`, `1`; the two-item and empty `locations` variants; a body at the exact 2 MiB cap and one byte over; seconds of spacing with a fake clock; 403, 410, 429 with and without `Retry-After`, 500, 503 with and without `Retry-After`, 206, 301, 302, 307, 308; a wrong content type and a wrong charset; invalid UTF-8; one and two BOMs; every stamped field changed one at a time.
