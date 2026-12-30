# Morning card for Luis, 2026-12-30 (one page)

## Decided
- **J207 O2:** a role that names a country and no city is published and shown as the country (`Poland`, `Canada, United States`), work mode "Not stated" unless it says one. Built, checked and rehearsed locally (not pushed).

## Still yours (taste, with the Lead's recommendation first)
- **J205, the freshness bar in the Peek ("checked 58 min ago" with a bar under it that is wider than and offset from the text):** O2 put the bar on its own line under the text, same width as the list's bar (recommended: keeps the signal, removes the glitch); O1 remove the bar in the Peek only; O3 leave it.
- **J206, header logo a little too big:** O1 wordmark to the 24 px step of the scale (recommended); O2 22 px; O3 leave it.
- Also waiting, not for this morning: J203 position of the theme control (footer, right) then row Q6; PRIV-1 text signature; the default "Latin America" region chip.

## What changes on staging (production stays on the fixture)
Published roles **175 to 190**, held for no location **17 to 2**. The 15 more are 11 country-only roles (Stripe, Peloton), Flo Health (Poland) and 3 rescued by city rules (Betterment, HackerRank, SoFi). Only Discord ("San Francisco Bay Area") and Proton ("Barcelona, Geneva") stay held, on purpose. Rehearsed end to end on a local copy of today's data: 39 of 39 browser checks, screenshots approved by the oversight. Evidence: `docs/reviews/loc2v.md`, `docs/reviews/loc1-rollout.md`.

## Rollout window proposed
- **Need from you:** permission to write the new classification rows to the real database and to flip the active rules label (a staging waiver, public launch stays blocked), and a time.
- **Duration:** about 30 minutes end to end. Sweep, validate and the push about 10 minutes (the label and code disagree for seconds, between the push and the activation, while no Ingest runs), then one publishing Ingest of 3 to 17 minutes, then 5 minutes of checks on staging. Best done right after a successful Ingest, so the roles have about 7 hours of freshness left.
- **Rollback (rehearsed on the local copy, `docs/reviews/loc2r.md`):** label back (under 1 s), revert of the merge pushed to `main` (a few minutes of Vercel build, unverified), then one publishing Ingest (about 3 minutes). Numbers return exactly (175 published, 17 held). While the old web is live and the new data is still the served generation, staging shows "Roles can't be confirmed right now" for about 3 to 5 minutes (it fails closed, nothing false; staging is behind SSO, production is the fixture).
- **What a visitor sees:** nothing changes for existing roles; during the seconds of disagreement, a role that is new in an Ingest running at that moment would wait for the next one (no Ingest runs then). Production is unaffected.

## Cron state (decide before the window)
GitHub's schedule for the Ingest has fired once (11:44 UTC) after being late for hours; the Purge fired once. Until it fires reliably, a T3 scheduled task dispatches the Ingest every 2 hours. **Proposal:** keep that task as the scheduler until the GitHub cron fires twice in a row, pause it only during the window, and put the window after a Plan B run.

## Also owed
Revoke the one-day Vercel token (J105) at the end of the night work.
