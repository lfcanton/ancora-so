# Row QA-SWEEP-1 (QA agent, read-only on code)

Goal: find visual, detail and state bugs in the running app on the fixture, the way a person using it for ten minutes would. You do NOT fix anything and you do NOT edit any file except the two outputs below.

Outputs: `docs/reviews/qa-sweep-1.md` and screenshots in `private/qa/sweep-1/` (git-ignored, create it). Never commit.

Read first: `CLAUDE.md` (Shared Mac rules: ONE browser, one slot via `scripts/with-browser-slot.sh`, Playwright workers 1, `nice -n 10`, no fan-out, no other parallel work), `docs/design-system.md` (components, AC-K rules), `docs/spec.md` (journeys). Look at the founder's findings as examples of the bug type wanted: `private/qa/founder-2026-12-29/` (1 sidebar collapse breaks layout and results overlap the header; 2 "Hide filters" tooltip stays after click; 3 cannot switch to light mode; 4 header logo slightly too big; 5 double-click on a result title breaks the view and a reload opens a strange state; 6 detail panel "checked 58 min ago" with the bar under it looks odd; 7 Companies top (search + "Missing a company?") overlaps or is cut). Do not re-report these 7 unless you find a different symptom of the same cause; do look for their siblings.

Run the app locally on the fixture (no `SNAPSHOT_SOURCE`, no database): `npm run build` then `npm run start`, or `npm run dev`, whichever the repo's `package.json` and `playwright.config.ts` use for e2e. Stop only the server you started (by its PID).

Walk the whole flow, in this order, at widths **1440, 1024 and 390**, in **dark and light** (`emulateMedia colorScheme`, and `data-theme` if the app supports it), also with the **keyboard only** (Tab order, visible focus, Esc, Enter, J/K in the detail):
home and search; every filter (each group, "More filters", chips, Reset, salary toggle); collapse and expand the filter rail (repeat several times, with the mouse and the keyboard, with a detail open); open a posting (click, double-click, middle click, J/K navigation, close, Back and Forward, reload on the detail URL, open the URL cold); Companies (search, the "Missing a company?" block, a company panel); About; Privacy; report-as-closed (open, submit, cancel, error state); empty and error states; long titles and many chips; text zoom 200%; reduced motion.

For each bug write: id (QA1-n), title, severity P0 (blocks use) to P3 (polish), steps, expected, actual, viewport and scheme, screenshot path, likely area (component or file, if obvious). Group by screen. End with a short list "checked and fine" so the Lead knows the coverage, and "not covered and why".

Pacing (Shared Mac): check `date` before each browser run. If it is between 00:40 and 01:30 COT, pause until 01:30 and say so in the report. Keep the run short: stop at about 60 minutes of work and report what is covered.
