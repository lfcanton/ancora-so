# Concept (one page)

*Product name: pending (J18). "Job Board" is a placeholder.*

Date: 2026-12-19. Status: **founder decisions J1–J23 are in `docs/decisions.md`.** The evidence is in `docs/research.md`. Answers marked *(Opus)* are my proposals.

## The promise

> **Every relevant tech job from the companies we track, checked at the source in the last few hours. Nothing else.** It starts with product design and UX. Europe first, global in reach.

Not "every job that exists". The edge is three things:

1. **Signal:** only the roles in scope. That means design while the site is free (J17).
2. **Proof of freshness:** each listing shows when it was last checked.
3. **Alerts that run themselves:** free, with no account.

Coverage priority:

1. Europe, at full depth (Personio, Teamtailor, Recruitee, Workable, plus the large applicant tracking systems).
2. The US from day one, through the large systems (Greenhouse, Lever, Ashby, Workday).
3. Later, specialised platforms per region, such as Asia (J1).

## Scope over time and brand (J16, J17)

- **Free phase:** product design and UX only.
- **Once it makes money:** every tech role, such as product, marketing, research and engineering.
- **Brand:** not designer-specific. The site has its own name, with no branding from the founder's other product in R1. The byline naming the founder's other product (J16) is removed until the founder's other product launches or the site moves to Vercel Pro (J21).
- **Built in from day one:** the data model and classifier taxonomy are role-agnostic (role family → role). v1 switches on the design family only.

## Premise questions

1. **Who is it for?** *(Opus)* Product, UX and UI designers and UX researchers anywhere, with Europe best served first, including remote roles open to Europe. Mid to lead level and individual contributors first. Juniors are welcome but without a promise of volume.
2. **What is broken?** *(Opus)*
   - LinkedIn buries the relevant roles under noise.
   - Design-only boards are small, employer-paid, US-heavy and stale.
   - The one free design aggregator has no alerts, no freshness guarantee, and doesn't say who a "Remote" role is open to.
3. **Why you?** **Decided (J15): the founder is the user.** He has lived this search, and he judges relevance at a glance, which is what the eval needs.
4. **What is the smallest test with real people?** **Decided (J6): ship a minimal public page first.** Visits are tracked but do not count as success. What counts as "it works" is J9.

## The minimal public page (first release)

- **Results:** one results page with filters for role, level, work mode, country, "remote from" region and posted date. Every filter option shows a count. A summary line sits at the top, for example "212 roles in Europe · 38 new this week · all checked in the last 6 h".
- **Card:** role · company · location and work mode · remote-eligibility chip · level · salary if published · posted date · "checked 2 h ago".
- **Click:** a short facts page, then out to the original posting. No copied description (J3).
- **Closed jobs:** they disappear from results. A closed job's own page says "Closed on [date]" and lists similar open roles.
- **Alerts:** not in the first release (J9 decides how we gauge demand). When they ship: saved filters, then an email with double opt-in, a one-click unsubscribe and a privacy note.

## Proposals nobody asked for

1. **Freshness receipt:** "Open · checked 2 h ago at Greenhouse" on every card.
2. **"Can I apply from here?":** remote eligibility as its own field and filter.
3. **Public coverage page:** every company we track, with when it was last checked and a "Suggest a company" form.
4. **"Closed since you saved it"** in alerts, once alerts ship.

## Non-goals for the first release

Accounts. Applying on our site. Copied descriptions. Employer posting. Paid placements. Job-board feeds. LinkedIn in any form. Asian platforms (later, per J1).

## Business model (hypotheses only)

Free with no ads. Hard cap on running cost: €10 a month (J5).

Later options, each costing the free promise something: labelled sponsored company profiles, a paid API or data reports, donations. Track cost per active user from launch.

## Decisions

All founder decisions (J1–J9 and later) are recorded verbatim in `docs/decisions.md`. Phase 2 questions J12–J15 are answered there too.

**J9 as adopted:** the first three criteria must all hold over 4 weeks; the fourth gauges demand.

1. **True:** at least 97% of shown roles are in scope and at least 98% are still open, from a weekly 50-listing sample.
2. **Useful:** click-outs per results view of at least 0.3. This is measured with counters and no identifiers. It replaces the per-visit share, which would need on-device storage.
3. **Coming back:** at least 20% of visitors return within 14 days. The method is J14.
4. **Wanted:** "Email me new roles like these" clicks are counted. Alerts themselves are not in the first release.
