# Row LOC2b: independent check (Checker, Sonnet 5.5, for a Flash build)

Scope: the uncommitted `git diff` on branch `loc1` (LOC2a is committed). Spec: `docs/briefs/row-loc2b.md` and the amendment "Country-only places (LOC2; J207 O2 ...)" at the end of `docs/contracts.md`. No application code edited, nothing committed or pushed, no real database.

## Gates I ran

| Gate | Result |
|---|---|
| `nice -n 10 npx vitest run lib components pipeline/snapshot --maxWorkers=2` | 95 files passed, 2072 tests passed, 1 skipped (2073) |
| `npm run typecheck` | clean |
| `npm run check:stories` | "All 50 component file(s) have a sibling story." |
| Playwright (rows, facts-body, peek, companies, roles-list, roles-page, job-page; chromium, 1 worker, through `scripts/with-browser-slot.sh`) | 118 passed, 0 failed, 0 flaky (5.2 min; the wrapper waited about 25 min for the load guard). No existing spec exercises a country-only role (S2), so this proves no regression only |

## Verdict summary

No must. The display, the filters, the facets and the catalog are consistent and nothing can read as remote, as a city or as a wrong country. Three shoulds (display order of the country list, an unsorted fixture that the tests lock in, the missing integration journey) and two nits.

## Findings

### Must

None.

### Should

**S1. `placeCountriesText` keeps input order; its sibling `remoteCountriesText` sorts. The tests and stories lock in an order no valid snapshot can produce.** `lib/place.ts:118-130` versus `lib/place.ts:101-114`.
- Scenario: a posting in the US and Canada is published with `place_countries: ["CA","US"]` (the schema at `lib/data/schema.ts:140-150` rejects any other order). Every surface reads "Canada, United States". The tests assert the opposite string: `lib/place.test.ts` ("United States, Canada" from `['US','CA']`), `components/product/FactsBody/FactsBody.test.tsx` (`COUNTRY_ONLY_MULTI_JOB` has `placeCountries: ['US','CA']`, `components/product/FactsBody/fixtures.ts`, expects "United States, Canada"), `lib/companies/toCoverage.test.ts` ("United States, Canada · Senior"). In the same suite the row test uses `['CA','US']` and expects "Canada, United States", and `lib/job-page/toJobFacts.test.tsx` expects "Canada, United States". So the same posting reads differently in the peek story and the row story, and the story shows a string production never renders.
- Order in production is deterministic and identical on list, peek, facts, similar roles and company panel, because all five go through `placeText` and the snapshot field is sorted ascending by ISO code. It is not alphabetical by name, and the "+N" cut keeps the first three codes by ISO code ("Germany, Spain, France +1"), exactly as `remote_countries` does today. That is acceptable, not false.
- Fix (builder or Lead, one line each): sort `codes` like `remoteCountriesText` does (or say in the contract that the helper keeps snapshot order), change the unsorted fixture and test inputs to `['CA','US']`, and change the contract example "United States, Canada" to "Canada, United States". Should, not must: nothing on screen is false, only the example string in the contract and the story differ from what ships.

**S2. No browser journey for a country-only role.** The builder is right that `lib/data/fixture.ts` (only `JB_FIXTURE_NOW`) and the published `lib/data/fixtures/sample.ts` cannot serve one without changing counts. It is not impossible, though: the `live` Playwright project (`e2e/live-source.spec.ts`, `e2e/live-fixture-server.ts`) packs a publication with the real packer (`buildFixtureLivePublication` in `tests/__tests__/liveSnapshot.ts:148`, which takes `source.results`/`details`) and serves it to a production build with `SNAPSHOT_SOURCE=live`; an optional `extraRows` hook there would let a spec assert the row text, the peek, the facts line, the country facet and the region filter end to end. Unit and component coverage is enough to accept this row: the place helper, JobRow, FactsBody, `toJobFacts`, `toCoverage`, `getResults` (country filter, region filter, facet counts once per card, city facet untouched) and `catalogForPublished` are each tested with country-only input, and the schema path is covered by LOC2a. What no test proves is the wiring from a parsed snapshot through `lib/roles-page/load.ts` and the page to the DOM. Should: a follow-up row (a "LOC2c" e2e through the live project), not a blocker. A must would only apply if LOC2b were the last row before a public cut with country-only postings enabled; the policy flag is off by default (LOC2a).

**S3. The unmapped-country case is only tested at the snapshot level.** `pipeline/snapshot/blobs.test.ts` covers `AQ` (option region `all`, no specific region count). `lib/data/query.test.ts` has no role whose country is in no bucket, so "the web region filter does not match it and 'all regions' includes it" is read from `matchesRegion` (`lib/data/query.ts:222-248`) and not asserted. By reading it is right: `regionFromCountry('AQ')` is `'all'`, which never equals a named region, and `region === 'all'` returns true first. Add one `getResults` case with `place_countries: ['AQ']`.

