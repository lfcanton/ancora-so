-- Rollback of 0005: drops the check and the column. The stored stamps are NOT recoverable by the up
-- migration (it adds the column as NULL), which is safe: a NULL stamp means "fetch in full", and the
-- descriptions and hashes the stamps protected are separate columns that this rollback does not touch.
ALTER TABLE "postings" DROP CONSTRAINT "postings_ats_revision_check";--> statement-breakpoint
ALTER TABLE "postings" DROP COLUMN "ats_revision";
