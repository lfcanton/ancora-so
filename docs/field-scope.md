# Field scope: state model, rail, and every case (exploration, beyond design)

Date: 2026-12-20. Status: **J80–J82 decided; red-team done (`docs/reviews/field-scope-redteam.md`), its musts resolved in §12, which overrides any earlier section it names.** Not R1 (J17). Builds on J60, J61, J78, J79 and `docs/expansion-families.md`. When the expansion is scheduled, §1–§3 move into `docs/architecture.md` (URL and query contract) and §4–§8 into `docs/spec.md` / `docs/design-system.md` as ACs.

Why this doc: the first J78 prototype checked every child role when a field was picked whole, so "Design + Marketing" produced 16 role chips and a rail fully expanded (founder, 2026-12-20: "se vuelve un poco overwhelming"). The fix is a model, not a patch: the field is **scope**, roles **narrow** it, and the UI shows the field whole as one thing.

## 1. State model

Two sets, nothing else:

- `fields`: live field keys the person picked. Empty means **All tech roles**.
- `roles`: role keys. Each role belongs to exactly one field (config).

**Invariant:** every role's field is in `fields`. Adding a role adds its field; removing a field removes its roles.

Each live field is in one of three **derived** states (never stored):

| State | Meaning | Rail checkbox | Results |
|---|---|---|---|
| off | field not in `fields` | unchecked | excluded, unless `fields` is empty (then everything is in) |
| whole | in `fields`, none of its roles in `roles` | checked | every role of that field |
| narrowed | in `fields`, some of its roles in `roles` | mixed | only those roles |

**Normalisation (always applied, then the URL is rewritten in place):**
- Every role of a field picked one by one → becomes **whole** (the roles are dropped). One state, one URL.
- Unknown field or role keys → dropped.
- A role whose field is missing → its field is added.
- Every live field whole → kept as picked (J61: "keeps them all checked"). Results equal All tech roles today, but the URL names the fields, so a field that goes live later is not silently added to someone's alert.

## 2. URL contract

| Scope | URL |
|---|---|
| All tech roles | `/` |
| One field | `/design` |
| Several fields | `/?fields=design,marketing` (config order, not click order) |
| Narrowed | `?roles=ux-research,service-design` added to either form (config order) |

- Every other filter keeps its R1 parameter, unchanged.
- A single-field path is the canonical page (its own title: "Design roles · Job Board"). Several fields stay on `/` with a query.
- **History:** a change of `fields` pushes a history entry (Back returns to the previous field). A change of `roles` or any other filter follows the R1 filter rule. Unverified: whether R1 pushes or replaces on filter change; this doc inherits whichever R1 uses.
- **Nothing on the device** (principle 3): no remembered field. A link from a community lands in its field because the field is in the URL.

## 3. Lifecycle of a field

| Case | Behaviour |
|---|---|
| Field goes live | Appears in the rail (off, folded) and the palette. Existing URLs keep working. |
| URL names a "later" field (`/engineering` before launch) | A short state on the results page: "Engineering isn't covered yet", with the live fields and a link to All tech roles. Not a 404, because the field is real and coming. |
| URL names an unknown field | 404, as any unknown path. |
| A live field is withdrawn | Treated as "later": dropped from `fields` with a one-line notice ("Engineering is no longer covered"), never silently (principle 1). |
| Only one live field (R1 today) | No sections and no switcher (J61 n=1): the rail is exactly R1's flat Role list. The same component degrades to R1, so R1 is not built twice. |
| 13+ live fields | Grouped (J61 row 13+), not designed yet. |

## 4. The rail's Role group

**Structure.** "Role" is one section per live field, in config order. A section row has: a disclosure chevron and the field name (one button, `aria-expanded`), the count, and a tri-state checkbox (checked, mixed, unchecked) for the field whole.

**Folding (founder, 2026-12-20).** Every section starts **folded**: the rail shows "Design 30 ☐ / Marketing 12 ☐", one line each. The person either checks the field whole or opens it to pick specific roles.
- Opening is per session and per view only; it is never in the URL and never stored.
- On load, a **narrowed** field starts open (so its picks are visible); whole and off fields start folded.
- Picking a field whole does not open it.

