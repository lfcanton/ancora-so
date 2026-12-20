You are the Builder for Job Board. Repo: .. Work only inside this repo. Small lib row (backlog 57, 7R-2): the rail and the Ask parser must share one `addCountry`. Pure logic plus wiring; no new components, no new visuals.

Read first:
- CLAUDE.md;
- docs/backlog.md item 57;
- docs/design-system.md §5 AC-K22 rule 4 ("a second country from another region sets the region to Worldwide and never overwrites the first") and AC-K8/R13 (changing the region drops countries outside it);
- lib/filters/index.ts: `setRegion` (~line 254), `setCountries` (~278), `toggleCountry` (~294); lib/ask/index.ts `addCountry` (~line 333, used at ~464 and ~486); components/product/FilterRail/FilterRail.tsx (~line 263, `setCountries(value, next, countryRegions)` in the Country menu `onChange`) and components/product/FilterSheet if it has the same call;
- prototypes/a.html ~line 179 (the reference behaviour; read-only).

The divergence: the parser's `addCountry` follows the prototype: the first country added when none is selected sets the region to that country's own region (then adds it); a second country from another region sets Worldwide. The rail's `setCountries` gives Worldwide for the first country picked from another region than the current default region (e.g. default Europe, pick Canada → Worldwide, where the prototype gives North America).

Do:
1. Move the parser's `addCountry(state, countryCode, regionOfCountry, countryRegions)` into `lib/filters` as an exported, documented pure function with the prototype/AC-K22 semantics: (a) no countries selected yet and the country's region differs from the current region → region becomes the country's region (via `setRegion`, which drops nothing since there are no countries), then add; (b) countries already selected and the new one is outside the current region → region `all`, keep every country; (c) otherwise just add. It takes the region of the country from `countryRegions[code]` (and an optional explicit region override if the parser needs it: keep the parser's current call sites working).
2. `lib/ask` imports and uses it (delete its private copy); behaviour of the parser must not change (all existing lib/ask tests stay green unchanged).
3. The rail (and sheet, if it has the same path): when the Country menu change ADDS a country, route it through the same function; removals keep `setCountries`. `toggleCountry` adds through the same function too. Document in a comment that removing the country that caused Worldwide does not restore the region (backlog 57(b), the Lead decided: not restored; the region chip stays editable).
4. Tests: unit tests in `lib/filters` for the three cases (a, b, c), toggle add/remove, no regression for unknown `countryRegions`; update the rail/sheet unit tests that asserted the old Worldwide-on-first-pick (7R-2) to the new behaviour; one rail test through the real Country menu: default Europe + pick a non-Europe country → region becomes that country's region and the chip row shows it.

Rules: do not touch docs/ or prototypes/. Do not commit. Do not read outside the repo. This row changes behaviour of the rail, so run the whole suite: you may run `npm run e2e` and `build-storybook` (nothing else is running them).

Done means, with the real output pasted: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:stories`, `npm run build-storybook`, `npm run e2e` all pass; the list of files changed; the exported API of the new function.
