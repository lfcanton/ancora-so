-- Rollback of 0003: the view, then the clock function, then the settings table (its keep-row
-- trigger goes with it). Nothing else was touched by the up migration.
DROP VIEW "visible_postings";--> statement-breakpoint
DROP FUNCTION "jb_as_of"();--> statement-breakpoint
DROP TABLE "visibility_settings";
