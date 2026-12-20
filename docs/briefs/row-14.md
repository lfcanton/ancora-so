You are the Builder for Job Board. Repo: .. Work only inside this repo. This is component row 14: the Peek shell (panel, J/K navigation, focus, sticky compressing head) in `components/product/Peek/` (component, story, test, index). It wraps FactsBody (row 13, accepted before this row) and composes primitives. URL wiring is Phase 4 (W4b): here the Peek is controlled and fires callbacks only. Full Checker review (J66).

Read first:
- CLAUDE.md;
- docs/design-system.md: §0.3, §1, §4 Motion (scroll-linked compress over 96 px, ease-out on progress, transform and opacity and height only, instant under reduced motion), §5 AC-K24 (read it whole, esp. the sticky head, J65, J70, J72, J73 `bar-inset`, receipt, "n of N"), AC-K12, K26, AC-K28, §6;
- docs/decisions.md J37, J49, J52, J64 (rail, list and peek stay open), J65, J70, J72, J73, R11 (focus returns to the row link on close);
- prototypes/a.html `peekPanel` (~line 354), the sticky head scroll code (~line 450-500) and prototypes/components.css (`.peek`, `.peek-head`, `.peek-bar`): the behaviour and look reference; port the behaviour, not the global-state style;
- components/product/FactsBody (row 13) and docs/reviews/rows.md for open items on it; docs/backlog.md.

Build:
1. **Peek** (controlled): props `job: JobFacts` (from row 13), `index`, `total`, `onPrev`, `onNext`, `onClose`, `returnFocusRef` (the row link that gets focus when it closes), `reportState`, `onReportClosed`. An `aside` named "Role details".
2. **Nav row:** previous, next (icon buttons with tooltips "Previous (K)", "Next (J)"), "n of N", close ("Close (Esc)"). J and K keys move through the list and Esc closes, only when focus is inside the peek or on the list row, never when typing in an input; Close and Esc call `onClose` and focus returns to `returnFocusRef`. Prev/next disabled at the ends.
3. **Sticky compressing head (J65, J70, J72, J73):** nav row, logo, title, receipt and actions row stick to the top while the body scrolls. On scroll down they compress into ONE bar over the first 96 px of scroll, scroll-linked (not a threshold), ease-out on progress: logo 44 → 24, title to one 15 px line (ellipsis; the full title stays in its accessible name), "{company} · {city}" on the left, "Open posting" primary on the right of the same row, the nav row above; the receipt and the line under the actions fade out before they collapse; nav, close and the primary button keep their size; the title scales with `transform` (no font-size reflow). `bar-inset` 12 above and below when compressed; the head's inset is 16 at rest (J56). A hairline shows once stuck. Instant under reduced motion. No flicker or scroll re-anchoring.
4. **Focus:** opening moves focus to the peek heading (programmatic, `tabindex="-1"`, no ring); Tab order: nav, close, primary, body; the peek never traps focus (the list stays reachable, J64).
5. Stories (one per state): at rest, compressed (scrolled), mid-compress, first role (prev disabled), last role, closed job, long title, dark, 390 width (the peek is a full page below 900 px per R11: only the shell look, not routing). e2e (`e2e/peek.spec.ts`) at 1280 and 390: compress progress at 0, 48 and 96 px (measured logo size, title size, head height, insets 12/12 compressed and 16 at rest), hairline only when stuck, J/K and Esc behaviour and focus return, no J/K while typing, `aria` names, reduced motion instant, axe 0 serious/critical.

Rules:
- Tokens only (lint must pass); spacing uses the named roles; hairlines are shadows that add no pixel; focus ring only on `focus-visible`, using components/primitives/focusRing.ts.
- Every component has a sibling story. Tests assert behaviour (names, roles, keyboard, state), not class strings. Geometry goes in e2e.
- Do not touch docs/, prototypes/, lib/ask or lib/filters. Do not commit. Do not read outside the repo. Do not run `npm run e2e` or `build-storybook` while another thread may be running them (shared storybook-static and ports 3100/6007): if one is running, wait.

Done means, with the real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; measured values from the e2e logs; the AC-K28 audit (each new height, radius, selected look and why it fits §1); the list of files changed; any API change.