**Inside an open section.** Role rows with counts.
- Field **whole**: the role rows show checked, because they are all included. Unchecking one narrows the field to the rest.
- Field **narrowed**: only the picked roles are checked.
- Field **off**: all unchecked; checking one narrows the field to it (and adds the field).

**The section checkbox** (the usual tri-state convention): unchecked → whole; mixed → whole; checked → off.

**Other fields when a scope is set (J80):** they stay in place, folded and unchecked.

**Counts (AC-R3 applies).** A field's count is the postings it would show given every other filter except Role. A role's count, likewise. Zero shows "0" and is disabled, not hidden (AC-R3). While loading or failed, no counts (AC-K5).

**"All roles {n}" row (spec §2):** clears every filter and **keeps the field**, like Reset (J47). Its count is the total in scope. Its label stays "All roles"; the header already names the scope.

**Reset (J47):** clears filters, keeps `fields`. Appears only when the view differs from the scope's default. The scope's default is "that field (or fields), no filters, region from location".

**Order of the rail** is R1's (AC-K6). Only the Role group changes. Every other filter is shared and identical in every field (J79).

## 5. Header switcher and palette

**Label:** "All tech roles" (none), the field's name (one), "Design + Marketing" (two), "3 fields" (three or more). Narrowing never shows in the header: the header names the scope, the rail and chips show the narrowing.

**Palette (J61):** the tiles are fields, using the same three states. A tile click follows the section checkbox rule. A narrowed tile shows its mixed mark and "2 roles" under the name. A role found by the palette search narrows its field. Closing the palette never changes the rail's folding.

**One state:** header, palette, rail, chips and phrase search all write `fields`/`roles` through one function that applies §1's normalisation. No control keeps its own copy.

## 6. Chips (above the list)

Decided (J81):
- A **whole** field gets **no chip**: it is scope and the header names it. Reset does not remove it, so a removable chip would contradict Reset.
- A **narrowed** field gets **one chip**: "Design · UX research", or "Design · 3 roles" from two roles on. Its × returns the field to whole; it does not remove the field.
- Level already folds a whole section into one chip (AC-K6); this is the same idea.

## 7. Every other surface that names the field

All copy that says "design" today must derive from the scope. A fixed "design" under another scope is a false statement (principle 1).

| Surface | Rule |
|---|---|
| Alert card | "{n} kinds of {scope} roles in {region}". Scope reads "design", "design and marketing", "tech" (All). The prototype now says "15 kinds of design roles" under Design + Marketing: a defect to fix. |
| Alert query | Stores `fields` + `roles` + filters, as in the URL. The alert names the field (`docs/expansion-families.md`, step 6). |
| Results subline, page title | From the scope. |
| Empty state ("No roles match") | The scope is never offered as the filter to remove. If the scope is the cause, a second action: "Show all tech roles ({n})". |
| Peek: "Also open here" | Lists open roles at that company **in scope**; the empty line reads "No other open {scope} roles here right now". |
| Job page reached by link, outside the current scope | Shows normally; its "See all roles" link goes to the job's own field. |
| Companies page | Open roles count the scope; All tech roles shows the breakdown ("2 design · 1 marketing"). Already in the prototype. |
| Phrase search (J46) | A field-specific role word narrows its field ("product marketing" → Marketing · Product marketing). A field word ("marketing roles", "designer") picks the field whole. A word that fits roles in two fields ("content", "brand") stays as text: the rules never guess. |
| Phone sheet | The same Role sections; open and fold work inline (R22). The "Show {n} roles" button counts the scope. |

## 8. Keyboard and accessibility

- The section row has two controls: the disclosure button (name and chevron, `aria-expanded`, `aria-controls`) and the checkbox (`aria-checked="mixed"` when narrowed), labelled "Design, all roles".
- After any toggle, focus stays on the same control (R5). Opening a section does not move focus.
- A change of scope is announced in the existing polite live region: "Design and Marketing, 42 roles".

## 9. Edge cases checked

