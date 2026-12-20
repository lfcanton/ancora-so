# Briefs

Reusable briefs for delegated agents (J74: smallest brief that works). The Lead copies one, fills the `{…}` slots, and sends it. Paths and section numbers only; never paste docs.

| File | Role | Harness |
|---|---|---|
| `builder-row.md` | Builder: one component row or fix round | `delegate_task`, provider `opencode`, model `opencode-go/deepseek-v4.1-flash` |
| `checker-row.md` | Checker: full or short review of a Builder row | `Agent`, model `sonnet`, `general-purpose`, background |
| `row-NN.md`, `fix-row-NN*.md` | Per-row Builder briefs and fix rounds (10a, 10b, 11–15 prepared by the Lead; fix briefs one per Checker verdict) | as `builder-row.md` |
| `gate-a.md` | Engineering review gate A (component foundation) | `delegate_task`, provider "ChatGPT - Personal" (`<codex-provider-id>`), model `gpt-6.2-sol`, reasoningEffort `high`; Antigravity Gemini if unavailable (J19) |
| `gate-b.md` | Engineering design review gate B (architecture + Phase 4 plan) | same as gate A |

Rules for every brief: work only inside the repo; never read outside it (except `~/Code/job-board-refs/`, read-only); never touch `prototypes/local-brand.js`; don't commit; Builders don't touch `docs/`; Checkers write only their section in `docs/reviews/rows.md` (or their review file).

Shared Mac (CLAUDE.md, D10 O1): every browser run goes through `scripts/with-browser-slot.sh`; Playwright and Vitest use 2 workers; `nice -n 10`; no browser run while the 5-minute load is 8 or more. Briefs and Checker prompts must say so.
