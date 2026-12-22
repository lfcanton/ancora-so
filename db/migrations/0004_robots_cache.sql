-- Row D3b. Adds ONE table and its index: no existing table, column or row is touched, so there is
-- nothing to stage or backfill (the previous schema, populated, is unchanged; see
-- db/testing/populated.ts). The robots.txt cache of architecture §4.7 and C2: one row per host,
-- raw body kept, `expires_at` written by the pipeline from its own clock. D19 purges old rows.
CREATE TABLE "robots_cache" (
	"host" text PRIMARY KEY NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"http_status" integer,
	"body" text,
	CONSTRAINT "robots_cache_host_check" CHECK ("robots_cache"."host" <> '' AND "robots_cache"."host" = lower("robots_cache"."host")),
	CONSTRAINT "robots_cache_http_status_check" CHECK ("robots_cache"."http_status" IS NULL OR "robots_cache"."http_status" BETWEEN 100 AND 599),
	CONSTRAINT "robots_cache_body_check" CHECK ("robots_cache"."body" IS NULL OR char_length("robots_cache"."body") <= 524288),
	CONSTRAINT "robots_cache_expiry_check" CHECK ("robots_cache"."expires_at" > "robots_cache"."fetched_at")
);
--> statement-breakpoint
CREATE INDEX "robots_cache_expires_at_idx" ON "robots_cache" USING btree ("expires_at");