### Nit

**N1.** `jobMetaDescription` (`lib/job-page/seo.ts:27-33`) names cities only, so a country-only job's meta description has no place at all (it reads "Product Designer at X. Level: Mid ..."). Nothing is false and remote roles behave the same. Optional: say "in Poland" using the same helper later.

**N2.** `FactsBody.tsx:136-141` computes `hasRemoteCountries` only from `remoteCountries`; fine for LOC2 because `remoteFromInPlace` requires `workMode === 'remote'`, which a country-only role never has.

## Answers to the asked points

**(1) Principle 1, every surface that shows a place.** Searched `remote_countries|remoteCountries|place_countries|placeCountries` and every `placeText(` caller in `app`, `lib`, `components`, `pipeline`. Place text is built in exactly one function, `lib/place.ts:placeText`, called from five places, and all five now pass `placeCountries`: `components/product/JobRow/JobRow.tsx:176` (results list), `components/product/FactsBody/FactsBody.tsx:48` (the facts page and the peek, same component), `lib/job-page/toJobFacts.ts:98` (similar roles), `lib/companies/toCoverage.ts:299` (company panel roles; `app/companies/load.ts:75` feeds it), and the Peek story at `components/product/Peek/Peek.stories.tsx:87`. `lib/roles-page/load.ts:51` and `view.ts:45` carry the field into the row. Nothing missed: the `/companies` coverage list has no place text of its own (only `country` of the company HQ), `/api/roles` uses the roles-page mapper, the sitemap, `/out` and the alert card (`lib/ask/index.ts` `searchPhrase`, built from filter state, whose country options come from the catalog that now includes country-only countries) show no posting place, and `q` search matches title and company only (`query.ts:matchesTextWithNeedle`), so there is no place text matching to extend. Can a country-only role read as remote? No: `placeText` returns the remote branch only for `workMode === 'remote'`, which the schema forbids together with `place_countries`; no "Remote ·" prefix is produced (tests assert it); `remoteFromValue` returns null for non-remote rows so the "remote from" facet never counts it; `modeValue` is `none` for a null mode. As a city? `hasCities` is false, cities win over countries in `placeText` and the work-mode second line never says "Remote · from". Wrong country name? `countryDisplayName` is the same function used for remote countries; an unknown code falls back to the code, as today. Order: see S1 (deterministic and equal on all surfaces in production).

**(2) Work-mode text.** Row: "Work mode not stated" with the tertiary style (existing `remoteLine` branch for a null mode, unchanged); facts: the "Work mode" item reads "Not stated" (`FactsBody.test.tsx` asserts it). A country-only role with `onsite` or `hybrid` reads "On-site" or "Hybrid". Consistent with the existing null-work-mode copy; no "Remote from" item appears.

**(3) Filters and facets.** `lib/data/query.ts`: the country filter (`:343-349`), the country facet index (`:667-671`, a `Set` of card ids so a card counts once even with two members or with two matching places) and `catalogForRows` (`:147-152`) all include `place_countries`. Region: `matchesRegion` (`:226-236`) matches a country-only row through `regionFromCountry` of each country (US+CA → North America; DE+PL → Europe; one card that spans two regions counts once in each, which is the same rule locations have), a country with no bucket matches no named region and is included under "all", and the region facet counts use the same function (`:711-715`). A city role and a country-only role in the same country: tested (`c-city` Berlin and `c-two-members` DE+PL: DE facet 2, cities facet only Berlin, city filter returns only the city role). The region table is `lib/region.ts` (`regionFromCountry`), already shared by the pipeline; the builder replaced the fixture's private three-line `regionForCountry` with it (`lib/data/fixture.ts`). That change is behaviour-neutral for the sample rows: every sample country (AT CH DE DK ES FI FR GB IE IT NL NO PT SE US NZ BE) maps to the same region under both functions.

**(4) `pipeline/snapshot/blobs.ts` catalog.** The one-line change adds `place_countries` to the country option set, labels and regions unchanged (`countryName`, `regionFromCountry`). The web's `catalogForRows` and the fixture catalog now use the same rule (locations, remote countries, place countries), so the snapshot's catalog and the web's restriction agree; the new tests check label, region, counts, the `AQ` case and schema validity of the built blob.

**(5) AC-K28, tokens, stories, sample rows.** `components/` diff is props, a text helper call, fixtures, stories and tests only; no class, token or layout change. Stories added for the changed components: `JobRow.stories.tsx` `CountryOnlyPlaces`, `FactsBody.stories.tsx` `CountryOnly` and `CountryOnlyMultiple`, `Peek.stories.tsx` `CountryOnly` (the Peek demo passes the new field). `lib/data/fixtures/sample.ts` is unmodified (`git status`), and the fixture builder sets `place_countries: []` for every sample row.

**(6) Missing e2e.** See S2: should, not must.

**(7) Tests.** See the table at the top.

## Final line

ACCEPT
