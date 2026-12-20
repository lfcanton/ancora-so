# UX directions (Phase 3)

Date: 2026-12-19. Status: **decided: J26 O1, A plus B's note.** Prototypes: `prototypes/` (open `index.html`), also as a private claude.ai artifact, "Job Board directions". All data is fictional (`prototypes/data.js`). Token names follow `docs/design-system.md`. Each direction sets its own values.

Every direction has: results, facts (open, sparse, closed), coverage; the loading, empty, data-delayed and error states; 320 px to desktop; light and dark. They were checked in a headless browser at 320, 390 and 1280 px: no script errors and no horizontal scroll.

| | A · Timetable | B · Sentence | C · By company |
|---|---|---|---|
| Temperament (J25) | Sober tool: Archivo, black/white, signal red | Warm editorial: Spectral + Inter, ultramarine | Neutral technical: Inter Tight, steel, black readout |
| Structure | Dense table, filter rail, sheet on phones | One column; the summary sentence is the filter; grouped by recency | Roles grouped by company; filter pills; freshness readout |
| Unasked proposal | Freshness fuse (bar filling toward the 8 h cutoff) | "What the postings don't tell us" note; facts standfirst built from known facts only | Freshness histogram of the shown roles |
| Risk | Spreadsheet feel; two layouts (table and stacked) | Sentence accessibility and grammar; first role below the fold on phones | Breaks newest-first order (AC-R5), needs a spec amendment; big employers dominate |
| Cost (estimate) | 9 rows, ~14 h | 11 rows, ~18 h | 12 rows, ~20 h |

**Recommendation (Lead):** A, plus B's "what the postings don't tell us" note. It fits the Skyscanner premise (scan everything fast, with proof of freshness), it costs the least, and it needs no spec change.

**Prototype-only shortcuts** (not product behaviour): Apply links stay on the page, the "about" page is a stub, and a toolbar switches the page, state and width.
