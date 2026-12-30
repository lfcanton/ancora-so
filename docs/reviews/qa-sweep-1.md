# QA sweep 1 (row QA-SWEEP-1)

Date: 2026-12-29, 22:12–23:03 COT. Read-only QA on code; no files changed except this report and `private/qa/sweep-1/` (git-ignored).

Environment: local dev server `next dev` on port 3141 from this checkout, fixture source (`SNAPSHOT_SOURCE` unset, no database). Dev server stopped after the sweep by its captured PID/process group; no code or database touched. Browser: Playwright Chromium, one browser at a time, every run through `scripts/with-browser-slot.sh` with `nice -n 10` and a single worker. The 00:40–01:30 COT pause did not apply. The `date` check before runs was 22:12–22:53 COT.

The founder's 7 findings from `private/qa/founder-2026-12-29/` were treated as known and are not re-reported. One sibling/different symptom of the collapsed-rail area was found and is filed below (QA1-1); the list/header overlap from founder finding 1 did **not** reproduce in the current build (grid, sticky bar and list all start below the 44 px header at 1440 and 1024).

Screenshots are in `private/qa/sweep-1/`; structured run notes/logs are in `private/qa/sweep-1/*.out`, `*-log.json`.

## Findings

### Roles (home, search, filters)

#### QA1-1 — Header filter toggle disappears when the rail is collapsed; a clipped control fragment stays at the left edge
- **Severity:** P2
- **Viewport / scheme:** 1024×768 and 1440×900, dark (not re-tested in light; the collapsed state changes layout, not colours)
- **Steps:**
  1. Open `/`.
  2. Click the panel toggle in the header (accessible name "Hide filters").
  3. Look at the header and the left edge below it. Move the mouse away.
  4. Click the toggle again (using the same header control) to reopen.
