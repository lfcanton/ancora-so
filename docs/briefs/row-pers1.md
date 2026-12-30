# Row PERS1 (Builder): the Personio adapter reports "schema changed" on one real board

Evidence: in the first live ingest (GitHub run 52667333190) the board `personio` on host `personio.jobs.personio.de` (boards.id 1, tier candidate, 2 consecutive failures, never healthy) failed with "schema changed". The other Personio board, `ottonova` (`ottonova.jobs.personio.de`), is healthy with 9 postings through the same adapter, so the adapter works for most feeds and something specific to this feed differs.

Read first: `CLAUDE.md` (Shared Mac rules), `docs/architecture.md` section 4 on adapters and failure classes if you need it, and the adapter `pipeline/adapters/personio/` (`adapter.ts`, `parse.ts`, `xml.ts`, `posting.ts`, `notFound.ts`, `contentType.ts`, tests and `fixtures/`). Find where "schema changed" is produced (start with `pipeline/core/classifyFetch.ts`).

Task:
1. Reproduce, read-only and polite. Fetch the real public feed of that one host once or twice with the adapter's own fetch path (or a small script under `private/qa/pers1/`, git-ignored, that calls the adapter's parse on the response; respect robots.txt and the adapter's etiquette; no database writes, never read `.env*`). Save the raw response under `private/qa/pers1/` (not in the repo) and find exactly what the parser rejects (an element or attribute that is new, missing or renamed, an empty job list, a changed wrapper, an HTML or redirect body, a different content type). State the cause with evidence.
2. Fix at the root with the smallest change in the adapter: accept the new shape while still rejecting a genuinely broken feed (the "schema changed" detector must keep working for real changes). If the cause is that this tenant has no feed or is not a Personio careers feed at all (for example a redirect to an HTML page, or zero positions), do NOT bend the adapter: report it and propose the board-level action (the existing `npm run board` operator path or a seed change), and stop.
3. Tests: add a fixture (a trimmed, anonymised-as-needed copy of the new shape; never invent postings that look real) and tests in `pipeline/adapters/personio/` that cover the new shape and still pin the old one and the genuine-break rejection.
4. Done means: an adapter-level dry fetch of that real board, with no database, returns healthy with N postings (report N and 3 sample titles with their apply URLs), and the adapter tests plus the neighbours pass.

Gates: lint 0 warnings (ignore `private/`), typecheck, `npm test -- --maxWorkers=2` (the whole unit suite once at the end; focused runs while working), no browser tests needed. Do not commit, do not push. Stop only processes you started, by PID.

Report: root cause with evidence, files changed, the dry-fetch result (N and samples), test counts, commands run.
