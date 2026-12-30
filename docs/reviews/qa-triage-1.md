# QA triage 1 (Lead, 2026-12-29): founder's 7 findings + QA-SWEEP-1

Sources: the founder's captures (`private/qa/founder-2026-12-29/`, real Chrome on the production alias, fixture data), `docs/reviews/qa-sweep-1.md` (Flash QA agent, dev server, headless Chromium) and the Lead's own staging captures (`private/shots/`).

**Important limit of the sweep.** It did not reproduce founder findings 1 (overlap), 5 (double click) and 7 (Companies top). It ran `next dev` in headless Chromium, the founder used the production build in his own Chrome. Findings 6 and 7 are visible in the Lead's staging captures (production build), so they are real. 1, 2 and 5 need a repro on a production build, with real pointer events, before a fix is briefed.

| ID | What | P | Size (incl. Flash build, Sonnet check, one fix round at most) | Evidence | Row |
|---|---|---|---|---|---|
| F1 + F2 + QA1-1 + QA1-4 | Rail collapse leaves a clipped control fragment (QA) and, in his Chrome, the results panel over the header with a piece of the rail showing; "Hide filters" tooltip stays after the click; the Peek "Close" tooltip is clipped. Probably one cause: the Tooltip primitive (placement, close on click/blur, clipping by the Peek) plus the header toggle slot | P1 (layout breaks on a core action) | M, about 2 h; needs a repro step first (S, 30 min) | founder 1 and 2 captures, QA screenshots | **Q1** (`components/primitives/Tooltip`, `SiteHeader`, `app/globals.css`) |
| F4 | Header logo slightly too big | P3 | S | founder note, staging captures | Q1 (same file, `SiteHeader`); the size is a taste call: Lead proposes the wordmark height from the design-system scale, founder confirms |
| F5 | Double click on a result title breaks the view; reload opens a strange state | P1 if confirmed | unknown until repro: S–M | founder GIF; QA could not reproduce (dev + Chromium) | **Q2**: repro row first (production build, headed or real pointer, his exact steps), fix only after |
| F6 | Peek "checked 58 min ago": the freshness bar under the text is wider than and offset from the text, reads as a glitch | P3 | S | founder capture 6, staging detail capture | **Q3** (FreshnessLine / its CSS) |
| F7 | Companies: the "Missing a company?" card starts flush under the sticky search bar, its top border and padding look cut | P3 | S | founder capture 7, staging capture 3 (same look) | **Q4** (Companies page client / StickyBar offset) |
| QA1-2 | "Reset filters" from the empty state focuses the first rail row while the rail is scrolled, focus is off-screen | P2 | S | QA log | **Q5** (`RolesPageClient`) |
| QA1-3 | Compact "Email me these roles" never shows in the sticky bar (component supports it, page does not wire it) | P2 | S | QA | Q5 (same file) |
| F3 | No way to switch to light mode | decided | S–M, waits for the founder's OK of the control position (J203) | `spec.md` AC-A4, `design-system.md` AC-K29 | **Q6**, not started |

Order proposed (impact over complexity): Q2 repro and Q1 repro together (one QA-style row on a production build, 1 browser), then Q1 fix, Q3, Q4, Q5 (three small rows, grouped by file, one at a time on the shared checkout), then Q6 after his go. Nothing is P0. No fix is briefed until the repro row confirms F1, F2 and F5 on a production build.

Real timings of similar rows in this repo (commit times, 2026-12-26): small Flash rows with a Sonnet check closed in 35 to 70 minutes (CL1d, NR1, PUB-FIX1, BK3); an M row with one fix round about 2 h (D14b-5, W10a). RV1 tonight: build 20 min, check BLOCKED once, fix and re-check about 40 min.
