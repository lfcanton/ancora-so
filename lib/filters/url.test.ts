import { describe, expect, test } from 'vitest';
import {
  canonicalQueryString,
  defaultFilters,
  filtersToSearchParams,
  MULTI_FILTER_KEYS,
  POSTED_RANGES,
  REGIONS,
  resolveRoute,
  searchParamsToFilters,
  serialiseRoute,
  type FilterState,
  type PostedRange,
  type Region,
} from './index';
import { ROLES, TAXONOMY } from '../taxonomy';
import {
  DESIGN_FIELD,
  THREE_FIELD_TAXONOMY as TAX,
  withFieldStatus,
  withFieldStatuses,
} from '../../tests/fixtures/taxonomy';

const PARAM_ORDER = [
  'roles',
  'levels',
  'modes',
  'remoteFrom',
  'countries',
  'cities',
  'industries',
  'types',
  'sources',
  'region',
  'posted',
  'salary',
  'q',
];

const ROUTE_PARAM_ORDER = ['fields', ...PARAM_ORDER];

const ROLE_KEYS = ROLES.map((role) => role.key);



function sorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function expectedState(
  state: FilterState,
  taxonomy = TAXONOMY,
): FilterState {
  const expected: FilterState = { ...state };
  for (const key of MULTI_FILTER_KEYS) {
    if (key === 'roles') {
      const unique = [...new Set(state.roles.map((value) => value.trim()))];
      expected.roles = unique
        .filter(
          (keyValue) =>
            taxonomy.roles.findIndex((role) => role.key === keyValue) >= 0,
        )
        .sort(
          (a, b) =>
            taxonomy.roles.findIndex((role) => role.key === a) -
            taxonomy.roles.findIndex((role) => role.key === b),
        )
        .slice(0, 50);
    } else {
      expected[key] = sorted(state[key].map((value) => value.trim())).slice(0, 50);
    }
  }
  return expected;
}

function resolve(
  pathname: string,
  search: string,
  taxonomy = TAX,
  regionFromLocation: Region | string | null = 'Europe',
) {
  return resolveRoute(
    { pathname, params: new URLSearchParams(search), regionFromLocation },
    taxonomy,
  );
}

function routeState(result: ReturnType<typeof resolveRoute>) {
  return {
    scope: result.scope,
    filters: result.filters,
    q: result.q,
    hasExplicitRegion: result.hasExplicitRegion,
  };
}

describe('round-trip through the URL (W2a)', () => {
  test.each(MULTI_FILTER_KEYS)('%s alone round-trips', (key) => {
    const value =
      key === 'roles'
        ? ['ops', 'uxui', 'product', 'research']
        : ['UX research', 'Product design', 'Zürich', 'Design, UX', '😀 emoji'];
    const state: FilterState = {
      ...defaultFilters('Europe'),
      [key]: value,
    };
    const params = filtersToSearchParams(state, '', { regionExplicit: false });

    expect(params.getAll(key)).toHaveLength(1);

    const parsed = searchParamsToFilters(params, { regionFromLocation: 'Europe' });
    const expectedValue =
      key === 'roles'
        ? ['product', 'uxui', 'research', 'ops']
        : sorted(value);
    expect(parsed.filters).toEqual({
      ...defaultFilters('Europe'),
      [key]: expectedValue,
    });
    expect(parsed.q).toBe('');
    expect(parsed.hasExplicitRegion).toBe(false);
  });

  test('posted alone round-trips', () => {
    for (const posted of POSTED_RANGES) {
      const state = { ...defaultFilters('Europe'), posted };
      const params = filtersToSearchParams(state, '', { regionExplicit: false });
      if (posted === 'any') {
        expect(params.has('posted')).toBe(false);
      } else {
        expect(params.get('posted')).toBe(posted);
      }
      const parsed = searchParamsToFilters(params, { regionFromLocation: 'Europe' });
      expect(parsed.filters.posted).toBe(posted);
    }
  });

  test('salary alone round-trips', () => {
    const on = { ...defaultFilters('Europe'), salaryOnly: true };
    const paramsOn = filtersToSearchParams(on, '', { regionExplicit: false });
    expect(paramsOn.get('salary')).toBe('1');
    expect(
      searchParamsToFilters(paramsOn, { regionFromLocation: 'Europe' }).filters
        .salaryOnly,
    ).toBe(true);

    const paramsOff = filtersToSearchParams(defaultFilters('Europe'), '', {
      regionExplicit: false,
    });
    expect(paramsOff.has('salary')).toBe(false);
  });

  test('all filters together and every special character round-trip', () => {
    const state: FilterState = {
      roles: ['ops', 'content', 'product', 'uxui'],
      levels: ['Senior', 'Mid'],
      modes: ['Remote', 'Hybrid'],
      remoteFrom: ['Europe', 'Anywhere'],
      countries: ['DE', 'ES'],
      cities: ['Berlin', 'São Paulo', '%2C', '%41', ',,', ',a', '😀 emoji'],
      industries: ['Design, Strategy', 'R&D', '100%'],
      types: ['Full-time', 'Contract'],
      sources: ['Greenhouse', 'a=b', 'C#'],
      region: 'all',
      posted: '30d',
      salaryOnly: true,
    };
    const q = 'Zürich & São Paulo = 100% #1, Ørsted';

    const params = filtersToSearchParams(state, q, { regionExplicit: true });
    const parsed = searchParamsToFilters(new URLSearchParams(params.toString()), {
      regionFromLocation: 'Europe',
    });

    expect(parsed.filters).toEqual({
      ...state,
      roles: ['product', 'uxui', 'content', 'ops'],
      levels: ['Mid', 'Senior'],
      modes: ['Hybrid', 'Remote'],
      remoteFrom: ['Anywhere', 'Europe'],
      countries: ['DE', 'ES'],
      cities: sorted(state.cities),
      industries: sorted(state.industries),
      types: ['Contract', 'Full-time'],
      sources: sorted(state.sources),
    });
    expect(parsed.q).toBe(q);
    expect(parsed.hasExplicitRegion).toBe(true);
  });

  test('a comma inside a value survives a real query-string round-trip', () => {
    const state: FilterState = {
      ...defaultFilters('Europe'),
      roles: ['ops', 'product'],
      cities: ['Washington, D.C.', 'Design, UX'],
      industries: ['Design, Strategy'],
      sources: ['100%', '%2C', ',,'],
    };
    const params = filtersToSearchParams(state, 'design, research', {
      regionExplicit: false,
    });
    const wire = new URLSearchParams(params.toString());

    expect(wire.getAll('roles')).toHaveLength(1);
    const parsed = searchParamsToFilters(wire, { regionFromLocation: 'Europe' });
    expect(parsed.filters.roles).toEqual(['product', 'ops']);
    expect(parsed.filters.cities).toEqual(['Design, UX', 'Washington, D.C.']);
    expect(parsed.filters.industries).toEqual(['Design, Strategy']);
    expect(parsed.filters.sources).toEqual(['%2C', ',,', '100%']);
    expect(parsed.q).toBe('design, research');
  });

  test('writes exactly the documented parameter names in a fixed order', () => {
    const state: FilterState = {
      ...defaultFilters('Europe'),
      roles: ['ops'],
      levels: ['Senior'],
      modes: ['Remote'],
      remoteFrom: ['Europe'],
      countries: ['DE'],
      cities: ['Berlin'],
      industries: ['Tech'],
      types: ['Full-time'],
      sources: ['Greenhouse'],
      region: 'North America',
      posted: '7d',
      salaryOnly: true,
    };
    const params = filtersToSearchParams(state, 'design', {
      regionExplicit: true,
    });
    expect([...params.keys()]).toEqual(PARAM_ORDER);
  });
});

