# Seed identity check (row SEED-ID, J150, J178)

Run 2026-12-26 over the boards of `seed/proposed-boards.json` whose evidence names at least one design-like title. Result: [`seed/production-boards.json`](../seed/production-boards.json), 103 boards at 103 companies, `approvedBy: "founder"`, `approvedOn: "2026-12-26"`, evidence with `; identity checked 2026-12-26: ok` appended. It passes the repo's own `validateSeed` (offline, `today` 2026-12-26). Nothing was imported and no database was touched.

## Counts

| | Count |
|---|---|
| Selected (evidence "N design-like titles", N at least 1) | 105 (as expected) |
| Already in `seed/boards.json` (ramp, aaff) | 0 |
| Skipped for robots.txt | 0 |
| Blocked (403, 429, challenge) | 0 |
| Not 200 or network error | 0 |
| **ok** (written) | **103** |
| **weak** (not written) | **2** |
| **mismatch** (not written) | **0** |

Per ATS (selected / ok / weak): greenhouse 65 / 63 / 2, ashby 34 / 34 / 0, lever 3 / 3 / 0, personio 2 / 2 / 0, teamtailor 1 / 1 / 0.

## Requests

112 in total, one at a time, at least 2.1 s apart, User-Agent `ancora/1.0 (+https://ancora.so; hello@ancora.so)`, no cookies, no credentials, redirects not followed, nothing outside the ATS hosts. 105 were board lists (one per board, the adapters' own URL shapes) and 7 were robots.txt files (once per host, once per tenant host).

| Host | robots.txt | Board lists |
|---|---|---|
| boards-api.greenhouse.io | 1 | 65 |
| api.ashbyhq.com | 2 (both 401, see below) | 34 |
| api.lever.co | 1 | 3 |
| `{slug}.jobs.personio.de` (2 tenants) | 2 | 2 |
| `{slug}.teamtailor.com` (1 tenant) | 1 | 1 |

Status counts: 200 on 110, 401 on 2. Every robots.txt that answered 200 allowed the list path.

**robots.txt on api.ashbyhq.com answers 401.** `docs/research.md` §2.1 already records this ("no robots.txt (401 on that path)") and the Ashby adapter is built on it, so the check treated it as "no robots file", not as a block. The first run stopped the host on it (my own stricter reading of a 401); the 34 Ashby boards were then asked in a second run after that documented exception. No Ashby board list was requested twice. If the founder prefers to read every 401 as a block, the 34 Ashby boards stay unconfirmed by this row.

## Method

Per board, from the list itself, never copying posting text:

- **(a) URLs.** Posting and apply URLs on the company's `canonicalDomain` (or a subdomain), or on the ATS host under the same slug.
- **(b) Name.** The feed's company name where it carries one (Greenhouse `company_name`, Teamtailor channel title), matched to the seed name after removing legal suffixes, punctuation and diacritics (a whole-word prefix counts: "Sword" for Sword Health, "Gusto, Inc." for Gusto).
- **Text signal** for feeds with no name field (Ashby, Lever, Personio): the company name in at least half of the postings' own descriptions, or its domain in at least one. Counted, not copied.

`ok` needs (a) with the company's own domain, or (b), or the text signal on an ATS-hosted board under the same slug. `weak`: nothing contradicts but nothing confirms. `mismatch`: URLs on another company's domain.

## Weak (not written)

| Company | ATS | Slug | Why |
|---|---|---|---|
| Tide | greenhouse | `tide` | The board's name is "Careers at Tide": it contains the company name but does not match it exactly. 81 postings, all on `boards.greenhouse.io/tide`. Very likely fine; unconfirmed by the rule. |
| Intercom | greenhouse | `intercom` | The board's name is "Fin". All 168 postings are on `boards.greenhouse.io/intercom`. Possibly a rebrand of the company or of its main product (unverified); nothing in the list links "Fin" to intercom.com. |

No board was a clear mismatch.

## ATS signals that are thinner

- **Greenhouse** is the strongest: the list carries `company_name`, and 63 of 65 matched. The postings all sit on `boards.greenhouse.io/<slug>`, none on the company's own domain, so (a) never added anything here; (b) carried the verdict.
- **Ashby, Lever and Personio** carry no company name. Their `ok` rests on the company naming itself in its own postings (the name in nearly all of them, and the company domain in most). That shows the board talks about the company, but a company could in principle name another one. Seven boards have the name in the text but the domain in none of the postings: Personio (personio), Wattpad (lever), Gamma, Substack, LangChain, Rula and Langdock (ashby). They are `ok` under the rule and the least certain of the 103.
- **Short or common names** (Alan, Dust, Gamma, Modal, Render, Linear, Mural) can match text by chance; the matcher is case-sensitive up to five characters. Alan, Dust, Linear and Modal also have the company domain in nearly every posting; Render (2 of 48) and Mural (1 of 9) have it in a few; Gamma has the name only (16 of 18, no domain).
- **Teamtailor** carries the channel title as the company name: the single board (Polestar) matches.

## Not checked

- The company's real corporate domain: `canonicalDomain` comes from the research proposal and was only compared with URLs and text the feeds themselves show.
- Greenhouse job pages and Ashby, Lever and Personio detail pages (one list request per board, by rule).
- Country (still `null` for all, J132 f), and whether the 98 boards without design-like titles are fine (not selected).
- Whether a board's slug may later be reassigned to another company (a slug is trusted only as of 2026-12-26).
