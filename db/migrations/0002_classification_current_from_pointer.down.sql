-- Rollback of 0002: the stored flag comes back, computed from the pointer as it is now:
-- is_current = (version = active_policy_version.version). The column is added last (column
-- order is not significant). With one row per (posting, version) the partial unique index
-- holds by construction. The three-column key returns; the two-column key goes.
ALTER TABLE "classifications" ADD COLUMN "is_current" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "classifications" SET "is_current" = true
  WHERE "version" = (SELECT "version" FROM "active_policy_version");--> statement-breakpoint
CREATE UNIQUE INDEX "classifications_current_posting_uq" ON "classifications" USING btree ("posting_id") WHERE "classifications"."is_current";--> statement-breakpoint
ALTER TABLE "classifications" ADD CONSTRAINT "classifications_posting_version_input_uq" UNIQUE("posting_id","version","input_hash");--> statement-breakpoint
ALTER TABLE "classifications" DROP CONSTRAINT "classifications_posting_version_uq";
