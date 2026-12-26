# Taste log

Append-only. The founder's approvals and corrections on look, feel and tone, each with its reason. Codes refer to `docs/decisions.md`.

| Date | Code | What he approved or corrected | Reason |
|---|---|---|---|
| 2026-12-19 | J25 O1 | Each Phase 3 direction carries its own temperament (sober tool, warm editorial, neutral technical) | Pick structure and tone together from real options |
| 2026-12-19 | J26 O1 | Picked A (Timetable: Archivo, black/white, signal red, dense table, freshness fuse) plus B's "what the postings don't tell us" note | Closest to the Skyscanner premise, fastest to scan, cheapest; the note turns "Not stated" into honesty |
| 2026-12-19 | J27 O1 | "El estilo debe de ser con un branding específico… tipo el otro producto del fundador": the founder's other product's brand, its visual system under its own name | Family coherence with the founder's other product; A's Archivo/red skin is replaced, its structure kept |
| 2026-12-19 | J29 O3 | Rejected the first shared-family skin of A (grey ground, white panel with table, ink actions, one violet) | Does not carry the family feel yet; what is missing is asked in J30 |
| 2026-12-19 | J30 O3+O4 | "Más limpio… con aire… más tonos grises, menos negros, más mild." Typography SF Pro or Inter; fixed spacing. References: OpenAI Platform and Contra | Density stays (it is needed) but must be easy to digest; slate ink, bordered table card, two-line cells, 4-pt spacing |
| 2026-12-19 | J31 O3 | Rejected A v3 | Not given; asked in J32 |
| 2026-12-19 | J32 | Liked v3 for air and tones; asked for the shared craft rules on top | Keep the v3 palette and spacing feel; structure and components follow craft-from-sister.md |
| 2026-12-19 | J34–J36 | Gave his filter set from a screenshot (All, Remote, Salary, Country, City, Speciality→"Role", Industry, Exp. level, Type, Date posted, Source) plus Manager vs IC; kept the rail over a pill bar | "Specialty, está mejor tu nombre, role"; Director is not the same as Staff or Principal |
| 2026-12-19 | J37 | "El panel no puede repetir la misma información que tiene la lista"; asked whether the rail folds | Peek earns its place only with facts the row lacks; rail folds by hand and now also when the peek opens |
| 2026-12-19 | J38–J40 | Header nav misaligned with content; rail too open; "Add filter" pointless; wants a short description of the role | Name left and nav right; important filters open, the rest as dropdowns; generated summary plus focus tags in the peek |
| 2026-12-19 | J41–J42 | Wanted a company section from Glassdoor and logos "que aportarían color a la lista" | Glassdoor has no API, so Wikidata plus a link instead; logos are the one place colour comes from identity |
| 2026-12-19 | J43 | Bordered dropdown boxes felt like another design system; section titles too faint | One selected look everywhere (raised white + hairline); titles in primary ink |
| 2026-12-19 | J44 | "Set alert" felt random and unattractive; it must belong to the search and say what you get | Narrative card bound to the active filters, the page's one primary |
| 2026-12-19 | J46 | Search too hidden; asked for something more "AI native" | Phrase → filters, previewed and applied as chips; rules only, no model |
| 2026-12-19 | J47 | Search field looked foreign; Country row inconsistent; wanted Reset | One shape language (pills, soft fill, raised-on-focus); the default region is not a "set" state |
| 2026-12-19 | J48 | Expected filters to apply while typing | Live tokenizing, no Enter |
| 2026-12-19 | J49 | Wanted chips and the alert to stay while scrolling; more useful role facts | Quick return; key skills as tags and the facts that matter to apply |
| 2026-12-19 | J50 | Suggesting a company is key; same search look everywhere | CTA first, form in the panel, one search pattern |
| 2026-12-19 | J52 | Inconsistent search bar "me asustó"; wants one system that evolves by variants | Three rules (pill to press/type, 8 for list items, 12 for surfaces; sizes 28/36; one selected look per surface) and a catalogue page |
| 2026-12-19 | J56 | Gaps between search, chips, alert and list were uneven (8 / 29 / 16) | Precision: every padding and margin comes from a named role |
| 2026-12-19 | J57–J58 | Main CTAs in "el morado del otro producto del fundador"; alert and Suggest inconsistent; "¿por qué no usamos literal este pattern?" | Purple primary (Job Board violet); one CTA card pattern on both pages; "First seen" made visible |
| 2026-12-19 | J59 | Reverted purple CTAs back to ink | Ink reads as the action; violet keeps meaning "worth noticing" |
| 2026-12-19 | J60 | Picked O3 (field switcher in the header) with All tech roles by default; the switcher must look obviously clickable | No gate before value; the field is a visible, underlined control |
| 2026-12-19 | J61 | Adopted the branded field palette; asked to tone down the gradients, above all inside the modal | Brand moments yes, heavy gradients inside surfaces no: faint flat tints, and the mark, type and one violet number carry the brand |
| 2026-12-19 | J64 | Rejected the rail closing when the peek opens; filters, list and peek all stay open | Filters stay in view while reading a role; the list gives way by reflowing its columns, not by hiding the filters |
| 2026-12-19 | J65 | Asked for the peek head (nav, close, title, Open posting) to stay sticky; picked the compressing version | The way to the posting and the way out must always be one click away, without the head eating a third of the panel |
| 2026-12-19 | J67 | Dropped the repeated "checked" from the freshness column and shrank its bar | The header already names it; repeated words cost width the list needs, most of all with the rail and peek open |
| 2026-12-19 | J65 fix | Caught the compressed peek head with 0 px below the buttons and space above | Spacing is never random: a stuck block has the same inset above and below (J56) |
| 2026-12-19 | J68 | Primary action first in the peek head | The main action sits where reading starts in a left-aligned block |
| 2026-12-19 | J69 | "Report as closed" demoted from an outlined button to a quiet link in the line below | A rare action shouldn't sit beside the main one with equal weight; secondary actions are minimal |
| 2026-12-19 | J70 | The compressing peek head snapped too fast; asked for calmer, intentional motion | Motion should follow the hand, not jump at a threshold: compress tied to scroll, transforms over reflow |
| 2026-12-19 | J71 | Rejected the dark focus stroke; wants focus almost imperceptible | Quiet chrome: no dark strokes for mouse users; the keyboard ring stays only as strong as accessibility needs |
| 2026-12-19 | J72–J73 | 16 px around the compressed peek head felt like too much; the button didn't feel part of the head; asked what logic picked 16 | Gaps follow grouping: an action that belongs to the title sits in its group; stuck bars are tight (12) and share one rule |
| 2026-12-20 | J78 | Wanted to pick the field from the rail, not only the header; asked what clicking a field does before choosing | Choosing the field is filtering: it belongs in the rail, uses a pattern already learned (Level sections), and changes the page in place with its own URL rather than a jump |
| 2026-12-20 | J79 | Kept the rail identical across fields | A rail that never reshapes under you; what is particular to a field lives in the posting's detail |
| 2026-12-20 | J78–J81 | A whole field ticking all its roles produced 16 chips and a long open rail; "overwhelming" | Show a choice at the level it was made: a field picked whole reads as one thing (one line, no chips), detail appears only when he goes into it |
| 2026-12-20 | J83 | Spotted that the field fold was a third, invented dropdown in the rail | One job, one component: anything that opens choices in the rail looks and behaves like the rail's other dropdowns; a spec must name the catalogue component, never describe a new one |
| 2026-12-20 | J92 | Chose a typographic placeholder for the logo: Bricolage Grotesque in a weight like the wordmark of the founder's other product | A name in a distinctive typeface is enough identity before a mark exists; the shared-family weight keeps the family resemblance without copying any asset of the founder's other product |
