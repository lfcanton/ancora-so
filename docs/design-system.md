# Design system (Phase 3)

Date: 2026-12-19. Status: **v5, signed by the founder (J53), plus §0 for sister compatibility (J55).** §0 is a structural change, not a reversal of the signed values.
- **What changed:** consolidated after the founder's UI audit request and the Checker's red-team.
  - Every "must" from `docs/reviews/phase3-redteam.md` is applied, per `docs/reviews/phase3-redteam-triage.md`.
  - The measured audit is in `docs/reviews/phase3-ui-audit.md`.
- **Sources:**
  - Direction: J26 O1, A plus the spirit of B's note.
  - Skin: sister brand (J27–J32), plus the craft rules in `docs/brand/craft-from-sister.md` and the patterns in `docs/brand/patterns-from-sister.md`.
- **Reference prototype:** `prototypes/a.html`. Every component's CSS lives in one file, `prototypes/components.css`, which becomes the token and component source the Builder ports.
- **Next:** awaiting the founder's signature.

Rule (principle 8, AC-A2): components use tokens only, and lint fails any raw value outside the token file. A component without a catalogue story is a defect. **A new component needs a written reason why no existing component with a new variant fits (AC-K28).**

## 0. Compatible by construction with the sister system (J55)

The founder wants Job Board's system mergeable, later, into one package shared with the sister product. The sister's structure (`~/Code/job-board-refs/sister/structure.md`, read-only) fixes **role names, scales and the primitive API**. **Values stay Job Board's.** This section is the contract. Where it and the sections below differ, this section wins.

**How:**
- **Tailwind 4,** with tokens defined once in `styles/tokens.css` inside `@theme` and the `jb` prefix (`@import "tailwindcss" prefix(jb)`). Classes read `jb:bg-surface-panel`, variables `--jb-color-surface-panel`.
- **Role names only:** a name never says a value. Merging means swapping one token file for another.
- **The token check (sister §4)** is a lint rule. It blocks arbitrary utility values for spacing, radius or colour (`p-[13px]`, `rounded-[10px]`, `bg-[#…]`), raw palette classes (`bg-red-500`) and literals in inline styles. It passes theme references, the named spacing scale, layout-only arbitrary values (such as a `calc` width) and zero.

**What the static check cannot see** (Checker, row 1b; reviewers check these by eye):
- a style object kept in a variable (`style={s}`);
- class pieces built at run time (`` `jb:p-[${n}px]` ``);
- arbitrary values on utilities outside its list (`jb:opacity-[0.3]`).

Don't write these; use a token.

### 0.1 Token roles: Job Board v5 → sister role (Job Board's values)

| Sister role | Was (v5) | Light / dark | Note |
|---|---|---|---|
| `surface-shell` | `surface.page` | #f6f7f8 / #111214 | |
| `surface-panel` | `surface.raised` (panel) | #fff / #17181b | |
| `surface-raised` | cards, menus, secondary buttons | #fff / #1d1f23 | In dark, raised sits one step above the panel (was #17181b on cards) |
| `surface-well` | `fill.soft` (search at rest, tracks, skeleton) | #f1f2f4 / #222429 | |
| `surface-chosen` | the "selected on the ground" look | #fff / #1d1f23 + `border-hairline` | Current nav tab, "All roles", set dropdown |
| `surface-inset`, `surface-lifted`, `surface-sheet` | — | reserved | Not used in R1 |
| `border-panel` | panel edge | #ebedf0 / #26282d | |
| `border-hairline` | `border.card` | #e3e6ea / #2c2e34 | |
| `border-float` | menu edge | #e3e6ea / #2c2e34 | |
| `divider` | `border.subtle` | #ebedf0 / #26282d | Group headers, list header |
| `quote-rule` | — | reserved | |
| `fill-hover` | `fill.hover` | #f7f8f9 / #1d1f23 | |
| `fill-hover-solid` | — | #f7f8f9 / #1d1f23 | Opaque, for controls laid over a row |
| `fill-selected` | `fill.selected` | #eff1f3 / #23252a | |
| `text-primary` / `text-secondary` | same | #23262b / #e6e7e9; #565c66 / #a8adb5 | |
| `text-tertiary` | `text.muted` | #646a74 / #8d929b | Meta, chevrons, sort arrows, the 32 px empty-state icon |
| `text-placeholder` | (placeholders used `text.muted`) | #646a74 / #8d929b | Kept readable (4.81:1). The old decorative grey #8d939c is **dropped** |
| `text-destructive` | `status.closed` as text | #c43b3b / #f07a7a | "Closed on…", form errors |
| `primary` / `-hover` / `-active` / `-foreground` | `action` / `action.hover` / — / `action.text` | #2b2f36 / #3a3f47 / #1f2227 / #fff; dark #e6e7e9 / #d2d4d8 / #c4c7cc / #17181b | Ink, as the sister defines it (J59 reverts J57). Pressed scales to 0.97 |
| `brand` | — | **pending J18** (the name decides the mark) | Logo only |
| `accent-moment` / `-subtle` / `-foreground` | `value` | #6246d6 / #f2effd / #6246d6; dark #a99bff / #25213d / #a99bff | "New", the fuse under 1 h |
| `link` | outward links | = `text-primary`, underlined, with ↗ | |
| `status-green` / `status-amber` / `status-neutral` / `status-orange` | fresh / delayed / checking, fuse fill / — | #1f7a4a, #9a5b00, #9aa0a8; orange reserved | Dots beside text |
| `status-working` / `-done` / `-waiting` / `-error` (+ `-foreground`) | checking / active / — / unreachable | as above, error = #c43b3b | Company status |
| `focus-ring` / `focus-halo-cta` / `focus-field-border` | `focus.ring` / ring on primary / `border.control-focus` | #858b94 light / #6a6f78 dark (J71); ring 1.5 px with 1 px offset, drawn inset on `::before` (Chromium rounds outlines); the ring on primary uses the same values; the field keeps `border.control` on focus | |
| `z-index-sticky` / `-menu` / `-sheet` / `-tooltip` | stacking order of overlays (gate A, GA-1) | 10 / 20 / 30 / 40 | Sticky bars < menus < the phone sheet < tooltips; no raw z-index in components |
| `overlay` | `scrim` | #23262b33 / #00000080 | |
| `shadow-panel` / `-raised` / `-float` / `-dialog` | none / none / `shadow.float` / reserved | | |
| `motion-fast` / `motion-arrive` | 140 / 180 ms | | Hover is instant; reduced motion instant |
| `kind-*`, `entity-1..6` | — | reserved | |

