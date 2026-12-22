-- Rollback of 0006: drops the check and the column. The stored team texts are NOT recoverable by the up
-- migration (it adds the column as NULL). Every other column of every row, `input_hash` included, is untouched:
-- a row written at hash version 2 keeps that hash, which a later full write (with the version-1 code, if the
-- code were rolled back too) would replace. There is no deployed data, so this is a local-development matter.
ALTER TABLE "postings" DROP CONSTRAINT "postings_team_raw_check";--> statement-breakpoint
ALTER TABLE "postings" DROP COLUMN "team_raw";
