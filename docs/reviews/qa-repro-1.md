# QA repro 1 (row QA-REPRO-1): founder findings 1, 2 and 5 on a production build

Date: 2026-12-30, 01:31–01:56 COT. Read-only QA on code; no files changed except this report and `private/qa/repro-1/` (git-ignored). No commit.

Environment: Playwright Chromium (Chrome for Testing, `chromium-1260`), **headed**, 1440×900, dark (`colorScheme: dark`), one browser at a time, every run through `scripts/with-browser-slot.sh` with `nice -n 10`. All pointer runs moved the pointer in 10–12 steps from outside the control with 25–80 ms between events, and used `page.mouse.down/up` or two dispatches of `down/up` 80 ms apart (not `locator.click()`). The region was set to Latin America the founder's way, with `x-vercel-ip-country: CO` on the context (the response header was `x-jb-region-bucket: latin-america`, chip "Region Latin America · from your location", 2 roles).

Server note: the Lead's `next start` on http://localhost:3150 answered at 01:32–01:34 and was already down (connection refused, no listener, no `next` process) when the second probe ran at 01:36. Nothing in this row stopped it. I did **not** rebuild; I restarted `next start` from the same existing `.next` build (BUILD_ID `DwMXYGw62GqcHPnKuRoij`, built 01:30 from committed HEAD `cb570f2`, `SNAPSHOT_SOURCE` unset) on 3150 (PID 89008) for the remaining probes and stopped it by PID at 01:56. `private/qa/repro-1/server-restart.log` has the startup line.

WebKit: **not tested.** Playwright's WebKit browser is not installed (`~/Library/Caches/ms-playwright/webkit-2413/pw_run.sh` does not exist, only chromium builds). Safari.app is present on the Mac but was not driven.

Raw data: `private/qa/repro-1/chromium/f1-log.json`, `f1-compact.json`, `probe1.json`, `f5-log.json`, `f5-compact.json`, `f5-variants.json`, `f5c.json`; scripts `f1.mjs`, `probe1.mjs`, `f5.mjs`, `f5b.mjs`, `f5c.mjs`; console output `private/qa/repro-1/*.out`.

---

## F1 / F2 — rail toggle tooltip, focus ring and the collapsed-panel fragment

