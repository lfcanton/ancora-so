# Row Q2b probe: J/K key repeat and Peek prev/next double click

Builder: DeepSeek V4.1 Flash. Scope: `docs/briefs/row-q2b.md` step 1 only (evidence `docs/reviews/q2-check.md` S1/S2, `docs/backlog.md` 291, `docs/reviews/qa-repro-1.md` F5). No application code changed.

## Result: NOT REPRODUCED

None of the four cases blanked the viewport or left the Peek on a posting different from the URL. No application code was changed, so the guard, S2/S3/S4 and the conditional tests were not touched.

## Environment and commands

- Production build from HEAD `b8dec04` with fixture data (`SNAPSHOT_SOURCE` unset): `npm run build` (BUILD_ID `EYqg3pA37Tj7w-GUahHzI`), then `env -u SNAPSHOT_SOURCE npx next start -p 3150`. Server PID 20946, stopped by PID after the probe; port 3150 free.
- Probe script `private/qa/q2b/probe.mjs`, run through `scripts/with-browser-slot.sh`, Chromium, viewport 1440x900, page `/` with 30 fixture rows. A Peek was opened on row 1 (or row 2 for the `k`/previous cases so "Previous" is enabled) by a real pointer click in 12 steps, then settled for 600 ms. Pointer events were real `page.mouse` down/up; key repeats were real `page.keyboard.down` calls with no key up between (five `keydown` events, the first `repeat:false`, four `repeat:true`, 30 ms apart) followed by one key up. Double clicks were two real pointer clicks 80 ms apart. History `pushState`/`replaceState` calls and `keydown` events were traced in the page.
- Run twice: headless (`private/qa/q2b/probe-headless.out`, `probe-result-headless.json`) and headed (`private/qa/q2b/probe-headed.out`, `probe-result-headed.json`). Both gave the same numbers below. No console errors or page errors in any case.

## Numbers (headless; headed identical)

| Case | Before | After 3 s |
|---|---|---|
| (a) hold `j`, 5 keydowns 30 ms apart, Peek open on row 1 | `/jobs/p4-staff-product-designer-design-systems`, history 3, rows 30, Peek "Staff Product Designer, Design Systems" 1 of 30, body text 6077 | `/jobs/p1-senior-product-designer`, history 3, rows 30, Peek "Senior Product Designer" 6 of 30, body text 6063, `main` present, no job page |
| (b) double click "Next role" 80 ms apart, Peek open on row 1 | same as (a) | `/jobs/p28-product-designer-data-viz`, history 3, rows 30, Peek "Product Designer (Data Viz)" 3 of 30, body text 6027, `main` present, no job page |
| (c1) hold `k`, 5 keydowns 30 ms apart, Peek open on row 2 | `/jobs/p15-product-designer-maps`, history 3, rows 30, Peek "Product Designer, Maps" 2 of 30, body text 5967 | `/jobs/p4-staff-product-designer-design-systems`, history 3, rows 30, Peek "Staff Product Designer, Design Systems" 1 of 30, body text 6077 |
| (c2) double click "Previous role" 80 ms apart, Peek open on row 2 | same as (c1) | same as (c1) |

URL, Peek title, position and row count agree in every case. History length stayed 3 (replaces do not add entries).

## Trace and interpretation

- (a) The five `keydown` events at t=2436/2470/2502/2536/2571 (ms) produced five `replaceState` calls at t=2452/2482/2515/2548/2587, each to the next distinct posting (`p15`, `p28`, `p13`, `p2`, `p1`). The router had already advanced the Peek position between 30 ms repeats, so no duplicate same-target `replace` was issued.
- (b) Two `replace` calls at t=3095 (`p15`) and t=3228 (`p28`), both distinct; the second click advanced one row from the already-committed first transition.
- (c) `k` from row 2 issues one replace to `p4`; later repeats are no-ops at row 1 (index 0). Double click "Previous role" likewise issues one replace to `p4`.

S1 hypothesised that `index` in `PeekRouteClient` changes only after the transition commits, so repeats would call `router.replace` with the same pending href. On this build at the brief's cadence, each 30 ms keydown and each 80 ms click already observed the new index and issued a distinct target, so the duplicate-pending-target race was not reached. This does not prove the race is unreachable at faster repeats or under added latency; those were not part of the brief and were not probed.
