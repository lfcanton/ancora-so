You are the Builder for Job Board. Repo: .. Work only inside this repo. Fix round for row 7 (FilterRail): musts only (J66).

Read first: CLAUDE.md; docs/design-system.md §1 (rule 2: touch is 44 at phone widths), AC-K6, AC-K22 rule (4); docs/reviews/rows.md section "Row 7 (Checker, 2026-12-20)" findings 7-1 and 7-2 (file:line, repro); lib/filters/index.ts; components/product/FilterRail/; components/primitives/Menu/Menu.tsx; prototypes/a.html around line 179 (`add` of a second country sets the region to Worldwide and keeps both countries).

Fix exactly these:
1. **7-1.** At 390 px the Menu's radio items and its search field stay 28 px tall (Menu.tsx ~809 and ~850-863) while checkbox rows are 44 px. Make every interactive Menu target 44 px at phone widths (same breakpoint and mechanism the checkbox rows use) and 28 above it; heading rows excluded. Add an e2e that measures every interactive element of the open InlineMenus story and the Date posted menu at 390 px (all >= 44) and at 1280 (28).
2. **7-2 (promoted to must by the Lead).** Ticking a country from another region (via the Country menu search) must set the region to Worldwide ("all") and KEEP the countries already picked, as in the prototype and AC-K22 rule 4. Today the region changes to the new country's region and previously picked countries from other regions are dropped. Changing the region through the Region radios still drops countries outside the new region (AC-K6). Fix in lib/filters (pure) with unit tests: pick Germany, then United States -> region all, both kept; pick Germany then radio region Europe -> Germany kept; pick Germany then radio region North America -> Germany dropped. Add a FilterRail test for the same sequence through the UI.

Do not add props unless unavoidable (list any). Rules: tokens only (lint must pass); tests assert behaviour/geometry, not class strings; keep existing e2e passing; do not touch docs/ or prototypes/; do not commit; do not read outside the repo.

Done means, with real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; measured values from the e2e logs; files changed.
