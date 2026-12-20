# Factory audit

Newest window on top. Auditor: read-only Sonnet agent (F14, J88). All times UTC. "Unverified" means I could not see it from git, files, `ps` or the thread list.

## Window 2026-12-19 22:30 to 2026-12-20 18:45 (first run, after the first unattended night)

Read: CLAUDE.md, playbook F1-F18, `docs/status.md`, `docs/reviews/rows.md` acceptances, `git log --stat`, the full thread list (338 threads, 111 in this project and window), the start of the Lead thread a009 (35 of 334 items) and the metadata and last turns of the other Lead threads. I did not read the Builder or Checker threads' contents (unverified for anything inside them).

### 1. Time
- About two dozen rows were accepted in 20 h (rows 4-15, W1, lib-57, W2a, W2b, W3s, F0, W1b, W3a1, W3a2, W3b, W4a). The founder was away, so human relay was about zero.
- Recent rows from thread timestamps: F0 23 min build + 5 min check; W1b 28 + 5; W3a1 27 + 7; W3a2 about 2 h 55 (build 39 min, check 17, fix 1 74, re-review 27, fix 2 20); W3b about 2 h 47 (build 57, check 8, fix 1 79, re-review 24); W4a 53 min (build 33, check 21, no fix).
- Biggest wait: browser slot and load guard during fix rounds. `rows.md` says about 1.5 h of W3a2's 4 h and "mostly waiting" in W3b fix 1 (79 min). Status.md records load 8.1 at 18:20 from another project. A fix round with no wait is 20-30 min.
- `rows.md` J88 times for W3a2 (build 11:25, brief to merge about 4 h) are 30-40 min longer than the thread timestamps (builder thread created 12:05, commit 15:01). Likely brief-writing time is included. Unverified.
- Suggested change (M14, a habit): in a fix round, run the changed specs plus lint, typecheck and unit tests, and take the browser slot once for the full e2e at the end of the round, not for each retry.

### 2. Context and cost
- Six Lead threads in the window: Opus 8f09 (312 items, 22:29-), then Sonnet f1f0 (283 items, 3 h), 9a5a (213, 3 h), 909d (293, 5.4 h), a009 (334, 7 h), fea6 (53, running). Item counts, not tokens: the real context size per thread is unverified (the tools do not show it).
- Largest threads: Builder W3a2 fix 1 (421 items), Builder W3b (389), a009 (334), 8f09 (312), Builder W3a2 (301). The two biggest are fix and state rows with many load-guard retries (unverified, from item count only).
- Polling (F4): a009 opened with 8 `t3_thread_wait` calls of 30-45 s in 6 minutes (10:41-10:47) on the F0 Builder, each followed by a reasoning turn, while its own thinking says a builder takes 20 min or more. Whole-window count is unverified.
- Tool surface (F3): the Lead sees 298 deferred tools (ToolSearch result in a009). This audit agent also sees Granola, Notion, Figma, Mobbin and Docs tools.

### 3. Rules broken or drifting
- F18: nothing was committed from 22:30 until baseline `b5f7f57` at 13:36 (380 files, 82k lines, message "mid-row"). About 15 h of rows 4-W1b sat uncommitted. J86 landed at 13:37; since then there is one commit per accepted row (9dc648a 15:01, 337ab8c 17:48, 0355d3c 18:41). Compliant now.
- F2/F6: rotation 909d to a009 happened while the F0 Builder was running. The a009 first message says its completion "notifies the OLD Lead", and the old thread's last run failed at 10:58. Rotation was mid-row.
- Rotation side effect: the last run of 9a5a (05:33), 909d (10:58) and a009 (17:48) ended `failed` ("provider event stream closed") seconds after the launch and archive calls. Harmless so far, but it makes old-thread status unreliable for a later audit.
- J89 launch profile: Granola and Notion tools are present in this session. Either the founder has not toggled them or the SDK ignores the toggle (unverified which). The Haiku thread "Disable claude.ai MCPs per project" (13:37) did not change this for subagents.
- D10 Shared Mac: wrapper `scripts/with-browser-slot.sh` exists, `npm run e2e` uses it, `playwright.config.ts` has `workers: 2`. The wrapper came with W3a2 (15:01); earlier rows ran browser tests before it existed (the load 11-12 event). Svolta runs headless Chromium now (pid 80278) with no `/tmp/svolta-browser.lock*` folder present, so I cannot tell whether svolta uses the slots (unverified).
- F10: `git worktree list` shows only `main`; rows ran in series. Builder and Checker overlapped about 1 min on W4a (Builder ended 18:21, Checker started 18:20); no browser work involved (unverified).
- M15: no fallback was needed. Executed models match the table: Flash builders, Sonnet checkers on Flash work, gpt-6.2-sol for gates and red-teams.
- `docs/status.md` says "Last update ~18:50", written before 18:42. Small false timestamp (principle 1 spirit).

### 4. Machine
- Load at audit: 3.56 / 5.56 / 6.89 (uptime), 4.51 / 5.40 / 6.71 a minute later. Under the 8 guard.
- Slot locks: none present. Orphaned `playwright`, `chromium` or `next` of this project: none. Processes seen belong to the svolta project (`scripts/dev.ts` at 3.8 GB, a Playwright headless shell, a journeys script, all under 2 min old). I stopped nothing.
- Worktrees of this repo: one (main). Within budget.

### 5. Review loops
- More than one fix round: Row 8 (3), Row 9 (3), Row 10b (2), W1 (2), W3a2 (2). Others had one (4, 5, 7, 10a, 12, 14, W3s, W3b).
- Repeated classes: (a) focus handling (8 forward Tab, 10a input ref, 12-1 focus stolen, W3s-1 clipped focus ring, W3b-2 focus to body); (b) breakpoint and layout agreement between two parts (10b layout shift, 14-1 reflow, W3a2-1 and W3a2R-1 rail vs sheet widths); (c) flaky or time-dependent tests (8S-1, W3a2-3 wall clock vs fixed fixture, W3a2R-6); (d) false states shown (W3b-1 false suggestion while pending). W3a2R-1 and 10b-round-2 were one-spot musts that needed a whole extra round.
- No row is over the M13 cap by itself; W3a2 and 8/9 are the ones to watch.

### 6. Top 3 actions
1. **Lead decides:** stop `t3_thread_wait` loops. After launching a Builder or Checker, write the status line and end the turn; the child's finish notifies the Lead (F4). Do not rotate a Lead while a Builder runs; rotate right after a commit.
2. **Needs a J decision:** the shared-Mac wait is the biggest cost. Options: lower the load guard's cost by running fix rounds as in section 1, ask svolta to hold its heavy runs while a job-board e2e is queued, or raise the guard above 8 (a money-free, but cross-project, call).
3. **Lead decides:** add a short "usual musts" checklist to `docs/briefs/builder-row.md`: focus after any activation, one source for each breakpoint shared by two components, no wall-clock in tests, never show a state that is pending as final. It targets the repeated classes in section 5.
