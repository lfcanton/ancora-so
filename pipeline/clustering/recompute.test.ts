// Row D9b: the pure half of the database layer: one loaded row to one member (contracts C4). No database here.
import { describe, expect, test } from 'vitest';
import { clusterPostings } from './cluster.ts';
import { salaryTextKey } from './constraints.ts';
import { LOAD_LIVE_POSTINGS_SQL, LOAD_CLOSED_KEYED_SQL, LOCK_ROWS_SQL, WRITE_KEYS_SQL, CLEAR_CLOSED_SQL, memberFromRow, workModeOf, type ClusterRow } from './recompute.ts';

const row = (overrides: Partial<ClusterRow> = {}): ClusterRow => ({
  id: '7',
  board_id: '2',
  company_id: '3',
  requisition_id: null,
  apply_url: 'https://jobs.example.com/apply/7',
  url: 'https://jobs.example.com/jobs/7',
  title_raw: 'Marketing Manager (m/f/d)',
  location_raw: 'Berlin',
  locations_raw: ['Berlin'],
  workplace_raw: null,
  salary_key: null,
  salary_raw: null,
  has_description: true,
  cluster_key: null,
  ...overrides,
});

describe('memberFromRow', () => {
  test('bigint columns arrive from pg as text and STAY text (D9b-3): a number would round them', () => {
    expect(memberFromRow(row())).toMatchObject({ id: '7', boardId: '2', companyId: '3' });
    expect(memberFromRow(row({ id: '9007199254740993', board_id: '9007199254740995', company_id: '9007199254740997' }))).toMatchObject({ id: '9007199254740993', boardId: '9007199254740995', companyId: '9007199254740997' });
  });

  test('the apply target is apply_url, and url only when apply_url is null', () => {
    expect(memberFromRow(row()).applyTarget).toBe('https://jobs.example.com/apply/7');
    expect(memberFromRow(row({ apply_url: null })).applyTarget).toBe('https://jobs.example.com/jobs/7');
  });

  const TITLES: [string, Partial<ClusterRow>, string][] = [
    ['gender markers are stripped', {}, 'Marketing Manager'],
    ['a trailing location of the posting is stripped', { title_raw: 'Marketing Manager - Berlin' }, 'Marketing Manager'],
    ['a trailing location the posting does not have is kept', { title_raw: 'Marketing Manager - Paris' }, 'Marketing Manager - Paris'],
    ['the listed locations count too', { title_raw: 'Marketing Manager (Paris)', locations_raw: ['Berlin', 'Paris'], location_raw: 'Berlin | Paris' }, 'Marketing Manager'],
  ];
  test.each(TITLES)('title: %s', (_name, overrides, expected) => {
    expect(memberFromRow(row(overrides)).titleClean).toBe(expected);
  });

  test('the work-mode seam is ONE function and returns the CLASSIFIED work mode (row D10b): the feed vocabulary, then the title, then the locations', () => {
    const fields = (overrides: Partial<ClusterRow>) => workModeOf({ title_raw: 'Designer', location_raw: null, locations_raw: [], workplace_raw: null, ...overrides });
    // The feeds' own words, whatever their case, are one value.
    for (const [raw, expected] of [['Remote', 'remote'], ['remote', 'remote'], ['Hybrid', 'hybrid'], ['hybrid', 'hybrid'], ['OnSite', 'onsite'], ['on_site', 'onsite'], ['onsite', 'onsite']] as const) {
      expect(fields({ workplace_raw: raw }), raw).toBe(expected);
    }
    expect(fields({ workplace_raw: null })).toBeNull();
    expect(fields({ workplace_raw: 'unspecified' })).toBeNull();
    expect(fields({ workplace_raw: 'something new' })).toBeNull();
    expect(fields({ workplace_raw: '  ' })).toBeNull();
    // The title segment and the location list stand in when the feed says nothing, and a null workplace now compares equal to an Ashby `Remote`.
    expect(fields({ title_raw: 'Designer (Remote)' })).toBe('remote');
    expect(fields({ title_raw: 'Designer - Hybrid' })).toBe('hybrid');
    expect(fields({ location_raw: 'Remote (US)', locations_raw: ['Remote (US)', 'Remote (Canada)'] })).toBe('remote');
    expect(fields({ workplace_raw: 'Remote', title_raw: 'Designer (Hybrid)' })).toBe('remote');
    expect(fields({ title_raw: 'Remote Sensing Engineer' })).toBeNull();
    expect(memberFromRow(row({ workplace_raw: 'Hybrid' })).workMode).toBe('hybrid');
    expect(memberFromRow(row({ title_raw: 'Marketing Manager (Remote)', workplace_raw: null })).workMode).toBe('remote');
    expect(memberFromRow(row({ title_raw: 'Marketing Manager (Remote)', workplace_raw: null })).workMode).toBe(memberFromRow(row({ workplace_raw: 'Remote' })).workMode);
  });

  test('the work mode is the classified rules value only: the module reads no model value and no place index', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./recompute.ts', import.meta.url), 'utf8');
    expect(source).toContain("from '../fields/workMode.ts'");
    expect(source).not.toMatch(/fields\/(?:classify|index|places|location)/u);
  });

  test('the description flag and the requisition id are carried as loaded', () => {
    expect(memberFromRow(row({ has_description: false, requisition_id: 'R-1' }))).toMatchObject({ hasDescription: false, requisitionId: 'R-1' });
  });

  const PAY_KEYS: [string, Partial<ClusterRow>, string][] = [
    ['a structured key built in SQL is carried as it is (an opaque string)', { salary_key: 'S["1000",null,"EUR","year"]', salary_raw: '1-2' }, 'S["1000",null,"EUR","year"]'],
    ['a structured key wins over the text', { salary_key: 'S[null,null,"EUR","year"]', salary_raw: null }, 'S[null,null,"EUR","year"]'],
    ['no structured pay: the normalised text', { salary_key: null, salary_raw: ' 60K  per YEAR ' }, salaryTextKey('60k per year')],
    ['no structured pay and a blank text: no pay', { salary_key: null, salary_raw: '   ' }, 'N'],
    ['no pay at all', { salary_key: null, salary_raw: null }, 'N'],
  ];
  test.each(PAY_KEYS)('pay key: %s', (_name, overrides, expected) => {
    expect(memberFromRow(row(overrides)).salaryKey).toBe(expected);
  });

  test('the three pay families cannot collide: structured S, text T, none N', () => {
    expect(salaryTextKey('S1')).not.toBe('S1');
    expect(salaryTextKey('N')).not.toBe('N');
    expect(salaryTextKey(null)).toBe('N');
  });

  test('two rows of one job with different title decoration and the same apply link cluster through the real cleaner', () => {
    const a = memberFromRow(row({ id: '1', title_raw: 'Marketing Manager (m/w/d)', board_id: '1' }));
    const b = memberFromRow(row({ id: '2', title_raw: 'marketing   manager - Berlin', board_id: '2', apply_url: 'https://www.jobs.example.com/apply/7/?utm_source=x' }));
    expect([...clusterPostings([a, b]).values()]).toEqual(['c1', 'c1']);
  });
});

