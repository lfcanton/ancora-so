# LOC2a re-check: fix for M1 (country-only only when `cityIds` is empty)

Checker: Claude Sonnet 5.5 (same fresh checker as `docs/reviews/loc2a-check.md`, short re-check of that one finding). I edited no application code, committed nothing, pushed nothing. The probe is `private/qa/loc2a-check/recheck.mts` (git-ignored). I ran it twice, with the same 48 rows: once against a scratch `git worktree` at HEAD (`8ba8611`, before LOC2a) and once against the working tree. The worktree is removed.

## Result per point

**1. The fallback runs only when `cityIds` is empty: confirmed.**
`mapping.ts:345-355`: inside `places.length === 0 && earlyMode !== 'remote'`, the first statement is `if ((row.cityIds ?? []).length > 0) return held('noLocation')`; only then are `countries` read. I compared the two runs row by row (Berlin 2950159 and Springfield 4409896; modes null, hybrid, onsite, remote; city flag off, countries flag off, both on, and ids that do not resolve):

| Row | HEAD | Working tree |
|---|---|---|
| Berlin / Springfield, `city_ids` flag OFF, mode null / hybrid / onsite | held `noLocation` | held `noLocation` (same) |
| Same, `countries` flag OFF | held | held (same) |
| Same, ids unresolved (empty place map) | held | held (same) |
| Same, remote, any of the three cases above | published, `locations: []` | published, `locations: []`, `place_countries: []` (same) |
| City ids + `countries` on + city flag ON, any mode | published with its city | published with its city, `place_countries: []` |
| No ids (null or `[]`), countries `["PL"]`, mode null / hybrid / onsite | held | published, `locations: []`, `place_countries: ["PL"]` (the intended change) |
| No ids, countries `["PL"]`, countries flag off; no ids, no countries | held | held (same) |
| No ids, remote | published | published, `place_countries: []` |

The `diff` of the two outputs shows only two kinds of change: the new `place_countries` key on every published row (`[]` unless country-only), and the no-id, countries-present, non-remote rows moving from held to country-only. No city-id row changed its decision. The M1 failure (Berlin or Springfield with the city flag off publishing as `DE` or `US`) is gone.

**2. `locationsOf` and the rest: confirmed.** `git diff HEAD -U0 -- pipeline/snapshot/mapping.ts` has 8 hunks (the module comment, `countryOnly` counter, the `noLocation` doc comment, `placeCountries` in `ResolvedPosting`, the decision block, the counter increment after the apply-link check, and the two projections `toResultRow` / `toDetailBlob`). None touches `locationsOf` (lines 257-284), which is identical to HEAD. The only removed line of code is the old one-line `noLocation` check, replaced by the block above. No other behaviour changed.

**3. Held assertions in `mapping.test.ts`: held in substance, not byte-identical.**
- `expect(mapRow(cutRow({ cityIds: [1], countries: ['AQ'] }), ctx())).toEqual({ kind: 'held', reason: 'noLocation' })` is byte-identical to HEAD (only the trailing comment changed).
- The row `cutRow({ cityIds: [999_999_999], countries: ['DE'], workMode: 'onsite' })` is byte-identical to HEAD and is held again, in the new test "unresolved city ids are not rescued by countries".
- The policy test (`city_ids` / `countries` flag off) is NOT byte-identical to HEAD: the HEAD line `expect(mapRow(cutRow(), ctx({ fieldPolicy: { [key]: false } }))).toEqual({ kind: 'held', reason: 'noLocation' })` now reads `const c = ctx(...)` plus `expect(mapRow(cutRow(), c)).toEqual({ kind: 'held', reason: 'noLocation' })`, with an added `expect(c.counts.countryOnly).toBe(0)`, and the remote line moved from `.result.locations).toEqual([])` to `.result).toMatchObject({ locations: [], place_countries: [] })`. The default `cutRow()` has `cityIds: [BERLIN]`, `countries: ['DE']`, so this row exercises exactly the M1 case. The expectation is the same and the new form is stronger; I treat it as restored. Said plainly, since you asked for byte equivalence: it is not byte-equivalent.
- A new test "with city ids present, city_ids off and countries on, a non-remote row is held as noLocation" (hybrid, onsite, null) pins M1 directly; the old "published country-only" assertion is gone.

**4. Gates.** `nice -n 10 npx vitest run pipeline/snapshot lib/data --maxWorkers=2`: 17 files, **1009 tests passed**, 0 failed (two more than the first check, the new M1 tests).

## Findings

No `must`. Nothing new that is a regression of this fix.

Should (not regressions, carried from the first check, unchanged by this fix): S1 (remote-entry or hidden-mode countries published as the place), S2 (bare codes such as `IL`, `CO`, `IN`, `Georgia`), S3 (strict schemas: confirm the Vercel deployment is Ready before any Ingest run publishes the new field), S4 (`mapped.countryOnly` still increments before the strict-schema check, just after the apply-link check). Not re-verified here beyond noting S4's line moved by one statement.

Should (new, small): a row with `cityIds: []` (empty array, not null) takes the country-only path, the same as `null`. That is the right reading, and the code reads `(row.cityIds ?? []).length`, but no test pins the empty-array case. Add one assertion in the next touch of that file.

ACCEPT
