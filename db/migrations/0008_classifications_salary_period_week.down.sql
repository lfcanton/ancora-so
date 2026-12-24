-- Rollback of 0008: the check goes back to year, month, day and hour. A row whose period is `week` would violate it and there is
-- NO honest conversion (backlog 217: a weekly amount is not a monthly or a yearly one), so the whole structured pay of such a row
-- is cleared first (`salary_min`, `salary_max`, `salary_currency` and `salary_period` all NULL: "Not stated"); nothing else of
-- the row changes and no other row is touched. The cleared pay is NOT recoverable by the up migration (it only widens the check):
-- the next classification of the posting writes it again. There is no deployed data, so this is a local-development matter.
UPDATE "classifications" SET "salary_min" = NULL, "salary_max" = NULL, "salary_currency" = NULL, "salary_period" = NULL WHERE "salary_period" = 'week';--> statement-breakpoint
ALTER TABLE "classifications" DROP CONSTRAINT "classifications_salary_period_check";--> statement-breakpoint
ALTER TABLE "classifications" ADD CONSTRAINT "classifications_salary_period_check" CHECK ("classifications"."salary_period" IS NULL OR "classifications"."salary_period" IN ('year', 'month', 'day', 'hour')) NOT VALID;--> statement-breakpoint
ALTER TABLE "classifications" VALIDATE CONSTRAINT "classifications_salary_period_check";
