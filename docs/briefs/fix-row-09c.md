You are the Builder for Job Board. Repo: .. Work only inside this repo. Third fix round for row 9 (Ask parser, lib/ask): two musts plus two the Lead promoted. Do NOT edit lib/filters.

Read first: CLAUDE.md; docs/design-system.md AC-K22; docs/reviews/rows.md section "Row 9 re-review 2 (Checker, 2026-12-20)" findings 9S-1 to 9S-5 (file:line and repros); lib/ask/index.ts and ask.test.ts.

Fix exactly these:
1. **9S-1 (must).** After a resolved term, "in us" / "from us" must still resolve Country United States on the live path: "senior in us", "salary in us", "london in us", "senior from us", "senior jobs in us" typed key by key end equal to one-shot. Keep a place-cue stop word (in, from, based, at) while it is followed by a 1 or 2 letter last word (or hold "in" + a short last word as `pending`), as the Checker suggests. Add those phrases (with a resolved term BEFORE the cue) to the key-by-key list and to the random property pool.
2. **9S-2 (must).** `pending` and so `draft` must be rebuilt from the REMAINING tokens from `pendingStart` on (their raw text joined as typed), not sliced from the raw input: "product senior", "with senior", "sal senior", "figma with senior " give `draft` without "senior" (the Level chip took it). Tests for each.
3. **9S-3 (promoted).** Plural role phrases must not leave a stray "s": "ux designers", "product designers", "ui designers", "interaction designers", "design managers" typed key by key must end equal to one-shot. Add the plurals as dictionary synonyms of the same roles, or make a term that ends at an open last word wait one more key; pick the smaller change and say which. Add the five phrases to the key-by-key list.
4. **9S-5 (promoted, docs only).** Update the doc comments: stop-word dropping is a second glue source next to chip removal ("product in design uk" gives Role Product design); `draft` and `rest` keep one trailing typed space on purpose (otherwise the visitor can never type the next word).

Not in this round: 9S-4 (default-region "europe jobs"; goes to row 10).

Rules: pure, deterministic, typed, no new dependencies; tests assert behaviour. Do not touch docs/ or prototypes/. Do not commit. Do not read outside the repo.

Done means, with real output pasted: `npm run lint`, `npm run typecheck`, `npm test` all pass; the case count; files changed. Do NOT run `npm run build-storybook`, `npm run e2e` or `npm run check:stories`: nothing in the UI changes, and a Checker is using the same Storybook build and e2e ports in this checkout right now. Failures in files outside lib/ask are not yours: say so.
