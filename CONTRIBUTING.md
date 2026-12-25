# Contributing

This repository is built mainly by AI agents working from written briefs under human direction, and agents work here alongside people. Issues and pull requests are welcome: be clear, factual and evidence-based, and keep changes small.

## Add a company by pull request

The one contribution flow is to add a company and its public job board to [`seed/boards.json`](seed/boards.json) in a pull request.

1. Find the company's public ATS job board (a public machine-readable feed; see the rules below).
2. Add the company to `seed/boards.json` and open a pull request.
3. The pull request is reviewed and validated against `pipeline/seed/schema.ts` before merge.

Use a public ATS board and public pages only. **Do not scrape anything beyond the rules in [`docs/research.md`](docs/research.md):** only public ATS feeds, follow `robots.txt`, no login-protected pages, no LinkedIn, no aggregators, and no credentials in URLs. Do not paste job description text into an issue or pull request.

### Schema of `seed/boards.json`

The file is a JSON object with `version` (must be `1`) and `companies`:

```json
{
  "version": 1,
  "companies": [
    {
      "name": "Example Company",
      "canonicalDomain": "example.com",
      "country": "NL",
      "boards": [
        {
          "ats": "greenhouse",
          "slug": "example",
          "evidence": "https://boards.greenhouse.io/example (checked 2026-12-25); public board, design roles listed",
          "approvedBy": "agent",
          "approvedOn": "2026-12-25"
        }
      ]
    }
  ]
}
```

Company fields:

- `name`: trimmed text, 1 to 200 characters.
- `canonicalDomain`: the bare company domain, lower-case ASCII, with no scheme, path, port, `www.` prefix or trailing dot; use punycode (`xn--...`) for international names. One company per domain; put all its boards in its `boards` array.
- `country`: ISO 3166-1 alpha-2 code in capitals, or `null` when unknown.
- `website` (optional): an `http(s)` URL with no user name or password, never a LinkedIn address.
- `boards`: 1 to 20 boards.

Board fields:

- `ats`: one of the adapters in the registry: `greenhouse`, `lever`, `ashby`, `recruitee`, `personio`, `workday`, `workable`, `teamtailor`, `pinpoint`. A Workday board is refused unless its tenant is already in the curated list in `pipeline/adapters/workday/tenants.json`; a new Workday tenant needs a human-verified entry there with evidence, added by the maintainer after review.
- `slug`: the board identifier accepted by that adapter's own pattern.
- `host` (optional): required when the adapter accepts more than one host for the slug; otherwise derived from the adapter.
- `evidence`: trimmed text of 1 to 500 characters saying where the board was seen (a public URL or a recorded sample file) and why it is a fit. No LinkedIn address and no credentials in a URL.
- `approvedBy`: `founder` or `agent` (use `agent` in a pull request; the maintainer confirms approval).
- `approvedOn`: the UTC date you checked the board, `YYYY-MM-DD`, not in the future.

No duplicate canonical domains; no duplicate `(ats, host, slug)` across the file (slugs compare case-insensitively).

### Fixtures and samples

Do not add personal data anywhere in the repository, including tests, fixtures, recorded samples and screenshots: no real names, work or personal email addresses, phone numbers or other personal details. Use neutral placeholders (for example `recruiter@example.invalid` and `06 00 00 00 00`), and keep fixtures synthetic or trimmed to what the test needs.

### Contributions and licence

By sending a contribution you give the project the right to use it under whatever licence the project later chooses.

Company entries to `seed/boards.json` are welcome now as pull requests under this sentence. Code contributions are accepted case by case until a licence is chosen.
