# Product Playbook (generic rules)

Rules for building a digital product with agents. A generic copy kept in sync by the project owner's assistant: each rule is the rule and when it applies, without its internal evidence. Follow every rule unless its When line excludes this project; where a rule conflicts with this repo's CLAUDE.md, CLAUDE.md wins. Don't edit this file here: propose changes in docs/decisions.md and the owner updates it.


## Process

### P1. Write the concept before any code, and let the human own the premise

Before code, one page answers who changes, what is broken, what the world looks like if it works, why you, and the smallest test with real people. The human answers; the agent asks, challenges, and labels its own hypotheses as its own.

*When:* any new product or pivot. **Not:** a feature inside a product whose concept is settled.

### P2. Plan the whole product (shell, IA, journeys) before screen specs

An approved shell, information architecture and journey map (day 0 through daily use) comes before any screen spec. Every screen brief names the journey step it serves; anything with no home in the map goes back to the designer, not to a builder. One journey owner keeps the map; the map doubles as the test plan.

*When:* any product with more than one surface. **Not:** a single-screen tool or a fix.

### P3. Size work first; M and L sizes need a signed spec before code

Size every piece of work: S (a fix), M (one surface), L (contracts, permissions, storage, providers). For M and L, the orchestrator writes a product spec with journeys, acceptance criteria with IDs and edge cases, runs a red-team pass on it, and the human signs it before the first slice. Shared contracts have one owner. Change the spec before the code. Builders never decide product behaviour.

*When:* M and L work. **Not:** S fixes, which go straight to a builder.

### P4. Challenge every estimate before approving a row

Before approving work, ask three things: what already exists to reuse (upstream, repo, platform), the line-item breakdown for anything over about 1 h, and which outcome or strategy line it serves. Decisions inherited from a previous orchestrator are inputs to question, not givens.

*When:* every row an orchestrator approves. **Not:** mechanical sweeps with a fixed recipe.

### P5. Calibrate agent estimates from measured launch-to-merge times

Estimate agent work from your own measured launch-to-merge times plus a buffer, not from human-day equivalents.

*When:* any roadmap with agent builders. **Not:** work dominated by human waits (reviews, approvals); see F12 in "Running an agent factory".

### P6. Order by priority with a freeze line, not "now / later" buckets

Every item gets a priority (P0–P3) and a position. The build runs in order; the freeze line shows what makes it. Translate any "after the launch" that agents send up into a priority and an order before it reaches the human.

*When:* fixed-date work. **Not:** open-ended dogfooding, where there is no freeze.

### P7. Keep rows small enough to check, and separate finding from fixing

One row is at most a couple of hours or about 150k tokens of context; anything larger is split before launch. An agent that finds breaks (a walker with screenshots) does not fix them; a builder takes the break list one row at a time, one merge per row, one check per merge. Briefs name the files and line ranges to read.

*When:* all build work. **Not:** exploratory spikes, which get a timebox instead.

### P8. Audit weekly where the speed went

High merge pace and clean QA do not prove the work serves the goal. Once a week, read what merged against the outcomes it was meant to serve.

*When:* any period of high agent throughput.

### P9. When several rows patch one symptom, fix the shared cause once

If three rows touch the same symptom, stop and find the shared cause; fix it once and cancel the rows.

*When:* recurring bugs in one area. **Not:** unrelated bugs that only look alike.

### P10. A test date pulls the build toward test-readiness; judge by daily value

Judge each row by the value it gives in daily use. If a launch or test date starts bending decisions (gates, telemetry, freeze dates), park the test machinery.

*When:* pre-launch products being dogfooded. **Not:** a committed external launch with real users waiting.

### P11. Don't lock the business model before daily value is proven; measure unit cost early

Keep pricing and business model as written hypotheses (with sources and "unverified") until the product holds daily use. Meanwhile instrument cost per active user, because pricing can't be set without it.

*When:* pre-revenue products. **Not:** products sold before they are built (services, pre-sales).

### P12. Delegate decisions by class, and let agents proceed on the recommendation

The human decides irreversible things, money, keys, reversals of earlier decisions, and taste. Everything else the orchestrator decides within written principles. Every question to the human carries a recommended default; unattended agents build on it and report the question in text instead of blocking.

