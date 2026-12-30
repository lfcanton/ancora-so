# Row Q3 check (Checker, Claude Sonnet 5.5, fresh pass on Flash work)

**Verdict: PASS. 0 must, 6 should.** J205 O2 and J206 O1 are met and nothing outside scope changed. The `column` variant renders the same as before.

Scope reviewed: the uncommitted diff against `docs/briefs/row-q3.md`, plus `private/shots/q3/` (before and after, viewed as images) and its `layout-run.log`.

Run:
- `npm test -- --maxWorkers=2 components/product/Fuse components/product/FactsBody components/product/SiteHeader components/product/RolesList`: 5 files, 56 tests, all pass.
- `npm run typecheck`: clean.
- `npx eslint` on `components/product/{Fuse,FactsBody,RolesList}` with `--max-warnings=0`: no output.

Not run:
- The e2e specs (`e2e/facts-body.spec.ts`, `roles-list.spec.ts`, `shell.spec.ts`). They need browser slots, and I rely on the Builder's `layout-run.log`.
- `check:stories`.
- Dark mode.
- Live staging.

## Must

None.

## Should (backlog)

1. **`components/product/Fuse/Fuse.test.tsx:44-51, 56-66` and `components/product/FactsBody/FactsBody.test.tsx:63-80` assert implementation details.** They check Tailwind class names (`jb:contents`, `jb:order-1`, `jb:w-full`, `jb:inline-grid`), DOM sibling order (`dot.nextElementSibling === line`) and a `data-fuse-label` attribute. jsdom has no layout, so none of this proves the bar is on its own line, aligned, or the right width. A harmless refactor, such as swapping `order-1` for a different wrap mechanism, would break them. The real checks are the e2e additions (`e2e/facts-body.spec.ts:125-136`, `e2e/roles-list.spec.ts:376-403`), which I did not run. Keep the unit tests small and let e2e carry the layout claims.

2. **Nothing committed checks "same width as the list's bar" (the core of J205).** The e2e additions only assert `width > 20` and alignment. The proof is in the git-ignored `private/shots/q3/layout.spec.ts` (`layout-run.log`: root var 67.81px equals the container var, and the receipt follows a 77px override). Add one committed e2e or story test with the list and the Peek on one page, asserting that the receipt bar width equals a column bar width. No story shows Peek and list together, so `after-peek-*.png` only shows the fallback width (45.4px).

3. **The new `document.documentElement` publish has no committed test.** `components/product/RolesList/RolesList.tsx:122-132` and `:158-160` change behaviour that the brief did not ask for. No `RolesList.test.tsx` assertion covers that the root var is set, or that it is removed on unmount or when the status leaves `ready`. Add a unit test for both.

   My review of that change (point (a) in the request):
   - **SSR:** safe. It runs only inside `useIsoLayoutEffect` and `measureFuseWidth`, and the `typeof document` guard is redundant but harmless.
   - **Cleanup:** the cleanup runs on unmount and on every dependency change (`rows`, `effectiveStatus`). On a dependency change the same layout phase re-measures straight away, so there is no paint with the var missing. In `loading`, `empty` or `error` the var is removed, and the Peek falls back to the label width.
   - **Route leaks:** none. Leaving a route with a list unmounts it and clears the var. The Peek on a direct job page gets the max-content fallback.
   - **Peek width when the list is unmounted:** correct. It falls back to the label width.
   - **Residual risks:** it is a global singleton on `<html>`, so two mounted `RolesList` instances (a multi-list story) would fight and the first unmount would clear the other's value. It also leaves `rootRef`'s own stale var untouched, which is harmless.

4. **`components/product/Fuse/Fuse.tsx` (receipt branch, `jb:contents`): the `className` prop is dead on the receipt.** `display: contents` ignores margin, width and so on, and `FactsBody` passes no `className`, so nothing breaks today. Either document it in `docs/design-system.md`, or apply `className` to the bar line. Also, the brief says `app/globals.css` carries the receipt `display: contents` and `order: 1`, but they are Tailwind classes in `Fuse.tsx`. `globals.css` only adds the width rule and the `::before` sizer.

5. **The fallback bar is narrower than the text above it.** Without a list, the bar is as wide as the age label only (45.4px under a 100px "checked 2 h ago"), because the sizer excludes the `checked ` prefix. The brief allowed this ("same fallback the column uses"), and the AC-K4 text in `docs/design-system.md` says it. It does look short on the job page (see `after-peek-1440.png`). Worth a taste check by Luis. The sizer also copies the label into `data-fuse-label` and into `::before`. This is hidden (`aria-hidden`, `visibility: hidden`) and is not announced, but it is a duplicated string in the DOM.

6. **Wordmark line box.** `--text-brand` is now 24px over `--text-brand--line-height: 20px` (`styles/tokens.css:106-107`), and the span still has `overflow: hidden`. Backlog 141 (clipped ascenders and descenders) still applies, though less than at 28px. "ancora" has none. Re-check if a custom `name` is ever used.

## What I checked, by question in the request

