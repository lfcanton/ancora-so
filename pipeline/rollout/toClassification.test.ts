// Row D10c decision 3: the pure mapper. Real records (every sample of the five ATS) and a seeded random corpus: every row satisfies the CHECKs of
// `classifications` (built from the schema's own lists; the real INSERT is in sweep.db.test.ts), is deterministic and shares no mutable state.
import { describe, expect, test } from 'vitest';
import { classifyRole } from '../classifier/classify.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { classifyFields } from '../fields/classify.ts';
import { FIELD_POLICY_FIELDS, isFieldPolicyField } from './fieldPolicy.ts';
import { checkProblems } from './testing/checks.ts';
import { fakeHash, randomCorpus, realPostings } from './testing/corpus.ts';
import { rulesMapper } from './mapper.ts';
import { RULES_VERSION } from './version.ts';
import { FIELD_META_KEYS, FIELD_RULE_PREFIXES, rulesOf, toClassification, type Mapped, type RolloutPosting } from './toClassification.ts';

const places = loadPlaceIndex();
const real = realPostings();
const random = randomCorpus(3000, 20_261_224);

const posting = (over: Partial<RolloutPosting> = {}): RolloutPosting => ({
  titleRaw: 'Senior Product Designer',
  departmentRaw: null,
  teamRaw: null,
  locationRaw: 'Berlin, Germany',
  locationsRaw: ['Berlin, Germany'],
  workplaceRaw: 'hybrid',
  employmentTypeRaw: 'Full-time',
  salary: { min: 70000, max: 90000, currency: 'EUR', period: 'year' },
  inputHash: fakeHash(1),
  ...over,
});

