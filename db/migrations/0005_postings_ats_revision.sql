-- Row D7a (backlog 185). Adds ONE nullable column, `postings.ats_revision`: the feed's own change
-- stamp (Greenhouse `updated_at`, verbatim) of the revision whose content is stored. It is what lets an
-- index-then-detail adapter tell an UNCHANGED posting from a new or changed one, so the commit can keep
-- the stored description instead of overwriting it. Not part of `input_hash`.
-- No existing row is touched and there is nothing to backfill: every stored posting reads NULL (no
-- stamp), which `loadKnownPostings` treats as "fetch in full" until its next healthy observation
-- writes one. ADD COLUMN of a nullable column without a default is a catalog change only. The check is
-- added NOT VALID and then validated, like 0001, but note what that buys here: the runner (`db/migrate.ts`)
-- applies the whole file in ONE transaction, so the table lock taken by ADD COLUMN is held until VALIDATE
-- ends. That is acceptable only because the column is new and NULL everywhere (the validation scan
-- passes on rows whose stamp is NULL at once); it is not a long-lock-free migration.
-- "Blank" means what the core means (JS `trim()` on the stamp): empty or only whitespace, the Unicode kind
-- included (tab, newline, U+00A0, U+3000 ...). `btrim` strips the ASCII space only and `[[:space:]]` follows
-- the database locale, so the check lists the characters in a regular expression (D7a-2); the same text is in
-- `db/schema/postings.ts` (`ATS_REVISION_BLANK_PATTERN`) and a test keeps the two equal to `trim()`.
ALTER TABLE "postings" ADD COLUMN "ats_revision" text;--> statement-breakpoint
ALTER TABLE "postings" ADD CONSTRAINT "postings_ats_revision_check" CHECK ("postings"."ats_revision" IS NULL OR (char_length("postings"."ats_revision") <= 256 AND "postings"."ats_revision" !~ '^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$')) NOT VALID;--> statement-breakpoint
ALTER TABLE "postings" VALIDATE CONSTRAINT "postings_ats_revision_check";