*When:* any agent team running while the human is away. **Not:** the classes above.

### P13. Write principles down so agents decide against them instead of re-asking

When the human states a principle, write it where every agent reads it. When a proposal breaks it, the agent sends it back as a breach; it does not ask the human again in a new form.

*When:* any principle the human has stated. **Not:** genuine new trade-offs the principle doesn't cover.

### P14. Keep one current strategy doc and one current handoff; archive, don't append

One source-of-truth strategy doc with a decisions-in-force table; one live handoff or status file per stream, overwritten in place. Old versions go to an archive.

*When:* any multi-session project. **Not:** decision logs, which are append-only by design.

### P15. Set how agents ask the human in the repo's instructions before the first thread

Before the first thread of a new product starts, the repo's instruction file defines how agents talk to the human: every question becomes a coded decision with options and a recommended default, asked in a one-click dialog (at most 4 per call); the context to read goes in a message shown before the dialog; answers go to an append-only decision log; and it states which classes the human decides.

*When:* any new repo or project where agents ask the human. **Not:** one-off scratch threads.


## Product principles

### PP1. Automation first; consent is one clear click

The product does on its own whatever it can. Where consent is needed for trust or privacy, it is one clear click at the right moment, asked once; after connecting, it just works daily. Never a button that asks the user to do what the product could do. Don't propose manual shortcuts to reach value sooner.

*When:* products that act on the user's behalf. **Not:** irreversible or outward-facing actions, which keep an explicit confirmation.

### PP2. What ships works 100% before anything new is added

Prefer fewer things that work fully, automatically and delightfully over more features. Don't cut or hide existing scope to reach the bar; spend effort raising every surface to it. Close the journey's P0 gaps before offering new scope.

*When:* always. **Not:** throwaway experiments.

### PP3. Nothing on screen may be false

Every claim the UI makes (privacy, what was read, what will happen) must be true at the moment it shows. It is a QA criterion, checked with a cold read.

*When:* always.

### PP4. Freedom by default; users customize by talking to the product

Default to open, and let each user set their own fences, mostly through conversation; the product nudges once that customization exists. Imposed restrictions need evidence that users need them. Machine safety (secrets, provider choice) is the exception.

*When:* personal tools. **Not:** regulated data or team tools with admins.

### PP5. Build each capability once, provider-agnostic

A capability, its instructions and its UX are built once for every provider the user adds. Adapters may differ underneath. A provider-specific first release is not an option.

*When:* products that sit on top of interchangeable providers.

### PP6. One product, one model of each thing; any mode difference is a bug

If a product has modes, they share instructions, tools and data model. Start from the mode that already works and add views; never design a restricted copy of something that exists. Reuse proven upstream patterns before inventing new ones.

*When:* multi-mode products and forks.

### PP7. Design day-one value for the user with the poorest input

The first-day experience must deliver value with no integrations connected, for a solo user, before it adds value from connected sources.

*When:* products whose value grows with data.

### PP8. A task is never only a title

Every task the product (or an agent) creates carries why it matters, the steps, what it needs and when it's done.

*When:* any product or process that generates tasks.

### PP9. Separate what the product may read from what build agents may read

The running product may read the user's real data on their machine. Build agents never do: they build and test with synthetic data only, and real data leaves only as redacted shape probes. Enforce it structurally, and make the check a line in the report.

*When:* any product that handles personal or employer data.


## Design system and craft

### D1. Build primitives and a canonical component set before screens

Craft a small set of primitives in running code first (variants to choose from, measured against references), get the human to pick, and compose every screen only from them. Audit export usage periodically and canonicalize.

*When:* any UI built by more than one agent. **Not:** a throwaway prototype.

### D2. Make the system executable when you write the rule, not after drift

Every design rule that can be checked by a machine ships with its check: a lint rule that fails raw spacing, radius and colour values; a catalogue (Storybook) where a component without a story is a blocking defect; stories that read live token values so docs can't desync. Give agents a short recipe for adding a primitive, or they fork one.

*When:* from the first shared component. **Not:** rules that are taste calls (see D5, D9).

