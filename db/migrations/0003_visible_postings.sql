CREATE TABLE "visibility_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"min_role_confidence" numeric(4, 3) DEFAULT '0.800' NOT NULL,
	"board_max_age" interval DEFAULT '8 hours' NOT NULL,
	CONSTRAINT "visibility_settings_single_row_check" CHECK ("visibility_settings"."id"),
	CONSTRAINT "visibility_settings_confidence_check" CHECK ("visibility_settings"."min_role_confidence" BETWEEN 0 AND 1),
	CONSTRAINT "visibility_settings_max_age_check" CHECK ("visibility_settings"."board_max_age" > interval '0')
);
--> statement-breakpoint
-- Row D1b. Everything below is hand-written (drizzle-kit cannot express it).
-- Adds only objects: no existing table, column or row is touched, so there is nothing to stage
-- or backfill (the previous schema, populated, is unchanged; see db/testing/populated.ts).
-- visibility_settings is a single row like snapshot_pointer / active_policy_version: it keeps its row.
CREATE TRIGGER visibility_settings_keep_row BEFORE DELETE ON "visibility_settings"
  FOR EACH ROW EXECUTE FUNCTION singleton_row_guard();--> statement-breakpoint
-- The thresholds, in the one place the view reads them: role confidence 0.8 to start (§4.6),
-- boards must have a healthy fetch younger than 8 h (§4.1, C1).
INSERT INTO "visibility_settings" ("id", "min_role_confidence", "board_max_age") VALUES (true, 0.800, interval '8 hours');--> statement-breakpoint
-- The controlled clock (GB-12). Only the pipeline and test sessions set `jb.as_of`
-- (SELECT set_config('jb.as_of', '2026-12-22T10:00:00Z', false)); production sessions must not.
-- STABLE, not IMMUTABLE: it reads a setting, and now() is the transaction start, which is what the
-- repeatable-read cut of C1 wants.
CREATE FUNCTION jb_as_of() RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('jb.as_of', true), '')::timestamptz, now())
$$;--> statement-breakpoint
-- The ONE visibility rule (principle 6, architecture §3, C1, C2, C6). A posting is visible only if
-- ALL of these hold (an absent row anywhere in the chain means invisible: fail closed):
--   * lifecycle = 'open';
--   * its CURRENT classification (version = active_policy_version.version, C6) has status 'classified'
--     and was computed from the posting's current input_hash (an edited posting is hidden until reclassified);
--   * (role_family, role) is enabled in role_taxonomy (J17: a family is switched on by data);
--   * role_confidence >= visibility_settings.min_role_confidence (a NULL confidence fails);
--   * the board's last healthy fetch is younger than visibility_settings.board_max_age at jb_as_of();
--   * the board is in tier 'active' (architecture §4.1: every visible posting comes from an active board;
--     the tier machine promotes a board to active in the same run a possibly-in-scope title is seen,
--     so candidate, watching, dormant and gone boards show nothing) and not blocked by robots (C2);
--   * the company is not blocked.
-- One row per visible posting: classifications is unique on (posting_id, version), and every other
-- join is on a primary or unique key.
-- Columns: what the snapshot builder (D14a, C1) needs and nothing else. Left out on purpose:
-- desc_excerpt, desc_hash, input_hash, external_id, location_raw, workplace_raw, employment_type_raw,
-- salary_raw, last_seen_at, miss_count (internal or raw), classification id, status, role_confidence,
-- cost_usd, created_at, family_facts, and every lease, fetch-health and counter column of boards.
CREATE VIEW visible_postings AS
SELECT
  p.id                    AS posting_id,
  p.board_id,
  b.company_id,
  c.version               AS policy_version,
  p.title_raw             AS title,
  p.url,
  p.apply_url,
  p.department_raw        AS department,
  p.ats_posted_at,
  p.first_seen_at,
  p.cluster_key,
  b.ats                   AS source,
  coalesce(t.allow_summary, false) AS allow_summary,
  co.name                 AS company_name,
  CASE WHEN co.logo_blocked THEN NULL ELSE co.logo_path END AS company_logo_path,
  co.industry             AS company_industry,
  b.last_healthy_fetch_at AS verified_at,
  b.last_healthy_fetch_at + s.board_max_age AS expires_at,
  c.role_family,
  c.role,
  c.track,
  c.seniority,
  c.employment_type,
  c.work_mode,
  c.remote_regions,
  c.remote_countries,
  c.countries,
  c.city_ids,
  c.salary_min,
  c.salary_max,
  c.salary_currency,
  c.salary_period,
  c.experience_min,
  c.experience_max,
  c.languages,
  c.visa,
  c.relocation,
  c.tools,
  c.remote_hours,
  c.key_skills,
  c.reports_to,
  c.portfolio,
  c.interview_process,
  c.equity,
  c.apply_by,
  c.summary,
  c.focus_tags,
  c.field_meta
FROM visibility_settings s
CROSS JOIN active_policy_version a
JOIN classifications c ON c.version = a.version
JOIN postings p ON p.id = c.posting_id AND p.input_hash = c.input_hash
JOIN boards b ON b.id = p.board_id
JOIN companies co ON co.id = b.company_id
JOIN role_taxonomy rt ON rt.family = c.role_family AND rt.role = c.role
LEFT JOIN ats_terms t ON t.ats = b.ats
WHERE p.lifecycle = 'open'
  AND c.status = 'classified'
  AND rt.enabled
  AND c.role_confidence >= s.min_role_confidence
  AND b.last_healthy_fetch_at > jb_as_of() - s.board_max_age
  AND b.tier = 'active'
  AND NOT b.blocked_by_robots
  AND NOT co.blocked;
