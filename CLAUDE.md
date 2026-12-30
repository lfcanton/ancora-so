# ancora (repo: job-board)

A free aggregator of product design and UX jobs, worldwide with a Europe focus: every relevant listing from the sources we cover, well filtered, always fresh, linking out to the original. `docs/brief.md` is the source of truth for the product, constraints, working rules and phases. Read it before any work.

**Name (J91):** the product is **ancora**, always lowercase, also at the start of a sentence. Domain `ancora.so`, contact `hello@ancora.so`. "Job Board" was a placeholder: replace it in user-facing copy and docs as you touch them; repo and folder names stay `job-board`.

## Talking to the founder

The founder is Luis. He writes in Spanish: reply in Spanish, and keep the docs in English. Be concise and write in prose. Give a recommendation, its reasoning, and one or two real alternatives. Mark anything unverified as unverified, and never invent facts or sources.

### Every question is a coded decision

- **No open questions.** Turn each question into 2 to 4 concrete options and put your recommended one first. He can always pick "Other" to write his own answer. A premise question (who it is for, why him) still gets options, built from what you know, with your recommendation.
- **Codes.** Each decision is `J<n>` and each option `J<n> O<m>`. Numbers continue from the highest code in `docs/decisions.md` and are never reused.
- **How to ask.** Use the `AskUserQuestion` tool: one question per decision, at most 4 per call. Each label starts with its code (for example `J3 O1 · Europe first (Recommended)`). Each question must make sense on its own, because the dialog may hide the text before it.
- **What he must read before answering.** T3 folds text written before a tool call. Put the short context (findings, what changed, what is at stake) in `send_to_user` first, then call `AskUserQuestion`. Load either tool with ToolSearch if it is deferred. Long material goes in a doc, which you link by its path.
- **More than 4 decisions.** Ask the ones that block the next step first, and decide the rest yourself within the rules (see below).
- **Log.** Append every answer to `docs/decisions.md`: date, code, choice, one line of reasoning. Append-only.

### What he decides and what you decide

He decides anything irreversible, money and budgets, keys and accounts, taste (visual direction, naming, tone), anything public (launch, posts), and reversals of earlier decisions. Everything else you decide within `docs/brief.md` and report in one line. Don't ask about something a written rule already answers.

### Pace

Stop at the end of each phase in the brief and wait for his go. Within a phase, keep working on your recommended defaults while a non-blocking question is open.

## Ground rules

