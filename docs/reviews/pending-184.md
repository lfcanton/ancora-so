# Pending-184: why 184 postings sit in `pending`

Read-only analysis of `private/pending/pending-184.json` (184 postings) against the role rules in `pipeline/classifier/` and the definitions in `docs/architecture.md` §4.6, `docs/research.md` §3 and `docs/field-scope.md`. No URL, description, database, `.env*` or network was read. Every judgment below is **my reading of the title**, not a labelled fact: there is no gold set yet. Groups assign each posting once; totals add up to 184.

## Reading in brief

- **29 (16%)** look like product design or UX that the rules fail to release: closed-grammar shapes (10), UX research includes (6), an exclude word that is actually a team or product domain (6), bare design leadership with a role-naming department (4), and designer titles without a taxonomy alias (3).
- **125 (68%)** look out of scope: non-UX research roles and research-org program/ops jobs account for 72; marketing/creative, copywriting and marketing content strategy for 28; non-product "design" in other professions, other design crafts, learning design, engineering design-system jobs and packaging engineering for 25.
- **30 (16%)** are genuinely ambiguous on the title alone and belong to the D13 model/description, not to a title rule.

## In scope: product design or UX blocked by the rules (29)

### 1. Product Designer roles blocked by the closed grammar
- **Count:** 10 · **Bin:** clearly product design or UX (would be in scope)
- **Examples:** `Senior Manager, Product Design` (asana); `Graduate Product Designer 2027 (London)` (deliveroo); `Senior or Staff Product Designer, Design Systems` (harvey)
- **Rule change:** In `classify.ts` / `normalisationData.ts`, let the head accept a manager/rank before a comma + explicit role phrase, `or` between ranks, `staff` in a pre-phrase rank segment, compound modifiers (`expert`, `ai-native`), `product & service designer` as an include, and trailing year/level/location parentheticals.
- **Risk:** allowing `Manager, ...` can also admit `Program Manager, Product Design` or `Manager, Design Systems` (design-adjacent ops/programme roles, not designers); keep `program`/`project`/`chief of staff` held. `Expert`/`AI-native` are low-risk modifiers; `Product Designer, Growth` stays a domain tail.
- **Size:** M

### 2. UX and user research titles blocked by missing includes or grammar
- **Count:** 6 · **Bin:** clearly product design or UX (would be in scope)
- **Examples:** `Director of User Experience (UX) Research` (discord); `Experience Researcher` (asana); `Staff Quantitative User Researcher` (mozilla)
- **Rule change:** In `rules/en.ts` add includes for `experience research(?:er|ers)?` and `user experience (?:\(ux\) )?research`; in `normalisationData.ts` add `quantitative`/`qualitative` to head modifiers and let conditional `staff` sit before a modifier that directly precedes the phrase.
- **Risk:** `experience researcher` alone can be Customer/Employee Experience research, not product UX research (counterexamples to check: `Customer Experience Researcher`, `Employee Experience Researcher`); guard with `no` customer/employee/client/patient or keep it loose. `Staff Qualitative Market Researcher` must stay covered by the market-research exclude.
- **Size:** S

### 3. Product/UX designer titles hit by an exclude in the team or product-domain tail
- **Count:** 6 · **Bin:** clearly product design or UX (would be in scope)
- **Examples:** `UX Designer - Developer experience` (canonical); `Senior Product Designer, Developer Foundations` (coinbase); `Senior Staff Product Designer, Finance` (gusto)
- **Rule change:** In `rules/en.ts`, exempt `developer experience` / `developer foundations` from the engineering exclude, and in `classify.ts` ignore a non-physical exclude word that appears only in a separate tail after an explicit designer job phrase (`| Platform Engineering`, `, Marketing Systems`, `, Marketing`, `, Finance`) as a team/domain.
- **Risk:** `Product Designer, Marketing` can be a marketing creative rather than a product designer, and `Product Designer, Physical Engineering` shows why physical-evidence and competing job-noun excludes must stay active; `Lead Product Designer | Platform Engineering` is a team name, not an engineering role. Counterexample `Senior Packaging Product Design Engineer` has no delimiter tail and must not be rescued by this rule.
- **Size:** M

