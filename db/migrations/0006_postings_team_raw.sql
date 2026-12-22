-- Row D8a (backlog 167). Adds ONE nullable column, `postings.team_raw`: the feed's team text, verbatim
-- (Lever `categories.team`; Greenhouse has no such field). `department_raw` and `team_raw` are two different
-- things in the feeds that have both, so the team is never copied into the department. The column is part
-- of `input_hash` from `INPUT_HASH_VERSION` 2 (`db/inputHash.ts`): marketing rules may read the team, so a
-- changed team must reclassify the posting.
-- No existing row is touched and there is nothing to backfill: every stored posting reads NULL (no team).
-- There is NO deployed data (local only until L1), so nothing is rehashed here: an existing row keeps its
-- version 1 `input_hash` until its next full write, which is consistent because `visible_postings` compares
-- the stored `input_hash` of the posting with the one stored on its classification (stored against stored),
-- never a hash recomputed by the code. ADD COLUMN of a nullable column without a default is a catalog change;
-- the CHECK is added on a column that is NULL everywhere, so its validation scan passes at once.
ALTER TABLE "postings" ADD COLUMN "team_raw" text;--> statement-breakpoint
ALTER TABLE "postings" ADD CONSTRAINT "postings_team_raw_check" CHECK ("postings"."team_raw" IS NULL OR char_length("postings"."team_raw") <= 500);