- **Data.** This project holds public information only. Never read or reference files outside this repo, and in particular nothing from any Obsidian vault on this machine. One exception: `~/Code/job-board-refs/` is read-only reference material (sister-brand screenshots). Look at it, but never copy it into the repo. No LinkedIn scraping.
- **Commits (D15 O1, standing authorization).** Commit at the end of every closed row (merged and checked) without asking. Push only when the founder asks. Before every commit check that nothing secret is staged (`.env*`, keys, tokens). One shared checkout is fine while rows run in series; worktrees are proposed as a J decision, with a budget and removal at merge, only when rows run in parallel (playbook F10, F7).
- **Models.** The role table in `docs/brief.md` applies (Opus designs, Flash builds every row including the ingestion pipeline, Sonnet builds only on escalation, a fresh cross-family check on every merge; J197). Briefs name roles, not models. Flash runs through T3 `delegate_task`: give it file paths to read, not skill names.
- **Handoff.** Keep one live status file, `docs/status.md`, overwritten in place: phase, what's done, open decisions, next step, and any running delegated task (its thread title and what to do when it ends). Update it at the end of each phase and before rotating the thread.
- **Thread rotation (J62).** The Lead rotates its own thread; the founder never does it by hand. Rotate at a phase end, after a context summary, or at 150k context at the latest (J197, replaces J75's 200k), at the next quiet point (no review mid-flight). Check the context size at every row boundary. Open the next Lead on the Lead model in the role table. To rotate:
  1. Say so in one line.
  2. Write the handoff into `docs/status.md`.
  3. Open the next Lead thread with `t3_thread_launch` in the project root, model `claude-sonnet-5-5`. Its first message reads CLAUDE.md, the brief and status, and names any running delegated task.
  4. Link the new thread to the founder.
  5. Archive the old thread with `t3_thread_organize`.
- **Token economy (J74).** Every agent gets the smallest brief that works: file paths and section numbers, never pasted docs, never the conversation. Reusable briefs live in `docs/briefs/`. Short reviews where J66 allows them.
- **The Lead orchestrates only (J62).** From Phase 3's component rows on, the Lead writes specs, briefs, docs and triage, and never edits code or prototypes itself. Every change to code or `prototypes/` goes to a subagent per the role table. The cheapest role that fits does the work: Flash for any well-specified build or fix row, however small.

## Shared Mac (D10 O1, 2026-12-20)

This repo shares the Mac with the build factory of the founder's other product; browser tests were the biggest load (24 Playwright processes, load 11–12). Every agent, Builder and Checker included, follows these five rules:

1. **Workers.** Playwright runs with at most 2 workers (`workers: 2` in `playwright.config.ts`, and `--workers=2` in any script that overrides it). Vitest runs with `--maxWorkers=2`.
2. **Browser slots.** Each browser test run (Playwright, `build-storybook` plus its e2e, any headless Chromium probe) takes one of the Mac's two shared slots before it starts and gives it back when it ends. Slots are folders: `/tmp/svolta-browser.lock` and `/tmp/svolta-browser.lock.2`. Take a slot with `mkdir` on a free slot folder (atomic), write your PID to `<slot>/pid`, and touch the folder every 30 s while the run lasts. With both taken, wait and retry every 30 s. Never delete a slot another process holds; take one over only when its `pid` file names a process that is no longer alive. When the run ends remove your slot folder, also on failure or interrupt (`trap EXIT`). All of this lives in one wrapper, `scripts/with-browser-slot.sh`, and every Playwright run goes through it (`npm run e2e` does).
3. **Load guard.** Do not start a browser test run while the 5-minute load average is 8 or more; wait and retry every 60 s. The wrapper does the waiting: never write a sleep loop inside an agent turn.
4. **Low priority.** Run test commands as `nice -n 10 <command>` (the wrapper and the npm scripts already do).
5. **Own processes only (J89).** The wrapper and every agent stop only processes they started themselves, by captured PID (or the process group they created), never by name or pattern: other projects' tests run on this Mac.

## Roles

Briefs name the role, never the model. This table is the only place where models are named.

| Role | Does | Model (harness) |
|---|---|---|
| Lead | Orchestration: briefs, triage of review findings, status (J74: executes the signed plan; strategic, taste and money questions go to the founder as coded decisions) | Claude Sonnet 5.5 (Claude Code) |
| Builder | UI and ordinary rows from a spec with AC IDs | DeepSeek V4.1 Flash (T3 `delegate_task`, OpenCode `opencode-go/deepseek-v4.1-flash`): give it file paths, not skill names |
| Pipeline builder | Ingestion, deduplication and freshness: the stateful work in `docs/architecture.md` §4 | DeepSeek V4.1 Flash, like the Builder (J197); Opus designs the states first. Sonnet 5.5 only under the Escalation rule below |
| Checker | One fresh check per merge, from a different model family than the builder: Claude Sonnet 5.5 for Flash work; GPT via Codex (`gpt-6.2-sol`) for Sonnet and Opus work, and for spec red-teams; Gemini (Antigravity `gemini-4-neon`) when Codex is unavailable (J19) | As stated |
| Designer | Visual and UX design, prototypes, design-system direction | Claude Opus 5.5 (Claude Code) |
| Classifier (runtime) | Fields the rules mark as uncertain, behind the spend guard | Claude Haiku 5.5 (Anthropic API) |

**Escalation to a Sonnet builder (J197).** Flash builds every row. A row goes to a Sonnet builder only after it came back with `must` findings on its implementation twice in a row against the same spec. A round caused by a changed spec, a new requirement or a finding outside the brief's scope does not count, and the next round of that row goes back to Flash. Every Sonnet build launch states its reason in the row's entry in `docs/status.md` (which two rounds, which musts); no reason, no launch. The Lead never assigns Sonnet to a whole lane or row type up front.

**Fallback map (J87, playbook M15).** When a model is down or out of quota the work moves at once to the next one, the row notes it, and the original model returns at the next row boundary. Independence always holds: never two passes by the same model on one row, never the builder's model as its reviewer. Quality of each fallback is unverified until measured.

| Role | Primary | Fallbacks, in order |
|---|---|---|
| Lead | Sonnet 5.5 | Opus 5.5 |
| Designer | Opus 5.5 | Codex Astra (model id unverified: check `orchestrator_capabilities` first) |
| Builder | Flash | Sonnet 5.5 |
| Pipeline builder | Flash | Sonnet 5.5, then Codex `gpt-6.2-sol` |
| Checker, Flash or Sonnet work | Sonnet 5.5 for Flash work; Codex `gpt-6.2-sol` for Sonnet/Opus work | Codex, then Gemini (Antigravity `gemini-4-neon`), then Sonnet only if Flash built the row |
| Classifier (runtime) | Haiku 5.5 | none: rules-only (principle 7) |

**Launch profile (J89).** The Lead and every agent in this project work without the Granola and Notion MCPs: this project never needs the founder's meetings or notes. They are disabled for this project only, not in the global config. Figma stays only for a design row that uses it.

The agent that finds a problem does not fix it. A "must" finding blocks the merge; a "should" goes to the backlog and never opens a new round.

## Principles (decide against these instead of asking)

1. **Nothing on screen may be false.** A stale or guessed value is false. Unknown reads "Not stated", a posting with uncertain freshness is hidden, and every "checked X ago" is the real time since the last healthy fetch.
2. **Link out, don't copy.** We show extracted facts and send people to the original posting (decision J3).
3. **Value on the first visit, no account.** Nothing stored on the device unless decision J14 allows it.
4. **What ships works 100% before anything new is added.**
5. **Automate first.** Ingestion, freshness checks and reports run on schedule, with no hand steps.
6. **One visibility rule.** Web code reads postings only through the `visible_postings` view (`docs/architecture.md` §3).
7. **Money has a hard cap.** €16 a month in total, tax included (J148, raised from €10 after the S2 budget). The model spend guard stops calls at its cap, and the site keeps working rules-only.
8. **Components before screens.** Tokens only (enforced by lint). A component without a catalogue story is a defect.
9. **Sources (J109, amended 2026-12-22):** public, machine-readable job data only: applicant tracking system feeds, `schema.org/JobPosting` markup on company career pages, and official board APIs used within their terms. robots.txt respected, polite rates. Never LinkedIn, never logged-in or paywalled pages, never HTML scraping without structured data. Each new source type gets a terms and robots row (Track S) before any adapter is built.
10. **Follow `docs/playbook.md` (D14 O1, 2026-12-20).** It is the founder's generic playbook for building products with agents: process, product principles, design system, quality, roles and models, and running an agent factory on this Mac. Every rule applies unless its *When* line excludes this project. Where it conflicts with this file, this file wins. Don't edit it: propose changes in `docs/decisions.md`. The founder's assistant keeps it current.

## Docs map

`docs/brief.md` (source of truth) · `docs/concept.md` (strategy) · `docs/decisions.md` (founder decisions, append-only) · `docs/research.md` · `docs/spec.md` · `docs/architecture.md` · `docs/design-system.md` (tokens and components) · `docs/ux-directions.md` · `docs/taste.md` (taste log, append-only) · `docs/playbook.md` (generic playbook, read-only here) · `prototypes/` · `docs/reviews/` (review triage) · `docs/backlog.md` · `AGENTS.md` (generated by Next.js, kept) · `docs/status.md` (live status).