### 4. Bare design leadership with a role-naming department
- **Count:** 4 · **Bin:** clearly product design or UX (would be in scope)
- **Examples:** `Head of Design` (vanta); `VP of Design` (proton); `Senior Director of Design, Emerging Products` (asana)
- **Rule change:** In `classify.ts` / `normalisationData.ts`, extend the bare-designer department raise (`roleOfContext`) to bare design-leadership titles (`Head/VP/Director/Manager of Design`) when the department names exactly one taxonomy role (`Product Design`) or is a product-domain + `Design` team (`Brokerage Design`).
- **Risk:** a `Product Design` department can also house design ops or research leaders, and `Brokerage Design` could be a brand/visual team; the existing "one exact role and no exclude" guard limits this, while `General Design` (epicgames) and `Design` alone (canonical) stay uncertain.
- **Size:** M

### 5. Designer titles that name a product/experience area without a taxonomy phrase
- **Count:** 3 · **Bin:** clearly product design or UX (would be in scope)
- **Examples:** `Senior Staff Designer, Product Experiences` (gusto); `Staff Experience Designer, International` (airbnb); `Staff Designer, Design Platform` (faire)
- **Rule change:** In `rules/en.ts` add loose include rows for `experience designers?` (with customer/employee/client/patient negative guard) and `designers?[ ,]+(?:product experiences?|design platforms?)`; the platform phrase may map to `systems` or `product`.
- **Risk:** `Experience Designer` can mean customer/service experience rather than product UX; `Designer, Design Platform` can be a brand or design-ops platform team rather than product design, though both remain in the design family.
- **Size:** S

## Out of scope: title reading says not product design or UX (125)

### 6. AI, ML, security, market, people and economics research roles
- **Count:** 42 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Researcher, Alignment` (openai); `Security Researcher` (cohere); `Market Researcher, Pricing Strategy` (stripe)
- **Rule change:** In `rules/en.ts` add an exclude row (group `science` or `non-design-role`) for `research`/`researcher` paired with non-design domains (`AI`, `ML`, `security`, `alignment`, `safety`, `training`, `market`, `pricing`, `people`, `organizational`, `economics`, `device fingerprint`, `post-training`), while keeping explicit UX/product/user/design research includes higher.
- **Risk:** `AI Product Researcher` or `AI UX Researcher` can be real design research; because include + exclude currently defaults to `uncertain`, an explicit include is not hidden, but an unqualified `AI Researcher, Design` could fall to out of scope. `Principal Researcher` and `Researcher II` are left ambiguous below, not covered by this rule.
- **Size:** M

### 7. Non-research jobs in research organisations (programme, operations, TPM, MTS, support roles)
- **Count:** 30 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Research Program Manager, Governance` (openai); `Research Operations, Security Labs` (anthropic); `Technical Program Manager, Research` (anthropic)
- **Rule change:** Add exclude rows in `rules/en.ts` (group `non-design-role`) for non-design job heads (`program manager`, `project manager`, `operations`, `grants coordinator`, `site lead`, `technical program manager`, `member of technical staff`, `analyst`, `operator`) when they carry `research` as org or domain.
- **Risk:** `UX Research Program Manager` or `Design Research Operations` are design-adjacent ops roles that might deserve a place, though they are not one of the eight taxonomy roles; if a UX research include fires, the default conflict is `uncertain`, not `out_of_scope`. `Research Grants Coordinator` and `Research Site Lead` are safe.
- **Size:** M

