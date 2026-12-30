# Row Q1 check: Tooltip focus-visible, press dismissal, body portal

Checker: Sonnet 5.5 (fresh, not the builder's family). Scope: uncommitted diff (`Tooltip.tsx`, `Tooltip.stories.tsx`, `Tooltip.behaviour.test.tsx`, `e2e/journeys/q1-tooltip.spec.ts`, the JobRow and FilterSheet test adjustments, one line in `docs/design-system.md`). No browser, no Playwright, no full suite.

## Commands run

- `npx vitest run components/primitives/Tooltip components/product --maxWorkers=2`: 22 files, 263 tests, all pass.
- `npm run typecheck`: clean.
- `npm run check:stories`: 50 of 50 components have stories.
- `npx eslint` on the changed Tooltip, test and e2e files: 0 warnings.

Usages checked (`grep "<Tooltip"`): `Button.tsx:234` (every icon-only Button with a label or `tooltip=`, including Peek, CompanyPanel and SuggestForm "Close (Esc)", the header rail toggle and the FilterSheet Close) and `JobRow.tsx:145` (first-seen). The public props are unchanged, so no call site needs an edit. Both call-site shapes (a `button` child) work with the new `onPointerDown`/`onClick`/`:focus-visible` logic.

## Verdict: ACCEPT

No must findings. The merge carries one condition for the Lead (V1 below: run three existing e2e specs, which the Builder was told not to run and I may not run). Findings below are should or nit and go to the backlog.

## Must

None.

## Conditions before the row is closed (Lead, not a defect)

- **V1. Existing Playwright specs encode the old in-flow bubble and were not re-run.** The portal changes where the bubble lives, so these must run once through `scripts/with-browser-slot.sh`, `--workers=1`:
  - `e2e/filter-sheet.spec.ts:696` ("Close tooltip stays inside the viewport and the dialog clip box"): asserts `tooltip.top >= dialog.top` and `tooltip.right <= dialog.right`. The bubble is now a body child, no longer clipped by the dialog, and placement is computed from the trigger. If the story's sheet is short enough that there are at least 32 px above the Close button, the bubble sits above the dialog and this assertion fails. If it flips below, it passes. I could not tell without a browser. The intent of that test ("not cut off") is now guaranteed by the portal, so if it fails the right fix is to relax the dialog-box assertion and keep the viewport and hit-test ones.
  - `e2e/primitives.spec.ts:~402` (grace period: pointer crosses the gap from trigger to bubble and the bubble persists). This is the WCAG 1.4.13 "hoverable" guard and the unit tests do not cover it. The bubble is now a React-portal child, so the mouseenter/leave hand-off should be unchanged, but only a real browser proves it.
  - `e2e/peek.spec.ts:442` (tooltips and Tab order inside the Peek) and `e2e/rows.spec.ts:688` (first-seen trigger raised above the stretched link).

## Should (backlog)

- **S1. Keyboard activation dismisses the bubble.** `Tooltip.tsx:~249` (`handleTriggerPress` on `onClick`). A keyboard Enter or Space on the focused trigger fires `click`, which dismisses the bubble and sets `interaction.focus = false`. Scenario: Tab to the header toggle ("Hide filters"), press Enter, filters collapse and the bubble vanishes at once; the label has changed to "Show filters" and the user gets no persistent confirmation until they Tab away and back. This weakens "persistent while focus-visible" (WCAG 1.4.13) and the brief's (c) "keyboard behaviour unchanged". Fix: ignore the click when it is keyboard-originated (`event.detail === 0`), keeping the pointerdown dismissal for the mouse. Add a unit test (Tab, Enter, bubble still there). The new e2e only covers Tab and Escape.
- **S2. Dead CSS now contradicts the code.** `app/globals.css:42-52` (`[data-tooltip-bubble]` transform with `--jb-tooltip-shift`, and the `data-placement='bottom'` top/margin rules) and `app/globals.css:91-101` (`[data-filter-sheet] [role='tooltip']`, whose comment says the dialog's clip box cuts the bubble). Inline styles currently win for `transform`, `top` and `margin`, and the bubble no longer sits inside `[data-filter-sheet]`, so the rules do nothing today. They are a trap: a future edit that drops an inline property silently resurrects the old behaviour. `--jb-tooltip-shift` is referenced nowhere else. Remove them in a cleanup row (the brief did not list `globals.css`, which is why I do not block).
- **S3. Zero-size trigger parks the bubble at the viewport's top-left.** `Tooltip.tsx:~139-157` (`update`). If the trigger's ancestor becomes `display:none` while the bubble is open (the rail collapsing under a keyboard-focused rail control, a responsive breakpoint swap), `getBoundingClientRect()` returns an all-zero rect and the bubble jumps to the corner. Guard: if the trigger rect is 0×0, close the bubble (or skip the update).
- **S4. Q1 journey 1 parks the pointer at a fixed point that can host another tooltip.** `e2e/journeys/q1-tooltip.spec.ts` (`page.mouse.move(900, 600…)` then `toHaveCount(0)` after 600 ms). At 1440×900 that point can fall on a row's first-seen trigger once the rail collapses and the list reflows, which would open a different tooltip and fail the "gone" assertion intermittently. Park on a neutral spot (for example the page background outside the list, or `(2, 2)`).
- **S5. Missing unit coverage for three cases the brief names.** (a) Touch and pen: a tap emits pointerdown, then compat mouseenter, then click, and the code relies on the click re-suppressing the 300 ms timer; no test asserts "tap leaves no bubble", and a long-press is untested. (b) Pointerdown during the pending show timer cancels it. (c) Unmount while open removes the listeners and cancels the rAF (the effect cleanup is correct by reading, `Tooltip.tsx:~188-196`, but untested). Logic reads correct; coverage is thin.

## Nit

- **N1.** `Tooltip.tsx` position updates are rAF-coalesced, so a fixed bubble trails its trigger by one frame while an ancestor scrolls. Acceptable; no fix needed.
- **N2.** The bubble is a body child outside any `aria-modal` dialog subtree. `aria-describedby` still resolves across the tree and the bubble sits above the sheet (`z-index-tooltip` 40 over sheet 30 and sticky 10), so the Peek and the phone sheet are fine. With the sheet's explicit `inertRoot={rootRef}` the bubble is not made inert. The Storybook/test default (no `inertRoot`) inerts every other body child, which would inert a bubble that is already open when the sheet opens; harmless because a press dismisses it first.
- **N3.** `typeof document !== 'undefined'` in the render condition is redundant with the `mounted` flag.

## Review of the six asked points

1. **Focus-visible and WCAG 1.4.13.** Correct. `handleFocus` returns early unless `target.matches(':focus-visible')` (with a `true` fallback for browsers that throw), so Tab shows at once and mouse focus does not. Escape dismisses via both the document listener and `onKeyDown`. Hoverable and persistent hold: leaving the trigger schedules a 120 ms hide, and `handleBubbleEnter` clears it. The wrapper and the bubble are siblings in the React tree, so React's enter/leave hand-off across the portal still works (browser check in V1). Gap between trigger and bubble is the same 6 px as before.
2. **Press dismissal and re-open.** Correct. `onPointerDown` and `onClick` both call `handleTriggerPress`: set `suppressed` only if the pointer is over the trigger, clear the focus flag, `dismiss()`. `handleTriggerEnter` honours `suppressed`, and only `handleTriggerLeave` clears it, so the re-open happens after leave plus enter. Touch: pointerdown dismisses, the compat mouseenter starts the 300 ms timer, and the compat click suppresses and clears it, so no stuck bubble. A long-press that produces no click also produces no compat mouseenter on current Chromium/Android, so nothing opens. Caveat: keyboard Enter (S1).
3. **Portal.** Correct. `createPortal(bubble, document.body)` only when `open && mounted` (`useSyncExternalStore` with a server snapshot of `false`), so SSR and hydration are unaffected; the bubble is only rendered when open anyway. The layout effect registers `resize` and capture-phase `scroll` on `window` (catches any ancestor's scroll), coalesces into one rAF, and cleans up both listeners and the pending frame on close, content change and unmount. Timers are cleared on unmount. `aria-describedby` points to `tooltipId`, present exactly when `open`. Flip, the 8 px viewport clamp, the width cap and `--jb-z-index-tooltip` are preserved. No leak found.
4. **Tests.** The new unit tests assert behaviour (focus-visible on and off, press then leave then re-enter, Tab then Escape, parent is `body` and `position: fixed`, `aria-describedby` equals the bubble id, scroll and resize update through a captured rAF). The `:focus-visible` stub is a necessary jsdom workaround. The two adjusted existing tests are not weakened: JobRow now uses a real `.focus()` inside `act` (stricter than a synthetic `fireEvent.focus`), and FilterSheet keeps every assertion and only stubs `:focus-visible` for the duration with a `finally` restore. The e2e is deterministic apart from the 60 ms press and the 600 ms settle (the latter required by the brief). See S4.
5. **`docs/design-system.md`.** Accurate and minimal: one table cell, covers the keyboard-only focus rule, press dismissal, grace period, Escape and the portal.
6. **Scope.** Nothing outside the brief changed in the diff. The one thing the brief should have listed and did not is `app/globals.css` (S2).
