# Patterns to borrow from the sister product (D12)

The sister product is a desktop app people use all day. Job Board is a public website: many visitors arrive from a search engine or on a phone and see only one page. So these patterns are **translated**, not copied. Screenshots are in `~/Code/job-board-refs/sister/` (read-only, never copied into the repo): `list-peek-light.png` and `list-peek-dark.png` show a list with a right-side peek open.

## 1. Right-side peek for a posting: yes, the most valuable one

Clicking a row opens the posting's details in a panel on the right, and the list stays in place. People can scan 20 postings without opening 20 tabs.

- The peek has its **own URL** (for example `/roles/<id>` while the list's filters stay in the query string). It can be shared, and the browser's back button closes it.
- On a **direct visit** (search engine, shared link) the same URL renders as a **full page**: the SEO pages need that.
- **Under about 900 px** it is a full page, not a panel.
- Inside the peek, up and down controls (or the J and K keys) move to the previous or next posting in the list, with a position line like "3 of 27". Esc closes it. Focus moves into the panel when it opens and goes back to the row when it closes.
- The peek holds the extracted facts, the freshness line and one primary action, "Open posting". The table row stays compact.

## 2. Collapsible filter rail: yes, on desktop

The filter rail can collapse, which gives the table its full width. The **toggle stays in exactly the same place** whether the rail is open or collapsed, so the hand never has to search for it. We have no screenshot of this; the description is the reference. When collapsed, the active filters stay visible as chips above the table. The state is remembered on the device only if decision J14 allows it; otherwise the rail starts open.

On mobile, filters live in a bottom sheet (`docs/research.md` §5.1). There is no rail.

## 3. Back and forward: through the browser, never as buttons

A website already has back and forward: the browser's. In-app arrows would duplicate them and confuse people. The rule that makes the browser's back work: **every filter, sort and open peek is in the URL**. Changing a filter replaces the history entry, and opening a peek pushes one. So "back" closes the peek first, then leaves the site, and it never undoes filters one click at a time.

## 4. Panels and surfaces: yes, as visual language

Use one quiet shell colour, a raised content panel with a hairline border (as in the current prototype A), and shadows only for things that float (the peek on narrow widths, menus, the alert dialog). This is already in `sister-brand.md` under "Shape and density".

## Not borrowed

App chrome that only makes sense in an all-day tool: chat panels, a command palette, a workspace switcher and in-app history arrows.
