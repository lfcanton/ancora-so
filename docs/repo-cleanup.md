# Public-repository cleanup report (J147 O1, step L1-2)

Report only. Nothing was changed, committed, pushed or fetched; no network request was made. Scan date 2026-12-25, working tree at `fea746a` plus uncommitted changes. This file deliberately **does not repeat** the personal values it reports (names, emails, phone numbers, ids): it gives file and line, so that the report itself is safe to publish.

Scope facts: `main` has **139** commits (the brief said 138), `git log --all` has **1,547**; the extra 1,408 commits live under `refs/t3/orchestration-v2/*` (1,409 local-only checkpoint refs written by T3 Code, not branches). `origin/main` has only **38** commits (last: `12cc005`, 2026-12-21); the other 101 commits on `main` were never pushed. `git ls-files` lists 1,791 files; the tracked tree is about 25 MB and the pack 5.7 MB.

## (a) Verdict

**Safe to open after the listed actions; blocked until then by 2 blockers.** C-1 is a third party's personal data (named recruiters with work emails and mobile numbers) inside recorded Recruitee samples, present in the tree and in the local history; C-2 is CC BY 4.0 place data redistributed with no attribution or notice in the repo. **No real secret was found** (tree, `main` history, or the 1,408 checkpoint commits): the only credential-shaped strings are the fake `hunter2`/`pw`/`TOP-SECRET-PW` test URLs.

## Scan log (commands that were run)

`S` is the session scratchpad. `allpatch.txt` = `git log --all -p` (909 MB), `mainpatch.txt` = `git log main -p` (24 MB).

| # | Question | Command | Result |
|---|---|---|---|
| 1 | Token shapes in every commit | `grep -aEo 'sk-ant-…\|gh[pousr]_…\|github_pat_…\|vercel_blob_rw_…\|npg_…\|AKIA…\|eyJ….eyJ….…\|xox[baprs]-…\|sk-[A-Za-z0-9]{32,}\|AIza…' $S/allpatch.txt` (and again on `mainpatch.txt`) | 0 matches |
| 2 | Private key blocks | `grep -ac -e '-----BEGIN [A-Z ]*PRIVATE KEY' $S/allpatch.txt` | 0 |
| 3 | Connection strings | `grep -aEo 'postgres(ql)?://[^ "'"'"'`<>)]+' $S/allpatch.txt \| sort \| uniq -c` | only fake: `u:hunter2@…`, `u:pw@…`, `svc:TOP-SECRET-PW@ep-cool-lake.example…`, `localhost`, `evil.example` |
| 4 | Secret assignments | `grep -aEn '^\+.*[A-Z_]*(KEY\|TOKEN\|SECRET\|PASSWORD)…\s*[:=]\s*["'"'"']?[A-Za-z0-9+/_=-]{24,}' $S/allpatch.txt` and a quoted variant on `mainpatch.txt` | only `REGISTRY_KEY = '__ancoraE2eSeamRegistryV1__'` and CSS constants |
| 5 | Vendor ids and hosts | `grep -aEo 'prj_…\|team_…\|ep-…-…-[0-9]{6,}\|<neon-project-id>-[0-9]+\|…vercel.app\|…public.blob.vercel-storage.com\|…upstash.io' $S/mainpatch.txt` | only the Neon project id (31 hits, see C-5) |
| 6 | Env-like files ever added | `git log --all --diff-filter=A --name-only --format= \| sort -u \| grep -iE 'env\|cred\|secret\|key\|token\|\.pem\|\.neon\|vercel\|pgdata\|\.mcp\|id_rsa\|…'` | only source files named `env.ts`/`tokens.*` and **`.mcp.json`** (tracked, C-5). Never any `.env*`, `.neon`, `.vercel`, `.pgdata`, `.pem` |
| 7 | Files only in checkpoint refs | `git log --all --name-only --format= \| sort -u` vs `git log main …`, `comm -13` | 23 paths: 11 Mobbin `docs/references/*.jpg`, `.vitest/json/output.json`, early file versions (C-12) |
| 8 | Working tree and uncommitted files | `git ls-files -m -o --exclude-standard \| xargs grep -IEl 'sk-ant-\|ghp_\|github_pat_\|vercel_blob_rw_\|npg_\|AKIA…\|BEGIN … PRIVATE KEY'` | only this report's brief (it names the patterns) |
| 9 | Emails in tracked text | `git grep -nIEo '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' -- . ':!package-lock.json' \| awk -F: '{print $NF}' \| sort \| uniq -c` | public: `hello@ancora.so` (26), `alerts@ancora.so`; fake test emails; **third-party: C-1** |
| 10 | Founder, paths, machine, vaults | `git grep -nIiE "the founder's macOS user"`; `git grep -IlE '/Users/<user>'`; `git grep -nIiE 'obsidian\|\bvault\b'`; `git grep -nIiE 'svolta'`; `git grep -nIiE 'granola\|notion'`; `git grep -nIE '[0-9a-f]{8}-[0-9a-f]{4}-…' -- docs CLAUDE.md` | C-3, C-4, C-8 to C-11 |
| 11 | Authors | `git log --all --format='%an <%ae>' \| sort \| uniq -c` | 139 commits full name + local-hostname email; 1,408 `T3 Code <…noreply…>` (C-4) |
| 12 | Samples: size and personal data | `xargs grep -IEo` (emails, `mailto:`, phone shapes, "contact … First Last", keys such as `recruiter`, `owner`, `author`, `hiring…`) over the 375 sample files (`$S/samplefiles.txt`: `docs/briefs/*-samples`, `eval`, `seed`, `lib/data/fixtures`, `pipeline/**/fixtures`) | C-1; Pinpoint `reporting_to` is a job title, not a person (the adapter never stores it) |
| 13 | History facts | `git rev-list --count main`, `… origin/main`, `git for-each-ref`, `git merge-base --is-ancestor <commit> origin/main`, `git rev-list --objects main \| git cat-file --batch-check` | 139 / 38 / 1,409 t3 refs; the Recruitee samples are **not** on origin; largest blob is `cities.tsv` (3.2 MB) |
| 14 | Public-file inventory | `ls LICENSE* SECURITY* CONTRIBUTING* CODE_OF_CONDUCT* .github`; `git ls-files .claude .storybook skills-lock.json` | only `.github/workflows/ci.yml` exists |

