# Lever fixtures (D8a)

**Recorded** (`real-*`): one GET per shape on 2026-12-22 against a public board (User-Agent
`ancora/1.0 (+https://ancora.so/about)`), shortened captures: descriptions truncated to about 300 characters, structure unchanged (from `docs/briefs/row-d8a-samples/`). Field names and
shapes are the feed's. The capture re-serialised the bodies and the long texts were shortened to about 300 characters (whole words; HTML tags closed), so the exact bytes on the wire
and the real text lengths are unverified.

| File | What it is |
|---|---|
| `real-postings.json` | `GET /v0/postings/{slug}?mode=json`: 4 postings of a 315-posting, 6.2 MB board (a bare JSON array; no total, no pagination). The 4 have `workplaceType` `hybrid` and `onsite`, `categories.team`, no `department`, no `salaryRange` |
| `real-titles.json` | the 315 titles with their `location` and `allLocations` of the whole captured board (titles and locations only) |
| `real-board-404.json` | the body of a 404 for a board that does not exist: exactly `{"ok":false,"error":"Document not found"}` (the compact form the brief records; the capture file spaced it, a test checks both). Seen on both hosts |

**Synthetic** (`synthetic-*`): made by hand or by editing the recorded files, because the real failure
or value was not captured (a 429, a 5xx, a truncated body, `remote` and `unspecified`, a `department`). They say
what a failure of that kind would plausibly look like; none is evidence of what Lever really sends.

| File | What it is |
|---|---|
| `synthetic-empty.json` | an empty board: `[]` (research §2.1a recorded `spotify` as empty; the file itself is not a capture) |
| `synthetic-generic-404.html`, `synthetic-html-200.html` | a proxy's HTML 404 and an HTML page served with a 200 |
| `synthetic-truncated.json` | the real postings cut in the middle |
| `synthetic-schema-*.json` | one thing wrong each: an object as the root, `{"ok":false,...}` under a 200, a posting without `id`, `createdAt` as a string, `createdAt` as a float, a repeated `id`, `lists` not an array |
| `synthetic-content-cases.json` | 9 postings of the real shape that exercise the text rules: lists only, an HTML-only description, an empty one, `workplaceType` `remote` and `unspecified`, two distinct `allLocations` (plus a repeat and a blank), a `department`, plain parts with spaces around them, and `categories: {}` |

The EU host (`api.eu.lever.co`) has no fixture of its own: its happy path and its 404 reuse the files
above against the EU URL (the shape on that host is UNVERIFIED with a live EU board; no EU slug was known).

Generated inside the tests, not stored: a 6.2 MB board and a 33 MiB one (the response-cap tests), a 300 KB
description, statuses (410, 429, 503, 500) and `Retry-After` headers (a status and a header need no file).
