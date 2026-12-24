-- Rollback of 0012: the CHECK and the column go. Any booked unattributed exposure is lost with it (the up migration adds the column as 0): re-run `reconcile` with the console total
-- after rolling forward again to book it back. Every other column of every row is untouched.
ALTER TABLE "model_spend" DROP CONSTRAINT "model_spend_unattributed_check";--> statement-breakpoint
ALTER TABLE "model_spend" DROP COLUMN "unattributed_usd";