1. Arrive at `/`, pick Design whole in the rail → `/design`, header "Design", rail folded, no chip, results 30.
2. From there, open Design and uncheck "Design ops" → narrowed to the other 7 roles, `/design?roles=…` (7 keys), chip "Design · 7 roles". Recheck it → whole again, chip gone, URL `/design`.
3. From `/`, open Marketing and check "Growth" → `/marketing?roles=growth`, Marketing mixed and open, chip "Marketing · Growth".
4. Design whole + Marketing narrowed, then the header palette picks only Marketing → Design off (its roles had none), Marketing keeps its narrowing. Shared filters unchanged.
5. Narrowed Design, then the section checkbox → whole (mixed → whole), roles dropped.
6. Every Design role checked one by one → normalised to whole.
7. Remove the last field (uncheck it) → `/`, All tech roles.
8. `/design?roles=growth` (a marketing role) → normalised to `/?fields=design,marketing&roles=growth`: Design whole, Marketing narrowed.
9. `/design?roles=nonsense` → `/design`.
10. `/engineering` before launch → "not covered yet" state (§3).
11. Filters give Marketing 0 → "Marketing 0", disabled; if Marketing is already picked it stays checked and can be unchecked (a picked option is never disabled; unverified that AC-R3 says so, to confirm in the red-team).
12. Reset with Design narrowed and Remote on → Remote off, **narrowing kept?** Decision for the Lead: narrowing is a filter, so Reset clears it and the field returns to whole. The field itself stays.
13. Back after switching from Design to Marketing → returns to Design with its filters.
14. Loading or error → sections and counts blank, as AC-K5.
15. One live field (R1) → the flat R1 rail, no sections, no switcher.

## 10. Cost (unverified)

- **Build:** the Role group becomes a tri-state section component (a variant of the Level section, ListItem "section option") plus folding. One normalising state function shared by every control. Copy from scope in about eight places (§7).
- **Data:** none beyond J17's taxonomy, which is already role-agnostic.
- **No new primitive.**

## 11. Search engines (SEO contract)

R1 has no SEO landing pages and no JobPosting markup (spec §1, J3); SEO is a side track, research only (brief). What this section fixes now is only what is **hard to change once public**: which URLs exist, which are indexable, and what each one canonicalises to. Field × city pages, markup and copy are for the side track.

**URL shape (J82):** `/{field}-jobs`, e.g. `/design-jobs`. `{field page}` below means that path.

| URL | Indexable | Canonical | Why |
|---|---|---|---|
| `/` (All tech roles) | yes | itself | the home |
| `{field page}` for a live field | yes | itself | one page per field: the search target "design jobs", "marketing jobs" |
| Several fields (`/?fields=…`) | no (`noindex, follow`) | `/` | a combination, not a page anyone searches for; avoids near-duplicates |
| Any filter or `roles` parameter | no (`noindex, follow`) | the scope page without parameters | thousands of combinations of the same list; reconsidered when the side track designs landing pages |
| "Later" field (`/engineering` before launch) | no | – | thin content; becomes indexable the day it goes live |
| Withdrawn field | `301` to `/` | – | keeps old links working; the notice of §3 is shown after the redirect |
| Unknown field | `404` | – | |

**Reserved words.** Field keys and the app's own paths (`companies`, `about`, `job`, `out`, `api`, and any future one) must never collide. The `-jobs` suffix (J82) keeps field pages apart from app routes; a test on the field config still checks that no `{key}-jobs` equals a route.

**Per field page:** its own `<title>` ("Design jobs · Job Board"), meta description from the scope ("Every product design and UX role from {n} companies, checked at the source in the last 8 hours"), one `h1`. The numbers in it must be true when rendered (principle 1): rendered from the visible set, never a cached figure. A field page is listed in the sitemap only while the field is live.

**Region from location vs crawlers (open, affects R1 too).** The default region comes from the request's country (spec AC-R6 area). A crawler requesting from the United States therefore indexes `/` as "North America". Serving crawlers something different is cloaking, so the fix cannot be "detect bots". Options for the side track or the R1 Lead: render the region default on the client after load (server HTML is Worldwide), or accept the crawler's region. Unverified which search engines' policies allow what; logged in `docs/backlog.md`.

