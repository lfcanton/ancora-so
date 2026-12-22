-- Rollback of 0000_init: everything it created, in dependency order.
-- Data in these tables is lost. Extensions: only the ones 0000_init itself installed (recorded in
-- migration_extensions before it created them) are dropped, and without CASCADE, so the rollback
-- fails (loudly) if something outside this schema still uses them. An extension that existed
-- before 0000_init ran stays.
DROP TABLE "reservations";
DROP TABLE "attempts";
DROP TABLE "model_spend";
DROP TABLE "suggestions";
DROP TABLE "counters";
DROP TABLE "drained_batches";
DROP TABLE "recheck_requests";
DROP TABLE "classifications";
DROP TABLE "role_taxonomy";
DROP TABLE "postings";
DROP TABLE "fetches";
DROP TABLE "scheduled_polls";
DROP TABLE "host_permits";
DROP TABLE "boards";
DROP TABLE "companies";
DROP TABLE "geo_cities";
DROP TABLE "ats_terms";
DROP TABLE "active_policy_version";
DROP TABLE "snapshot_pointer";
DROP FUNCTION snapshot_pointer_monotonic();
DROP FUNCTION singleton_row_guard();
DROP SEQUENCE "snapshot_generation_seq";
DO $$
DECLARE
  name text;
BEGIN
  FOR name IN
    SELECT "extension" FROM "migration_extensions" WHERE "installed_by_init" ORDER BY "extension" DESC
  LOOP
    EXECUTE format('DROP EXTENSION %I', name);
  END LOOP;
END
$$;
DROP TABLE "migration_extensions";
