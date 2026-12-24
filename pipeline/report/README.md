# Weekly report (row D20, AC-M4, AC-P5, architecture §6)

`npm run report` prints the weekly report of the pipeline as Markdown (`-- --json` for the JSON). It reads one database in one read-only transaction and writes nothing.

| File | What it is |
|---|---|
| `build.ts` | `buildReport(input)`: pure; every figure from the input, or an `unavailable` slot with its reason. |
| `render.ts` | `renderMarkdown(report)`: pure; plain English, short tables, every reason on the page. |
| `window.ts` | `computeWindow(now, weekStart?)`: pure; the week is 168 ELAPSED hours, the counters are whole UTC days. |
| `load.ts` | `loadReportInput(client, { now, weekStart, monthlyCostEur })`: one `REPEATABLE READ, READ ONLY` transaction in UTC, `jb.as_of` = the report clock, one savepoint per section; a section that fails is `{ ok: false, code }`. |
| `env.ts` | `parseReportEnv(env, args)`: `DATABASE_URL`, `ALLOW_REMOTE_DB=1`, `REPORT_NOW`, `REPORT_MONTHLY_COST_EUR`, `--json`. |
| `testing/` | Hand-made inputs, SQL fixtures, the goldens of the renderer. |

Rules: a number is a table figure or `unavailable: <why>`, never a zero made up; a ratio with no denominator is unavailable; a failed section says `error: <SQLSTATE>` and the others render; a question whose section failed is `unchecked`, never "fine". No URL, title, hash or id of a person is printed (counts, ages, and the board id and attempt id an operator needs to act). The money figures are the spend guard's own (`statusFromRows`, the statement of `status`), and the growth figures the purge's own (`pipeline/retention/growth.ts`).

What feeds the `unavailable` slots: D16 (drained counters), D17 (Actions minutes, disabled workflows, rows purged, the delivery), D14b (snapshot publish), D22 (freshness sample), backlog 147 (coverage).
