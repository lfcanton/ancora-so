# Row PERS1: Checker report

Checker: Claude Sonnet 5.5 (fresh pass, did not build the row). Date 2026-12-30. Scope: the uncommitted change under `pipeline/adapters/personio/` plus the untracked fixture `fixtures/real-empty-descriptions.xml`. No application code edited, nothing committed or pushed, no network request made (the saved capture in the git-ignored `private/qa/pers1/` was enough).

## Verdict in one paragraph

The fix is small and correct for the observed feed. A present `<jobDescriptions>` with no `jobDescription` inside now counts as an explicit empty description; an absent container, a repeated one, a container with text, and a container holding only sections without `value` are still rejected as `schema_changed`. The fixture is a verbatim trim of the real capture. The tests pin the new shape, the old shape and the rejections. Two weaker spots remain (both `should`); neither blocks the merge.

## Evidence for each check

**(1) Smallest correct change, detector not weakened.** The change is a `sectionsPresent` flag (`parse.ts:198`, `containers.length === 1`) and one extra clause in `positionDescription` (`text.ts:81-84`: flag set and zero sections). I ran 12 hand-made positions through `parseFeed` (scratch probe, outside the repo):

| Input | Result |
|---|---|
| no `jobDescriptions`, no combined | `schema_changed` (as before) |
| `<jobDescriptions></jobDescriptions>`, `<jobDescriptions/>`, whitespace-only | ok, description `''` (new) |
| `<jobDescriptions>stray</jobDescriptions>` | `schema_changed` (text outside its elements) |
| two `jobDescriptions` | `schema_changed` (repeated) |
| one `jobDescription` with a name and no `value` | `schema_changed` |
| `<jobDescription/>` (empty section) | `schema_changed` |
| container nested in another element, or at the root | `schema_changed` (never seen as the position's container) |
| empty container plus a markup-only `jobDescriptionCombined` (`<p></p>`) | `schema_changed` (unusable source still wins) |
| `<jobDescriptions><other/></jobDescriptions>` | ok, `''` (see should-1) |

**(2) Nothing false downstream.** An empty description becomes `descExcerpt: null` and `descHash: null` (`pipeline/core/normalize.ts:235-240`), the "no description" state the core already defines (also used by Breezy). Clustering requires a non-empty description on both sides (`pipeline/clustering/constraints.ts:46`, architecture §4.5), the excerpt is internal only and never shown, and the feed's other fields still map normally. No text is invented. The new `personio.test.ts` case runs the whole adapter through the real classifier and `validatePostings`, and confirms `healthy`, count 3.

**(3) Fixture.** I compared the three `<position>` blocks of `fixtures/real-empty-descriptions.xml` with the saved raw capture: byte-identical to positions 1 to 3. The capture's own numbers match the README and the claim: 47,529 bytes, 68 positions, 68 empty `<jobDescriptions></jobDescriptions>`, 0 `jobDescription`, 0 `jobDescriptionCombined`, 66 `subcompany`, 22 `additionalOffices`; headers `200 text/xml`. Content is public job metadata only (titles, an office city, a department, a company name `Personio SE & Co. KG`, public apply URLs). No person names, no emails. The raw capture stays in git-ignored `private/qa/pers1/`. README rows are consistent with the file.

**(4) Tests.** New shape: `parse.test.ts` (real fixture, ids, titles, dates, 3 empty descriptions; `<jobDescriptions/>` and the paired form), `personio.test.ts` (real fixture end to end, plus a mixed 2-position feed with one empty and one full description), `text.test.ts` (`sectionsPresent` alone is text `''`; `sectionsPresent` with a value-less section is still `absent`). Old shape: the existing real-feed tests are untouched. Rejection: the old case "an empty jobDescriptions and no combined" was correctly renamed "no jobDescriptions element and no combined" and still expects `schema_changed`, and the value-less-section cases stay. Repeated container and text-in-container were already pinned elsewhere (probe above agrees).

**(5) Run.** `nice -n 10 npx vitest run pipeline/adapters/personio --maxWorkers=2`: 7 test files passed, 610 tests passed, 0 failed (2.6 s). I did not re-run the dry fetch.

## Findings

### Must

None.

### Should (backlog)

**should-1. A renamed inner element now looks like a confirmed empty description.** `xml.ts` keeps only known element names (`KEPT` paths); an unknown child of `jobDescriptions` is dropped before `parse.ts` sees it, so `containers[0].children` is empty (`parse.ts:~180`, `text.ts:84`). Scenario: Personio renames `<jobDescription>` to `<section>` (or moves `value` out) while keeping the container. Every position then reads `<jobDescriptions>` with only unknown children, the feed is `healthy` with 100% empty descriptions, and no `schema_changed` is raised; before this change that exact break was caught. Limited impact: descriptions are internal and classification works on title and location first. Suggested follow-up (not for this row): have `xml.ts` flag a container that holds unknown child elements (a `strayChildren` count) and keep rejecting those; the real tenant's container is truly empty, so it would still pass. Add a test with `<jobDescriptions><other/></jobDescriptions>` expecting `schema_changed` once that exists.

**should-2. A board that already had descriptions can lose them on a feed-wide regression.** Same root as above, different trigger: if a healthy board starts sending only empty containers, `input_hash` changes and the commit rewrites `desc_excerpt` and `desc_hash` to null (`pipeline/commit/postingWrites.ts` content refresh rule). The old `schema_changed` stopped that. The same already happens with a blank `<value>` (pre-existing, not introduced here), so the row is not worse than its neighbours. A cheap guard for later: when a board's previous polls carried descriptions and every position now has none, classify as `schema_changed`. Needs an owner decision on where it lives (adapter has no history); log in `docs/backlog.md`.

## Notes (no action)

- The comment at `text.ts:14-18` and the docstring at `parse.ts:18-19` describe the new rule accurately.
- `sectionsPresent` is optional on `DescriptionSources`, so any other caller of `positionDescription` keeps the old behaviour.
- Not run by me: lint, typecheck and the full unit suite (outside my brief's list). The builder's report should carry them.

ACCEPT
