# Job Board

A free aggregator of product design and UX jobs, worldwide with a Europe focus: every relevant listing from the sources we cover, well filtered, always fresh, linking out to the original. `docs/brief.md` is the source of truth for the product, constraints, working rules and phases. Read it before any work.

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

- **Data.** This project holds public information only. Never read or reference files outside this repo, and in particular nothing from any Obsidian vault on this machine. No LinkedIn scraping.
- **Commits.** Commit only when the founder asks.
- **Models.** The role table in `docs/brief.md` applies (Opus designs, Flash builds, Sonnet builds the ingestion pipeline, a fresh cross-family check on every merge). Briefs name roles, not models. Flash runs through T3 `delegate_task`: give it file paths to read, not skill names.
- **Handoff.** Keep one live status file, `docs/status.md`, overwritten in place: phase, what's done, open decisions, next step. Update it at the end of each phase and before rotating the thread (around 250k context).

## Roles

Briefs name the role, never the model. This table is the only place where models are named.

| Role | Does | Model (harness) |
|---|---|---|
| Lead | Spec, architecture, design direction, triage of review findings | Claude Opus 5.5 (Claude Code, this thread) |
| Builder | UI and ordinary rows from a spec with AC IDs | DeepSeek V4.1 Flash (T3 `delegate_task`, OpenCode `opencode-go/deepseek-v4.1-flash`): give it file paths, not skill names |
| Pipeline builder | Ingestion, deduplication and freshness: the stateful work in `docs/architecture.md` §4 | Claude Sonnet 5.5 |
| Checker | One fresh check per merge, from a different model family than the builder: Claude Sonnet 5.5 for Flash work; GPT via Codex (`gpt-6.2-sol`) for Sonnet and Opus work, and for spec red-teams; Gemini (Antigravity `gemini-4-neon`) when Codex is unavailable (J19) | As stated |
| Classifier (runtime) | Fields the rules mark as uncertain, behind the spend guard | Claude Haiku 5.5 (Anthropic API) |

The agent that finds a problem does not fix it. A "must" finding blocks the merge; a "should" goes to the backlog and never opens a new round.

## Principles (decide against these instead of asking)

1. **Nothing on screen may be false.** A stale or guessed value is false. Unknown reads "Not stated", a posting with uncertain freshness is hidden, and every "checked X ago" is the real time since the last healthy fetch.
2. **Link out, don't copy.** We show extracted facts and send people to the original posting (decision J3).
3. **Value on the first visit, no account.** Nothing stored on the device unless decision J14 allows it.
4. **What ships works 100% before anything new is added.**
5. **Automate first.** Ingestion, freshness checks and reports run on schedule, with no hand steps.
6. **One visibility rule.** Web code reads postings only through the `visible_postings` view (`docs/architecture.md` §3).
7. **Money has a hard cap.** €10 a month in total. The model spend guard stops calls at its cap, and the site keeps working rules-only.
8. **Components before screens.** Tokens only (enforced by lint). A component without a catalogue story is a defect.
9. **Sources:** applicant tracking system feeds only, robots.txt respected, polite rates. No LinkedIn, ever.

## Docs map

`docs/brief.md` (source of truth) · `docs/concept.md` (strategy) · `docs/decisions.md` (founder decisions, append-only) · `docs/research.md` · `docs/spec.md` · `docs/architecture.md` · `docs/reviews/` (review triage) · `docs/status.md` (live status).
