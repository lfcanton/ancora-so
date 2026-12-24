-- Rollback of 0009: the two tables go (their primary keys, checks, index, trigger and foreign key with them) and the trigger function. Nothing else was touched by
-- the up migration. The markers and the audit rows are NOT recoverable by the up migration (it creates both tables empty): the next sweep of a version writes the
-- markers again, and the audit trail of the pointer is lost with the table (there is no deployed data: local development only until L1). A sweep that finds a posting
-- with neither a classification nor a marker for the version reports it as `missing`, so a rollback can only ever make a coverage report stricter, never let an
-- unseen posting through.
DROP TABLE "policy_activations";--> statement-breakpoint
DROP FUNCTION policy_activations_guard();--> statement-breakpoint
DROP TABLE "classification_negatives";
