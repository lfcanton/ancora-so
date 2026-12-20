# Expansion beyond design: the user journey (exploration)

Date: 2026-12-19. Status: **exploration, not R1** (J17: other families come once the site earns money). Prototype: `prototypes/families.html`, with design plus a fictional marketing sample in `data-marketing.js`.

## Journey

1. **Arrival (J60).** `/` is the results page with **All tech roles** as its scope: no gate before value. A link from a community lands straight in its field (`/marketing?…`). The field lives in the URL, never on the device (principle 3). The two alternatives tried and set aside are O1 (field tabs above the list) and O2 (a "What do you work in?" chooser page); both stay in the prototype for reference.
2. **Scope switcher (J60).** "Job Board · All tech roles ▾" in the header. It must read as clickable: primary ink, an underline and a chevron, a fill on hover, and the raised look when open. A Menu lists each field with its count, and the fields coming later disabled. Under All tech roles, the Role filter is grouped by field (Design, Marketing).
3. **Results.** The same page. The role filter lists that field's roles ("Marketing role": growth, product marketing, content and community, performance, lifecycle and CRM, brand and leadership, marketing operations). Level keeps the IC and Management sections. Every other filter is shared.
4. **Phrase search.** Field words join the dictionary, and a field-specific role switches the scope ("product marketing" → Marketing). The placeholder example follows the field.
5. **Peek.** Shared facts, plus field-specific ones: Marketing shows Channels where Design shows Portfolio. Key skills come from a vocabulary per field.
6. **Alerts.** The search phrase names the field.
7. **Companies.** Open roles count the current field; "All tech roles" shows a breakdown ("2 design · 1 marketing").

## The rail across fields (J78, J79)

**One state, three controls.** The picked fields live in the URL: `/` (All tech roles), `/design` (one field), `/?fields=design,marketing` (several), then the usual filter params (`?roles=…`). The header switcher, the palette (J61) and the rail all read and write that one state.

**Shared filters (J79):** Salary published, Work mode, Level (IC and Management sections; each field's ladder is mapped to them at ingestion), Remote open to, Country, City, Industry, Type, Date posted, Source. They look the same in every field and survive a field change. Field-specific facts (Portfolio, Channels) stay in the peek; no field adds rail filters.

**Field-specific: Role (J78).** Role is one section per live field, with a section checkbox, the same pattern as Level (J35):
- **Default (All tech roles):** every section and role unchecked; nothing styled as chosen (J47). Counts per section.
- **Check a section** ("Design"): scope becomes Design on the same page, URL `/design`, header reads "Design", all its roles check; the other sections stay visible to add a second field.
- **Check one role** from the default: its field joins the scope (`/design?roles=ux-research`) and the section shows mixed.
- **Uncheck** a section, or the last role of a partly picked one: that field leaves the scope; at none, back to `/`.
- **Changing fields** keeps every shared filter, drops roles of removed fields, recomputes counts (principle 1).
- **Reset (J47)** clears filters but never the field: the field is scope, not a filter.
- **Folding:** 1–3 live fields, sections open; 4+, folded to their row with a chevron (a section with a pick starts open). Same thresholds as the palette grid (J61).

## What it costs (unverified)

- **Classifier volume:** design is a small share of tech postings, so every new field multiplies calls. It does not fit the €10 cap without better rules or revenue (J17).
- **Discovery:** companies that hire mainly marketers or engineers need their own discovery, because ours is design-led.
- **Level ladders:** these differ by field (engineering L-levels, sales SDR/AE) and must be mapped to the IC and Management sections.
- **Primitives:** no new primitive is needed. The scope switcher is a ghost Button plus a Menu, and the field chooser is a card grid of Surfaces.

## Field picker as a palette (exploration, founder idea, 2026-12-19)

The header switcher (`All tech roles ▾ ⌘K`) opens a centred palette over a blurred page, in the manner of T3 Code's project picker.
- **Top:** a search field over fields and roles.
- **Fields:** checkboxes, so several can be picked at once. None, or all of them, means All tech roles.
- **Roles:** typed words match roles in every field, labelled by field. Picking one also adds its field.
- **Coming later:** the fields still to come, disabled.
- **Footer:** keyboard hints (↑↓, Space or Tab to select, Enter done, Esc close) and a live summary ("Marketing · 1 role").

Results update behind the palette as you pick.

**Craft note:** the sister craft rules reserve dialogs for confirm, consent and short forms, and leave command palettes out. Adopting this would be a founder exception, logged as a J decision if chosen. No new primitive: Dialog (reserved in the sister API), Field, Row and Checkbox.

## Palette v2: branded (exploration, 2026-12-19)

The founder liked the palette but asked for something less functional and more branded. v2 turns it into a value moment: a hero with the brand mark (its pieces assemble on open), a slow violet aurora and dot grid, a big title "What do you work in?" and the live role total in violet. Fields are large tiles with a glyph, a faded oversized glyph behind, a violet ring, tint and check when picked; coming fields are dashed chips. Role search sits below the tiles; the ink CTA "Show N … roles ↵" closes it. Reduced motion turns every animation off.

The mark is the sister brand's logo, used only as an example. It lives in `prototypes/local-brand.js`, which is gitignored and never committed (J28 keeps the sister's logo out of this repo). Without that file the palette shows a neutral placeholder mark. Selecting every field now keeps them all checked instead of resetting to "All tech roles".