describe('the three outcomes', () => {
  test('in_scope -> classified: role, family and the rules confidence, fields and field_meta', () => {
    const mapped = toClassification(posting(), places);
    expect(mapped.kind).toBe('classified');
    if (mapped.kind !== 'classified') return;
    const { row } = mapped;
    expect(row).toMatchObject({
      status: 'classified',
      roleFamily: 'design',
      role: 'product',
      roleConfidence: 0.95,
      inputHash: fakeHash(1),
      track: 'ic',
      seniority: 'senior',
      employmentType: 'full_time',
      workMode: 'hybrid',
      countries: ['DE'],
      salaryMin: 70000,
      salaryMax: 90000,
      salaryCurrency: 'EUR',
      salaryPeriod: 'year',
      costUsd: 0,
      familyFacts: null,
    });
    expect(row.cityIds?.length).toBeGreaterThan(0);
    expect(row.remoteRegions).toBeNull();
    expect(row.fieldMeta.role).toMatchObject({ source: 'rule', confidence: 0.95 });
    expect(row.fieldMeta.role?.rules.length).toBeGreaterThan(0);
    expect(row.fieldMeta.seniority).toMatchObject({ source: 'rule', confidence: 0.9, via: 'title', rules: ['seniority.en-senior'] });
    expect(row.fieldMeta.track).toMatchObject({ via: 'title', rules: ['seniority.en-senior'] });
    expect(row.fieldMeta.work_mode).toMatchObject({ confidence: 0.95, via: 'structured', rules: ['workmode.structured'] });
    expect(row.fieldMeta.employment_type).toMatchObject({ confidence: 0.95, via: 'structured', rules: ['employment.structured'] });
    expect(row.fieldMeta.salary).toMatchObject({ confidence: 0.95, via: 'structured', rules: ['salary.structured'] });
    expect(row.fieldMeta.countries).toMatchObject({ confidence: 0.85, via: 'location', rules: ['location.country'] });
    expect(row.fieldMeta.city_ids).toMatchObject({ confidence: 0.85, via: 'location', rules: ['location.city'] });
    expect(Object.keys(row.fieldMeta).sort()).toEqual(['city_ids', 'countries', 'employment_type', 'role', 'salary', 'seniority', 'track', 'work_mode']);
  });

  test('a loose in_scope result keeps its 0.85 confidence (backlog 227: a visibility threshold above 0.85 hides it)', () => {
    const loose = real.map((p) => ({ p, role: classifyRole(p) })).find(({ role }) => role.decision === 'in_scope' && role.confidence === 0.85);
    expect(loose, 'the real samples hold a loose in_scope title').toBeDefined();
    const mapped = toClassification(loose!.p, places);
    expect(mapped.kind === 'classified' && mapped.row.roleConfidence).toBe(0.85);
  });

  test('uncertain -> pending: status pending, NO role, role_confidence NULL (never a visibility signal), the fields are still written', () => {
    const uncertain = real.find((p) => classifyRole(p).decision === 'uncertain' && classifyFields(p, places).countries.length > 0);
    expect(uncertain, 'the real samples hold an uncertain title with a country').toBeDefined();
    const mapped = toClassification(uncertain!, places);
    expect(mapped.kind).toBe('pending');
    if (mapped.kind !== 'pending') return;
    expect(mapped.row).toMatchObject({ status: 'pending', roleFamily: null, role: null, roleConfidence: null, costUsd: 0, familyFacts: null });
    expect(mapped.row.countries).not.toBeNull();
    expect('role' in mapped.row.fieldMeta).toBe(false);
    expect(classifyRole(uncertain!).confidence).toBeLessThan(0.8); // the confidence the rules gave is NOT what is stored
  });

  test('out_of_scope -> negative: no classifications row, only the marker; no field value is computed', () => {
    const mapped = toClassification(posting({ titleRaw: 'Senior Account Executive', inputHash: fakeHash(7) }), places);
    expect(mapped).toEqual({ kind: 'negative', row: { inputHash: fakeHash(7) } });
    expect(Object.keys(mapped.row)).toEqual(['inputHash']);
  });

  test('a posting with no fact at all is a classified row with every field at its default and an empty field_meta but the role', () => {
    const mapped = toClassification(posting({ locationRaw: null, locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null, titleRaw: 'Product Designer' }), places);
    expect(mapped.kind).toBe('classified');
    if (mapped.kind !== 'classified') return;
    expect(mapped.row).toMatchObject({ track: 'not_stated', seniority: null, employmentType: null, workMode: null, remoteRegions: null, remoteCountries: null, countries: null, cityIds: null, salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null });
    expect(Object.keys(mapped.row.fieldMeta)).toEqual(['role']);
  });

  test('a remote posting carries its region and countries, each with its own rules', () => {
    const mapped = toClassification(posting({ locationRaw: 'Remote - EMEA', locationsRaw: ['Remote - EMEA'], workplaceRaw: null }), places);
    expect(mapped.kind).toBe('classified');
    if (mapped.kind !== 'classified') return;
    expect(mapped.row.workMode).toBe('remote');
    expect(mapped.row.remoteRegions).toEqual(['emea']);
    expect(mapped.row.fieldMeta.remote_regions?.rules).toContain('location.remote');
  });

  test('the board company name reaches the location parser (Betterment HQ - New York City)', () => {
    const mapped = toClassification(posting({ locationRaw: 'Betterment HQ - New York City', locationsRaw: ['Betterment HQ - New York City'], workplaceRaw: null, companyName: 'Betterment' }), places);
    expect(mapped.kind).toBe('classified');
    if (mapped.kind !== 'classified') return;
    expect(mapped.row.cityIds).toEqual([5128581]);
    expect(mapped.row.countries).toEqual(['US']);
    const without = toClassification(posting({ locationRaw: 'Betterment HQ - New York City', locationsRaw: ['Betterment HQ - New York City'], workplaceRaw: null, companyName: 'Acme' }), places);
    expect(without.kind).toBe('classified');
    if (without.kind !== 'classified') return;
    expect(without.row.cityIds).toBeNull();
    expect(without.row.countries).toBeNull();
  });
});

describe('what the rules package returns is what the mapper writes', () => {
  test('every field of the row equals the package result, over every real record', () => {
    for (const p of real) {
      const mapped = toClassification(p, places);
      if (mapped.kind === 'negative') continue;
      const fields = classifyFields(p, places);
      const { row } = mapped;
      expect([row.seniority, row.track, row.employmentType, row.workMode]).toEqual([fields.seniority?.value ?? null, fields.track, fields.employmentType?.value ?? null, fields.workMode?.value ?? null]);
      expect(row.countries ?? []).toEqual(fields.countries);
      expect(row.cityIds ?? []).toEqual(fields.cityIds);
      expect(row.remoteRegions ?? []).toEqual(fields.remote.regions);
      expect(row.remoteCountries ?? []).toEqual(fields.remote.countries);
      expect(fields.salary === null ? [null, null, null, null] : [fields.salary.min, fields.salary.max, fields.salary.currency, fields.salary.period]).toEqual([row.salaryMin, row.salaryMax, row.salaryCurrency, row.salaryPeriod]);
    }
  });
});