### D3. Derive the guide from measured references, and mark what wasn't seen

Build the UI guide by measuring a reference product (screenshots measured by script), and mark anything not seen in the references as proposed, so agents know which rules to trust.

*When:* any product with a clear craft benchmark. **Not:** a deliberately novel visual language.

### D4. Every component rule needs a "when", not only a "how"

For components with a weight order (inline, menu, toast, panel, page, dialog), write a selection ladder: use the lightest that works, and list the few jobs that justify the heaviest. State exceptions to style rules with their test.

*When:* any component family with overlapping uses.

### D5. Keep an append-only taste log with reasons

Every approval or correction by the human becomes one dated line with its reason in a taste log. Never rewrite it. Where it disagrees with the guide, the log wins until the guide is updated. Record what users love as protected elements, so redesigns don't remove them.

*When:* any product where taste is a differentiator.

### D6. Launch every designer agent with the full kit, never steer it mid-run

Every design or audit agent starts with the same kit in its launch brief: role definition, UX principles and critique method, product notes, taste log, guide, and a curated reference set (at most about 3 references per screen, chosen by name). Audits use a stated method (cognitive walkthrough per persona task, a severity scale, evidence per finding).

*When:* every design launch.

### D7. Brief designers with the problem and success tests, not a screen checklist

A design brief states the problem, who it is for and observable success tests. The designer walks the real app first and lists what's wrong that nobody asked about, explores two or three structurally different directions with their cost, converges, and adds at least one unasked proposal. It names real components it reuses and justifies any new pattern.

*When:* new screens and flows. **Not:** fixes, which go straight to a builder.

### D8. "Correct but obvious" is a rejection; check hierarchy before showing the human

Before a design reaches the human, the relaying agent asks whether it's just the default layout and whether actions, filters and content each have their own visual weight. If not, it goes back. Briefs name concrete references and ask for one or two moments beyond them.

*When:* any product where feeling premium is part of the value.

### D9. A pass/fail reviewer finds defects, not mediocrity; add a craft owner

A reviewer with zero "musts" is the floor, not the bar. Pair it with a standing craft owner whose job is to hunt for what is merely fine against best-in-class, keep a register of each component's craft state (raw, crafted, evolving), and score that owner against gaps the human found unprompted.

*When:* after the system is enforced (D2). **Not:** before there are components to judge.

### D10. Approve visual work on rendered artifacts, kept apart from product code

The human approves design from a rendered prototype (one navigable file with states, narrow widths, synthetic data), not from a spec. The prototype stays separate from product code; the builder gets the approved prototype, a short spec and testable criteria.

*When:* new UI. **Not:** small fixes.

### D11. Split cheap visual checks from expensive taste calls

A cheap model reads many screenshots and returns a text checklist; the designer or judge looks at two or three images once, near the end.

*When:* any visual QA loop. **Not:** the final taste call, which needs eyes on the image.


## Quality and review

### Q1. The agent sees the UI running before it reports; the human is never the QA step

A UI change is not done until the builder has run the app, opened it, checked every state (light/dark, collapsed/expanded, each route) against the acceptance list, and attached screenshots to its report. Typecheck and lint never catch layout.

*When:* every visible change.

### Q2. One fresh check pass per merge; musts block, shoulds don't open rounds

Each merge gets the builder plus one check pass by a fresh agent. A "must" blocks the merge; a "should" goes to a polish backlog and never opens a new round. No numeric score.

*When:* every merge. **Not:** sensitive rows, which add the reviewer in M4 of "Roles and models".

### Q3. Review depth follows blast radius; heavy suites run once at the merge gate

Copy and docs get a narrow check; UI gets the check pass on touched surfaces; server, schema, storage and anything irreversible get the full circuit. Commit hooks stay fast (format and lint on staged files); the full suites run once on the merge result, in a queue.

*When:* any repo with parallel builders.

### Q4. Walk what the user sees end to end; every hand-found bug becomes a journey test

Anything a user sees is walked in the running app by an agent that didn't build it. Unit tests where each half mocks the other don't count. Every bug found by hand becomes a journey in the automated journey suite.

*When:* every user-facing flow.