### 8. Marketing/creative leadership, creative strategy and creative production
- **Count:** 19 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Creative Director Copy, Social` (airbnb); `Paid Social Creative Strategist` (hellofresh); `Sr. Director, Creative Direction - TFT` (riotgames)
- **Rule change:** Extend the `en-x-marketing` exclude in `rules/en.ts` (or a new `creative-marketing` group of kind `non-design`) to cover creative roles in marketing/brand/social/content production: `creative director|lead|strategist|operations|production|management|direction|content`; keep bare `creative` and `creative technologist` ambiguous.
- **Risk:** `Creative Director, Product Design` can be a real design leader; it would stay `uncertain` if the default include-plus-exclude conflict is kept (do not add a marketing precedence to `out_of_scope`). `Creative Lead, Design` (airbnb, Marketing & Creative) is marketing design, not product design; `Creative Technologist` is not covered by this pattern.
- **Size:** S

### 9. Copywriters (editorial/marketing copy)
- **Count:** 5 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Copywriter, Enterprise` (anthropic); `Copywriter, Web` (anthropic); `Senior Performance Copywriter, Web` (synthesia)
- **Rule change:** Replace the ambiguous alias demotion `en-a-copywriter` (`rules/aliases.ts`, `rules/en.ts`) with a generic exclude for `copywriter(s)` (group `marketing`) and add explicit include rows for `ux copywriter`, `content copywriter` and `product copywriter` first.
- **Risk:** `Product Copywriter` may be content design/UX writing in a product team; without the new include guard it would be hidden. `Midweight Copywriter` (gymshark, Brand: Creative Studio) is clearly brand copy, and `Copywriter, Policy` is policy/marketing copy.
- **Size:** S

### 10. Marketing/brand content strategy
- **Count:** 4 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Content Strategist` (figma); `Briefing Content Strategist` (stripe); `Director, Content Strategy & Messaging` (okta)
- **Rule change:** Add an exclude row in `rules/en.ts` (group `marketing`) for generic `content strateg(?:ist|y)` (taxonomy content design is UX writing/content design, not marketing content strategy), keeping the existing `ux content strategist` include.
- **Risk:** a `Content Strategist, Product Design` who does UX content strategy would be hidden if the title omits `ux`/`content design`; `Content Strategy Lead, Executive Programs` (anthropic, Marketing & Brand) is the clear marketing case.
- **Size:** S

### 11. Learning and instructional design
- **Count:** 4 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Learning Designer, Indian Languages` (duolingo); `VP of Learning Design` (duolingo); `Director of Learning Design, Language Learning` (duolingo)
- **Rule change:** Extend the `en-x-other-design` other-design exclude in `rules/en.ts` with `learning design(?:er|ers)?` (it currently lists `instructional design`, `learning experience design` and `e learning` but not plain learning design).
- **Risk:** `Learning Platform Product Designer` must remain in scope because it does not match the contiguous phrase `learning design`; a title such as `Learning Designer, Product Design` would need a product include to escape, which is unlikely for this group.
- **Size:** S

### 12. Other design crafts: spatial, narrative, manufacturing, production
- **Count:** 5 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Senior Spatial Designer` (gymshark); `Senior Narrative Designer - Unpublished R&D Product` (riotgames); `Production Designer` (linear)
- **Rule change:** In `rules/en.ts` add `spatial`, `production`, `narrative design(?:er)?` and `manufacturing` to the existing `other-design`, `game` and `physical` exclude rows (all `design-kind`).
- **Risk:** `Production Designer` can be film/advertising or marketing production, not product design; `Manufacturing Designer` in supply chain is hardware/manufacturing, not digital product. If a title also contains an explicit product design include, the existing include-plus-exclude default remains `uncertain` rather than hidden.
- **Size:** S

### 13. Non-product "design" in another profession or domain
- **Count:** 11 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Policy Design Lead, Health` (anthropic); `Director, Silicon Logical Design` (graphcore); `Senior Warehouse Design Manager (all genders)` (hellofresh)
- **Rule change:** In `rules/en.ts` add exclude phrases by existing group: `policy design`, `compensation design`, `warehouse design` and `(?:silicon|chip|rtsm|technical) design` (other-design/physical/admin), `account directors?` to the sales row, and `program managers?` to the non-design-role row.
- **Risk:** `Technical Designer, Product Design` or `Program Manager, Product Design` can be design-adjacent roles (design ops or technical design) and would be excluded when no include fires; scope `technical design` to RTSM/clinical or keep it conservative. `Account Director, Design & Technology (I) - China` is sales/account management, clearly not design.
- **Size:** M

