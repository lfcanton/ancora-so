You are the Builder for Job Board. Repo: .. Work only inside this repo. Fix round for the J71 focus row: musts only (J66).

Read first: CLAUDE.md; docs/design-system.md §4 rows `focus.ring` and `border.control-focus` (J71); docs/reviews/rows.md section "J71 focus row (Checker, 2026-12-19)" (findings J71-1 and J71-2 with file:line and probe details); components/primitives/focusRing.ts and the primitives named there.

Fix exactly these:
1. **J71-1.** The focus ring of a single-select Menu item is clipped by the list's `overflow-y-auto` (components/primitives/Menu/Menu.tsx ~524 and ~596-605). Make the full ring visible on all four sides (e.g. inset the item's ring so it stays inside the clip box, or pad the list by the ring width; keep item geometry per §1). Add an e2e that focuses a single-select item and asserts the ring is not clipped (measure, e.g. screenshot-free: item rect vs. scroll container rect plus the ring width).
2. **J71-2.** On 1 px-bordered controls (secondary Button, Field and any other bordered control) the ring inset in focusRing.ts is measured from the padding box, so the gap to the border is 0 instead of the 1 px offset J71 specifies. Make the visible gap between the border's outer edge and the ring exactly 1 px on bordered controls, and keep it 1 px on borderless ones (Row, Tabs, Menu items). Change the e2e assertions that pinned `inset: -2.5px` so they assert the gap against each control's border width, per control kind.

Rules: tokens only (lint must pass); focus ring only on `focus-visible`; tests assert behaviour/geometry, not class strings; do not touch docs/ or prototypes/; do not commit; do not read outside the repo.

Done means, with real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; the measured gap and clip values from the e2e logs; the list of files changed.
