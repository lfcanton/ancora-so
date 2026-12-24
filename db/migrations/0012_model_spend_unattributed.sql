-- Row D12 fix round (J122 d). Adds ONE column to `model_spend`: `unattributed_usd`, the exposure the provider console shows that no attempt of the ledger explains. `reconcile` books
-- `max(0, console - (billed + reserved + unattributed))` into it (monotone: it never decreases); the spend guard counts it against the total cap and the optional cap (worst-case
-- attribution: an aggregate console total names no kind, no attempt and no eval run). `billed_usd` stays the sum of the settled attempts, so it can still be audited against `attempts`.
-- Existing rows read 0 (nothing was ever booked). A NOT NULL column with a constant default is a catalog-only change on PostgreSQL 11+ (no table rewrite); the CHECK validates a table
-- of zeros. There is no deployed data before L1.
ALTER TABLE "model_spend" ADD COLUMN "unattributed_usd" numeric(12, 6) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "model_spend" ADD CONSTRAINT "model_spend_unattributed_check" CHECK ("model_spend"."unattributed_usd" >= 0);
