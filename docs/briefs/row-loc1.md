# Row LOC1 (Pipeline builder): three deterministic location rules and one parser fix

Approved by the oversight thread (D65, 2026-12-30). Runs after PERS1 closes (same checkout, one row at a time).

Read first: `CLAUDE.md` (Shared Mac rules), `docs/reviews/nolocation-16.md` (the evidence, with the exact raw strings and what the parser returns today), `pipeline/fields/location/parse.ts` (`parseLocations`, `parseSubLocation`), `pipeline/fields/location/markers.ts`, `pipeline/fields/places/` (`cities.tsv` is the index; do not edit it), `pipeline/snapshot/mapping.ts` (`locationsOf`, why `noLocation` holds a posting).

Task, four changes in the location parser, each with unit tests that use these literal strings (case, spacing and punctuation exactly as written):
1. **Company-HQ prefix.** `Betterment HQ - New York City` with the board's company name `Betterment`: strip a leading `<company name> HQ -` (the company name is a known fact of the board, passed in; no list of companies in code), then `New York City` resolves to New York City, US (geonameId 5128581). Without a matching company name the text is NOT stripped.
2. **Work-mode prefix.** `Hybrid in Bangalore, India`: read the leading mode phrase as the work mode (hybrid, from the text) and resolve `Bangalore, India` to Bengaluru, IN (geonameId 1277333). The work mode must travel with the posting like any other mode the rules read from the location text (follow how `Remote - UK` is handled in `markers.ts`); no new field.
3. **State-prefixed list.** `CA - San Francisco, WA - Seattle, NY - New York City`: when every comma part matches `<two-letter US state code> - <city>`, resolve each part within that state: San Francisco CA (5391959), Seattle WA (5809844), New York City NY (5128581). A part whose state code is not a US state, or whose city is not found in that state, makes the whole entry stay unresolved (no partial guess).
4. **Country list fix.** `US / Canada` must parse to two country-only locations, US and CA, never to city "US" in country CA. Rule: a `/` or ` and ` separated list whose every part is a country name or code is a list of country-only locations. Also pin: `US`, `United States`, `Canada`, `Poland` stay single country-only locations (today's behaviour, unchanged).

Must stay unchanged and be pinned by tests: `Barcelona, Geneva` stays unresolved (no country, ambiguous), `San Francisco Bay Area` stays unresolved, and country-only locations still do NOT make a posting publishable (the snapshot rule in `mapping.ts` is not touched).

Do not touch the snapshot schema, `mapping.ts` rules, the DB or `cities.tsv`. Bump the rules version the way this repo does for a classifier-visible change (look at `pipeline/classifier/version.ts`, `rules.history.json` and the existing `rules.versioning.test.ts`; follow the pattern, and say in the report what you bumped).

Done means: (a) unit tests for the four changes plus the must-stay-unchanged cases pass; (b) a read-only in-process re-run of the parser on the 16 raw strings from `docs/reviews/nolocation-16.md` (script under `private/qa/loc1/`, git-ignored; strings are in `private/shots/nl16.json` as `location_raw`/`locations_raw`) shows Betterment, HackerRank and SoFi resolved with the city ids above, the 6 `US / Canada` rows as two country-only locations, and the other 7 as before; (c) lint 0 warnings (ignore `private/`), typecheck, `npm test -- --maxWorkers=2` all pass.

Do not commit, do not push. No browser tests. Report: files changed, the version bump, the (b) table, test counts, commands run.
