# Phase 3 red-team: triage

Date: 2026-12-19.
- **Review:** `docs/reviews/phase3-redteam.md`, by the Checker (Gemini, J45).
- **Triage:** by the Lead. The finder does not fix; the Lead fixes the spec and the reference prototype.
- **Rule:** a "must" blocks the founder's signature. A "should" goes to the backlog and opens no new round.

| ID | Checker | Triage | Action |
|---|---|---|---|
| R1 | must | **Accept** | Rewrite §1 and §4 into one canonical token table (v5), merged with the UI audit (`phase3-ui-audit.md`). |
| R2 | must | **Accept** | The alert phrase covers every active filter. Interest state is keyed by the canonical filter hash. One primary per screen: the alert CTA steps down to secondary while the peek or an empty state shows its own primary. |
| R3 | must | **Accept** | The parser stops guessing. A term that is part of a known company name stays text. A second country never overwrites the region. Cities come only from cities in the snapshot. Dead `parse()` goes. AC-K22 gets the exact rules. |
| R4 | must | **Accept in part** | Accepted: focus rings removed from checkboxes and radios (`input:focus-visible{outline:none}`), and the wrong contrast claim for `text.placeholder` (2.89:1 on the ground, not 3.09:1). Chevrons now use `text.muted`. Rejected: hairline borders on text buttons and chips. These controls are identified by their text label, so WCAG 1.4.11 asks no 3:1 boundary of them (unverified against an external audit; recorded as a should for the legal/accessibility check). |
| R5 | must | **Accept** | `aria-current` replaces `aria-selected` on table rows. Menus become disclosure popovers (`aria-expanded` with `aria-controls`, no `role="dialog"`). Filter groups become fieldsets. Focus is restored after toggles, chip removal and report. The live region is persistent and debounced, and `inert` is set on the background under the sheet. |
| R6 | must | **Accept** | J39 summaries sit behind a per-source `allow_summary` flag, off until the terms check passes. Anthropic is added to the AC-B2 processor list. PII is stripped before any model call. Eval bounds for summary and tags are added to AC-Q3. |
| R7 | must | **Accept** | `logo_blocked` opt-out. Raster only (re-encoded to PNG/WebP, max 256 px, max 100 KB), no SVG. SSRF guard (no private IPs, no redirects off the company domain). Logos stay off until the legal check passes. |
| R8 | must | **Accept** | Split snapshot: a results blob with row fields only, and per-posting detail blobs for peek and facts. Closed postings are served from a tombstone blob for 90 days. Industry enum frozen at 15 values. `remote_countries[]`. AC-Q3/Q6 extended. |
| R9 | must | **Accept** | §7 re-budgeted for 8,000-character inputs, summaries and Blob egress. The $5 guard reserves $3 for role classification before any optional call (summaries and tags stop first). |
| R10 | must | **Accept** | §6 rebuilt: CompanyLogo in row 2; rows 1, 4 and 5 split; FactsBody content in its own row; URL and history routing moved to Phase 4. |
| R11 | must | **Accept** | Peek URL contract: `/jobs/{id}-{slug}?{filters}`, with the canonical link pointing to the clean URL (robots stays as it is). Close returns to the list URL by replacing the entry, never with a blind `history.back()`. Below 1,160 px, opening the rail closes the peek and vice versa. |
| R12 | must | **Accept** | A delayed view with zero roles gets its own notice, not "No roles match". "Clear all filters" means worldwide. Closed-job copy adapts to the peek. Every list reads the live (visible) set. Similar roles match role, level and region. |
| R13 | must | **Accept** | Changing region clears countries outside it, and the Country menu searches all countries. `inRegion` uses a country→region map. The mobile count excludes the default region. Reset is defined for shared URLs and unknown IPs (Worldwide). |
| R14 | must | **Accept** | §2 rebuilt from the audit. §6 lists every amended Phase 2 AC: AC-D1, AC-M3, the relative dates in §4.1, and "first seen" in §4.2. The filter-matched location comes first. |
| R15 | must | **Accept** | The Wikidata credit names only the fields it supplied, and Wikidata is added to /about credits. Headcount shows "as of {year}", or is hidden when older than 3 years. Outward links get `rel="noopener noreferrer"`. |
| R16 | should | Backlog, partly done | Touch hit areas become 44×44 in the component refactor (it costs nothing there). |
| R17 | should | Backlog | Rail state is session-only (stated in AC-K5). |
| R18 | should | Backlog, partly done | Unreachable shows "–" instead of 0 (done in the refactor). The multi-board rollup goes to the backlog. |
| R19 | should | Backlog | Name links home; test the header with a 16-character name once J18 is decided. |
| R20 | should | Backlog, partly done | Placeholder via CSS; a clear button appears when the field has text (done in the refactor). |
| R21 | should | Backlog | Add the 60+ day label to AC-K9; put the primary first when stacked on phones. |
| R22 | should | Backlog | Inside the sheet, menus open inline. Fold the rail by default below 1,024 px. |
| R23 | should | Backlog | Inter woff2 subset 400/500 Latin, `font-display: swap`. |

All 15 musts are accepted (R4 in part). The fixes land in `docs/design-system.md` v5 and `prototypes/a.html` v6, and `docs/spec.md` and `docs/architecture.md` change where named above.