**F2 (tooltip stays after the click and the pointer leaves): REPRODUCED.**
**"Hide filters" toggle keeps a focus ring after a mouse click: NOT REPRODUCED in this Chromium** (it appears only on the keyboard path, below; see the note on the founder's capture).
**F1 as literal geometry (results panel overlaps the header, a piece of the rail shows): NOT REPRODUCED.** The panel never overlaps the header and the rail is `display:none` 0×0 when collapsed. The *visual* in founder capture 1 **is** reproduced, and it is F2's stuck tooltip clipped by the sticky bar's top-left corner, not the rail (numbers and hit tests below).

### Steps and numbers (Chromium headed, `/`, CO header, 1440×900)

| Step | Header | Toggle | `role=tooltip` | Rail | Results surface against header |
|---|---|---|---|---|---|
| Initial (rail open) | `[0, 0, 1440×44]` | `[12, 8, 28×28]`, "Hide filters", `aria-pressed=true`, not focused | none | aside `[8, 44, 264×840]`, `display:block` | StickyBar surface `[280, 44, 1144×104]`; `main` `[280, 44, 1144×840]`; RolesList panel `[300, 148, 1104×210]` → top 44 = header bottom 44, **0 px overlap**, list panel 104 px below |
| Hover 450 ms (pointer in 12 steps from 900,600) | same | same, `:focus-visible` false | `[8, 42, 81.4×26]`, "Hide filters", `display:block`, `visibility:visible`, `opacity:1`, `data-placement=bottom` | same | same. Bubble top 42 is 2 px above header bottom (44) because placement flips below: trigger bottom 36 + 6 gap |
| Click once (down 80 ms, up, wait 120 ms) | same | `[12, 8, 28×28]`, "Show filters", `aria-pressed=false`, `document.activeElement` = the button, `:focus-visible` **false**, `::before` box-shadow **none** | `[5.55, 42, 86.3×26]`, "Show filters", still visible (`display:block`, `opacity:1`) | `hidden=true`, `display:none`, rect `[0,0,0×0]` | grid `data-has-rail=false`, columns `1408px`, `padding-left:16px`; surface `[16, 44, 1408×104]`; panel `[36, 148, 1368×210]` → **panel overlaps header: false** (top 44 == header bottom 44; list panel 104 px below) |
| Pointer moved away in 12 steps (50 ms), then 2 s | same | still focused (`activeElement` = button), "Show filters" | **still present after 2 s**: `[5.55, 42, 86.3×26]`, `display:block`, `visibility:visible`, `opacity:1` | hidden 0×0, no visible rail descendant | unchanged, no overlap |

Hit tests in the collapsed + stuck state (`probe1.json`): at `(48.7, 55)` (bubble centre) `document.elementFromPoint` returns the **sticky bar surface**, not the tooltip; at `(9.55, 55)` (left of x=16) it returns the tooltip. The sticky surface starts at x=16, y=44, has `overflow:hidden` and radius `12px 12px 0 0`. So the visible piece of the bubble is the 2 px strip y=42–44 across x=5.55–91.85 plus the 10.45 px sliver x=5.55–16 below y=44 — the rounded fragment at the far-left edge below the header seen in founder capture 1 and sweep QA1-1. There is no rail element in it (rail aside `display:none`).

Screenshots: `private/qa/repro-1/chromium/001-f1-A0-hover.png`, `002-f1-A1-after-click.png`, `003-f1-A2-after-away-2s.png`; zoomed crops `private/qa/repro-1/crop-001-topleft.png`, `crop-003-topleft.png`; compare `private/qa/repro-1/founder1-topleft4x.png` (founder capture, the fragment shows the "S" of "Show filters") and `007-f1-A-cycle2-away.png`.

### Collapse and expand five times

From the keyboard/mouse series (`f1-log.json` cycles 1–5, each cycle: hover 400 ms → down/up → away to (900,600) → 1.2 s): in every cycle the toggle stayed at `[12, 8, 28×28]` with the label alternating "Show filters"/"Hide filters", and `role=tooltip` was still present and visible after the pointer left:

- Rail open after click (cycles 1, 3, 5): tooltip "Hide filters" `[8, 42, 81.4×26]`, fully visible over the rail left of the surface at x=280 (this is founder capture 2); panel `[300, 148, 1104×210]`; no overlap.
- Rail collapsed after click (cycles 2, 4): tooltip "Show filters" `[5.55, 42, 86.3×26]`, clipped by the sticky surface to the sliver above; panel `[36, 148, 1368×210]`; no overlap.

Screenshots `004`–`013-f1-A-cycle*-clicked/away.png` (one clicked + one away per cycle).

### Keyboard path (fresh page: Tab to the toggle, Enter)

- Tab 1 → skip link; Tab 2 → toggle. `:focus-visible` **true**, `::before` box-shadow `rgb(106, 111, 120) 0px 0px 0px 1.5px inset`, tooltip "Hide filters" `[8, 42, 81.4×26]` visible (`014-f1-B0-focus.png`).
- Enter (collapse), wait 2 s: label "Show filters", `aria-pressed=false`, toggle still focused, ring still present (`:focus-visible` true, same box-shadow), tooltip `[5.55, 42, 86.3×26]` still visible (clipped to the sliver as above); rail hidden 0×0; grid columns `1408px`; surface `[16, 44, 1408×104]`; panel `[36, 148, 1368×210]` (`015-f1-B1-enter-collapse-2s.png`). Moving the pointer does not change it.
- Enter again (expand), wait 2 s: label "Hide filters", tooltip `[8, 42, 81.4×26]`, rail back `[8, 44, 264×840]`, panel `[300, 148, 1104×210]` (`016-f1-B3-enter-expand-2s.png`).
- Escape: tooltip removed (`role=tooltip` count 0), focus ring stays.

Keyboard persistence while focused is the Tooltip's designed focus behaviour; the mouse path is the defect because the pointer left and the button still keeps the bubble open.

### Smallest changes that flip the result (all measured)

- **Hover only, no click** (500 ms hover, pointer leaves in 10 steps): tooltip gone after the 120 ms close delay — at 250 ms after leaving `role=tooltip` is absent (`probe1.json` `hoverAway250`). So the trigger is the click's focus, not hover.
- **Hover shorter than the 300 ms delay, then click** (`C1`): tooltip "Show filters" still appears on focus and is still visible 2 s after leaving (`017-f1-C1-fastclick-away.png`). Hover path/pre-hover timing does not matter: any mouse click on the toggle reproduces it.
- **Click then leave immediately** (`C2`, no wait between `mouseup` and leaving): still stuck after 2 s (`018-f1-C2-hover-click-leave.png`).
- **Click elsewhere to blur** (700, 600): focus leaves the button, tooltip gone by 2.5 s (`probe1.json` `afterClickElsewhere`).
- **Rail open vs collapsed** only flips *how much* of the stuck bubble shows: full bubble over the rail (x=280 boundary) vs the 10.45 px sliver clipped at x=16 (founder capture 2 vs capture 1).
- **Keyboard Tab/Enter** shows the focus ring that founder capture 2 has; in our headed Chromium a mouse click does **not** set `:focus-visible` (no ring, no `::before` shadow) even though it focuses the button. Founder capture 1/2 show the ring after a mouse click; the exact reason (Chrome build/settings or full-keyboard-access modality) is unverified here.

### Likely cause (reading, not fact)

`components/primitives/Tooltip/Tooltip.tsx`: `handleFocus` (the `onFocus` on the outer span) sets `interaction.current.focus = true` and `setOpen(true)`, while `handleTriggerLeave` returns early whenever `interaction.current.focus` is true (line 192) and `handleBlur` only clears it on blur. Chromium focuses a `<button>` on a mouse click, so after the click the pointer leaves but `focus` stays true and the bubble never closes; only Escape (`dismiss`) or a blur hides it. The tooltip also lives inside `SiteHeader`'s sticky header stacking context (`z-index: 10`), and the `StickyBar` section (`[data-sticky-bar]`, line 342) uses the same `--jb-z-index-sticky` (10) later in DOM; its `[data-sticky-bar-surface]` starts exactly at the header bottom (y=44) with `overflow:hidden` and, when the rail collapses, moves left to x=16. The bubble hangs below the header (y=42–68, placement bottom), so the sticky surface paints over it and leaves only the left sliver founder read as panel-over-header / a piece of the rail showing (the sweep's "clipped control fragment"). When the rail is open the surface starts at x=280 and the whole stuck bubble is visible over the rail.

