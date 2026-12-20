You are the Builder for Job Board. Repo: .. Work only inside this repo. Fix round for row 10a (AskField, FilterChips): one must plus the shoulds the Lead promoted. Do NOT edit lib/ask or lib/filters.

Read first: CLAUDE.md; docs/reviews/rows.md section "Row 10a (Checker, 2026-12-20)" (findings 10a-1…10a-8 with file:line and repros); components/product/AskField/AskField.tsx and FilterChips.tsx and their tests; e2e/ask-field.spec.ts.

Fix exactly these:
1. **10a-1 (must).** The 1 s pause (and any final parse) must not drop the trailing typed space that the live path keeps on purpose (`draft` keeps one trailing typed space). "figma ", pause, then "design" must give "figma design", not "figmadesign"; likewise "figma in " + "berlin", "senior ux " + "designer", and "remote from " + "spain" must end as Remote from Spain. The pause may resolve pending terms, but it must never change what the input shows beyond what `draft` says, and must keep the caret. Enter and blur may trim. Tests: unit and e2e for each of the four sequences (type, wait past the pause, type on).
2. **10a-4 (promoted).** FilterChips must not query the document for `data-ask-field`: add an explicit prop `searchInputRef?: RefObject<HTMLInputElement | null>` (and, in AskField, a way to receive/forward it, e.g. `inputRef` prop) so row 10b can wire two components together; fall back to doing nothing (not a document query) when absent. Clear any stale `pendingFocusRef` when the remove is rejected. Update stories/tests/e2e wiring.
3. **10a-2 (promoted).** The live region must announce a repeat of the same text (remove the Level Senior chip, add it again: announce "Added Level Senior" again), e.g. clear the region text first, then set it in the next frame, still at most once per 500 ms and never announcing a pending tail. Test it.
4. **10a-3 (promoted).** During IME composition (`compositionstart` to `compositionend`) the live loop must not parse or rewrite the input value; run one parse on `compositionend`. Add a unit test that fires composition events, and say in the report that real IME on a phone is unverified.
5. **10a-5 (promoted).** The `status` prop (`loading`) must change something visible and accessible: while `status === 'loading'` the hint line reads nothing new, the Clear and chips stay usable, and the field shows `aria-busy`; the Loading story must differ from Empty in the DOM and look (a quiet busy affordance with tokens only; no spinner library). Keep it minimal.
6. **10a-6 (promoted).** Fix the unit test title that says Escape clears nothing so it matches the behaviour (or the behaviour the brief wanted: if Escape clears the text in Chromium by the native search input, say so in the title and in a code comment).

Not in this round: 10a-7, 10a-8 (backlog).

Rules: tokens only (lint must pass); focus ring only on `focus-visible`; tests assert behaviour. Do not touch docs/ or prototypes/. Do not commit. Do not read outside the repo.

Done means, with the real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; run `npx playwright test e2e/ask-field.spec.ts` 3 times in a row (all pass); files changed; any API change.
