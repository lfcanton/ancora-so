# Factory audit

Newest window on top. Auditor: read-only Sonnet agent (F14, J88). All times UTC. "Unverified" means I could not see it from git, files, `ps` or the thread list.

## Window 2026-12-20 22:30 to 2026-12-21 07:20 (second run, the second unattended night)

Read: CLAUDE.md, playbook F1-F18, `docs/status.md`, `docs/reviews/rows.md` acceptances W4b-W13, `git log --stat`, the project thread list (153 with subagents), the metadata of the two archived Leads, the first 30 items of the current Lead d9b3, the last turns of the W11 Builder and the W6 re-review Checker. Builder and Checker contents beyond that are unverified.

### 1. Time
- Eight rows closed in 8.8 h, one commit each within a minute of acceptance (W4b tail 23:05, W5 23:54, W6 01:29, W7 02:44, W8 03:38, W9 04:22, W11 06:00, W13 07:16). Summed agent time is about 8.9 h: the line never idled, human relay about zero, briefs were written a row ahead (W6 and W7 briefs committed while the previous Builder ran).
- Brief to merge (rows.md J88): W5 50 min (no fix); W8 55 (no fix); W9 50; W7 75; W13 75; W6 95; W11 100; W4b 265 (mostly load wait before the window). Build 24-51 min, first Checker 9-38 min, fix 10-42 min.
- 6 of 8 rows were blocked by the first Checker. Fix round plus re-review plus Lead read is about 3 h of the 8.8 h (35%). That is the biggest wait, bigger than the shared-Mac queue was in audit #1 (queue now shows only as W7 Checker 15 min, W13 Checker one slot wait inside 38 min).
- Inside builds, the full e2e (about 6 min, it builds first) is the repeated cost: the W11 Builder ran it four times in 51 min (runs ended 04:44, 04:51, 04:59, 05:05, final 05:12) for test-expectation fixes, although its brief said "start the one full e2e". The J95 rule (targeted specs between, one full run per round) is still undecided and the habit did not follow the brief line.
- Suggested change (M14, a decision): settle J95 O1 now, and put it in the Builder's task line as "at most two full e2e runs per round".

### 2. Context and cost
- Leads: fea6 17:48-01:30 (247 items, 27 runs), 602d 01:30-06:00 (174 items, 23 runs), d9b3 06:00- (53 items). Smaller than last window (334, 312). Rotation at the row boundary both times (see 3). Real tokens unverified (item counts only).
- Biggest threads: W4b Builder 741 items (18:41-22:04, mostly before the window), W11 Builder 381, W6 re-review Checker 306 (a "short" re-review that built, ran the full e2e of 273 and curl probes in 11 min), W4b fix Builder 293, W13 Builder 234, W9 Checker 232.
- Polling (F4): none seen. Lead runs match child completions (zero-second notification runs, then work); d9b3 launched W13, said it would wait for the notification and ended the turn. I read the full item list only for d9b3; fea6 and 602d are inferred from run timing (unverified).
- F3: this session again carries Granola, Notion, Figma, Mobbin and Docs tools (about 300 deferred). A Neon "needs a sign-in" notice opens every session (the repo `.mcp.json`, J90). First-turn context size is not visible to me (unverified).

### 3. Rules broken or drifting
- F2/F6 fixed: both rotations came right after a commit (cd2dbe0 01:29:50, handoff b19d9ab 01:30; c1671ab 06:00:23, handoff eb8e75b 06:00:39) with nothing running. Same side effect as before: the last run of fea6 (01:30:23) and 602d (06:00:55) is `failed` and both are archived.
- F18 holds: clean tree at start, 8 commits, nothing pushed.
- F7: orphan `node scripts/serve-storybook.mjs` (PID 81345, parent 1, up 15 h 55 min, started Dec 20 15:22, cwd this repo). It is the Playwright webServer; `playwright.config.ts` has `reuseExistingServer: !process.env.CI` for it, so later e2e runs adopted it and nothing owns it. Not stopped by me.
- F16: the flake `e2e/roles-page.spec.ts:338` (classic scrollbar) appeared in the W11 fix run and the W13 Builder run and passed on rerun. It is in no backlog item or status line that I found (grepped backlog.md, status.md). It needs an owner.
- D10 Shared Mac: `npm run e2e`, `build-storybook` and `lighthouse` all go through `scripts/with-browser-slot.sh`; Playwright `workers: 2`, vitest `maxWorkers: 2` in config. W11 Builder says its runs were inside one slot. No slot folder is left over. I did not see a bypass; ad hoc probes were curl (unverified for every Checker).
- F10/F11: one worktree (main), rows serial. Builder-to-Checker overlap is about 1 min (W5 23:29 vs 23:30, W6 00:24 vs 00:25, W8 03:26 vs 03:27), no browser work seen.
- M15: no fallback used; executed models match the table (Flash builders, Sonnet Checkers, Sonnet Leads).
- J89: Granola and Notion still present (founder `/mcp` toggle pending, per status).
- `docs/status.md` drift: "Last update ~07:25" while the commit is 07:16 and now is 07:17 (future time, principle 1 again). Line 15 and lesson (e) still say audit #1 "first run due" / "not run", but it ran at 18:41 on Dec 20.

