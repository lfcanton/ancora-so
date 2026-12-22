-- Rollback of 0001: drops the check. The backfill is not undone: the original letter case
-- of a domain is not recoverable, and lower-case domains are valid under the old schema.
ALTER TABLE "companies" DROP CONSTRAINT "companies_canonical_domain_check";
