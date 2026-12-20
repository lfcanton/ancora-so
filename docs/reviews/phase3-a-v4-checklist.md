# Pre-merge checklist: prototype A v4

Date: 2026-12-19. Run by the Lead on `prototypes/a.html` against `docs/brand/craft-from-sister.md`.
- **Setup:** headless Chromium at 1440, 1280, 900, 390 and 320 px, light and dark, with a scripted keyboard pass.
- **Scope:** this is a self-check, not the cross-family review. The Checker runs the same list on each built row.

| # | Item | Result |
|---|---|---|
| 1 | Three surface levels only | Pass. The page, the raised panel and the float (sheet). Fills are states only |
| 2 | Header order, ≤ 2 actions, breadcrumb with matching BreadcrumbList | Pass. JSON-LD is rewritten on every render |
| 3 | One title, one h1, tab title agrees | Pass. Lists have a visually hidden h1; the peek uses h2 |
| 4 | One left gutter | Pass inside the panel (20 px). The rail is its own region on the ground |
| 5 | At most one primary, ink | Pass |
| 6 | Accent only for value moments | Pass. "New" and the fuse under 1 h |
| 7 | Scales only, no raw values, no bold | Pass. Bar widths are data passed as custom properties |
| 8 | Fixed meta columns, tabular figures, titles wrap, drop order | Pass. Level, then salary, then all meta under the title; location and freshness stay |
| 9 | Rest, hover, focus, selected and disabled states; no hover-only on touch | Pass |
| 10 | 44 px touch targets; field and button match | Pass. Hit areas grow on touch |
| 11 | Lightest surface on the ladder; dialogs name their job | Pass. No dialogs: a peek panel and a bottom sheet |
| 12 | Empty, loading and error states are calm and true | Pass after a fix: filter counts were showing while data had failed (principle 1). They now hide |
| 13 | Keyboard alone, neutral ring, focus on open and close, Esc | Pass. Enter opens the peek with focus inside, J and K move, Esc closes and returns focus to the row. The sheet traps focus |
| 14 | Accessible names on icon-only controls; icon sizes | Pass |
| 15 | Contrast ≥ 4.5:1 both modes; greyscale test | Pass. The worst text is 4.81:1; the greyscale screenshot keeps the order |
| 16 | Reduced motion, no loops, transform and opacity only | Pass |
| 17 | Copy: sentence case, verb-first, no jargon, ellipsis placeholders | Pass |
| 18 | Phone: no overflow, header doesn't wrap, peek is a full page | Pass at 320 and 390 |
| 19 | Filters, sort and peek in the URL | **Fail (prototype limit).** The artifact host passes only plain hashes, so filters live in page state. Production must meet AC-R2 |
| 20 | Side-by-side with the reference, no open "must" | Pending: done by the Checker on each built row |