describe('property: every row satisfies the CHECKs of classifications (real records and a seeded random corpus)', () => {
  test.each([
    ['the real samples', real],
    ['the seeded random corpus', random],
  ] as const)('%s', (_name, corpus) => {
    const counts = { classified: 0, pending: 0, negative: 0 };
    for (const p of corpus) {
      const mapped = toClassification(p, places);
      counts[mapped.kind] += 1;
      if (mapped.kind === 'negative') {
        expect(mapped.row).toEqual({ inputHash: p.inputHash });
        continue;
      }
      expect(checkProblems(mapped.row), p.titleRaw.slice(0, 80)).toEqual([]);
    }
    expect(counts.classified).toBeGreaterThan(0);
    expect(counts.pending).toBeGreaterThan(0);
    expect(counts.negative).toBeGreaterThan(0);
    expect(counts.classified + counts.pending + counts.negative).toBe(corpus.length);
  });

  test('the checker itself catches a broken row (it is not vacuous)', () => {
    const good = toClassification(posting(), places);
    if (good.kind !== 'classified') throw new Error('expected classified');
    const broken = (patch: object) => checkProblems({ ...good.row, ...patch } as never);
    expect(broken({ status: 'pending' }).length).toBeGreaterThan(0);
    expect(broken({ roleConfidence: 1.5 }).length).toBeGreaterThan(0);
    expect(broken({ seniority: 'wizard' }).length).toBeGreaterThan(0);
    expect(broken({ salaryPeriod: 'fortnight' }).length).toBeGreaterThan(0);
    expect(broken({ countries: [] }).length).toBeGreaterThan(0);
    expect(broken({ role: 'nonsense' }).length).toBeGreaterThan(0);
    expect(broken({ inputHash: 'xyz' }).length).toBeGreaterThan(0);
    expect(broken({}).length).toBe(0);
  });

  test('every rule id of every real record belongs to a field (no id is dropped by the prefix table)', () => {
    const known = (id: string) => Object.values(FIELD_RULE_PREFIXES).some((prefixes) => prefixes.some((prefix) => id.startsWith(prefix)));
    const unattributed = new Set<string>();
    for (const p of [...real, ...random]) for (const id of classifyFields(p, places).rules) if (!known(id)) unattributed.add(id);
    // A rule id that fired but whose value was rejected (`salary.rejected.*`) or none (`...none`, `...unknown`) has no field_meta entry because it has no value, but its prefix is known.
    expect([...unattributed]).toEqual([]);
  });
});

describe('determinism and no shared state', () => {
  test('two calls give equal, distinct results; mutating one changes nothing else', () => {
    for (const p of real.slice(0, 300)) {
      const first = toClassification(p, places);
      const second = toClassification(p, places);
      expect(second).toEqual(first);
      if (first.kind === 'negative') continue;
      const a = first.row as unknown as Record<string, unknown>;
      const b = (second as Extract<Mapped, { row: unknown }>).row as unknown as Record<string, unknown>;
      expect(a).not.toBe(b);
      for (const key of ['countries', 'cityIds', 'remoteRegions', 'remoteCountries', 'fieldMeta']) {
        if (a[key] !== null) expect(a[key]).not.toBe(b[key]);
      }
      expect(Object.isFrozen(first.row)).toBe(true);
      expect(Object.isFrozen(first.row.fieldMeta)).toBe(true);
    }
  });

  test('the same corpus mapped in another order gives the same rows (nothing carries over between calls)', () => {
    const forward = random.slice(0, 500).map((p) => JSON.stringify(toClassification(p, places)));
    const backward = [...random.slice(0, 500)].reverse().map((p) => JSON.stringify(toClassification(p, places))).reverse();
    expect(backward).toEqual(forward);
  });

  test('the input is not changed and a damaged input does not throw', () => {
    const p = posting();
    const before = JSON.stringify(p);
    toClassification(p, places);
    expect(JSON.stringify(p)).toBe(before);
    expect(() => toClassification({ ...p, locationsRaw: undefined as never, salary: 5 as never, titleRaw: 7 as never }, places)).not.toThrow();
  });
});

