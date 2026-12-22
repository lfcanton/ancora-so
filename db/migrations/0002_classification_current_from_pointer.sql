-- D1a-1: "current" is derived from the version pointer, not stored. A classification is current
-- when classifications.version = active_policy_version.version. Activation and rollback are one
-- UPDATE of that single row; no classification row is rewritten.
--
-- Preconditions and what happens to existing rows (nothing is deleted or rewritten):
--  * Every classification row survives. Rows that were current and sit at the active version stay
--    current (derived). Rows that were current but at another version, and rows that were not
--    current, simply read as not current until the pointer names their version: they are history
--    or staged candidates, exactly as before.
--  * (posting_id, version) must already be unique. The old key allowed two rows for one version
--    with different input hashes; if such rows exist the ADD CONSTRAINT below fails, the
--    transaction rolls back and nothing changes: merge or remove the stale row by hand, then run
--    the migration again. (Nothing writes classifications yet, so this cannot happen before D10.)
ALTER TABLE "classifications" ADD CONSTRAINT "classifications_posting_version_uq" UNIQUE("posting_id","version");--> statement-breakpoint
-- The three-column key is now implied by the stricter two-column one.
ALTER TABLE "classifications" DROP CONSTRAINT "classifications_posting_version_input_uq";--> statement-breakpoint
DROP INDEX "classifications_current_posting_uq";--> statement-breakpoint
ALTER TABLE "classifications" DROP COLUMN "is_current";