### Q5. Keep a standing QA auditor on the basic flows

A standing QA lane with fresh context and a written list of basic flows re-runs them after each batch of merges, with synthetic data. The orchestrator keeps the flow list current.

*When:* from the first daily-use build.

### Q6. Fix the class, not the instance

When a must names a class of bug, the fix brief says to find every call site of that class. After two rounds patching a heuristic, stop and ask for a structural signal instead.

*When:* any review loop past round 2.

### Q7. Synthetic walkers find breakage, not missing reasons to return

Agent walkers on synthetic data find what's broken. They can't find whether a person would come back tomorrow. Pair them with a real person using it on real data.

*When:* any habit-forming product.

### Q8. Run evals in the product's real harness, and isolate test homes

Evals must run in the same harness and permissions as the shipped product, plus a real-app first-turn check. Test runs use a throwaway home outside the user's home, with all account connectors off.

*When:* any product that embeds an agent.

### Q9. Bound and price every eval

Size an eval to give a stated bound on the failure rate, say the bound, give it a dollar cap with a stop line, and use synthetic data.

*When:* any model-behaviour claim the product relies on.

### Q10. Performance work needs before/after numbers

Every performance row reports A/B numbers on the same measure. Measure the inherited code too; that's often where the waste is.

*When:* any perf claim.

### Q11. Quarantine flakes, and put the slowest gate first or in parallel

A test that fails in the queue and passes alone goes to a flaky list and doesn't block, except a timeout under load, which gets one retry and never goes on the list (F16); a recurring row owns the list. Rerun only the failed files once. Order gates so the slowest runs first or in parallel, not last.

*When:* any merge queue.

### Q12. A user action that writes two things is one server operation from the spec

When one click changes two records (create a note and update a highlight; move a task and log it), the spec defines a single server operation that does both or neither, carries the open-workspace generation, and needs no client-side compensation. On sensitive rows the strong reviewer reads that spec before anyone builds.

*When:* any action touching more than one stored record, or any write that must land in the workspace the user started in. Not needed for single-record writes with revision checks.

### Q13. Review rounds have a budget and a severity cut; repeated findings mean move the check, not patch the path

The strong reviewer gets 3 rounds, 5 when data loss or privacy is at stake, then the human decides. From round 3 on, only data loss, privacy exposure or something false on screen blocks a merge; everything else becomes a polish row. When two rounds in a row find the same kind of defect on a new path, stop patching paths: put one guard at the single point everything passes through (the delete site, the outbound send, the write lock).

*When:* every reviewed row. **Not:** a reason to skip the first full review.


## Roles and models

### M1. Assign work by role; one table maps role to model

Briefs name a role, never a model. One table, in one file, maps role to model; every other file points to it. Agent definition files don't override it.

*When:* any multi-agent setup.

### M2. Enforce model and delegation rules in code, not prose

A rule about which model or agent type may run must be enforced by a hook that refuses the wrong spawn, plus a detector that flags a mismatch. Guard model IDs in one place.

*When:* as soon as there are two or more models.

### M3. Cheapest model by default; move a role up only with evidence

Every role starts on the cheapest model that might pass. A role moves to a pricier model only when data shows the cheap one fails there (audit numbers, a failed round), not because of a prior about the model.

*When:* mechanical and well-specified work. **Not:** the judgment roles in M4, and not rows whose core is a lifecycle with concurrent events (stop vs. correction, switching the active store mid-write): those get a strong-model state design before the cheap build.

### M4. Judgment roles need a stronger, different-family model

Fidelity review (does the build match the signed design) and code review on sensitive rows (data loss, privacy, concurrency, irreversible writes) go to a strong model from a different family than the builder. A cheap checker verifying acceptance criteria does not substitute.

*When:* fidelity and sensitive review. **Not:** bug and acceptance checks on ordinary rows (M3).

### M5. The reviewer is never the builder's model, and always a fresh thread

The checker runs in a fresh thread that did not build the row, from a model family the builder is not. Give it execution evidence first (tests run, acceptance pass/fail), then the diff and touched files; a row with no test run cannot pass.

*When:* every merge.