**Not in this contract:** JobPosting markup (J3: no; revisit only with the side track's policy research on aggregators), field × city or field × remote pages, hreflang (English only, spec §1), and job detail pages' indexing (an R1 question).

## 12. Red-team resolutions (2026-12-20; override the sections named)

Triage: `docs/reviews/field-scope-triage.md`. Every must is resolved here; shoulds go to `docs/backlog.md`.

1. **Unavailable fields (FS-01; replaces §1 "unknown keys dropped" and §3 for fields).** Status is resolved before normalising. A later or withdrawn field named in `fields` is dropped **with a notice naming it**; if it was the only field, the page shows the "not covered" state instead of widening to All tech roles. A `/{field}-jobs` path for a later field shows that state in place, never rewritten. An alert whose every field becomes unavailable is **paused** and says so once by email; it never widens. Unknown query values are dropped silently; only an unknown path is a 404.
2. **Alerts store the resolved query (FS-02).** At signup the alert saves fields, roles, every filter and the **effective region** (including the one from location). Card, confirmation, digest and edit link all use that stored query.
3. **Removing the last role (FS-03; amends §1 and §4).** Unchecking the last included role of a field removes the field, whether it was narrowed to that role or whole with only one role. The other fields stay; with none left, the scope is All tech roles.
4. **Zero counts (FS-04; amends AC-R3 when the expansion ships).** An option with 0 is disabled only while unpicked. A picked option (checked or mixed, field or role) stays enabled, and a picked field at 0 goes straight to off on click.
5. **Reset and "All roles" (FS-05; replaces §4's two paragraphs and §9 case 12).** Reset returns to the **entry baseline** of the current scope: a shared URL's own filters and narrowing (AC-K6), otherwise no filters and the region from location. Changing the scope sets a new baseline: that scope, no filters, region from location. "All roles {n}" clears every filter and narrowing and keeps the scope; its count is the cards it will show.
6. **Counts are cards (FS-06; replaces §4 counts).** Every count is the number of distinct result cards (AC-R3, same clustering as the list). Disjunctive faceting: a field's count applies that field whole plus every non-Role filter; a role's count applies that role plus every non-Role filter, ignoring sibling role picks.
7. **Pending and failed states (FS-07; replaces §9 case 14).** Each response is keyed by the normalised query and resolved region; a response for an older query is discarded. While pending or failed, controls and focus stay exactly where they are; only numbers are blank (counts, CTA "Show {n} roles", the live-region total). The phone CTA and announcement use the exact filtered card total.
8. **One parser, fixed precedence (FS-08; replaces §9 case 8).** Links, navigation, palette and alert edits share one parser. On a `/{field}-jobs` path the path is the scope: a `fields` parameter is ignored and roles of other fields are dropped. Role-to-field inference happens only on `/` with no `fields`. The URL is rewritten only when the canonical form differs; normalising a canonical URL again changes nothing (tested).
9. **Switching and history (FS-09; amends §2 and §9 cases 4 and 13).** Each rail field toggle is one scope change and one history entry. The palette is one interaction: picks apply live behind it, but history gets **one** entry when it closes (Enter, CTA or Esc keep the picks; there is no cancel). A field that stays in scope keeps its narrowing; a mixed tile click still goes to whole (§4 rule), so the palette is where narrowing is cleared on purpose.
10. **Palette accessibility (FS-10; amends J61's keyboard line in `docs/expansion-families.md`).** The palette is a labelled modal dialog; field tiles are real tri-state checkboxes (`aria-checked="mixed"`). Space toggles the focused tile; **Tab moves focus** (it no longer picks); arrows move between tiles; role-search results are a list of checkboxes; Enter on the CTA closes; focus returns to the header switcher. The footer hint drops "Tab to select". The look is unchanged.
11. **Field component (J83; replaces §4 "Structure", "Folding" and "Inside an open section", and the §8 section-row controls).** Each live field is a Role **dropdown trigger** (ListItem trigger, the same as More filters, AC-K6): label = field name, value = "" when off, "All roles" when whole, the role name or "{n} selected" when narrowed (same text rule as other dropdowns); "set" look when whole or narrowed. Its **Menu** (disclosure pattern, AC-K6) starts with a **section option** "All {Field} roles {n}" (tri-state: checked whole, mixed narrowed), then the field's role options with counts; search appears from 8 items, as in every Menu. The §4 click rules, counts (§12.6) and zero rule (§12.4) apply unchanged inside the Menu. No fold state exists any more: a Menu is open or closed, as any other. On phones the Menu opens inline (R22). No new component and no inline styles: rows use the catalogue ListItem variants only.
