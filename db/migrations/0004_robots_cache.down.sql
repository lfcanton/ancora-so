-- Rollback of 0004: the cache table (its index and checks go with it). Nothing else was touched by the up migration.
DROP TABLE "robots_cache";
