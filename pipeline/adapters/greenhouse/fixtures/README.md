# Greenhouse fixtures (D7b)

**Recorded** (`real-*`): one GET per shape on 2026-12-22 against a public board (User-Agent
`ancora/1.0 (+https://ancora.so/about)`), shortened captures: descriptions truncated to about 300 characters, structure unchanged (from `docs/briefs/row-d7-samples/`). Field names and
shapes are the feed's; the files keep the capture's JSON formatting (the capture re-serialised the
bodies, so the exact bytes on the wire, spacing included, are unverified).

| File | What it is |
|---|---|
| `real-index.json` | `GET /v1/boards/{slug}/jobs`: 7 jobs of a 152-job board (`meta.total` edited to 7 by the capture) |
| `real-detail-<id>.json` | `GET /v1/boards/{slug}/jobs/{id}` for each of the 7 jobs (content is entity-escaped HTML) |
| `real-titles.json` | the 152 titles and locations of the whole captured board (titles and locations only) |
| `real-board-404.json` | the body of a 404 for a board that does not exist (the same shape as a job that does not) |

**Synthetic** (`synthetic-*`): made by hand or by editing the recorded files, because the real failure
was not captured (a switched-off board, a 429, a 5xx, a truncated body). They say what a failure of
that kind would plausibly look like; none is evidence of what Greenhouse really sends.

| File | What it is |
|---|---|
| `synthetic-empty.json` | an empty board: `{"jobs":[],"meta":{"total":0}}` |
| `synthetic-generic-404.html`, `synthetic-html-200.html` | a proxy's HTML 404 and an HTML page served with a 200 |
| `synthetic-truncated-index.json` | the real index cut in the middle of a job |
| `synthetic-schema-*.json` | the real index with one thing wrong: no `jobs`, `jobs` an object, `meta.total` a string, a job without `id`, an `id` as a string, an unparseable `first_published`, a repeated `id` |
| `synthetic-detail-unrelated.json`, `synthetic-detail-invalid.json` | a detail of an unrelated shape, and a truncated one |
| `synthetic-content-cases.json` | a table of `content` values (entity-escaped HTML, as the feed sends it) and the text they must become |

Generated inside the tests, not stored: a 732-job board (the request-count test), a 300 KB
description, statuses (429, 503, 500, 410) and `Retry-After` headers (a status and a header need no
file).
