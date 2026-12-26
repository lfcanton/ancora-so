# Recruitee fixtures (D8c)

**Recorded** (`real-*`): one GET per shape on 2026-12-22 against a public board (`aaff`; User-Agent
`ancora/1.0 (+https://ancora.so/about)`), shortened captures: descriptions truncated to about 300 characters, structure unchanged (from `docs/briefs/row-d8c-samples/`). Field names and shapes are
the feed's. The capture kept 6 of the board's 307 offers (its own `_note` says "7 of 307": the file holds 6) and
re-serialised the body (the `_note` key the capture added was dropped), so the exact bytes on the wire are unverified;
the full body was 4,738,311 bytes (4.7 MB, just under the 5 MiB default cap).

| File | What it is |
|---|---|
| `real-board.json` | `GET https://aaff.recruitee.com/api/offers/`: 6 of 307 offers (`{ offers }`). Variety: `hybrid` only (3), `on_site` only (2), `hybrid` AND `on_site` both true (1, the real quirk: not stated); a null `department` (an open application); a salary with a min, a max and a NULL period; a salary with only a max; two all-null salaries; `employment_type_code` `fulltime_permanent`, `fulltime`, `internship`, `fulltime_fixed_term`; a title with a narrow no-break space (U+202F); `locations` with 1, 2 and 4 entries; a `location` that disagrees with the city (`Nederland, Gelderland, Nederland` with a place named Tilburg); `requirements` null on every offer; `close_at` null on every offer; the large `translations` object kept apart from its shortened description (never read) |
| `real-board-404.json` | the body of a 404 for a board that does not exist: exactly `{"error":"Not Found"}` (21 bytes; `404 application/json; charset=utf-8`, `server: Cowboy`, a `x-request-id`, no redirect). **The definitive-not-found evidence is the media type, this body AND the two headers** (D8c-9): the body alone is a stock error shape. The headers are not a file here; the tests build them (`new Headers({ server: 'Cowboy', ... })`, from `docs/briefs/row-d8c-samples/not-found.headers.txt`) |
| `real-titles.json` | the 307 titles with their `location` and `city` of the whole captured board (titles and places only; mostly Dutch) |

**Privacy edit (CL1a):** the recruiter names, work email addresses and phone numbers named in the recorded
descriptions (and copied into the derived fixtures) were replaced by neutral placeholders
(`recruiter@example.invalid` and `06 00 00 00 00`); the fixture content is therefore partly synthetic. Only those
contact details and the shortened descriptions changed; every other field is as captured. The other nine Recruitee fixtures that contain addresses
were checked and hold only machine inbox ids (of the form `inbox-id@<tenant>.recruitee.com`), not personal data.

**Synthetic** (`synthetic-*`): made by hand or by editing the recorded offers, because the real failure or value was
not captured. They say what a failure of that kind would plausibly look like; none is evidence of what Recruitee really sends.
The offers inside `synthetic-content-cases.json` and `synthetic-salary-cases.json` are the real second offer with a short
description, edited per case.

| File | What it is |
|---|---|
| `synthetic-empty.json` | an empty board: `{"offers":[]}` (UNVERIFIED live) |
| `synthetic-generic-404.html`, `synthetic-html-200.html` | a proxy's HTML 404 and an HTML page served with a 200 |
| `synthetic-404-other-json.json` | a 404 JSON with the error member and another one (not the API's body) |
| `synthetic-truncated.json` | the real board cut in the middle |
| `synthetic-schema-*.json` | one thing wrong each: an array as the root, `{"offers":null}`, an error object under a 200, an offer without `id`, an `id` as a string, a blank `title`, a repeated `id`, `published_at` in ISO form and with an impossible date, an offer with neither `description` nor `requirements` (D8b-1 and D8c-8) |
| `synthetic-content-cases.json` | 20 offers of the real shape for the text and mapping rules: a padded title, requirements present, an empty description (CONFIRMED empty), requirements only, `status: archived`, a `close_at` in the past, in the future, equal to the default test clock (`2026-12-22 10:00:00 UTC`) and malformed (`31/01/2027`), the three work-mode booleans in every combination that matters (none, one each, hybrid + on_site), several places with a duplicate, a blank and a nameless entry, the same place twice, `locations: null`, a blank location with no department and no type, no `published_at`, the epoch |
| `synthetic-salary-cases.json` | 26 offers for the salary rules: one range per period (month, year, week, day, hour with decimals), a max with no min (the real intern shape), a min with no max, the real null period, another period word, a capitalised period, no currency, a lower-case and a four-letter currency, both bounds null, min above max, numbers instead of strings, an exponent, a thousands separator and decimal comma, a negative, a leading space, empty strings, `salary` null and absent, zero, a 401-digit number |

Generated inside the tests, not stored: a 6 MB board and a 33 MiB one (the response-cap tests), a body of exactly
32 MiB and one byte more (streamed), a 300 KB description, a 1 MB title, statuses (410, 403, 429, 503, 500, 206) and
`Retry-After` headers (a status and a header need no file).

**Real salary shapes, D8c-6** (`real-board.json`): 3 of the 6 offers map to a structured salary (the two monthly ranges
`2655`-`4140` and `2655`-`3094` EUR, and the intern's `900` EUR max-only). The other three do not: the first has `5086` to
`8476` EUR with a NULL period (the amount alone is ambiguous: it is never presented as monthly or yearly) and the two open
applications have every field null. `salaryRaw` is null for all six (the feed has no text form of the pay).

**Real work-mode shapes, D8c-4** (`real-board.json`): 5 of the 6 offers map (`hybrid` x3, `on_site` x2); the internship has
`hybrid` and `on_site` both true and maps to null. `remote` is false on all six (and on all 307).
