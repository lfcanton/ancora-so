import { describe, expect, test } from 'vitest';
import { defaultFilters, type FilterState, type Region } from '../filters';
import {
  DICTIONARY_VERSION,
  parse,
  searchKey,
  searchPhrase,
  type AddedProperty,
  type AskContext,
  type ParseResult,
} from './index';

const CONTEXT: AskContext = {
  companies: [
    'Lumen Health',
    'Fjordpay',
    'Northwind Mobility',
    'Quillstack',
    'Orbit Freight',
    'Pantry & Co',
    'Halcyon Bank',
    'Tessellate',
    'Verdant Energy',
    'Mosaic Learning',
    'Kettle Studio',
    'Aurelia Travel',
    'Brightline Insurance',
    'Cobalt Robotics Lab',
    'Sundial Maps',
    'Gridline Analytics',
    'Parcelo',
    'Meridian Games',
    'Saltmarsh Foods',
    'Kiwi Ledger',
  ],
  cities: [
    'Berlin',
    'Oslo',
    'Munich',
    'London',
    'Rotterdam',
    'Amsterdam',
    'Utrecht',
    'Stockholm',
    'Edinburgh',
    'New York',
    'Madrid',
    'Barcelona',
    'Lisbon',
    'Paris',
    'Vienna',
    'Austin',
    'Zurich',
    'Dublin',
    'Milan',
    'Auckland',
    'Manchester',
    'San Francisco',
    'Copenhagen',
    'Valencia',
    'Graz',
    'Hamburg',
    'Lyon',
    'Leeds',
    'Reading',
    'Nice',
    'Mobile',
    'Bath',
  ],
  countries: [
    { code: 'DE', name: 'Germany', region: 'Europe' },
    { code: 'NO', name: 'Norway', region: 'Europe' },
    { code: 'GB', name: 'United Kingdom', region: 'Europe' },
    { code: 'NL', name: 'Netherlands', region: 'Europe' },
    { code: 'SE', name: 'Sweden', region: 'Europe' },
    { code: 'US', name: 'United States', region: 'North America' },
    { code: 'ES', name: 'Spain', region: 'Europe' },
    { code: 'PT', name: 'Portugal', region: 'Europe' },
    { code: 'FR', name: 'France', region: 'Europe' },
    { code: 'AT', name: 'Austria', region: 'Europe' },
    { code: 'CH', name: 'Switzerland', region: 'Europe' },
    { code: 'IE', name: 'Ireland', region: 'Europe' },
    { code: 'DK', name: 'Denmark', region: 'Europe' },
    { code: 'FI', name: 'Finland', region: 'Europe' },
    { code: 'IT', name: 'Italy', region: 'Europe' },
    { code: 'NZ', name: 'New Zealand', region: 'Asia-Pacific' },
    { code: 'BE', name: 'Belgium', region: 'Europe' },
  ],
  industries: [
    'Health',
    'Fintech',
    'Mobility',
    'Software & SaaS',
    'Logistics',
    'Food & retail',
    'Banking & insurance',
    'AI & data',
    'Energy',
    'Education',
    'Travel',
    'Robotics & hardware',
    'Gaming',
  ],
  roles: {
    product: 'Product design',
    uxui: 'UX/UI',
    interaction: 'Interaction',
    research: 'UX research',
    content: 'Content design / UX writing',
    systems: 'Design systems',
    service: 'Service design',
    ops: 'Design ops',
  },
};

const ACCENT_CONTEXT: AskContext = {
  ...CONTEXT,
  cities: [...CONTEXT.cities.filter((city) => city !== 'Zurich'), 'Zürich'],
};

function baseState(region: Region = 'Europe'): FilterState {
  return defaultFilters(region);
}

function run(
  input: string,
  final = true,
  state: FilterState = baseState(),
  context: AskContext = CONTEXT,
): ParseResult {
  return parse(input, { final, context, state });
}

type ExpectedTerm = readonly [AddedProperty, string, string];

function addedTerms(expected: readonly ExpectedTerm[]) {
  return expected.map(([property, value, label]) => ({ property, value, label }));
}

type DictCase = readonly [
  name: string,
  input: string,
  expected: readonly ExpectedTerm[],
  patch: Partial<FilterState>,
];

