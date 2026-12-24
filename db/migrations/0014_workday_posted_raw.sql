-- Row D26d (Workday, W-AC4 of J124). Adds TWO nullable columns to `postings`: `ats_posted_raw`, the feed's OWN posted-date text,
-- verbatim, and `ats_posted_raw_at`, the instant the adapter READ it. Workday's list gives only a RELATIVE phrase ("Posted Today",
-- "Posted Yesterday", "Posted 3 Days Ago", "Posted 30+ Days Ago"); "Posted Today" is true only at the time it was read, so the two are
-- stored together and a CHECK keeps them set together or both NULL. `ats_posted_at` stays NULL for such a posting: the phrase is never
-- turned into an exact date (principle 1), and a reader may only say "listed as 'Posted Today' when checked N ago". Not part of
-- `input_hash` (a phrase that changes every day must never reclassify a posting), no index, nothing read by `visible_postings`.
-- Why a migration (no existing column fits): `ats_revision` is the feed's change stamp and drives the index-then-detail comparison,
-- `ats_posted_at` is a timestamp, and no other column holds free feed text and its read time.
-- No existing row is touched and there is nothing to backfill: every stored posting reads NULL for both (the feed that never
-- sent such a phrase has none). ADD COLUMN of a nullable column without a default is a catalog change; the CHECK is added on
-- columns that are NULL everywhere, so its validation scan passes at once. The CHECK states: both NULL or both set, and the
-- text 1 to 200 characters (the core's `LIMITS.postedRaw`: the table is never stricter than the core, D9a) and not blank under the same
-- pattern as `ats_revision` (equal to JS `trim()`).
ALTER TABLE "postings" ADD COLUMN "ats_posted_raw" text;--> statement-breakpoint
ALTER TABLE "postings" ADD COLUMN "ats_posted_raw_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "postings" ADD CONSTRAINT "postings_ats_posted_raw_check" CHECK (("postings"."ats_posted_raw" IS NULL) = ("postings"."ats_posted_raw_at" IS NULL) AND ("postings"."ats_posted_raw" IS NULL OR (char_length("postings"."ats_posted_raw") BETWEEN 1 AND 200 AND "postings"."ats_posted_raw" !~ '^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$')));