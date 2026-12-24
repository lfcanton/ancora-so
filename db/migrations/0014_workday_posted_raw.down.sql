-- Rollback of 0014: drops the check and the two columns. The stored relative posted-date texts and the instants they were read at are NOT
-- recoverable by the up migration (it adds both as NULL); the next fetch of each Workday posting whose detail is fetched again writes them
-- again. Every other column of every row, `input_hash` included, is untouched (the texts were never part of it).
ALTER TABLE "postings" DROP CONSTRAINT "postings_ats_posted_raw_check";--> statement-breakpoint
ALTER TABLE "postings" DROP COLUMN "ats_posted_raw_at";--> statement-breakpoint
ALTER TABLE "postings" DROP COLUMN "ats_posted_raw";
