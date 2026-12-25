# Seed list proposal (J146 O1, backlog 249 g)

Proposal only, nothing imported. Produced 2026-12-25 by a research agent (Sonnet 5.5). The machine-readable list is [`seed/proposed-boards.json`](../seed/proposed-boards.json) (same format as `seed/boards.json`, `approvedBy: "agent"`). The founder approves before any import; the importer adds candidates only, at most 50 new boards per run (J132 b).

## 1. Summary

- **203 verified boards at 203 companies** (a board is verified when its public list endpoint answered 200 with the expected JSON, XML or RSS and at least one posting, and robots.txt did not disallow the path).
- **105 of them have at least one design-like title**, 98 have none right now (rough keyword count: design, UX, UI, user research, researcher; see section 5).
- Per ATS: greenhouse 113, ashby 63, personio 9, lever 9, teamtailor 4, recruitee 3, workable 2.
- Per region (my own knowledge of each company's HQ, **unverified**): DACH 31, UK and Ireland 20, Benelux 7, France 11, Nordics 11, Iberia 5, Italy 1, Central and Eastern Europe 2, Remote-first and global scale-ups 17, Well-known product companies (global, US-led) 98.
- 361 candidates rejected (section 3), out of 564 tried.
- **Requests: 594 of 600** (4 to public GitHub for a public slug list, 590 to ATS hosts). By host class: boards-api.greenhouse.io 266, api.ashbyhq.com 97, api.lever.co 70, *.jobs.personio.de 56, *.teamtailor.com 41, *.recruitee.com 38, *.pinpointhq.com 12, apply.workable.com 10. Status counts: 200: 296, 301: 34, 302: 3, 401: 2, 404: 255.
- Blocked, challenged or refused (403, 429, challenge): none. No retries. User-Agent `ancora/1.0 (+https://ancora.so; hello@ancora.so)`, one request at a time, at least 2.1 s between any two requests, no cookies, no credentials, redirects not followed.
- robots.txt: read once per host (per tenant host for Recruitee, Personio, Teamtailor and Pinpoint). A tenant host whose robots.txt did not answer 200 was treated as "no tenant here" and its feed was not requested.

How candidates were found: my own knowledge of companies that hire designers (Europe first), plus company names and slugs from the public dataset `ConorsCode/open-jobs-data` (`companies.json`, MIT, read once; names and slugs only, none of its postings used). Every board below was verified by my own request; only the company name came from elsewhere. No LinkedIn, no paid or logged-in board, no other board's listings.

## 2. Verified boards by region

Country is "not stated" throughout: no feed field states the company's own country reliably, and J132 f keeps inferred countries out. The `country` of every company in the JSON is `null`. Region is my own grouping, **unverified**. "Design-like" is a rough keyword count on titles, so it includes false positives such as "Design Engineer" or "Applied Researcher".

### DACH (31)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| Helsing | helsing.ai | not stated | greenhouse | `helsing` | 153 | 7 |
| Raisin | raisin.com | not stated | greenhouse | `raisin` | 26 | 4 |
| HelloFresh | hellofresh.com | not stated | greenhouse | `hellofresh` | 331 | 3 |
| Proton | proton.me | not stated | greenhouse | `proton` | 42 | 3 |
| n8n | n8n.io | not stated | ashby | `n8n` | 75 | 2 |
| Personio | personio.com | not stated | personio | `personio` | 68 | 2 |
| SumUp | sumup.com | not stated | greenhouse | `sumup` | 312 | 2 |
| Langdock | langdock.com | not stated | ashby | `langdock` | 4 | 1 |
| ottonova | ottonova.de | not stated | personio | `ottonova` | 9 | 1 |
| Staffbase | staffbase.com | not stated | greenhouse | `staffbase` | 27 | 1 |
| Bitpanda | bitpanda.com | not stated | greenhouse | `bitpanda` | 18 | 0 |
| Celonis | celonis.com | not stated | greenhouse | `celonis` | 249 | 0 |
| Clark | clark.de | not stated | personio | `clark` | 6 | 0 |
| commercetools | commercetools.com | not stated | greenhouse | `commercetools` | 17 | 0 |
| Contabo | contabo.com | not stated | personio | `contabo` | 10 | 0 |
| Contentful | contentful.com | not stated | greenhouse | `contentful` | 12 | 0 |
| DeepL | deepl.com | not stated | ashby | `deepl` | 7 | 0 |
| Everphone | everphone.com | not stated | personio | `everphone` | 9 | 0 |
| Grover | grover.com | not stated | greenhouse | `grover` | 6 | 0 |
| Mobimeo | mobimeo.com | not stated | personio | `mobimeo` | 1 | 0 |
| N26 | n26.com | not stated | greenhouse | `n26` | 17 | 0 |
| orderbird | orderbird.com | not stated | personio | `orderbird` | 4 | 0 |
| Parloa | parloa.com | not stated | ashby | `parloa` | 26 | 0 |
| RaiseNow | raisenow.com | not stated | personio | `raisenow` | 1 | 0 |
| Ratepay | ratepay.com | not stated | personio | `ratepay` | 1 | 0 |
| Scandit | scandit.com | not stated | greenhouse | `scandit` | 12 | 0 |
| Solaris | solarisgroup.com | not stated | greenhouse | `solarisbank` | 15 | 0 |
| Storyblok | storyblok.com | not stated | greenhouse | `storyblok` | 9 | 0 |
| Trade Republic | traderepublic.com | not stated | greenhouse | `traderepublicbank` | 36 | 0 |
| trivago | trivago.com | not stated | greenhouse | `trivago` | 14 | 0 |
| Trusted Shops | trustedshops.com | not stated | recruitee | `trustedshops` | 14 | 0 |

### UK and Ireland (20)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| Graphcore | graphcore.ai | not stated | greenhouse | `graphcore` | 135 | 11 |
| Flo Health | flo.health | not stated | greenhouse | `flohealth` | 35 | 6 |
| Intercom | intercom.com | not stated | greenhouse | `intercom` | 168 | 6 |
| Deliveroo | deliveroo.co.uk | not stated | greenhouse | `deliveroo` | 182 | 5 |
| Tide | tide.co | not stated | greenhouse | `tide` | 81 | 4 |
| Attio | attio.com | not stated | ashby | `attio` | 25 | 2 |
| Monzo | monzo.com | not stated | greenhouse | `monzo` | 63 | 2 |
| Gymshark | gymshark.com | not stated | greenhouse | `gymshark` | 10 | 1 |
| Synthesia | synthesia.io | not stated | ashby | `synthesia` | 14 | 1 |
| Blockchain.com | blockchain.com | not stated | greenhouse | `blockchain` | 47 | 0 |
| Cleo | meetcleo.com | not stated | greenhouse | `cleo` | 11 | 0 |
| ElevenLabs | elevenlabs.io | not stated | ashby | `elevenlabs` | 66 | 0 |
| GoCardless | gocardless.com | not stated | greenhouse | `gocardless` | 27 | 0 |
| Griffin | griffin.com | not stated | ashby | `griffin` | 7 | 0 |
| Marshmallow | marshmallow.com | not stated | ashby | `marshmallow` | 9 | 0 |
| Stability AI | stability.ai | not stated | greenhouse | `stabilityai` | 5 | 0 |
| Tines | tines.com | not stated | greenhouse | `tines` | 30 | 0 |
| Wayve | wayve.ai | not stated | ashby | `wayve` | 136 | 0 |
| Wise | wise.com | not stated | greenhouse | `wise` | 18 | 0 |
| Zilch | zilch.com | not stated | ashby | `zilch` | 19 | 0 |

### Benelux (7)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| Elastic | elastic.co | not stated | greenhouse | `elastic` | 316 | 3 |
| Adyen | adyen.com | not stated | greenhouse | `adyen` | 194 | 1 |
| Catawiki | catawiki.com | not stated | greenhouse | `catawiki` | 19 | 1 |
| Mollie | mollie.com | not stated | ashby | `mollie` | 38 | 1 |
| CM.com | cm.com | not stated | recruitee | `cmcom` | 19 | 0 |
| Helloprint | helloprint.com | not stated | recruitee | `helloprint` | 3 | 0 |
| Weaviate | weaviate.io | not stated | ashby | `weaviate` | 1 | 0 |

### France (11)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| Alan | alan.com | not stated | ashby | `alan` | 119 | 3 |
| Dust | dust.tt | not stated | ashby | `dust` | 29 | 1 |
| lemlist | lemlist.com | not stated | ashby | `lemlist` | 20 | 1 |
| Algolia | algolia.com | not stated | greenhouse | `algolia` | 22 | 0 |
| Dataiku | dataiku.com | not stated | greenhouse | `dataiku` | 32 | 0 |
| Heetch | heetch.com | not stated | lever | `heetch` | 29 | 0 |
| Mirakl | mirakl.com | not stated | greenhouse | `mirakl` | 19 | 0 |
| PhotoRoom | photoroom.com | not stated | ashby | `photoroom` | 7 | 0 |
| Poolside | poolside.ai | not stated | ashby | `poolside` | 3 | 0 |
| Swan | swan.io | not stated | ashby | `swan` | 5 | 0 |
| Swile | swile.co | not stated | lever | `swile` | 25 | 0 |

### Nordics (11)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| Oura | ouraring.com | not stated | greenhouse | `oura` | 98 | 6 |
| Lovable | lovable.dev | not stated | ashby | `lovable` | 72 | 4 |
| Polestar | polestar.com | not stated | teamtailor | `polestar` | 15 | 1 |
| RELEX Solutions | relexsolutions.com | not stated | greenhouse | `relex` | 30 | 1 |
| Bambuser | bambuser.com | not stated | teamtailor | `bambuser` | 3 | 0 |
| Neo4j | neo4j.com | not stated | greenhouse | `neo4j` | 54 | 0 |
| Pleo | pleo.io | not stated | ashby | `pleo` | 19 | 0 |
| Schibsted | schibsted.com | not stated | teamtailor | `schibsted` | 32 | 0 |
| Templafy | templafy.com | not stated | teamtailor | `templafy` | 2 | 0 |
| Truecaller | truecaller.com | not stated | greenhouse | `truecaller` | 39 | 0 |
| Wolt | wolt.com | not stated | greenhouse | `wolt` | 190 | 0 |

### Iberia (5)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| Sword Health | swordhealth.com | not stated | greenhouse | `swordhealth` | 19 | 1 |
| Cabify | cabify.com | not stated | greenhouse | `cabify` | 24 | 0 |
| Feedzai | feedzai.com | not stated | greenhouse | `feedzai` | 9 | 0 |
| Typeform | typeform.com | not stated | greenhouse | `typeform` | 6 | 0 |
| Wallapop | wallapop.com | not stated | greenhouse | `wallapop` | 9 | 0 |

### Italy (1)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| Musixmatch | musixmatch.com | not stated | lever | `musixmatch` | 6 | 0 |

### Central and Eastern Europe (2)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| Preply | preply.com | not stated | ashby | `preply` | 96 | 0 |
| Veriff | veriff.com | not stated | greenhouse | `veriff` | 6 | 0 |

### Remote-first and global scale-ups (17)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| Canonical | canonical.com | not stated | greenhouse | `canonical` | 319 | 8 |
| Tailscale | tailscale.com | not stated | greenhouse | `tailscale` | 102 | 6 |
| GitLab | gitlab.com | not stated | greenhouse | `gitlab` | 246 | 4 |
| Mozilla | mozilla.org | not stated | greenhouse | `mozilla` | 129 | 2 |
| Wikimedia Foundation | wikimedia.org | not stated | greenhouse | `wikimedia` | 17 | 2 |
| Bitwarden | bitwarden.com | not stated | greenhouse | `bitwarden` | 21 | 1 |
| Calendly | calendly.com | not stated | greenhouse | `calendly` | 2 | 1 |
| Supabase | supabase.com | not stated | ashby | `supabase` | 78 | 1 |
| Contentstack | contentstack.com | not stated | greenhouse | `contentstack` | 14 | 0 |
| Culture Amp | cultureamp.com | not stated | greenhouse | `cultureamp` | 24 | 0 |
| Grafana Labs | grafana.com | not stated | greenhouse | `grafanalabs` | 97 | 0 |
| Hugging Face | huggingface.co | not stated | workable | `huggingface` | 7 | 0 |
| Lattice | lattice.com | not stated | greenhouse | `lattice` | 14 | 0 |
| Netlify | netlify.com | not stated | greenhouse | `netlify` | 2 | 0 |
| PostHog | posthog.com | not stated | ashby | `posthog` | 6 | 0 |
| Remote | remote.com | not stated | greenhouse | `remote` | 2 | 0 |
| Zapier | zapier.com | not stated | ashby | `zapier` | 2 | 0 |

### Well-known product companies (global, US-led) (98)

| Company | Domain | Country | ATS | Slug | Postings | Design-like |
|---|---|---|---|---|---|---|
| OpenAI | openai.com | not stated | ashby | `openai` | 878 | 37 |
| Stripe | stripe.com | not stated | greenhouse | `stripe` | 721 | 25 |
| Brex | brex.com | not stated | greenhouse | `brex` | 283 | 22 |
| Figma | figma.com | not stated | greenhouse | `figma` | 152 | 20 |
| Riot Games | riotgames.com | not stated | greenhouse | `riotgames` | 189 | 17 |
| Harvey | harvey.ai | not stated | ashby | `harvey` | 329 | 16 |
| Anthropic | anthropic.com | not stated | greenhouse | `anthropic` | 736 | 15 |
| Epic Games | epicgames.com | not stated | greenhouse | `epicgames` | 105 | 15 |
| Palantir | palantir.com | not stated | lever | `palantir` | 315 | 14 |
| Asana | asana.com | not stated | greenhouse | `asana` | 117 | 11 |
| Perplexity | perplexity.ai | not stated | ashby | `perplexity` | 152 | 11 |
| Robinhood | robinhood.com | not stated | greenhouse | `robinhood` | 218 | 11 |
| Databricks | databricks.com | not stated | greenhouse | `databricks` | 719 | 10 |
| Duolingo | duolingo.com | not stated | greenhouse | `duolingo` | 61 | 9 |
| Ashby | ashbyhq.com | not stated | ashby | `ashby` | 57 | 8 |
| Samsara | samsara.com | not stated | greenhouse | `samsara` | 309 | 8 |
| Affirm | affirm.com | not stated | greenhouse | `affirm` | 202 | 7 |
| Coinbase | coinbase.com | not stated | greenhouse | `coinbase` | 214 | 7 |
| Roblox | roblox.com | not stated | greenhouse | `roblox` | 255 | 7 |
| Headway | headway.co | not stated | ashby | `headway` | 76 | 6 |
| Okta | okta.com | not stated | greenhouse | `okta` | 314 | 6 |
| WHOOP | whoop.com | not stated | ashby | `whoop` | 71 | 6 |
| Gusto | gusto.com | not stated | greenhouse | `gusto` | 87 | 5 |
| Linear | linear.app | not stated | ashby | `linear` | 30 | 5 |
| Mercury | mercury.com | not stated | greenhouse | `mercury` | 54 | 5 |
| Veeva | veeva.com | not stated | lever | `veeva` | 869 | 5 |
| Baseten | baseten.co | not stated | ashby | `baseten` | 118 | 4 |
| Datadog | datadoghq.com | not stated | greenhouse | `datadog` | 375 | 4 |
| Eight Sleep | eightsleep.com | not stated | ashby | `eightsleep` | 33 | 4 |
| Notion | notion.so | not stated | ashby | `notion` | 174 | 4 |
| Pinterest | pinterest.com | not stated | greenhouse | `pinterest` | 137 | 4 |
| Airbnb | airbnb.com | not stated | greenhouse | `airbnb` | 198 | 3 |
| Chime | chime.com | not stated | greenhouse | `chime` | 75 | 3 |
| Discord | discord.com | not stated | greenhouse | `discord` | 27 | 3 |
| Faire | faire.com | not stated | greenhouse | `faire` | 69 | 3 |
| Glean | glean.com | not stated | greenhouse | `gleanwork` | 111 | 3 |
| Lyft | lyft.com | not stated | greenhouse | `lyft` | 154 | 3 |
| Peloton | onepeloton.com | not stated | greenhouse | `peloton` | 56 | 3 |
| Render | render.com | not stated | ashby | `render` | 48 | 3 |
| Twilio | twilio.com | not stated | greenhouse | `twilio` | 111 | 3 |
| Betterment | betterment.com | not stated | greenhouse | `betterment` | 14 | 2 |
| Cloudflare | cloudflare.com | not stated | greenhouse | `cloudflare` | 542 | 2 |
| Dropbox | dropbox.com | not stated | greenhouse | `dropbox` | 82 | 2 |
| Gamma | gamma.app | not stated | ashby | `gamma` | 18 | 2 |
| LangChain | langchain.com | not stated | ashby | `langchain` | 99 | 2 |
| Mercor | mercor.com | not stated | ashby | `mercor` | 97 | 2 |
| Mixpanel | mixpanel.com | not stated | greenhouse | `mixpanel` | 42 | 2 |
| Reddit | reddit.com | not stated | greenhouse | `reddit` | 170 | 2 |
| Rula | rula.com | not stated | ashby | `rula` | 24 | 2 |
| SoFi | sofi.com | not stated | greenhouse | `sofi` | 70 | 2 |
| Watershed | watershed.com | not stated | ashby | `watershed` | 39 | 2 |
| Braintrust | braintrust.dev | not stated | ashby | `braintrust` | 41 | 1 |
| Cohere | cohere.com | not stated | ashby | `cohere` | 141 | 1 |
| HackerRank | hackerrank.com | not stated | greenhouse | `hackerrank` | 30 | 1 |
| Kickstarter | kickstarter.com | not stated | greenhouse | `kickstarter` | 3 | 1 |
| Krea | krea.ai | not stated | ashby | `krea` | 7 | 1 |
| Modal | modal.com | not stated | ashby | `modal` | 73 | 1 |
| Mural | mural.co | not stated | ashby | `mural` | 9 | 1 |
| Sardine | sardine.ai | not stated | ashby | `sardine` | 36 | 1 |
| Squarespace | squarespace.com | not stated | greenhouse | `squarespace` | 28 | 1 |
| Substack | substack.com | not stated | ashby | `substack` | 22 | 1 |
| Toast | toasttab.com | not stated | greenhouse | `toast` | 307 | 1 |
| Together AI | together.ai | not stated | greenhouse | `togetherai` | 81 | 1 |
| Vanta | vanta.com | not stated | ashby | `vanta` | 37 | 1 |
| Vercel | vercel.com | not stated | greenhouse | `vercel` | 81 | 1 |
| Wattpad | wattpad.com | not stated | lever | `wattpad` | 17 | 1 |
| AirHelp | airhelp.com | not stated | workable | `airhelp` | 6 | 0 |
| Airtable | airtable.com | not stated | greenhouse | `airtable` | 10 | 0 |
| Aurora Solar | aurorasolar.com | not stated | ashby | `aurorasolar` | 2 | 0 |
| Calm | calm.com | not stated | greenhouse | `calm` | 2 | 0 |
| Carta | carta.com | not stated | greenhouse | `carta` | 60 | 0 |
| Checkr | checkr.com | not stated | greenhouse | `checkr` | 33 | 0 |
| Drata | drata.com | not stated | ashby | `drata` | 7 | 0 |
| Instacart | instacart.com | not stated | greenhouse | `instacart` | 67 | 0 |
| Kapwing | kapwing.com | not stated | lever | `kapwing` | 1 | 0 |
| Khan Academy | khanacademy.org | not stated | greenhouse | `khanacademy` | 5 | 0 |
| Klaviyo | klaviyo.com | not stated | greenhouse | `klaviyo` | 114 | 0 |
| LaunchDarkly | launchdarkly.com | not stated | greenhouse | `launchdarkly` | 29 | 0 |
| Merge | merge.dev | not stated | ashby | `merge` | 20 | 0 |
| Modern Treasury | moderntreasury.com | not stated | ashby | `moderntreasury` | 4 | 0 |
| MongoDB | mongodb.com | not stated | greenhouse | `mongodb` | 441 | 0 |
| MyFitnessPal | myfitnesspal.com | not stated | greenhouse | `myfitnesspal` | 5 | 0 |
| Nextdoor | nextdoor.com | not stated | greenhouse | `nextdoor` | 34 | 0 |
| Outreach | outreach.io | not stated | lever | `outreach` | 14 | 0 |
| PagerDuty | pagerduty.com | not stated | greenhouse | `pagerduty` | 47 | 0 |
| Persona | withpersona.com | not stated | ashby | `persona` | 9 | 0 |
| Pinecone | pinecone.io | not stated | ashby | `pinecone` | 10 | 0 |
| Replit | replit.com | not stated | ashby | `replit` | 31 | 0 |
| Resend | resend.com | not stated | ashby | `resend` | 15 | 0 |
| RunPod | runpod.io | not stated | ashby | `runpod` | 15 | 0 |
| Runway | runwayml.com | not stated | ashby | `runway` | 3 | 0 |
| Secureframe | secureframe.com | not stated | ashby | `secureframe` | 12 | 0 |
| Sentry | sentry.io | not stated | ashby | `sentry` | 32 | 0 |
| Speak | speak.com | not stated | ashby | `speak` | 28 | 0 |
| StockX | stockx.com | not stated | greenhouse | `stockx` | 13 | 0 |
| Suno | suno.com | not stated | ashby | `suno` | 44 | 0 |
| Twitch | twitch.tv | not stated | greenhouse | `twitch` | 46 | 0 |
| Zeta | zeta.tech | not stated | lever | `zeta` | 31 | 0 |

## 3. Rejected and why

**not found (404): slug wrong or board not on this ATS** (229): Getsafe (personio `getsafe`), Aircall (lever `aircall`), Mistral AI (lever `mistral`), Plaid (lever `plaid`), Bitly (lever `bitly`), Docplanner (lever `docplanner`), Welcome to the Jungle (lever `welcometothejungle`), Sumeria (Lydia) (lever `lydia`), Voodoo (lever `voodoo`), OVHcloud (lever `ovhcloud`), TIER (lever `tier`), wefox (lever `wefox`), Lokalise (lever `lokalise`), Payhawk (lever `payhawk`), Vivino (lever `vivino`), Storyblok (lever `storyblok`), Scalapay (lever `scalapay`), Bending Spoons (lever `bending-spoons`), Nexi (lever `nexi`), Wayve (lever `wayve`), Cleo (lever `cleo`), Nutmeg (lever `nutmeg`), OVO (lever `ovoenergy`), Marshmallow (lever `marshmallow`), Tractable (lever `tractable`), Pleo (lever `pleo`), Trustpilot (lever `trustpilot`), Zendesk (lever `zendesk`), Gorillas (lever `gorillas`), tado (lever `tado`), Knowunity (lever `knowunity`), Moonfare (lever `moonfare`), Zenjob (lever `zenjob`), Cazoo (lever `cazoo`), Babylon (lever `babylonhealth`), SumUp (lever `sumup`), Lime (lever `lime`), Bird (lever `bird`), Coinbase (lever `coinbase`), Kraken (lever `kraken`), Ledger (lever `ledger`), Meero (lever `meero`), Deezer (lever `deezer`), Ubisoft (lever `ubisoft`), Bolt (lever `bolt`), Nord Security (lever `nord-security`), Surfshark (lever `surfshark`), Deel (ashby `deel`), Pitch (ashby `pitch`), Framer (ashby `framer`), Raycast (ashby `raycast`), Clay (ashby `clay`), Cursor (Anysphere) (ashby `cursor`), Retool (ashby `retool`), Rippling (ashby `rippling`), Ledgy (ashby `ledgy`), Pigment (ashby `pigment`), Mistral AI (ashby `mistral`), Descript (ashby `descript`), Levels (ashby `levels`), Common Room (ashby `commonroom`), Cedar (ashby `cedar`), Vellum (ashby `vellum`), Mollie (greenhouse `mollie`), Bynder (greenhouse `bynder`), Just Eat Takeaway.com (greenhouse `justeattakeaway`), Bird (greenhouse `messagebird`), Backbase (greenhouse `backbase`), Mambu (greenhouse `mambu`), GetYourGuide (greenhouse `getyourguide`), Delivery Hero (greenhouse `deliveryhero`), AUTO1 Group (greenhouse `auto1`), Taxfix (greenhouse `taxfix`), Forto (greenhouse `forto`), SoundCloud (greenhouse `soundcloud`), Babbel (greenhouse `babbel`), Ecosia (greenhouse `ecosia`), wefox (greenhouse `wefox`), Personio (greenhouse `personio`), sennder (greenhouse `sennder`), Scalable Capital (greenhouse `scalablecapital`), Nuki (greenhouse `nuki`), Adjust (greenhouse `adjust`), FlixBus (greenhouse `flixbus`), Omio (greenhouse `omio`), Sonos (greenhouse `sonos`), Checkout.com (greenhouse `checkoutcom`), Snyk (greenhouse `snyk`), Paddle (greenhouse `paddle`), Thought Machine (greenhouse `thoughtmachine`), TrueLayer (greenhouse `truelayer`), Depop (greenhouse `depop`), Multiverse (greenhouse `multiverse`), Onfido (greenhouse `onfido`), Octopus Energy (greenhouse `octopusenergy`), Moneybox (greenhouse `moneybox`), Zopa (greenhouse `zopa`), Starling Bank (greenhouse `starlingbank`), Wise (legacy slug) (greenhouse `transferwise`), Bulb (greenhouse `bulb`), Ravelin (greenhouse `ravelin`), Improbable (greenhouse `improbable`), Farfetch (greenhouse `farfetch`), Ocado Technology (greenhouse `ocadotechnology`), Mimecast (greenhouse `mimecast`), Workhuman (greenhouse `workhuman`), Qonto (greenhouse `qonto`), Doctolib (greenhouse `doctolib`), BlaBlaCar (greenhouse `blablacar`), Ledger (greenhouse `ledger`), Alan (greenhouse `alan`), Contentsquare (greenhouse `contentsquare`), Back Market (greenhouse `backmarket`), PayFit (greenhouse `payfit`), Spendesk (greenhouse `spendesk`), Pennylane (greenhouse `pennylane`), Swile (greenhouse `swile`), Ankorstore (greenhouse `ankorstore`), Vestiaire Collective (greenhouse `vestiairecollective`), Criteo (greenhouse `criteo`), Sorare (greenhouse `sorare`), Glovo (greenhouse `glovo`), TravelPerk (Perk) (greenhouse `travelperk`), Miro (greenhouse `miro`), Factorial (greenhouse `factorial`), Bolt (greenhouse `bolt`), Pipedrive (greenhouse `pipedrive`), Vinted (greenhouse `vinted`), Docplanner (greenhouse `docplanner`), Bitrise (greenhouse `bitrise`), Prezi (greenhouse `prezi`), Tink (greenhouse `tink`), Klarna (greenhouse `klarna`), Einride (greenhouse `einride`), Lunar (greenhouse `lunar`), Unity (greenhouse `unity3d`), Supercell (greenhouse `supercell`), Northvolt (greenhouse `northvolt`), Trustly (greenhouse `trustly`), Sinch (greenhouse `sinch`), Tibber (greenhouse `tibber`), Sana (greenhouse `sanalabs`), OutSystems (greenhouse `outsystems`), Talkdesk (greenhouse `talkdesk`), Deel (greenhouse `deel`), Oyster (greenhouse `oyster`), Toptal (greenhouse `toptal`), Automattic (greenhouse `automattic`), Buffer (greenhouse `buffer`), Doist (greenhouse `doist`), Zapier (greenhouse `zapier`), Hotjar (greenhouse `hotjar`), Sketch (greenhouse `sketch`), InVision (greenhouse `invision`), Postman (greenhouse `postman`), Amplitude (greenhouse `amplitude`), Etsy (greenhouse `etsy`), Vimeo (greenhouse `vimeo`), Coursera (greenhouse `coursera`), ClassPass (greenhouse `classpass`), Mindbody (greenhouse `mindbody`), Udemy (greenhouse `udemy`), Temporal (greenhouse `temporaltechnologies`), Black Forest Labs (greenhouse `blackforestlabs`), Tessian (lever `tessian`), Casavo (lever `casavo`), Unbabel (lever `unbabel`), Vestiaire Collective (lever `vestiaire-collective`), Ankorstore (lever `ankorstore`), Pennylane (lever `pennylane`), Mirakl (lever `mirakl`), Cognism (lever `cognism`), PLANET (lever `weareplanet`), Agicap (ashby `agicap`), Malt (ashby `malt`), Factorial (ashby `factorial`), CAST AI (ashby `castai`), Monese (ashby `monese`), bunq (ashby `bunq`), Cleo (ashby `cleo`), Vinted (ashby `vinted`), Kraken (ashby `kraken`), SumUp (ashby `sumup`), Mangopay (greenhouse `mangopay`), Getaround (greenhouse `getaround`), Lyst (greenhouse `lyst`), Curve (greenhouse `curve`), Faculty (greenhouse `faculty`), Gousto (greenhouse `gousto`), Darktrace (greenhouse `darktrace`), Bumble (greenhouse `bumble`), Paysend (greenhouse `paysend`), Plum (greenhouse `plum`), Enpal (greenhouse `enpal`), Beekeeper (greenhouse `beekeeper`), Smallpdf (greenhouse `smallpdf`), Moss (greenhouse `getmoss`), 1KOMMA5° (greenhouse `1komma5grad`), Quantum Systems (greenhouse `quantumsystems`), Smartly (greenhouse `smartly`), Varjo (greenhouse `varjo`), WeTransfer (greenhouse `wetransfer`), Mews (greenhouse `mews`), Studocu (greenhouse `studocu`), Lightyear (greenhouse `lightyear`), Holded (greenhouse `holded`), Seedtag (greenhouse `seedtag`), Jobandtalent (greenhouse `jobandtalent`), Paack (greenhouse `paack`), Unbabel (greenhouse `unbabel`), Moneyfarm (greenhouse `moneyfarm`), Prima Assicurazioni (greenhouse `prima`), Musixmatch (greenhouse `musixmatch`), Casavo (greenhouse `casavo`), Grammarly (greenhouse `grammarly`), Productboard (greenhouse `productboard`), Infobip (greenhouse `infobip`), Brainly (greenhouse `brainly`), Booksy (greenhouse `booksy`), Apify (greenhouse `apify`), Rohlik Group (greenhouse `rohlik`), Hopin (greenhouse `hopin`), Tessian (greenhouse `tessian`), Citymapper (greenhouse `citymapper`), Pollen (greenhouse `pollen`), Elvie (greenhouse `elvie`), Bloom & Wild (greenhouse `bloomandwild`), Skyscanner (greenhouse `skyscanner`), Zepz (greenhouse `zepz`).

**tenant host does not answer (robots.txt not 200: no tenant at this host)** (63): Channable (recruitee `channable`), bunq (recruitee `bunq`), Coolblue (recruitee `coolblue`), Sendcloud (recruitee `sendcloud`), Trengo (recruitee `trengo`), Buckaroo (recruitee `buckaroo`), Recruitee (recruitee `recruitee`), Build in Amsterdam (recruitee `buildinamsterdam`), Hike One (recruitee `hikeone`), Fabrique (recruitee `fabrique`), Mirabeau (recruitee `mirabeau`), Tonic (recruitee `tonic`), Studio Dott (recruitee `studiodott`), DEPT (recruitee `dept`), Bynder (recruitee `bynder`), Mendix (recruitee `mendix`), Framer (recruitee `framer`), Usabilla (recruitee `usabilla`), Mollie (recruitee `mollie`), ING (recruitee `ing`), TomTom (recruitee `tomtom`), Elastic (recruitee `elastic`), Taxfix (recruitee `taxfix`), UXPin (recruitee `uxpin`), Brainhub (recruitee `brainhub`), 10Clouds (recruitee `10clouds`), Netguru (recruitee `netguru`), STX Next (recruitee `stx-next`), KPN (recruitee `kpn`), bol (recruitee `bol`), Voi (teamtailor `voi`), Kry (teamtailor `kry`), Storytel (teamtailor `storytel`), Mentimeter (teamtailor `mentimeter`), Epidemic Sound (teamtailor `epidemicsound`), Hemnet (teamtailor `hemnet`), Bokio (teamtailor `bokio`), Fortnox (teamtailor `fortnox`), Readly (teamtailor `readly`), Nordnet (teamtailor `nordnet`), Pagero (teamtailor `pagero`), iZettle (teamtailor `izettle`), Karma (teamtailor `karma`), Legora (teamtailor `legora`), Tink (teamtailor `tink`), Lime (teamtailor `lime`), Klarna (teamtailor `klarna`), Truecaller (teamtailor `truecaller`), HiQ (teamtailor `hiq`), IKEA (teamtailor `ikea`), H&M (teamtailor `hm`), Wolt (teamtailor `wolt`), Vinted (teamtailor `vinted`), Bolt (teamtailor `bolt`), Zalando (teamtailor `zalando`), Dealroom (teamtailor `dealroom`), Peakon (teamtailor `peakon`), Issuu (teamtailor `issuu`), Ageras (teamtailor `ageras`), Dixa (teamtailor `dixa`), Vivino (teamtailor `vivino`), Pleo (teamtailor `pleo`), Lunar (teamtailor `lunar`).

**robots.txt is "User-agent: *, Disallow: /" on the tenant host (personio): not requested. The answer is byte-for-byte the same on every personio tenant that was refused, while verified Personio tenants answered an allow-all file, so I read it as "no public feed enabled or no tenant at this host" (**unverified reading**), not as a company's own choice** (34): smava (personio `smava`), Usercentrics (personio `usercentrics`), Lengoo (personio `lengoo`), Knowunity (personio `knowunity`), Wunderflats (personio `wunderflats`), Choco (personio `choco`), Joblift (personio `joblift`), JUNIQE (personio `juniqe`), mymuesli (personio `mymuesli`), Zenjob (personio `zenjob`), Kenjo (personio `kenjo`), HeyJobs (personio `heyjobs`), Talentry (personio `talentry`), SinnerSchrader (personio `sinnerschrader`), ioki (personio `ioki`), Moonfare (personio `moonfare`), Flink (personio `flink`), Gorillas (personio `gorillas`), Ecosia (personio `ecosia`), TourRadar (personio `tourradar`), Ada Health (personio `adahealth`), sennder (personio `sennder`), Scalable Capital (personio `scalablecapital`), CleverReach (personio `cleverreach`), Finanzcheck (personio `finanzcheck`), Smartlaw (personio `smartlaw`), Babbel (personio `babbel`), scoutbee (personio `scoutbee`), tonies (personio `tonies`), Vivid Money (personio `vivid-money`), Signavio (personio `signavio`), Vimcar (personio `vimcar`), Shopware (personio `shopware`), sevdesk (personio `sevdesk`).

**200 but zero postings (board exists, nothing open)** (23): Mondu (workable `mondu`), Ebury (workable `ebury`), Rapyd (workable `rapyd`), TeamViewer (workable `teamviewer`), Kiwi.com (workable `kiwi`), Peak (workable `peakgames`), MoonPay (workable `moonpay`), Tellent (recruitee `tellent`), tado (personio `tado`), Spotify (lever `spotify`), Highspot (lever `highspot`), Pipedrive (lever `pipedrive`), Satispay (lever `satispay`), Loom (ashby `loom`), Orb (ashby `orb`), Character.AI (ashby `character`), Allegro (greenhouse `allegro`), Remote.com (alt) (greenhouse `remotecom`), Webflow (greenhouse `webflow`), MasterClass (greenhouse `masterclass`), Aleph Alpha (ashby `alephalpha`), Miro (ashby `miro`), Bolt (ashby `bolt`).

**robots.txt is "User-agent: *, Disallow: /" on the tenant host (pinpoint): not requested. The answer is byte-for-byte the same on every pinpoint tenant that was refused, while verified Personio tenants answered an allow-all file, so I read it as "no public feed enabled or no tenant at this host" (**unverified reading**), not as a company's own choice** (12): Gymshark (pinpoint `gymshark`), Zego (pinpoint `zego`), Habito (pinpoint `habito`), Moneyhub (pinpoint `moneyhub`), Hometree (pinpoint `hometree`), Oddbox (pinpoint `oddbox`), Multiverse (pinpoint `multiverse`), OVO (pinpoint `ovo`), Lendable (pinpoint `lendable`), THG (pinpoint `thg`), Cleo (pinpoint `cleo`), ClearScore (pinpoint `clearscore`).

A 404 only means "not this slug on this ATS" (I may have guessed the wrong slug or ATS); it is not a verdict on the company. A board with zero postings today is also not a verdict.

## 4. Not verified

- **Region and domain.** The region is my knowledge of the HQ. Every `canonicalDomain` is **inferred** from my knowledge of the company's own site; I did not request any company site, so each is unverified. A wrong domain would merge or split companies at import.
- **Country.** Not stated for any company (`null` in the JSON).
- **Identity of the board.** I did not check that a slug belongs to the company I named (a slug such as `bolt` or `remote` could be another firm). The postings were not opened. The founder or a later row should spot-check the domain of the apply links before the import.
- **Design-like counts** are a rough title keyword match, not a relevance judgement. Real design roles may be missed (e.g. "Brand", "Creative", "Art Director") and non-design titles counted (e.g. "Hardware Design Engineer").
- **Teamtailor counts** come from the first page of the RSS feed (up to 100 items); a board marked with `+` has more.
- **Ashby** counts exclude postings with `isListed: false`. Lever boards were requested on `api.lever.co` only; a company on the EU host (`api.eu.lever.co`) would have shown as 404 or empty and is in the rejected list, not retried.
- **Terms.** Each ATS is eligible per research §2.1 to §2.1e; no company-level terms were read.
- The importer's own `--dry-run` needs a database URL and was not run; the schema check was run offline instead (section 6).

## 5. How the counts were made

Postings: number of items in the list answer (Greenhouse `jobs`, Lever array, Ashby `jobs` that are listed, Recruitee `offers`, Workable `jobs`, Pinpoint `data`, Personio `position`, Teamtailor `item`). Design-like: title matches `/design|\bux\b|\bui\b|user research|researcher/i`.

## 6. Schema check

The importer's `--dry-run` needs a database URL, so I did not run it (no Postgres started). Instead I ran the repo's own pure validator, `validateSeed` from `pipeline/seed/schema.ts` (the same function `pipeline/seed/schema.test.ts` exercises), offline over `seed/proposed-boards.json` with `today` = 2026-12-25: **OK, 203 companies, 203 boards, no issue** (slug patterns, hosts, canonical domains, no duplicate domain or board, no LinkedIn address). It does not check that a domain is right (section 4).

## 7. The founder's decision

Options (the Lead assigns J codes):

- **A (recommended): approve the 105 boards with at least one design-like title now**, and keep the other 98 verified boards as `candidate` tier for later (they are in the file; import them in a second run or drop them from the file). Reason: they are the boards that produce roles today; the rest cost polls for nothing until a design role appears. At 50 new boards per run this is 3 import runs.
- **B: approve all 203.** Maximum coverage and the discovery of design roles that open later; 5 runs at 50 per run; slightly more polling.
- **C: approve by region or by ATS** (for example Europe only, or drop the US-led product companies). Say which tables in section 2.
- **D: edit the list.** Strike companies by name; I regenerate the JSON.

Before any import, whichever option: a spot-check of the inferred domains (section 4) is cheap and avoids a wrong merge.
