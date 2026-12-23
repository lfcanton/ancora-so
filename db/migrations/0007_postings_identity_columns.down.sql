-- Rollback of 0007: drops the three checks and the three columns. The stored requisition ids, location lists and
-- structured pay are NOT recoverable by the up migration (it adds the columns empty); the next fetch writes them
-- again. The `ats_revision` stamps that the up migration reset to NULL are NOT restored either: harmless, because a
-- NULL stamp means "fetch in full" and the next fetch rewrites the stamp. Every other column of every row,
-- `input_hash` and the descriptions included, is untouched. There is no deployed data, so this is a
-- local-development matter.
ALTER TABLE "postings" DROP CONSTRAINT "postings_salary_check";--> statement-breakpoint
ALTER TABLE "postings" DROP CONSTRAINT "postings_locations_raw_check";--> statement-breakpoint
ALTER TABLE "postings" DROP CONSTRAINT "postings_requisition_id_check";--> statement-breakpoint
ALTER TABLE "postings" DROP COLUMN "salary";--> statement-breakpoint
ALTER TABLE "postings" DROP COLUMN "locations_raw";--> statement-breakpoint
ALTER TABLE "postings" DROP COLUMN "requisition_id";