Not scanned by tool: `gitleaks`, `trufflehog` and `git-filter-repo` are not installed (no entropy scan; see (e)).

## (b) Findings

Severity: **blocker** = must be fixed before the repo is public. **should** = before launch. **note** = no action or a founder choice.

| Id | Sev | Where | What | Recommended action |
|---|---|---|---|---|
| C-1 | **blocker** | `pipeline/adapters/recruitee/fixtures/real-board.json`, `…/synthetic-truncated.json`, `…/synthetic-schema-array-root.json`, `docs/briefs/row-d8c-samples/list.sample.json` (lines in (c)); in history since `39e9f8e` (2026-12-23, local only) | Real Dutch job descriptions name 3 recruiters (first and last name) with their work email and, for 2 of them, a mobile number; a 4th address is a shared recruiting mailbox. Also about a dozen `job.<code>@aaff.recruitee.com` apply addresses (role mailboxes, not personal: keep). Third-party personal data, not needed by any test (no `.ts` file asserts on the names, numbers or addresses). | Replace names, personal emails and phones with neutral placeholders in the four files (keep the sentence shape so description tests still pass); scrub the same strings from history (d). |
| C-2 | **blocker** | `pipeline/fields/places/cities.tsv` (3.2 MB, 1 file); `/about` credits it but the repo has no notice | GeoNames data is CC BY 4.0: redistribution requires attribution, a link, a licence link and a change note. The site page carries credit; the repository copy carries none (no `NOTICE`, no header, no `README` in `pipeline/fields/places/`). | Add `NOTICE` (or `THIRD_PARTY.md`) at the root and `pipeline/fields/places/README.md` with the GeoNames credit, `https://www.geonames.org/`, the CC BY 4.0 link and "filtered/reformatted by ancora". Wikidata (CC0) is not in the repo yet. |
| C-3 | should | 209 files, 224 lines: 206 files under `docs/briefs/`, plus `docs/reviews/gate-b.md:3`, `docs/reviews/gate-c.md:7-16,20-23`, `docs/reviews/rows.md:5401-5403`; present in the baseline snapshot and every later brief | Absolute home path with the founder's macOS user (`/Users/<user>/Code/job-board`) in agent briefs and review links. Also reveals the local layout (`~/Code/job-board-refs/`). | Replace `/Users/<user>/Code/job-board` by `.` (relative) or `<repo>`; scrub the same string from history (d). |
| C-4 | should | git history: 139 commits by "Luis Fernando Cantón" with a local-hostname email (`<user>@<MacBook-name>.local`) | Machine name and a non-routable email in every commit. The full name is already public by design (`lib/site.ts` controller details, J106), so only the email is the issue. J104 already flagged this. | Founder decision (see (d)): rewrite the email to a GitHub noreply address with `--mailmap`, or accept it. |
| C-5 | should | `.mcp.json:5` (tracked since the first commit that added it); Neon project id also in `docs/briefs/row-l1.md:11`, `docs/briefs/row-s2.md:11`, `docs/decisions.md:98` (J90, also the org id and the project name "svolta"), `docs/research.md:515`, `docs/status.md:66` | The Neon project id (not a credential) plus, in three docs, the Neon org id and the fact that the ancora project lives in the founder's other product's account. Useful to a targeting attacker only together with a leaked key; also couples the two products publicly. | `git rm --cached .mcp.json`, add it to `.gitignore`, commit `.mcp.json.example` with `projectId=<your-project-id>`. Replace the ids in the five docs by `<neon-project-id>` / `<neon-org-id>`. Scrub history. Consider a separate Neon project for ancora (open since J90). |
| C-6 | should | Recorded real feed samples: `docs/briefs/row-d{7,8a,8b,8c,8d,26a,26b,28a,28b}-samples/` (63 files, 560 KB) and `pipeline/adapters/*/fixtures/real-*` plus derived `synthetic-*` copies (about 500 KB real, 203 synthetic files, 1.3 MB for adapters in total) | Real job titles, descriptions, company names and salaries copied from 9 vendors' public feeds. The `docs/briefs` samples duplicate the adapter fixtures. `docs/research.md` §2.1a: no ATS publishes terms covering third-party use of its feed; Lever says "may be scraped" but its jobs site declares `ai-train=no`; we are not a customer. Copying description text into a public repository conflicts with J3 ("link out, don't copy") in spirit, and the permission is unverified. | Per-directory table below. Minimum: remove the duplicate `docs/briefs/*-samples/` text bodies (keep `*.headers.txt`), and shrink every `real-*` description to a few postings or a short excerpt. Founder decision J-coded. |
| C-7 | should | `.claude/skills/neon/` (11 files, 84 KB: `SKILL.md` + `references/*.md`), `skills-lock.json` | Verbatim third-party skill (source `neondatabase/agent-skills`, commit pinned in the lock). No licence file is present in the copy; upstream licence **unverified**. It is reinstallable from the lock file. | `git rm -r --cached .claude/skills/neon`, add `.claude/skills/` to `.gitignore`; keep `skills-lock.json` (it holds only a commit hash and source name). Scrub the folder from history if the licence cannot be confirmed. |
| C-8 | should | `docs/status.md:63,66,73-75,79` | Operational handoff: team slug, account layout and secret variable names (`:66`), "revoke the Vercel token" todo (`:63`), "founder asleep" overnight protocol (`:73-75`), the T3 project id (`mcp:<uuid>`, `:79`). No secret, but it describes the owner's accounts and routine. | Redact those lines (`<team>`, `<project-id>`) or exclude `docs/status.md` from the public tree and keep it local. Add a guard (C-14). |
| C-9 | should | `docs/decisions.md:72` (J63: private "Svolta (Personal)" project and vault), `:98` (J90: ids, project named "svolta"), `:102` (J94: local brand folder path, Figma/EUIPO notes), `:112` (J104: author email, hostname), `:113` (J105: Vercel token flow), `:114` (J106: says he supplied a postal address; the address itself is not in the repo) | The decisions log is the project's history and a useful public document, but those six rows expose personal context and a token process. | Redact the ids, the vault and path wording, and the hostname in those rows; keep the decision text. The rest (founder quotes in Spanish about taste and scope) is the project's voice: keep. |
| C-10 | should | `docs/briefs/README.md:10` (provider account id `codex_<uuid>` and "ChatGPT - Personal"), `docs/brand/brand-spec.md:16` (a colleague's first name) | Personal account label and a third party's first name. | Replace with `<codex-provider-id>` and "the sister brand's designer". |
| C-11 | should | `docs/decisions.md:24,29,35,36,68,100,102`, `docs/taste.md:9,27,44`, `docs/concept.md:27`, `docs/backlog.md:103,115`, `docs/spec.md:144,256`, `docs/architecture.md:22`, `docs/brand/brand-spec.md:5,16`, `docs/reviews/phase2-redteam.md:40`, `docs/reviews/factory-audit.md:34,74,84`, `CLAUDE.md:45,48` | The repo says openly that ancora is the "sister brand" of the founder's other product svolta (J16, J27), that he wants this search to live inside it (`docs/backlog.md:103`), and that the two share a Mac. | **Founder choice** (coded J-decision): keep (brand story), or genericise to "the founder's other product". `.gitignore:42` and `scripts/with-browser-slot.sh:21` (the `/tmp/svolta-browser.lock` slot name) are technical and fine. |
| C-12 | should | local refs `refs/t3/orchestration-v2/*` (1,409) | 1,408 checkpoint commits hold early copies of 23 paths that are not in `main`, including 11 licensed Mobbin screenshots (`docs/references/*.jpg`; J8 says they stay out of git). They are not pushed today (`origin` only has `main`) but `git push --mirror` or `--all`-style tools that include non-branch refs would publish them. No secret regex matched in them. | Never `push --mirror`. Publish from a fresh clone of the cleaned `main` only (a normal `git clone` does not carry `refs/t3`). After the cleanup, `git ls-remote origin` must list only `refs/heads/main`. Optionally delete the refs. |
| C-13 | should | repo root, `.github/` | No `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, issue or PR templates, `CODEOWNERS`, Dependabot config. `README.md` is 10 lines, still titled "Job Board", and has no product link, status, licence or contact. | Section (e) below. |
| C-14 | should | `.github/workflows/ci.yml` | See "Actions" below: no `permissions:`, tags not pinned to SHAs, `push:` on every branch plus `pull_request:` (double runs), no `concurrency`. | Section "Actions". Add a guard step (grep for `/Users/`, `<neon-project-id>`, `org-`, `@aaff.nl`, `mcp:` ids) so redactions do not regress. |
| C-15 | note | `lib/site.ts:33`, `app/about/page.test.tsx:235,249`, `lib/site.test.ts:24`, `e2e/about.spec.ts:72,96`, `docs/reviews/rows.md:3367` | The founder's legal name is published on purpose (privacy-notice controller details, J106 O1); `postalAddress` is `null` and no address appears anywhere in the tree or history (checked). | Keep. Revisit only if J106 changes. |
| C-16 | note | whole repo | No text from any Obsidian vault or private note system is in the repo. The only hits are the prohibition in `CLAUDE.md:30` and the J63 row (C-9). No thread titles; one T3 project id (C-8). Granola and Notion appear only as instructions (`CLAUDE.md:77`, `docs/reviews/factory-audit.md`) or as company names in sample data. | None. |
| C-17 | note | `eval/` | The gold files `eval/gold/dev.jsonl` and `test.jsonl` are **empty** (0 bytes); `contaminated.json` holds ids only; description excerpts are kept private by design (`docs/architecture.md` AC-Q3). `lib/data/fixtures/sample.ts` and `prototypes/data*.js` are fictional ("No real company or posting"). | Keep. |
| C-18 | note | `docs/playbook.md` | Read in full for markers (names, paths, tokens, accounts, hosts): none. It is the generic playbook and **safe to publish**. It has 19 uncommitted lines; publish whatever the founder decides to commit. | Keep (read-only, per CLAUDE.md). |
| C-19 | note | `docs/research.md` (15 Mobbin links), `docs/reviews/rows.md` (1.4 MB, 8,072 lines) | Mobbin entries are links only, as J8 intends. `rows.md` is the review log: large, repetitive (about 1.4 MB per version), but no secret. | Keep. Consider splitting later. |

### Samples: size, content, recommendation per directory (C-6)

Third-party text carried: about 1.1 MB of real vendor payloads (560 KB in `docs/briefs/*-samples`, 500 KB in `real-*` fixtures; the 203 `synthetic-*` files are edited copies of the real postings, about 800 KB more). Personal data of a person: **only the Recruitee set (C-1)**; no other sample matched email, phone or "contact First Last" patterns. Teamtailor feeds carry office addresses (`tt:address`, `tt:zip`): business addresses, not personal.

| Directory | Size | Carries | Recommendation |
|---|---|---|---|
| `docs/briefs/row-d{7,8a,8b,8c,8d}-samples/` | 4 dirs ≈ 450 KB | full-description list bodies and `titles.sample.json`; read by tests (`pipeline/fields/places/places.test.ts:136-150`, `pipeline/runner/runShard.db.test.ts:178`, `pipeline/runner/testing/lever.ts:5`) | **Shrink**: keep `titles.sample.json` (titles and places only), keep every `*.headers.txt`, cut `list.sample.*` to 3 to 6 postings with descriptions trimmed to about 300 characters, and fix the three readers. Do not just delete: the tests read them. |
| `docs/briefs/row-d{26a,26b,28a,28b}-samples/` | ≈ 270 KB | list and detail bodies, headers | **Remove from the tree** (duplicates of `pipeline/adapters/{workable,teamtailor,pinpoint,workday}/fixtures`; only comments point to them). Keep headers files if a comment cites them. |
| `pipeline/adapters/*/fixtures/real-*` | ≈ 500 KB | the capture each adapter test needs, plus `*-404` evidence | **Keep, shrunk**: descriptions truncated to a short excerpt; keep structure, field names, status and header files (they are evidence, not content). Recruitee: C-1 first. |
| `pipeline/adapters/*/fixtures/synthetic-*` | 203 files | edits of the real postings | Keep, but rebuild from the shrunk real files so no full real description survives. |
| `seed/boards.json`, `seed/proposed-boards.json` | 91 KB | company names, public domains, board slugs, evidence strings | Keep (public facts; `approvedBy: agent`). The `evidence` strings cite sample paths: update if directories move. |
| `eval/` | 256 KB (code, empty gold) | ids only | Keep. |
| `lib/data/fixtures/sample.ts`, `prototypes/` | 55 KB, 344 KB | fictional | Keep. |

Whether publishing conflicts with J3 and the vendor terms: J3 is about what the product shows users, so test fixtures do not break it, but a public archive of full postings is a copy of third-party text with no stated permission (`docs/research.md` §2.1a says "none permits, none forbids", not legal advice, J102 legal review still open). Trim to the minimum the tests need; that makes the question moot.

## Actions on GitHub: public-repo safety (`ci.yml`)

Read in full (`.github/workflows/ci.yml`, 41 lines, one job `check`).

- **Triggers:** `push:` (every branch of this repo, including a contributor's branch if they have push rights) and `pull_request:` (every PR, including from forks). For a fork PR GitHub runs the workflow from the fork's merge ref with a read-only `GITHUB_TOKEN` and **no secrets**; the first run of a first-time contributor needs maintainer approval (default repository setting; **unverified here**, check Settings, Actions, General). It runs `npm ci`, lint, typecheck, vitest, Storybook build, Playwright e2e, Lighthouse: arbitrary code from the PR executes on a runner (tests, build scripts, `package.json` hooks). Acceptable only because the runner is ephemeral and holds nothing.
- **Secrets such a run could read today:** none; the file references no `secrets.*` and the repository has none yet (S1a "Actions secrets" still open in `docs/status.md`). Env vars the tests set (`DATABASE_URL` etc.) are local `pg-local`/fake.
- **Gaps:** no `permissions:` block (the token then gets the repo default, **unverified**); `actions/checkout@v4`, `setup-node@v4`, `upload-artifact@v4` pinned by tag, not by SHA; no `concurrency` (a PR branch push runs twice: `push` and `pull_request`); no `timeout-minutes`; artifacts upload `test-results/lighthouse` on `always()` (public repo: artifacts of public PRs are readable by anyone: check the Lighthouse report holds nothing private; it is built from fixtures).
- **Rules for the D17 workflows (ingest, scan, report, purge, discover) in a public repo:**
  1. Top-level `permissions: {}` (or `contents: read`) and raise it per job only where needed.
  2. Scheduled and `workflow_dispatch` workflows only; never `pull_request` or `pull_request_target` for anything that touches a secret. **Never `pull_request_target` with a checkout of the PR head**, and never `workflow_run` that downloads and runs fork artifacts with secrets.
  3. Secrets (`DATABASE_URL`, `BLOB_READ_WRITE_TOKEN`, the Anthropic key, `KV_*`) live in a **GitHub Environment** (e.g. `production`) with required reviewers or a branch rule, never in repository-level secrets that fork-triggered jobs could see.
  4. `ALLOW_REMOTE_DB=1` and any `--live` network flag only in the job steps that need them, never in the CI job; the CI job must stay on `pg-local`.
  5. Pin every third-party action to a full commit SHA (Dependabot `github-actions` ecosystem keeps them current); no `curl | sh`.
  6. Protect `main` (PR required, required status check `check`, no force push, admins included once the rewrite is done); restrict who can run workflows with secrets to the default branch.
  7. No `echo` of env or `set -x` in jobs with secrets; no caching of anything under `.env*`; `GITHUB_TOKEN` writes (bot commits) only in the one job that needs them.
  8. Scheduled workflows are disabled after 60 days without repo activity (`docs/research.md` §6.1, row 5e): the weekly report must flag it.
- **Budget:** public repositories on standard runners are free (`docs/research.md` §6.1 rows 5a, 5c, 5d; §6.3: "Public: free"); limits readable there: 20 concurrent jobs, 6 h per job, `GITHUB_TOKEN` 1,000 API requests an hour per repo, cron minimum 5 min. `docs/architecture.md:271` plans about 25,000 min a month in total (22,320 for ingest), so everything but ingest, CI included, gets about 2,700 min. The current `ci.yml` has no measured duration (**unverified**: "CI steps have never run", `docs/status.md`; the local e2e alone was 4.8 min, `docs/reviews/rows.md:2303`). At an assumed 15 to 25 min a run, the factory's ~15 commits a day, each run twice (push + PR), would be 450 to 750 min a day if everything is pushed: free of charge, but past the planning figure and into the 20-concurrent-job limit when the 12 daily ingest runs overlap. Fix: `push:` only on `main`, `concurrency` with `cancel-in-progress`, and split the Lighthouse step to `main` only.

## (e) Public-facing files: minimum set and licence (recommend, do not write)

Today: `README.md` (10 lines: title "Job Board", scripts table). Missing: `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `.github/ISSUE_TEMPLATE/*`, `.github/pull_request_template.md`, `NOTICE`.

Minimum before opening: (1) `LICENSE`; (2) `README.md` renamed to **ancora**, with what it is (one paragraph), link to `ancora.so`, status ("under construction"), how to run, how data flows (links out, no copy), licence and contact `hello@ancora.so`; (3) `NOTICE` (C-2); (4) `SECURITY.md` ("report privately to `hello@ancora.so`; no bounties"); (5) `CONTRIBUTING.md` with the one flow J12 promises (add a company by pull request to `seed/boards.json`: schema, evidence, no scraping beyond `docs/research.md` rules, no personal data in fixtures) and the "agents work here" note; (6) one issue template "Suggest a company" and one "Bug"; (7) `CODE_OF_CONDUCT.md` (Contributor Covenant) can wait until the first outside contributor.

Licence for a public side project (**coded founder decision, J-code to assign by the Lead**):

| Option | Consequence |
|---|---|
| **MIT** (recommended default) | Anyone may copy, fork and run a competing board, commercially, with attribution; simplest for contributors and for the J12 community PRs; no patent grant; the ancora name and logo are **not** covered (say so in the README; trademark check at EUIPO is open since J94). Third-party data keeps its own licence (`NOTICE`). |
| **AGPL-3.0** | Anyone who runs a modified version as a public service must publish their changes; deters closed clones, but many companies and some contributors avoid it, and it complicates a future dual-licence or sale. |
| (no licence) | All rights reserved: people may read and fork only within GitHub, and outside contributions are legally unclear. Not recommended for a repo meant to take PRs. |

## (c) Exact paths and line ranges for a Builder

Line numbers are from the working tree at scan time (re-check with the grep shown before editing). **Do not commit any file that contains the literal personal values.**

**C-1 (blocker).** Find the exact lines with `grep -nE 'mailto:[^"\\ ]+@aaff\.nl|[A-Za-z.]+@aaff\.nl|\b06( [0-9]{2}){4}' <file>` (these are the recruiter names, addresses and numbers; do not copy them elsewhere):

| File | Lines |
|---|---|
| `pipeline/adapters/recruitee/fixtures/real-board.json` | 25, 132, 189, 254, 411, 455, 513, 557 |
| `docs/briefs/row-d8c-samples/list.sample.json` | 25, 132, 189, 254, 411, 455, 513, 557 |
| `pipeline/adapters/recruitee/fixtures/synthetic-schema-array-root.json` | 24, 131, 188, 253 |
| `pipeline/adapters/recruitee/fixtures/synthetic-truncated.json` | 1 |

Replace "contact … <First Last>, onze (regio) recruiter, via <email> of <phone>" by "contact … onze recruiter, via recruiter@example.invalid of 06 00 00 00 00" (both the visible text and the `mailto:`); keep the rest of each line byte-identical. Run `npx vitest run pipeline/adapters/recruitee --maxWorkers=2` afterwards. The shared recruiting mailbox is also a team address: replace it too. Keep the `job.<code>@aaff.recruitee.com` role addresses unless the founder prefers neutral ones.

**C-2.** New `NOTICE` at root; new `pipeline/fields/places/README.md`. Source of the wording: `app/about/page.tsx:157-170`.

**C-3.** `git grep -Il '/Users/<user>'` lists all 209 files; replace every `/Users/<user>/Code/job-board` with `.` (it appears as a link target in `docs/reviews/gate-c.md:7-16,20-23`, `docs/reviews/gate-b.md:3`, `docs/reviews/rows.md:5401-5403` and as "repo …" in the first line of each brief). Leave `pipeline/classifier/rules.versioning.test.ts:176` (`/Users/<user>/…` is a test string).

**C-5.** `.mcp.json` (whole file: untrack, ignore, add `.mcp.json.example`); `docs/briefs/row-l1.md:11`, `docs/briefs/row-s2.md:11`, `docs/decisions.md:98`, `docs/research.md:515`, `docs/status.md:66`: replace the project id by `<neon-project-id>` and the org id (in `row-l1.md:11` and `decisions.md:98`) by `<neon-org-id>`; in `decisions.md:98` also remove "name \"svolta\"".

**C-6.** Shrink or remove per the directory table; update `pipeline/fields/places/places.test.ts:136-150`, `pipeline/runner/runShard.db.test.ts:178`, `pipeline/runner/testing/lever.ts:5`, the comments citing `docs/briefs/row-d*-samples/` in `pipeline/adapters/*/` (`ashby.test.ts:24`, `notFound.test.ts:65`, `personio/notFound.ts:5`, `personio/testing/support.ts:20,28`, `pinpoint/notFound.ts:2`, `pinpoint/testing/support.ts:19`, `recruitee/notFound.ts:4`, `recruitee/notFound.test.ts:16`), the READMEs in `pipeline/adapters/{ashby,greenhouse,lever}/fixtures/` and the `evidence` strings in `seed/boards.json`.

**C-7.** `git rm -r --cached .claude/skills/neon`; add `/.claude/skills/` to `.gitignore`.

**C-8.** `docs/status.md`: lines 63, 66, 73-75, 79 (redact), or untrack the file.

**C-9.** `docs/decisions.md`: lines 72, 98, 102, 112, 113, 114 (redact ids, vault and path wording, hostname, token flow).

**C-10.** `docs/briefs/README.md:10`; `docs/brand/brand-spec.md:16`.

**C-11.** Founder's choice; lines listed in (b).

**C-13/C-14.** New: `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `.github/ISSUE_TEMPLATE/{company.yml,bug.yml}`, `.github/pull_request_template.md`, `.github/dependabot.yml` (npm, github-actions); rewrite `README.md`; edit `.github/workflows/ci.yml` (top-level `permissions: contents: read`, `on: { push: { branches: [main] }, pull_request: {} }`, `concurrency`, SHA pins, `timeout-minutes`).

## (d) Does history need rewriting?

**Yes, if the founder wants C-1, C-3, C-4, C-5 and C-7 gone from what is published.** C-1 is in the history from `39e9f8e` onward (local only), C-3 from the early briefs onward, C-4 in every commit, C-5 from the first commit that added `.mcp.json`, C-7 from `.claude/skills/neon` onward. A cleanup commit on top would leave all of it one `git show` away. No secret needs a rewrite (none exists).

A rewrite changes every commit id from the first affected commit on; it needs the founder's explicit approval and a decision on which path to take:

| Path | What it does | Cost |
|---|---|---|
| **A. Rewrite, publish to a new repo (recommended)** | In a fresh clone of local `main`: `git filter-repo --invert-paths --path .claude/skills/neon --path .mcp.json` (plus `--path docs/briefs/row-d26a-samples --path docs/briefs/row-d26b-samples --path docs/briefs/row-d28a-samples --path docs/briefs/row-d28b-samples` if C-6 removes them), `--replace-text <file>` for the recruiter strings, the home path, the Neon ids, and `--mailmap <file>` for the author email. The expressions and mailmap files are created by the Builder from the lines in (c) and **never committed**. Then create a new `lfcanton/ancora` (or rename the old one away) and push only `main`. | History is kept (139 commits, ids change); the old private repo keeps the old objects. GitHub is documented to keep unreachable objects of a repo reachable by id for a while after a force-push and, for a repo made public, through forks (**unverified here, general GitHub behaviour**): a **new repo is safer** than force-pushing over the 38 commits already on GitHub. |
| B. Orphan single commit | Publish the cleaned tree as one commit. | Loses the process record; trivially clean; no `filter-repo` needed. Fine if the history has no value to the founder. |
| C. No rewrite | Fix the tree only and publish as is. | Not recommended: C-1 stays in history. |

`git-filter-repo` is not installed here (install: `brew install git-filter-repo`). After the rewrite, re-run scans 1, 3, 9, 10 above on the new history and `git log --format='%ae' | sort -u`.

Order of work: (1) coded founder decisions (licence, C-6 shrink level, C-11 svolta link, rewrite path A or B, author email); (2) a Builder row for C-1 to C-3, C-5 to C-10, C-13, C-14 on the working tree and the guard step; (3) the rewrite or orphan on a fresh clone; (4) re-scan; (5) founder opens the repository (J147: nothing is pushed or opened without his word).

## (f) What could not be checked

- **GitHub itself:** no network. Not verified: that `lfcanton/ancora` is private today, its collaborators, forks, branch protection, the Actions default permissions and fork-approval setting, what is stored for the 38 pushed commits, `ancora.so` DNS.
- **Entropy and binary secrets:** only regular expressions over text (`gitleaks`, `trufflehog` not installed); a secret in an unusual format, or inside a binary, would be missed. The tree has only 4 SVGs and no raster or font binaries on `main`.
- **Checkpoint commits:** the 1,408 `refs/t3` commits were scanned by token regex and by file name, not read; 23 paths exist only there.
- **Names in vendor text:** personal names inside the 375 sample files were searched with patterns (emails, phones, "contact First Last", person-like keys), not read; a recruiter named without a contact cue could still be present in Ashby, Lever, Personio, Teamtailor, Workable or Pinpoint descriptions.
- **Excluded by the brief:** `.env*`, `.vercel/`, `.neon`, `.pgdata`, anything outside the repo, and ignored paths (`test-results/`, `storybook-static/`, `.next/`, `.vitest/`): ignored paths are not published (`.gitignore` covers them; `git ls-files` confirms none is tracked). `.storybook/` (3 files) and `e2e/` (35 files) are tracked and contain only source.
- **Licences:** the upstream licence of `neondatabase/agent-skills`, the licences of the npm dependencies in `package-lock.json` (417 KB), and the font packages (`@fontsource/*`, OFL by convention, not committed as files) were not audited.
- **Legal:** whether recorded vendor payloads, and the controller name on `/about`, are lawful to publish is not legal advice (backlog 131 / J102 review still open).
- **CI duration:** `ci.yml` has never run (`docs/status.md`), so the minutes estimate above is an assumption.