describe('order independence and dedupe', () => {
  test('permutations and duplicates give the same canonical string and state', () => {
    const permutations = [
      ['Senior', 'Junior', 'Mid'],
      ['Mid', 'Senior', 'Junior'],
      ['Junior', 'Mid', 'Senior', 'Senior', 'Mid'],
      ['Senior', 'Senior', 'Junior', 'Mid', 'Junior'],
    ];
    const canonical = permutations.map((levels) => {
      const state: FilterState = { ...defaultFilters('Europe'), levels };
      return {
        params: filtersToSearchParams(state, 'ux', {
          regionExplicit: false,
        }).toString(),
        canonical: canonicalQueryString(state, 'ux', { regionExplicit: false }),
        parsed: searchParamsToFilters(
          filtersToSearchParams(state, 'ux', { regionExplicit: false }),
          { regionFromLocation: 'Europe' },
        ),
      };
    });

    for (const item of canonical) {
      expect(item.params).toBe(canonical[0].params);
      expect(item.canonical).toBe(canonical[0].canonical);
      expect(item.parsed).toEqual(canonical[0].parsed);
      expect(item.parsed.filters.levels).toEqual(['Junior', 'Mid', 'Senior']);
    }
  });

  test('roles are ordered by taxonomy, not alphabetically', () => {
    const states: FilterState[] = [
      { ...defaultFilters('Europe'), roles: ['ops', 'content', 'product'] },
      { ...defaultFilters('Europe'), roles: ['product', 'ops', 'content'] },
      { ...defaultFilters('Europe'), roles: ['content', 'ops', 'content', 'product'] },
    ];
    const expected = ['product', 'content', 'ops'];
    for (const state of states) {
      const params = filtersToSearchParams(state, '', { regionExplicit: false });
      expect(params.get('roles')).toBe(expected.join(','));
      const parsed = searchParamsToFilters(params, { regionFromLocation: 'Europe' });
      expect(parsed.filters.roles).toEqual(expected);
    }
  });

  test('repeated query params are merged then normalised', () => {
    const params = new URLSearchParams(
      'roles=ops&levels=Senior&roles=product,ops&roles=product&modes=Remote&modes=Hybrid',
    );
    const parsed = searchParamsToFilters(params, { regionFromLocation: 'Europe' });
    expect(parsed.filters.roles).toEqual(['product', 'ops']);
    expect(parsed.filters.levels).toEqual(['Senior']);
    expect(parsed.filters.modes).toEqual(['Hybrid', 'Remote']);
  });
});

describe('explicit region (GC-2, fixes AC-R4)', () => {
  test('implicit region is omitted; absent param falls back to location', () => {
    const state = defaultFilters('Europe');
    const params = filtersToSearchParams(state, '', { regionExplicit: false });
    expect(params.has('region')).toBe(false);

    const parsed = searchParamsToFilters(params, {
      regionFromLocation: 'Europe',
    });
    expect(parsed.filters.region).toBe('Europe');
    expect(parsed.hasExplicitRegion).toBe(false);
  });

  test('explicit region equal to the visitor default is written and stays pinned', () => {
    const state = defaultFilters('Europe');
    const params = filtersToSearchParams(state, '', { regionExplicit: true });
    expect(params.get('region')).toBe('Europe');

    const sameVisitor = searchParamsToFilters(params, {
      regionFromLocation: 'Europe',
    });
    expect(sameVisitor.filters.region).toBe('Europe');
    expect(sameVisitor.hasExplicitRegion).toBe(true);

    // A link pinned to Europe stays pinned for a visitor whose default is North America.
    const otherVisitor = searchParamsToFilters(params, {
      regionFromLocation: 'North America',
    });
    expect(otherVisitor.filters.region).toBe('Europe');
    expect(otherVisitor.hasExplicitRegion).toBe(true);

    const reencoded = filtersToSearchParams(otherVisitor.filters, '', {
      regionExplicit: otherVisitor.hasExplicitRegion,
    });
    expect(reencoded.get('region')).toBe('Europe');
  });

  test('Worldwide (all) is explicit as region=all', () => {
    const state = { ...defaultFilters('Europe'), region: 'all' as Region };
    const params = filtersToSearchParams(state, '', { regionExplicit: true });
    expect(params.get('region')).toBe('all');

    const parsed = searchParamsToFilters(params, {
      regionFromLocation: 'Europe',
    });
    expect(parsed.filters.region).toBe('all');
    expect(parsed.hasExplicitRegion).toBe(true);
  });

  test('another region is explicit and reads case-insensitively', () => {
    const state = {
      ...defaultFilters('Europe'),
      region: 'North America' as Region,
    };
    const params = filtersToSearchParams(state, '', { regionExplicit: true });
    expect(params.get('region')).toBe('North America');

    const parsed = searchParamsToFilters(params, {
      regionFromLocation: 'Europe',
    });
    expect(parsed.filters.region).toBe('North America');
    expect(parsed.hasExplicitRegion).toBe(true);

    const lower = searchParamsToFilters(
      { region: 'north america' },
      { regionFromLocation: 'Europe' },
    );
    expect(lower.filters.region).toBe('North America');
    expect(lower.hasExplicitRegion).toBe(true);

    const reencoded = filtersToSearchParams(lower.filters, '', {
      regionExplicit: lower.hasExplicitRegion,
    });
    expect(reencoded.get('region')).toBe('North America');
  });

  test('absent param uses the country-derived location region', () => {
    const parsed = searchParamsToFilters(new URLSearchParams(''), {
      regionFromLocation: 'Europe',
    });
    expect(parsed.filters.region).toBe('Europe');
    expect(parsed.hasExplicitRegion).toBe(false);
  });

  test('unknown country location falls back to Worldwide', () => {
    for (const location of ['Atlantis', null, undefined, '']) {
      const parsed = searchParamsToFilters(new URLSearchParams(''), {
        regionFromLocation: location,
      });
      expect(parsed.filters.region).toBe('all');
      expect(parsed.hasExplicitRegion).toBe(false);
    }
  });

  test('an unknown region param is treated as absent', () => {
    const parsed = searchParamsToFilters(
      { region: 'Mars' },
      { regionFromLocation: 'Europe' },
    );
    expect(parsed.filters.region).toBe('Europe');
    expect(parsed.hasExplicitRegion).toBe(false);
  });

  test('route canonical keeps an explicit region equal to the default', () => {
    const resolved = resolve('/', '?region=Europe', TAX, 'Europe');
    expect(resolved.hasExplicitRegion).toBe(true);
    expect(resolved.filters.region).toBe('Europe');
    expect(resolved.canonical).toEqual({
      pathname: '/',
      search: '?region=Europe',
    });

    const fromNorthAmerica = resolve('/', '?region=Europe', TAX, 'North America');
    expect(fromNorthAmerica.filters.region).toBe('Europe');
    expect(fromNorthAmerica.hasExplicitRegion).toBe(true);
    expect(fromNorthAmerica.canonical).toEqual({
      pathname: '/',
      search: '?region=Europe',
    });

    const fieldLink = resolve(
      '/design-jobs',
      '?region=Europe&roles=product',
      TAX,
      'North America',
    );
    expect(fieldLink.filters.region).toBe('Europe');
    expect(fieldLink.canonical).toEqual({
      pathname: '/design-jobs',
      search: '?roles=product&region=Europe',
    });
  });
});