### 4. Machine
- Load at audit 2.12 / 3.17 / 4.49 (guard 8). No `/tmp/svolta-browser.lock*`. No playwright, chromium, next or vitest process of this project. Only the orphan above; two `@opencode/cli` processes (about 600 MB each, up 12 and 6 min) are probably live agent sessions (unverified owner). Worktrees: one. Peak load during the night is unverified (no log).

### 5. Review loops
- No row had a second fix round (W4b, W6, W7, W9, W11, W13: one each, M13 cap held). W5 and W8 passed first time; W9 was closed by a Lead read of wording, W13 too.
- Repeated classes (Q6): (a) false or unproven claim on screen, principle 1: W6-1 "counted", W9-1/2 "live", W11-2 future `verified_at` read as fresh, W13-1 "50-card" label (4 of 6 blocks, plus W8-1 found earlier); (b) stale async or history state: W4b-2, W7-1, W11-1; (c) a boundary bypass: W4b-1 (410 via intercept URL and forged headers), W6-3 unbounded body.

### 6. Top 3 actions
1. **Needs a J decision (J95, already drafted):** full e2e once per round for Builders; until answered the Lead writes "at most two full e2e runs" into every Builder and fix task line.
2. **Lead decides:** add to `docs/briefs/builder-row.md` a "claims on screen" step: the Builder lists every word that says live, sent, counted, checked, measured or a number, with the code flag it comes from; the first Checker keeps the production-build probe. Target: remove the most common block (4 of 6).
3. **Lead decides:** stop PID 81345 by that captured PID at the next quiet point, set `reuseExistingServer: false` for the storybook server in `playwright.config.ts` (as the journeys server already has), and add `roles-page.spec.ts:338` to the backlog as a flaky entry with an owner row.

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
- D10 Shared Mac: wrapper `scripts/with-browser-slot.sh` exists, `npm run e2e` uses it, `playwright.config.ts` has `workers: 2`. The wrapper came with W3a2 (15:01); earlier rows ran browser tests before it existed (the load 11-12 event). The founder's other product runs headless Chromium now (pid 80278) with no `/tmp/svolta-browser.lock*` folder present, so I cannot tell whether it uses the slots (unverified).
- F10: `git worktree list` shows only `main`; rows ran in series. Builder and Checker overlapped about 1 min on W4a (Builder ended 18:21, Checker started 18:20); no browser work involved (unverified).
- M15: no fallback was needed. Executed models match the table: Flash builders, Sonnet checkers on Flash work, gpt-6.2-sol for gates and red-teams.
- `docs/status.md` says "Last update ~18:50", written before 18:42. Small false timestamp (principle 1 spirit).

### 4. Machine
- Load at audit: 3.56 / 5.56 / 6.89 (uptime), 4.51 / 5.40 / 6.71 a minute later. Under the 8 guard.
- Slot locks: none present. Orphaned `playwright`, `chromium` or `next` of this project: none. Processes seen belong to the founder's other product (`scripts/dev.ts` at 3.8 GB, a Playwright headless shell, a journeys script, all under 2 min old). I stopped nothing.
- Worktrees of this repo: one (main). Within budget.

### 5. Review loops
- More than one fix round: Row 8 (3), Row 9 (3), Row 10b (2), W1 (2), W3a2 (2). Others had one (4, 5, 7, 10a, 12, 14, W3s, W3b).
- Repeated classes: (a) focus handling (8 forward Tab, 10a input ref, 12-1 focus stolen, W3s-1 clipped focus ring, W3b-2 focus to body); (b) breakpoint and layout agreement between two parts (10b layout shift, 14-1 reflow, W3a2-1 and W3a2R-1 rail vs sheet widths); (c) flaky or time-dependent tests (8S-1, W3a2-3 wall clock vs fixed fixture, W3a2R-6); (d) false states shown (W3b-1 false suggestion while pending). W3a2R-1 and 10b-round-2 were one-spot musts that needed a whole extra round.
- No row is over the M13 cap by itself; W3a2 and 8/9 are the ones to watch.

### 6. Top 3 actions
1. **Lead decides:** stop `t3_thread_wait` loops. After launching a Builder or Checker, write the status line and end the turn; the child's finish notifies the Lead (F4). Do not rotate a Lead while a Builder runs; rotate right after a commit.
2. **Needs a J decision:** the shared-Mac wait is the biggest cost. Options: lower the load guard's cost by running fix rounds as in section 1, ask the founder's other product to hold its heavy runs while a job-board e2e is queued, or raise the guard above 8 (a money-free, but cross-project, call).
3. **Lead decides:** add a short "usual musts" checklist to `docs/briefs/builder-row.md`: focus after any activation, one source for each breakpoint shared by two components, no wall-clock in tests, never show a state that is pending as final. It targets the repeated classes in section 5.
