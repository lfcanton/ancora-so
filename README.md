# ancora

ancora is a free aggregator of product design and UX jobs, worldwide with a Europe focus: every relevant listing from the sources it covers, well filtered, always fresh, linking out to the original posting. See [ancora.so](https://ancora.so) · hello@ancora.so

**Status: under construction.** The site and this repository are still being built.

## How data flows

ancora reads public ATS job feeds, extracts facts and links out to the original posting. **It never copies job descriptions or other posting text**: every listing links to the company's own careers page and apply form. Recorded samples and fixtures in this repository are only test data, not a public archive of postings. See [`NOTICE`](NOTICE) for third-party data (GeoNames place names, CC BY 4.0).

## Develop

Requires Node.js and npm. Install dependencies with `npm install`. For end-to-end tests, install the Chromium browser once with `npx playwright install chromium`.

| Script | What it does |
|---|---|
| `npm run dev` | Start the Next.js dev server at http://localhost:3000 |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint (Next.js config) |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |
| `npm test` | Vitest unit tests |
| `npm run e2e` | Playwright end-to-end tests (Chromium only) |

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for how to suggest a company by pull request to `seed/boards.json`.

## Licence and contact

All rights reserved for now. Company entries to `seed/boards.json` are welcome now as pull requests under the contribution sentence in [`CONTRIBUTING.md`](CONTRIBUTING.md); code contributions are accepted case by case until a licence is chosen. For security reports, see [`SECURITY.md`](SECURITY.md). Contact: hello@ancora.so.
