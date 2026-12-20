You are the Builder for Job Board. Repo: .. Work only inside this repo. This is component row 13: FactsBody and its parts (FactList, ActionsRow, ReportClosed, Closed state, From the posting, About company) in `components/product/FactsBody/` (component, story, test, index; sub-components in the same folder with stories). It composes primitives (Surface, Line, Section, Row, Button, TextLink, Tag, Chip, Mark, Tooltip). It is the body of both the peek (row 14 wraps it) and the full job page. Short review row (J66).

Read first:
- CLAUDE.md;
- docs/design-system.md: §0.3 (incl. "Product component APIs"), §1, §4, §5 AC-K11, K12, K13, K14, K24 (the content list and the "Not stated" rule; the sticky head is row 14, not here), K26, §6 "A UI row is done only when";
- docs/decisions.md J37, J39, J41, J49, J65, J68, J69, J72;
- docs/spec.md §4.2 (job facts), AC-D1, D2, D4, D5;
- prototypes/a.html `factsBody` (~line 300-352) and prototypes/components.css (`dl.f`, `.acts-row`, `.fh1`, receipts): the visual and behaviour reference (port the behaviour, not the global-state style); sample data shape in prototypes/data.js;
- docs/backlog.md items 42 (use Surface for FactsBody framing) and 38; docs/reviews/rows.md for any open items on Fuse (row 11 may not be accepted yet: import `Fuse` from `components/product/Fuse` only if it exists, otherwise render the receipt text locally and say so).

Build:
1. **FactsBody** (controlled, no data fetching): prop `job` (a plain typed `JobFacts` object: id, title, company {name, logo, website, ...}, locations[] with a matched flag, receipt (checkedAgeMinutes), posted/first seen, summary (only when `allowSummary` and confident), focusTags[], basics (level, work mode, remote from, salary, posted, first seen when it differs), fromPosting: key skills, experience, reports to, portfolio, interviews, equity, apply by (only if given), languages, visa, relocation, working hours (remote), tools, employment, team; each optional and "Not stated" when absent; one line says they are extracted), about company block (as AC-K15's panel facts, other open roles from the visible set only), `closed?` (closedOn, similar roles[])), `headingLevel` ('h1' | 'h2'), `onReportClosed`, `reportState`.
2. **ActionsRow** (AC-K12, J68, J69): one primary "Open posting · {city}" for the filter-matched location FIRST, the other locations as outward links ("Also in Amsterdam ↗"), then one tertiary line "The full description is on {company}'s site · Report as closed".
3. **ReportClosed** (AC-K14): a quiet text link at the end of that line (TextLink in-sentence look); after the press a line takes its place and receives focus: "Thanks, we'll check it at the source within a few hours." Rate-limited copy per AC-D4 via `reportState` ('idle' | 'sent' | 'limited' | 'error').
4. **Closed** (AC-K13): receipt with a red dot "Closed on {date} · no longer at {company}", one reason sentence, one way back ("see all roles"; in the peek the copy must not point to a list it doesn't show: prop `inPeek`), similar roles as Rows; no Apply.
5. **FactList** (AC-K11): a hairline card of label/value pairs; "Not stated" in muted text; semantic `dl`.
6. Stories (one per state): open job full, every kind of "Not stated", no summary, with summary, multi-location (matched first), closed (page and peek), report sent, limited, error, long title wraps, dark, 390 width. e2e (`e2e/facts-body.spec.ts`) at 1280 and 390: geometry per §1, primary first in DOM and visually, outward links have `rel="noopener noreferrer"`, the report line takes focus after the press, "Not stated" never blank, headings in order, axe 0 serious/critical.

Rules:
- Tokens only (lint must pass); spacing uses the named roles; hairlines are shadows that add no pixel; focus ring only on `focus-visible`, using components/primitives/focusRing.ts.
- Every component has a sibling story. Tests assert behaviour (names, roles, keyboard, state), not class strings. Geometry goes in e2e.
- Do not touch docs/, prototypes/, lib/ask or lib/filters. Do not commit. Do not read outside the repo. Do not run `npm run e2e` or `build-storybook` while another thread may be running them (shared storybook-static and ports 3100/6007): if one is running, wait.

Done means, with the real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; measured values from the e2e logs; the AC-K28 audit (each new height, radius, selected look and why it fits §1); the list of files changed; any API change.