**Two roles Job Board needs that the sister file lacks.** I propose them as additions to the shared set (this needs the sister product's agreement; noted in `docs/backlog.md`):
- `border-field`: #80868f / #6c717a, the text field's resting border at ≥ 3:1 (WCAG 1.4.11).
- `freshness-fill`: the fuse bar's default fill, = `status-neutral` for now.

### 0.2 Scales

| Scale | Sister slots | Job Board values | Difference from v5 |
|---|---|---|---|
| Type | `text-2xs` 11/16 · `text-xs` 12/16 · `text-ui` · `text-section` 15/22 · `text-doc-*` · `page-title` 24/32 · `display` 30/36 | `text-ui` = **14/20** (J30, air); `button-label` = 13/20; `header-title` 13/20; the rest as the sister | Same values, now under these names; `display` and `doc-*` reserved |
| Weights | `weight-regular` 400, `weight-medium` 500 | same | — |
| Radii | `radius-base` · `radius-row` · `radius-card` · `radius-dialog` · `radius-pill` · `radius-tooltip` | 12 · 8 · 12 · 12 · full · 6 | Same values; panels on `radius-base`, list items on `radius-row`, cards and menus on `radius-card` |
| Spacing | 2, 4, 6, 8, 12, 16, 24, 32, 48 | **the sister steps** | **20 and 40 leave the scale**; 20 lives only as `page-gutter` |
| Heights | `control-height` · `-small` · `-large` | 28 · 24 · **36** | Our "md" becomes `control-height-large` (36 in Job Board). **Its use is wider than the sister's** ("first-run only"): page-level search, form fields and the page CTA. Flagged to the shared set |
| Rows | `row-height` list · dialog · compact · settings | list: min 44 (two-line role rows grow) · dialog 36 · **compact 28** · settings 64 | Rail options and menu items are `compact` (28 in Job Board, 32 in the sister) |
| Layout | `header-height` 44 · `panel-inset` 8 · `page-gutter` 20/16 · `page-top` 16 · `measure-reading` 640 · `empty-width` 360 · `col-sm/md/lg/xl` 32/72/96/176 · `col-short/words` 56/72 | same | **Fixed meta columns** in the roles row: Location `col-xl`, Level `col-lg`, Salary `col-xl`, Posted `col-lg`, Checked `col-lg` |
| Mark sizes | 10, 12, 16, tile 24, 32, 44 | same | **Logos move to sister sizes:** coverage 24, rows 32, peek 44 (were 20, 28, 40) |

### 0.3 Primitives: Job Board families → sister API

The primitives are built with the sister's names, variants, sizes and states, **and only those Job Board uses now** (principle 4). The rest of the API stays reserved and unbuilt. Job Board's own components (FilterRail, FilterSheet, AskField, StickyBar, AlertCard, JobRow, Peek, Fuse, CoverageList) are composed of these primitives and are not part of the shared set.

| Sister primitive | Job Board uses it for | API used now | Was (v5) |
|---|---|---|---|
| `Button` | every action | `variant`: primary, secondary, ghost, link; `size`: default (28), small (24), large (36), icon, icon-sm; states incl. active (0.97) and loading; `ref` forwarded to the button or the anchor (row 8: FilterSheet returns focus to its opener) | Button sm/md, IconButton |
| `Tabs` | Roles · Companies | `items: {label, active, link}` | NavTab |
| `Field` | Ask field, company search, menu search, careers URL, note, "More filters" triggers | `as`: inline (text and search), select (dropdown triggers); `size`: md, sm; parts Label, Hint, Error; `onValueChange(value)` and `onClear(value)` (GA-6: Clear is part of the control, so moving focus to it is not a blur exit and never fires the old-value commit; consumers cancel pending parsing on `onClear`) | Field search/text, ddbtn |
| `Menu` | "More filters" dropdowns | items at `row-height` compact; `inline` (gate A, GA-1): options render in place, no portal, for the phone FilterSheet; the default anchored portal is for the desktop rail; Escape closes the innermost open control only; focus falls back to the trigger when no option is enabled and moves or closes when a live update removes the focused option; multi-select items are Row `checkbox` leading; `groups` (row 7: sections with a `heading`, single or multiple selection, `value`/`onChange`, e.g. the Country menu's Region radios then Countries) next to the flat `items`; `MenuItem.searchOnly` (the item shows only while the menu search has a query, e.g. countries outside the chosen region); at phone widths every interactive target is 44, above it 28 | Menu |
| `Row` | rail options, "All roles", role rows, company rows, similar roles, company roles | `density`: list, compact; `lead`: mark (logo), status, none; `actions` (the trailing checkbox of job rows, `LinkWithCheckbox`); `checkbox: {placement: trailing; `pressed` (button rows: `aria-pressed` on the stretched button, row 8) |leading, indeterminate, …input props}` (gate A, GA-7: a filter row is exactly one native checkbox with the whole row as its label; trailing in the rail, leading in Menu items); `href` + `onClick(event)` (GA-3: the stretched anchor keeps its href; an unmodified primary click calls `onClick`, which may `preventDefault` to open Peek in place; ctrl/meta/shift/middle clicks are never intercepted); `linkRef` (the anchor, for focus return); `RowRaised` (GA-4: wraps a meta trigger such as the "First seen" tooltip so it sits above the stretched link); the row focus ring belongs to the title link only (`a[data-row-link]`); meta in `col-*`; states incl. selected and still | ListItem, JobRow base |
| `RowList` | roles list, companies list (`group: "key"` by status) | `in`: panel; `group` | ListCard, CoverageList |
| `Section` | "Roles 27", group headers, rail headings, "Missing a company?" | `level`: page, group, label; `count`, `actions`, `quiet` | ListCard header, CTA block, rail headings |
| `Surface` | list card, alert card, peek, fact list | `tone`: raised, well; `selected` | Surface card/panel |
| `Line` | the 8-hour promise, the data-delayed notice, "Added Level Senior" | `tone`: quiet, notice | Notice, honesty line, ask hint |
| `EmptyState` | no match, error, delayed-empty, closed job | `kind`: section, gone | StateBlock |
| `Chip` | active filters; skills and focus tags | `as`: filter (md 28, removable), tag (sm 24) | Chip filter/label |
| `Tag` | "New", "Posted 60+ days ago", "Seen Dec 18" | `tone`: moment, overdue, quiet | newmark, old |
| `Count` | option counts, "Roles 27", Filters (2) | `as`: number | `.n` spans |
| `Mark` | company logos and initials, status dots | `of`: source (logo), initial, status; sizes 16/24/32/44 | CompanyLogo, StatusDot |
| `TextLink` | "Also in Amsterdam ↗", website, Glassdoor, "see all roles" | in a sentence: underlined, ↗ when leaving | linklike, also |
| `Tooltip` | icon-only buttons, "First seen" | stays open while the trigger is keyboard-focused (`:focus-visible`) or the trigger or the bubble is hovered, a pointer press or click dismisses it, 120 ms grace to cross the gap (`TOOLTIP_CLOSE_DELAY_MS`), Escape dismisses (WCAG 1.4.13), and the bubble renders in a fixed portal on `body` so clipping ancestors never cut it off | `title` attributes |
| `Checkbox` | filter options, Level sections (indeterminate) | states incl. indeterminate | native inputs |
| `Page`, `Toolbar` | page frames; header actions (rail toggle) | `width`: full, reading | shell, header |

Reserved, not built for R1: `Segmented`, `More`, `Progress`, `Quote`, `Dialog`, `Toast`, `Switch`, `Kbd`, Field `as: title | in-place | path`, Button `destructive | ghost-destructive`.

**What the sister lacks that Job Board needs:**
- a skeleton loading state: proposed as Row state `loading`;
- a leading icon in `Field` (the search glass): proposed as a Field `lead` slot.

Both go to the backlog as proposals to the shared set.

**Product component APIs (accepted rows; public props only).**
- `FilterSheet` (row 8): `open`, `onOpenChange`, `value: FilterState`, `onChange`, `facets: FilterFacets`, `status: FilterStatus`, `regionFromLocation?`, `resultCount` (foot button: "Show {n} roles", "Close" while loading or failed), `triggerRef?` (the Filters button; receives focus on close), `inertRoot?` (the app root to mark `inert`; default: every other child of `document.body`). `onReset?`, `canReset?` (W3a2 fix 1: Reset calls `onReset` when given; hidden when the state equals the entry). Sheet only below 900 px (`RAIL_SHEET_MEDIA_QUERY`, `RAIL_SHEET_BREAKPOINT` exported by AppShell, one source for the rail, the sheet and the Filters button): at 900 and wider it closes itself and calls `onOpenChange(false)` once; focus is not lost to `body` across the change.
- `FilterRail` (W3a2 fix 1): `onReset?`, `canReset?` (Reset is hidden when the state equals the entry; after a keyboard Reset focus moves to the first control, "All roles"), `landmark?` (false inside AppShell, which already supplies the `aside`). `AskField`: `onCommit?(query)` fires once on Enter, on blur when the text changed since the last commit, and when a chip is accepted; never during IME composition. `StickyBar` forwards it trimmed. W3b: the first control carries `data-filter-rail-first`, the page's focus target when "Reset filters" unmounts.
- `lib/ask` `parse(text, options)` (row 9) returns `ParseResult`: `state`, `added` (net-true announcements), `rest` (free-text query only), `pending` (the exact still-growing tail), `draft` (exactly what the input must show: `rest` + one space + `pending`, typed casing and accents; one trailing typed space is kept on purpose). Callers set the input to `draft`, never to `rest`. Live loop: `final: false` per keystroke, `final: true` on a 1 s pause, Enter or blur. Removing a chip, or dropping stop words, glues neighbouring words together (documented, not a bug).

- `Fuse` (row 11): `age?: number | null` (hours as a number, fractions allowed; null shows only `fallback`, never relative text), `variant: 'column' | 'receipt'`, `fallback?`, `suffix?` (receipt: inline text after the age before the bar line, so the receipt sentence stays one inline text run with ordinary spaces). Pure: no Date inside. Exports `formatFuseAge`, `fuseTone`. The column bar width comes from `--jb-fuse-width` set by the list; J205 O2: the receipt bar sits on its own line under the receipt text, aligned with that text, at the same width (`--jb-fuse-width`, or max-content of the age label when no list is on the page). W3a2 fix 1: the column variant carries no prefix; the cell owns the single sr-only "Checked:" prefix (JobRow); the receipt keeps `checked `; the SSR fallback time is labelled UTC.
- `JobRow` (row 11): `row: RoleRow` (`id, title, company, logo, locations[], workMode, remoteFrom, level, salary, postedAt|null, firstSeenAt, checkedAgeMinutes, href`), `matchedLocation?`, `selected?`, `onOpen?(row, event)`, `now?` (pass it: omitted, the "60+ days" line reads the system clock, backlog 72). Exports `orderLocations`, `locationSummary`. W3a2: `checkedAgeMinutes: number | null` with `checkedFallback?`; `now` is required (no system-clock fallback); one stable sr-only "Checked:" prefix per cell.
- `AlertCard` W6: `doneVariant?: 'counted' | 'soon'` (default `'soon'`): `counted` reads "We counted your interest." and the page passes it only when the server says the beacon sink really counts (`beaconCountsEvents`) and the beacon was dispatched; `soon` keeps "Alerts are coming soon. We haven't saved anything."
- `RolesList` (row 11): `rows?`, `count?`, `status: 'ready' | 'loading' | 'empty' | 'error'`, `selectedId?`, `matchedLocations?`, `onOpen?`, `onRetry?`, `delayedBanner?` (slot), `emptyDescription?`, `emptyActions?`, `emptyState?`, `errorState?`, `now?`. Column drop by container query at 1000 / 820 / 640 px (Level, Salary, meta); sideways scroll under 360. Exports `ROLES_LIST_PROMISE` (AC-K2). W3b: `skeletonRows?` (loading rows; the page floors at 3, caps at 8; default 5) and `statusLive?` (default true; the page sets false because it owns the single polite live region).
- `Tooltip` (backlog 49): width cap 240 px and viewport clamp / flip; no prop change.

- `AlertCard` (row 12): roles variant `filters`, `query`, `context: AskContext` (labels), `baselineRegion?` (the location-default region is not a chosen filter, AC-K17), `onNotify(key)`, `doneKey?` (equals the search key: thanks line; focus moves there only after this card's own press), `status?: 'idle' | 'sending' | 'error'`, `primary?`; done line (R1, W3a2): "Alerts are coming soon. We haven't saved anything." (the beacon and "We counted your interest" return together in W6); `variant: 'cta'` (Companies, `onAction`, `actionLabel?`, `icon?`, `title?`, `sentence?`). Exports `ALERT_CARD_CTA_DEFAULTS`.

- `FactsBody` (row 13): `job: JobFacts` (typed plain object: `basics`, `fromPosting`, `focusTags`, `summary` + `allowSummary`, `closed` incl. `similarRoles`, company facts), `headingLevel?: 'h1' | 'h2'` (page h1, peek h2), `onReportClosed?`, `reportState?: 'idle' | 'sending' | 'sent' | 'limited' | 'error' | 'unavailable'` (W7: `sent` only when the API answered `sent`; after `error` the quiet button returns beside the status text so "Try again." is real, after `sent`, `limited`, `sending`, `unavailable` it stays gone; the status keeps focus), `inPeek?`, `allRolesHref?`, `headSlot?` (row 14 injects its nav row inside `[data-peek-head]`). Parts (FactList, ActionsRow, ReportClosed, Closed, FromPosting, AboutCompany) are exported from the folder. Primary reads "Open posting · {city}" with several locations, "Open posting" with one; `/out/{id}?loc={n}` keeps each location's original index.

- `FactsBody` W4a notes: `onReportClosed` absent renders the action disabled with the note "Reporting a closed job is coming soon. We haven't saved anything." (exported `REPORT_CLOSED_UNAVAILABLE_NOTE`); a null check age shows no fresh dot and reads "Open · check time not stated" (backlog 77 done); `/out` links carry `rel="nofollow noopener"`, external links add `nofollow`; `AboutCompany` omits the "No other open design roles" line when `otherRoles` is undefined.
- `Peek` (row 14): `job: JobFacts`, `index` (zero-based), `total`, `onPrev`, `onNext`, `onClose`, `returnFocusRef` (required; if the target is gone focus falls back to `[data-row-list]`), `reportState?`, `onReportClosed?`. Controlled; no URL wiring (W4b). Wraps FactsBody via `headSlot`. J/K/Esc are ignored while typing or with modifiers; a polite "Role n of N" status; under 900 px it is a full page (radius 0), from 900 a sticky 12-radius panel. The head compresses over 96 px of scroll, continuous (the title is one ellipsised line at all times, see Open in status).
- `Peek` W4b: `PeekProps` is a union `PeekJobProps | PeekUnavailableProps` (`PeekUnavailable` shows "We can't confirm this role is still open", no Apply, no fresh dot, focus on the title); `positionHidden?` hides "Role n of N" and disables Prev/Next and J/K when the id is not in the list; `announcePositionOnMount?`; `focusAfterPeek` (exported from `Peek/focus.ts`: replaces `document.body.focus()`; falls back to the active row link, then the main link). `JobRow` `linkRef?`, `RolesList` `selectedLinkRef?`. The compressed title box is a full 32 px line (backlog 79). `FactsBody` `Closed` shows at most 4 similar open roles.
- `Button` `tooltip?: ReactNode` (row 14): bubble text for icon-only buttons when it differs from the accessible name; ignored on text buttons.

- `CoverageList` W8 additions: `now?: number` (the page-anchored time; without it the checked cell prints an absolute UTC time from `CoverageCompany.checkedAt`), group and status derived from age and status together (8 h boundary: 7:59 Active, 8:00 Unreachable; `deriveCoverageStatus`, `groupCoverageCompanies`, `formatCoverageChecked`), "–" open roles unless Active; `CompanyPanel` takes `now?` too; `SuggestForm` takes `errorMessage?` and exports `SUGGEST_UNAVAILABLE_COPY`; the page is `app/companies/*` (`?company={id}` opens the panel, pushed on open, replaced on close; worldwide scope; fixtures through `lib/companies/toCoverage.ts`).
- `CoverageList` (row 15): coverage rows grouped Unreachable / Checking / Checked in the last 8 hours (C7 roll-up status passed in, backlog 82), `selectedId?`, `onSelect`, search `query`; "–" for inactive open roles; cadence as text. `CompaniesCta` (AlertCard `cta` variant compressing 16 → 12 over 96 px, scroll-linked), `CompaniesBar` (the sticky search shell for Companies, no chips; StickyBar is AskField-specific, backlog 83).
- `CompanyPanel` (row 15; J96): `company`, `id?`, `onClose`, `returnFocusRef?`, `now?`, `LinkComponent?` (the element for the "See all roles at {company}" link; default `a`, the Companies page passes `NextLink`). When the company has more open roles than listed (`roles.length < open roles`) the panel prints "Showing N of M" and a link to the Roles page (`/?q={company}&region=all`, worldwide so the landing matches the count); never shown for `checking` or `unreachable`; the Peek panel look (12 radius ≥ 900, full page below). `SuggestForm`: `status?: 'idle' | 'sending' | 'done' | 'error' | 'limited'` (W7: note `maxLength` 500; pre-submit line "We keep the address and your note until we've handled it, and a salted hash of your IP for 7 days to limit abuse. No email, no account."; done copy "Thanks. We keep a salted hash of your IP for 7 days to limit abuse, and your note until we've handled it."; exports `SUGGEST_DISCLOSURE_COPY`, `SUGGEST_THANKS_COPY`; `validateCareersUrl` re-exported from `lib/requests/careersUrl.ts`), `onSubmit`, `onCancel?`, `onDone?`, `onClose?`, `onSuggestAnother?`; honeypot field; `validateCareersUrl`.
- `Row` `expanded?`, `controls?` (row 15): `aria-expanded` / `aria-controls` on button rows.

- `SiteHeader` (row W3s; J101: About left the header for the footer): `current: 'roles' | 'companies' | null`, `railToggle?: { open, onToggle, controls } | null` (null: a spacer of the same width, so the name never moves; hidden below 900 px), `name?` (default `PRODUCT_NAME`), `LinkComponent?` (default `'a'`; pass `next/link`). 44 px, sticky, hairline once scrolled. `Tabs` gained `LinkComponent?`. **Brand lockup (row BRAND, J94):** `lib/brand.ts` exports `PRODUCT_NAME = 'ancora'` and `PRODUCT_ORIGIN = 'https://ancora.so'`; the header brand is the inline Laguna logomark (`aria-hidden`) plus the wordmark in Montserrat 700, -1 % tracking, colour = text token; tokens `--font-brand` and `--color-brand-mark` (#0A9396) are used ONLY there (never for buttons, links or other UI); the wordmark is the 24 px page-title step over a 20 px line (J206 O1); below a 379 px header the lockup steps to 15/22 px. The home link's accessible name stays "ancora".
- `SiteFooter` (row J101): `current?: 'about' | null`, `LinkComponent?` (default `a`), `className?`. A `<footer>` (the page's one `contentinfo`) with two quiet text links, "About" (`/about`) and "Privacy" (`/about#about-privacy`), 44 px touch area on phones, no year and no other text. `AppShell` renders it through its `footer?` prop after the grid; every page with the header passes it (Roles, Companies, About, job, unavailable job, job not-found). The Privacy anchor has a scroll offset of header height plus a gap (`app/globals.css`). Root `overflow-anchor: none` was removed (J101-2): the Peek scroller keeps its own.
- `AppShell` (row W3s; J101 adds `footer?: ReactNode`): `header`, `rail?`, `railOpen?`, `railId?` (default `filters`), `children` (consumer supplies `<main>`), `peek?`, `peekLandmark?: 'own' | 'wrap'` (the real `Peek` is its own landmark: never wrapped). Grid rail 264 / list / peek 420; rail and peek sticky at header + panel-inset (52 px) with their own scroll; the list scrolls sideways from the column width where the panel would fall under 360 (1,084 px with rail and peek, J64); single column under 900.

## 1. Foundations

**Four rules decide every shape, size and gap. They are the answer to "why does this look different?"**

1. **Shape.** Anything you press or type into is a **pill**: buttons, icon buttons (circles), chips, nav tabs, search and text fields. Items inside a list are **radius 8**: filter options, dropdown rows, menu items, link rows, and the one-line notice box (a Line, not a surface; row 5 review 5-3). Surfaces are **radius 12**: panels, cards, menus, sheets. Logos are 22 % of their size.
2. **Size.** Controls come in two heights only: **sm 28** (rows, rail, toolbars, buttons beside rows) and **md 36** (page-level search, form fields, the page's call to action). **Touch is 44:** on phones the hit area grows to 44 × 44, and the look stays.
3. **Selected.** One look per surface. On the ground (rail, header) it is **raised white with a hairline**: the current nav tab, "All roles" when nothing is filtered, and an open or set dropdown. Inside a white panel, where raised white would vanish, it is **`fill.selected`**: the row whose peek is open, or the company whose panel is open. A checked option shows its control and primary ink only.

4. **Space (J56).** Every gap has a named role, and the role decides the step. A block's own padding never adds to the gap after it.

| Role | Step | Where |
|---|---|---|
| `page-top` | 16 | Above the first block in a panel |
| `bar-inset` | 12 | Top and bottom inset of every stuck bar, and the inline gap between chips and the compact alert in the StickyBar chip row (same 12 step, 10bR-3): the StickyBar once stuck, the compressed peek head, the compressed Companies CTA (J73; same step as `inset-row` vertical) |
| `page-gutter` | 20 (16 on phones) | Left and right inset of a panel |
| `stack-related` | 8 | Between parts of one group: search → chips, chip ↔ chip, heading → its list |
| `stack-block` | 16 | Between blocks in a column: bar → alert → notice → list → note; CTA → search → list |
| `stack-section` | 24 | Between sections in a panel or the peek: "The basics" → "From the posting" → "About" |
| `inset-card` | 16 | Inside a card |
| `inset-row` | 12 vertical × 16 horizontal | Inside a row and a list header |
| `inline-icon` | 6 | Icon ↔ label inside a control |
| `inline-pair` | 4 | Key ↔ value inside a chip |

Measured on the prototype: panel top → search 16, search → chips 8, chips → alert 16, alert → notice 16, notice → list 16, list → note 16; a stuck bar is 12 above and 12 below its content (J73; was 16 under J56). A hairline is drawn as a shadow so it never adds a pixel. The AC-K28 audit measures these gaps too.

**Surfaces:** three levels only, per the craft rules: `surface.page` (the ground), `surface.raised` (panels and cards), `surface.float` (sheet and menus). Fills (`fill.hover`, `fill.selected`, `fill.soft`) are states, not surfaces. No coloured edges, no gradients.

**The shell is sticky by default (J52).** The header, the filter rail (with its own scroll) and the peek stay put; only the content scrolls. Inside the content, the search and chip bar sticks under the header with quick return (AC-K27). On Companies, the call-to-action block sticks and compresses (AC-K16).

## 2. Components: canonical families and their variants

Any new need is met first by a variant of one of these. The prototype class each maps to is in brackets.

| Family | Variants | States | Used for |
|---|---|---|---|
| **Button** | primary · secondary · ghost × sm · md; icon-only (circle) [`.btn`, `.btn.primary`, `.btn.ghost`, `.btn.md`, `.iconbtn`] | rest, hover, focus, disabled (56 %) | Every action. **One primary per screen:** when the peek, the suggest panel or an empty state shows its own primary, the alert CTA steps down to secondary |
| **NavTab** | the ghost button with a current state [`header.site nav a`] | rest, hover, current (raised + hairline) | Roles, Companies |
| **Field** | search (fill.soft at rest) · text (raised, control border) × sm · md [`.ask`, `.msearch`, `.field`] | rest, hover, focus (raised + `border.control-focus`), invalid (error line under it) | Roles and company search (md); search inside a menu (sm); form fields (md) |
| **ListItem** | option (count + checkbox/radio) · section option (picks a group) · trigger (value + chevron, opens a Menu) · action ("All roles") · link (two lines, navigates) [`.opt`, `.opt.sect`, `.ddbtn`, `.allrow`, `.mini`] | rest, hover (fill.soft), selected (per rule 3), disabled (zero count) | Filter rail, menus, similar roles, company roles |
| **Menu** | floating surface with an optional search Field (sm) and option ListItems [`.menu`] | open, filtered, empty ("No match") | "More filters" dropdowns |
| **Chip** | filter (28, property + value + remove) · label (24, static) [`.chip`, `.tag`] | rest, hover on remove, focus | Active filters; focus tags and key skills |
| **Surface** | panel (page and peek, radius 12, no border) · card (hairline, radius 12) · sheet (float, top radius 12) [`.panel`, `.peek`, `.lcard`, `.alert`, `.notice`, `dl.f`, `.cta`] | — | Every container. AlertCard, Notice and FactList are cards with fixed contents |
| **ListCard / Table** | group header (name and count over a hairline), column headers, rows [`.lcard`, `.list`, `.grp`] | rows: rest, hover, current, focus | Roles list, companies list |
| **StateBlock** | empty · error · delayed-empty [`.state`] | — | Whole-list states |
| **Skeleton** | static rows at real height | — | Loading |
| **CompanyLogo** | 20 · 28 · 40; initials fallback (one letter under 28) [`.logo`] | logo, initials, dark | Rows, peek, coverage |
| **StatusDot + text**, **FreshnessFuse**, **Receipt** | — | fresh, best (< 1 h), late (> 6 h), closed | Freshness and status |
| **SiteHeader**, **Breadcrumb**, **StickyBar**, **CTA block** | — | at rest, scrolled/stuck, compact | Shell |
| **Icon** | 12 · 14 · 16 · 32, one stroke family | — | Everywhere |

**Removed as near-duplicates in the audit:** the boxless search, the 40 px search, the 32 px menu option, the radius-8 icon button, the radius-8 text field, the bordered dropdown box, the segmented control and the "Show more" link.

## 3. Sample data

`prototypes/data.js` holds fictional companies and postings, and no real company appears.
- **Postings:** "Not stated" on every optional field, merged multi-location roles, four currencies and periods, a 60+ day posting, every kind of remote eligibility, a closed job, a board near the 8 h cutoff.
- **Companies:** an unreachable company and a candidate company, plus industries, IC and management levels, extracted facts, summaries, focus tags, fictional logos and Wikidata-style facts with a year.

## 4. Token values (v5)

Job Board's own values. Contrast is computed against WCAG 2.2 on the **worst background each token appears on** (usually `fill.selected`), not on white. Light / dark.

| Token | Light | Dark | Worst-case contrast · use |
|---|---|---|---|
| `surface.page` | #f6f7f8 | #111214 | The ground |
| `surface.raised` | #fff | #17181b | Panels, cards, selected-on-ground |
| `surface.float` | #fff | #1d1f23 | Sheet, menus (dark raises with fill and border, not shadow) |
| `fill.hover` | #f7f8f9 | #1d1f23 | Row hover in panels |
| `fill.selected` | #eff1f3 | #23252a | Current row in a panel |
| `fill.soft` | #f1f2f4 | #222429 | Search field at rest, hover on the ground, tracks, skeleton |
| `text.primary` | #23262b | #e6e7e9 | 13.40 / 12.39 |
| `text.secondary` | #565c66 | #a8adb5 | 5.95 / 6.80 |
| `text.muted` | #646a74 | #8d929b | 4.81 / 4.90. Meta, placeholders, chevrons and sort arrows (moved here from placeholder grey, R4) |
| `text.placeholder` | #8d939c | #6c717a | 2.73 / 3.13. **Decorative only:** the 32 px empty-state icon. Never text, never a control |
| `border.subtle` / `border.card` | #ebedf0 / #e3e6ea | #26282d / #2c2e34 | Hairlines (decorative). Text buttons and chips are identified by their label (R4, in part) |
| `border.control` | #80868f | #6c717a | 3.24 / 3.13. Text field boundary |
| `border.control-focus` | = `border.control` | = `border.control` | J71: a field no longer darkens its border on click; focus shows as the raised white fill only (plus the keyboard ring when focus came from the keyboard) |
| `focus.ring` | #858b94 | #6a6f78 | 3.03 / 3.04 (J71: the lightest greys that still pass 3:1 on `fill.selected`). 1.5 px, 1 px gap, keyboard focus only (`:focus-visible`), on every control, checkboxes and radios included |
| `action` / `action.text` / `action.hover` | #2b2f36 / #fff / #3a3f47 | #e6e7e9 / #17181b / #d2d4d8 | Label 13.44 / 14.35 (J59: ink again) |
| `value` | #6246d6 | #a99bff | 5.51 / 6.44. As text only: "New", the fuse under 1 h. Never a control (J59) |
| `status.fresh` / `delayed` / `closed` | #1f7a4a / #9a5b00 / #c43b3b | #5cc08a / #e0a24a / #f07a7a | 4.71 / 4.79 / 4.60 light; 6.84 / 6.89 / 5.67 dark |
| `fuse.fill` | #9aa0a8 | #6c717a | Decorative; the time is always text |
| `scrim` | #23262b33 | #00000080 | Behind the sheet |
| `shadow.float` | 0 12px 32px scrim | same | Floating surfaces only |
| Font | `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Inter Fallback", system-ui` | | Weights 400 and 500. Inter self-hosted as woff2, Latin, 400/500, `font-display: swap` (R23). `"Inter Fallback"` is a metric-matched local Arial/Liberation Sans/Arimo (`size-adjust 107.12%`, `ascent-override 90.44%`, `descent-override 22.52%`, `line-gap-override 0%`, from the metrics Next ships) so the swap to Inter does not shift the layout on platforms without SF Pro (CI-FIX1 round 5; never used on Apple platforms) |
| Type | 12/16 · 13/20 · 14/20 · 15/22 · 24/32 | | Meta and headers · rows and controls · body · section · page title |
| Space | 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48 | | Gutter 20 (16 on phones) |
| Radius | 6 · 8 · 12 · pill | | Rule 1 |
| Size | sm 28 · md 36 · touch 44 · header 44 · rail 264 · peek 420 · measure 640 | | Rule 2 |
| Motion | 100 (hover) · 140 (menus) · 180 ms (panels, quick return) · scroll-linked compress over 96 px of scroll (J70) | | Transform, opacity and height only; instant under reduced motion. Compressing heads (peek J65, CTA J51) are tied to scroll position, not a threshold: each part interpolates from rest to compact across the first 96 px of scroll, with an ease-out on that progress, and the title scales with `transform` (no font-size reflow); hidden lines fade before they collapse |

**Copy from the voice rules** (J27):
- Buttons: "Open posting", "Report as closed", "Email me these roles" and "Suggest a company".
- Nav: "Roles".
- Dates: short absolute dates in rows.
- Empty state: "No roles match".

## 5. Component acceptance criteria

IDs are `AC-K*`. Every component uses tokens only and has one story per listed state. It is keyboard reachable with the neutral ring and passes axe with no serious violations. **(proposed)** marks a craft default to test. Where an AC-K **replaces** a Phase 2 AC, §6 lists it.

| ID | Component | Criteria |
|---|---|---|
| AC-K1 | Tokens | One typed source generating CSS custom properties (the values in §4). Light and dark come from `prefers-color-scheme`. Lint fails any raw colour, px size, radius or font family outside it. |
| AC-K2 | ListCard header | (J33 O1.) "Roles {n}", then one line with no count: "Every role here was checked at its source in the last 8 hours. When a posting doesn't say something, it reads “Not stated”." Numbers live on filter options. |
| AC-K3 | Honesty | (J33 O1.) The promise is AC-K2's line, and the "Not stated" counts live on filter options. |
| AC-K4 | FreshnessFuse | Under the "Checked" column header the cell reads "{age} ago" ("2 h ago"), and the bar is narrower than before but the same fixed width on every row (as wide as the widest "{age} ago", about "36 min ago"), so bars stay comparable down the column (J67; Lead's call after the first build made each bar as wide as its own text). Where no column header is visible (the narrow card layout, the peek receipt), it keeps "checked {age} ago", so the time never reads without its meaning. In the receipt the bar sits on its own line under the receipt text, aligned with its left edge and the same width as the list's bar when the list publishes `--jb-fuse-width` (J205 O2). Right-aligned, over a 3 px bar at min(age / 8 h, 1): `fuse.fill`, `value` under 1 h, `status.delayed` after 6 h. The bar is `aria-hidden`. States: 10 min, 3 h, 7 h, SSR fallback. |
| AC-K5 | FilterRail / FilterSheet | **Desktop:** the rail is sticky with its own scroll (J52) and collapses. Its toggle stays in the header, in the same place open or closed. The collapsed state lasts for the session only and is not stored on the device (R17). The rail, the list and the peek stay open together at every desktop width (J64, replaces R11's "below 1,160 px, one closes the other"): only the user closes the rail or the peek. The list narrows by AC-K9's column drop, with a minimum list width of 360 px; below that, the list area scrolls sideways. **Phone (below 760 px):** a bottom sheet, `role="dialog"` with `aria-modal`. The background is `inert` with its scroll locked, focus is trapped, Esc closes, and focus returns to the Filters button. Menus inside it open inline (R22). While data is loading or failed, no counts show. |
| AC-K6 | FilterGroup | **Order:** "Filters" heading with Reset; All roles {n}; Salary published (J50); then Work mode, Role and Level, open. Then "More filters" as trigger ListItems: Remote open to, Country, City, Industry, Type, Date posted, Source (J40, J43). **Groups** are `fieldset`s with legends, and radio sets are radiogroups (R5). **Level:** an Individual contributor section and a Management section, each with a section checkbox (mixed state when partly picked), plus Not stated (J35). **Default and Reset (J47):** the default is every role in the region from location, not styled as chosen. Reset appears only when the view differs and returns to it. A shared URL's own filters are its default, and an unknown IP means Worldwide (R13). **Region and country (R13):** changing the region drops countries outside it. The Country menu's search covers all countries. The phone's filter count excludes the default region. **Menus:** disclosure pattern (`aria-expanded`, `aria-controls`, no dialog role). They stay open while picking, and close on Esc, a click outside or Tab out, with focus back on the trigger. After any toggle, focus returns to the same control (R5). |
| AC-K8 | FilterChips | The property in secondary text and the value in primary; remove is an icon-only button with a 44 × 44 touch hit area. A whole Level section is one chip. No "Add filter" (J40). While the rail is folded, a ghost "Filters" button ends the row. After a remove, focus moves to the next chip, or to the search. |
| AC-K9 | JobRow | **Columns:** Role, Location, Level, Salary (right), Posted (right, sort arrow), Checked (right), fixed on every row. No hairline between rows; hover fill; `fill.selected` and `aria-current="true"` while its peek is open (R5). **Cells:** a 32 px logo (AC-K26); the title wraps and is never cut; the company under it; the city over work mode or remote eligibility. **Unknowns** read "{Field} not stated". **"Posted 60+ days ago"** appears as a delayed-dot line (R21). **Posted cell:** the date in primary ink. When the employer gave no date, a second line reads "First seen" (12 px medium, secondary), with a tooltip that explains it. **Narrowing:** Level drops first, then Salary, then all meta under the title; location and freshness never go. The filter-matched location comes first (AC-R6, R14). **Target:** the title is a stretched real link. |
| AC-K11 | FactList | A hairline card of label/value pairs; "Not stated" in muted text. |
| AC-K12 | Actions row | **Replaces AC-D1's per-location Apply rows.** One primary, "Open posting · {city}", for the filter-matched location; the other locations are outward links ("Also in Amsterdam ↗"). Primary first (J68): in a left-aligned head the main action comes first, where reading starts; right-aligned dialog footers would keep primary last, but R1 has none. One tertiary line under it: "The full description is on {company}'s site · Report as closed" (J69). |
| AC-K13 | Closed | Receipt with a red dot: "Closed on {date} · no longer at {company}". One reason sentence and one way back ("see all roles"), with similar roles on the same page. In the peek the copy doesn't point to a list it doesn't show (R12). HTTP 410 per AC-D2, served from the tombstone blob (architecture §3). |
| AC-K14 | ReportClosed | A quiet text link at the end of the actions row's tertiary line (J69), not a button, with the TextLink in-sentence look: a subtle underline at rest (thin, offset, in a light tone), solid on hover; it hides with that line when the peek head compresses (J65). After the press, a line takes its place and receives focus: "Thanks, we'll check it at the source within a few hours." Rate-limited copy per AC-D4. |
| AC-K15 | CoverageList | Groups by status (Unreachable, Checking, Checked in the last 8 hours), each with a hairline group header and a count. Columns: company (logo 20), hiring system, country, open roles, last checked, status. **Open roles reads "–" unless the company is active** (R18). Search is accent-insensitive (AC-R8). A click on a company opens its panel (J51): logo, status, website and Glassdoor links (`rel="noopener noreferrer"`), its open roles from the visible set, then Wikidata facts with a credit that names only the fields Wikidata supplied, and the size year (R15). |
| AC-K16 | Companies (J58) | The same pattern as Roles, used literally. **Sticky bar:** holds the company search, which never hides, because Companies has no chips. **CTA card** (AC-K17's component): below the bar, with a plus icon, "Missing a company?", one sentence and the SM primary "Suggest a company". Once the card scrolls under the bar, a compact "Suggest a company" appears beside the search. **Form:** opens in the side panel as before, with the careers page, an optional note, Cancel and "Suggest company"; while it is open, the CTA buttons step down to secondary. Validation runs on blur. Success offers "Suggest another" and "Done". Honeypot and rate limit per AC-C2. |
| AC-K17 | CTA card (the AlertCard on Roles, the Suggest card on Companies; J58) | One component: a hairline card with an icon, a 14 px title, one sentence and an **SM primary** button. **On Roles:** **Replaces AC-M3's entry point and copy.** It shows once the visitor has chosen a filter or typed a query. The search in words covers **every active filter and the query** (R2). Copy: "Get new roles like these by email", then the search in words, then "Only new matches, each rechecked at the source before it's sent. Coming soon." "Email me these roles" is primary only when no other primary is on screen. **After the press:** "Thanks, noted…" for **that exact search only**, keyed by the canonical filter hash. A changed search shows the card fresh. If the beacon fails, the card says nothing new and the counter is retried once (R21). |
| AC-K18 | Notice | One inline notice at a time: a hairline, an amber dot and no fill. "Data delayed. Last update {age} ago. Roles we couldn't recheck in the last 8 hours are hidden." |
| AC-K19 | StateBlock | A centred 360 px block: a 32 px icon (decorative), a 15 px title, one or two calm sentences, and actions with secondary first and primary last. **Empty:** "No roles match", the widest filter to drop, "Clear all filters" (means worldwide) and "Clear {filter}". When no single filter is the cause, only "Clear all filters", as primary. **Delayed and empty (R12):** "Nothing we can vouch for right now", with no clear-filters offer, because filters are not the cause. **Error:** "Roles could not load" and "Try again". |
| AC-K20 | Skeleton | Static rows at the real height, no animation **(proposed)**. "Loading roles…" in the persistent live region. |
| AC-K21 | SiteHeader | 44 px and sticky, with a hairline once content is under it. Rail toggle and name on the left, the name linking home (R19); nav on the right (J38). It never wraps at 320 px; test with a 16-character name once J18 is set. |
| AC-K22 | Ask field | **Field:** search Field md (pill, `fill.soft`), with a clear button whenever it has text (R20). Placeholder "Search or describe a role, like “senior UX, remote from Spain”…", with the shorter phone copy chosen by CSS, not JS (R20). **Live (J48):** a term turns into a chip as soon as it is complete. A term that could still grow waits for the next character, a 1 s pause, Enter or blur. **Exact parsing rules (R3):** (1) The dictionary is fixed and versioned: levels and IC/Management sections, roles, work modes, "remote from {Anywhere/region/country}", countries, **cities present in the current snapshot only**, regions, types, salary, recency, industries. (2) Longest match first. (3) Any span that matches a known company name stays text, so "Aurelia Travel" is never Industry Travel. (4) A second country from another region sets the region to Worldwide and never overwrites the first. (5) A word of 3 letters or more that could still become a term doesn't filter titles until it resolves. (6) Anything else searches title and company. (7) A known city that is also an ordinary word ("Reading", "Nice", "Mobile", "Bath") becomes a city only with a place cue ("in Reading") (R3). **Announcements:** one persistent `aria-live="polite"` region, updated at most once per 500 ms ("Added Level Senior"). |
| AC-K23 | Breadcrumb | "Roles / {title}" with matching BreadcrumbList JSON-LD; the tab title is "{title} at {company} · Job Board". |
| AC-K24 | Peek | **Content (J37, J39, J49):**<br>• Logo, title, company and places, receipt, and the actions row.<br>• Summary, shown only when the source allows it (`allow_summary`, R6) and the model is confident, labelled "Summary by Job Board, from the posting".<br>• Focus tags (Chip label).<br>• **The basics:** level, work mode, remote from, salary, posted, and first seen when it differs (R14).<br>• **From the posting:** Key skills (Chip labels), Experience, Reports to, Portfolio, Interviews, Equity, Apply by (only if given), Languages, Visa, Relocation, Working hours (remote), Tools named, Employment, Team. Each reads "Not stated" when absent, and one line says they are extracted.<br>• **About {company}:** as AC-K15's panel. Other open roles come from the visible set only.<br>**Sticky head (J65):** the nav row (previous, next, "n of N", close), logo, title, receipt and actions row stick to the top of the peek while its body scrolls. On scroll down they compress into one bar (J72): logo, title and "{company} · {city}" on the left, "Open posting" on the right of the same row, the nav row above; `bar-inset` 12 above and below (J73). The compression follows the scroll-linked motion in §4 (J70): logo 44 → 24, title to one 15 px line (ellipsis, full title in its accessible name), the receipt and the line under the actions hidden; nav, close and the primary button keep their size. The head's inset is the same above and below (16, J56), at rest and compressed. A hairline shows once stuck. Instant under reduced motion.<br>**URL (R11):** `/jobs/{id}-{slug}?{filters}`, with the canonical link pointing to the clean URL. Opening it pushes a history entry, and J/K replace it. Close and Esc **replace** the entry with the list URL (never a blind back) and return focus to the row link. A direct visit, or a width under 900 px, gets the full page. |
| AC-K25 | Icons | One stroke family: 1.75 at 16 px and above, 2 at 14 px and below. Sizes 12, 14, 16 and 32. Every icon-only control has an accessible name and a tooltip. |
| AC-K26 | CompanyLogo (Mark `of: source`) | The sister Mark scale (J55): 16, 24, 32 and 44 px (was 20, 28, 40 in v5): 24 in company and compact lists, 32 in job rows, 44 in the peek head (24 when compressed, J65). Radius 22 %, hairline ring, `aria-hidden`; initials (one letter at 16 and 24 px, two at 32 and 44). Served from our storage, raster only. Shown only while the legal check passes and `logo_blocked` is false (R7). |
| AC-K27 | StickyBar | Search, live hint and chips in one bar, sticky under the header. Quick return (J54): the search hides on the first downward move once the bar is stuck, and comes back on any upward move, never while it has focus. The bar keeps the panel's rounded top at all times, its corners painted in the ground colour. Its padding is the same above and below the chip row (12 px). A hairline shows once stuck. When the AlertCard has scrolled away, a compact "Email me these roles" ends the chip row. |
| AC-K29 | ThemeSwitch (J203, proposed position: the footer, right side, on the same line as About and Privacy; wraps under them at 320 px) | A segmented control with three states: **System** (default, no key stored), **Light** and **Dark** (stored on the device only, AC-A4). Each segment is an icon plus a text label (the label hidden visually under 480 px, kept for assistive tech), selected state by `aria-pressed` and a token fill, group `role="group"` with the label "Theme". Arrow keys move between segments, Space/Enter select, focus ring from the sister scale. It sets `data-theme` on the root element (the token file already defines `[data-theme=light]` and `[data-theme=dark]`) and removes it for System. An inline `<head>` script applies the stored choice before the first paint. Story states: three selected states, focus, narrow width, storage unavailable. |
| AC-K28 | No near-duplicates | A component PR that adds a new visual pattern names, in its description, the existing family it could not extend and why. The Checker fails any element whose measured height, radius, selected look or gap falls outside §1's four rules (method: `docs/reviews/phase3-ui-audit.md`). |

## 6. Build rows for the component set (Phase 3, step 6)

Each row takes 2 h or less. **A UI row is done only when** the craft pre-merge checklist passes on each changed story, in light and dark, at 1280, 900 and 390 px, **and** the AC-K28 audit script shows no new height, radius or selected look. The Checker reviews every merge against both. Rows are split so that none exceeds the 2 h / 150k-token cap (R10).

| # | Row | Size | P | Role | AC |
|---|---|---|---|---|---|
| 1a | Scaffold: Next.js (App Router, TS), Vitest, Playwright | S | P0 | Builder | **Done** (accepted) |
| 1b | Tailwind 4 with `prefix(jb)`, Storybook, the token check (sister §4: arbitrary values, palette classes, inline literals), the story gate, CI workflow file | M | P0 | Builder | AC-K1, AC-A2, J55 |
| 2 | `styles/tokens.css` in `@theme`: every sister role with Job Board values (§0.1), scales (§0.2), fonts (Inter woff2 subset), Icon set | S | P0 | Builder | AC-K1, K25 |
| 3 | Primitives: Button, Tabs, Tag, Count, TextLink, Tooltip, Checkbox | M | P0 | Builder | §0.3, AC-K28 |
| 4 | Primitives: Field (inline, select; md, sm; Label, Hint, Error; lead slot), Menu | M | P0 | Builder | §0.3, AC-K6 |
| 5 | Primitives: Surface, Line, Section, EmptyState, Page, Toolbar | M | P0 | Builder | §0.3, AC-K18–21 |
| 6 | Primitives: Row (list, compact; lead, actions, col meta; loading), RowList, Mark (logo, initial, status), Chip (filter, tag) | M | P0 | Builder | §0.3, AC-K8, K26 |
| 7 | FilterRail (composed): order, Level sections, defaults and Reset, region/country rules | M | P0 | Builder | AC-K5, K6 |
| 8 | FilterSheet (phone): inert, scroll-lock, focus trap, inline menus | S | P0 | Builder | AC-K5 |
| 9 | Ask parser: dictionary and rules as a pure function with unit tests (no UI) | M | P0 | Builder | AC-K22 |
| 10 | AskField UI, live Line, StickyBar with quick return | S | P0 | Builder | AC-K22, K27 |
| 11 | Fuse, JobRow (Row list + col meta), roles RowList with column drop | M | P0 | Builder | AC-K2–4, K9 |
| 12 | AlertCard (phrase builder, per-search state) | S | P0 | Builder | AC-K17 |
| 13 | FactsBody: facts, actions, ReportClosed, Closed, From the posting, About company | M | P0 | Builder | AC-K11–14, K24 |
| 14 | Peek shell: panel, J/K, focus (URL wiring in Phase 4) | S | P0 | Builder | AC-K24 |
| 15 | Companies: RowList by status, company panel, CTA Section, SuggestForm | M | P0 | Builder | AC-K15, K16 |

Pages, URL state and history are assembled in Phase 4.

**Phase 2 ACs amended by this spec** (to sign with it; R14):
- **AC-D1:** per-location Apply rows → AC-K12.
- **AC-M3:** the alert entry point and copy → AC-K17.
- **Spec §4.1:** the summary line → J33; relative posted dates in rows → short absolute dates, with relative time kept in meta.
- **Spec §4.2:** "first seen" is shown only when it differs from posted. The peek, BreadcrumbList data, summaries (J39), the company block (J41) and logos (J42) are added.
- **AC-R7:** the full-screen sheet → a bottom sheet to the top margin.
- **Spec §4.1 filters:** J34–J36, J40, J47, J50.

**Prototype limits** (not product behaviour):
- Filters live in page state, because the artifact host passes only `#name` hashes.
- The row click is JavaScript.
- Fonts are the system stack.
