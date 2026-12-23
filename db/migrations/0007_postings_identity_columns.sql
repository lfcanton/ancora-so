-- Row D9a (backlog 166, 201, 214, 217; contracts C4 and C6). Persists what clustering (D9b, C4) and the rules
-- classifier (D10b) will READ, so that neither needs another migration. The core already computes all three
-- values for every posting; until now `postings` stored none of them in a usable form.
--   requisition_id text NULL         the feed's requisition id, trimmed (C4: a requisition id shown in both feeds
--                                    is one way two postings may merge). NULL when the feed has none, when it is
--                                    blank, or when a later fetch no longer carries one: it is an identity hint,
--                                    not a description, so "not stated" is never guessed. NOT part of `input_hash`.
--   locations_raw text[] NOT NULL    every listed location in the feed's order, blank entries and exact repeats
--                                    removed (first occurrence kept); '{}' when the feed lists none. C4 derives ONE
--                                    location key per entry, and `/out/{id}?loc={n}` indexes into this order (C1),
--                                    so the order is a contract. `location_raw` (the joined text, hashed) is
--                                    unchanged; normalising an entry for the location hash is D9b's job, so each
--                                    entry is stored as the feed gave it. NOT part of `input_hash`.
--   salary jsonb NULL                the core's validated structured pay `{min, max, currency, period}`, NULL when
--                                    the feed has none. D10b re-runs rules over stored rows (C6 staged rollout)
--                                    and cannot re-parse `salary_raw`. Nothing infers a base range from OTE or
--                                    multi-tier text (backlog 214): adapters return NULL there.
-- `salary` is NOT part of `input_hash` and `INPUT_HASH_VERSION` stays 2. Reason: `salary_raw` (which IS hashed) is
-- either the feed's own text or a canonical rendering of these very numbers, so a numeric change shows up in the
-- hash in every case where it matters; the residual (structured pay changes while the feed's text stays identical)
-- is a backlog line (214). The three columns are written by the commit like `apply_url` and `ats_posted_at`: a
-- change in any of them with an unchanged `input_hash` still triggers a content write (`postingWrites.ts`).
-- The CHECKs state what a CHECK can state without a subquery or a function created here:
--   requisition_id: NULL, or 1 to 256 characters (the core's `LIMITS.requisitionId`, the brief said 200: the table
--     must never be stricter than the core, or a posting the core accepts would roll back the board's commit) and
--     not blank under the same pattern as `ats_revision` (`ATS_REVISION_BLANK_PATTERN`, equal to JS `trim()`).
--   locations_raw: at most 100 entries (`LIMITS.locations`), no NULL entry and no empty-string entry. An entry of
--     only whitespace cannot be tested without a subquery over the array, so it is the core's business (`nonBlank`
--     in the validator, `trim` in `normalizePosting`, both tested); the database refuses the empty string and NULL.
--   salary: NULL, or a JSON object with exactly the four members of the core's `salarySchema` (`min`, `max`,
--     `currency`, `period`), each present, `min` and `max` a number or JSON null, `currency` a string of three
--     capital letters or JSON null, `period` a string or JSON null. The ALLOWED periods stay the core's business
--     (`SALARY_PERIODS`): nothing here lists `week`. D10b decides what `week` means for classifications (no
--     conversion; a migration adds it to `classifications_salary_period_check`, backlog 217). `min <= max` and
--     non-negative numbers are likewise the core's rules.
-- Staged like 0005/0006: ADD COLUMN (a nullable column and a column with a constant default are catalog changes in
-- Postgres 11 and later), the data step, then each CHECK NOT VALID and VALIDATE. The runner (`db/migrate.ts`) applies
-- the whole file in ONE transaction, so the table lock is held until the last VALIDATE ends; that is acceptable only
-- because there is NO deployed data (local only until L1) and the new columns are empty or default everywhere.
-- Data step (backlog 201). The three columns start empty for every stored row (requisition_id NULL, locations_raw
-- '{}', salary NULL). A Greenhouse row whose stored `ats_revision` equals the listed stamp would be reported as
-- "unchanged" and never refetched, so it would never fill them. Setting every stamp to NULL makes
-- `loadKnownPostings` leave those rows out of the `known` map, the adapter treats them as unknown and fetches the
-- detail, and the commit writes the three columns (an adapter that is not index-then-detail refills them on its next
-- poll anyway: stored '{}' differs from the feed's list). The stamps are not restored by the down migration: the
-- next fetch rewrites them. `location_raw` is NOT split back into `locations_raw` here: a joined text is ambiguous
-- (a single location may contain " | "), and the refetch fills the real list.
ALTER TABLE "postings" ADD COLUMN "requisition_id" text;--> statement-breakpoint
ALTER TABLE "postings" ADD COLUMN "locations_raw" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "postings" ADD COLUMN "salary" jsonb;--> statement-breakpoint
UPDATE "postings" SET "ats_revision" = NULL WHERE "ats_revision" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "postings" ADD CONSTRAINT "postings_requisition_id_check" CHECK ("postings"."requisition_id" IS NULL OR (char_length("postings"."requisition_id") BETWEEN 1 AND 256 AND "postings"."requisition_id" !~ '^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$')) NOT VALID;--> statement-breakpoint
ALTER TABLE "postings" ADD CONSTRAINT "postings_locations_raw_check" CHECK (cardinality("postings"."locations_raw") <= 100 AND array_position("postings"."locations_raw", NULL) IS NULL AND array_position("postings"."locations_raw", '') IS NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "postings" ADD CONSTRAINT "postings_salary_check" CHECK ("postings"."salary" IS NULL OR CASE WHEN jsonb_typeof("postings"."salary") = 'object' THEN ("postings"."salary" ?& ARRAY['min', 'max', 'currency', 'period'] AND ("postings"."salary" - ARRAY['min', 'max', 'currency', 'period']) = '{}'::jsonb AND jsonb_typeof("postings"."salary" -> 'min') IN ('number', 'null') AND jsonb_typeof("postings"."salary" -> 'max') IN ('number', 'null') AND jsonb_typeof("postings"."salary" -> 'currency') IN ('string', 'null') AND jsonb_typeof("postings"."salary" -> 'period') IN ('string', 'null') AND coalesce(("postings"."salary" ->> 'currency') ~ '^[A-Z]{3}$', true)) ELSE false END) NOT VALID;--> statement-breakpoint
ALTER TABLE "postings" VALIDATE CONSTRAINT "postings_requisition_id_check";--> statement-breakpoint
ALTER TABLE "postings" VALIDATE CONSTRAINT "postings_locations_raw_check";--> statement-breakpoint
ALTER TABLE "postings" VALIDATE CONSTRAINT "postings_salary_check";
