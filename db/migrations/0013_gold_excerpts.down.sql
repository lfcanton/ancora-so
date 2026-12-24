-- Rollback of 0013: the table goes with its checks. Every excerpt in it is lost (they are private copies a labeller or the eval reads; re-save them from the postings with `saveExcerpt`). Nothing else was touched by the up migration.
DROP TABLE "gold_excerpts";
