# Marketing roles: research for the second role family

Date: 2026-12-22. Status: research for the founder, docs only (J107 O1). Nothing here changes code, money or scope: J17 still holds, so marketing ships only once the site earns money. This file prepares the taxonomy, the title rules, the volume numbers and the checks that keep the pipeline role-agnostic.

Marks: **(unverified)** means I could not confirm it from a primary source or a measurement. **(search-level)** means I saw it only in a web-search result summary and did not open the page. Every measured number says what was counted and how small the sample is.

## 1. What a marketing role is for us

### 1.1 Evidence behind the role list

The starting list is in `docs/expansion-families.md` (growth, product marketing, content and community, performance, lifecycle and CRM, brand and leadership, marketing operations). I checked it against four outside lists.

| Source | How it groups marketing roles | Status |
|---|---|---|
| [growthroles](https://www.growthroles.com) (read 2026-12-22) | General Marketing, Communications, Brand Marketing, Growth Marketing, Product Marketing, Video Production | Read |
| Marketingrecruiters.nl (via a search result for Dutch titles) | "Online & digital marketing", "Performance & growth", "Content & creatie" | Search-level |
| German job-agency and Stepstone titles (search result) | Online-Marketing-Manager, Content-Marketing-Manager, Social-Media-Manager, Performance-Marketing-Manager, SEO-Manager, CRM Marketing Manager | Search-level |
| French career guides (search result) | Traffic Manager, Responsable acquisition, Growth Manager, CRM Manager, Responsable fidélisation, Chargé de communication, Community Manager, Responsable marketing digital | Search-level |

What this changes in the existing list:

1. **"Brand and leadership" mixes a discipline with a level.** J35 already made design leadership a level, not a role. Do the same here: "Head of Marketing", "VP Marketing" and "CMO" are management track, and the discipline comes from the rest of the title.
2. **A general role is missing.** "Marketing Manager", "Marketing Specialist" and "Head of Marketing" with no discipline are common, above all at small companies. A role must be set for a posting to be visible, so these need a home: `marketing-general`. This is a guess until the gold set counts them (unverified).
3. **Performance and demand generation are one job family in practice.** B2B tech uses "demand generation" for what B2C calls "performance marketing". They share channels (paid search, paid social, events, ABM). I merge them.
4. **Content and community should be split.** Content and SEO is writing and organic search. Community and social is people-facing. The German and Dutch lists keep them apart, and "Community Manager" is far more ambiguous than "Content Manager" (section 2.3).
5. **Communications has no home.** In-house PR and communications roles appear in growthroles and the French list. They fit with brand.

### 1.2 Proposed roles (family `marketing`)

| Key | Role | Typical titles (English) |
|---|---|---|
| `growth` | Growth marketing | Growth Marketing Manager, Growth Manager, Growth Marketer, CRO / Experimentation Manager, Referral and Viral Growth |
| `demand-performance` | Demand and performance marketing | Performance Marketing Manager, Paid Media / Paid Social / SEM Manager, Demand Generation Manager, Field Marketing, ABM Manager, Media Buyer, User Acquisition Manager |
| `product-marketing` | Product marketing | Product Marketing Manager, PMM, Customer Marketing, Competitive Intelligence (marketing side) |
| `content-seo` | Content and SEO | Content Marketing Manager, Content Strategist (marketing), SEO Manager, Copywriter, Editor, Content Lead |
| `community-social` | Community and social | Community Manager (marketing or product community), Social Media Manager, Creator and Influencer Marketing |
| `lifecycle-crm` | Lifecycle and CRM | Lifecycle Marketing Manager, CRM Manager (marketing), Email Marketing Manager, Retention Marketing, Loyalty |
| `brand-comms` | Brand and communications | Brand Marketing Manager, Brand Manager, Communications Manager, PR Manager (in-house), Corporate Marketing |
| `marketing-ops` | Marketing operations | Marketing Operations Manager, Marketing Automation Specialist, Marketing Technologist (MarTech), Marketing Analyst |
| `marketing-general` | Marketing, general | Marketing Manager, Marketing Specialist, Marketing Coordinator, Head of Marketing (discipline not stated) |

That is nine roles against the design family's eight. Leadership (Head, Director, VP, CMO) is the management track (J35), not a role. The UI list in `docs/field-scope.md` (one Role menu per field) needs no change for nine entries.

### 1.3 What is excluded, and why

| Excluded | One-line reason |
|---|---|
| Sales, account executives, account managers, customer success | Revenue roles, not marketing. A future Sales family may take them. |
| SDR, BDR, business development, "sales development" | Outbound sales, even when the team sits under a CMO. |
| Sales enablement, revenue operations (RevOps), sales operations | Operations for sales. Only "Marketing Operations" is in. |
| Marketing designer, brand designer, graphic designer, motion designer | Design discipline. But today's design rules also drop "brand", "graphic" and "motion" (`docs/research.md` §3), so these fall in neither family. See open question 3. |
| Growth engineer, marketing engineer, marketing technologist who writes code | Engineering. "Marketing Technologist" is a borderline title; keep it only without "engineer" or "developer". |
| Data analyst, data scientist, analytics engineer (also inside growth teams) | Data roles. "Marketing Analyst" with "marketing" in the title stays in `marketing-ops`. |
| Growth product manager, product manager (growth) | Product family, later. |
| Technical writer, documentation | Not marketing. "Content designer" and "UX writer" are design (`docs/spec.md` §2). |
| Developer relations, developer advocate | Engineering-adjacent. Revisit when an Engineering family exists. |
| Employer branding, recruiter, talent acquisition | People team. Often called "brand" in German and French listings. |
| Internal communications, investor relations, public affairs, government affairs | Corporate affairs, not marketing to customers. In-house PR and external communications stay in. |
| Customer support community, community support | Support. Only marketing or product community roles are in. |
| Agency client service (account director, client partner) | Client management and sales. Discipline roles at agencies (for example "Paid Social Manager") stay in; we do not exclude by employer type. |
| E-commerce manager, merchandising | Commerce operations. "E-commerce Marketing Manager" stays in. |
| Video producer, videographer | Production. In only when the title also says marketing, content or social. |

Pure PR agencies: I judge their discipline roles in (PR Manager) and their client-service roles out. The pipeline cannot tell agency staff from in-house staff by title alone, so the rule is by title, not by employer.

## 2. Titles by language

### 2.1 How to read the lists

- **S** means the pattern was seen in a web-search result summary for that language (search-level). Sources are listed in 2.5.
- **U** means it comes from my own knowledge of common titles and I have no source for it (unverified).
- Tech companies write most marketing titles in English even in Germany, France and Spain. So English patterns carry most of the volume. Local-language titles matter for non-tech employers, agencies and small and mid-size companies. Share of each is unmeasured (unverified).
- Strip gender markers before matching: "(m/w/d)", "(w/m/d)", "(f/m/d)", "(h/f/x)", "(m/f/x)", "(all genders)", "(M/F/D)". Architecture §4.5 already strips them for clustering; the classifier must see the same cleaned title.

### 2.2 Role titles

English is the base. Cells show common local forms; a dash means the English title is used as is.

| Role | EN | DE | FR | ES | PT | IT | NL |
|---|---|---|---|---|---|---|---|
| `growth` | Growth Marketing Manager, Growth Manager, Growth Hacker | Growth Marketing Manager, Growth Manager (S, English) | Growth Manager, Growth Hacker, Responsable acquisition (S) | Growth Manager, Growth Hacker, Responsable de crecimiento (S, U) | Growth Marketing Manager, Gestor de Growth (U) | Growth Marketing Manager, Growth Hacker (S) | Growth marketeer (S) |
| `demand-performance` | Performance Marketing Manager, Paid Media Manager, Demand Generation, Media Buyer | Performance-Marketing-Manager, Online-Marketing-Manager Paid Ads (S) | Traffic Manager, Responsable acquisition / SEA, Responsable marketing performance (S) | Especialista SEM / PPC, Trafficker digital (S), Responsable de performance (U) | Gestor(a) de Performance Digital, Especialista de Performance (S) | PPC Specialist, SEM Specialist (S) | Performance marketeer, SEA-specialist (S) |
| `product-marketing` | Product Marketing Manager, PMM | Product Marketing Manager (U) | Product Marketing Manager, Responsable marketing produit (U) | Product Marketing Manager, Responsable de marketing de producto (U) | Product Marketing Manager, Gestor de Marketing de Produto (U) | Product Marketing Manager, Responsabile marketing di prodotto (U) | Product marketeer, Product marketing manager (U) |
| `content-seo` | Content Marketing Manager, SEO Manager, Copywriter | Content-Marketing-Manager, SEO-Manager (S), Texter (U) | Content Manager, Responsable éditorial, SEO Manager, Rédacteur web (S, U) | Content Manager, Especialista en SEO, SEO Content Writer, Copywriter (S) | Gestor(a) de Conteúdos, Gestor de Conteúdos e Marketing Digital (S) | Content Manager, SEO Specialist (S) | Content marketeer, SEO-specialist (S) |
| `community-social` | Community Manager, Social Media Manager | Social-Media-Manager (S), Community Manager (U) | Community Manager, Social Media Manager (S) | Community Manager, Social Media Manager (S) | Gestor(a) de Redes Sociais, Social Media Manager, Gestor de Comunidades (S, U) | Social Media Manager, Community Manager (S) | Social media manager, Social media marketeer (S) |
| `lifecycle-crm` | Lifecycle Marketing Manager, CRM Manager, Email Marketing Manager | CRM Lifecycle Manager, CRM Marketing Manager, E-Mail-Marketing-Manager (S) | CRM Manager, Responsable CRM marketing, Responsable fidélisation (S) | Especialista en email marketing, Especialista en automatización y CRM (S) | Gestor de CRM (U) | Email Marketing Specialist, Marketing Automation Specialist (S) | E-mailmarketeer, Marketing automation specialist (S) |
| `brand-comms` | Brand Marketing Manager, Brand Manager, Communications Manager, PR Manager | Brand Manager, Marketing-Kommunikation, Pressesprecher / PR-Manager (U) | Chargé de communication, Responsable communication, Responsable de marque (S, U) | Brand Manager, Responsable de comunicación (U) | Gestor de Marca, Responsável de Comunicação (U) | Brand Manager (S), Responsabile comunicazione (U) | Brand manager, Marketing communicatie medewerker (S) |
| `marketing-ops` | Marketing Operations Manager, Marketing Automation Specialist, MarTech | Marketing Operations Manager, Marketing-Automation-Manager (U) | Responsable marketing automation (S) | Especialista en automatización (S) | Gestor de Marketing Automation (U) | Marketing Automation Specialist (S) | CRO-specialist, Marketing automation specialist (S) |
| `marketing-general` | Marketing Manager, Marketing Specialist, Marketing Coordinator | Marketing Manager, Marketingmanager, Marketing-Referent (U) | Responsable marketing, Chargé de marketing, Chef de projet marketing (S, U) | Responsable de marketing, Técnico de marketing (U), Digital Marketing Manager (S) | Gestor(a) de Marketing, Gestor(a) de Marketing Digital (S) | Marketing Manager, Responsabile marketing, Digital Marketing Manager (S) | Marketingmanager, Marketeer, Online marketeer (S) |

### 2.3 Seniority and track words

Seniority is the part of the title that differs most from design. In marketing, **"Manager" is usually an individual contributor**: "Growth Marketing Manager" is a mid to senior IC. In design, "Design Manager" is a people manager. A rule that maps "manager" to the management track (J35) would be wrong for marketing. The track must come from "Head of", "Director", "VP", "Chief", "Leiter", "Responsable de département" and similar words (unverified; the gold set must test it).

| Level | EN | DE | FR | ES | PT | IT | NL |
|---|---|---|---|---|---|---|---|
| Intern, trainee | Intern, Trainee, Working Student | Praktikant, Werkstudent, Trainee | Stagiaire, Alternant(e), Alternance | Becario, Prácticas | Estagiário(a), Estágio | Stagista, Tirocinio | Stagiair(e), Werkstudent |
| Junior | Junior, Associate, Coordinator, Assistant | Junior, Referent, Assistent | Junior, Chargé(e) de, Assistant(e) | Junior, Asistente, Técnico | Júnior, Assistente | Junior, Addetto | Junior, Medewerker |
| Mid | (no word), Specialist | Specialist, Manager | Confirmé(e), Chargé(e) de | Especialista | Especialista, Gestor(a) | Specialist | Medior, Specialist |
| Senior | Senior, Lead | Senior, Lead | Senior, Expert, Référent | Senior, Líder | Sénior (PT), Sênior (BR), Líder | Senior, Lead | Senior, Lead |
| Manager (often IC) | Manager | Manager | Responsable (can be team lead), Chef de projet | Responsable, Gerente | Gestor(a), Responsável | Responsabile, Manager | Manager |
| Management track | Head of, Director, VP, CMO, Chief Marketing Officer | Teamleiter, Abteilungsleiter, Leiter Marketing, Head of, Director, Bereichsleiter, CMO | Directeur / Directrice marketing, Head of, VP, Responsable de département | Director/a de marketing, Jefe/a de marketing, Head of | Diretor(a) de marketing, Coordenador(a), Head of | Direttore/Direttrice marketing, Head of | Hoofd marketing, Teamleider, Directeur, Head of |

The words in this table are mostly **U**; only the German years-of-experience hint (about two years for the normal level, four for senior in German online-marketing ads) is search-level. Do not use years of experience as a title word.

### 2.4 Ambiguous titles: false positives and misses

False positives are titles a marketing rule would accept but are not marketing. Misses are marketing roles a design-style include list would not find. Frequency of each is **unverified** unless a measurement is cited.

| Title or word | Why it is risky | Suggested rule |
|---|---|---|
| **Growth Manager** | Growth marketing, product growth or account growth in sales. Most are marketing at a software company. | `growth` with medium confidence; the model decides when the department or text says "product" or "sales". |
| **Growth Engineer, Growth Product Manager, Growth Analyst** | Contain "Growth" but are engineering, product or data. | Exclude when the same title has engineer, developer, product manager, analyst or scientist. |
| **Demand Gen, Demand Generation** | Marketing. But "Demand Planner" and "Demand Forecasting" are supply chain. | Match "demand gen" and "demand generation" only. |
| **CRM Manager** | Lifecycle marketing, or a Salesforce, HubSpot or Veeva CRM administrator or consultant. | The measurement below shows the risk. Use department or description to decide. |
| **Content Designer, Content Strategist, Content Lead** | "Content designer" is UX design (design family). "Content strategist" is marketing or UX. | "Content designer" and "UX writer" go to design first. "Content strategist/lead/manager" without "marketing" goes to the model. |
| **Community Manager** | Social community (marketing), product community, customer support community, or real estate. | `community-social` at medium confidence. Exclude "support", "success" and "community health". |
| **Brand Manager** | Marketing in tech. In consumer goods it is a product-owner job. Also "Brand Protection" (trust and safety). | In for `brand-comms` unless "protection", "safety", "integrity". |
| **Brand Designer, Marketing Designer, Creative Director** | Design discipline. | Not marketing. See section 1.3 and question 3. |
| **Campaign Manager** | Marketing, ad operations, political or fundraising. | Medium confidence; use department. |
| **Communications / Communication / Kommunikation / Comunicación** | Marketing communications, internal communications, or "Communications Engineer" in telecoms. | In only without engineer, internal, investor, public affairs. |
| **Acquisition** | "User, customer or paid acquisition" is marketing. "Talent Acquisition" is recruiting and "Acquisition Manager" is M&A or real estate. | Match only after user, customer, paid or digital. |
| **Lifecycle** | "Lifecycle Marketing" is marketing. "Product Lifecycle Management" and "Lifecycle Engineer" are engineering. | Match only with marketing, CRM, email or retention. |
| **Performance** | "Performance Marketing" is marketing. "Performance Engineer" and "Performance Manager" (HR) are not. | Match only with marketing, media, paid or acquisition. |
| **Partnerships, Partner Manager** | Business development, sales channel or partner marketing. | Marketing only with "marketing" or "affiliate" or "influencer". |
| **Events, Field Marketing** | Field marketing is marketing. "Event Manager" can be facilities or sales events. | "Field marketing" in; "event" alone to the model. |
| **PR** | Short token; also "pull request" in engineering titles. | Match "PR Manager", "Public Relations", "Digital PR" only. |
| **Content (Moderator, Reviewer, Operations)** | Trust and safety, not marketing. | Exclude when the next word is moderator, reviewer, operations, safety. |
| **Sales & Marketing, Vertrieb & Marketing, Ventas y Marketing** | Mixed titles; often sales. | Send to the model; do not guess. |
| **Marketing Analyst, Marketing Data Analyst** | Marketing or data. The stated scope excludes data analysts. | In when "marketing" is in the title; out for plain "Data Analyst". |

**Misses.** Words a design-style list would not contain: "Growth", "Demand", "Lifecycle", "Acquisition", "Retention", "CRM", "SEO", "SEM", "PPC", "Copywriter", "Traffic Manager" (FR), "Trafficker" (ES), "Marketeer" (NL), "Texter" (DE), "Chargé de communication" (FR). Most of these have no "marketing" in them, which design titles always match with "design" or "UX". The department field is a strong signal that design does not need: it should feed the marketing rules (section 5).

**Measured example (section 3).** In the Veeva Lever board (868 postings, 394 distinct titles) 37 titles contain "CRM" and 79 contain "marketing". Veeva sells a CRM product, so "CRM" there is a product name, not a role. That one board produced 122 of the 245 marketing hits in my sample.

### 2.5 Sources for the S marks (search-level)

German: [Arbeitsagentur job ads](https://www.arbeitsagentur.de/jobsuche/jobdetail/10000-1204012916-S), [Stepstone](https://www.stepstone.de/jobs/online-marketing-manager) (the result summary also names Jobbörse.de). French: [EMLV](https://www.emlv.fr/entreprises-debouches/les-metiers/metiers-marketing-vente-et-experience-client/responsable-marketing-digital/), [Altaïde guide](https://www.altaide.com/guide-des-metiers/), [Digirocks](https://www.digirocks.fr/en/les-profils-marketing-digital-en-entreprise/). Spanish: [UI1](https://www.ui1.es/blog-ui1/que-puestos-hay-en-marketing-digital), [Platzi](https://platzi.com/clases/2636-marketing-path/43863-cargos-y-expertise-el-entorno/). Dutch: [Search-On](https://search-on.nl/nieuws/marketing-functietitels-betekenis/), [Marketingrecruiters](https://marketing-recruiters.nl/marketing-functies/). Italian: [Randstad](https://www.randstad.it/blog-e-news/news-lavoro/lavorare-nel-settore-digitale-le-figure-piu-richieste/), [Uninform](https://www.uninform.com/master-digital/notizie-digital-marketing/lavorare-nel-digital-marketing/). Portuguese: [Jobsora](https://pt.jobsora.com/empregos-gestor-marketing-portugal), [AP Portugal](https://go.apportugal.com/paginas/pt/marketing-digital/). These are career guides and aggregator pages, not a corpus of postings. They show which titles exist, not how common each is.

## 3. Volume on our feeds

### 3.1 Method

- **Date:** 2026-12-22. One `curl` request per board to the public jobs feed, from the endpoints in `docs/research.md` §2.1. Greenhouse without `content=true` (titles only).
- **Boards:** about six per ATS, chosen from the public slug list [open-jobs-data](https://github.com/ConorsCode/open-jobs-data) (MIT licence; the same list `docs/research.md` §2.4 names), plus `aaff` (Recruitee) and `socialhub` (Personio) from §2.1a. Mix of US and European tech companies. I picked the slugs by name recognition, not at random.
- **Politeness:** User-Agent `ancora-research-check` (generic, no personal data); at least 2 s between any two requests; one request at a time; no retries; I would have stopped on any 429 or 403 (none came). robots.txt was **not** re-read per board: I relied on the checks in §2.1a (Greenhouse, Lever with its 1 s crawl delay, Ashby, Recruitee `aaff`, Personio `socialhub`). The other Recruitee and Personio hosts share the platform but their own robots.txt files were not read (unverified).
- **Requests:** 35 to ATS hosts (30 in the first pass, 1 to re-read the Veeva feed for pattern counts, 4 replacements), plus 3 to GitHub (file list, slug list, licence). Three feeds returned 404 and are listed below, so 31 boards gave data.
- **Kept:** counts only. Each response was parsed in memory, its title list counted, and the temp file deleted. No posting text, title or description is stored in the repo or quoted here. The script lived in a scratch folder outside the repo and is not committed.
- **Counting rules (a crude title regex, precision and recall not measured):**
  - *Design (core):* title has designer, design, UX, UI, "user experience" or a local form (diseñ-, Gestalter, concepteur) and does not have an engineering word (engineer, verification, architect, hardware, mechanical, PCB, developer, data scientist and similar) and does not have graphic, brand, motion, marketing, growth, packaging, video, 3D, creative, print, illustration or event. *Design (broad)* drops the second exclusion.
  - *Marketing (core):* title has marketing, growth, demand gen, SEO, SEM, lifecycle, CRM, community, communications, PR, social media, copywriter, campaign, go-to-market, paid media, user acquisition, content strategist/marketing/writer/manager, brand, influencer, affiliate, field marketing or local forms; and does not have sales, SDR, BDR, account executive/manager, business development, engineer, developer, data scientist, analyst, designer, design, UX, UI, recruit, talent, customer success, support, legal, finance, people.
  - The marketing regex is wider than the design one on purpose: it models how noisy marketing title rules are.

### 3.2 Per board

| ATS | Board | Total postings | Design (core) | Design (broad) | Marketing (core) |
|---|---|---|---|---|---|
| Greenhouse | `stripe` | 731 | 17 | 22 | 47 |
| Greenhouse | `gitlab` | 230 | 0 | 1 | 8 |
| Greenhouse | `intercom` | 158 | 4 | 4 | 6 |
| Greenhouse | `monzo` | 64 | 1 | 2 | 4 |
| Greenhouse | `n26` | 21 | 0 | 0 | 2 |
| Greenhouse | `typeform` | 6 | 0 | 0 | 1 |
| Lever | `veeva` (outlier, see 2.4) | 868 | 2 | 2 | 122 |
| Lever | `palantir` | 315 | 13 | 13 | 0 |
| Lever | `zoox` | 280 | 5 | 5 | 2 |
| Lever | `wattpad` | 17 | 1 | 1 | 7 |
| Lever | `outreach` | 14 | 0 | 0 | 1 |
| Lever | `tala` | 8 | 0 | 1 | 0 |
| Lever | `highspot` (empty feed) | 0 | 0 | 0 | 0 |
| Lever | `aircall`, `mistral` | HTTP 404, no board at that slug | – | – | – |
| Ashby | `ramp` | 181 | 6 | 11 | 13 |
| Ashby | `notion` | 176 | 1 | 2 | 9 |
| Ashby | `elevenlabs` | 79 | 0 | 0 | 4 |
| Ashby | `attio` | 23 | 0 | 0 | 2 |
| Ashby | `synthesia` | 14 | 0 | 1 | 6 |
| Ashby | `posthog` | 6 | 0 | 0 | 0 |
| Recruitee | `aaff` (staffing, many roles) | 306 | 0 | 0 | 0 |
| Recruitee | `bunq` | 20 | 0 | 0 | 4 |
| Recruitee | `cmcom` | 16 | 0 | 0 | 1 |
| Recruitee | `trustedshops` | 13 | 0 | 0 | 1 |
| Recruitee | `channable` | 8 | 0 | 0 | 0 |
| Recruitee | `helloprint` | 4 | 0 | 0 | 0 |
| Personio | `personio` | 68 | 1 | 1 | 2 |
| Personio | `ottonova` | 9 | 0 | 0 | 0 |
| Personio | `clark` | 6 | 0 | 0 | 1 |
| Personio | `orderbird` | 4 | 0 | 0 | 1 |
| Personio | `socialhub` | 2 | 0 | 0 | 1 |
| Personio | `ratepay` | 1 | 0 | 0 | 0 |
| Personio | `smava` | HTTP 404, no board at that slug | – | – | – |

All rows dated 2026-12-22. Ashby postings with `isListed: false` were skipped, as `docs/research.md` §2.1a requires. Stripe shows 731 here against 732 on 2026-12-21: the board changed by one, as expected.

### 3.3 Result

| Slice | Boards | Postings | Design (core) | Design (broad) | Marketing (core) | Marketing per core design title |
|---|---|---|---|---|---|---|
| **All, without Veeva (headline)** | 30 | 2,780 | 49 (1.8 %) | 64 (2.3 %) | 123 (4.4 %) | **2.5 to 1** (1.9 to 1 against broad design) |
| All, with Veeva | 31 | 3,648 | 51 | 66 | 245 | 4.8 to 1 |
| Greenhouse (6) | 6 | 1,210 | 22 | 29 | 68 | 3.1 |
| Lever, without Veeva (6) | 6 | 634 | 19 | 20 | 10 | 0.5 |
| Ashby (6) | 6 | 479 | 7 | 14 | 34 | 4.9 |
| Recruitee (6) | 6 | 367 | 0 | 0 | 6 | no design title, so no ratio |
| Personio (6) | 6 | 90 | 1 | 1 | 5 | 5.0 (one design title) |
| Boards I believe are European, without Veeva | 18 | 516 | 6 | 8 | 36 | 6.0 (tiny numbers) |
| Other boards, without Veeva | 12 | 2,264 | 43 | 56 | 87 | 2.0 |

The "European" label comes from my own knowledge of where each company is based (unverified).

Other readings, all on the 29 boards that had at least one posting and are not Veeva:

- 21 boards had at least one marketing title. 9 had at least one core design title. 22 had one or the other. The first number matters for scheduling (see section 5): the set of boards that count as "possibly in scope" would go from 9 to 22 of 29 in this sample.
- Marketing outnumbered design on 20 boards, tied on 7 (mostly 0 to 0), and was lower on 2.
- Titles removed from marketing by the exclusion list, by reason (labels can overlap): designer 13, engineer or developer 15, analyst 1, sales 5. That is up to 34 extra titles on top of 123, so about one marketing-looking title in five is rejected by a rule. The design rules reject a similar share (broad 64 against core 49).

### 3.4 What this means, and what it does not

- **The sample is small.** 30 boards, 2,780 postings, one day, chosen by name recognition. Large boards dominate: Stripe, Palantir, Zoox, Notion, Ramp, GitLab and Intercom hold most of the postings. It is not random and it is not a market size.
- **It gives a rough ratio only.** Marketing titles are about 2 to 5 times as common as design titles on these feeds (2.5 headline; 4.8 with Veeva; the Veeva figure is probably inflated by a product name). The ratio ranges from 0.5 (Lever without Veeva, held down by Palantir's design-heavy board) to 5 (Ashby, Personio). Treat 2 to 5 as the range to plan for.
- **Precision is unmeasured.** I did not hand-check the regex hits. The real numbers can differ in both directions.
- **Design-led discovery is not the sample.** The design product starts from companies that hire designers. Marketing-heavy companies that never hire designers (such as the staffing board `aaff`, 306 postings, no design or marketing title) do not enter that list. The boards we already track would still carry marketing roles.
- **European small boards are thin.** Recruitee and Personio boards here have 1 to 20 postings each. Per-board figures there are noise.

## 4. Who already does this

All pages below were read on 2026-12-22 unless marked search-level.

| Product | What it covers | Sourcing | Alerts | Edge | Gaps for us |
|---|---|---|---|---|---|
| [growthroles](https://www.growthroles.com) | "Marketing and B2B sales roles only"; 97,440 jobs from 15,923 companies, 19,998 remote, 28,002 with pay (its numbers, not verified). Categories: General Marketing, Communications, Brand Marketing, Growth Marketing, Product Marketing, Video Production, plus sales. Apply on the employer's site. | Not stated on the page | Yes, free, one-click stop | Largest volume I found; has pay estimates (marked "e") and a city browse | Mixes marketing with sales. Sourcing and freshness are not stated. I read only the first 100,000 of about 286,000 characters. Its Europe share is unverified. |
| [Product Marketing Alliance jobs](https://jobs.productmarketingalliance.com) | Product marketing only: 472 live roles at 268 companies. | **463 from company careers pages, 9 posted by employers** (its words). Employer posts reviewed. | Yes, daily or weekly, one-click stop | Closest to our model for one role; has region groups (DACH, Nordics, Benelux and France, Southern Europe) | Heavily North American: 339 of 472 in North America, UK 68. One role only. |
| [PMM Jobs](https://pmmjobs.co/) | Product marketing in the UK and Europe: 1,068 open roles. Filters for seniority, country, city, remote, industry. | Not stated. Some listing URLs mention Adzuna and JSearch (its page does not explain them). | Weekly newsletter only | Europe-only | One role only. Run by a recruitment business. |
| [MKT1 job board](https://jobs.mkt1.co) | B2B startup marketing: 488 roles. Filters for location, function, level, stage. | Curated: labels "MKT1 Team Relationship", "User Submitted", "MKT1 Research". Paid newsletter subscribers can submit jobs. | Not stated | Curation and level and stage filters | Small, US-weighted, not an ATS feed. |
| [Exit Five jobs](https://jobs.exitfive.com) | B2B marketing | Employers post; other sourcing not stated | Yes, weekly or twice weekly | B2B audience | No total shown on the page I read; mostly US and UK location links. |
| [Lenny's Jobs](https://www.lennysjobs.com) | Product, engineering, design and growth: 8,000+ jobs, "powered by TrueUp" | Not stated | Not mentioned | Tech-company breadth | Marketing is a small slice (share not stated). |
| [Jobs by Freckle](https://marketing.freckle.careers/) | Marketing in Europe and the UK | Employers send roles, read "by hand"; other sourcing not stated | Not mentioned (has saved roles) | Europe-only marketing | The page shows 3,944 roles in one place and 168 roles "Updated 7 Oct 2026" in another. I cannot say which is current. |
| [StartupMap](https://startupmap.one/jobs/europe/marketing) | European startup jobs; the marketing page | **"Pulled from company career pages"**, "updated daily" (its words) | Not mentioned | Same idea as ours, for Europe | Its marketing counts disagree on one page (100 listed, 654 in the header, 909 in a role list). Startups only. |

Search-level only (not opened): Wellfound's Europe marketing page, JobFluent, What's Up Startup, and the roundups' picks Demand Curve, GrowthHackers Jobs, Swipe Files, CXL, Dynamite Jobs, We Work Remotely (all free to candidates per [one roundup](https://growthmethod.com/growth-marketing-job-boards/), written by a company with a stake). That roundup does not say whether any of them aggregates from ATS feeds.

Also found: many developer tools that pull jobs from Greenhouse, Lever and Ashby (for example on Apify). They are tools for builders, not consumer boards.

**What this means.** `docs/research.md` §1 found a clear gap for design (no free, ATS-based, Europe-first board with proof of freshness and alerts). For marketing the gap is **narrower**: PMA, StartupMap and growthroles already use career pages or large crawls, and growthroles and PMA already offer free alerts. What none of them shows on the pages I read is a "checked at the source N hours ago" claim or a clean remote-from-where field. Whether that is enough is a founder call (open question 1).

## 5. What the pipeline needs

### 5.1 Taxonomy and backfill (architecture §3, §4.6)

- `role_taxonomy` (family, role, enabled): insert the family `marketing` with the nine roles in 1.2, `enabled = false`. The nine keys are the role foreign key target of `classifications.role`.
- Enabling is `UPDATE role_taxonomy SET enabled = true WHERE family = 'marketing'` plus one **backfill scan** (arch §3, J17). The architecture does not say what the scan reads. Three cases follow, and the first row of work is to say which holds:
  1. Postings on `active` boards are stored with `desc_excerpt` and classified when new. If D10a labels every posting with a family (including "marketing" while disabled), enabling needs no re-fetch.
  2. If D10a only outputs design roles and "other", marketing needs a classifier **version bump** (AC-Q1): it re-classifies every non-closed posting from stored inputs, with the 5 % visible-count guard and the gold-set gate (C6).
  3. Boards in `watching` and `dormant` tiers are fetched as an index of titles only (arch §4.1). Marketing postings there were never stored in full. They need a fetch, so the scan must re-fetch those boards, politely, inside the tier schedule.

### 5.2 Rules classifier v1 for marketing (D10a, D10b)

How it differs from design:

| Point | Design (D10a) | Marketing |
|---|---|---|
| Title signal | Almost every in-scope title contains "design" or "UX" | Many roles have no "marketing" in the title (Growth, Lifecycle, CRM, SEO, Demand Gen, PR, Community) |
| Include and exclude lists | Narrow include list, short exclude list | Wider include list, longer exclude list (section 1.3 and 2.4); more titles go to `uncertain` |
| Department and team | Not needed | A strong signal: Greenhouse departments, Lever `categories.team`, Personio `department` exist in the feeds (§2.1a); Ashby and Recruitee department fields are not in the §2.1a field lists (unverified). Rules should read a "Marketing" or "Growth" department as a prior. |
| Track and seniority | "Manager" is management | "Manager" is usually IC (section 2.3). The ladder needs a per-family table. |
| Language | EN, ES, DE, FR, NL, PT, IT, PL, SV lists | Same languages, but most tech titles stay English; local lists matter for non-tech employers |
| Generic title | "Designer" maps to product design | "Marketing Manager" has no discipline: `marketing-general` |
| Outputs on disabled families | Not required | Must still return a family and role, or the backfill needs a version bump (5.1) |

Rule inputs for v1 (all pure functions of fields already in `postings`): cleaned title, `department_raw`, `employment_type_raw`, and a short description hint only when the title is `uncertain`. The model call keeps the core shape in arch §4.6 (title, location, workplace, about 300 tokens).

### 5.3 Gold set (D11a analogue)

- **Size.** Design uses 300 postings, 200 dev and 100 held-out test (AC-Q3). With about half positives, the design test split has about 50 positives. One error is about 2 points of precision, so the 0.97 line leaves almost no room, which is why AC-Q3 allows "within one item" as a warning. Marketing has nine roles and noisier titles. I recommend **400 postings, 250 dev and 150 test**: about 200 positives (20 or more per role, fewer for `marketing-ops` and `brand-comms`, reported with sample sizes) and about 200 hard negatives (sales, SDR, growth engineer, marketing designer, data analyst, employer branding, DevRel, CRM-product titles such as Veeva's, talent acquisition, performance engineer).
- **Labelling effort.** Design: agents pre-label, founder corrects in about 1.5 h (`docs/research.md` §3). Marketing: the same agent pre-labelling, plus a second model pre-label from another family; the founder reviews disagreements and 30 hardest items. My estimate is about 2 h (unverified). The founder's own judgement is the premise for design (J15, "the founder is the user"); for marketing that premise does not hold, so the label owner is an open question (question 5).
- **Reuse.** The design gold set already holds hard negatives, many of them marketing titles ("Brand Designer", "Marketing Manager"). They should be labelled with their real family now, at low cost, so the marketing set starts with a free sample (see the D11a check below).
- **Targets.** Same lines as AC-Q3 (role precision ≥ 0.97, recall ≥ 0.90) as the starting proposal; marketing recall may need a lower line for `marketing-general` (unverified; decide after the first dev-split run).

### 5.4 Model spend against the cap

Basis: `docs/architecture.md` §4.6 and §7 (about 150 new design-candidate postings a day, about 300 input and 50 output tokens per core call, Haiku at $0.10 and $0.50 per million tokens, rechecked in Phase 4 and therefore unverified). One core call is about $0.000055. The model cap is $5 a month inside the €10 cap (J5, principle 7).

| Item | Design today (arch §7) | Marketing at 2.5 times design volume | Marketing at 5 times |
|---|---|---|---|
| New candidate postings a day | 150 (assumed) | about 375 | about 750 |
| Core role call, if every candidate is sent (worst case) | about $0.2 a month | about $0.6 | about $1.2 |
| Backfill on a version bump (stored postings, all sent; arch §7 says about $0.2 each for design) | about $0.2 once | about $0.5 once | about $1 once |
| Optional extraction (2,000 input and 400 output tokens) | about $1.8 a month, stops at $2 total | about $4.5 | about $9 |

Reading:

- **Core classification fits.** Design plus marketing core calls come to about $1 to $1.5 a month at 2.5 times, and about $2 at 5 times, inside the $3 reserve (R9). The rules will send only the `uncertain` share, so the real figure should be lower.
- **The optional extraction does not fit and does not need to.** The $2 stop (R9) caps it. Adding marketing means roughly half of the in-scope postings or fewer get extracted facts and summaries in a month. The cap holds; the effect is thinner peek facts. Recommendation: run extraction for marketing on demand or only for fields the rules cannot read, and keep the same $2 total.
- **Total.** The expected monthly cost stays inside the €3 to €6 in arch §7, and the guard makes €10 impossible to break. Costs of the first gold-set pre-label (about 400 items, agent time, not API spend) are not in this table.

### 5.5 What stays unchanged

Adapters (D7 to D8d), board tiers and the scheduler, the posting lifecycle, freshness rules and the 8-hour cutoff, the `visible_postings` rule (principle 6; it already joins `role_taxonomy.enabled`), snapshots, the web app (one field config entry plus one glyph, `docs/expansion-families.md` Build rule), the URL `/marketing-jobs` (J82), shared filters (J79), alerts storing fields and roles (`docs/field-scope.md` §12.2), and the spend guard.

### 5.6 What current Track D rows must keep role-agnostic

Checks a Checker should make now, so marketing costs no schema change later.

**D1a (schema and migrations)**
1. `role_family` and `role` are text columns with a foreign key to `role_taxonomy` (family, role), not a Postgres enum and not a check list of design names.
2. `role_taxonomy` is filled by data (seed file or migration), and a test enables a second family in a test database with no migration.
3. No column, index or view name carries "design". `boards.last_in_scope_seen_at` and the tier logic (AC-P6) compute "in scope" from enabled families, not from a design check.
4. `classifications.portfolio` is design-specific. The marketing peek shows Channels (`docs/expansion-families.md` §5). Confirm family-specific facts live in a per-family JSON field (`classifications.family_facts`, D1a) or nullable columns; `portfolio` stays a required column with the default `not_stated` (D1a-10, accepted), and that `key_skills` and `tools` vocabularies are keyed by family.
5. `input_hash` (C6) covers title, location, workplace, employment, salary and description hash. It does **not** cover `department_raw` or team. Marketing rules read the department, so a department change would not re-trigger classification. Add the department to the hash (or document why not).
6. `postings` keeps `department_raw` for every ATS (it is in arch §3). Confirm the adapters fill it.

**D2 (RawPosting and adapter interface)**
1. `RawPosting` carries department and team where the feed has them (Greenhouse `departments`, Lever `categories.team`, Personio `department`; Ashby and Recruitee unverified) and carries the cleaned and the raw title.
2. Title cleaning (gender markers, trailing location) happens in one shared function that the classifier and clustering both use.
3. Fixtures include non-design titles, non-English titles and titles with department values other than design. Fetch-outcome rules do not depend on "found a design role" anywhere except through the tier rule.

**D10a (rules classifier v1)**
1. Output is a family and role for **every** posting, with an explicit value for "no family matched", even for disabled families. Without it, enabling marketing forces a version bump (5.1).
2. Rule tables are data keyed by family (include, exclude, uncertain), not branches in code named for design. A test adds a toy family by data only.
3. `uncertain` is reported per family, so the model is called only for the right family and the spend guard sees the family.
4. Track and seniority tables are per family (D10b). The design table must not decide marketing's "manager" (section 2.3).
5. Rules read `department_raw` as an input, even if the design rules ignore it.
6. Version rollout (D10c) allows a family to be enabled alone, without re-validating the design family.

**D11a (gold set)**
1. Each label records a `family` as well as a role.
2. Hard negatives that belong to another family carry that family, not "other" (see 5.3).

**L2 (capacity gate)**
1. Rerun with the marketing board set: in section 3.3 the "possibly in scope" set grows from 9 to 22 of 29 boards. The 2-hour active tier, the 4 shards by 15 minutes and the 25,000 minute estimate in arch §7 were sized for the design set.

## 6. Risks and open questions for the founder

The Lead will turn these into coded decisions. Each has my recommended answer.

1. **Is marketing worth it, and what turns it on?** Risk: for marketing the field is crowded (growthroles, PMA, StartupMap, Freckle), more than for design (section 4). Marketing also needs 2 to 5 times the volume, boards, gold-set effort and, if used, optional model spend. J17 says "once the site earns money" but gives no measurable trigger. **Recommended:** keep J17; make the role-agnostic checks in 5.6 now (they cost almost nothing); build the marketing rules, gold set and enablement only after R1 meets the J9 criteria for 4 weeks and the founder confirms who validates the labels (question 5). The edge to claim is the same as design: checked-at-the-source freshness, Europe depth, free alerts.
2. **Role list.** Adopt the nine roles in 1.2: `growth`, `demand-performance`, `product-marketing`, `content-seo`, `community-social`, `lifecycle-crm`, `brand-comms`, `marketing-ops`, `marketing-general`, with leadership as a level (J35). Alternatives: keep the original seven plus `marketing-general` (eight), or collapse to five broad roles. **Recommended:** the nine. Role names are visible to users, so this is a naming call for the founder.
3. **Brand, marketing and graphic designers: where do they live?** Today's design rules exclude brand, graphic and motion design, and marketing excludes designers, so these roles fall in neither family. **Recommended:** they belong to design (the discipline); add a design role "Brand and visual design" when marketing ships, instead of hiding them. Alternatives: leave them out of both families for good (simplest), or put them in marketing (breaks the "designer belongs to design" rule).
4. **Edge roles.** In-house PR and communications, field marketing and events, creator and influencer marketing: in. Developer relations, employer branding, internal communications, investor relations, e-commerce management, video production without marketing words: out (section 1.3). **Recommended:** exactly that split, revisited after the first gold-set run shows how many items sit on the boundary.
5. **Who validates marketing labels, and how big is the set?** The founder is the design user and judges at a glance (J15); marketing is not his craft. **Recommended:** 400 postings (250 dev, 150 test), agent and second-model pre-labels, founder reviews disagreements and 30 hard items (about 2 h, unverified). Alternatives: 300 postings as for design (cheaper, fewer per role), or add an outside marketer for the review (better labels, needs a person).

## Summary for the founder

- Marketing is a different, noisier problem than design: many titles have no "marketing" in them, and "Manager" is mostly an individual contributor.
- I propose nine roles (growth, demand and performance, product marketing, content and SEO, community and social, lifecycle and CRM, brand and comms, marketing ops, general), with leadership as a level.
- Measured on 30 public boards (2,780 postings, one day, not random): about 123 marketing titles against 49 core design titles, so roughly 2.5 to 1. Plan for 2 to 5 times design volume.
- The sample is small and the title regex was not checked by hand; use the ratio as a rough guide, not a market size.
- Competitors exist (growthroles, PMA, StartupMap, Freckle), so the gap is narrower than in design; freshness proof and a clean remote-from-where field are still not claimed by any of them on the pages I read.
- The pipeline can add marketing without a schema change if D1a, D2 and D10a stay role-agnostic; section 5.6 lists the checks, including one gap (the input hash ignores the department).
- Model spend fits the cap: core calls add about $1 a month at most; the optional extraction hits its $2 stop, so peek facts thin out, not the budget.
- Five open questions in section 6, each with a recommended answer.
