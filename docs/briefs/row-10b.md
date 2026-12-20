You are the Builder for Job Board. Repo: .. Work only inside this repo. This is component row 10b: StickyBar (search + live hint + chips, sticky under the header, with quick return) in `components/product/StickyBar/` (component, story, test, index), plus the compact AlertCard slot. Row 10a (AskField, FilterChips) is already built and accepted: compose them, never re-implement them. Product components compose primitives.

Read first:
- CLAUDE.md;
- docs/design-system.md: §0.3, §1 (four rules, named spacing roles incl. `bar-inset`), §4 (Motion: 180 ms quick return; focus ring), §5 AC-K27 (StickyBar), AC-K22 and AC-K8 (what the bar holds), AC-K17 (compact "Email me these roles"), §6 "A UI row is done only when";
- docs/decisions.md J52, J54, J56, J73 (12 above and below once stuck);
- docs/reviews/rows.md "Row 10a" sections (the AskField / FilterChips API and any open findings), docs/reviews/phase3-ui-audit.md (AC-K28 method), docs/backlog.md (do not re-file known items);
- prototypes/a.html and prototypes/components.css: `.bar`/sticky bar classes and the quick-return scroll handler as the behavioural reference (port the behaviour, not the global-state style).

Build:
0. Wiring: AskField exposes `inputRef` and FilterChips takes `searchInputRef` (row 10a fix round 1): StickyBar creates one ref and passes it to both (no document queries). The quick return must treat focus in the search input as "never hide".
0b. Also fix (backlog 70, 10aR-1): `FilterChips` clears its pending focus target one microtask after a remove click; make it survive a parent that commits later (keep the target until `filters` changes or ~500 ms pass) so focus never falls to `body` when filters are written through a store or the URL; add a unit test with a delayed parent. StickyBar trims the trailing typed space of `query` before it passes it on as the free-text search.
1. **StickyBar** (controlled, no data fetching): slots/props for the AskField props, the FilterChips props, and `compactAlert?: ReactNode` (renders at the end of the chip row only when `showCompactAlert` is true). Search, live hint and chips share one bar, sticky under the header (`position: sticky`, top = header height token).
2. **Quick return (J54):** once the bar is stuck, the search row hides on the first downward scroll move and returns on any upward move, never while the search input has focus. Animate with transform and opacity only (180 ms), instant under reduced motion. No flicker: use scroll direction from a single passive listener with rAF; avoid scroll re-anchoring (J56): hide with transform, not by collapsing layout.
3. **Look:** the bar keeps the panel's rounded top at all times (radius 12, corners painted in the ground colour); padding 12 above and below the chip row once stuck (`bar-inset`); a hairline (shadow, adds no pixel) shows once stuck, not at rest.
4. **Compact AlertCard slot:** a ghost/secondary SM "Email me these roles" button at the end of the chip row, shown only when `showCompactAlert` is true (the full AlertCard has scrolled away). The full AlertCard is row 12: do not build it here.
5. Stories (one per state): at rest, stuck (shows the hairline), search hidden (scrolled down), search returning, search focused (never hides), with compact alert, loading, dark, 390 width. e2e (`e2e/sticky-bar.spec.ts`) at 1280 and 390 against Storybook: scroll down then up (hidden then back), focus keeps it visible, stuck padding is 12/12 (measured), hairline only when stuck, rounded top with ground-coloured corners, compact alert shown only when the flag is set, reduced motion is instant, axe 0 serious/critical.

Rules:
- Tokens only (lint must pass); spacing uses the named roles; hairlines are shadows that add no pixel; focus ring only on `focus-visible`, using the helpers in components/primitives/focusRing.ts.
- Every component has a sibling story. Tests assert behaviour (names, roles, keyboard, state), not class strings. Geometry goes in e2e.
- Do not touch docs/ or prototypes/. Do not commit. Do not read outside the repo. Do not run e2e or build-storybook while another thread may be running them (shared storybook-static and ports 3100/6007): if one is running, wait.

Done means, with the real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; measured values from the e2e logs; the AC-K28 audit (each new height, radius, selected look and why it fits §1); the list of files changed; any API change.
