# Weekly report (row D20, AC-M4, AC-P5, architecture §6)

`npm run report` prints the weekly report of the pipeline as Markdown (`-- --json` for the JSON). It reads one database in one read-only transaction and writes nothing. `-- --freshness <file>` adds the freshness sample of `npm run freshness` (row D22, `pipeline/freshness/`): the file is validated, a sample from another week or older than 8 days reads `unavailable: stale sample`, a file that was read and is not a result reads `unavailable: malformed freshness file`, a file that could not be read (missing, too big, not JSON) reads `unavailable: freshness file could not be read`, and no figure is ever taken from either.

| File | What it is |
|---|---|
| `build.ts` | `buildReport(input)`: pure; every figure from the input, or an `unavailable` slot with its reason. |
| `render.ts` | `renderMarkdown(report)`: pure; plain English, short tables, every reason on the page. |
| `window.ts` | `computeWindow(now, weekStart?)`: pure; the week is 168 ELAPSED hours, the counters are whole UTC days. |
| `load.ts` | `loadReportInput(client, { now, weekStart, monthlyCostEur })`: one `REPEATABLE READ, READ ONLY` transaction in UTC, `jb.as_of` = the report clock, one savepoint per section; a section that fails is `{ ok: false, code }`. |
| `env.ts` | `parseReportEnv(env, args)`: `DATABASE_URL`, `ALLOW_REMOTE_DB=1`, `REPORT_NOW`, `REPORT_MONTHLY_COST_EUR`, `--json`. |
| `testing/` | Hand-made inputs, SQL fixtures, the goldens of the renderer. |

Rules: a number is a table figure or `unavailable: <why>`, never a zero made up; a ratio with no denominator is unavailable; a failed section says `error: <SQLSTATE>` and the others render; a question whose section failed is `unchecked`, never "fine". No URL, title, hash or id of a person is printed (counts, ages, and the board id and attempt id an operator needs to act). The money figures are the spend guard's own (`statusFromRows`, the statement of `status`), and the growth figures the purge's own (`pipeline/retention/growth.ts`).

What feeds the `unavailable` slots: D16 (drained counters), D17 (Actions minutes, disabled workflows, rows purged, the delivery, and the weekly `--freshness` file), D14b (snapshot publish), backlog 147 (coverage). The freshness slot is fed by D22 and stays `unavailable` until a file is passed.

**Converging boards (row D27d).** A big board fetched a slice at a time ends each run as `failed` / `details_deferred`; that is not an outage. The Boards section has a "Converging boards" table per source (boards, stalled, details still owed where known, from the `error` text of the fetch rows: `details_deferred added=A owed=N stored=K`, `A` the postings newly completed, `N+` a floor) and ONE needs-a-human line per source whose boards are STALLED (at least two capped runs in the last 24 h and the latest two both made no progress: each added nothing, or `owed` did not fall and `stored` did not grow since the run before). A converging board is one with a capped run in the last 24 h and no healthy fetch since. The marker and the grammar are copied in `constants.ts` and pinned against the classifier's text (`convergingConstants.test.ts`); one added statement (`HEALTHY_STATEMENTS` 41). The Fetches table is unchanged: a capped run still counts as a failed fetch there.
