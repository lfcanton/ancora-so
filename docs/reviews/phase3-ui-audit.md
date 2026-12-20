# UI consistency audit: prototype A

Date: 2026-12-19. Asked for by the founder after the search bar came out inconsistent: "sin duplicar componentes similares pero distintos, y más bien evolucionaremos componentes que necesiten variantes". Run by the Lead.

## Method (repeatable: AC-K28)

A headless browser opens `prototypes/a.html` in seven states:
- results;
- filtered results;
- an open menu;
- an open peek;
- companies;
- the suggest panel;
- the facts page.

In each state it reads the computed height, border radius, border, background and type of every button, link, field, option, chip, menu and surface. Identical signatures are grouped. A family should show as few signatures as its variants. The script is `audit.js` (kept in the Lead's scratchpad; the Builder recreates it as a Playwright test in row 1b).

## Before → after (interactive controls)

| Height · radius | Before | After |
|---|---|---|
| 28 · pill | 9 | 12 (buttons, chips, nav tabs, icon buttons) |
| 28 · 8 | 11 | 9 (list items only) |
| 36 · pill | 0 | 5 (search, form fields, page CTA) |
| 36 · 8 | 2 (form fields) | 0 |
| 40 · pill | 3 (search, CTA) | 0 |
| 32 · 8 | 2 (menu options, menu search) | 0 |
| 24 · pill / 20 · pill | 1 / 1 | 1 / 1 (label chip; remove button inside a chip) |

**Before:** 7 control heights and two radii mixed inside one family. **After:** 2 heights (28, 36), with one radius per role (pill to press or type, 8 for list items, 12 for surfaces).

## Findings fixed

1. **Three search fields** (the boxless one, the 40 px pill and the menu search) became one Field family (search variant), at sm in menus and md on pages.
2. **The form field** was radius 8 at 36 px and 13 px type, next to pill buttons. It is now a pill, 36 px and 14 px: one text-field variant.
3. **Menu options** were 32 px, the same rows in the rail 28 px. Both are now one ListItem at 28.
4. **Icon buttons** were square (radius 8) beside pill buttons. They are now circles, the icon-only Button.
5. **Selected looks.** There were three: raised + hairline, `fill.selected` and text only. Now there is one rule per surface (§1, rule 3).
6. **Chevrons and sort arrows** used placeholder grey (2.73:1 on selected). They now use `text.muted` (4.81:1).
7. **Logo initials** rendered at 7.6 px. The new minimum is 12 px, with one letter under 28 px.
8. **Focus:** checkboxes and radios had lost their ring to a blanket `input:focus-visible{outline:none}`. The ring is restored.
9. **Dead variants removed:** the segmented control, "Show more", the 40 px "big" button and the boxless search.

## What keeps it consistent from here

- **One CSS source:** `prototypes/components.css` now, the token file and components in production.
- **§1's three rules:** shape, size and selected.
- **§2's family table:** every new need starts as a variant.
- **AC-K28:** a new pattern must say which family it could not extend, and the Checker runs this audit on every UI merge.