describe('the SQL of the database layer (D9b-3, D9b-4, D9b-8): text of the statements', () => {
  test('the load has no ORDER BY, and selects every id as text', () => {
    expect(LOAD_LIVE_POSTINGS_SQL).not.toMatch(/ORDER BY/i);
    expect(LOAD_CLOSED_KEYED_SQL).not.toMatch(/ORDER BY/i);
    expect(LOAD_LIVE_POSTINGS_SQL).toMatch(/p\.id::text AS id/);
    expect(LOAD_LIVE_POSTINGS_SQL).toMatch(/p\.board_id::text AS board_id/);
    expect(LOAD_LIVE_POSTINGS_SQL).toMatch(/b\.company_id::text AS company_id/);
  });

  test('the lock statement skips locked rows, locks only the postings, takes ids as a text array cast to bigint[] and carries the company', () => {
    expect(LOCK_ROWS_SQL).toMatch(/FOR NO KEY UPDATE OF p SKIP LOCKED/);
    expect(LOCK_ROWS_SQL).toMatch(/p\.id = ANY\(\$1::bigint\[\]\)/);
    expect(LOCK_ROWS_SQL).toMatch(/b\.company_id = \$2/);
    expect(LOCK_ROWS_SQL).toMatch(/ORDER BY p\.id/);
  });

  test('every UPDATE carries the company predicate through boards', () => {
    for (const sql of [WRITE_KEYS_SQL, CLEAR_CLOSED_SQL]) {
      expect(sql).toMatch(/boards b/);
      expect(sql).toMatch(/b\.id = p\.board_id/);
      expect(sql).toMatch(/b\.company_id = \$\d/);
    }
    expect(WRITE_KEYS_SQL).toMatch(/\$1::bigint\[\]/);
    expect(CLEAR_CLOSED_SQL).toMatch(/\$1::bigint\[\]/);
  });
});