- **(a) Root publish:** safe, see should 3. No must.
- **(b) `display: contents` and `order: 1`:**
  - At 390px the bar line wraps below the text with no horizontal overflow (`layout-run.log`: receipt 358px wide, text ends at x=184, bar at x=38, y=138). The bar left edge equals the "Open ·" text left edge, after the status dot.
  - Screen reader order is unchanged: "Open ·", "checked 2 h ago", "at Lever". The bar line is `aria-hidden` and last in the DOM. The accessible text is unchanged, with the visible `checked` prefix in the receipt and the single sr-only "Checked:" in the list.
  - A very long `hiringSystem` with no spaces could overflow, but that existed before this change.
- **(c) Tests:** see should 1 to 3.
- **Principles:**
  - Tokens only: no raw colours or px sizes added. The only literal is the existing container-query breakpoint.
  - The Fuse story was updated, the receipt panels are split, and the column states are unchanged.
  - `--text-brand` now references `--jb-text-page-title` (24px), with no new number.
  - Design-system lines 121, 141 and AC-K4 are updated.
  - The e2e and SiteHeader test expectations moved from 28px to 24px.
  - Nothing outside scope: 13 files, all relevant.

## Screenshots (`private/shots/q3/`)

- `before-peek-390.png`: the bar floats under "checked 2 h ago", wider than the text and offset. `after-peek-390.png` and `after-peek-1440.png`: the bar sits on its own line, starting at the "Open ·" text left edge and level with it. J205 is visually fixed.
- `after-header-1440.png` and `after-header-390.png`: the 24px wordmark is balanced against the mark, with nothing clipped or overflowing. `after-header-360.png` steps to 15/22px per the design system, with a 10.5px mark. Computed metrics show no overflow at 360, 390 or 1440.

## Re-check after the spacing fix

**Verdict: PASS. 0 must, 2 should.** Scope: the uncommitted diff (`Fuse.tsx`, `FactsBody.tsx`, their tests, `docs/design-system.md`). Run: `npm test -- --maxWorkers=2 components/product/Fuse components/product/FactsBody components/product/Peek` = 56 passed; `app/jobs`, `lib/job-page`, `JobRow`, `RolesList` = 74 passed; `npm run typecheck` clean. I did not run e2e, lint or Storybook.

### Should

1. **`components/product/FactsBody/FactsBody.test.tsx:121-125` (and `e2e/job-page.spec.ts:~36`): nothing guards a visual double space.** The exact `textContent` assertion does fail on any doubled space in the DOM, including a stray extra `{' '}`. It cannot see CSS spacing. Put a flex `gap` back on `[data-receipt-line]` while keeping the spaces and the test still passes, which is the original bug. The e2e check normalizes whitespace (`replace(/\s+/g, ' ')`), which would hide it as well. Add one layout assertion to `e2e/facts-body.spec.ts:114-136`: the horizontal gap between the "Open ·" box and the "checked" box is under about 8 px (one normal space). Cheap, and it carries the claim jsdom cannot.
2. **`components/product/Fuse/Fuse.tsx:113` and `:132-142`: `className` is still dead on the receipt, and `suffix` is silently ignored on `column`.** `className` was already dead (should 4 above). `docs/design-system.md:121` documents `suffix` as receipt only, which is enough. Say in one clause that `className` has no effect on the receipt. Low priority.

### Checked, by question

- **(1) Column and list rows:** the `column` path is untouched. Its `inline-grid` class, `bar` as a direct child and the `text-right` text are unchanged. `suffix` is read only inside `isReceipt`. `JobRow` and `RolesList` tests pass. The only removals are the receipt-only `order-1` and `shrink-0`, which are no longer needed now that the suffix sits before the bar line in the DOM.
- **(2) Accessible text:** the DOM order is "Open ·", a space, "checked ", "2 h ago", " at Lever", then the `aria-hidden` bar line. A reader gets "Open · checked 2 h ago at Lever" once. The bar line's `textContent` is `''` (tested), and the sizer text is CSS `::before` plus a `data-fuse-label` attribute, so neither is announced nor in the DOM text. Nothing is lost or doubled. The null-age branch gives the same text with the fallback in place of the age.
- **(3) Closed receipt:** unchanged (`data-receipt="closed"`, `receiptClasses()`). The "check time not stated" line is unchanged. The `closed` e2e and unit expectations were not touched.
- **(4) `suffix` documented and tested:** documented in `docs/design-system.md:121`. Tested in `Fuse.test.tsx:55-63` (text order and empty bar line) and `FactsBody.test.tsx:121-125`. The old `order-1` assertion was dropped with the class.
- **(5) Raw `textContent` assertion:** it uses `toBe` on the exact string, so a double space, a missing space or a flex-only layout with no real spaces all fail. It does not cover CSS-level spacing (should 1).
- **(6) Left edge (screenshots viewed):**
  - `after-peek-1440.png` and `after-peek-390.png`: the bar starts at the "Open" text edge, right of the dot. The sentence reads "Open · checked 2 h ago at Lever" with normal spacing.
  - `after-factsbody-1440.png` and `after-factsbody-390.png`: the same, with "at Greenhouse". The dot and the first line stay aligned, and nothing overflows.
  - The bar is still short (about 45 px), as in should 5 of the earlier review.
- **Principles 4 and 8:** nothing new was added, only a prop. No raw colours or px. The `Fuse` stories still apply (`suffix` is not used in them, which is fine).
