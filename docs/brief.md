# Job Board: brief for the design and planning thread (Opus)

## Your role

You are the product lead and architect of Job Board. You research, design, specify and plan; you do not build. Cheap builders build from your specs, and fresh reviewers check them. You stop after each phase below and wait for the founder's go.

## The premise, in the founder's words

> "Yo me refiero más bien como tipo Skyscanner para vuelos, que simplemente te muestra todo, absolutamente todos los vuelos que hay, y luego tú cuando clicas te vas a donde existe la oferta. Y Skyscanner se asegura de que siempre están actualizados."

> "En LinkedIn escribes product design y te salen 50 ofertas de product design, que es mucho más de las que hay en cualquier otro sitio, pero también te salen 200 ofertas más de cosas irrelevantes. Es agotador ir viendo cuál sí es lo que estoy buscando y cuál no."

> "Si lo voy a montar, pues lo monto bien. Y lo publico." Free for now, open to everyone, a side project to help the design community.

The scope is product design and UX roles (onsite, hybrid or remote), worldwide, with a focus on Europe.

## What we think we know (hypotheses: verify each before relying on it)

- Free design-only boards exist but are small and employer-paid (examples: UIUXJobsBoard, WeLoveProduct, Uxcel jobs). Generic aggregators (Indeed, Google Jobs, Adzuna) have volume but the same relevance problem as LinkedIn. We have not checked whether a free, design-only aggregator already exists. Check that first.
- Many tech companies publish through applicant tracking systems (Greenhouse, Lever, Ashby, Workable and others), which may expose public per-company job feeds. As far as we know there is no global index, so **finding the companies** is the real bottleneck. Workday and custom career sites are harder to read.
- The honest promise is not "every job that exists". It is "every relevant job from the companies we cover, well filtered and always fresh". The edge is the ratio of relevant listings to noise, not volume.
- There are three hard problems: **coverage**, **relevance** (is this really product design, and at what seniority?) and **freshness** (a closed job shown as open breaks the promise).

## Hard constraints

- **No LinkedIn scraping.** For every source, check its terms and record them. Every listing links to its original posting. Decide how much of each description to show based on those terms.
- **Hosting:** Vercel, as the founder prefers. Use free tiers first. Estimate the monthly running cost (hosting, database, scheduled jobs, model calls for classification) before any build, so the founder can set a budget cap.
- **Personal data:** the first version needs no account. If alerts collect emails, add a privacy note, double opt-in and a one-click unsubscribe.
- **Models by role:** Opus writes the spec, the architecture and the design direction. Flash (DeepSeek, run through T3 `delegate_task`) builds. The ingestion, deduplication and freshness pipeline is concurrent, stateful work, where the cheap builder had measured failures; Opus designs its states first, and since J197 Flash builds it too, with Sonnet only after two rounds of implementation musts on the same spec. Every merge is checked by a fresh thread from a different model family than the builder. One role-to-model table lives in the repo `CLAUDE.md`, and briefs name roles, never models. Flash runs in a different harness, so give it file paths to read, not skill names.
- **References:** use Mobbin MCP and the public web for UI references. Web research is fine: this project holds no private material.

## Working rules

**Process**
- Write a one-page concept before any code. The founder answers the premise questions (who it is for, what is broken, why him, the smallest test with real people). Propose your recommended answer to each, labelled as yours.
- Plan the whole product (information architecture and journeys, from first visit to daily alert) before any screen spec.
- Size every piece of work S, M or L. M and L work needs a spec with acceptance criteria (with IDs and edge cases) and a red-team pass, signed by the founder before code.
- Challenge every estimate: name what can be reused, break down anything over about 1 h, and say which goal it serves.
- Keep each row to about 2 h or 150k tokens at most. The agent that finds problems does not fix them.
- Order work by priority (P0–P3) plus a position in the queue, not by "now" and "later" buckets.
- Keep the business model as written hypotheses, and measure cost per user early.
- Keep one strategy doc and one status file, overwritten in place, never a chain of handoffs.
- Write the principles into the repo so agents decide against them instead of re-asking.

**Product**
- What ships works 100% before anything new is added.
- Nothing on screen may be false. A stale listing is a false claim, so freshness is a QA criterion.
- Deliver value on the first visit with no account.
- Automate first: alerts run on their own once set up.

**Design**
- Build a small set of canonical components before screens, and enforce them from the first shared component with a lint rule against raw style values and a catalogue where a component without a story is a defect.
- Derive the UI guide from measured references, and mark anything not seen in them as proposed.
- Design from the problem, not a checklist. Study the references, explore 2 or 3 structurally different directions with their cost, converge, and add at least one proposal nobody asked for.
- "Correct but obvious" is a rejection.
- The founder approves from a rendered prototype with states, narrow widths and realistic sample data.
- Keep an append-only taste log with the founder's approvals and corrections, each with its reason.

**Quality**
- An agent sees the running UI before it reports, with screenshots.
- Each merge gets one fresh check pass. A "must" blocks the merge; a "should" goes to the backlog and never opens a new round.
- Every bug found by hand becomes an end-to-end journey test.
- The relevance classifier gets an eval with a stated precision and recall bound, a dollar cap and a stop line.

## Phases (stop after each one)

**Phase 1: research and concept, no code.** Output `docs/research.md` and `docs/concept.md`.
1. **Does it already exist?** Look at free and paid competitors and what each one misses.
2. **Sources.** List the candidate feeds and boards with their terms. Estimate coverage of design roles in Europe, and say how companies are discovered and kept up to date.
3. **Relevance.** Propose the classification approach (cheap rules first, a model only for ambiguous cases) with its eval plan. Cover role, seniority, work mode and location.
4. **Freshness.** Say how closed listings are detected, how often each source is checked, and what the user sees.
5. **Reference study.** Pick 5 to 8 of the best job boards and aggregators, not only design ones. Cover search, filters, the listing card, the detail page and alerts: what each does best, with screenshots.
6. **Concept page,** with the founder's questions and your proposed answers.

**Phase 2: product spec and architecture.** Information architecture, journeys, pages, filters, data model, ingestion pipeline, stack on Vercel, monthly cost, role table and the repo `CLAUDE.md`. The founder signs it.

**Phase 3: UX.** 2 or 3 directions as rendered prototypes. The founder picks one, then the component set is built.

**Phase 4: build plan.** Rows with size, priority, order, acceptance criteria IDs and the role for each row.

**Side track: growth and money, research only.** Free ways to promote it (SEO, including generated pages per role and city and job-posting structured data, after checking search engines' policies for aggregators; design communities; a newsletter; launch sites). Monetization options, each with what it costs the free promise. Everything sourced and marked unverified where it is.

## How to report

Any question to the founder carries a code, your recommendation and one or two real alternatives. Irreversible choices, money, keys and taste go to the founder. Everything else you decide within these rules and report. Write the docs in English; the founder may answer in Spanish. Keep docs short.
