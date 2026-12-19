# Decisions log

Append-only. Each entry gives the date, the code, the founder's choice (verbatim where he wrote one) and one line of meaning. Codes J10 and J11 were assigned after the fact to answers given before the coding rule existed.

## 2026-12-19

| Code | Question | Founder's answer (verbatim) | Recorded meaning |
|---|---|---|---|
| J1 | Build, given UX Jobs exists? | "Sí, construir. Europe-first, pero global. Porque a medio plazo, iremos con plataformas especializadas en Asia, etc. Las de EEUU desde el inicio." | Build. Global coverage with Europe deepest. US applicant tracking systems from day one. Specialised regional platforms (Asia and others) later. |
| J2 | Roles in scope | "Tu recomendación" | Product, UX/UI and interaction design, UX research, content design and UX writing, design systems, service design, design ops and design leadership. Graphic, brand, motion and industrial design are excluded. |
| J3 | How much of each posting to show | "Tu recomendación" | Extracted facts plus a link out. No copied description and no JobPosting markup in v1. |
| J4 | Geography | "Tu recomendación" (superseded by J1; my reading confirmed by "vamos con tus recomendaciones") | Global coverage, Europe deepest. Visitors' region is the default view. Remote roles carry their eligible region. |
| J5 | Scheduling and budget | "Tu recomendación" | Vercel Hobby for the site, GitHub Actions for ingestion, hard cap of €10 a month. |
| J6 | Smallest test | "Smallest test: ship a minimal public page first and measure if it works. I'll also measure visits but that will not be an indicator that it works" | First release is a minimal public page. Visits are tracked but are not the success indicator. |
| J7 | Who labels the eval gold set | "Tu recomendación" | Agents pre-label 300 postings and the founder corrects them (about 1.5 h). |
| J8 | Reference screenshots in the repo | "Tu recomendación" | Mobbin images stay out of git (`.gitignore`). The docs link to Mobbin instead. |
| J9 | What "it works" means for the minimal page | "Esta bien vamos con tus recomendaciones" | Over 4 weeks: ≥97% of shown roles in scope and ≥98% still open (weekly 50-listing sample). Click-outs per results view ≥ 0.3. ≥20% of visitors return within 14 days (method: J14). Alert-interest clicks counted. |
| J10 | Personio docs (founder's question: "Personio docs no sirve …#34-recruiting-api?") | — (the founder pointed to the page) | Checked. The Recruiting API needs each company's own token and Personio's policy bars sharing it, so we can't use it. The public XML feed (`{co}.jobs.personio.de/xml`) is usable and confirmed. |
| J11 | Start Phase 2? | "Esta bien vamos con tus recomendaciones" | Read as the go for Phase 2 (spec and architecture). |
| J12 | Repository visibility | J12 O1 · Public | Unlimited Actions minutes (unverified), community can add companies by pull request. Two-hour ingest cadence stays. |
| J13 | When to name the product | J13 O1 · Placeholder until Phase 3 (later overtaken by J18, asked now at the founder's request) | Naming was to be decided with the visual direction. |
| J14 | Return-visit measurement | J14 O1 · Local-only marker, no identifier | First-visit date stays on the device; only aggregated "new / returning within 14 days" counts are sent. A legal check that this needs no consent is required before launch. |
| J15 | Premise: why you? | J15 O1 · I am the user | The founder has lived this search, and judges relevance at a glance, which is what the eval needs. |
| J16 | Brand architecture (decided outside this thread) | The site has its own name, plus a quiet "by svolta" byline in the footer. No other svolta branding. To be revisited later. | svolta is the founder's other product, not yet launched. |
| J17 | Scope over time (decided outside this thread) | Free phase: product design and UX only. Once it makes money: every tech role (product, marketing, research, engineering…). | The brand must not be designer-specific, and the data model and classifier taxonomy must be role-agnostic from day one, with only design roles switched on in v1. |
| J18 | Public name (options: Oteo, Tamiz, Skyroles, Everyopen) | "Ninguno me convence, lo pensaré" | No name chosen. The placeholder stays and nothing is bought. The founder will propose one; it is needed before launch, not before Phase 2 is signed. |
| J19 | Who red-teams the Phase 2 spec after Codex hit its usage limit | J19 O1 · Gemini now | Gemini (Antigravity) runs the cross-family red-team, so Phase 2 signature is not delayed. |
| J20 | Fallback if the J14 legal check fails | J20 O1 · Drop criterion 3 | J9 is then judged on clicks per view and alert interest only. No banner and no cookies. |
| J21 | "by svolta" byline vs Vercel Hobby's non-commercial clause | J21 O2 · Remove it for now | No byline until svolta launches or the site moves to Vercel Pro. Zero risk to the free plan. Partly reverses J16 for R1. |
| J22 | Fast store for counters, rate limits and suggestions | J22 O1 · Upstash Redis free (via Vercel Marketplace) | A new free account keeps traffic off Neon. Free limits are verified in the Phase 4 spike. |
| J23 | Phase 2 signature (spec v2, architecture v2, red-team musts fixed) | J23 O1 · Signed | Phase 2 is closed. Phase 3 (UX directions) may start. |