### How it scales (8 fields, simulated)

The founder asked how the palette holds with 8 fields, since big central tiles only work with two. The exploration has a "Fields: 2 live / 8 live (simulated)" switch in the prototype bar; the 8-field counts are made up and marked as such in the palette. The layout follows the number of live fields, not the search result, so it never jumps while typing:

- **Up to 3 fields:** large tiles (the v2 hero layout).
- **4 to about 12:** a compact grid, 4 columns (2 on phones). Each tile is a glyph, the name (wraps, never cut) and the count. The check appears only when picked. The search moves above the grid, because with many fields typing is faster than scanning.
- **Beyond about 12 (not built):** a grouped list (for example Build, Grow, Run) with the search first. Unverified whether we ever get there.

The CTA names the field only when one is picked ("Show 30 Design roles"); with several it reads "Show 224 roles", so it fits on a phone.

## Build rule (J61, signed)

The founder adopted the branded palette and asked for a grid rule, so adding a field never means redesigning the modal. Whoever builds it implements exactly this; the prototype follows it (switch "Fields: 2 / 3 / 4 / 5 / 6 / 8").

**Data, not markup.** Fields come from one config list: `{key, label, glyph, status: live | later, group?}`. The palette reads the list; nothing in the component names a field. Adding a field = one config entry plus one glyph from the icon set. Counts come from the visible set (principle 1); "later" fields have no count.

**Layout by the number of live fields (n), never by the search result:**

| n | Tile | Columns (≥ 560 px modal) | Phone | Search position |
|---|---|---|---|---|
| 1 | no palette; the header shows the field name, not a switcher | – | – | – |
| 2–3 | large (glyph 36, name, "N open roles", faded glyph behind) | n | 1 | under the tiles |
| 4–12 | compact (glyph 28, name wraps, count) | 4 | 2 | above the tiles |
| 13+ | compact, under group headings from `group` (not designed yet; needs a founder look first) | 4 | 2 | above |

Rows fill left to right, the last row stays left-aligned, and tiles never stretch to fill it. "Later" fields are always dashed chips in one row under the tiles, never tiles. The modal width is fixed (680); only the column count changes. A search that hides tiles keeps the same tile size and columns.

**Fixed parts at every n:** the brand mark, the title, the live total (hidden on phones), the role search, the keyboard footer and the ink CTA ("Show N {field} roles" with one field picked, "Show N roles" with several, "Show N tech roles" with none).

**Brand dose (J61 taste):** one faint corner tint in the hero (≤ 9 % violet), no aurora, no dot grid, no gradient fills inside tiles; picked tiles get a violet border, a 4 % flat tint, a violet glyph square and a check. The outer shadow carries at most a 14 % violet tint. Reduced motion turns off every animation.

**Keyboard and a11y:** as the v1 palette — ↑↓ move, Space or Tab picks, Enter closes, Esc closes; a multi-select listbox with `aria-selected`; the total sits in a polite live region.
