-- Rollback of 0010: the table goes (its primary key, checks, index and foreign key with it). Nothing else was touched by the up migration. The markers are NOT recoverable by the up
-- migration (it creates the table empty): the next run of the ingest runner marks a company again after its next commit, and a company with no row is owed a recompute (a missing row
-- reads as "never computed"), so a rollback can only make the runner recompute more, never skip a recompute it owes.
DROP TABLE "company_cluster_state";
