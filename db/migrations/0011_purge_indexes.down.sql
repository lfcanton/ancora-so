-- Rollback of 0011: the three indexes go. Nothing else was touched by the up migration, so a database rolled back to 0010 is what it was.
DROP INDEX "recheck_requests_concluded_fetch_id_idx";--> statement-breakpoint
DROP INDEX "postings_closed_at_idx";--> statement-breakpoint
DROP INDEX "scheduled_polls_created_at_idx";
