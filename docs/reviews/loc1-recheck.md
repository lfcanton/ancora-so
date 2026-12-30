# Row LOC1: Checker re-check of M1 (2026-12-30)

Checker: Claude Sonnet 5.5 (cross-family rule: the builder was Flash). Scope: the builder's fix round for M1 in `docs/reviews/loc1-check.md`, as it stands in the uncommitted `git diff`. I changed no application code. The probe scripts are `private/qa/loc1check/recheck.mts` and `spot.mts` (git-ignored). The baseline is a clean `git worktree add --detach` of `HEAD` (56258f7) in a scratch dir, with `node_modules` linked. The worktree was removed at the end (`git worktree list` shows only the main checkout).

**Verdict: ACCEPT.** M1 is fixed, nothing regressed, no new must.

## (1) `parseStatePrefixedList` returns null in every not-fully-resolved case

The code (`parse.ts`, `parseStatePrefixedList`) returns `null` on each failure path: an empty or missing part, a part that is not `XX - something`, a code that is not a US state (`SUBDIVISION_BY_CODE ... country === 'US'` finds nothing), and a city that `placeCity` cannot place in that state (`cityId === null`). The blank `[unresolvedLocation(...)]` returns are gone. `parseLocations` then uses `?? parseCountryList(sub)` and, when both are null, runs `parseSubLocation` (the old path).

I ran each string through `classifyFields` (title "Product Designer", no workplace) and `parseLocations`, in the clean `HEAD` worktree and in the working tree, and compared the full JSON (all fields, plus every parsed location).

**M1 table, 6 of 6 identical to `HEAD`:** `ON - Toronto` (Toronto #6167865, CA), `US - Remote` (remote, US, remote.countries US), `UK - Remote` (remote, GB), `DE - Remote` (remote, DE), `DE - Berlin` (DE), `US - New York` (US).

**My 18 further `XX - something` strings, 18 of 18 identical to `HEAD`:** `FR - Paris`, `NL - Amsterdam`, `BC - Vancouver`, `CA - Remote`, `NY - Remote`, `GB - London`, `AU - Sydney`, `CA - San Francisco, ON - Toronto`, `CA - San Francisco, Seattle`, `ES - Madrid, FR - Paris`, `WA - Seattle, DE - Berlin`, `TX - Austin, CA - Zzyzxville`, `IN - Mumbai`, `CA - Paris`, `US - Remote, CA - Remote`, `QC - Montreal, ON - Toronto`, `MX - Remote, CA - San Francisco`, `IL - Chicago, ` (trailing comma). That is 15 asked, plus 3 extra.

The only strings in my set that differ from `HEAD` are the ones the row intends to resolve, and each resolves to the exact right city: `CA - San Francisco` (#5391959, US), `WA - Seattle, NY - New York City` (#5809844 and #5128581, which `HEAD` read as Seattle only), the three-part SoFi list, `US / Canada` (US and CA, `HEAD` gave CA only) and `Hybrid in Berlin` (#2950159, DE, hybrid).

## (2) SoFi and the other rules

- `CA - San Francisco, WA - Seattle, NY - New York City` gives San Francisco #5391959, Seattle #5809844, New York City #5128581, all US.
- `Betterment HQ - New York City` with company `Betterment` gives New York City #5128581, US. Without a matching company it stays as before (the `location.test.ts` block covers it, and the test passes).
- `Hybrid in Bangalore, India` gives Bangalore #1277333, IN, hybrid.
- `US / Canada` gives country-only US and CA. `UK / Ireland` gives GB and IE.
- `Hybrid in Cooking Bay` (hybrid, no id, nothing invented) and `Barcelona, Geneva` (city `Barcelona`, no id) are unchanged.
- In the `parse.ts` diff, only `parseStatePrefixedList` shows the null-return logic. The HQ strip, the country list and the `parseLocations` wiring read the same as in the first check. The builder also pinned the M1 table in a new unit test ("entries that look state-prefixed but do not fully resolve keep the HEAD parser output"), which compares `parseLocations` and `classifyFields` output for exactly those six strings.

## (3) `rules.history.json`

`git diff` against `HEAD` shows one change: a trailing comma on the `fields-1` line and one new `fields-2` line (`previous` set to the `fields-1` digest `d4f8c89d...eb4aee1`). The `fields-1` entry is the same as in `HEAD` (version, digest, previous). `version.ts` only moves `'fields-1'` to `'fields-2'`. The `rules.versioning` test passes (it runs inside `pipeline/fields`, see check 4). I did not recompute the digest by hand; the test is the gate for that.

## (4) Tests

`nice -n 10 npx vitest run pipeline/fields --maxWorkers=2`: **17 files, 1870 tests, all passed.**

## Findings

None new. S1 to S4 from `loc1-check.md` are unchanged and stay in the backlog. The earlier note about the `fields-2` sequence risk (new or edited postings are hidden until the sweep and activation are done) also stands and is not a defect of this diff.

**ACCEPT**
