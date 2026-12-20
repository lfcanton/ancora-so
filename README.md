# Job Board

A free aggregator of product design and UX jobs, worldwide with a Europe focus. See `docs/brief.md` for the product and `CLAUDE.md` for working rules.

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