const DICTIONARY_CASES: readonly DictCase[] = [
  // Levels and sections
  ['junior level', 'junior', [['levels', 'Junior', 'Level Junior']], { levels: ['Junior'] }],
  ['entry level synonym', 'entry level', [['levels', 'Junior', 'Level Junior']], { levels: ['Junior'] }],
  ['graduate synonym', 'graduate', [['levels', 'Junior', 'Level Junior']], { levels: ['Junior'] }],
  ['mid level', 'mid level', [['levels', 'Mid', 'Level Mid']], { levels: ['Mid'] }],
  ['mid-level hyphen', 'mid-level', [['levels', 'Mid', 'Level Mid']], { levels: ['Mid'] }],
  ['mid alone', 'mid', [['levels', 'Mid', 'Level Mid']], { levels: ['Mid'] }],
  ['senior level', 'senior', [['levels', 'Senior', 'Level Senior']], { levels: ['Senior'] }],
  ['sr synonym', 'sr', [['levels', 'Senior', 'Level Senior']], { levels: ['Senior'] }],
  ['staff level', 'staff', [['levels', 'Staff', 'Level Staff']], { levels: ['Staff'] }],
  ['principal level', 'principal', [['levels', 'Principal', 'Level Principal']], { levels: ['Principal'] }],
  ['manager level', 'manager', [['levels', 'Manager', 'Level Manager']], { levels: ['Manager'] }],
  ['design manager phrase', 'design manager', [['levels', 'Manager', 'Level Manager']], { levels: ['Manager'] }],
  ['design managers plural phrase', 'design managers', [['levels', 'Manager', 'Level Manager']], { levels: ['Manager'] }],
  ['head level', 'head', [['levels', 'Head', 'Level Head']], { levels: ['Head'] }],
  ['head of design phrase', 'head of design', [['levels', 'Head', 'Level Head']], { levels: ['Head'] }],
  ['director maps to director plus', 'director', [['levels', 'Director+', 'Level Director+']], { levels: ['Director+'] }],
  ['vp maps to director plus', 'vp', [['levels', 'Director+', 'Level Director+']], { levels: ['Director+'] }],
  [
    'individual contributor section',
    'individual contributor',
    [['levels', 'Individual contributor', 'Level Individual contributor']],
    { levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal'] },
  ],
  [
    'ic section alias',
    'ic',
    [['levels', 'Individual contributor', 'Level Individual contributor']],
    { levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal'] },
  ],
  [
    'management section',
    'management',
    [['levels', 'Management', 'Level Management']],
    { levels: ['Manager', 'Head', 'Director+'] },
  ],
  [
    'leadership section alias',
    'leadership',
    [['levels', 'Management', 'Level Management']],
    { levels: ['Manager', 'Head', 'Director+'] },
  ],

  // Roles
  ['product design role', 'product design', [['roles', 'product', 'Role Product design']], { roles: ['product'] }],
  ['product designer synonym', 'product designer', [['roles', 'product', 'Role Product design']], { roles: ['product'] }],
  ['product designers plural synonym', 'product designers', [['roles', 'product', 'Role Product design']], { roles: ['product'] }],
  ['ux/ui role', 'ux/ui', [['roles', 'uxui', 'Role UX/UI']], { roles: ['uxui'] }],
  ['ui/ux synonym', 'ui/ux', [['roles', 'uxui', 'Role UX/UI']], { roles: ['uxui'] }],
  ['ux designer synonym', 'ux designer', [['roles', 'uxui', 'Role UX/UI']], { roles: ['uxui'] }],
  ['ux designers plural synonym', 'ux designers', [['roles', 'uxui', 'Role UX/UI']], { roles: ['uxui'] }],
  ['ui designers plural synonym', 'ui designers', [['roles', 'uxui', 'Role UX/UI']], { roles: ['uxui'] }],
  ['interaction designers plural synonym', 'interaction designers', [['roles', 'interaction', 'Role Interaction']], { roles: ['interaction'] }],
  ['ux research role', 'ux research', [['roles', 'research', 'Role UX research']], { roles: ['research'] }],
  ['researcher synonym', 'researcher', [['roles', 'research', 'Role UX research']], { roles: ['research'] }],
  ['content design role', 'content design', [['roles', 'content', 'Role Content design / UX writing']], { roles: ['content'] }],
  ['copywriter synonym', 'copywriter', [['roles', 'content', 'Role Content design / UX writing']], { roles: ['content'] }],
  ['design systems role', 'design systems', [['roles', 'systems', 'Role Design systems']], { roles: ['systems'] }],
  ['design system singular', 'design system', [['roles', 'systems', 'Role Design systems']], { roles: ['systems'] }],
  ['service design role', 'service design', [['roles', 'service', 'Role Service design']], { roles: ['service'] }],
  ['design ops role', 'design ops', [['roles', 'ops', 'Role Design ops']], { roles: ['ops'] }],
  ['designops synonym', 'designops', [['roles', 'ops', 'Role Design ops']], { roles: ['ops'] }],

  // Work modes and remote from
  ['remote mode', 'remote', [['modes', 'remote', 'Work mode Remote']], { modes: ['remote'] }],
  ['hybrid mode', 'hybrid', [['modes', 'hybrid', 'Work mode Hybrid']], { modes: ['hybrid'] }],
  ['on-site mode', 'on-site', [['modes', 'onsite', 'Work mode On-site']], { modes: ['onsite'] }],
  ['onsite synonym', 'onsite', [['modes', 'onsite', 'Work mode On-site']], { modes: ['onsite'] }],
  ['in office phrase', 'in office', [['modes', 'onsite', 'Work mode On-site']], { modes: ['onsite'] }],
  ['office synonym', 'office', [['modes', 'onsite', 'Work mode On-site']], { modes: ['onsite'] }],
  [
    'remote from anywhere',
    'remote from anywhere',
    [['remoteFrom', 'Anywhere', 'Remote from Anywhere']],
    { modes: ['remote'], remoteFrom: ['Anywhere'] },
  ],
  [
    'fully remote anywhere synonym',
    'fully remote anywhere',
    [['remoteFrom', 'Anywhere', 'Remote from Anywhere']],
    { modes: ['remote'], remoteFrom: ['Anywhere'] },
  ],
  [
    'remote from region',
    'remote from europe',
    [['remoteFrom', 'Europe', 'Remote from Europe']],
    { modes: ['remote'], remoteFrom: ['Europe'] },
  ],
  [
    'remote in region',
    'remote in north america',
    [['remoteFrom', 'North America', 'Remote from North America']],
    { modes: ['remote'], remoteFrom: ['North America'] },
  ],
  [
    'remote from country',
    'remote from spain',
    [['remoteFrom', 'Spain', 'Remote from Spain']],
    { modes: ['remote'], remoteFrom: ['Spain'] },
  ],
  [
    'remote from uk alias',
    'remote from uk',
    [['remoteFrom', 'United Kingdom', 'Remote from United Kingdom']],
    { modes: ['remote'], remoteFrom: ['United Kingdom'] },
  ],

  // Countries and aliases
  ['country germany', 'germany', [['countries', 'DE', 'Country Germany']], { countries: ['DE'] }],
  ['country spain', 'spain', [['countries', 'ES', 'Country Spain']], { countries: ['ES'] }],
  [
    'country united states sets its region',
    'united states',
    [['countries', 'US', 'Country United States']],
    { countries: ['US'], region: 'North America' },
  ],
  ['country uk alias', 'uk', [['countries', 'GB', 'Country United Kingdom']], { countries: ['GB'] }],
  [
    'country usa alias',
    'usa',
    [['countries', 'US', 'Country United States']],
    { countries: ['US'], region: 'North America' },
  ],
  [
    'country US alias in capitals',
    'US',
    [['countries', 'US', 'Country United States']],
    { countries: ['US'], region: 'North America' },
  ],

  // Cities present in the snapshot
  ['city berlin', 'berlin', [['cities', 'Berlin', 'City Berlin']], { cities: ['Berlin'] }],
  ['city zurich', 'zurich', [['cities', 'Zurich', 'City Zurich']], { cities: ['Zurich'] }],
  ['city new york', 'new york', [['cities', 'New York', 'City New York']], { cities: ['New York'] }],
  ['ambiguous city with cue reading', 'in reading', [['cities', 'Reading', 'City Reading']], { cities: ['Reading'] }],
  ['ambiguous city with cue nice', 'in nice', [['cities', 'Nice', 'City Nice']], { cities: ['Nice'] }],
  ['ambiguous city with cue mobile', 'in mobile', [['cities', 'Mobile', 'City Mobile']], { cities: ['Mobile'] }],
  ['ambiguous city with cue bath', 'in bath', [['cities', 'Bath', 'City Bath']], { cities: ['Bath'] }],

  // Regions
  ['region europe already selected', 'europe', [], { region: 'Europe' }],
  ['region north america', 'north america', [['region', 'North America', 'Region North America']], { region: 'North America' }],
  ['region latin america', 'latin america', [['region', 'Latin America', 'Region Latin America']], { region: 'Latin America' }],
  ['region asia-pacific', 'asia-pacific', [['region', 'Asia-Pacific', 'Region Asia-Pacific']], { region: 'Asia-Pacific' }],
  [
    'region middle east and africa',
    'middle east & africa',
    [['region', 'Middle East & Africa', 'Region Middle East & Africa']],
    { region: 'Middle East & Africa' },
  ],

  // Types
  ['type full-time', 'full-time', [['types', 'Full-time', 'Type Full-time']], { types: ['Full-time'] }],
  ['type full time', 'full time', [['types', 'Full-time', 'Type Full-time']], { types: ['Full-time'] }],
  ['type part-time', 'part-time', [['types', 'Part-time', 'Type Part-time']], { types: ['Part-time'] }],
  ['type contract', 'contract', [['types', 'Contract', 'Type Contract']], { types: ['Contract'] }],
  ['type freelance synonym', 'freelance', [['types', 'Contract', 'Type Contract']], { types: ['Contract'] }],
  ['type contractor synonym', 'contractor', [['types', 'Contract', 'Type Contract']], { types: ['Contract'] }],
  ['type internship', 'internship', [['types', 'Internship', 'Type Internship']], { types: ['Internship'] }],
  ['type intern synonym', 'intern', [['types', 'Internship', 'Type Internship']], { types: ['Internship'] }],

  // Salary
  ['salary with salary', 'with salary', [['salaryOnly', 'published', 'Salary published']], { salaryOnly: true }],
  ['salary published', 'salary published', [['salaryOnly', 'published', 'Salary published']], { salaryOnly: true }],
  ['salary with a salary', 'with a salary', [['salaryOnly', 'published', 'Salary published']], { salaryOnly: true }],
  ['salary alone', 'salary', [['salaryOnly', 'published', 'Salary published']], { salaryOnly: true }],

  // Recency
  ['recency today', 'today', [['posted', '24h', 'Posted last 24 h']], { posted: '24h' }],
  ['recency last 24 hours', 'last 24 hours', [['posted', '24h', 'Posted last 24 h']], { posted: '24h' }],
  ['recency 24h', '24h', [['posted', '24h', 'Posted last 24 h']], { posted: '24h' }],
  ['recency last 3 days', 'last 3 days', [['posted', '3d', 'Posted last 3 d']], { posted: '3d' }],
  ['recency 3d', '3d', [['posted', '3d', 'Posted last 3 d']], { posted: '3d' }],
  ['recency this week', 'this week', [['posted', '7d', 'Posted last 7 d']], { posted: '7d' }],
  ['recency last 7 days', 'last 7 days', [['posted', '7d', 'Posted last 7 d']], { posted: '7d' }],
  ['recency last week', 'last week', [['posted', '7d', 'Posted last 7 d']], { posted: '7d' }],
  ['recency this month', 'this month', [['posted', '30d', 'Posted last 30 d']], { posted: '30d' }],
  ['recency last 30 days', 'last 30 days', [['posted', '30d', 'Posted last 30 d']], { posted: '30d' }],

  // Industries
  ['industry travel', 'travel', [['industries', 'Travel', 'Industry Travel']], { industries: ['Travel'] }],
  ['industry health', 'health', [['industries', 'Health', 'Industry Health']], { industries: ['Health'] }],
  [
    'industry full name',
    'software & saas',
    [['industries', 'Software & SaaS', 'Industry Software & SaaS']],
    { industries: ['Software & SaaS'] },
  ],
  [
    'industry ampersand part',
    'saas',
    [['industries', 'Software & SaaS', 'Industry Software & SaaS']],
    { industries: ['Software & SaaS'] },
  ],
  [
    'industry banking part',
    'banking',
    [['industries', 'Banking & insurance', 'Industry Banking & insurance']],
    { industries: ['Banking & insurance'] },
  ],
  ['industry fintech', 'fintech', [['industries', 'Fintech', 'Industry Fintech']], { industries: ['Fintech'] }],
  ['industry education', 'education', [['industries', 'Education', 'Industry Education']], { industries: ['Education'] }],
  ['industry gaming', 'gaming', [['industries', 'Gaming', 'Industry Gaming']], { industries: ['Gaming'] }],
];

describe('rule 1: fixed versioned dictionary', () => {
  test('exports a dictionary version', () => {
    expect(DICTIONARY_VERSION).toBe('1');
  });

  test.each(DICTIONARY_CASES)('%s', (_name, input, expected, patch) => {
    const result = run(input);
    expect(result.added).toEqual(addedTerms(expected));
    expect(result.state).toEqual({ ...baseState(), ...patch });
    expect(result.pending).toBe('');
  });

  test('cities come from the current snapshot only', () => {
    const result = run('madrid', true, baseState(), {
      ...CONTEXT,
      cities: ['Berlin'],
    });
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('madrid');
    expect(result.state.cities).toEqual([]);
  });

  test('industries come from the current snapshot only', () => {
    const result = run('travel', true, baseState(), {
      ...CONTEXT,
      industries: ['Health'],
    });
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('travel');
  });

  test('roles come from the context labels and unknown role keys are skipped', () => {
    const result = run('product design', true, baseState(), {
      ...CONTEXT,
      roles: { product: 'Product design' },
    });
    expect(result.added).toEqual(
      addedTerms([['roles', 'product', 'Role Product design']]),
    );
    const withoutProduct = run('product design', true, baseState(), {
      ...CONTEXT,
      roles: { uxui: 'UX/UI' },
    });
    expect(withoutProduct.added).toEqual([]);
  });
});

describe('rule 2: longest match first', () => {
  test('remote from spain is one remote-from term, not remote mode plus country', () => {
    const result = run('remote from spain');
    expect(result.added).toEqual(
      addedTerms([['remoteFrom', 'Spain', 'Remote from Spain']]),
    );
    expect(result.state.modes).toEqual(['remote']);
    expect(result.state.remoteFrom).toEqual(['Spain']);
    expect(result.state.countries).toEqual([]);
    expect(result.rest).toBe('');
  });

  test('head of design beats head (one term, one announcement)', () => {
    const result = run('head of design');
    expect(result.added).toEqual(
      addedTerms([['levels', 'Head', 'Level Head']]),
    );
    expect(result.state.levels).toEqual(['Head']);
  });

  test('in office beats office', () => {
    const result = run('in office');
    expect(result.added).toEqual(
      addedTerms([['modes', 'onsite', 'Work mode On-site']]),
    );
    expect(result.state.modes).toEqual(['onsite']);
  });

  test('design manager beats manager', () => {
    const result = run('design manager');
    expect(result.added).toEqual(
      addedTerms([['levels', 'Manager', 'Level Manager']]),
    );
  });

  test('longest terms win even when they appear later in the input', () => {
    const result = run('head of design senior');
    expect(result.added).toEqual(
      addedTerms([
        ['levels', 'Head', 'Level Head'],
        ['levels', 'Senior', 'Level Senior'],
      ]),
    );
    expect(result.state.levels).toEqual(['Head', 'Senior']);
    expect(result.rest).toBe('');
  });

  test('a country phrase inside remote from does not also add the country filter', () => {
    const result = run('remote from united kingdom');
    expect(result.state.remoteFrom).toEqual(['United Kingdom']);
    expect(result.state.countries).toEqual([]);
    expect(result.state.region).toBe('Europe');
  });

  test('software & saas keeps the whole-language phrase as one term', () => {
    const result = run('software & saas');
    expect(result.added).toHaveLength(1);
    expect(result.added[0]?.label).toBe('Industry Software & SaaS');
  });
});

describe('rule 3: company spans stay text', () => {
  test('"Aurelia Travel" is never Industry Travel', () => {
    const result = run('Aurelia Travel');
    expect(result.added).toEqual([]);
    expect(result.state.industries).toEqual([]);
    expect(result.rest).toBe('Aurelia Travel');
    expect(result.pending).toBe('');
  });

  test('company matching is case- and accent-insensitive and restores the canonical name', () => {
    const result = run('aurelia travel');
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('Aurelia Travel');
  });

  test('"Aurelia Travel" stays protected while live (final: false)', () => {
    const result = run('Aurelia Travel', false);
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('Aurelia Travel');
    expect(result.pending).toBe('');
  });

  test('"Lumen Health" is never Industry Health', () => {
    const result = run('Lumen Health');
    expect(result.added).toEqual([]);
    expect(result.state.industries).toEqual([]);
    expect(result.rest).toBe('Lumen Health');
  });

  test('"Cobalt Robotics Lab" is not Robotics & hardware', () => {
    const result = run('Cobalt Robotics Lab');
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('Cobalt Robotics Lab');
  });

  test('companies with & are protected as one span', () => {
    const result = run('Pantry & Co');
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('Pantry & Co');
  });

  test('terms around a company still parse and the company stays in rest', () => {
    const result = run('senior at Aurelia Travel');
    expect(result.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(result.rest).toBe('Aurelia Travel');
    expect(result.state.industries).toEqual([]);
  });

  test('contrast: travel and health alone are industries', () => {
    expect(run('travel').added).toEqual(
      addedTerms([['industries', 'Travel', 'Industry Travel']]),
    );
    expect(run('health').added).toEqual(
      addedTerms([['industries', 'Health', 'Industry Health']]),
    );
  });

  test('a company name with a city word does not become a city', () => {
    const result = run('Nice Things', true, baseState(), {
      ...CONTEXT,
      companies: ['Nice Things'],
    });
    expect(result.added).toEqual([]);
    expect(result.state.cities).toEqual([]);
    expect(result.rest).toBe('Nice Things');
  });

  test('a company name at the start, middle and end is protected everywhere', () => {
    const start = run('Aurelia Travel remote');
    expect(start.added).toEqual(
      addedTerms([['modes', 'remote', 'Work mode Remote']]),
    );
    expect(start.rest).toBe('Aurelia Travel');
    expect(start.state.industries).toEqual([]);

    const end = run('remote Aurelia Travel');
    expect(end.rest).toBe('Aurelia Travel');
    expect(end.state.industries).toEqual([]);
  });
});

describe('rule 4: countries and regions', () => {
  test('uk then US sets Worldwide and keeps both countries', () => {
    const result = run('uk US');
    expect(result.state.region).toBe('all');
    expect(result.state.countries).toEqual(['GB', 'US']);
    expect(result.added).toEqual(
      addedTerms([
        ['countries', 'GB', 'Country United Kingdom'],
        ['countries', 'US', 'Country United States'],
      ]),
    );
  });

  test('US then uk sets Worldwide and keeps both countries in input order', () => {
    const result = run('US uk');
    expect(result.state.region).toBe('all');
    expect(result.state.countries).toEqual(['US', 'GB']);
  });

  test('first country sets the region to that country region', () => {
    const result = run('US');
    expect(result.state.region).toBe('North America');
    expect(result.state.countries).toEqual(['US']);
  });

  test('two countries from the same region keep that region', () => {
    const result = run('germany spain');
    expect(result.state.region).toBe('Europe');
    expect(result.state.countries).toEqual(['DE', 'ES']);
  });

  test('a country from another region never overwrites the first', () => {
    const result = run('germany united states');
    expect(result.state.region).toBe('all');
    expect(result.state.countries).toEqual(['DE', 'US']);
  });

  test('a third country from another region keeps every country', () => {
    const result = run('germany united states new zealand');
    expect(result.state.region).toBe('all');
    expect(result.state.countries).toEqual(['DE', 'US', 'NZ']);
  });

  test('uk and spain stay in Europe', () => {
    const result = run('uk spain');
    expect(result.state.region).toBe('Europe');
    expect(result.state.countries).toEqual(['GB', 'ES']);
  });

  test('a repeated country is kept once', () => {
    const result = run('germany germany');
    expect(result.state.countries).toEqual(['DE']);
    expect(result.state.region).toBe('Europe');
  });

  test('remote from a country keeps the region and adds no country', () => {
    const result = run('remote from spain');
    expect(result.state.region).toBe('Europe');
    expect(result.state.countries).toEqual([]);
  });

  test('a country added after a remote-from phrase sets the region', () => {
    const result = run('remote from anywhere US');
    expect(result.state.modes).toEqual(['remote']);
    expect(result.state.remoteFrom).toEqual(['Anywhere']);
    expect(result.state.countries).toEqual(['US']);
    expect(result.state.region).toBe('North America');
  });

  test('"us" is not a country as a pronoun or bare lower case', () => {
    const joined = run('join us');
    expect(joined.state.countries).toEqual([]);
    expect(joined.added).toEqual([]);
    expect(joined.rest).toBe('join us');
    expect(joined.pending).toBe('');

    const bare = run('us');
    expect(bare.state.countries).toEqual([]);
    expect(bare.added).toEqual([]);
    expect(bare.rest).toBe('us');
  });

  test('"US" in capitals resolves to Country United States', () => {
    const result = run('US');
    expect(result.added).toEqual(
      addedTerms([['countries', 'US', 'Country United States']]),
    );
    expect(result.state.countries).toEqual(['US']);
    expect(result.state.region).toBe('North America');
  });

  test('"designers in US" resolves the country', () => {
    const result = run('designers in US');
    expect(result.added).toEqual(
      addedTerms([['countries', 'US', 'Country United States']]),
    );
    expect(result.state.countries).toEqual(['US']);
    expect(result.rest).toBe('');
  });

  test('"jobs in us" resolves the country after a place cue', () => {
    const result = run('jobs in us');
    expect(result.added).toEqual(
      addedTerms([['countries', 'US', 'Country United States']]),
    );
    expect(result.state.countries).toEqual(['US']);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('');
  });

  test('"from us" and "based in us" use the place cue', () => {
    for (const input of ['from us', 'based in us']) {
      const result = run(input);
      expect(result.state.countries).toEqual(['US']);
      expect(result.added).toEqual(
        addedTerms([['countries', 'US', 'Country United States']]),
      );
    }
  });

  test('"remote from us" stays Remote from United States', () => {
    const result = run('remote from us');
    expect(result.added).toEqual(
      addedTerms([['remoteFrom', 'United States', 'Remote from United States']]),
    );
    expect(result.state.modes).toEqual(['remote']);
    expect(result.state.remoteFrom).toEqual(['United States']);
    expect(result.state.countries).toEqual([]);
  });

  test('europe announces Region Europe when it changes the state', () => {
    const result = run('europe', true, baseState('all'));
    expect(result.added).toEqual(
      addedTerms([['region', 'Europe', 'Region Europe']]),
    );
    expect(result.state.region).toBe('Europe');
  });
});

describe('rule 5: live terms wait until they resolve', () => {
  test('"remote" with final: false waits for "remote from"', () => {
    const result = run('remote', false);
    expect(result.added).toEqual([]);
    expect(result.state.modes).toEqual([]);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('remote');
  });

  test('"remote" with final: true resolves as Work mode Remote', () => {
    const result = run('remote', true);
    expect(result.added).toEqual(
      addedTerms([['modes', 'remote', 'Work mode Remote']]),
    );
    expect(result.rest).toBe('');
    expect(result.pending).toBe('');
  });

  test('a trailing space does not resolve a term that can still grow', () => {
    const result = run('remote ', false);
    expect(result.added).toEqual([]);
    expect(result.state.modes).toEqual([]);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('remote ');
  });

  test('a trailing comma resolves "remote"', () => {
    const result = run('remote,', false);
    expect(result.added).toEqual(
      addedTerms([['modes', 'remote', 'Work mode Remote']]),
    );
    expect(result.rest).toBe('');
    expect(result.pending).toBe('');
  });

  test('"remote from" with final: false waits', () => {
    const result = run('remote from', false);
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('remote from');
  });

  test('"remote from spain" with final: false resolves as complete', () => {
    const result = run('remote from spain', false);
    expect(result.added).toEqual(
      addedTerms([['remoteFrom', 'Spain', 'Remote from Spain']]),
    );
    expect(result.state.modes).toEqual(['remote']);
    expect(result.state.remoteFrom).toEqual(['Spain']);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('');
  });

  test('"remote fr" and "remote from sp" wait', () => {
    for (const input of ['remote fr', 'remote from sp']) {
      const result = run(input, false);
      expect(result.pending).toBe(input);
      expect(result.added).toEqual([]);
      expect(result.rest).toBe('');
    }
  });

  test('"head" waits for "head of design"', () => {
    const result = run('head', false);
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('head');
  });

  test('"head " with final: false still waits for "head of design"', () => {
    const result = run('head ', false);
    expect(result.added).toEqual([]);
    expect(result.state.levels).toEqual([]);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('head ');
  });

  test('"head of" waits, "head of design" resolves live without a stray tail', () => {
    const wait = run('head of', false);
    expect(wait.added).toEqual([]);
    expect(wait.rest).toBe('');
    expect(wait.pending).toBe('head of');

    const resolved = run('head of design', false);
    expect(resolved.added).toEqual(
      addedTerms([['levels', 'Head', 'Level Head']]),
    );
    expect(resolved.rest).toBe('');
    expect(resolved.pending).toBe('');
  });

  test('"mid" and "mid " wait for "mid level"; a comma resolves', () => {
    const wait = run('mid', false);
    expect(wait.added).toEqual([]);
    expect(wait.rest).toBe('');
    expect(wait.pending).toBe('mid');

    const waitSpace = run('mid ', false);
    expect(waitSpace.added).toEqual([]);
    expect(waitSpace.rest).toBe('');
    expect(waitSpace.pending).toBe('mid ');

    const resolved = run('mid,', false);
    expect(resolved.added).toEqual(
      addedTerms([['levels', 'Mid', 'Level Mid']]),
    );
    expect(resolved.pending).toBe('');
  });

  test('"contract" waits for "contractor"; "contract " resolves', () => {
    const wait = run('contract', false);
    expect(wait.added).toEqual([]);
    expect(wait.pending).toBe('contract');
    const resolved = run('contract ', false);
    expect(resolved.added).toEqual(
      addedTerms([['types', 'Contract', 'Type Contract']]),
    );
    expect(resolved.pending).toBe('');
  });

  test('a complete term that cannot grow resolves live without a space', () => {
    const result = run('senior', false);
    expect(result.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(result.rest).toBe('');
    expect(result.pending).toBe('');
  });

  test('a 3+ letter prefix of a term waits and is not applied', () => {
    const result = run('rem', false);
    expect(result.added).toEqual([]);
    expect(result.state.modes).toEqual([]);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('rem');
  });

  test('a 1-2 letter prefix does not wait', () => {
    const result = run('re', false);
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('re');
    expect(result.pending).toBe('');
  });

  test('a prefix term waits with final: false and stays free text with final: true', () => {
    const live = run('sen', false);
    expect(live.pending).toBe('sen');
    expect(live.added).toEqual([]);
    expect(live.state.levels).toEqual([]);
    const settled = run('sen', true);
    expect(settled.added).toEqual([]);
    expect(settled.rest).toBe('sen');
    expect(settled.pending).toBe('');
  });

  test('a partial trailing word keeps earlier resolved terms separate and waits', () => {
    const result = run('senior rem', false);
    expect(result.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(result.state.levels).toEqual(['Senior']);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('rem');
  });

  test('"senior design" waits for design systems/design ops instead of dropping design', () => {
    const wait = run('senior design', false);
    expect(wait.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(wait.rest).toBe('');
    expect(wait.pending).toBe('design');
    expect(run('senior design ', false).pending).toBe('design ');
  });

  test('"in read" waits for the place cue "in reading"', () => {
    const result = run('in read', false);
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('in read');
  });

  test('final: true resolves waiting phrases without applying the longer term', () => {
    const result = run('head of');
    expect(result.added).toEqual(
      addedTerms([['levels', 'Head', 'Level Head']]),
    );
    expect(result.rest).toBe('');
    expect(result.pending).toBe('');
  });

  test('a pending phrase stays out of rest when something was added', () => {
    const result = run('senior head of', false);
    expect(result.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(result.rest).toBe('');
    expect(result.pending).toBe('head of');
  });

  test('rest and pending split free text from the unresolved tail', () => {
    const result = run('figma rem', false);
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('figma');
    expect(result.pending).toBe('rem');

    const withTerm = run('senior figma rem', false);
    expect(withTerm.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(withTerm.rest).toBe('figma');
    expect(withTerm.pending).toBe('rem');
  });

  test('rest never contains the pending words', () => {
    for (const input of [
      'figma rem',
      'senior rem',
      'figma head of',
      'in read',
      'senior design ',
      'remote from ',
    ]) {
      const result = run(input, false);
      expect(result.pending).not.toBe('');
      expect(result.rest).not.toContain(result.pending.trim());
    }
  });

  test('"mid level designer" resolves Level Mid and leaves designer as free text', () => {
    const result = run('mid level designer', false);
    expect(result.added).toEqual(
      addedTerms([['levels', 'Mid', 'Level Mid']]),
    );
    expect(result.state.levels).toEqual(['Mid']);
    expect(result.rest).toBe('designer');
    expect(result.pending).toBe('');
  });

  test('"head of design" leaves no stray "of design"', () => {
    const result = run('head of design', false);
    expect(result.added).toEqual(
      addedTerms([['levels', 'Head', 'Level Head']]),
    );
    expect(result.rest).toBe('');
    expect(result.pending).toBe('');
  });
});

describe('rule 9-4: announcements list only net state changes', () => {
  test('"senior senior" announces Level Senior once', () => {
    const result = run('senior senior');
    expect(result.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(result.state.levels).toEqual(['Senior']);
  });

  test('a term whose value is already selected is not announced', () => {
    const state: FilterState = { ...baseState(), levels: ['Senior'] };
    const result = run('senior', true, state);
    expect(result.added).toEqual([]);
    expect(result.state.levels).toEqual(['Senior']);
  });

  test('"germany north america" announces Region North America only', () => {
    const result = run('germany north america');
    expect(result.added).toEqual(
      addedTerms([['region', 'North America', 'Region North America']]),
    );
    expect(result.state.countries).toEqual([]);
    expect(result.state.region).toBe('North America');
  });

  test('"north america germany" announces Country Germany only', () => {
    const result = run('north america germany');
    expect(result.added).toEqual(
      addedTerms([['countries', 'DE', 'Country Germany']]),
    );
    expect(result.state.countries).toEqual(['DE']);
    expect(result.state.region).toBe('Europe');
  });

  test('a Level section term that adds nothing new is not announced', () => {
    const state: FilterState = {
      ...baseState(),
      levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal'],
    };
    const result = run('individual contributor', true, state);
    expect(result.added).toEqual([]);
    expect(result.state.levels).toEqual(state.levels);
  });

  test('a Level section term that adds new levels is announced once', () => {
    const state: FilterState = { ...baseState(), levels: ['Senior'] };
    const result = run('individual contributor', true, state);
    expect(result.added).toEqual(
      addedTerms([
        ['levels', 'Individual contributor', 'Level Individual contributor'],
      ]),
    );
    expect(result.state.levels).toEqual([
      'Senior',
      'Junior',
      'Mid',
      'Staff',
      'Principal',
    ]);
  });

  test('"software & saas" is announced once, live too', () => {
    for (const final of [true, false]) {
      const result = run('software & saas', final);
      expect(result.added).toEqual(
        addedTerms([['industries', 'Software & SaaS', 'Industry Software & SaaS']]),
      );
      expect(result.rest).toBe('');
      expect(result.pending).toBe('');
    }
  });
});

describe('live typing key by key (9-11)', () => {
  function typeKeyByKey(phrase: string, initial: FilterState = baseState()) {
    let state = initial;
    let draft = '';
    const liveAdded: ParseResult['added'] = [];
    for (const char of phrase) {
      const step = parse(draft + char, {
        final: false,
        context: CONTEXT,
        state,
      });
      state = step.state;
      liveAdded.push(...step.added);
      draft = step.draft;
    }
    const settled = parse(draft, {
      final: true,
      context: CONTEXT,
      state,
    });
    return { liveAdded: [...liveAdded, ...settled.added], settled };
  }

  const PHRASES = [
    // Flagship phrases from the brief, AC-K22 and the review.
    'senior ux remote from spain',
    'head of design in berlin',
    'remote from europe',
    'uk then us',
    'uk then US',
    'senior US',
    'remote from spain',
    'head of design',
    'senior product design remote from spain with salary',
    'fully remote anywhere',
    'software & saas',
    'with salary',
    'last 7 days',
    'full time',
    'Aurelia Travel',
    // Twenty more, including trailing stop words, cues and accents.
    'US designers',
    'senior product designer jobs',
    'remote jobs',
    'London jobs',
    'germany in',
    'mid level designer',
    'in reading',
    'in Reading',
    'senior in reading',
    'senior in berlin',
    'head of design in reading',
    'design systems in zurich',
    'ux research remote from anywhere',
    'germany spain europe',
    'US uk',
    'join us in berlin',
    'junior contract freelance',
    'senior hybrid remote today salary',
    'Diseñador senior',
    'figma rem',
    'Zürich design',
    // 9S-1: resolved term before a place cue with a short last word.
    'senior in us',
    'salary in us',
    'london in us',
    'senior from us',
    'senior jobs in us',
    // 9S-3: plural role phrases.
    'ux designers',
    'product designers',
    'ui designers',
    'interaction designers',
    'design managers',
  ];

  test.each(PHRASES)(
    'typing "%s" key by key ends in the same state as one final parse',
    (phrase) => {
      const oneShot = run(phrase, true);
      const { liveAdded, settled } = typeKeyByKey(phrase);
      expect(settled.state).toEqual(oneShot.state);
      expect(settled.rest).toBe(oneShot.rest);
      expect(settled.pending).toBe('');
      expect(liveAdded).toEqual(oneShot.added);
    },
  );

  test('typing "remote from spain" key by key ends with Remote from Spain and no stray from', () => {
    const oneShot = run('remote from spain', true);
    const { liveAdded, settled } = typeKeyByKey('remote from spain');
    expect(settled.state.modes).toEqual(['remote']);
    expect(settled.state.remoteFrom).toEqual(['Spain']);
    expect(settled.state.countries).toEqual([]);
    expect(liveAdded).toEqual(
      addedTerms([['remoteFrom', 'Spain', 'Remote from Spain']]),
    );
    expect(settled.rest).toBe('');
    expect(oneShot.rest).toBe('');
  });

  test('typing "head of design" key by key leaves no stray "of design"', () => {
    const { liveAdded, settled } = typeKeyByKey('head of design');
    expect(liveAdded).toEqual(
      addedTerms([['levels', 'Head', 'Level Head']]),
    );
    expect(settled.rest).toBe('');
    expect(settled.pending).toBe('');
  });

  test('typing "mid level designer" key by key drops the trailing stop word like one-shot', () => {
    const oneShot = run('mid level designer', true);
    const { liveAdded, settled } = typeKeyByKey('mid level designer');
    expect(liveAdded).toEqual(addedTerms([['levels', 'Mid', 'Level Mid']]));
    expect(oneShot.rest).toBe('');
    expect(settled.rest).toBe(oneShot.rest);
    expect(settled.pending).toBe('');
  });

  test('typing "in us" / "from us" after a resolved term resolves Country United States', () => {
    for (const phrase of [
      'senior in us',
      'salary in us',
      'london in us',
      'senior from us',
      'senior jobs in us',
    ]) {
      const oneShot = run(phrase, true);
      const { liveAdded, settled } = typeKeyByKey(phrase);
      expect(settled.state, phrase).toEqual(oneShot.state);
      expect(settled.state.countries, phrase).toEqual(['US']);
      expect(settled.state.region, phrase).toBe('North America');
      expect(settled.rest, phrase).toBe('');
      expect(settled.pending, phrase).toBe('');
      expect(liveAdded, phrase).toEqual(oneShot.added);
    }
  });

  test('plural role phrases resolve live as their singular roles', () => {
    const cases: readonly [string, Partial<FilterState>][] = [
      ['ux designers', { roles: ['uxui'] }],
      ['product designers', { roles: ['product'] }],
      ['ui designers', { roles: ['uxui'] }],
      ['interaction designers', { roles: ['interaction'] }],
      ['design managers', { levels: ['Manager'] }],
    ];
    for (const [phrase, patch] of cases) {
      const oneShot = run(phrase, true);
      const { settled } = typeKeyByKey(phrase);
      expect(settled.state, phrase).toEqual(oneShot.state);
      expect(settled.rest, phrase).toBe('');
      expect(settled.pending, phrase).toBe('');
      expect(settled.state, phrase).toEqual({ ...baseState(), ...patch });
    }
  });

  test('property pool: resolved term before a place cue ends like one-shot', () => {
    const resolvedTerms = [
      'senior',
      'salary',
      'london',
      'design systems',
      'remote from spain',
      'germany',
      'uk',
      'berlin',
      'full time',
      'today',
    ];
    const cues = [' in us', ' from us', ' jobs in us', ' in US', ' from US'];
    let seed = 0x9c2026;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    const phrases = new Set<string>([
      'senior in us',
      'salary in us',
      'london in us',
      'senior from us',
      'senior jobs in us',
    ]);
    for (let i = 0; i < 60; i++) {
      const term = resolvedTerms[next() % resolvedTerms.length];
      const cue = cues[next() % cues.length];
      phrases.add(`${term}${cue}`);
    }
    for (const phrase of phrases) {
      const oneShot = run(phrase, true);
      const { liveAdded, settled } = typeKeyByKey(phrase);
      expect(settled.state, phrase).toEqual(oneShot.state);
      expect(settled.rest, phrase).toBe(oneShot.rest);
      expect(settled.pending, phrase).toBe('');
      expect(liveAdded, phrase).toEqual(oneShot.added);
    }
  });

  test('typing "senior US" key by key keeps the capital cue and resolves the country', () => {
    const { liveAdded, settled } = typeKeyByKey('senior US');
    expect(liveAdded).toEqual(
      addedTerms([
        ['levels', 'Senior', 'Level Senior'],
        ['countries', 'US', 'Country United States'],
      ]),
    );
    expect(settled.state.countries).toEqual(['US']);
    expect(settled.state.region).toBe('North America');
  });

  test('typing "uk then US" key by key keeps both countries', () => {
    const { liveAdded, settled } = typeKeyByKey('uk then US');
    expect(liveAdded).toEqual(
      addedTerms([
        ['countries', 'GB', 'Country United Kingdom'],
        ['countries', 'US', 'Country United States'],
      ]),
    );
    expect(settled.state.countries).toEqual(['GB', 'US']);
    expect(settled.state.region).toBe('all');
  });

  test('typing "US designers" key by key resolves the country and drops the stop word', () => {
    const oneShot = run('US designers', true);
    const { settled } = typeKeyByKey('US designers');
    expect(settled.state.countries).toEqual(['US']);
    expect(settled.rest).toBe(oneShot.rest);
    expect(settled.rest).toBe('');
  });

  test('typing after a resolved term drops trailing stop words like one-shot', () => {
    for (const phrase of [
      'senior product designer jobs',
      'remote jobs',
      'London jobs',
      'germany in',
    ]) {
      const oneShot = run(phrase, true);
      const { settled } = typeKeyByKey(phrase);
      expect(settled.state).toEqual(oneShot.state);
      expect(settled.rest).toBe('');
      expect(settled.rest).toBe(oneShot.rest);
    }
  });
});

describe('draft: exact Ask input text after a parse (9R-4)', () => {
  test('joins rest and pending with one space and keeps accents', () => {
    const result = run('Zürich design', false, baseState(), {
      ...CONTEXT,
      cities: [],
    });
    expect(result.rest).toBe('Zürich');
    expect(result.pending).toBe('design');
    expect(result.draft).toBe('Zürich design');
  });

  test('keeps typed casing in rest and pending', () => {
    const result = run('Figma design', false);
    expect(result.rest).toBe('Figma');
    expect(result.pending).toBe('design');
    expect(result.draft).toBe('Figma design');
  });

  test('keeps accents and casing in free text with no pending tail', () => {
    const result = run('Diseñador Zürich', false, baseState(), {
      ...CONTEXT,
      cities: [],
    });
    expect(result.rest).toBe('Diseñador Zürich');
    expect(result.pending).toBe('');
    expect(result.draft).toBe('Diseñador Zürich');
  });

  test('keeps the capital cue in draft so it survives the live loop', () => {
    const live = run('uk then US', false);
    expect(live.state.countries).toEqual(['GB']);
    expect(live.rest).toBe('then');
    expect(live.pending).toBe('US');
    expect(live.draft).toBe('then US');
    const settled = parse(live.draft, {
      final: true,
      context: CONTEXT,
      state: live.state,
    });
    expect(settled.state.countries).toEqual(['GB', 'US']);
    expect(settled.state.region).toBe('all');
  });

  test('keeps pending casing and spacing exactly as typed', () => {
    const result = run('Remote Fr', false);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('Remote Fr');
    expect(result.draft).toBe('Remote Fr');
  });

  test('has no leading or trailing junk when one side is empty', () => {
    const pendingOnly = run('figma rem', false);
    expect(pendingOnly.rest).toBe('figma');
    expect(pendingOnly.pending).toBe('rem');
    expect(pendingOnly.draft).toBe('figma rem');

    const empty = run('', false);
    expect(empty.rest).toBe('');
    expect(empty.pending).toBe('');
    expect(empty.draft).toBe('');

    const trailing = run('senior ux ', false);
    expect(trailing.rest).toBe('ux ');
    expect(trailing.pending).toBe('');
    expect(trailing.draft).toBe('ux ');
  });

  test.each([
    ['product senior', '', 'product', 'product'],
    ['with senior', '', 'with', 'with'],
    ['sal senior', '', 'sal', 'sal'],
    ['figma with senior ', 'figma', 'with ', 'figma with '],
  ])(
    'rebuilds pending and draft from the remaining tokens for "%s"',
    (input, rest, pending, draft) => {
      const result = run(input, false);
      expect(result.added).toEqual(
        addedTerms([['levels', 'Senior', 'Level Senior']]),
      );
      expect(result.state.levels).toEqual(['Senior']);
      expect(result.rest).toBe(rest);
      expect(result.pending).toBe(pending);
      expect(result.draft).toBe(draft);
      expect(result.draft).not.toContain('senior');
    },
  );
});

describe('rule 6: free text, rest and stop words', () => {
  test.each([
    ['empty input', '', [] as const],
    ['whitespace input', '   \t\n ', [] as const],
  ])('%s is a no-op', (_name, input) => {
    const state = baseState();
    const before = structuredClone(state);
    const result = run(input, true, state);
    expect(result.state).toEqual(before);
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('');
    expect(state).toEqual(before);
  });

  test('empty input with final: false is a no-op too', () => {
    const result = run('', false);
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('');
    expect(result.pending).toBe('');
  });

  test('unknown words stay as free text with their accents and casing when nothing was recognised', () => {
    const result = run('Diseñador');
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('Diseñador');
  });

  test('unknown words stay in rest alongside recognised terms', () => {
    const result = run('senior javascript developer');
    expect(result.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(result.rest).toBe('javascript developer');
  });

  test('stop words are kept when nothing was recognised', () => {
    const result = run('in from with the design');
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('in from with the design');
  });

  test('stop words are dropped when something was recognised', () => {
    const result = run('senior in from with the design');
    expect(result.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(result.rest).toBe('');
  });

  test('stop words are dropped when the text contains a term already selected', () => {
    const state: FilterState = { ...baseState(), levels: ['Senior'] };
    const result = run('senior jobs', true, state);
    expect(result.added).toEqual([]);
    expect(result.rest).toBe('');
  });

  test('the brief example parses senior UX remote from Spain', () => {
    const result = run('senior ux remote from spain');
    expect(result.added).toEqual(
      addedTerms([
        ['levels', 'Senior', 'Level Senior'],
        ['remoteFrom', 'Spain', 'Remote from Spain'],
      ]),
    );
    expect(result.state.levels).toEqual(['Senior']);
    expect(result.state.modes).toEqual(['remote']);
    expect(result.state.remoteFrom).toEqual(['Spain']);
    expect(result.rest).toBe('ux');
    expect(result.pending).toBe('');
  });

  test('the brief example works the same with final: false', () => {
    const live = run('senior ux remote from spain', false);
    const settled = run('senior ux remote from spain', true);
    expect(live).toEqual(settled);
  });

  test('punctuation around and between terms is handled', () => {
    const result = run('senior, remote from spain!');
    expect(result.added).toEqual(
      addedTerms([
        ['levels', 'Senior', 'Level Senior'],
        ['remoteFrom', 'Spain', 'Remote from Spain'],
      ]),
    );
    expect(result.rest).toBe('');
  });

  test('semicolons and periods act as separators', () => {
    const result = run('senior; hybrid. berlin, germany');
    expect(result.added).toEqual(
      addedTerms([
        ['levels', 'Senior', 'Level Senior'],
        ['modes', 'hybrid', 'Work mode Hybrid'],
        ['cities', 'Berlin', 'City Berlin'],
        ['countries', 'DE', 'Country Germany'],
      ]),
    );
    expect(result.rest).toBe('');
  });

  test('leading and trailing whitespace do not change the terms', () => {
    const result = run('   senior   hybrid   ');
    expect(result.added).toEqual(
      addedTerms([
        ['levels', 'Senior', 'Level Senior'],
        ['modes', 'hybrid', 'Work mode Hybrid'],
      ]),
    );
    expect(result.rest).toBe('');
  });

  test('rest keeps unknown words in input order', () => {
    const result = run('berlin developer remote');
    expect(result.added).toEqual(
      addedTerms([
        ['cities', 'Berlin', 'City Berlin'],
        ['modes', 'remote', 'Work mode Remote'],
      ]),
    );
    expect(result.rest).toBe('developer');
  });

  test('a non-final rest keeps its trailing space when the input ended with one', () => {
    const result = run('senior ux ', false);
    expect(result.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
    expect(result.rest).toBe('ux ');
  });
});

describe('rule 7: ordinary-word cities need a place cue', () => {
  test.each([
    ['reading', 'Reading'],
    ['Reading', 'Reading'],
    ['nice', 'Nice'],
    ['mobile', 'Mobile'],
    ['bath', 'Bath'],
  ])('bare "%s" stays free text', (input) => {
    const result = run(input);
    expect(result.added).toEqual([]);
    expect(result.state.cities).toEqual([]);
    expect(result.rest).toBe(input);
    expect(result.pending).toBe('');
  });

  test.each([
    ['in reading', 'Reading'],
    ['in Reading', 'Reading'],
    ['IN READING', 'Reading'],
    ['in nice', 'Nice'],
    ['in mobile', 'Mobile'],
    ['in bath', 'Bath'],
  ])('with a place cue "%s" becomes City %s', (input, city) => {
    const result = run(input);
    expect(result.added).toEqual(
      addedTerms([['cities', city, `City ${city}`]]),
    );
    expect(result.state.cities).toEqual([city]);
    expect(result.rest).toBe('');
  });

  test('"based in Reading" resolves with the cue', () => {
    const result = run('based in Reading');
    expect(result.added).toEqual(
      addedTerms([['cities', 'Reading', 'City Reading']]),
    );
    expect(result.state.cities).toEqual(['Reading']);
    expect(result.rest).toBe('');
  });

  test('"reading" and "in reading" are different searches', () => {
    const bare = run('reading');
    const cued = run('in reading');
    expect(bare.state.cities).toEqual([]);
    expect(cued.state.cities).toEqual(['Reading']);
  });

  test('a non-ambiguous city still resolves with or without "in"', () => {
    expect(run('berlin').state.cities).toEqual(['Berlin']);
    const cued = run('in berlin');
    expect(cued.state.cities).toEqual(['Berlin']);
    expect(cued.rest).toBe('');
  });

  test('ordinary word cities can combine with other terms after a cue', () => {
    const result = run('senior in Reading');
    expect(result.added).toEqual(
      addedTerms([
        ['levels', 'Senior', 'Level Senior'],
        ['cities', 'Reading', 'City Reading'],
      ]),
    );
    expect(result.state.cities).toEqual(['Reading']);
    expect(result.rest).toBe('');
  });
});

describe('accents and case (AC-R8)', () => {
  test('accented input matches accented and plain terms', () => {
    expect(run('Sénior').state.levels).toEqual(['Senior']);
  });

  test('"Zürich" matches the snapshot city Zurich', () => {
    const result = run('Zürich');
    expect(result.added).toEqual(
      addedTerms([['cities', 'Zurich', 'City Zurich']]),
    );
    expect(result.state.cities).toEqual(['Zurich']);
  });

  test('"zurich" matches the snapshot city Zürich and keeps its spelling', () => {
    const result = run('zurich', true, baseState(), ACCENT_CONTEXT);
    expect(result.added).toEqual(
      addedTerms([['cities', 'Zürich', 'City Zürich']]),
    );
    expect(result.state.cities).toEqual(['Zürich']);
  });

  test('upper case terms match and produce canonical values', () => {
    const result = run('SENIOR REMOTE FROM SPAIN');
    expect(result.state.levels).toEqual(['Senior']);
    expect(result.state.remoteFrom).toEqual(['Spain']);
    expect(result.rest).toBe('');
  });

  test('accented country name matches its unaccented dictionary term', () => {
    const result = run('spáin');
    expect(result.added).toEqual(
      addedTerms([['countries', 'ES', 'Country Spain']]),
    );
  });
});

describe('idempotence, determinism and purity', () => {
  const RESOLVED_INPUTS = [
    'senior ux remote from spain',
    'reading',
    'in reading',
    'Aurelia Travel',
    'berlin, germany',
    'management',
    'mid-level on-site full-time',
    'with salary',
    'software & saas',
    'remote from anywhere',
    'unknown words here',
    'uk us',
  ];

  test.each(RESOLVED_INPUTS)(
    'parsing the rest of "%s" again adds nothing',
    (input) => {
      const first = run(input, true);
      const second = parse(first.rest, {
        final: true,
        context: CONTEXT,
        state: first.state,
      });
      expect(second.added).toEqual([]);
      expect(second.state).toEqual(first.state);
    },
  );

  const PENDING_INPUTS = [
    'remote',
    'remote from',
    'head',
    'mid',
    'rem',
    'senior rem',
    'in read',
  ];

  test.each(PENDING_INPUTS)(
    're-parsing the safe rest of "%s" live adds nothing',
    (input) => {
      const first = run(input, false);
      expect(first.pending).not.toBe('');
      const second = parse(first.rest, {
        final: false,
        context: CONTEXT,
        state: first.state,
      });
      expect(second.added).toEqual([]);
      expect(second.state).toEqual(first.state);
    },
  );

  test('determinism: the same input twice gives the same output', () => {
    for (const input of [
      'senior ux remote from spain',
      'uk us',
      'in reading',
      'Aurelia Travel remote',
      'mid-level hybrid with salary',
    ]) {
      const first = run(input, true, baseState());
      const second = run(input, true, baseState());
      expect(second).toEqual(first);
    }
  });

  test('purity: the input state and context are never mutated', () => {
    const state = baseState();
    const before = structuredClone(state);
    const contextBefore = structuredClone(CONTEXT);
    run('senior berlin remote from spain today salary uk us', true, state);
    expect(state).toEqual(before);
    expect(CONTEXT).toEqual(contextBefore);
  });

  test('the returned state is a new object even with no matches', () => {
    const state = baseState();
    const result = run('unknown', true, state);
    expect(result.state).toEqual(state);
    expect(result.state).not.toBe(state);
    expect(result.state.roles).not.toBe(state.roles);
  });

  test('parsing the same term twice does not duplicate state values or announcements', () => {
    const result = run('senior senior');
    expect(result.state.levels).toEqual(['Senior']);
    expect(result.added).toEqual(
      addedTerms([['levels', 'Senior', 'Level Senior']]),
    );
  });

  test('no state leaks between calls with different contexts', () => {
    const first = run('in reading', true, baseState(), CONTEXT);
    expect(first.state.cities).toEqual(['Reading']);
    const second = run('in reading', true, baseState(), {
      ...CONTEXT,
      cities: ['Berlin'],
    });
    expect(second.added).toEqual([]);
    expect(second.state.cities).toEqual([]);
    expect(second.rest).toBe('in reading');
  });

  test('parsing starts from the passed state and adds terms on top of it', () => {
    const existing: FilterState = {
      ...baseState('North America'),
      roles: ['product'],
      levels: ['Senior'],
      modes: ['remote'],
      countries: ['US'],
    };
    const result = run('berlin uk', true, existing);
    expect(result.state.roles).toEqual(['product']);
    expect(result.state.levels).toEqual(['Senior']);
    expect(result.state.cities).toEqual(['Berlin']);
    expect(result.state.countries).toEqual(['US', 'GB']);
    expect(result.state.region).toBe('all');
  });
});

function phraseState(patch: Partial<FilterState>): FilterState {
  return { ...baseState('all'), ...patch };
}

describe('searchPhrase (AC-K17)', () => {
  const PHRASE_CASES: readonly (readonly [string, Partial<FilterState>, string, string])[] = [
    ['empty search', {}, '', 'Design roles'],
    ['Worldwide with no filters', { region: 'all' }, '', 'Design roles'],
    ['region default', { region: 'Europe' }, '', 'Design roles in Europe'],
    ['one role', { roles: ['product'] }, '', 'Product design roles'],
    ['UX/UI role casing', { roles: ['uxui'] }, '', 'UX/UI roles'],
    [
      'two roles joined',
      { roles: ['product', 'uxui'] },
      '',
      'Product design or UX/UI roles',
    ],
    [
      'three or more roles',
      { roles: ['product', 'uxui', 'research'] },
      '',
      '3 kinds of design roles',
    ],
    ['one level', { levels: ['Senior'] }, '', 'Senior design roles'],
    [
      'two levels',
      { levels: ['Senior', 'Staff'] },
      '',
      'Senior or Staff design roles',
    ],
    [
      'three or more levels',
      { levels: ['Manager', 'Head', 'Director+'] },
      '',
      '3 levels design roles',
    ],
    ['remote mode', { modes: ['remote'] }, '', 'Design roles, remote'],
    [
      'onsite and hybrid modes',
      { modes: ['onsite', 'hybrid'] },
      '',
      'Design roles, on-site or hybrid',
    ],
    [
      'remote from',
      { modes: ['remote'], remoteFrom: ['Spain'] },
      '',
      'Design roles, remote from Spain',
    ],
    [
      'remote from anywhere omits the remote mode word',
      { modes: ['remote'], remoteFrom: ['Anywhere'] },
      '',
      'Design roles, remote from Anywhere',
    ],
    [
      'non-remote modes stay alongside remote from',
      { modes: ['remote', 'hybrid'], remoteFrom: ['Spain'] },
      '',
      'Design roles, hybrid, remote from Spain',
    ],
    [
      'an active country stays alongside remote from',
      { modes: ['remote'], remoteFrom: ['Spain'], countries: ['DE'] },
      '',
      'Design roles, remote from Spain in Germany',
    ],
    [
      'country',
      { region: 'Europe', countries: ['DE'] },
      '',
      'Design roles in Germany',
    ],
    [
      'two countries',
      { region: 'all', countries: ['DE', 'US'] },
      '',
      'Design roles in Germany or United States',
    ],
    [
      'cities',
      { region: 'Europe', cities: ['Berlin', 'Madrid'] },
      '',
      'Design roles in Europe (Berlin, Madrid)',
    ],
    [
      'industry',
      { region: 'Europe', industries: ['Travel', 'Health'] },
      '',
      'Design roles in Europe, Travel or Health companies',
    ],
    [
      'types',
      { region: 'Europe', types: ['Full-time', 'Contract'] },
      '',
      'Design roles in Europe, full-time or contract',
    ],
    [
      'salary',
      { region: 'Europe', salaryOnly: true },
      '',
      'Design roles in Europe, with a published salary',
    ],
    [
      'posted 24h',
      { region: 'Europe', posted: '24h' },
      '',
      'Design roles in Europe, posted in the last 24 h',
    ],
    [
      'posted 3d',
      { region: 'Europe', posted: '3d' },
      '',
      'Design roles in Europe, posted in the last 3 d',
    ],
    [
      'posted 7d',
      { region: 'Europe', posted: '7d' },
      '',
      'Design roles in Europe, posted in the last 7 d',
    ],
    [
      'posted 30d',
      { region: 'Europe', posted: '30d' },
      '',
      'Design roles in Europe, posted in the last 30 d',
    ],
    [
      'sources',
      { region: 'Europe', sources: ['Greenhouse', 'Ashby'] },
      '',
      'Design roles in Europe, from Greenhouse or Ashby',
    ],
    [
      'query only',
      { region: 'Europe' },
      'senior ux',
      'Design roles in Europe, matching “senior ux”',
    ],
  ];
  test.each(PHRASE_CASES)('%s', (_name, patch, q, expected) => {
    expect(searchPhrase(phraseState(patch), q)).toBe(expected);
  });

  test('covers every active filter and the query together', () => {
    const state = phraseState({
      roles: ['product'],
      levels: ['Senior'],
      modes: ['remote'],
      remoteFrom: ['Spain'],
      cities: ['Madrid'],
      industries: ['Fintech'],
      types: ['Full-time'],
      sources: ['Greenhouse'],
      salaryOnly: true,
      posted: '7d',
      region: 'all',
    });
    expect(searchPhrase(state, 'design systems')).toBe(
      'Senior product design roles, remote from Spain (Madrid), Fintech companies, full-time, with a published salary, posted in the last 7 d, from Greenhouse, matching “design systems”',
    );
  });

  test('trims the query and ignores whitespace-only queries', () => {
    expect(searchPhrase(baseState(), '   ')).toBe('Design roles in Europe');
    expect(searchPhrase(baseState(), '  UX  ')).toBe(
      'Design roles in Europe, matching “UX”',
    );
  });

  test('does not mutate the state', () => {
    const state = phraseState({ roles: ['product'], countries: ['DE'] });
    const before = structuredClone(state);
    searchPhrase(state, 'x');
    expect(state).toEqual(before);
  });
});

describe('searchKey', () => {
  test('is stable under ordering of every multi-value filter', () => {
    const a = phraseState({
      roles: ['product', 'uxui'],
      levels: ['Senior', 'Staff'],
      modes: ['remote', 'hybrid'],
      remoteFrom: ['Spain', 'Europe'],
      countries: ['DE', 'ES'],
      cities: ['Berlin', 'Madrid'],
      industries: ['Travel', 'Health'],
      types: ['Full-time', 'Contract'],
      sources: ['Ashby', 'Greenhouse'],
    });
    const b = phraseState({
      roles: ['uxui', 'product'],
      levels: ['Staff', 'Senior'],
      modes: ['hybrid', 'remote'],
      remoteFrom: ['Europe', 'Spain'],
      countries: ['ES', 'DE'],
      cities: ['Madrid', 'Berlin'],
      industries: ['Health', 'Travel'],
      types: ['Contract', 'Full-time'],
      sources: ['Greenhouse', 'Ashby'],
    });
    expect(searchKey(a, '')).toBe(searchKey(b, ''));
  });

  const KEY_CASES: readonly (readonly [string, Partial<FilterState>])[] = [
    ['region', { region: 'all' }],
    ['posted', { posted: '7d' }],
    ['salaryOnly', { salaryOnly: true }],
    ['roles', { roles: ['product'] }],
    ['levels', { levels: ['Senior'] }],
    ['modes', { modes: ['remote'] }],
    ['remoteFrom', { remoteFrom: ['Spain'] }],
    ['countries', { countries: ['DE'] }],
    ['cities', { cities: ['Berlin'] }],
    ['industries', { industries: ['Travel'] }],
    ['types', { types: ['Contract'] }],
    ['sources', { sources: ['Greenhouse'] }],
  ];
  test.each(KEY_CASES)('changes when %s changes', (_name, patch) => {
    const base = baseState();
    const changed = { ...base, ...patch };
    expect(searchKey(changed, '')).not.toBe(searchKey(base, ''));
  });

  test('query is trimmed, case-insensitive and accent-insensitive', () => {
    const state = baseState();
    expect(searchKey(state, 'Senior UX')).toBe(searchKey(state, '  senior ux  '));
    expect(searchKey(state, 'Zürich')).toBe(searchKey(state, 'zurich'));
  });

  test('different queries give different keys', () => {
    expect(searchKey(baseState(), 'senior')).not.toBe(
      searchKey(baseState(), 'junior'),
    );
  });

  test('is deterministic and returns a string key', () => {
    const state = phraseState({ roles: ['product'], countries: ['DE'] });
    const first = searchKey(state, 'ux');
    const second = searchKey(state, 'ux');
    expect(typeof first).toBe('string');
    expect(second).toBe(first);
  });

  test('different filter values in the same key give different keys', () => {
    const a = phraseState({ roles: ['product'] });
    const b = phraseState({ roles: ['uxui'] });
    expect(searchKey(a, '')).not.toBe(searchKey(b, ''));
  });

  test('does not mutate the state arrays while sorting', () => {
    const state = phraseState({ roles: ['uxui', 'product'] });
    searchKey(state, 'x');
    expect(state.roles).toEqual(['uxui', 'product']);
  });
});
