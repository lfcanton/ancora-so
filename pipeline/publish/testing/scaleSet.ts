/**
 * The company set of `pipeline/snapshot/scale.db.test.ts` (row D14a (xi)), copied here because that file is a test and cannot be imported: `n` open, classified, visible postings on
 * `n / 25` boards of as many companies, every 7th posting sharing a card with the same board's next one, inserted with plain SQL set operations. Test support only.
 */
import { AMSTERDAM, BERLIN, LONDON, NEW_YORK } from '../../snapshot/testing/rows.ts';
import { AS_OF, LABEL, type SnapshotRig } from '../../snapshot/testing/rig.ts';

export const PER_BOARD = 25;
const ROLES = `ARRAY['product','uxui','interaction','research','content','systems','service','ops']`;
const LEVELS = `ARRAY['junior','mid','senior','staff','principal','manager','head','director_plus']`;
const MODES = `ARRAY['onsite','hybrid','remote']`;
const CITIES = `ARRAY[${BERLIN}, ${LONDON}, ${NEW_YORK}, ${AMSTERDAM}]`;
const COUNTRIES = `ARRAY['DE','GB','US','NL']`;
const META = JSON.stringify(Object.fromEntries(['seniority', 'track', 'employment_type', 'work_mode', 'remote_regions', 'remote_countries', 'countries', 'city_ids', 'salary'].map((key) => [key, { source: 'rule', confidence: 0.9, via: 'structured', rules: [] }])));

export async function insertCompanySet(rig: SnapshotRig, n: number): Promise<number> {
  const boards = Math.ceil(n / PER_BOARD);
  await rig.session.query(`INSERT INTO companies (id, name, canonical_domain, industry) SELECT g, 'Company ' || g, 'c' || g || '.example', 'Fintech' FROM generate_series(1, $1) g`, [boards]);
  await rig.session.query(
    `INSERT INTO boards (id, company_id, ats, slug, host, tier, last_healthy_fetch_at)
     SELECT g, g, (ARRAY['greenhouse','lever','ashby','recruitee','personio'])[1 + g % 5], 'b' || g, 'h' || (g % 5) || '.example', 'active', $2::timestamptz - interval '1 hour' FROM generate_series(1, $1) g`,
    [boards, AS_OF],
  );
  await rig.session.query(
    `INSERT INTO postings (id, board_id, external_id, url, apply_url, title_raw, desc_excerpt, desc_hash, input_hash, first_seen_at, ats_posted_at, cluster_key)
     SELECT g, 1 + (g - 1) / $2, 'e' || g, 'https://boards.example.com/p/' || g, 'https://boards.example.com/p/' || g || '/apply', 'Product Designer ' || g, 'text', md5('d'), md5(g::text) || md5(g::text || 'x'),
            $3::timestamptz - (g % 700) * interval '1 hour', $3::timestamptz - (g % 500) * interval '1 hour',
            CASE WHEN g % 7 = 0 AND (g % $2) <> 0 THEN 'c' || g WHEN g % 7 = 1 AND g > 1 AND ((g - 1) % $2) <> 0 THEN 'c' || (g - 1) END
     FROM generate_series(1, $1) g`,
    [n, PER_BOARD, AS_OF],
  );
  await rig.session.query(
    `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence, seniority, employment_type, work_mode, countries, city_ids, salary_min, salary_max, salary_currency, salary_period, field_meta)
     SELECT g, $2, md5(g::text) || md5(g::text || 'x'), 'classified', 'design', (${ROLES})[1 + g % 8], 0.9, (${LEVELS})[1 + g % 8], 'full_time', (${MODES})[1 + g % 3],
            ARRAY[(${COUNTRIES})[1 + g % 4]], ARRAY[(${CITIES})[1 + g % 4]], 50000 + (g % 50) * 1000, 70000 + (g % 50) * 1000, 'EUR', 'year', $3::jsonb
     FROM generate_series(1, $1) g`,
    [n, LABEL, META],
  );
  await rig.session.query(`ANALYZE companies, boards, postings, classifications`);
  await rig.setActive(LABEL);
  return boards;
}