describe('the closed list of field policies', () => {
  test('every key the mapper can write to field_meta (but role) is a policy field, and the list is the mapper keys plus summary', () => {
    const seen = new Set<string>();
    for (const p of [...real, ...random]) {
      const mapped = toClassification(p, places);
      if (mapped.kind !== 'negative') for (const key of Object.keys(mapped.row.fieldMeta)) seen.add(key);
    }
    seen.delete('role');
    for (const key of seen) expect(isFieldPolicyField(key), key).toBe(true);
    expect([...FIELD_META_KEYS].sort()).toEqual([...FIELD_POLICY_FIELDS].filter((f) => f !== 'summary').sort());
    expect(FIELD_POLICY_FIELDS).toContain('summary');
    expect(Object.keys(FIELD_RULE_PREFIXES).sort()).toEqual([...FIELD_META_KEYS].sort());
    expect(isFieldPolicyField('role')).toBe(false);
    expect(isFieldPolicyField('__proto__')).toBe(false);
    expect(isFieldPolicyField(undefined)).toBe(false);
  });

  test('rulesOf keeps order, drops repeats and ids of another field', () => {
    expect(rulesOf('countries', ['location.country', 'seniority.en-senior', 'location.country', 'limit.locations'])).toEqual(['location.country', 'limit.locations']);
    expect(rulesOf('salary', [])).toEqual([]);
  });
});

describe('the rules mapper carries its own label (D10c-5)', () => {
  test('rulesMapper is toClassification under RULES_VERSION, frozen, and nothing else', () => {
    expect(rulesMapper.version).toBe(RULES_VERSION);
    expect(rulesMapper.map).toBe(toClassification);
    expect(Object.isFrozen(rulesMapper)).toBe(true);
  });
});

describe('field_meta says where a remote region came from (D10c-8a)', () => {
  const remote = (over: Partial<RolloutPosting>) => {
    const mapped = toClassification(posting({ locationRaw: null, locationsRaw: [], workplaceRaw: null, salary: null, ...over }), places);
    if (mapped.kind !== 'classified') throw new Error('expected classified');
    return mapped.row;
  };

  test('a region that only the TITLE names is via title at 0.9, with no location rule among its rules', () => {
    const row = remote({ titleRaw: 'Product Designer (Remote - EMEA)' });
    expect(row.remoteRegions).toEqual(['emea']);
    expect(row.fieldMeta.remote_regions).toMatchObject({ source: 'rule', via: 'title', confidence: 0.9 });
    expect(row.fieldMeta.remote_regions?.rules.some((id) => id.startsWith('location.'))).toBe(false);
    expect(row.fieldMeta.remote_regions?.rules.length).toBeGreaterThan(0);
  });

  test('a region the LOCATION text names is via location at 0.85', () => {
    const row = remote({ locationRaw: 'Remote - EMEA', locationsRaw: ['Remote - EMEA'] });
    expect(row.fieldMeta.remote_regions).toMatchObject({ via: 'location', confidence: 0.85 });
    expect(row.fieldMeta.remote_regions?.rules).toContain('location.remote');
  });

  test('countries follow the same rule', () => {
    const fromLocation = remote({ locationRaw: 'Remote - Germany', locationsRaw: ['Remote - Germany'] });
    expect(fromLocation.remoteCountries).toEqual(['DE']);
    expect(fromLocation.fieldMeta.remote_countries).toMatchObject({ via: 'location', confidence: 0.85 });
    const fromTitle = remote({ titleRaw: 'Product Designer (Remote - Germany)' });
    expect(fromTitle.remoteCountries).toEqual(['DE']);
    expect(fromTitle.fieldMeta.remote_countries).toMatchObject({ via: 'title', confidence: 0.9 });
  });

  test('over every real record: a title-sourced value carries a title confidence, a location-sourced one a location confidence, and nothing else', () => {
    for (const p of real) {
      const mapped = toClassification(p, places);
      if (mapped.kind === 'negative') continue;
      for (const key of ['remote_regions', 'remote_countries'] as const) {
        const entry = mapped.row.fieldMeta[key];
        if (entry === undefined) continue;
        expect([entry.via, entry.confidence]).toSatisfy(([via, confidence]: [string, number]) => (via === 'title' && confidence === 0.9) || (via === 'location' && confidence === 0.85));
      }
    }
  });
});
