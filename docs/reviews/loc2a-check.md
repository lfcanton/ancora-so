# LOC2a check: `place_countries` in the snapshot data (J207 O2)

Checker: Claude Sonnet 5.5 (fresh pass; the builder was Flash). Scope: the uncommitted diff on `loc1` (8 files) against `docs/briefs/row-loc2a.md` and the amendment "Country-only places (LOC2; J207 O2 ...)" in `docs/contracts.md`. I edited no application code, committed nothing, pushed nothing, touched no real database. My probe scripts are in `private/qa/loc2a-check/` (git-ignored).

## Gates I ran

| Gate | Result |
|---|---|
| `nice -n 10 npx vitest run lib/data pipeline/snapshot --maxWorkers=2` | 17 files, **1007 tests passed**, 0 failed (the `*.db.test.ts` files are not in this config) |
| `npm run test:db -- pipeline/snapshot/build.db.test.ts` (local Postgres; the script started PID 85704 and stopped it itself) | **40 tests passed** in 1 file |
| `npx tsc --noEmit` | exit 0 |
| `private/qa/loc2a/check.ts` (builder's 16-row table) | 14 of 16 publish (11 country-only + 3 LOC1 rescues); Discord 10254 and Proton 1562 stay held. Matches the brief. |

## Verdict in one line

The mechanism is sound and the schema work is correct, but one reading choice (policy off for `city_ids` with `countries` on) publishes a country the posting's own text did not necessarily name, and the builder pinned it with a new test. One `must`, fixable in two lines. Everything else is `should`.

## Findings

### MUST

**M1. `city_ids` off (or any reason the city is dropped while `cityIds` is non-empty) now publishes a country that was derived from the city, not named in the text.**
`pipeline/snapshot/mapping.ts:345-355` (the `countriesOk = (row.cityIds ?? []).length > 0 ? resolved.countriesOk : publishable(...)` branch) and `pipeline/snapshot/mapping.test.ts:292-299` (new assertion that pins it).
The contract's last sentence is an acceptance criterion: "a country is published only when the posting's own location text named it." In `countries` (`pipeline/fields/classify.ts:51-57`) the code of a location comes from either a trailing country in the text or, when the text has no country, from the place index (`parse.ts` `countryCode = placed.country`). I ran it: `locationRaw "Berlin"` gives `countries ["DE"]`, `cityIds [2950159]`; with `field_policy.city_ids = false` and `countries` on, the posting publishes as `place_countries ["DE"]` (probe2: Berlin, Paris, Springfield all do; "Springfield" gives US from the index, text names no country). Failure scenario: the founder switches `city_ids` off (the C6 kill switch exists precisely to hide cities), and the next build publishes every city-only posting as a country: "Germany", "United States", with the city hidden but its inferred country shown. Before this row they were held. That also answers question 2(a): `countries` off or low confidence correctly holds; `city_ids` off leaks a place the policy meant to hide, and the country was never stated.
Fix: the country-only fallback applies only when `(row.cityIds ?? []).length === 0` (then every country in `countries` was read from text, because a country coming from the index always comes with a city id). With `cityIds` non-empty and no publishable city, hold as `noLocation` (the old behaviour). Restore the `city_ids: false` assertion in the policy test to "held", and change the `cityIds: [999_999_999], countries: ['DE']` case in the LOC2a table (mapping.test.ts, `cases`) to held. None of the 16 real rows has a `cityId`, so the 14-of-16 result does not change.

### SHOULD

**S1. A country that came from a remote entry, or a hidden work mode, publishes as the posting's place.**
`mapping.ts:345-355`, with `classify.ts:51-57` collecting `countries` from every location entry, remote ones included. Probes:
- `["Poland", "Remote - Canada"]`, mode not detected: publishes `place_countries ["CA","PL"]`, mode "Not stated".
- `["Poland", "Remote - Germany"]` with workplace hybrid: publishes `["DE","PL"]`, hybrid. The text says remote in Germany; the card says the role is in Germany, hybrid.
- `"Remote in Canada"` or `"Remote - Germany"` with the `work_mode` flag off (or confidence under 0.8): previously held, now `place_countries ["CA"]`, mode null.
Each country was named in the text, so this is not a guess, but a country that meant "remote-eligible" is shown as "where the job is". The amendment's text ("published mode not `remote`") allows it literally, so I do not block. Options: accept and record it; or hold when the row also carries `remote_regions` or `remote_countries` and the work mode is not published (catches the mode-hidden case, not the hybrid one, because `classify.ts:62` empties remote fields for hybrid/onsite). Needs a founder-level call only if you want the stricter rule; otherwise note it in the contract.

**S2. Bare two-letter or ambiguous country words become a visible place.**
Probes: location text `IL`, `CO`, `IN`, `DE`, `CA` read as Israel, Colombia, India, Germany, Canada; `Georgia` reads as the country GE (a US ATS most likely means the state). The closed table in `pipeline/fields/location/countries.ts` has always read capital codes as countries; it was harmless while those rows were held. Now a posting whose whole location is "IL" would publish as Israel. Rare in real data (the 16 held rows have none), so `should`: add to `docs/backlog.md` a parser row (bare state-or-country codes and `Georgia` stay unresolved unless an unambiguous marker is present).

**S3. Operational exposure of the new field: this is the real risk of the row. State it, do not ignore it.**
Every row and detail blob now carries `place_countries` (`mapping.ts:482,507`), including `[]` for every ordinary posting, and the schemas are `z.strictObject` (`schema.ts:210/266/383`). A web build that does not know the field rejects the WHOLE generation (`Unrecognized key: "place_countries"`), not only the country-only postings. The publisher runs in GitHub Actions (`.github/workflows/ingest.yml`, job `publish`) on the checkout of the pushed commit, and Vercel builds the web from the same push. Real exposure, then:
1. Push, then an Ingest run (the plan B dispatch, or a manual one) that publishes while Vercel is still building: the previous web deployment serves a pointer to a generation it cannot parse. The window is the Vercel build time (minutes). What the web shows on a failed parse (last good data or an error page) I did not verify.
2. Later, an instant rollback in Vercel to an older deployment while the pointer is on a new generation: same failure until the next publish with old code.
Recommendation: after the push, confirm the Vercel deployment is Ready before any Ingest runs (pause the plan B dispatch around the push). Old snapshots are safe in the other direction: a blob without the field parses to `[]` (`placeCountriesSchema ... .default([])`; I ran old row/detail shapes, with and without locations, remote and not: all parse, output `[]`).
Related, inferred and not measured: because every blob's bytes change (`"place_countries":[]` is added), the first build after the push probably rewrites all detail blobs (content-addressed, `build.ts:204-212`) instead of reusing them; the publish has a Blob-quota exit code (4), so expect one large write round. Also, until LOC2b ships, the web has no place text for a role without a city that is not remote (`lib/place.ts` `placeText` returns null; no "Remote" is shown, nothing false) and the country filter does not match `place_countries`: the 11 country-only rows would show with no place and be missing from country and region filters. Degraded, not false. Ship LOC2b right after, or hold the publish between them.

**S4. `mapped.countryOnly` counts before the schema check.**
`mapping.ts:359` increments inside `resolveRow`, before `mapRow` runs the strict schemas (`mapping.ts:540-548`). A country-only posting that then fails its schema is counted both in `mapped.countryOnly` and in `heldOut.schema`; the doc comment says "published". The same pattern already exists for `applyFallbackToUrl`, so I do not block. Cheap fix: count in `mapRow` after a successful parse (`result.data.place_countries.length > 0`). The meaning of `noLocation` itself is correct: "no city, no publishable alpha-2 country and not remote" matches the amendment and the new doc comment (`mapping.ts:101-104`).

### NIT

**N1.** `placeCountries` is validated only with `/^[A-Z]{2}$/` (`mapping.ts:353`, `schema.ts` regex), the same as `remote_countries`: `ZZ` and `XX` pass the schema. The input comes from the closed country table, so it cannot happen today. Not a blocker.

## Question 1: principle 1, nothing false

- Can a country-only posting get a wrong or unstated country? Yes in one place (M1). In the others the country is named in the text: "US / Canada" now gives `["CA","US"]` (LOC1 fix), `Atlantis, France` gives `["FR"]`, `Hybrid - Poland` gives `["PL"]`. Remote-entry countries are S1; ambiguous codes are S2.
- Does something that should stay held now publish? Held correctly (probed): `EMEA`, `Europe`, `Americas`, `Worldwide`, `Europe and Canada`, `USA or Canada`, `Multiple Locations`, `Zzland`, plain `Remote` with the mode flag off, `Remote - EMEA` with the mode flag off, and a `countries` field that is off, below 0.8 or without confidence. Company-default countries do not exist in this path (`countries` is read from the location text only). The three exceptions are M1, S1 and S2 above.

## Question 2: the builder's reading choices

- (a) Policy flags: `countries` off or low confidence holds (correct). `city_ids` off publishes country-only: not acceptable, see M1. The builder explained its choice in the test title; the contract sentence rules it out.
- (b) `mapped.countryOnly` and `noLocation`: meaning is right; the counter is slightly early (S4). The report type has `countryOnly` required and `build.ts:355` always sets it; no other consumer of `BuildReport.mapped` exists outside tests.
- (c) `.default([])` input-optional, output-required: every reader path uses the same schemas, so old snapshots parse (`lib/data` readers, `pipeline/publish/readGeneration.ts:39/47`, `pipeline/snapshot/testing/source.ts`, `lib/data/fixture.ts:461/532`, which `parse` explicit objects and get `[]`). `tsc` passes with the fixture sample unchanged. A new snapshot through an unaware (older) web build is rejected by `strictObject`: S3.

## Question 3: adversarial schema inputs (result row and detail blob alike; probe3)

| Input | Result |
|---|---|
| country-only, mode null / onsite / hybrid | accepted |
| `place_countries` + a location | rejected ("must be empty when locations is non-empty or work_mode is remote") |
| `place_countries` + `work_mode: remote` | rejected |
| no locations, hybrid, `place_countries: []` | rejected (names the rule) |
| unsorted, duplicated, lowercase, `null` | rejected |
| field absent, with a location or remote | accepted, output `[]` |
| field absent, no locations, hybrid | rejected |
| `place_countries` + `remote_from` / `remote_countries` (hybrid) | accepted: the schema does not forbid remote facts on a non-remote row; the pipeline never produces it, and this was already so before the row |
| unknown extra key | rejected (strict) |
| `ZZ`, `XX` | accepted (N1) |

## Question 4: assertions the builder edited in existing tests

`pipeline/snapshot/mapping.test.ts`
1. "country-only, unresolved-city and no-city without a remote mode are held" split in two: the DE hybrid, DE with an unresolved city id (onsite), DE null and US/CA null rows moved to the published test. **Legitimate** (the amendment says so), except the unresolved-city-id row, which depends on M1. The held half keeps no-country rows and adds `'de'` and `'DEU'` (stronger).
2. AQ case: "cityIds [1], countries AQ, hybrid is held" became "publishes with `place_countries ["AQ"]`". **Legitimate** ("a country with no region bucket still publishes"). The remote AQ line is stronger (also pins `place_countries: []`).
3. Policy test: `city_ids` off "held" became "published country-only". **Not legitimate, weakens a pin that protected principle 1** (M1). The `countries` off "held" assertion and the remote lines are kept or stronger.

`lib/data/schema.test.ts`
4. `collectRequiredPaths` skips `key !== 'place_countries'` (the "every key is required" test). **Legitimate**: the field is optional on input by design; the exclusion is limited to that key.
5. "rejects empty locations unless remote" now sets `place_countries = []` before the loop and the title adds "or place_countries is non-empty": **legitimate**, same assertions, new rule named.

`pipeline/snapshot/build.db.test.ts` (counts only): posting 7 (DE, no city) moves from held to published, so published 8 to 9, held 3 to 2, `noLocation` 2 to 1, cards 7 to 8, `detailsReused` 8 to 9, `policyOff.*` 7 to 8, perSource ashby 2 to 3, `known_ids` gains `'7'`, `mapped.countryOnly: 1` added. All arithmetically consistent with the one row that changed and with the passing run; **legitimate**. Added a pin for row 7 (`locations: [], place_countries ['DE'], work_mode 'hybrid'`). `lib/data/bench.test.ts`: one line, `place_countries: []` in the generated rows (type use only).

## Question 5 and 6

Both ran, results in the table at the top.

BLOCKED
