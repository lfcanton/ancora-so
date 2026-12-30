# Q5 check (QA1-2 rail focus reset, QA1-3 compact alert wiring)

Checker: Claude Sonnet 5.5, fresh pass on Flash's uncommitted work. Scope: `git diff` of `app/(roles)/RolesPageClient.tsx` and its test, `components/product/AlertCard/*`, and the two new `e2e/journeys/qa1-*.spec.ts`. Read against `docs/briefs/row-q5.md`, `docs/reviews/qa-sweep-1.md` (QA1-2, QA1-3) and AC-K27.

**Run (Shared Mac rules, `nice -n 10`):**
- `npx vitest run "app/(roles)/RolesPageClient.test.tsx" components/product/AlertCard --maxWorkers=2`: 2 files, 39 tests, all pass.
- `npm run typecheck`: clean.
- `npm run check:stories`: all 50 component files have a story.
- Not run: lint, the full suite, Playwright (out of this brief). The e2e specs were reviewed by reading only. Layout claims below are unverified.

## Verdict by point

1. **QA1-2: correct.**
   - `[data-app-shell-rail]` is the `<aside>` with `overflow-y: auto` and a `max-height` (`app/globals.css:774-785`), so it is the real scroller.
   - The fix (`RolesPageClient.tsx:517-522`) sets `rail.scrollTop = 0` on that one element, found with `control.closest('[data-app-shell-rail]')`. The page never scrolls: focus still uses `preventScroll: true`, and the e2e asserts `window.scrollY` is unchanged.
   - The phone branch is byte-identical.
   - `resetFilters()` is still the last call, and the focus target is unchanged.
   - The unit test fails without the fix (it sets `scrollTop = 280` and asserts `0`).
2. **QA1-3: correct.**
   - **Observer.** One `IntersectionObserver` per card node, created in an effect keyed on `alertCardNode`, with `disconnect()` in the cleanup. The observer is guarded by `typeof IntersectionObserver === 'undefined'`, so it is SSR safe and shows nothing when missing. There is no scroll listener.
   - **Visibility flag.** `showCompactAlert = alertCardNode !== null && alertCardOffscreen`. The callback ref resets the flag on attach and detach, so a card that is removed or re-created cannot leave a stale `true`. The ref callback is `useCallback([])`, so it does not re-fire on every render, and there is no render loop. StrictMode double effects and double ref calls end in a consistent state (the node dep re-creates the observer; setStates batch).
   - **Same action.** The compact button calls `notifyAlert(alertKey)`. `alertKey` uses the same `searchKey(state.filters, state.q)` as the card, so both read the same `doneKey`/`doneVariant`. Pressing either one flips the card to done and removes the compact button. Single send: the button unmounts as soon as `doneKey` matches.
   - **Layout.** The compact node uses the same `<Button variant="secondary" icon="bell">` as the existing `StickyBar` story, and `StickyBar` places it at the end of the chip row (AC-K27 wording untouched, no `StickyBar` change).
3. **AlertCard `cardRef`: public behaviour is unchanged.** The prop is optional and only on the roles variant. Without it, no `ref` is spread. The new story `WithCardRef` exists and the new unit test covers attach and clear. Only the type cast is a smell (should S1).
4. **Tests:** behavioural, with the observer mock driving real component state. See S5 and S6 for gaps. The e2e specs use `expect.poll` and web-first assertions with no fixed sleeps, and follow the J-F journey style. See S3 and S4.
5. **Scope:** only the files in the brief changed (page, its test, AlertCard component, story, test, plus the two e2e specs). No stray edits.

## Must

None.

## Should

- **S1. `AlertCard.tsx:283`: type-erasing cast for `ref`.** `{...(cardRef ? ({ ref: cardRef } as unknown as SurfaceProps) : {})}` works only because React 19 passes `ref` as an ordinary prop into `Surface`'s `...rest`. `SurfaceProps` does not declare `ref`, so the cast hides that. Failure scenario: a future refactor of `Surface` (a destructure, or React downgrade) drops the ref silently and the compact alert never appears, with no type error. Smallest fix: declare `ref?: Ref<HTMLElement>` on `SurfaceProps` (or pass the ref through a wrapper) and remove the cast.
- **S2. `RolesPageClient.tsx:622-632`: focus is lost when the compact button is pressed.** The card button sets `pressedRef` so focus moves to the thanks region. The compact button unmounts on press (`compactAlert` becomes `undefined`) and focus drops to `<body>`. Failure scenario: a keyboard user scrolls, tabs to the compact "Email me these roles" in the sticky bar and presses Enter. The button vanishes, focus resets to the document start, and the next Tab starts from the top. The `role="status"` text is still announced, but placement is lost. Suggested: move focus to a stable in-bar target (the chip row or `#roles-results`) in the compact handler. Do not focus the thanks region, because that would scroll the page back up to the card.
- **S3. `RolesPageClient.tsx:618-619`: the observer reports "in viewport", not "visible".** The card sits under the sticky header and sticky bar. While it scrolls beneath them it still intersects the viewport but cannot be seen, so the compact button appears only after the card has fully left the top of the viewport (about the header plus bar height later than "scrolled away"). Failure scenario: scroll 120 px with the card half hidden behind the bar: no card and no compact button. The e2e (`qa1-3...spec.ts`, `cardOffscreen`) uses the same viewport math, so it cannot catch this. Optional fix: a negative top `rootMargin` equal to header plus bar height. Product call, hence should, not must.
- **S4. `e2e/journeys/qa1-3-compact-alert.spec.ts:84-86`: possible flake on "We counted your interest."** J-F sets a random `x-forwarded-for` before navigating, to stay clear of the beacon rate limit shared by serial journeys on one IP. QA1-3 does not. If the limiter has been hit by earlier specs, the variant falls back to "Alerts are coming soon…" and the exact-text assertion fails. Either add `randomIp()` like J-F, or assert only `data-alert-state="done"`.
- **S5. `qa1-3...spec.ts:50`: `scrollTo(0, 600)` depends on the fixture being tall enough.** After "Salary published" on Europe, if the filtered list is shorter than about 600 px plus the viewport, the browser clamps the scroll and `cardOffscreen` never turns true. QA-SWEEP-1 saw it work, but nothing asserts the precondition. Add an `expect.poll` on `document.documentElement.scrollHeight` before scrolling, or scroll to the list bottom.
- **S6. Missing assertions.**
  - (a) No unit or e2e check that the sticky bar height is unchanged when the compact slot appears. I did not run it, so layout shift is unverified; the slot is `ml-auto shrink-0` inside a `flex-wrap` row, so at narrow widths it could wrap the chips. Add a bar-height comparison in the e2e (before and after the slot appears), or confirm the existing `StickyBar` `WithCompactAlert` and narrow stories.
  - (b) No test asserts a single `sendAlert` when the compact button is pressed (the "no double send" requirement). The state check (`done`, slot gone) is good, but `beacon.sendAlert` is not counted.
  - (c) No StrictMode render test for the observer lifecycle. The logic reads correct, but it is unproven.

## Result

No defects found; the six items above are polish or test gaps. S2 and S3 are the ones worth a follow-up row; S1 and S4 are cheap to fold into Q5 if the Lead wants.

**ACCEPT**
