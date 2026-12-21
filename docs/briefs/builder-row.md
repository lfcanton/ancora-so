You are the Builder for Job Board. Repo: .. Work only inside this repo. This is component row {n}: {components}, in `components/{primitives|product}/<Name>/` (component, story, test, index), the same structure as the existing folders.

Read first:
- CLAUDE.md;
- docs/design-system.md: §0.3 (only the API listed; product components compose primitives), §1 (four rules: shape, size, selected, space with the named roles incl. `bar-inset`), §4 tokens and Motion, §5 {AC IDs}, §6 "A UI row is done only when";
- docs/reviews/phase3-ui-audit.md (AC-K28 method);
- prototypes/a.html and prototypes/components.css as visual and behaviour reference: {prototype classes / functions};
- the existing primitives in components/primitives/ and styles/tokens.css: reuse them, never re-implement them.

Build: {exact API and behaviour, 4–10 bullets, each testable}.

Usual musts (factory audit 2026-12-20; the blocks repeated in rows 8, 9, 10b, W3a2, W3b): after any activation that unmounts or hides the control (Retry, Clear, Reset, close) focus lands on a named target, never `body`; one shared breakpoint source (import the exported constant or media query, never a second literal); no wall-clock in tests or components (pass `now`); a pending or loading state is never shown as a final answer (no empty-state, suggestion or count while a request is in flight).

Claims on screen (factory audit 2026-12-21; the first Checker pass blocked W6, W9, W11 and W13 on this): before reporting, list every word the UI, a script's output or a note shows that says live, sent, counted, checked, measured, fresh or a number or time, and next to each the code flag or value it is computed from. A word with no flag behind it, or a label that states a target instead of the measured value, is a defect. Also: run the full `npm run e2e` at most twice per round (once before the final report); use targeted specs in between.

Rules:
- Tokens only (lint must pass); spacing uses the named roles; hairlines are shadows that add no pixel; focus ring only on `focus-visible`, using the ring tokens.
- One story per listed state; every component has a sibling story.
- Tests assert behaviour (names, roles, keyboard, state), not class strings. Geometry goes in e2e against Storybook ({e2e file}).
- Keyboard reachable; no axe serious violations.
- Do not touch docs/ or prototypes/. Do not commit. Do not read outside the repo. Shared Mac (CLAUDE.md): run e2e and browser probes only through `scripts/with-browser-slot.sh`, `nice -n 10`, at most 2 workers.

Done means, with the real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; measured values from the e2e logs; the AC-K28 audit (each new height, radius, selected look and why it fits §1); the list of files changed.

---
Fix round variant: replace "Build" with "Fix exactly these" + the must IDs from docs/reviews/rows.md "Row {n} (Checker…)". Musts only (J66).