### M6. Compare models blind; the human's approvals are biased by cost

Decide model quality with blind comparisons on a real task: the human ranks unlabelled outputs, the key is revealed after, and the tie and escalation rules are written before the ranking. Don't read approval counts as quality, because the human also optimizes cost.

*When:* any model choice for a taste role. **Not:** mechanical roles, where tests decide.

### M7. Measure cost per merged row, across every source

The unit is cost per merged row (all rounds, checks and orchestrator share), summed across every model provider. Price per token misleads; an unreadable source shows as "not measured", never zero. Validate the cost parser before steering by it.

*When:* any model decision with cost in it.

### M8. Write the revert tripwire before adopting a cheaper default

Every cost-cutting default ships with its exit rule: more than two review rounds with musts sends the row to a stronger builder; a role that lets two bugs escape to main goes back up; a cheap checker gets planted defects about one check in five, and a miss moves that row type up. Log every escape with the model that checked it.

*When:* whenever a role moves to a cheaper model.

### M9. Quota burn can kill a model faster than its quality does

In the first day of a model trial, measure its quota use per day, and route by remaining quota as well as quality.

*When:* any capped subscription or plan.

### M10. Put the expensive model at decision points; keep the orchestrator thin

The strongest model sits where decisions are made (orchestration, specs, design direction, sensitive review), not where text is typed. The orchestrator reads reports, never code or screenshots, and launches by role.

*When:* always.

### M11. Public benchmarks don't settle role fit; test on your own tasks

Choose models for a role by running your own tasks (count first-pass test passes) or a small replay set of past rows with known outcomes and a pass threshold written before the run. Benchmarks are a starting point only.

*When:* any model swap or version upgrade.

### M12. Give non-native harnesses file paths, not skill names

When an agent runs in a different harness than the one your instructions were written for, brief it with the paths of the files to read, not the names of skills or tools it may not load.

*When:* mixed-provider setups.

### M13. Cap review rounds on the scarcest model; non-convergence is a design problem

Give the reviewer on your scarcest quota a fixed place (final round, release review) and a round cap. If musts keep appearing after two rounds, stop reviewing and send the row to the strongest model as a design problem.

*When:* any review loop on a rationed model. Not for one-shot final reviews.

### M14. Before adding a row to go faster, change a decision

When the factory is slow, list the bottlenecks by hours lost and first ask which existing rule or habit causes each; change those by decision, measure two days, and only then build.

*When:* any throughput problem in an agent factory. Not when the bottleneck is a missing capability.

### M15. No model is a bottleneck: keep a written fallback map per role

Every role has a written fallback chain to the closest available model. When a model is down or out of quota, the work moves at once, gets noted on the row, and goes back to the original model at the next row boundary. Pick fallbacks by measured review quality, not by price or family, and keep independence: never two passes by the same model on one row, and never the builder's model as reviewer.

*When:* any factory using several providers.


## Running an agent factory

### F1. Cost is turns times context: rotate threads before optimising models

Most agent spend is re-reading long threads. Keep one thread per row, start fresh from a short handoff instead of compacting, and look at context size before looking at model price.

*When:* always.

### F2. Set a rotation threshold you can actually hold, and rotate at row boundaries

Rotate orchestrators and builders by context size, at the end of a row, never mid-row and never by time of day, with no human approval needed. Pick the threshold from measurement of what holds, since every thread starts with a fixed floor and rotation itself causes cache misses.

*When:* any long-running agent thread.

### F3. Every thread has a fixed context floor; slim the launch profile per role

Measure the first-turn context of each thread. Give each role a launch profile with only the instructions, tools and servers it needs.

*When:* any factory with many short-lived threads.

### F4. Wake on events, not on polling

The orchestrator wakes when a child reports (a push into its thread or a notification), not on a timer.

*When:* any orchestrator. **Not:** external work nothing can notify about; there, one long check matched to how fast the state changes.

### F5. Keep one rewritten status board, not a chain of handoffs

Shared state lives in one short board (a few thousand words), rewritten at every rotation, whose first line names the current orchestrator. Children write full reports to files and send one line.

*When:* any factory with rotation.

### F6. Treat handovers and message delivery as unreliable