- **Expected:** The toggle stays in the header in the same place and switches to "Show filters" (AC-K5).
- **Actual:** The toggle icon disappears from the header: the 28 px slot at the left of the wordmark is empty. A small rounded fragment of a control (grey outline, ~10×15 px) appears at the far-left viewport edge just below the header. The rail itself closes correctly and the results/list stay clear of the header. The ghost "Filters" button is visible in the chip row under the search field as an alternative way back (not clicked in this run); the collapsed rail can still be reopened by the same header locator because a sliver of the control remains rendered at the edge (Playwright's second click reopened it). Moving the pointer away does not restore the header control.
- **Screenshots:** `private/qa/sweep-1/1440-dark-03-rail-closed.png`, `private/qa/sweep-1/1440-dark-04-rail-closed-mouse-away.png`, `private/qa/sweep-1/1440-dark-08-peek-rail-closed.png`, `private/qa/sweep-1/1024-dark-02-rail-closed.png`, `private/qa/sweep-1/1024-dark-05-peek-rail-closed.png` (compare `private/qa/sweep-1/1440-dark-01-home.png` and `private/qa/sweep-1/1024-dark-01-home.png` with the toggle visible).
- **Likely area:** `SiteHeader` / `ToolbarIconButton` rendering of `[data-site-header-rail-toggle]` in the collapsed state, or the rail-collapse CSS/Tooltip interaction in `app/globals.css` / `components/primitives/Tooltip`. Note: this is a different symptom from founder finding 1 (no results/header overlap was present); inspect the toggle's box and the tooltip bubble after the state change.

#### QA1-2 — "Reset filters" from the empty state leaves keyboard focus on an off-screen rail control
- **Severity:** P2
- **Viewport / scheme:** 1440×900, dark
- **Steps:**
  1. Open `/?region=all`.
  2. Scroll the filter rail down internally (for example to Role / More filters, here via the Date posted / Source menus).
  3. Type an unmatched search (`zzqqxx`) and press Enter so the empty state appears.
  4. Activate "Reset filters" in the empty state.
- **Expected:** Focus moves to the first rail control and that control is visible with its focus ring (the code intends to focus the first rail control).
- **Actual:** The filters reset and the results return, but the active element is the "All roles" rail row at y = −304 px (outside the rail's visible scroll window, behind the rail's scrolled position); `inViewport: false`. The rail stays scrolled to the middle (Role/Level visible at the top of the rail), so a keyboard user sees no focus ring and has to search for focus.
- **Evidence:** note `empty-reset` in `private/qa/sweep-1/desktop-log.json` (`focus.rect [24,-304,224,28]`, `inViewport false`).
- **Screenshot:** `private/qa/sweep-1/1440-dark-26-after-empty-reset.png` (rail still scrolled; no visible ring), context `private/qa/sweep-1/1440-dark-25-empty-state.png`.
- **Likely area:** `RolesPageClient.resetFiltersWithFocus` (`app/(roles)/RolesPageClient.tsx`) uses `.focus({ preventScroll: true })` on `[data-filter-rail-first]` and does not reset the rail's own scroll position.

#### QA1-3 — Collapsed sticky bar has no compact "Email me these roles" when the AlertCard scrolls away
- **Severity:** P2
- **Viewport / scheme:** 1440×900, dark
- **Steps:**
  1. Open `/?region=europe`, choose "Salary published" so the "Get new roles like these by email" AlertCard appears.
  2. Scroll the results list down (e.g. 600 px) so the AlertCard is off-screen and the search row hides via quick return.
- **Expected:** AC-K27: once the AlertCard has scrolled away, a compact "Email me these roles" action ends the chip row in the sticky bar (the `StickyBar` component has `compactAlert` / `showCompactAlert` for this).
- **Actual:** The sticky bar shows the filter chips only; no compact alert button renders. `[data-sticky-compact-alert]` is absent, the AlertCard rect is `[-442,-368]` (off-screen), and the sticky bar buttons are just the two chip removes and the ghost Filters button. The AlertCard itself works when scrolled back into view (pressing its button updates the card text in fixture mode).
- **Evidence:** note `alert-card-scrolled` in `private/qa/sweep-1/edge2-log.json` (`compactAlertPresent: false`).
- **Screenshot:** `private/qa/sweep-1/1440-dark-131-scrolled-alert.png` (compare `private/qa/sweep-1/1440-dark-130-alert-card.png`).
- **Likely area:** `app/(roles)/RolesPageClient.tsx`: the `<StickyBar>` call passes only `askField` and `filterChips`; it does not wire `compactAlert`/`showCompactAlert` even though `components/product/StickyBar/StickyBar.tsx` implements them.

#### Other Roles flow checks (fine)
- Home renders 30 roles with column headers at 1440; 1024 drops Level; 390 switches to stacked cards with no horizontal page overflow (`overflowX: 0` on every measured layout).
- Filters: salary toggle, Work mode, Role, Level section checkbox (mixed state visible), chips, Reset, URL round trip and Back/Forward through filter state all work; chip removal moves focus to the next chip and after the last chip back to the search field.
- "More filters" menus: Remote open to / Country / City / Industry / Type / Date posted / Source open with counts; Country has a searchable Region group; Escape closes the menu and returns focus to its trigger. (At 390 the menus render inline inside the sheet and scroll.) The first menu's keyboard open/close was exercised only through click+Escape; full arrow-key coverage is listed under "Not covered".
- Search parsing: typing "senior ux remote from spain" commits Level Senior, Work mode Remote, Remote from Spain chips and leaves `ux` in the field; URL updates; empty search `zzqqxx` gives "No roles match" with Reset filters and Clear search.
- Error state (`/api/roles` forced 500): "We couldn't load roles" + Try again; retry recovers to results.
- Loading state (delayed `/api/roles`): skeleton rows + "Loading roles…".
- Double-clicking a result title keeps one peek and a valid job URL; reload opens the full job page (founder finding 5 did not reproduce in this build). Middle-click opens the job page in a new tab and leaves the list. Reload on a peek URL and a cold open of that URL both render the full job page. Back from a peek returns to the list and restores focus to the row link; Forward reopens the peek at the same position.
- Phone sheet at 390: bottom sheet with dialog role and `aria-modal`, focus stays inside across 8 Tab presses, selecting Remote updates counts and footer "Show 15 roles", Esc and the X both close and return focus to the Filters button; light and dark both look correct.
- Synthetic long title at 1440 (via intercepted `/api/roles` response): title wraps to 3 lines inside the row with no row/title overflow (row height 106 px). The same interception did not take effect at 390, so the phone long-title case is unverified.

### Peek / job detail

#### QA1-4 — Close tooltip is clipped at the top of the Peek panel
- **Severity:** P3
- **Viewport / scheme:** 1440×900, dark (panel geometry is the same in light)
- **Steps:**
  1. Open `/` and click a result row so the Peek opens.
  2. Hover the X (Close details) button in the Peek's top-right.
- **Expected:** The "Close (Esc)" tooltip bubble is fully visible (flips below the button when there is no room above).
- **Actual:** The tooltip renders above the button at y = 40–66 (Peek top is 52), so its top half is clipped by the Peek scroll container/above-panel boundary; only the bottom sliver of the bubble (cut-off text) is visible at the top-right edge of the viewport.
- **Screenshot:** `private/qa/sweep-1/1440-dark-12-close-tooltip.png` (also note from `desktop-log.json` `1440-dark-after-close-click` underHeader tooltip rect `[1348,40,84,26]` while peek top is 52).
- **Likely area:** `components/primitives/Tooltip/Tooltip.tsx` placement only checks viewport space, not clipping by the `[data-peek]` overflow container; or the Peek header should allow the bubble to flip below.

#### Other detail checks (fine)
- Cold `/jobs/p1-…` (and p4): full facts page renders, title/description/canonical are correct; scroll compression works; "The basics" and "From the posting" tables read correctly; no horizontal overflow at 1440/1024/390.
- Closed `/jobs/p99-senior-product-designer-checkout`: HTTP 410, "Closed on Dec 17 · no longer at Pantry & Co", 3 similar open roles, no Open posting; light/dark fine.
- Unavailable `/jobs/p98-x` and expired `/jobs/p18-…`: HTTP 200, "We can't confirm this role is still open", last checked line, see all roles. Unknown `/jobs/p-does-not-exist`: HTTP 404, "Role not found" page with see all roles and header/footer; tab title "Not found · ancora".
- Report as closed states were exercised by stubbing `POST /api/report-closed`: sending → sent ("Thanks. We'll recheck this role."), limited ("You've reported a lot today. Try again tomorrow."), error with the retry trigger ("That didn't go through. We haven't saved anything. Try again. · Report as closed") and retry → sent; focus moves to the status text and the trigger is removed except after error. In the plain desktop run a real click ended in the error state; the response body was not captured, and direct curl with a desktop-Chrome UA returns `{"status":"sent"}` (curl's own UA gets `ignored`).
- Peek links: Open posting points to `/out/{id}?loc=0` (302 to the original posting), website and Glassdoor links open outbound with `noopener noreferrer`; `/out/p1?loc=0` returns 302 to `https://careers.lumenhealth.example/jobs/p1`.
- Companies: search filters by name (empty → "No company matches “zzqqxx”"), clear/empty states fine; "Missing a company?" CTA and compact "Suggest a company" button beside the sticky search appear after scrolling (1440); company panel opens with URL `?company=c17`, Esc closes it and returns focus to the row, panel content/labels fine at 1440 and 390; Suggest form validated empty URL, showed disclosure, cancelled back to the CTA with focus on it, and valid submit showed the "Thanks" success state with Suggest another / Done. Fixture `/api/suggest-company` returned `sent` for a direct request.
- About / Privacy at 1440 and 390: content renders in order, notice blocks look correct, footer Privacy link scrolls `#about-privacy` to 56 px (clear of the 44 px header). Light/dark readable.
- Companies top area (founder finding 7) looked correct at 1440, 1024 and 390 in this build: search + CTA card separated, no clipping/overlap.

## Checked and fine (summary of coverage)
- 1440×900, 1024×768, 390×844; dark and light via `emulateMedia({ colorScheme })` (the app follows `prefers-color-scheme`; no in-app theme switch exists, consistent with the known founder finding 3).
- Home/results rendering, filter groups, salary toggle, chips + remove focus, Reset, More filters menus (mouse + Escape), URL state, Back/Forward across filters, empty state, error state (500), loading skeleton.
- Peek opening via click, peek URL push, Back/Forward, reload/cold URL, middle-click, double-click (no break), mobile full-page detail. In the desktop run J/K/Esc were pressed after focus had moved to the header rail toggle; they were ignored there because the Peek key listener only acts when focus is inside the Peek or on a list row link (from-heading J/K/Esc was queued in the unexecuted probe; see not covered).
- Job detail open/unavailable/expired/closed/unknown, `/out` redirect, report-as-closed state variants via stubbed route.
- Companies search/no-match/CTA compact/panel/suggest validation/cancel/success; About/Privacy content and anchor; footer.
- Console errors were clean except the deliberately forced/real HTTP failures: 500 from the stubbed roles error test, 410 for closed job, 404 for unknown job, 429/500 from stubbed report variants.
- Layout reports: `overflowX: 0` (document scrollWidth == innerWidth) for every measured page at 1440/1024/390; no visible element crossed the header at rest except the known tooltip clipping in QA1-4 and intentional scrolled-under-sticky-header content.

## Not covered and why
- **Text zoom 200% (720×450), `prefers-reduced-motion`, share-link cold open (`?role=research&mode=remote&remote_from=eu`), filtered-page reload round trip, `/companies?company=c1` deep link, fresh from-top Tab order, J/K/Esc from the Peek heading, menu arrow-key navigation, 390 synthetic long title, many-chip URL stress**: the prepared `probe.mjs` and `chips.mjs` runs were queued through `scripts/with-browser-slot.sh`, but the shared Mac's 5-minute load average stayed 11–19 (other agents' Chromium/Vitest runs) from 22:56 until the end of the 60-minute work window, so the wrapper never released them. These are written but unexecuted, not failures. (The one early `edge.mjs` run crashed on an intercepted-route `route.continue` after already producing the error/loading screenshots; its remaining steps are the ones listed here.)
- **Companies unavailable state and data-delayed state**: not producible from the default fixture without `SNAPSHOT_SOURCE=live`/storage failure; not exercised.
- **Suggest request error / rate-limited state**: the fixture returned success and the route-stub error run was in the queued probe, not executed; validation-error and cancel/success states were covered.
- **Peek close-button click and tooltip-after-click**: the desktop script hovered the X and clicked it; 450 ms later the Peek was still open with the clipped tooltip present (screenshot `1440-dark-13-after-close-click.png`). Whether this was a slow Next route transition under load or a click swallowed by the tooltip/focus state was not isolated before the window ended; the direct click was queued in `probe.mjs` and did not run. Treat as unverified rather than a filed finding.
- **Report-as-closed fixture "sent" in a real browser, 320 px width (AC-R7), and slow-network/offline states**: not tested (fixture endpoint behaviour verified with curl; 320 px is outside the requested 390 minimum).
- The app has no in-app light/dark toggle (known founder finding 3); only `prefers-color-scheme` was tested.
