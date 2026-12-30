# Row Q2 check: double click on a result with a Peek open

Checker: Claude Sonnet 5.5 (cross-family rule: the builder was Flash). Scope: uncommitted diff of `app/(roles)/RolesPageClient.tsx`, `app/(roles)/RolesPageClient.test.tsx`, new `e2e/journeys/q2-double-click-peek.spec.ts`; brief `docs/briefs/row-q2.md`; evidence `docs/reviews/qa-repro-1.md` F5. No browser was run (Shared Mac rules).

## Gates I ran

| Command | Result |
|---|---|
| `npx vitest run "app/(roles)" --maxWorkers=2` | 4 files, 34 tests passed |
| `npm run typecheck` | clean |
| `npm run check:stories` | 50 component files, all have a story |
| Playwright | not run by me (instructed). The spec's result is the builder's claim, unverified here |

`git status`: only the three expected files are touched. Nothing outside the brief changed.

## Verdict: ACCEPT (0 must, 4 should)

The guard is small, sits in the one place that reproduced the bug, and leaves the click-qualification logic alone. The shoulds below are residual risks and test gaps, not reasons to block.

## Findings

### Must

None.

### Should

**S1. Same race is reachable through the Peek's own `router.replace` paths, and they are not guarded.**
`app/(roles)/RolesPageClient.tsx:374-378` (`replacePeekHref`, used by J/K and the Peek's prev/next buttons via `app/@peek/(.)jobs/[idslug]/PeekRouteClient.tsx:76-80`) and `:380-382` (`closePeek`).
Scenario: Peek open on row 1 of 2. The visitor holds `j` (key repeat) or double clicks the "next" button. `index` in `PeekRouteClient` only changes after the transition commits, so every repeat calls `onNext()` with the same `nextRow.href` and issues several `router.replace(sameHref)` while the first is still pending. That is exactly the builder's own explanation of the bug (a second navigation to a URL that is already the pending target of an intercepted route), only with `replace` instead of `push`. If the explanation is right, this can blank the view too. I could not verify it without a browser, and the brief scoped the fix to the click. Recommendation: put the same-target guard in a shared helper used by `openPeek` and `replacePeekHref`, or add a backlog row with a probe (hold `j` on a Peek with 3 rows, double click "next"). `closePeek` is fine in practice: the second `replace(listUrl)` targets `/`, which is not an intercepted route.

**S2. `pendingPeekRef` can stick after a navigation that never commits and whose pathname does not change.**
`app/(roles)/RolesPageClient.tsx:385-387`. The ref is cleared only when `pathname` changes. Scenario: Peek closed on `/`. The visitor clicks row A (`pending = A`, push in flight), then presses Back within the transition window. Next discards a pending navigate when a restore arrives, so the pathname stays `/`, the effect never fires, and `pending` stays `A`. Every later click on row A is then silently ignored until some other navigation changes the pathname. Narrow race (a few hundred ms), no data loss, and clicking any other row or filtering then re-arms it, which is why this is a should. Cheap hardening if S1 gets a shared helper: also clear the ref on `popstate` (the page already subscribes at `subscribeRoute`, lines 280-298), or store a timestamp and ignore pending entries older than about 2 s.

**S3. Unit tests do not cover the ref's lifecycle, only the two headline cases.**
`app/(roles)/RolesPageClient.test.tsx:911-938`. The two new tests pin: (1) a second click on the same row during a pending push is deduplicated; (2) a click on the already-open URL does not push. Missing, and each is a regression the guard could silently introduce:
- Reopen after close: click A, set `pathname` to A, then to `/`, click A again, expect a second push (proves the effect clears `pendingPeekRef`; today a deletion of lines 385-387 would leave both tests green and break "open the same posting again after closing the Peek").
- Supersede: click A, then click B before the pathname changes, expect two pushes (B must not be swallowed by A's pending state).
- Modified clicks (ctrl, meta, shift, middle) still do not call `preventDefault` or push. These are enforced in `components/primitives/Row/Row.tsx:126-134` and untouched, so this is only a pin, but it is cheap.

**S4. `target === current` compares the full query string, and it is the only dedup for a Peek that is already open.**
`app/(roles)/RolesPageClient.tsx:358-359`. `target` is `row.href + listSearch` (canonical list query), `current` is the live `location.search`. If the two ever differ for the same posting (a filter change while the Peek is open, or a slug that the server redirects to a canonical one), clicking the open row pushes a second entry to the same posting instead of being ignored, and that push is a navigation to the already-intercepted `/jobs/...` pathname, the shape the builder says blanks the tree. I did not find a reachable path today (a filter change calls `navigate` with the list URL and leaves the Peek route), so this stays a should. Comparing pathnames only (`row.href` against `window.location.pathname`) would be the more robust guard for the "open row" case, with the search comparison kept for the pending case.

### Notes (no action)

- **E2e determinism.** `q2-double-click-peek.spec.ts` uses fixed `waitForTimeout` in three kinds of place. The 3000 ms window after the double click is justified (the blank state appeared at about 1 s in the repro, so the spec must observe past it). The 30/50/60/80/120 ms waits are the pointer cadence the repro needs to get `click, click, dblclick`. The `waitForTimeout(500)` at the line before `historyAfterOpen` is the only soft one: it lets the Peek's own history writes settle and could be an assertion on `data-peek-keys-ready` or the URL instead. Not worth a round.
- **Cases present.** Other row with a Peek open, same row with a Peek open (history length must be unchanged), no Peek open (at most +1), plus Back and Forward on the other-row case. This covers brief items (a), (b), (c) and leaves (d), reload, untouched.
- **Root cause evidence.** The diff's comment claims the second push to the current intercepted URL replaces the Roles children slot with Next's default. The repro trace in `qa-repro-1.md` shows `push` then two `replace` to the same URL and an unmounted tree, which is consistent with that claim but does not prove it (the two `replace` calls are probably Next's own history sync for a push to the current URL, as it converts a same-URL push into a replace). I could not check the builder's probe output. So the fix is best read as "remove the trigger" and not "fix Next's behaviour": any other path that sends a second same-URL navigation (S1) stays exposed. That is acceptable for this row, but the status note should say so.
- **Answers to the Lead's questions.**
  1. Covered: mouse click, mouse double click, keyboard Enter on the row link (a click event with `button 0`, same handler), and a click while a push is pending. Not covered: J/K, prev/next buttons (S1); browser Back during a pending push is partly covered by the pathname effect (S2); filter changes while pending do not affect it (they write `history.pushState` to the list URL, the pathname then changes or the next commit clears the ref).
  2. Lifecycle: cleared on every pathname change, which covers a commit, a redirect and a close. It can stick only when the pathname never moves (S2). After closing the Peek or after Back the pathname moves, so reopening the same posting works. Untested (S3).
  3. Modified clicks and the unmodified-click condition: untouched (`Row.tsx:126-134`, `RolesPageClient.tsx:347-357`). `preventDefault()` still runs before the early return, so a swallowed second click does not fall through to a native navigation to the full job page.
  4. History: one entry per distinct opened posting. A click on the open row pushes nothing. The spec asserts this.
  5. Tests assert behaviour (push counts and arguments, history length, visible rows and Peek); the e2e is deterministic apart from the note above.
  6. Nothing outside the brief changed.

## Result

ACCEPT. Suggested follow-ups, all backlog-grade: S1 (probe J/K and next-button double press, possible shared guard), S2 (clear pending on popstate), S3 (two unit tests), S4 (compare pathnames for the open-row case).
