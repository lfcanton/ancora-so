# Row Q4 check: Companies top, "Missing a company?" card clipped

Checker: Sonnet 5.5 (cross-family check of Flash work). Scope: uncommitted diff in `CompaniesBar.tsx`, `CompaniesCta.tsx`, plus the new `e2e/journeys/q4-companies-top.spec.ts`. No browser run (Shared Mac rules); the Lead runs the e2e.

## Gates run

| Gate | Result |
|---|---|
| `npx vitest run components/product/CoverageList app/companies --maxWorkers=2` | 3 files, 28 tests, all pass |
| `npm run typecheck` | clean |
| `npm run lint` | 0 errors, 7 warnings, all in untracked `private/qa/sweep-1/*.mjs` and `private/shots/*.mjs` (unused vars). None in files touched by Q4. Pre-existing, outside the row |
| `npm run check:stories` | 50 of 50 components have a story |

## Verdict by question

**1. Real cause removed (yes).** The CTA card is `Surface tone="raised"`, whose hairline is `ring-1` (a box-shadow outside the border box, `Surface.tsx:22`). Before the change, the sticky bar's surface ended exactly at the card's border-box top (`pb-stack-block` on the surface, no gap on the section, no margin on the card). The section is `sticky` with `z-(--jb-z-index-sticky)`, so it paints above the in-flow card and covers the 1 px ring. That matches the founder's capture: the top edge and its rounded corners are missing, the card looks flush. The fix moves 2 px of the old 16 px gap out of the painted surface (surface rest pb 16 to 12 = `bar-inset`, section rest pb 0 to 2, card `mt-2`), so the ring now sits in transparent flow space. This addresses the geometry, not a z-index or overflow hack. It is flow-based, so it does not depend on the search field height: a taller bar (focus ring, clear button, text zoom) grows the surface and everything below moves with it, and the 2 px clearance stays.

I checked the arithmetic by hand against the existing footprint test (`e2e/companies.spec.ts:975`, barJump and ctaJump must be at most 0.5 px). Rest: surface 16 + 36 + 12 = 64, plus section pb 2 = 66. Stuck: surface 12 + 36 + 12 = 60, plus section pb 6 = 66. The card's `mt-2` sits outside the section in both states, so the CTA root top is 68 below the section top in both states, the same as before (rest 68, stuck 60 + 8). Search to card visual gap stays 16 (12 + 2 + 2). The list top does not move. Expected to pass; not run.

**2. Tokens only (pass).** Only `--jb-spacing-2` and `--jb-spacing-6` (both defined in `styles/tokens.css:122,124` and already used with this spelling elsewhere, for example `Section.tsx:134`, `FilterRail.tsx:493`) plus existing roles. No raw px, no new pattern, no new component. Visible gaps are unchanged (search to card 16, stuck bar 12/12), so AC-K28 should be unaffected.

**3. Compact action and neighbours (pass, one nit).** `CompaniesPageClient.tsx:312` shows the compact button when `card.bottom < bar.bottom`. The bar's bottom edge is now 2 px higher (66 instead of 68), so the threshold is reached about 2 px of scroll later. Not user visible. The list header and panel are not touched.

**4. e2e determinism (mostly, see should items).** No fixed sleeps; it uses two-frame `requestAnimationFrame` waits and `expect.poll` on `data-stuck`. It asserts at 1440 and 390: rest, after `scrollTo(0, 100)` (stuck, bar top unchanged, card scrolled under, compact visible at 1440 and hidden at 390), and back at 0.

**5. Nothing outside the brief (pass).** Two component files and one new spec. No stories, docs or tokens changed. The brief allowed a story change only if the geometry depends on props; it does not.

## Must findings

None.

## Should findings (backlog, no new round)

1. **`e2e/journeys/q4-companies-top.spec.ts:73-74,112-113` tolerance is too loose.** `toBeGreaterThanOrEqual(1 - 0.5)` accepts a 0.5 px gap, which would clip half of the 1 px ring. The pre-fix gap is 0, so the test still catches the regression, but a future change to 0.6 px would pass. Failure scenario: someone shrinks the card margin to 1 px with fractional rounding and the ring is half hidden, test green. Suggest `>= 1 - 0.01` (the gap is an integer in this layout) or assert exactly 2 with 0.5 tolerance.
2. **`spec:89` `expect(scrolled.barTop).toBe(rest.barTop)` compares floats exactly.** Header is 44 so it is integral today, but a fractional header height or device scale would flake. Use `toBeCloseTo(rest.barTop, 0)`.
3. **`spec:91-93` the comment says "fully behind the bar" but only `cardTop < barTop` is asserted.** At 390 the card is taller and the sentence is still collapsing at scroll 100 (compression distance 96, so it is done). It does not check the card bottom against the bar bottom, so it does not prove the card is behind the bar. Harmless for the clipping goal, but the comment overstates the assertion.
4. **`spec:76-77,114-115` field to card gap is measured from the `input` rect, not the Field pill.** The input is `h-full` inside the pill (`Field.tsx:553`), so it should equal the pill height, but this is unverified in a browser. If the input is inset by a border or padding the 15.5 to 16.5 window will fail for a reason unrelated to Q4. The Lead's run will settle it.
5. **Visual check not done.** The 4 px strip below the bar surface (2 px section pad + 2 px card margin) is transparent and shows whatever is behind: the content panel ground. I could not confirm in a browser that this ground is the same colour as `bg-surface-panel`; if it is not, a thin band would show under the bar at rest. The founder capture suggests the panel and the bar are the same tone, but verify in the Lead's e2e screenshot or a quick look in both themes.
6. **Not covered by a test: stuck bar with the field focused or a long query (clear button).** The fix is flow-based so it should hold, but nothing asserts it. Optional.
7. **Lint "0 warnings" gate is not met repo-wide** because of the 7 pre-existing warnings under `private/`. Not caused by Q4; consider excluding `private/` from lint or fixing those scripts as a separate chore.

## Nits

- `CompaniesCta.tsx:125` line is longer than the surrounding file's style (single long `className` array); prettier may reflow it. No gate failed.
- Companies' stuck root padding is now 6 while `StickyBar.tsx:344` (Roles) still uses `stack-related` 8. The two bars are meant to be the same pattern (AC-K16). Roles has no ring card flush under its bar in the same way, so no bug there, but the divergence is worth a backlog note.

## Not run

Playwright (the Lead runs the new spec), the full suite, `build-storybook`, any visual check in light and dark, and the AC-K28 audit script.

## ACCEPT
