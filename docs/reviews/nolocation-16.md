# The 16 `noLocation` held-out postings (read-only report, 2026-12-30)

Source: the real database through `visible_postings` joined to `postings` and `boards` (read-only session, no writes), plus an in-process run of the location parser (`pipeline/fields/location/parse.ts` with the `cities.tsv` index) on their raw strings. Nothing was fetched from the network and nothing in the repo changed except this file. Working files are git-ignored in `private/shots/` (`nl.mjs`, `nl3.ts`, `nl16.json`).

## Why they are held out

`pipeline/snapshot/mapping.ts` (`resolveRow`): a posting with no resolvable city is published only when its published work mode is `remote`. All 16 have `city_ids` empty and `work_mode` NULL (`workplace_raw` is NULL on all, so the rules had no mode to read). Principle 1 and the schema forbid a place that is guessed or missing, so they are held. The hold is correct today; the question is only which of them can be rescued without guessing.

## What each posting says (all Greenhouse; the raw location is the only place data)

| # | Company, posting id | Raw location | What the parser returns | Group |
|---|---|---|---|---|
| 1 | Betterment 12900 | `Betterment HQ - New York City` | city "Betterment", no id, no country | B, prefix |
| 2 | Discord 10254 | `San Francisco Bay Area` | city = the whole text, no id, no country | D, region not city |
| 3 | HackerRank 11864 | `Hybrid in Bangalore, India` | city "Hybrid in Bangalore", country IN, no id | B, mode prefix |
| 4 | Peloton 7820 | `Poland` | no city, country PL | A, country only |
| 5 | Proton 1562 | `Barcelona, Geneva` | city "Barcelona", no id, no country | C, ambiguous list |
| 6 | SoFi 12145 | `CA - San Francisco, WA - Seattle, NY - New York City` | city "CA", no id, no country | B, state-prefixed list |
| 7 | Stripe 2015 | `US` | no city, country US | A |
| 8 | Stripe 2009 | `United States` | no city, country US | A |
| 9 | Stripe 2212, 2294 | `Canada` | no city, country CA | A |
| 10 | Stripe 2006, 2007, 2008, 2010, 2012, 2213 | `US / Canada` | city "US", country **CA only** | A + defect |

Counts: 11 country-only (Peloton 1, Stripe 10), 3 with a city the text does state (Betterment, HackerRank, SoFi), 1 ambiguous list (Proton), 1 region (Discord). 16 in total.

## Findings

1. **Country-only is the biggest group (11 of 16) and it is a contract question, not a parser one.** The text states a country and no city, so nothing is guessed, but the snapshot schema allows an empty `locations` list only for remote postings and otherwise needs a city. Rescuing these means letting a published location be country-level (city absent). That changes the snapshot contract and what the rows and filters show ("Poland", work mode "Not stated"), so it is a founder decision, not a Flash row.
2. **A false value hides in the 6 `US / Canada` rows.** The parser reads "US / Canada" as city "US" in country CA and drops the United States, so `countries` says `["CA"]` for a role open in two countries. It is only invisible today because the posting is held. If finding 1 is ever accepted this becomes a visible false value (principle 1). Independently of any decision this is a small, safe parser fix: a slash- or "and"-separated list whose every part is a country name or code is a list of country-only locations (US and CA), never a city.
3. **Three postings name a real, unambiguous city, and a deterministic rule rescues each without guessing** (every city exists in `cities.tsv`):
   - **Company-HQ prefix (Betterment).** Strip a leading `<this board's company name> HQ -` (the company name is a known fact of the board, not a guess). "New York City" then resolves to New York City, US (id 5128581). The generic `HEADQUARTERS_PHRASES` in `pipeline/fields/location/markers.ts` do not cover the company-name form.
   - **Work-mode prefix (HackerRank).** `Hybrid in Bangalore, India` carries the mode in the text. Read the leading `Hybrid in` as the work mode (hybrid, stated) and resolve "Bangalore, India" to Bengaluru, IN (id 1277333, "Bangalore" is one of its alternate names in the file). This also gives the posting a real work mode instead of "Not stated".
   - **State-prefixed list (SoFi).** Split on commas when every part matches `^[A-Z]{2} - <city>`; the two-letter code is a US state, so the parts resolve to San Francisco CA (5391959), Seattle WA (5809844), New York City NY (5128581). Each candidate is unique within its state.
4. **Proton `Barcelona, Geneva` cannot be rescued without guessing.** There is no country, and each name has several candidates (Barcelona ES 1.69 M and VE 0.82 M; Geneva CH 0.20 M and US 0.02 M). Picking the biggest one is a guess by another name. Options if the founder wants it: keep it held (recommended), or accept a written ambiguity rule such as "take the dominant candidate when it is at least 10 times the next". Either way it is one posting.
5. **Discord `San Francisco Bay Area` is a region, not a city.** Mapping a metro area to its main city would invent a place. Keep it held.

## Proposal

- **Row LOC1 (Flash + Sonnet check, S):** the three rules in finding 3 plus the country-list fix of finding 2, each with a unit test taken from the strings above. Expected effect on today's data: Betterment, HackerRank and SoFi leave the held-out list (3 postings; SoFi publishes with three locations), and the 6 `US / Canada` rows get a correct `["US","CA"]` internally while staying held. That is 16 → 13 held, so a small gain; the value is mostly correctness (finding 2) and the rules generalise to future postings of the same shapes.
- **Decision for the founder (J-code to assign):** country-level locations in the snapshot (finding 1), which would release up to 11 more postings today (Stripe and Peloton) and many future ones from US-wide and country-wide postings. Options: (O1) keep requiring a city, accept the hold (safest, no contract change); (O2) allow country-level locations, shown as the country with the work mode "Not stated" (needs schema, filter and list design); (O3) allow country-level only when the posting also states a work mode. Recommendation: O1 for now and revisit when the volume matters; the 11 rows are 6% of the 177 in scope today.
- Not recommended: any guess for Proton or Discord.

All counts are from the 2026-12-30 data (177 rows in `visible_postings`, 161 published, 16 held).
