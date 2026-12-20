You are the Builder for Job Board. Repo: .. Work only inside this repo. This is component row 12: AlertCard (the CTA card of the Roles page, AC-K17) in `components/product/AlertCard/` (component, story, test, index). It composes primitives (Surface card, Icon, Button, Line); never re-implement a primitive. It is a short review row (J66).

Read first:
- CLAUDE.md;
- docs/design-system.md: §0.3, §1, §4, §5 AC-K17 (read it whole: copy, per-search state, R2, R21), AC-K27 (only: the compact "Email me these roles" is the StickyBar's slot, not built here), §6 "A UI row is done only when";
- docs/decisions.md J58 (the CTA card is one component, shared with Companies' Suggest card), J33;
- docs/spec.md AC-M3 (the R1 alert button counts interest and collects no email) and §5;
- lib/ask/index.ts `searchPhrase` and `searchKey` (the "search in words" and the canonical key; pure, do not edit), docs/backlog.md 58 (take every label from `AskContext`: if `searchPhrase` still uses `Intl.DisplayNames` or a hard-coded role copy for labels, report it, fix it only in the AlertCard layer, do not edit lib/ask);
- prototypes/a.html `.alert` card (search for `alert` and `.alert.done`) and prototypes/components.css for the look.

Build:
1. **AlertCard** (controlled): props `filters` (FilterState), `query`, `context` (AskContext), `onNotify(key: string)` (called once per press with `searchKey(filters, query)`), `doneKey?: string | null` (the key of the search already noted), `status?: 'idle' | 'sending' | 'error'`, `variant: 'roles' | 'cta'` (cta = the Companies "Missing a company?" shape: icon, title, sentence, SM primary action with `actionLabel`, `onAction`; same hairline card).
2. **Roles variant (AC-K17):** shows only once the visitor has chosen a filter or typed a query (otherwise renders nothing, no empty box). A hairline card (Surface card, radius 12) with an icon, a 14 px title "Get new roles like these by email", then the search in words (`searchPhrase`, covering every active filter and the query), then "Only new matches, each rechecked at the source before it's sent. Coming soon." and an **SM** button "Email me these roles"; primary only when no other primary is on screen: prop `primary?: boolean` (default true) to step it down to secondary.
3. **After the press:** "Thanks, noted…" for **that exact search only**, keyed by the canonical key: when `doneKey === searchKey(...)` the card shows the thanks state; a changed search shows the card fresh. Focus moves to the thanks line (a status region mounted before its text). If the beacon fails (`status: 'error'`) the card says nothing new and the button stays available for one retry (R21): the Builder only exposes `status`; no network code.
4. Stories (one per state): fresh, with a long search phrase (wraps, never overflows), done, done then search changed (fresh again), error, sending, secondary step-down, cta variant (Companies copy), hidden (no filters), dark, 390 width. e2e (`e2e/alert-card.spec.ts`) at 1280 and 390: geometry per §1 (card radius 12, hairline adds no pixel, SM button height, inset-card 16 spacing), long phrase wraps with no horizontal overflow, thanks state takes focus, state keyed by search (changing a filter returns to fresh), axe 0 serious/critical.

Rules:
- Tokens only (lint must pass); spacing uses the named roles; hairlines are shadows that add no pixel; focus ring only on `focus-visible`, using components/primitives/focusRing.ts.
- Every component has a sibling story. Tests assert behaviour (names, roles, keyboard, state), not class strings. Geometry goes in e2e.
- Do not touch docs/, prototypes/, lib/ask or lib/filters. Do not commit. Do not read outside the repo. Do not run `npm run e2e` or `build-storybook` while another thread may be running them (shared storybook-static and ports 3100/6007): if one is running, wait.

Done means, with the real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; measured values from the e2e logs; the AC-K28 audit (each new height, radius, selected look and why it fits §1); the list of files changed; any API change.
