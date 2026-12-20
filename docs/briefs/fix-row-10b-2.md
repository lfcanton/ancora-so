You are the Builder for Job Board. Repo: .. Work only inside this repo. Small second fix round for row 10b (AskField echo guard): one must.

Read first: docs/reviews/rows.md section "Row 10b re-review (Checker, 2026-12-20)" finding 10bR-1; components/product/AskField/AskField.tsx (~lines 490-530, the emitted-values list that ignores late echoes of `query`) and its test.

Fix exactly this:
1. **10bR-1 (must).** The late-echo guard has no time limit: with focus in the field, an external reset of `query` to "" is ignored if "" is in the emitted list (field started empty, or after Clear), so the field keeps "figma" while the parent's `query` is "". Count a value as an echo only if it was emitted within the last ~1500 ms (store `{value, at}`; prune older entries on every emit and every external change); an external `query` that equals an emitted value older than that window is a genuine external change and is adopted, also while focused. Keep what already works: a timeout, trimmed, URL-like or throttled echo inside the window never overwrites newer typing ("figma design" stays), Clear in flight, blur in flight. Use `performance.now()` or an injectable clock for tests. Unit tests: (a) field starts empty, type "figma", parent sets query "" after 2 s while focused → field adopts ""; (b) after Clear, same; (c) delayed echo inside the window is ignored (the existing tests); (d) an echo older than the window is adopted. An e2e case for (a) in e2e/ask-field.spec.ts.

Not in this round: 10bR-2, 10bR-3, 10bR-4 (backlog).

Rules: tokens only; tests assert behaviour. Do not touch docs/, prototypes/, lib/ask, lib/filters. Do not commit. Do not read outside the repo.

Done means, with real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; `npx playwright test e2e/ask-field.spec.ts e2e/sticky-bar.spec.ts` 3 times in a row (all pass); files changed.
