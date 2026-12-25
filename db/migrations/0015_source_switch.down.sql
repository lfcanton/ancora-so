-- Rollback of 0015: the view first (the 0003 text again, so nothing reads `enabled` any more), then the check, then the three columns. Every other column of `ats_terms` and every other
-- table is untouched. The switch state of a source that was switched off (`disabled_at`, `disabled_reason`) is lost, and that source's postings are visible again as far as the other
-- conditions of the view allow (the 8 h freshness rule among them); its boards are claimed again in the normal due order. Re-apply the switch after the next up with `npm run source -- disable`.
CREATE OR REPLACE VIEW visible_postings AS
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

--> statement-breakpoint
ALTER TABLE "ats_terms" DROP CONSTRAINT "ats_terms_enabled_check";--> statement-breakpoint
ALTER TABLE "ats_terms" DROP COLUMN "disabled_reason";--> statement-breakpoint
ALTER TABLE "ats_terms" DROP COLUMN "disabled_at";--> statement-breakpoint
ALTER TABLE "ats_terms" DROP COLUMN "enabled";
