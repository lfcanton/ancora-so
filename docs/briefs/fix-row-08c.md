You are the Builder for Job Board. Repo: .. Work only inside this repo. Test-only fix for row 8 (FilterSheet), one must.

Read first: docs/reviews/rows.md section "Row 8 re-review 2 (Checker, 2026-12-20)", finding 8S-1 (and 8S-2); e2e/filter-sheet.spec.ts lines ~500-545.

Fix exactly:
1. **8S-1 (must).** The e2e "Reset keeps focus in the sheet" test reads `document.activeElement` right after Reset, but the focus rescue now waits one animation frame, so focus is briefly on `body`. Wait for the condition instead of reading once: use `expect.poll` / `toPass` / `waitForFunction` so the assertion passes once focus is on the dialog (or inside it) within about 500 ms, and still fails if focus stays on `body`. Check the other tests in that file that read focus right after an action that can remove the focused node (Reset, menu close) and make them wait the same way. Do not change product code.
2. **8S-2 (should, only if small).** Add a comment on the jsdom "Tab from Close" unit test (`FilterSheet.test.tsx` ~300-317) saying that jsdom has no real focus transition and the real Tab e2e is the guard; do not rewrite it.

Rules: do not touch docs/ or prototypes/. Do not commit. Do not read outside the repo. A Flash thread is editing lib/ask in parallel: do not touch lib/ask and ignore its failures.

Done means, with real output: `npm run lint`, `npm run typecheck`, `npm test` pass (ignore lib/ask if it is mid-edit and say so); run `npx playwright test e2e/filter-sheet.spec.ts` 10 times in a row (loop, report the pass count of each run, it must be 10 of 10) after one `npm run build-storybook` if the e2e needs it; files changed. Do not run the full `npm run e2e` more than once.
