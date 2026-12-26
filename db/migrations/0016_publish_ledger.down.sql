-- Rollback of 0016: drops the six publication-ledger tables (the references first). The ledger, the sidecars and the Blob call log are NOT recoverable by the up migration (it creates the tables
-- empty): the next publish behaves as a first publish (design 4.8, "ledger lost"): every detail is new, the packs are sealed again and the old Blob files are found by the audit as orphans.
-- `snapshot_pointer`, `active_policy_version` and every other table are untouched.
DROP TABLE "snapshot_blob_refs";--> statement-breakpoint
DROP TABLE "snapshot_blobs";--> statement-breakpoint
DROP TABLE "snapshot_details";--> statement-breakpoint
DROP TABLE "snapshot_generations";--> statement-breakpoint
DROP TABLE "snapshot_sidecars";--> statement-breakpoint
DROP TABLE "blob_ops";