---

## F5 — double click on a result title

**REPRODUCED**, with one condition: a Peek must already be open when the double click happens. Then a real double click on a result title (same row or other row), or on the row body outside the title, leaves the viewport **completely blank** from about 1 s onward; the URL is the `/jobs/{id}-{slug}` URL and reload opens the full job detail page instead of the list + Peek. Without a Peek open, a double click on the title or row is harmless (one Peek opens and stays); a single click is also fine.

All runs: `/` (CO header, Latin America chip, 2 roles, rail open), 1440×900, dark, real pointer moved in 12 steps (35 ms), two `mouse.down/up` pairs 80 ms apart (50 ms hold) so the browser fired `click`, `click`, `dblclick` (confirmed with a capture-phase listener), then screenshots at once, +1 s, +3 s.

### Case A — Peek already open, double click title of the other row (founder's GIF pattern)

Setup: single real click row 1 title ("Design Ops Manager"), wait 2.5 s → URL `/jobs/p16-design-ops-manager`, `history.length` 3, Peek "Design Ops Manager", "1 of 2", 2 rows. Then move to row 2 title ("Product Design Manager", x=436, y=248) and double click 80 ms apart.

- **Immediate** (read right after the second mouseup): URL `/jobs/p21-product-design-manager`, `history.length` 4, Peek switched to "Product Design Manager", "2 of 2", 2 rows still present; the screenshot taken right after is already the blank dark viewport (`f5-13-dblclick-title-peekopen-immediate.png` — the tree unmounted between the read and the paint).
- **After 1 s and after 3 s**: URL `/jobs/p21-product-design-manager`, `history.length` 4, no Peek (`[data-peek]` absent), 0 row links, no `main`, no `[data-job-page]`, `document.body.innerText` length 0, only 42 DOM nodes and 6 direct body children left; no JS error/console error captured. Screenshots `f5-14-dblclick-title-peekopen-1s.png`, `f5-15-dblclick-title-peekopen-3s.png`. This is the "breaks the view".
- **Reload on that URL**: renders the full job detail page (`[data-job-page]` present, h1 "Product Design Manager", 0 row links, body text 1 150 chars, breadcrumb "Roles / Product Design Manager", "Open posting"), i.e. the Roles list and the Peek are gone. Screenshot `f5-16-dblclick-title-peekopen-reload.png`. (Reload of a single-click Peek URL does the same, so it is the normal non-intercepted `/jobs` route, not an error page; if the founder meant this loss of list+peek as the "strange state", that part is confirmed as the full detail page.)

Client history trace (`f5-log.json`): `push /jobs/p16-design-ops-manager` (t=1692), `push /jobs/p21-product-design-manager` (t=4933), `replace /jobs/p21-product-design-manager` (t=5075), `replace /jobs/p21-product-design-manager` (t=5079); `framenavigated` fired to p16 and p21; no `pageerror`.

### Case B — Peek already open, double click the same (already selected) row title