After a handover, the new orchestrator checks what's already merged before acting on inherited orders, and builders reject orders for merged work. Ask for delivery confirmation on critical orders.

*When:* any multi-thread factory.

### F7. Machine hygiene is an automated launch gate, not a reminder

Before every launch, check a budget (worktrees, process age, memory pressure) and launch nothing over it. Cleanup runs automatically at every merge; stop processes only by captured PID, never by name. Diagnose "slowness" by checking the machine first.

*When:* any local factory.

### F8. Size parallelism by live capacity signals, not a fixed number

Launch the next row while capacity signals are healthy (memory free, load per core, worktree budget, no recent queue flakes, memory-pressure growth), up to a hard ceiling. Use growth-based thresholds rather than absolute ones. Replace "wait if busy" with real locks for shared resources (one browser run at a time, slot-limited heavy commands).

*When:* one-machine factories.

### F9. Run background work under the OS supervisor, not as a child of an agent

Long jobs (merge queues, nightly suites) run under the operating system's job supervisor, detached from any agent session, and signal completion with a marker file that chains wait on, not log text.

*When:* any job that must outlive the agent that started it.

### F10. One worktree per agent that touches git; merge through a script

Every build or review agent that touches git gets its own worktree. Merges go through a safe-merge script that pins the main branch once, refuses dirty or mid-rebase trees and merges on the exact commit, never through a shared checkout. Encode the fix for any merge incident as a script.

*When:* two or more agents touching git on the same repo at the same time. **Not:** rows that run strictly in series, where a shared checkout plus F18 (commit every closed row) is enough. Every worktree comes with F7's cleanup (a budget, removed at merge), because unremoved worktrees and their processes are what slowed the machine, not the worktrees themselves.

### F11. Serialize hot spots, and mark them in the roadmap

Rows that edit the same files are chained in order (a hot-spot column in the roadmap), not run in parallel. A shared core area gets one slot; if the line stalls, switch to first-ready-first-merged.

*When:* parallel builds on shared code.

### F12. Measure where the waiting is, not only the building

Track brief-to-merge time per row and split it into building, review wait, queue wait and human relay. Optimise the biggest wait.

*When:* any factory that feels slow.

### F13. Keep big upstream merges off the product queue

A large merge from an upstream base runs in a side queue or separate clone, scheduled, so product rows keep landing.

*When:* products built on a fork.

### F14. Have an independent agent audit the factory on a schedule

A read-only agent reads transcripts, queue logs and cost reports on a schedule and reports waste. The orchestrator cannot see its own overhead.

*When:* once a factory runs unattended for a day or more.

### F15. Enforce privacy and routing at the account level

Data-retention and provider-routing rules are set at the provider account or key level (allowlist, pinned provider, no fallbacks), not in a client config file. Provider auth errors fall back automatically to another model.

*When:* any routed or third-party model access.

### F16. A timeout under load is a capacity signal, not a known failure

The merge queue starts only when load is under budget, and a test that times out under load gets one retry. It never goes on the known-failures list, which holds only reds that also fail on main. The load budget counts every tenant of the machine (other projects' test runs, file sync), and agents stop only processes they own.

*When:* any factory whose machine is shared with other work.

### F17. On a fork, the upstream boundary is a layer: seams, small syncs, and a stop rule

Treat the upstream codebase as a protected layer. Your code goes into upstream files only as a thin hook into your own folders, and a metric of your lines inside upstream files may not grow. Sync small and often: an automatic merge when there are no conflicts, plus a weekly row for the conflicts. Set a stop rule up front: if syncing still costs more than a set budget a few weeks after the seams land, fall back to fixes and provider updates only. Prove the seams on paper first: rewrite your biggest conflicts as hooks before building them.

*When:* any product built on a fast-moving upstream.

### F18. Commit every closed row; uncommitted work is the cheapest thing to lose

Agents commit at the end of every closed row (merged, checked), with a standing authorization from the human. Pushing stays a human call. A repo where days of work sit uncommitted is one bad `checkout`, `reset` or clean away from losing them, and no worktree or review protects against that.

*When:* any repo where agents build. **Not:** throwaway spikes.