describe('hostile input', () => {
  test('prototype keys never inject or leak into the output', () => {
    const raw = JSON.parse(
      '{"__proto__":["roles"],"constructor":["x"],"prototype":"y","roles":["__proto__","constructor","product","ops"],"region":"Europe"}',
    ) as Record<string, string | string[] | undefined>;
    const parsed = searchParamsToFilters(raw, { regionFromLocation: 'Europe' });

    expect(parsed.filters.roles).toEqual(['product', 'ops']);
    expect(parsed.filters.region).toBe('Europe');
    expect(Object.keys(parsed.filters).sort()).toEqual(
      [
        'roles',
        'levels',
        'modes',
        'remoteFrom',
        'countries',
        'cities',
        'industries',
        'types',
        'sources',
        'region',
        'posted',
        'salaryOnly',
      ].sort(),
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  test('a 10 000-char value is capped at 80 code points and q at 200', () => {
    const parsed = searchParamsToFilters(
      { roles: 'x'.repeat(10_000), levels: 'x'.repeat(10_000), q: 'y'.repeat(10_000) },
      { regionFromLocation: 'Europe' },
    );
    expect(parsed.filters.roles).toEqual([]);
    expect(parsed.filters.levels).toEqual(['x'.repeat(80)]);
    expect(parsed.q).toBe('y'.repeat(200));
  });

  test('truncation is code-point safe and never leaves a lone surrogate', () => {
    const value = `${'a'.repeat(79)}😀${'b'.repeat(20)}`;
    const parsed = searchParamsToFilters(
      { levels: value, q: `${'y'.repeat(199)}😀tail` },
      { regionFromLocation: 'Europe' },
    );
    expect(parsed.filters.levels).toEqual([`${'a'.repeat(79)}😀`]);
    expect(Array.from(parsed.filters.levels[0])).toHaveLength(80);
    expect(parsed.filters.levels[0].endsWith('😀')).toBe(true);
    expect(parsed.q).toBe(`${'y'.repeat(199)}😀`);
    expect(Array.from(parsed.q)).toHaveLength(200);
    expect(parsed.q.endsWith('😀')).toBe(true);

    // Also check the emitting side is stable through a real round-trip.
    const state: FilterState = {
      ...defaultFilters('Europe'),
      levels: [value],
    };
    const params = filtersToSearchParams(state, `${'z'.repeat(199)}😀x`, {
      regionExplicit: false,
    });
    const again = searchParamsToFilters(params, { regionFromLocation: 'Europe' });
    expect(again.filters.levels).toEqual([`${'a'.repeat(79)}😀`]);
    expect(again.q).toBe(`${'z'.repeat(199)}😀`);
  });

  test('500 values are capped at 50 deterministically', () => {
    const values = Array.from(
      { length: 500 },
      (_, index) => `v${String(499 - index).padStart(3, '0')}`,
    );
    const parsed = searchParamsToFilters(
      { levels: values },
      { regionFromLocation: 'Europe' },
    );
    expect(parsed.filters.levels).toHaveLength(50);
    expect(parsed.filters.levels).toEqual(
      Array.from({ length: 50 }, (_, index) => `v${String(index).padStart(3, '0')}`),
    );

    const state: FilterState = { ...defaultFilters('Europe'), levels: values };
    const params = filtersToSearchParams(state, '', { regionExplicit: false });
    const roundTripped = searchParamsToFilters(params, {
      regionFromLocation: 'Europe',
    });
    expect(roundTripped.filters.levels).toEqual(parsed.filters.levels);
  });

  test('control characters are stripped', () => {
    const parsed = searchParamsToFilters(
      {
        levels: 'Se\u0000nior\t',
        cities: '\u001FBerlin\u007F',
        q: ' \u0000senior\nuxu0007 ',
      },
      { regionFromLocation: 'Europe' },
    );
    expect(parsed.filters.levels).toEqual(['Senior']);
    expect(parsed.filters.cities).toEqual(['Berlin']);
    expect(parsed.q).toBe('senioruxu0007');

    const clean = searchParamsToFilters(
      { q: ' \u0000senior\nux\u0007 ' },
      { regionFromLocation: 'Europe' },
    );
    expect(clean.q).toBe('seniorux');
  });

  test('array-valued params merge, ignore junk, and drop invalid single values', () => {
    const parsed = searchParamsToFilters(
      {
        roles: ['product', 'ops', 'product', 'unknown'],
        levels: ['Mid', 'Senior', 'Mid'],
        posted: ['7d', '999'],
        salary: ['1', '0'],
        q: ['design', 'other'],
        region: ['north america', 'Mars'],
      },
      { regionFromLocation: 'Europe' },
    );
    expect(parsed.filters.roles).toEqual(['product', 'ops']);
    expect(parsed.filters.levels).toEqual(['Mid', 'Senior']);
    expect(parsed.filters.posted).toBe('7d');
    expect(parsed.filters.salaryOnly).toBe(true);
    expect(parsed.q).toBe('design');
    expect(parsed.filters.region).toBe('North America');
    expect(parsed.hasExplicitRegion).toBe(true);

    const junk = {
      roles: [42, null, { a: 1 }, 'product', undefined],
      levels: { not: 'a string' },
      q: 123,
    } as unknown as Record<string, string | string[] | undefined>;
    const cleaned = searchParamsToFilters(junk, {
      regionFromLocation: 'Europe',
    });
    expect(cleaned.filters.roles).toEqual(['product']);
    expect(cleaned.filters.levels).toEqual([]);
    expect(cleaned.q).toBe('');
  });

  test('unknown posted, salary, region and role values are dropped without throwing', () => {
    const parsed = searchParamsToFilters(
      new URLSearchParams(
        'posted=999&salary=true&region=Mars&roles=bad%E0%A4%A,product,nonsense',
      ),
      { regionFromLocation: 'Europe' },
    );
    expect(parsed.filters.posted).toBe('any');
    expect(parsed.filters.salaryOnly).toBe(false);
    expect(parsed.filters.region).toBe('Europe');
    expect(parsed.hasExplicitRegion).toBe(false);
    expect(parsed.filters.roles).toEqual(['product']);
  });

  test('empty array values and empty params produce the default view', () => {
    const parsed = searchParamsToFilters(
      {
        roles: [],
        levels: undefined,
        posted: '',
        region: '',
        salary: '',
        fields: [],
      },
      { regionFromLocation: 'Europe' },
    );
    expect(parsed.filters).toEqual(defaultFilters('Europe'));
    expect(parsed.q).toBe('');
    expect(parsed.hasExplicitRegion).toBe(false);
  });

  test('null or undefined params and options never throw', () => {
    const parsed = searchParamsToFilters(
      null as unknown as Record<string, string>,
      undefined as unknown as { regionFromLocation: Region },
    );
    expect(parsed.filters).toEqual(defaultFilters('all'));
    expect(parsed.q).toBe('');
  });

  test('percent escapes, commas and emoji in list values round-trip literally', () => {
    const values = ['%2C', '%41', ',,', ',a', 'a,b', '😀 emoji', '100%', '100%25', 'Ørsted'];
    const state: FilterState = {
      ...defaultFilters('Europe'),
      cities: values,
      industries: values,
      sources: ['%2F', '%252C', 'x,,y'],
    };
    const params = filtersToSearchParams(state, 'q %2C 😀', {
      regionExplicit: false,
    });
    const parsed = searchParamsToFilters(
      new URLSearchParams(params.toString()),
      { regionFromLocation: 'Europe' },
    );
    expect(parsed.filters.cities).toEqual(sorted(values));
    expect(parsed.filters.industries).toEqual(sorted(values));
    expect(parsed.filters.sources).toEqual(sorted(state.sources));
    expect(parsed.q).toBe('q %2C 😀');
  });
});

describe('default view', () => {
  test('implicit default serialises to an empty query string', () => {
    const defaults = defaultFilters('Europe');
    expect(
      filtersToSearchParams(defaults, '', { regionExplicit: false }).toString(),
    ).toBe('');
    expect(
      canonicalQueryString(defaults, '   ', { regionExplicit: false }),
    ).toBe('');

    const parsed = searchParamsToFilters(new URLSearchParams(''), {
      regionFromLocation: 'Europe',
    });
    expect(parsed).toEqual({
      filters: defaults,
      q: '',
      hasExplicitRegion: false,
    });

    const worldwide = defaultFilters('all');
    expect(
      filtersToSearchParams(worldwide, '', { regionExplicit: false }).toString(),
    ).toBe('');

    // Explicit region equal to the default is not empty (GC-2).
    expect(
      filtersToSearchParams(defaults, '', { regionExplicit: true }).toString(),
    ).toBe('region=Europe');
    expect(
      filtersToSearchParams(worldwide, '', { regionExplicit: true }).toString(),
    ).toBe('region=all');
  });
});

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('generated flat filter states', () => {
  test('350+ seeded random states round-trip and are idempotent', () => {
    const random = mulberry32(0x5eed1234);
    const pick = <T,>(items: readonly T[]): T =>
      items[Math.floor(random() * items.length)];

    const valuePool = [
      'Product design',
      'UX research',
      'Zürich',
      'São Paulo',
      'Ørsted',
      'Design, UX',
      'R&D',
      '100%',
      '%2C',
      '%41',
      ',,',
      ',a',
      'C#',
      'a=b',
      'Senior',
      'Mid',
      'Remote',
      '😀 emoji',
    ];
    const rolePool = [...ROLE_KEYS, 'nonsense', '__proto__'];
    const queryPool = [
      '',
      'senior ux',
      'Zürich & design',
      '100% remote, Europe',
      'C# = good',
      '  spaced  ',
      'percent %2C 😀',
    ];
    const regionPool: Region[] = [...REGIONS, 'all'];
    const postedPool: PostedRange[] = [...POSTED_RANGES];

    for (let index = 0; index < 350; index += 1) {
      const regionFromLocation = pick(regionPool);
      const regionExplicit = random() < 0.5;
      const state: FilterState = {
        ...defaultFilters(regionFromLocation),
        roles: Array.from({ length: Math.floor(random() * 7) }, () => pick(rolePool)),
        levels: Array.from({ length: Math.floor(random() * 7) }, () => pick(valuePool)),
        modes: Array.from({ length: Math.floor(random() * 7) }, () => pick(valuePool)),
        remoteFrom: Array.from({ length: Math.floor(random() * 7) }, () => pick(valuePool)),
        countries: Array.from({ length: Math.floor(random() * 7) }, () => pick(valuePool)),
        cities: Array.from({ length: Math.floor(random() * 7) }, () => pick(valuePool)),
        industries: Array.from({ length: Math.floor(random() * 7) }, () => pick(valuePool)),
        types: Array.from({ length: Math.floor(random() * 7) }, () => pick(valuePool)),
        sources: Array.from({ length: Math.floor(random() * 7) }, () => pick(valuePool)),
        region: regionExplicit ? pick(regionPool) : regionFromLocation,
        posted: pick(postedPool),
        salaryOnly: random() < 0.5,
      };
      const q = pick(queryPool);
      const opts = { regionExplicit };
      const locationOpts = { regionFromLocation };

      const params = filtersToSearchParams(state, q, opts);
      const wire = new URLSearchParams(params.toString());
      const parsed = searchParamsToFilters(wire, locationOpts, TAX);
      const expected = expectedState(state, TAX);

      expect(parsed.filters).toEqual(expected);
      expect(parsed.q).toBe(q.trim());
      expect(parsed.hasExplicitRegion).toBe(regionExplicit);

      const parsedAgain = searchParamsToFilters(
        filtersToSearchParams(parsed.filters, parsed.q, {
          regionExplicit: parsed.hasExplicitRegion,
        }),
        locationOpts,
        TAX,
      );
      expect(parsedAgain).toEqual(parsed);
      expect(
        canonicalQueryString(parsedAgain.filters, parsedAgain.q, {
          regionExplicit: parsedAgain.hasExplicitRegion,
        }),
      ).toBe(
        canonicalQueryString(parsed.filters, parsed.q, {
          regionExplicit: parsed.hasExplicitRegion,
        }),
      );

      if (
        q.trim() === '' &&
        MULTI_FILTER_KEYS.every((key) => expected[key].length === 0) &&
        expected.posted === 'any' &&
        !expected.salaryOnly &&
        !regionExplicit
      ) {
        expect(canonicalQueryString(state, q, opts)).toBe('');
      }
    }
  });
});

describe('resolveRoute path precedence and scope (F0, GC-1)', () => {
  test('a live field path owns scope: fields ignored, foreign roles dropped, own kept', () => {
    const resolved = resolve(
      '/design-jobs',
      '?fields=marketing&roles=growth,ops,product,unknown',
    );
    expect(resolved.status).toBe('ok');
    expect(resolved.scope).toEqual({
      fields: ['design'],
      roles: ['product', 'ops'],
    });
    expect(resolved.filters.roles).toEqual([]);
    expect(resolved.canonical).toEqual({
      pathname: '/design-jobs',
      search: '?roles=product%2Cops',
    });
    expect(resolved.notices).toEqual([]);
  });

  test('a live field path with every own role collapses to whole', () => {
    const resolved = resolve(
      '/design-jobs',
      `?roles=${ROLE_KEYS.join(',')}`,
    );
    expect(resolved.scope).toEqual({ fields: ['design'], roles: [] });
    expect(resolved.canonical).toEqual({ pathname: '/design-jobs', search: '' });
  });

  test('a later field path is not-covered, never rewritten, keeps other filters', () => {
    const taxonomy = withFieldStatus(TAX, 'marketing', 'later');
    const resolved = resolve(
      '/marketing-jobs',
      '?region=Europe&modes=Remote&roles=growth&fields=design',
      taxonomy,
      'North America',
    );
    expect(resolved.status).toBe('not-covered');
    expect(resolved.field).toBe('marketing');
    expect(resolved.notices).toEqual([{ code: 'later', field: 'marketing' }]);
    expect(resolved.scope).toEqual({ fields: [], roles: [] });
    expect(resolved.canonical).toEqual({
      pathname: '/marketing-jobs',
      search: '?modes=Remote&region=Europe',
    });
  });

  test('a withdrawn field path is not-covered in place with a withdrawn notice', () => {
    const taxonomy = withFieldStatus(TAX, 'engineering', 'withdrawn');
    const resolved = resolve(
      '/engineering-jobs',
      '?region=Europe&modes=Remote',
      taxonomy,
    );
    expect(resolved.status).toBe('not-covered');
    expect(resolved.field).toBe('engineering');
    expect(resolved.notices).toEqual([
      { code: 'withdrawn', field: 'engineering' },
    ]);
    expect(resolved.canonical).toEqual({
      pathname: '/engineering-jobs',
      search: '?modes=Remote&region=Europe',
    });
  });

  test('unknown paths and unknown {x}-jobs paths are not-found', () => {
    const unknownJobs = resolve('/nope-jobs', '?roles=product');
    expect(unknownJobs.status).toBe('not-found');
    expect(unknownJobs.notices).toEqual([{ code: 'unknown', field: 'nope' }]);

    for (const path of ['/companies', '/about', '/design', '/jobs']) {
      const resolved = resolve(path, '');
      expect(resolved.status).toBe('not-found');
    }
  });

  test('an undefined plain-object value counts as an absent fields key (F0-2)', () => {
    const resolved = resolveRoute(
      {
        pathname: '/',
        params: { fields: undefined, roles: ['product'] },
        regionFromLocation: 'Europe',
      },
      TAX,
    );
    expect(resolved.status).toBe('ok');
    expect(resolved.scope).toEqual({ fields: ['design'], roles: ['product'] });
    expect(resolved.canonical).toEqual({
      pathname: '/design-jobs',
      search: '?roles=product',
    });
  });

  test('at / any fields key is explicit even when it cleans to empty', () => {
    for (const search of [
      '?fields=&roles=product',
      '?fields&roles=product',
      '?fields=,,&roles=product',
      '?fields=nonsense&roles=product',
    ]) {
      const resolved = resolve('/', search);
      expect(resolved.scope).toEqual({ fields: [], roles: [] });
      expect(resolved.canonical).toEqual({ pathname: '/', search: '' });
      expect(resolved.status).toBe('ok');
    }
  });

  test('at / explicit fields block role-owner inference and drop foreign roles', () => {
    const resolved = resolve('/', '?fields=design&roles=growth,product');
    expect(resolved.scope).toEqual({ fields: ['design'], roles: ['product'] });
    expect(resolved.canonical).toEqual({
      pathname: '/design-jobs',
      search: '?roles=product',
    });

    const whole = resolve('/', '?fields=design,marketing&roles=growth,product');
    expect(whole.scope).toEqual({
      fields: ['design', 'marketing'],
      roles: ['growth', 'product'].sort(
        (a, b) =>
          TAX.roles.findIndex((role) => role.key === a) -
          TAX.roles.findIndex((role) => role.key === b),
      ),
    });
    expect(whole.canonical).toEqual({
      pathname: '/',
      search: '?fields=design%2Cmarketing&roles=product%2Cgrowth',
    });
  });

  test('at / role-owner inference runs only when fields is absent', () => {
    const growth = resolve('/', '?roles=growth');
    expect(growth.scope).toEqual({ fields: ['marketing'], roles: ['growth'] });
    expect(growth.canonical).toEqual({
      pathname: '/marketing-jobs',
      search: '?roles=growth',
    });

    const across = resolve('/', '?roles=growth,product');
    expect(across.scope).toEqual({
      fields: ['design', 'marketing'],
      roles: ['product', 'growth'],
    });
    expect(across.canonical).toEqual({
      pathname: '/',
      search: '?fields=design%2Cmarketing&roles=product%2Cgrowth',
    });
  });

  test('mixed explicit fields and roles serialise in config order', () => {
    const resolved = resolve('/', '?fields=marketing,design&roles=growth');
    expect(resolved.scope).toEqual({
      fields: ['design', 'marketing'],
      roles: ['growth'],
    });
    expect(resolved.canonical).toEqual({
      pathname: '/',
      search: '?fields=design%2Cmarketing&roles=growth',
    });
  });

  test('reordered, repeated and invalid keys canonicalise to one URL', () => {
    const messy = resolve(
      '/',
      '?fields=marketing,design,marketing,bogus&roles=growth,product,growth,nonsense&fields=design',
    );
    const canonical = resolve('/', '?fields=design,marketing&roles=product,growth');
    expect(messy.scope).toEqual(canonical.scope);
    expect(messy.canonical).toEqual(canonical.canonical);
    expect(messy.canonical).toEqual({
      pathname: '/',
      search: '?fields=design%2Cmarketing&roles=product%2Cgrowth',
    });
  });

  test('unknown query field and role values are dropped silently', () => {
    const resolved = resolve('/', '?fields=nonsense,unknown&roles=also-nonsense');
    expect(resolved.status).toBe('ok');
    expect(resolved.scope).toEqual({ fields: [], roles: [] });
    expect(resolved.notices).toEqual([]);
    expect(resolved.canonical).toEqual({ pathname: '/', search: '' });
  });

  test('known role owners resolve before unavailable fields are discarded', () => {
    const taxonomy = withFieldStatus(TAX, 'marketing', 'later');
    const roleOnly = resolve('/', '?roles=growth', taxonomy);
    expect(roleOnly.status).toBe('not-covered');
    expect(roleOnly.field).toBe('marketing');
    expect(roleOnly.notices).toEqual([{ code: 'later', field: 'marketing' }]);
    expect(roleOnly.canonical).toEqual({
      pathname: '/marketing-jobs',
      search: '',
    });

    const mixed = resolve('/', '?roles=product,growth', taxonomy);
    expect(mixed.status).toBe('ok');
    expect(mixed.scope).toEqual({ fields: ['design'], roles: ['product'] });
    expect(mixed.notices).toEqual([{ code: 'later', field: 'marketing' }]);
    expect(mixed.canonical).toEqual({
      pathname: '/design-jobs',
      search: '?roles=product',
    });
  });

  test('all-unavailable at /: single later uses its page, other combinations keep known keys', () => {
    const taxonomy = withFieldStatuses(TAX, {
      marketing: 'later',
      engineering: 'later',
    });
    const single = resolve('/', '?fields=marketing&roles=growth', taxonomy);
    expect(single.status).toBe('not-covered');
    expect(single.field).toBe('marketing');
    expect(single.notices).toEqual([{ code: 'later', field: 'marketing' }]);
    expect(single.canonical).toEqual({
      pathname: '/marketing-jobs',
      search: '',
    });

    const several = resolve(
      '/',
      '?fields=engineering,marketing&roles=growth&modes=Remote&region=Europe',
      taxonomy,
      'North America',
    );
    expect(several.status).toBe('not-covered');
    expect(several.field).toBeUndefined();
    expect(several.notices).toEqual([
      { code: 'later', field: 'marketing' },
      { code: 'later', field: 'engineering' },
    ]);
    expect(several.canonical).toEqual({
      pathname: '/',
      search: '?fields=marketing%2Cengineering&modes=Remote&region=Europe',
    });
  });

  test('single withdrawn field at / canonicalises to its in-place path with a notice', () => {
    const taxonomy = withFieldStatus(TAX, 'engineering', 'withdrawn');
    const resolved = resolve('/', '?fields=engineering', taxonomy);
    expect(resolved.status).toBe('not-covered');
    expect(resolved.field).toBe('engineering');
    expect(resolved.notices).toEqual([
      { code: 'withdrawn', field: 'engineering' },
    ]);
    expect(resolved.canonical).toEqual({
      pathname: '/engineering-jobs',
      search: '',
    });
    const reparsed = resolve(
      resolved.canonical.pathname,
      resolved.canonical.search,
      taxonomy,
    );
    expect(reparsed.status).toBe('not-covered');
    expect(reparsed.canonical).toEqual(resolved.canonical);
  });

  test('mixed unavailable fields are dropped with a notice and live ones survive', () => {
    const taxonomy = withFieldStatus(TAX, 'engineering', 'later');
    const resolved = resolve(
      '/',
      '?fields=design,engineering&roles=product',
      taxonomy,
    );
    expect(resolved.status).toBe('ok');
    expect(resolved.scope).toEqual({ fields: ['design'], roles: ['product'] });
    expect(resolved.notices).toEqual([{ code: 'later', field: 'engineering' }]);
    expect(resolved.canonical).toEqual({
      pathname: '/design-jobs',
      search: '?roles=product',
    });
  });
});

describe('resolveRoute serialisation and R1 directions', () => {
  test('emits /, one /{field}-jobs path, or /?fields= for several fields', () => {
    const empty = resolve('/', '');
    expect(empty.canonical).toEqual({ pathname: '/', search: '' });

    const one = resolve('/', '?fields=design');
    expect(one.canonical).toEqual({ pathname: '/design-jobs', search: '' });

    const oneNarrow = resolve('/', '?fields=marketing&roles=growth');
    expect(oneNarrow.canonical).toEqual({
      pathname: '/marketing-jobs',
      search: '?roles=growth',
    });

    const several = resolve('/', '?fields=design,marketing');
    expect(several.canonical).toEqual({
      pathname: '/',
      search: '?fields=design%2Cmarketing',
    });

    const severalNarrow = resolve(
      '/',
      '?fields=design,marketing&roles=growth',
    );
    expect(severalNarrow.canonical).toEqual({
      pathname: '/',
      search: '?fields=design%2Cmarketing&roles=growth',
    });
  });

  test('canonical parameters follow the fixed published order', () => {
    const state: FilterState = {
      ...defaultFilters('Europe'),
      roles: ['ops'],
      levels: ['Senior'],
      modes: ['Remote'],
      remoteFrom: ['Europe'],
      countries: ['DE'],
      cities: ['Berlin'],
      industries: ['Tech'],
      types: ['Full-time'],
      sources: ['Greenhouse'],
      region: 'North America',
      posted: '7d',
      salaryOnly: true,
    };
    const serialised = serialiseRoute(
      {
        scope: { fields: ['design', 'marketing'], roles: ['growth', 'ops'] },
        filters: state,
        q: 'design',
        hasExplicitRegion: true,
      },
      TAX,
    );
    expect(serialised.canonical.pathname).toBe('/');
    const params = new URLSearchParams(serialised.canonical.search);
    expect([...params.keys()]).toEqual(ROUTE_PARAM_ORDER);
    expect(params.get('fields')).toBe('design,marketing');
    expect(params.get('roles')).toBe('ops,growth');
  });

  test('R1 production emits no fields parameter and no field path', () => {
    expect(TAXONOMY.fields.map((field) => field.key)).toEqual([DESIGN_FIELD.key]);

    const whole = serialiseRoute(
      {
        scope: { fields: ['design'], roles: [] },
        filters: defaultFilters('Europe'),
        q: '',
        hasExplicitRegion: false,
      },
      TAXONOMY,
    );
    expect(whole.canonical).toEqual({ pathname: '/', search: '' });

    const narrowed = serialiseRoute(
      {
        scope: { fields: ['design'], roles: ['product'] },
        filters: defaultFilters('Europe'),
        q: '',
        hasExplicitRegion: false,
      },
      TAXONOMY,
    );
    expect(narrowed.canonical).toEqual({
      pathname: '/',
      search: '?roles=product',
    });

    // Explicit fields equal to the single live field still serialise to `/`.
    const explicit = resolve('/', '?fields=design', TAXONOMY);
    expect(explicit.canonical).toEqual({ pathname: '/', search: '' });

    const explicitNarrow = resolve(
      '/',
      '?fields=design&roles=product',
      TAXONOMY,
    );
    expect(explicitNarrow.scope).toEqual({
      fields: ['design'],
      roles: ['product'],
    });
    expect(explicitNarrow.canonical).toEqual({
      pathname: '/',
      search: '?roles=product',
    });

    // Nothing in R1 emits `fields` or a `-jobs` path, even with invalid input.
    for (const search of [
      '?fields=marketing',
      '?fields=design,marketing',
      '?fields=nonsense',
    ]) {
      const result = resolve('/', search, TAXONOMY);
      expect(result.canonical.pathname).toBe('/');
      expect(result.canonical.search).not.toContain('fields=');
    }
  });

  test('R1 production still accepts field paths and fields parameters', () => {
    const path = resolve('/design-jobs', '?roles=product', TAXONOMY);
    expect(path.status).toBe('ok');
    expect(path.scope).toEqual({ fields: ['design'], roles: ['product'] });
    expect(path.canonical).toEqual({
      pathname: '/',
      search: '?roles=product',
    });

    const wholePath = resolve('/design-jobs', '', TAXONOMY);
    expect(wholePath.scope).toEqual({ fields: ['design'], roles: [] });
    expect(wholePath.canonical).toEqual({ pathname: '/', search: '' });

    const fieldsParam = resolve('/', '?fields=design', TAXONOMY);
    expect(fieldsParam.scope).toEqual({ fields: ['design'], roles: [] });

    const unknownPath = resolve('/marketing-jobs', '', TAXONOMY);
    expect(unknownPath.status).toBe('not-found');
  });

  test('status changes between parse and serialise are reflected in the canonical URL', () => {
    const parsed = resolve('/design-jobs', '?roles=product', TAX);
    expect(parsed.scope).toEqual({ fields: ['design'], roles: ['product'] });

    const laterTaxonomy = withFieldStatus(TAX, 'design', 'later');
    const later = serialiseRoute(routeState(parsed), laterTaxonomy);
    expect(later.status).toBe('not-covered');
    expect(later.field).toBe('design');
    expect(later.notices).toEqual([{ code: 'later', field: 'design' }]);
    expect(later.canonical).toEqual({ pathname: '/design-jobs', search: '' });

    const withdrawnTaxonomy = withFieldStatus(TAX, 'design', 'withdrawn');
    const withdrawn = serialiseRoute(routeState(parsed), withdrawnTaxonomy);
    expect(withdrawn.status).toBe('not-covered');
    expect(withdrawn.field).toBe('design');
    expect(withdrawn.notices).toEqual([
      { code: 'withdrawn', field: 'design' },
    ]);
    expect(withdrawn.canonical).toEqual({
      pathname: '/design-jobs',
      search: '',
    });
    // Re-parsing and re-serialising the changed status is stable.
    const reparsed = resolve(
      withdrawn.canonical.pathname,
      withdrawn.canonical.search,
      withdrawnTaxonomy,
    );
    expect(reparsed.status).toBe('not-covered');
    expect(reparsed.canonical).toEqual(withdrawn.canonical);
  });

  test('mixed fields dropping one later field canonicalises to the surviving scope with notice', () => {
    const parsed = resolve('/', '?fields=design,marketing&roles=growth', TAX);
    expect(parsed.scope).toEqual({
      fields: ['design', 'marketing'],
      roles: ['growth'],
    });
    const laterTaxonomy = withFieldStatus(TAX, 'marketing', 'later');
    const serialised = serialiseRoute(routeState(parsed), laterTaxonomy);
    expect(serialised.status).toBe('ok');
    expect(serialised.scope).toEqual({ fields: ['design'], roles: [] });
    expect(serialised.notices).toEqual([{ code: 'later', field: 'marketing' }]);
    expect(serialised.canonical).toEqual({
      pathname: '/design-jobs',
      search: '',
    });

    const reparsed = resolve(
      serialised.canonical.pathname,
      serialised.canonical.search,
      laterTaxonomy,
    );
    expect(reparsed.scope).toEqual(serialised.scope);
    expect(reparsed.canonical).toEqual(serialised.canonical);
  });
});

describe('generated route fixed point (500+ seeded cases)', () => {
  test('parse -> serialise -> parse is stable, including foreign roles, junk keys and hostile input', () => {
    const random = mulberry32(0xa11ce);
    const pick = <T,>(items: readonly T[]): T =>
      items[Math.floor(random() * items.length)];

    const fieldTokens = [
      'design',
      'marketing',
      'engineering',
      'bogus',
      '',
      'DESIGN',
      ',,',
    ];
    const roleTokens = [
      'product',
      'ops',
      'uxui',
      'growth',
      'brand',
      'frontend',
      'nonsense',
      '',
      '__proto__',
      'constructor',
    ];
    const filterPool = [
      'Senior',
      'Mid',
      'Remote',
      'Europe',
      'DE',
      'Berlin',
      'Design, UX',
      '100%',
      '%2C',
      ',,',
      '😀 emoji',
      'a=b',
    ];
    const qPool = ['', 'senior ux', 'Zürich & design', '  spaced  ', '100% remote'];
    const regionPool: string[] = [...REGIONS, 'all', 'Mars', 'europe'];
    const postedPool: (PostedRange | string)[] = [...POSTED_RANGES, '999'];
    const taxonomies = [
      TAX,
      withFieldStatus(TAX, 'marketing', 'later'),
      withFieldStatus(TAX, 'engineering', 'later'),
      withFieldStatus(TAX, 'design', 'withdrawn'),
      withFieldStatuses(TAX, { marketing: 'later', engineering: 'withdrawn' }),
      TAXONOMY,
    ];
    const paths = ['/', '/design-jobs', '/marketing-jobs', '/engineering-jobs', '/nope-jobs'];

    for (let index = 0; index < 550; index += 1) {
      const taxonomy = pick(taxonomies);
      const pathname = pick(paths);
      const location = pick([...REGIONS, 'all']);
      const params = new URLSearchParams();

      const fieldCount = Math.floor(random() * 4);
      for (let i = 0; i < fieldCount; i += 1) {
        const entry = Array.from(
          { length: 1 + Math.floor(random() * 3) },
          () => pick(fieldTokens),
        ).join(',');
        params.append('fields', entry);
      }

      const roleCount = Math.floor(random() * 5);
      for (let i = 0; i < roleCount; i += 1) {
        const entry = Array.from(
          { length: 1 + Math.floor(random() * 3) },
          () => pick(roleTokens),
        ).join(',');
        params.append('roles', entry);
      }

      params.set('levels', pick(filterPool));
      params.set('modes', pick(filterPool));
      params.set('countries', pick(filterPool));
      params.set('cities', pick(filterPool));
      params.set('types', pick(filterPool));
      params.set('sources', pick(filterPool));
      if (random() < 0.5) params.set('region', pick(regionPool));
      params.set('posted', pick(postedPool));
      if (random() < 0.5) params.set('salary', '1');
      params.set('q', pick(qPool));

      const first = resolveRoute(
        { pathname, params, regionFromLocation: location },
        taxonomy,
      );
      const second = resolveRoute(
        {
          pathname: first.canonical.pathname,
          params: new URLSearchParams(first.canonical.search),
          regionFromLocation: location,
        },
        taxonomy,
      );

      expect(second.canonical).toEqual(first.canonical);
      expect(second.status).toBe(first.status);
      if (first.status !== 'not-found') {
        expect(second.filters).toEqual(first.filters);
        expect(second.q).toBe(first.q);
        expect(second.hasExplicitRegion).toBe(first.hasExplicitRegion);
        expect(second.region).toBe(first.region);

        // Canonical form is stable: resolving it again changes nothing. A
        // one-field taxonomy degrades a whole single-field scope to `/`, so
        // the canonical URL (not the first explicit scope) is the fixed point.
        const third = resolveRoute(
          {
            pathname: second.canonical.pathname,
            params: new URLSearchParams(second.canonical.search),
            regionFromLocation: location,
          },
          taxonomy,
        );
        expect(third.canonical).toEqual(second.canonical);
        expect(third.scope).toEqual(second.scope);
        expect(third.status).toBe(second.status);
        if (
          !(
            taxonomy.fields.filter((field) => field.status === 'live').length <=
              1 &&
            first.scope.fields.length === 1 &&
            second.scope.fields.length === 0
          )
        ) {
          expect(second.scope).toEqual(first.scope);
        }
      } else {
        expect(second.status).toBe('not-found');
      }
    }
  });

  test('seeded status changes between parse and serialise stay stable', () => {
    const random = mulberry32(0xc0ffee);
    const pick = <T,>(items: readonly T[]): T =>
      items[Math.floor(random() * items.length)];
    const statuses = ['live', 'later', 'withdrawn'] as const;
    const fieldsPool = ['design', 'marketing', 'engineering', 'bogus'];
    const rolesPool = ['product', 'ops', 'growth', 'frontend', 'nonsense'];

    for (let index = 0; index < 200; index += 1) {
      const input = Array.from(
        { length: Math.floor(random() * 3) },
        () => pick(fieldsPool),
      ).join(',');
      const roles = Array.from(
        { length: Math.floor(random() * 3) },
        () => pick(rolesPool),
      ).join(',');
      const parsed = resolve(
        '/',
        `?fields=${input}&roles=${roles}&region=Europe`,
        TAX,
        'North America',
      );
      const changed = withFieldStatuses(TAX, {
        design: pick(statuses),
        marketing: pick(statuses),
        engineering: pick(statuses),
      });
      const serialised = serialiseRoute(routeState(parsed), changed);
      const reparsed = resolve(
        serialised.canonical.pathname,
        serialised.canonical.search,
        changed,
        'North America',
      );
      expect(reparsed.canonical).toEqual(serialised.canonical);
      expect(reparsed.status).toBe(serialised.status);
      if (changed.fields.filter((field) => field.status === 'live').length > 1) {
        expect(reparsed.scope).toEqual(serialised.scope);
      }
      const reparsedAgain = resolve(
        reparsed.canonical.pathname,
        reparsed.canonical.search,
        changed,
        'North America',
      );
      expect(reparsedAgain.scope).toEqual(reparsed.scope);
      expect(reparsedAgain.canonical).toEqual(reparsed.canonical);

      // Serialising the same parsed state again is deterministic, and for an
      // ok canonical route the re-parsed state serialises to the same URL.
      const reserialisedOriginal = serialiseRoute(routeState(parsed), changed);
      expect(reserialisedOriginal.canonical).toEqual(serialised.canonical);
      expect(reserialisedOriginal.status).toBe(serialised.status);
      if (serialised.status === 'ok') {
        const reserialised = serialiseRoute(
          {
            scope: reparsed.scope,
            filters: reparsed.filters,
            q: reparsed.q,
            hasExplicitRegion: reparsed.hasExplicitRegion,
          },
          changed,
        );
        expect(reserialised.canonical).toEqual(serialised.canonical);
        expect(reserialised.status).toBe(serialised.status);
      }
    }
  });
});