Row 1 Peek open (`/jobs/p16-design-ops-manager`, `history.length` 3). Double click row 1 title, 80 ms and 150 ms gaps: immediate shows the same Peek and URL, then at +1 s and +3 s blank viewport, 0 rows, 0 text (screenshots `f5v-02/03-same-row-peekopen-gap80-1s/3s.png`, `f5v-24/25-...gap150-1s/3s.png`). Reload on `/jobs/p16-design-ops-manager` opens the full job page `f5v-04-...-reload.png`. History: `push p16`, then two `replace p16` to the same URL.

### Case C — Peek already open, double click the row body outside the title

Row 2 body at x=583.9, y=374.5 (row box `[300, 331.5, 676×86]`, between title column and Location) while row 1 Peek is open: immediate Peek switches to Product Design Manager (`history.length` 4), then +1 s/+3 s blank viewport, 0 rows, 0 text (`f5c-row-peekopen-1s.png`, `f5c-row-peekopen-3s.png`). Browser Back restores the previous list + Peek (`/jobs/p16-design-ops-manager`, `history.length` 4, Peek "Design Ops Manager" 1 of 2, 2 rows; `f5c-row-peekopen-afterback.png`); reload from there opens the full job page (`f5c-row-peekopen-reload.png`).

### Controls that do not reproduce

- Single click title, no Peek open: URL `/jobs/p16-design-ops-manager`, `history.length` 3, Peek "Design Ops Manager" 1 of 2, 2 rows, stable at +3 s (`f5-06/07-single-title-*.png`); reload opens the full job page (`f5-08`). History: one `push`.
- Double click title, **no Peek open**, gaps 80, 150 and 250 ms: immediate Peek design-ops-manager, `history.length` 3, 2 rows; at +1 s/+3 s still Peek + 2 rows, not blank (`f5-01/02/03`, `f5v-18/19`, `f5v-21/22`). Reload opens full job page (`f5-04`).
- Double click row body outside the title, **no Peek open**: same as above, Peek opens and stays at +3 s (`f5-09/10/11`), reload full job page (`f5-12`). No `item`/row-level weirdness; the stretched title anchor covers the row, so it is the same handler.

Screenshot paths are all in `private/qa/repro-1/chromium/` (prefix `f5-`, `f5v-`, `f5c-`).

### Smallest change that flips the result

- **Peek open vs not open** is the flip: all double clicks with a Peek already open go blank (same row, other row, row body, gaps 80/150/250 ms); all double clicks with no Peek open stay healthy.
- Gap timing between 80 and 250 ms does not matter.
- Browser Back from the blank state recovers the previous list+Peek; reload does not (it renders the full `/jobs/...` page).

### Likely cause (reading, not fact)

`app/(roles)/RolesPageClient.tsx` `openPeek` (lines ~346–361, wired to `RolesList`/`JobRow`/`Row`'s stretched `a[data-row-link]`): every unmodified primary click calls `event.preventDefault()` then `router.push(`${row.href}${listSearch}`, { scroll: false })`. A double click therefore calls `router.push` twice within 80 ms on the same `/jobs/{id}-{slug}` URL. With no Peek open the two pushes coincide on the same intercepted navigation and Next coalesces them (observed trace: one push and one replace to the same URL), so the Peek opens normally. When a Peek is already open the app is already on an intercepted `/jobs/{previous}` parallel route rendered through `app/@peek/(.)jobs/[idslug]/PeekRouteClient.tsx`; the first click pushes the new `/jobs/{next}`, the second click pushes the same URL again while that transition is still in flight (or, on the same row, pushes the current URL). The observed history shows a `replace` storm on the same `/jobs` URL immediately after the push, and from ~1 s the tree is only the Next shell (42 nodes, no `main`, no `[data-peek]`) — the Roles page and the `@peek` slot have both unmounted. Reload bypasses the interception and serves `app/jobs/[idslug]/page.tsx`, the full detail page; Back pops to the previous intercepted entry and restores the Peek. This is a reading of the trace, not a verified root cause in Next's router internals.

---

## Coverage

Covered: F1/F2 on headed Chromium production at 1440×900 (mouse hover, click, pointer-away, 5 collapse/expand cycles, keyboard Tab/Enter/Escape, fast-click and click-leave variants, geometry/hit tests); F5 with real double clicks (title, row body, same/other row, 80/150/250 ms gaps, with and without an open Peek, single-click and reload/Back controls). Not covered: WebKit/Safari (Playwright WebKit binary missing), light scheme, other viewports, the Peek "Close" tooltip (QA1-4, not requested here), and a rebuild from source after the Lead's server stopped (I reused the existing `.next` build and stopped my restarted process by PID at the end).
