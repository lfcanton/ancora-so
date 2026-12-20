You are a senior backend/platform engineer doing a one-time cross-family engineering design review (gate B) of Job Board before any pipeline code is written. Repo: .. Read-only except for your review file. Never read outside the repo. Do not commit.

Read: CLAUDE.md (principles, money cap); docs/brief.md (Phase 4); docs/spec.md; docs/architecture.md; docs/plan.md (the Phase 4 build plan draft); docs/research.md only the sources and freshness sections.

Assess, citing section numbers:
1. Scale: sources × companies × checks per day against the free limits of Vercel (cron, function duration, invocations), Neon (compute hours, storage, connections) and Upstash (commands/day). Show the arithmetic; mark any limit figure you can't verify as unverified.
2. Failure modes and retries: partial outages, rate limits, robots.txt changes, ATS schema changes, timeouts; idempotent ingestion; dedup correctness (same job on two boards, reposts, multi-location); freshness under partial outage (principle 1: a stale posting must be hidden, never shown as fresh).
3. The spend guard for the classifier (€10/month total cap, principle 7): where it is enforced, what happens at the cap, race conditions.
4. Observability: alerts on the pipeline itself (a silent failure would show stale data), health of each source, the "checked X ago" truth.
5. Migrations and data model evolution; the `visible_postings` view as the single visibility rule (principle 6).
6. Test pyramid: unit, integration with recorded fixtures, an end-to-end smoke on real feeds; the classifier eval (AC-Q3).
7. The plan itself: row sizes (≤ 2 h), order, dependencies, roles (Pipeline builder = Sonnet for §4 work), missing rows.

Write docs/reviews/gate-b.md: a short summary, then a findings table (GB-1…, must/should, section, problem, fix direction). Must = would make the product show something false, exceed the money cap, or force a rewrite. Under ~150 lines. Reply with the must list in a few lines.
