# Personio fixtures (D8d)

**Recorded** (`real-*`): one GET per shape on 2026-12-22 against a public board (`socialhub`; User-Agent
`ancora/1.0 (+https://ancora.so/about)`), shortened captures: descriptions truncated to about 300 characters, structure unchanged (from `docs/briefs/row-d8d-samples/`). Element names and
shapes are the feed's. The employee first name in the first description was replaced by the neutral placeholder `Recruiter`.

| File | What it is |
|---|---|
| `real-feed.xml` | `GET https://socialhub.jobs.personio.de/xml`: the feed of the board (2 positions, 11,010 bytes, about 5.5 KB per position; every description block truncated to about 300 characters of HTML with its tags closed). `200 text/xml` with NO charset in the header; the body starts `<?xml version="1.0" encoding="UTF-8"?>`; root `<workzag-jobs>`. Per position: `id`, `office`, `department`, `recruitingCategory`, `name` (with XML entities `&amp;` and numeric `&#039;` in plain text), `jobDescriptions` (10 and 8 `jobDescription` sections, each a `name` and a `value` holding a CDATA block of real HTML with white space around it), `jobDescriptionCombined` (the first section in one CDATA block, truncated the same way), `employmentType`, `seniority`, `schedule`, `yearsOfExperience`, `keywords`, `occupation`, `occupationCategory`, `createdAt` (ISO with `+00:00`), `applyUrl` (the `/job/{id}` page). The titles contain `*in`, `(m/w/d)` and `(Remote/Homeoffice)`. `subcompany` and `additionalOffices` are in neither position of this capture |
| `real-empty-descriptions.xml` | Row PERS1, recorded 2026-12-30: `GET https://personio.jobs.personio.de/xml` (board slug `personio`, User-Agent `ancora/1.0 (+https://ancora.so/about)`, one request, robots.txt `Allow: /`). `200 text/xml`; the full feed had 68 positions (47,529 bytes), trimmed here to the first 3 positions verbatim, structure unchanged. Every position has an empty `<jobDescriptions></jobDescriptions>` (no `jobDescription` child), no `jobDescriptionCombined`, and carries `subcompany` (3 of 3; on 66 of 68 in the full feed) and `additionalOffices` (on the second position; 22 of 68 in the full feed). The first position's title has a double space. This is the real tenant whose feed failed as `schema_changed` ("carry no description") |
| `real-board-404.html` | the body of a 404 for a board that does not exist (or whose feed the employer has not activated: UNVERIFIED which): `404 text/html; charset=utf-8`, Personio's "Page Not Found" page (2,472 bytes, `<title>Page Not Found</title>`, assets from `assets.cdn.personio.de`). **The definitive-not-found evidence is the media type, TWO markers of this page and one header** (a `content-security-policy` that names `personio.de`; the real 404 and the real 200 both carry it): an HTML not-found page is WEAKER evidence than Lever's or Greenhouse's JSON error. The headers are not a file here; the tests build them (`HTML_404_HEADERS` in `testing/support.ts`, from `docs/briefs/row-d8d-samples/not-found.headers.txt`) |

**Synthetic** (`synthetic-*`): made by hand (a generator over the real element names, not stored), because the real failure or
value was not captured. They say what a failure of that kind would plausibly look like; none is evidence of what Personio
really sends. The positions inside them are small (two short sections, a short combined block) and use the id `111`, the
office `Berlin`, the department `Design`, the apply URL `https://acme.jobs.personio.de/job/111`.

| File | What it is |
|---|---|
| `synthetic-empty-selfclosing.xml`, `synthetic-empty-pair.xml` | an empty board: `<workzag-jobs/>` and `<workzag-jobs></workzag-jobs>` (UNVERIFIED live) |
| `synthetic-two-positions.xml` | two positions: the second has no office, department, employment type or schedule |
| `synthetic-generic-404.html`, `synthetic-html-200.html`, `synthetic-404.json` | a proxy's HTML 404, an HTML page served with a 200, a 404 as JSON |
| `synthetic-wrong-root.xml` | well-formed XML whose root is `<feed>` (a schema change, not malformed) |
| `synthetic-truncated.xml` | the real feed cut in the middle (malformed) |
| `synthetic-doctype-entities.xml` | a DOCTYPE with nested internal entities (billion-laughs style, 5 levels): must be `malformed` and fast, with nothing expanded |
| `synthetic-doctype-plain.xml`, `synthetic-processing-instruction.xml`, `synthetic-encoding-latin1.xml` | a bare DOCTYPE, an `xml-stylesheet` processing instruction, a declaration of `ISO-8859-1`: each `malformed` |
| `synthetic-bom.xml`, `synthetic-crlf.xml` | a UTF-8 BOM before the declaration, and CRLF line ends: both fine |
| `synthetic-entities.xml` | `&amp;`, numeric `&#039;` and `&#x20AC;`, and `&lt;`/`&gt;` in plain text nodes and a numeric reference in the office: decoded once |
| `synthetic-nbsp.xml` | `&nbsp;` in a plain text node: an undefined entity in XML, so `malformed` |
| `synthetic-no-id.xml`, `synthetic-id-not-digits.xml`, `synthetic-id-too-long.xml`, `synthetic-name-blank.xml`, `synthetic-no-apply-url.xml` | a required field missing or wrong (schema changes) |
| `synthetic-created-no-offset.xml`, `synthetic-created-impossible.xml` | `createdAt` without an offset and with an impossible date (2026-02-30) |
| `synthetic-duplicate-id.xml`, `synthetic-repeated-office.xml` | a repeated `id` across two positions, and a repeated `office` inside one |
| `synthetic-position-in-position.xml`, `synthetic-text-in-root.xml`, `synthetic-element-in-leaf.xml` | an element in the wrong place: a position inside a position, text directly inside the root, an element inside `office` |
| `synthetic-section-without-value.xml` | a `jobDescription` with a `name` and no `value`, beside a combined block (the combined block is the description) |
| `synthetic-no-description.xml` | no `jobDescriptions` and no `jobDescriptionCombined` (a schema change, never an erased description) |
| `synthetic-combined-only.xml` | a position with only `jobDescriptionCombined` |
| `synthetic-cdata-escaped-lt.xml` | a literal `&amp;lt;` inside CDATA: the stored text must say `&lt;` (HTML decoded once) |
| `synthetic-cdata-brackets.xml` | a CDATA block whose HTML text holds `]]` and `]>` |
| `synthetic-additional-offices.xml` | `subcompany` and `additionalOffices` present (the real shapes are in `real-empty-descriptions.xml`): ignored |

Generated inside the tests, not stored: invalid UTF-8 bytes, a 300 KB description, a 1 MB title, a 6 MB feed (200 positions of
about 30 KB) and a 33 MiB one (the response-cap tests), a body of exactly 32 MiB and one byte more (streamed), nesting beyond
the guard, more than 100,000 positions, a 2 MiB text node and one character more, the adversarial bodies (a 5 MB text node, a
million tiny elements, 10,000 attributes, a long run of `&#` references), statuses (410, 403, 429, 503, 500, 206) and
`Retry-After` headers (a status and a header need no file), and the host mismatches.

**Real work-mode shapes**: none. The feed has no work-mode field; `(Remote/Homeoffice)` in the second real title is a hint for
the classifier (D10b), never read here. **Real salary shapes**: none; the feed has no pay.