### 14. Software engineering roles with Design Systems in the title
- **Count:** 4 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Manager, Software Engineering - AI Design Systems` (figma); `Senior Frontend Platform Engineer, Design Systems` (langchain); `Staff Software Engineer, Android Design System` (reddit)
- **Rule change:** Add an explicit-engineering exclude group in `rules/en.ts` (`software engineer`, `engineering manager`, `member of technical staff`, `frontend/platform/backend engineer`) and a precedence row in `precedence.ts` sending `systems` + explicit engineering roles to `out_of_scope`, while leaving a bare `Design Systems Engineer` `uncertain` as already decided.
- **Risk:** `Member of Technical Staff (Software Engineer, Design System)` is clearly engineering, but a generic `Member of Technical Staff, Design Systems` could be a design-systems engineer who does design work; require the explicit engineering word (`software engineer`, `engineering manager`) in the precedence group.
- **Size:** M

### 15. Packaging/hardware product design engineer
- **Count:** 1 · **Bin:** clearly not product design or UX (out of scope)
- **Examples:** `Senior Packaging Product Design Engineer` (oura) — only title in group
- **Rule change:** Add an exclude row in `rules/en.ts` (group `physical`, kind `design-kind`) for `(?:packaging|mechanical|industrial|hardware|manufacturing) product design engineer` and a precedence row sending `product` + that group to `out_of_scope`.
- **Risk:** `Product Designer, Physical Engineering` and `Staff Product Design Engineer` (both below) must not be swept in: they lack the explicit packaging/mechanical/industrial/hardware modifier and need the model; separating `physical-engineering-head` from the existing broad `physical` row avoids overturning the documented uncertain behaviour of `Product Designer, CNC Machining`.
- **Size:** S

## Truly ambiguous: needs the description or the D13 model (30)

### 16. Creative / creative technologist
- **Count:** 2 · **Bin:** truly ambiguous, needs the description or a model
- **Examples:** `Creative Technologist` (lovable); `Creative` (krea) — only titles in group
- **Rule change:** None; keep `en-a-creative` ambiguous for the model.
- **Risk:** any rule mapping `Creative Technologist` to out of scope would hide a design-technologist/prototyper role (lovable sits in EPD), while mapping bare `Creative` to product design would admit brand/advertising creatives; no title-only rule separates them.
- **Size:** — (no rule)

### 17. Bare "Researcher" in design, product, game or lab teams
- **Count:** 7 · **Bin:** truly ambiguous, needs the description or a model
- **Examples:** `Researcher - Rapid Research` (figma); `Researcher, Figma Design` (figma); `Researcher II - Riftbound` (riotgames)
- **Rule change:** None; leave to the model (the title lacks `UX`/`user`/`product`/`design` and the department does not name a taxonomy role; `roleOfContext` cannot raise it).
- **Risk:** `Researcher, AI Evaluations` (figma) and `Principal Researcher` (deliveroo) may be UX research, AI research or strategy research; a blanket `researcher` include would also admit `Security Researcher`, `Market Researcher` and `People & Organizational Researcher` from group 6.
- **Size:** — (no rule)

### 18. Bare "Design" leadership/management in game, visual or infrastructure teams
- **Count:** 4 · **Bin:** truly ambiguous, needs the description or a model
- **Examples:** `Senior Director, Design` (epicgames); `Senior Director, Design (Fortnite)` (epicgames); `Design Manager (Visual)` (canonical)
- **Rule change:** None; leave to the model (`General Design`, `Design` and `Infrastructure` do not name one taxonomy role).
- **Risk:** Epic Games `Design` can be game design rather than product UX; `Visual` and `Infrastructure` can be brand/visual or internal design systems; `Senior Design Manager (Infrastructure)` (canonical) could be a product design manager or a systems manager.
- **Size:** — (no rule)

### 19. Visual designers
- **Count:** 3 · **Bin:** truly ambiguous, needs the description or a model
- **Examples:** `[WEBTOON] Associate Visual Designer` (wattpad); `Visual Designer` (canonical); `Staff Visual Designer, Product Creative` (robinhood)
- **Rule change:** None; keep `en-a-designer` ambiguous.
- **Risk:** `Visual Designer` can be product UI/visual design (robinhood's Brokerage Design) or brand/editorial visual design (wattpad's WEBTOON studio, canonical); a rule mapping it to product would false-positive brand teams.
- **Size:** — (no rule)

### 20. Generic, web, digital and intern designer titles
- **Count:** 8 · **Bin:** truly ambiguous, needs the description or a model
- **Examples:** `Designer - Fixed Term Contract` (deliveroo); `Web Designer` (anthropic); `Digital Designer` (raisin)
- **Rule change:** None; bare `Designer`, `Design Intern`, `Web Designer` and `Digital Designer` have no role word and the environment (Marketing & Brand, Growth, Design) does not settle whether it is product UI or marketing web/brand design.
- **Risk:** `Web Designer` and `Designer, Web Presence & Platform` sit in Marketing/Growth and are likely marketing web design, while `Digital Designer` sits in Design and could be product UI; an include would risk brand/marketing roles, an exclude would risk product visual roles. `Designer - Kuwaiti National Only` and `Web Designer, Editorial` are the same pattern.
- **Size:** — (no rule)

### 21. Single ambiguous design-word titles
- **Count:** 4 · **Bin:** truly ambiguous, needs the description or a model
- **Examples:** `Member of Design Staff` (mercor); `Retail Experience Design Specialist II` (whoop); `Member of Technical Staff, Annotation UI` (mercor)
- **Rule change:** None as a group; each is a single hit with a different missing context (`Design Staff` could be a design contributor or an AI-training design expert; `Retail Experience Design Specialist` sits in Industrial Design and could be store/retail or digital service design; `Annotation UI` sits in Engineering and could be UI engineering or annotation work). `Service Design Program Manager, Support` is the fourth: the `Support` word fires the `non-design-role` exclude against the `service design` include, but programme-manager scope still needs the model.
- **Risk:** a `Member of Technical Staff` exclude would decide the UI title, but could hide a design engineer; a `Retail Experience` include would hide physical retail design; the current default conflict is the honest state.
- **Size:** — (no rule)

### 22. Product design engineer / physical engineering product designer
- **Count:** 2 · **Bin:** truly ambiguous, needs the description or a model
- **Examples:** `Product Designer, Physical Engineering` (openai); `Staff Product Design Engineer` (samsara) — only titles in group
- **Rule change:** None; leave the `product design` + `engineering`/`physical-evidence` conflict to the model.
- **Risk:** `Product Design Engineer` can be a digital design engineer/design-systems engineer or a hardware product design engineer (samsara sits in Hardware Engineering; openai's title says Physical Engineering); a blanket `product` + `engineering` out-of-scope rule would hide digital design engineers, while an include would admit hardware packaging roles such as `Senior Packaging Product Design Engineer`.
- **Size:** — (no rule)

## Totals

| Bin | Count |
|---|---:|
| Clearly product design or UX (would be in scope) | 29 |
| Clearly not (out of scope) | 125 |
| Truly ambiguous, needs description or model | 30 |
| **Total** | **184** |

## Rule-change summary

| # | Group | Count | Bin | Proposed rule | Main risk | Size |
|---:|---|---:|---|---|---|---|
| 1 | Product Designer blocked by closed grammar | 10 | in scope | Relax head grammar: manager/rank before comma, `or`, `staff`, compound modifiers, tail year/level, `product & service designer` | `Program Manager, Product Design` / `Manager, Design Systems` false positives; `Chief of Staff` must stay held | M |
| 2 | UX/user research includes and grammar | 6 | in scope | Add `experience research(?:er|ers)?` and `user experience (?:\(ux\) )?research`; add `quantitative`/`qualitative` modifiers and `staff` before modifier+phrase | Customer/Employee Experience Researcher false positives; keep market-research exclude | S |
| 3 | Product/UX designer hit by domain/team exclude | 6 | in scope | Exempt `developer experience`/`developer foundations`; ignore non-physical exclude in tail after explicit designer phrase | `Product Designer, Marketing` ambiguity; keep physical-evidence excludes; packaging example unaffected | M |
| 4 | Bare design leadership with role-naming department | 4 | in scope | Extend `roleOfContext` raise to Head/VP/Director/Manager of Design when department names one taxonomy role or domain + Design | Product/Brand Design departments may house ops/brand leaders; General Design stays held | M |
| 5 | Designer + product/experience area, no alias | 3 | in scope | Add loose includes for `experience designers?` (guarded) and `designers?[ ,]+(?:product experiences?|design platforms?)` | Experience Designer can be CX/EX; Design Platform can be brand/design-ops | S |
| 6 | Non-UX research roles (AI, ML, security, market, people, economics) | 42 | out of scope | Exclude `research`/`researcher` paired with non-design domain words; keep UX/product design research includes | `AI Product/UX Researcher` could be design research; default include+exclude stays uncertain | M |
| 7 | Non-research jobs in research orgs | 30 | out of scope | Exclude non-design job heads (programme/project manager, operations, grants, site lead, TPM, MTS, analyst, operator) carrying `research` | `UX Research Program Manager` / `Design Research Operations` are design-adjacent ops | M |
| 8 | Marketing/creative roles | 19 | out of scope | Extend marketing/creative exclude for creative director/lead/strategist/operations/production/management/direction/content; leave bare Creative and Creative Technologist ambiguous | `Creative Director, Product Design` can be design leadership; do not add precedence to out_of_scope | S |
| 9 | Copywriters | 5 | out of scope | Replace ambiguous `en-a-copywriter` with marketing exclude; add includes for ux/content/product copywriter | `Product Copywriter` may be UX writing; keep content/UX include path | S |
| 10 | Marketing/brand content strategy | 4 | out of scope | Exclude generic `content strateg(?:ist|y)` (group marketing); keep `ux content strategist` include | `Content Strategist, Product Design` could be UX content strategy | S |
| 11 | Learning/instructional design | 4 | out of scope | Add `learning design(?:er|ers)?` to `en-x-other-design` | `Learning Platform Product Designer` must remain in scope | S |
| 12 | Other design crafts (spatial, narrative, manufacturing, production) | 5 | out of scope | Add `spatial`, `production`, `narrative`, `manufacturing` to other-design/game/physical exclude vocabularies | Product include in same title stays uncertain; Production Designer film/marketing distinction | S |
| 13 | Non-product design on non-design job/domain | 11 | out of scope | Exclude policy/compensation/warehouse/chip/silicon/RTSM/technical design, account directors and program managers | `Program Manager, Product Design` / `Technical Designer` design-adjacent false positives | M |
| 14 | Engineering roles with Design Systems/System | 4 | out of scope | Add explicit-engineering exclude group and precedence for `systems` + explicit engineering roles; bare Design Systems Engineer stays uncertain | `Member of Technical Staff, Design Systems` design-systems engineer may do design work | M |
| 15 | Packaging/hardware product design engineer | 1 | out of scope | Add physical-engineering exclude for packaging/mechanical/industrial/hardware/manufacturing product design engineer; precedence for product | Must not sweep `Product Designer, Physical Engineering` or `Staff Product Design Engineer` | S |
| 16 | Creative / creative technologist | 2 | ambiguous | None; leave ambiguous to model | Creative Technologist may be design technologist; bare Creative may be brand/marketing | — |
| 17 | Bare Researcher in design/product/game/lab | 7 | ambiguous | None; leave to model | Blanket researcher include would admit AI/security/market researchers | — |
| 18 | Bare Design leadership in game/visual/infrastructure | 4 | ambiguous | None; leave to model | Game design vs product design; visual/infrastructure teams | — |
| 19 | Visual Designer | 3 | ambiguous | None; leave ambiguous | Product UI visual vs brand/editorial visual | — |
| 20 | Generic/web/digital/intern Designer | 8 | ambiguous | None; leave ambiguous | Marketing web vs product UI; no role word | — |
| 21 | Single ambiguous design-word titles | 4 | ambiguous | None; leave to model (Service Design Program Manager conflict with `Support` also needs model) | Design Staff/MTS could be design engineer; Retail Experience could be physical | — |
| 22 | Product Design Engineer / Physical Engineering | 2 | ambiguous | None; leave product+engineering conflict to model | Digital vs hardware design engineer; packaging counterexample | — |

- **In scope:** 29 · **Out of scope:** 125 · **Truly ambiguous:** 30 · **Total:** 184 = 29 + 125 + 30.
