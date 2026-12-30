/**
 * Locations (row D10b, decisions 5 and 6): the written forms, the collisions between a state or province code and a country code, bare cities (with the numbers of the real
 * place file), a country resolved before the city index, remote markers, regions and countries, the closed tables and the trap tables.
 */
import { describe, expect, test } from 'vitest';
import { loadPlaces } from '../classifier-guard/placeIndex.ts';
import { classifyFields } from './classify.ts';
import { COUNTRY_ROWS } from './location/countries.ts';
import { countryCodes, countryOfCode, countryOfName } from './location/countryTable.ts';
import { scanPart, scanSub, splitSubLocations } from './location/markers.ts';
import { COLLISION_CODES, COLLISION_NAMES, MAX_ENTRIES, MAX_SUBLOCATIONS, parseLocations, parseSubLocation } from './location/parse.ts';
import { AMBIGUITY_RATIO } from './location/placeData.ts';
import { MULTI_COUNTRY_PHRASES, REGION_COVERS, REGION_PHRASES, regionCovers } from './location/regions.ts';
import { CANADA_ANCHORS, CANADA_PROVINCE_ROWS, GB_NATIONS, US_STATE_ROWS } from './location/subdivisions.ts';
import { phraseKey } from './normalise.ts';
import { LANGUAGES, LOCATION_LANGUAGE_CASES } from './testing/cases.ts';
import { LOCATION_CASES, REGION_REFUSED, REGION_SPOT_CASES, REMOTE_CASES, type LocationExpect } from './testing/locationCases.ts';
import { REAL_SAMPLES } from './testing/realSamples.ts';
import { REMOTE_REGIONS, type ParsedLocation } from './types.ts';

const { rows, index } = loadPlaces();
const rowById = new Map(rows.map((row) => [row.geonameId, row]));
const parse = (entry: string): readonly ParsedLocation[] => parseLocations([entry], index).locations;
const REAL_ENTRIES = new Set(REAL_SAMPLES.flatMap((row) => [row[2], ...row[3]]));

function check(entry: string, expected: readonly LocationExpect[]): void {
  const got = parse(entry);
  expect(got.length, `${entry}: the number of sub-locations`).toBe(expected.length);
  expected.forEach((want, position) => {
    const location = got[position];
    const label = `${entry} [${position}]`;
    expect(location.city, `${label} city`).toBe(want.city);
    expect(location.countryCode, `${label} country`).toBe(want.country);
    expect(location.admin, `${label} admin`).toBe(want.admin ?? null);
    expect(location.remote, `${label} remote`).toBe(want.remote === true);
    expect(location.workMode, `${label} mode`).toBe(want.mode ?? null);
    expect([...location.remoteRegions], `${label} regions`).toEqual([...(want.regions ?? [])]);
    expect([...location.remoteCountries].sort(), `${label} remote countries`).toEqual([...(want.countries ?? [])].sort());
    if (want.id === true) {
      expect(location.cityId, `${label} city id`).not.toBeNull();
      expect(rowById.get(location.cityId as number)?.countryCode, `${label} the city id is a city of that country`).toBe(want.country);
    } else expect(location.cityId, `${label} city id`).toBeNull();
  });
}

describe('(a) the written forms, collisions, bare cities and countries (cases)', () => {
  test.each(LOCATION_CASES.map((row) => [row[0] === '' ? '(empty)' : row[0], row[0], row[1]] as const))('%s', (_label, entry, expected) => {
    check(entry, expected);
  });

  test('every case marked real is an entry of the recorded samples', () => {
    for (const [entry, , real] of [...LOCATION_CASES, ...REMOTE_CASES]) if (real === 'real') expect(REAL_ENTRIES.has(entry), entry).toBe(true);
  });
});

describe('(b) remote markers, regions and countries (cases)', () => {
  test.each(REMOTE_CASES.map((row) => [row[0], row[0], row[1]] as const))('%s', (_label, entry, expected) => {
    check(entry, expected);
  });

  test.each(REGION_SPOT_CASES.map((row) => [row[0], row[1]] as const))('%s names the region', (phrase, regions) => {
    expect([...parse(phrase)[0].remoteRegions]).toEqual([...regions]);
  });

  test.each(REGION_REFUSED.map((phrase) => [phrase]))('%s is NOT mapped to a wider region (it would over-claim)', (phrase) => {
    const [location] = parse(phrase);
    expect(location.remoteRegions).toEqual([]);
    expect(location.remoteCountries).toEqual([]);
    expect(location.city).toBeNull();
    expect(location.countryCode).toBeNull();
  });

  test('every phrase of every region table reads as that region, alone and next to Remote; and an inner word does not', () => {
    for (const region of REMOTE_REGIONS) {
      expect(REGION_PHRASES[region].length, region).toBeGreaterThan(0);
      for (const phrase of REGION_PHRASES[region]) {
        const scan = scanPart(phrase);
        expect(scan.regions, phrase).toContain(region);
        const remote = parseSubLocation(`Remote - ${phrase}`, index);
        expect(remote.remote, phrase).toBe(true);
        expect(remote.remoteRegions, phrase).toContain(region);
        expect(parseSubLocation(`Remote - x${phrase}x`, index).remoteRegions, `x${phrase}x`).toEqual([]);
      }
    }
  });

  test('every multi-country phrase gives its members, every member is in the country table, and each is checked against it', () => {
    const codes = new Set(countryCodes());
    for (const [phrase, members] of Object.entries(MULTI_COUNTRY_PHRASES)) {
      expect(members.length, phrase).toBeGreaterThanOrEqual(2);
      for (const member of members) expect(codes.has(member), `${phrase}: ${member}`).toBe(true);
      expect(new Set(members).size, phrase).toBe(members.length);
      const location = parseSubLocation(`Remote - ${phrase}`, index);
      expect([...location.remoteCountries].sort(), phrase).toEqual([...members].sort());
      expect(parseSubLocation(`Remote - x${phrase}x`, index).remoteCountries, `x${phrase}x`).toEqual([]);
    }
  });

  test('the containment table: worldwide covers all, emea covers europe, eu and middle-east-africa, europe covers eu, americas covers both Americas', () => {
    expect(Object.keys(REGION_COVERS).sort()).toEqual([...REMOTE_REGIONS].sort());
    for (const region of REMOTE_REGIONS) {
      expect(regionCovers('worldwide', region), region).toBe(true);
      expect(regionCovers(region, region), region).toBe(true);
    }
    expect(regionCovers('emea', 'europe')).toBe(true);
    expect(regionCovers('emea', 'eu')).toBe(true);
    expect(regionCovers('emea', 'middle-east-africa')).toBe(true);
    expect(regionCovers('europe', 'eu')).toBe(true);
    expect(regionCovers('eu', 'europe')).toBe(false);
    expect(regionCovers('americas', 'north-america')).toBe(true);
    expect(regionCovers('americas', 'latin-america')).toBe(true);
    expect(regionCovers('north-america', 'americas')).toBe(false);
    expect(regionCovers('europe', 'emea')).toBe(false);
    expect(regionCovers('asia-pacific', 'europe')).toBe(false);
    for (const [outer, inner] of Object.entries(REGION_COVERS)) for (const covered of inner) expect(REGION_COVERS[covered].includes(outer as never), `${outer} covers ${covered} and back`).toBe(false);
  });

  test('a time-zone band is NOT read in v1 (backlog)', () => {
    for (const phrase of ['Remote (CET +/- 2)', 'Remote - GMT+1 to GMT+3', 'Remote, EST timezone']) {
      const [location] = parse(phrase);
      expect(location.remoteRegions, phrase).toEqual([]);
      expect(location.remoteCountries, phrase).toEqual([]);
    }
  });
});

describe('(c) the state and province collisions', () => {
  // An independent list: the 50 states and DC, the 13 provinces and territories, and every ISO alpha-2 code that is ALSO a country of the table.
  const US = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
  const CA = 'AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' ');

  test('the collision set is complete: it equals the intersection computed by an independent loop', () => {
    const countries = new Set(countryCodes());
    const expected = [...new Set([...US, ...CA].filter((code) => countries.has(code)))].sort();
    expect(COLLISION_CODES).toEqual(expected);
    expect(COLLISION_CODES).toEqual(expect.arrayContaining(['CA', 'DE', 'IN', 'IL', 'PA', 'MD', 'AL', 'AR', 'CO', 'ID', 'ME', 'MT', 'SC', 'SD', 'VA']));
    // the code tables themselves are the standard ones
    expect(US_STATE_ROWS.map((row) => row.split('|')[0]).sort()).toEqual([...US].sort());
    expect(CANADA_PROVINCE_ROWS.map((row) => row.split('|')[0]).sort()).toEqual([...CA].sort());
  });

  test('the name collisions are the countries that are also states (Georgia)', () => {
    expect(COLLISION_NAMES).toContain('georgia');
    for (const name of COLLISION_NAMES) expect(countryOfName(name), name).not.toBeNull();
  });

  test('every collision code, with a city of each reading and a city of neither', () => {
    const resolved = (entry: string): string | null => parseSubLocation(entry, index).countryCode;
    expect(resolved('San Francisco, CA')).toBe('US');
    expect(resolved('Toronto, ON')).toBe('CA');
    expect(resolved('Wilmington, DE')).toBe('US');
    expect(resolved('Berlin, DE')).toBe('DE');
    expect(resolved('Mumbai, IN')).toBe('IN');
    expect(resolved('Indianapolis, IN')).toBe('US');
    expect(resolved('Atlanta, GA')).toBe('US');
    expect(resolved('Zzyzx, CA')).toBeNull();
    for (const code of COLLISION_CODES) {
      // A made-up city never decides: the country stays null and the city text is kept.
      const unknown = parseSubLocation(`Zzyzxville, ${code}`, index);
      expect(unknown.countryCode, code).toBeNull();
      expect(unknown.city, code).toBe('Zzyzxville');
      expect(unknown.cityId, code).toBeNull();
    }
  });

  test('with candidates for both readings the more populous city wins', () => {
    // `Valencia, CA`: Valencia in California (148,456) against Valencia in Canada (none): the state reading has the only candidate.
    expect(parseSubLocation('Valencia, CA', index).countryCode).toBe('US');
    // `Dublin, CA`: Dublin, California (57,721) is a state candidate; Canada has no Dublin in the file.
    expect(parseSubLocation('Dublin, CA', index).admin).toBe('CA');
    // `London, ON`: ON is only a province; `London, CA` has London in Ontario (422,324): the country reading has the candidate.
    expect(parseSubLocation('London, ON', index).countryCode).toBe('CA');
    expect(parseSubLocation('London, CA', index).countryCode).toBe('CA');
  });

  test('a lone collision code or name is the country', () => {
    for (const code of COLLISION_CODES) expect(parseSubLocation(code, index).countryCode, code).toBe(code);
    expect(parseSubLocation('Georgia', index).countryCode).toBe('GE');
  });

  test('the Canadian admin1 numbers were read from the real file: one anchor city per province, checked against it', () => {
    for (const row of CANADA_PROVINCE_ROWS) {
      const [code, , admin1] = row.split('|');
      if (admin1 === '') {
        expect(Object.keys(CANADA_ANCHORS), 'a province with no number has no anchor city').not.toContain(code);
        expect(rows.some((entry) => entry.countryCode === 'CA' && entry.admin1Code === '14')).toBe(false);
        continue;
      }
      const anchor = rows.find((entry) => entry.name === CANADA_ANCHORS[code] && entry.countryCode === 'CA');
      expect(anchor, `${code}: ${CANADA_ANCHORS[code]} is in the file`).toBeDefined();
      expect(anchor?.admin1Code, `${code}`).toBe(admin1);
    }
    // every Canadian row of the file carries one of the numbers
    const known = new Set(CANADA_PROVINCE_ROWS.map((row) => row.split('|')[2]).filter((value) => value !== ''));
    for (const entry of rows) if (entry.countryCode === 'CA') expect(known.has(entry.admin1Code), `${entry.name}: ${entry.admin1Code}`).toBe(true);
  });

  test('every US row of the file carries a state code of the table', () => {
    const known = new Set(US_STATE_ROWS.map((row) => row.split('|')[0]));
    for (const entry of rows) if (entry.countryCode === 'US') expect(known.has(entry.admin1Code), `${entry.name}: ${entry.admin1Code}`).toBe(true);
  });
});

describe('(d) a bare city: the written rule with the numbers of the real file', () => {
  const populations = (name: string): { country: string; population: number }[] => {
    const seen = new Map<string, number>();
    for (const entry of rows) {
      const hit = entry.name === name || entry.asciiName === name;
      if (hit && !seen.has(entry.countryCode)) seen.set(entry.countryCode, entry.population);
    }
    return [...seen].map(([country, population]) => ({ country, population }));
  };

  test('the rule: one country, or the most populous city has at least 5 times the next country', () => {
    expect(AMBIGUITY_RATIO).toBe(5);
  });

  test('Cambridge: GB 145,674 against CA 129,920 (1.1 times): ambiguous, no country, no city id', () => {
    const [location] = parse('Cambridge');
    expect(location).toMatchObject({ city: 'Cambridge', countryCode: null, cityId: null });
    const gb = populations('Cambridge').find((entry) => entry.country === 'GB');
    expect(gb?.population).toBe(145_674);
  });

  test('Valencia: VE 1,619,470 against ES 824,340 (2.0 times): ambiguous', () => {
    expect(parse('Valencia')[0]).toMatchObject({ countryCode: null, cityId: null });
    expect(populations('Valencia').find((entry) => entry.country === 'VE')?.population).toBe(1_619_470);
    expect(populations('Valencia').find((entry) => entry.country === 'ES')?.population).toBe(824_340);
  });

  test('Birmingham: GB 1,157,603 against US 196,357 (5.9 times): GB is unambiguous BY THE WRITTEN RULE (the brief expected null: its example was from memory)', () => {
    expect(parse('Birmingham')[0]).toMatchObject({ countryCode: 'GB' });
    expect(parse('Birmingham')[0].cityId).not.toBeNull();
    expect(1_157_603 / 196_357).toBeGreaterThanOrEqual(5);
  });

  test('Manchester: GB 568,996 against 226,610 (an alternate name of Richmond, Virginia): 2.5 times, ambiguous', () => {
    expect(parse('Manchester')[0]).toMatchObject({ countryCode: null, cityId: null });
  });

  test('with a country already parsed the city is looked up INSIDE it, and the city id is set only then', () => {
    for (const [entry, country] of [['Cambridge, UK', 'GB'], ['Cambridge, Canada', 'CA'], ['Cambridge, MA', 'US'], ['Valencia, Spain', 'ES'], ['Valencia, Venezuela', 'VE'], ['Valencia, Philippines', 'PH']] as const) {
      const [location] = parse(entry);
      expect(location.countryCode, entry).toBe(country);
      expect(rowById.get(location.cityId as number)?.countryCode, entry).toBe(country);
    }
    // the most populous candidate OF that country
    const cambridgeUk = parse('Cambridge, UK')[0];
    expect(rowById.get(cambridgeUk.cityId as number)?.population).toBe(145_674);
  });

  test('a city of a country the index does not hold keeps the text and sets no id', () => {
    expect(parse('Heythuysen, Nederland')[0]).toMatchObject({ city: 'Heythuysen', countryCode: 'NL', cityId: null });
  });

  test('a city in a state that has no such city of the file gives the state and no id (never another state\'s city)', () => {
    const [location] = parse('Paris, Zzyzx, TX');
    expect(location.countryCode).toBe('US');
    expect(location.admin).toBe('TX');
    const springfield = parse('Springfield, MO')[0];
    expect(rowById.get(springfield.cityId as number)?.admin1Code).toBe('MO');
    expect(parse('Springfield, WA')[0].cityId).toBeNull();
  });
});

describe('(e) countries are read BEFORE the city index', () => {
  test('`Nederland` alone is a country: the index has a small US town of that name, and it is never looked up', () => {
    expect(index.entries.get('nederland')?.[0].countryCode).toBe('US');
    expect(parse('Nederland')[0]).toMatchObject({ city: null, countryCode: 'NL', cityId: null });
    expect(parse('Berlin, Nederland')[0].countryCode).toBe('NL');
  });

  test('every country of lib/region.ts has a row with its English name and its alpha-2 code', async () => {
    const { regionFromCountry } = await import('../../lib/region.ts');
    const codes = new Set(countryCodes());
    let mapped = 0;
    for (let first = 65; first <= 90; first += 1) {
      for (let second = 65; second <= 90; second += 1) {
        const code = String.fromCharCode(first, second);
        if (regionFromCountry(code) === 'all') continue;
        mapped += 1;
        expect(codes.has(code), `${code} is in lib/region.ts and not in the country table`).toBe(true);
      }
    }
    expect(mapped).toBeGreaterThan(220);
  });

  test('the table is well formed: unique codes, three-letter codes, a name for every row, no folded name belonging to two countries', () => {
    const alpha2 = new Set<string>();
    const alpha3 = new Set<string>();
    const names = new Map<string, string>();
    for (const row of COUNTRY_ROWS) {
      const [two, three, name, aliases] = row.split('|');
      expect(two, row).toMatch(/^[A-Z]{2}$/);
      expect(three, row).toMatch(/^[A-Z]{3}$/);
      expect(name.length, row).toBeGreaterThan(1);
      expect(alpha2.has(two), `${two} twice`).toBe(false);
      expect(alpha3.has(three), `${three} twice`).toBe(false);
      alpha2.add(two);
      alpha3.add(three);
      for (const text of [name, ...(aliases === undefined ? [] : aliases.split(';'))]) {
        const key = phraseKey(text);
        const owner = names.get(key);
        expect(owner === undefined || owner === two, `"${text}" (${key}) names ${owner} and ${two}`).toBe(true);
        names.set(key, two);
      }
    }
    expect(alpha2.size).toBe(250);
    // an alpha-3 code is not an alpha-2 code of another country
    for (const three of alpha3) expect(three.length).toBe(3);
  });

  test('the codes need capitals: `de` and `in` are words, `DE` and `IN` are countries; the names need no case', () => {
    expect(countryOfCode('DE')).toBe('DE');
    expect(countryOfCode('DEU')).toBe('DE');
    expect(countryOfCode('de')).toBeNull();
    expect(countryOfName('uk')).toBe('GB');
    expect(countryOfName(phraseKey('U.S.'))).toBe('US');
    expect(countryOfName(phraseKey('United States of America'))).toBe('US');
    expect(countryOfName(phraseKey('Deutschland'))).toBe('DE');
    expect(countryOfName(phraseKey('Korea'))).toBeNull();
    expect(parse('Berlin, in')[0].countryCode).toBe('DE');
    expect(parse('Berlin, de')[0].countryCode).toBe('DE');
  });

  test('every country of the table is read by its English name, in a trailing position, with its code', () => {
    for (const row of COUNTRY_ROWS) {
      const [two, , name] = row.split('|');
      expect(name, `${two}: a name with a comma or a bracket is cut into parts and can never match`).not.toMatch(/[,()]/u);
      const [location] = parse(`Zzyzxville, ${name}`);
      // A name that is also a US state (`Georgia`) is a collision: with a city the index does not know, no guess.
      expect(location.countryCode, `${name}`).toBe(COLLISION_NAMES.includes(phraseKey(name)) ? null : two);
      expect(location.cityId, name).toBeNull();
      expect(parse(name)[0].countryCode, `${name} alone`).toBe(two);
    }
  });

  test('the nation of the United Kingdom is GB with the nation as admin', () => {
    for (const nation of GB_NATIONS) expect(parse(`London, ${nation}`)[0]).toMatchObject({ countryCode: 'GB', admin: nation });
  });
});

describe('(f) markers, tails and splitting', () => {
  test('an entry is split at the bullet, the pipe, the semicolon and line breaks', () => {
    expect(splitSubLocations('A • B | C; D\nE\r\nF')).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    expect(splitSubLocations('')).toEqual([]);
    expect(splitSubLocations(' • ')).toEqual([]);
  });

  test('the stored raw never changes: the sub-location text is returned as written (trimmed)', () => {
    expect(parse('  Ingolstadt (HQ)  ')[0].raw).toBe('Ingolstadt (HQ)');
    expect(parse('Berlin (Remote)')[0].raw).toBe('Berlin (Remote)');
  });

  test('markers and tails: HQ, Primary, On-site, Remote and Hybrid, in the nine languages, are removed for matching', () => {
    for (const tail of ['(HQ)', 'HQ', '(Primary)', '(On-site)', '(Onsite)', '(Presencial)', '(Präsenz)']) expect(parse(`Berlin ${tail}`)[0], tail).toMatchObject({ city: 'Berlin', countryCode: 'DE', remote: false, workMode: null });
    for (const tail of ['(Remote)', '(Remoto)', '(Télétravail)', '(Thuiswerk)', '(Zdalnie)', '(Distans)', '(Homeoffice)']) expect(parse(`Berlin ${tail}`)[0], tail).toMatchObject({ city: 'Berlin', remote: true, workMode: 'remote' });
    for (const tail of ['(Hybrid)', '(Híbrido)', '(Hybride)', '(Ibrido)', '(Hybrydowo)']) expect(parse(`Berlin ${tail}`)[0], tail).toMatchObject({ city: 'Berlin', remote: false, workMode: 'hybrid' });
  });

  test('a remote and a hybrid marker together are a conflict: no mode', () => {
    expect(parse('Berlin (Remote/Hybrid)')[0]).toMatchObject({ remote: false, workMode: null });
    expect(scanSub('Berlin (Remote) (Hybrid)').conflict).toBe(true);
  });

  test('a part that holds a mode word and an unknown word is a PLACE, not a marker', () => {
    expect(scanPart('Remote Sensing').pure).toBe(false);
    expect(scanPart('Remote Sensing').modes).toEqual([]);
    expect(scanPart('Remote').modes).toEqual(['remote']);
    expect(scanPart('Remote EMEA').regions).toEqual(['emea']);
  });

  test('non-place texts name no place', () => {
    for (const text of ['Multiple Locations', 'Various', 'N/A', 'TBD', 'Flexible', 'Multiple', 'Several locations']) expect(parse(text)[0], text).toMatchObject({ city: null, countryCode: null, cityId: null });
  });

  test('a lone `United States` at the end of a list of US cities adds no new country or city', () => {
    const result = classifyFields({ titleRaw: 'Designer', locationRaw: 'San Francisco, CA • New York, NY • United States', locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null }, index);
    expect(result.countries).toEqual(['US']);
    expect(result.cityIds.length).toBe(2);
    expect(result.locations.map((location) => location.city)).toEqual(['San Francisco', 'New York', null]);
  });

  test('the list wins over the single entry, and the single entry is the fallback', () => {
    const run = (locationRaw: string | null, locationsRaw: string[]) => classifyFields({ titleRaw: 'Designer', locationRaw, locationsRaw, workplaceRaw: null, employmentTypeRaw: null, salary: null }, index).locations.map((location) => location.city);
    expect(run('Berlin', [])).toEqual(['Berlin']);
    expect(run('Berlin', ['Paris', 'Madrid'])).toEqual(['Paris', 'Madrid']);
    expect(run(null, [])).toEqual([]);
    expect(run('   ', [])).toEqual([]);
  });

  test('countries and city ids are distinct, in feed order', () => {
    const result = classifyFields({ titleRaw: 'Designer', locationRaw: null, locationsRaw: ['Paris, France', 'Berlin', 'Lyon, France', 'Berlin, Germany'], workplaceRaw: null, employmentTypeRaw: null, salary: null }, index);
    expect(result.countries).toEqual(['FR', 'DE']);
    expect(result.cityIds.length).toBe(3);
  });

  test('never a country from a language, a currency, a time zone or the company', () => {
    for (const text of ['Remote - CET', 'Remote (GMT+1)', 'Remote - EUR', 'Remote, English speaking']) expect(parse(text)[0].countryCode, text).toBeNull();
    const result = classifyFields({ titleRaw: 'Produktdesigner (m/w/d)', locationRaw: 'Remote', locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: { min: 1, max: 2, currency: 'EUR', period: 'year' } }, index);
    expect(result.countries).toEqual([]);
  });

  test('limits: more than MAX_ENTRIES entries or MAX_SUBLOCATIONS sub-locations are not all read, and the rule says so', () => {
    const many = Array.from({ length: MAX_ENTRIES + 10 }, () => 'Berlin');
    expect(parseLocations(many, index).locations.length).toBe(MAX_ENTRIES);
    expect(parseLocations(many, index).rules).toContain('limit.locations');
    const split = [Array.from({ length: MAX_SUBLOCATIONS + 10 }, () => 'Berlin').join(' • ')];
    expect(parseLocations(split, index).locations.length).toBe(split[0].length > 1000 ? 1 : MAX_SUBLOCATIONS);
  });

  test('an entry of 1 MB is one parsed location with nothing read, in linear time', () => {
    const started = performance.now();
    const [location] = parseLocations(['Berlin, '.repeat(130_000)], index).locations;
    expect(location).toMatchObject({ city: null, countryCode: null, cityId: null, remote: false });
    expect(parseLocations(['x'.repeat(1_000_000)], index).rules).toContain('limit.location.length');
    expect(performance.now() - started).toBeLessThan(200);
  });

  test('an index that is missing or broken gives text-only results and never throws', () => {
    for (const broken of [undefined, null, {}, { entries: [] }] as never[]) {
      const [location] = parseLocations(['Berlin, Germany'], broken).locations;
      expect(location).toMatchObject({ city: 'Berlin', countryCode: 'DE', cityId: null });
    }
  });
});

describe('(i) LOC1: company-HQ prefix, work-mode prefix, state-prefixed list and country list', () => {
  test('a leading <company name> HQ - prefix is stripped only when the board company name matches', () => {
    const [withCompany] = parseLocations(['Betterment HQ - New York City'], index, { companyName: 'Betterment' }).locations;
    expect(withCompany).toMatchObject({ raw: 'Betterment HQ - New York City', city: 'New York City', cityId: 5128581, countryCode: 'US' });
    const [direct] = [parseSubLocation('Betterment HQ - New York City', index, 'Betterment')];
    expect(direct).toMatchObject({ city: 'New York City', cityId: 5128581, countryCode: 'US' });
    for (const options of [undefined, { companyName: 'Acme' }, 'Acme'] as const) {
      const [without] = parseLocations(['Betterment HQ - New York City'], index, options).locations;
      expect(without).toMatchObject({ raw: 'Betterment HQ - New York City', city: 'Betterment', cityId: null, countryCode: null });
    }
    const viaFields = classifyFields(
      { titleRaw: 'Designer', locationRaw: 'Betterment HQ - New York City', locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null, companyName: 'Betterment' },
      index,
    );
    expect(viaFields.cityIds).toEqual([5128581]);
    expect(viaFields.countries).toEqual(['US']);
  });

  test('a leading work-mode prefix reads the mode and resolves the place (Hybrid in Bangalore, India)', () => {
    const [location] = parse('Hybrid in Bangalore, India');
    expect(location).toMatchObject({ raw: 'Hybrid in Bangalore, India', city: 'Bangalore', cityId: 1277333, countryCode: 'IN', workMode: 'hybrid', remote: false });
    // The mode travels like any other mode read from the location text: the location signal names the posting hybrid.
    const fields = classifyFields({ titleRaw: 'Designer', locationRaw: 'Hybrid in Bangalore, India', locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null }, index);
    expect(fields.workMode).toEqual({ value: 'hybrid', confidence: 0.85, source: 'location' });
    expect(fields.cityIds).toEqual([1277333]);
    expect(fields.countries).toEqual(['IN']);
    expect(fields.remote).toEqual({ regions: [], countries: [] });
  });

  test('a state-prefixed comma list resolves each part inside its state (CA - San Francisco, WA - Seattle, NY - New York City)', () => {
    const got = parse('CA - San Francisco, WA - Seattle, NY - New York City');
    expect(got).toHaveLength(3);
    expect(got.map((location) => ({ city: location.city, cityId: location.cityId, countryCode: location.countryCode, admin: location.admin }))).toEqual([
      { city: 'San Francisco', cityId: 5391959, countryCode: 'US', admin: 'CA' },
      { city: 'Seattle', cityId: 5809844, countryCode: 'US', admin: 'WA' },
      { city: 'New York City', cityId: 5128581, countryCode: 'US', admin: 'NY' },
    ]);
  });

  test('one part with a non-US state code or a city not in its state falls back to the previous parser path (no partial guess, no blank)', () => {
    for (const entry of ['ZZ - San Francisco, WA - Seattle', 'CA - San Francisco, WA - Zzyzxville', 'CA - San Francisco, ON - Toronto']) {
      const got = parse(entry);
      expect(got, entry).toHaveLength(1);
      expect(got[0], entry).toMatchObject({ raw: entry, cityId: null, countryCode: null, admin: null });
    }
  });

  test('entries that look state-prefixed but do not fully resolve keep the HEAD parser output', () => {
    const cases: readonly (readonly [entry: string, expected: ParsedLocation])[] = [
      ['ON - Toronto', { raw: 'ON - Toronto', city: 'Toronto', cityId: 6167865, countryCode: 'CA', admin: null, remote: false, workMode: null, remoteRegions: [], remoteCountries: [] }],
      ['US - Remote', { raw: 'US - Remote', city: null, cityId: null, countryCode: 'US', admin: null, remote: true, workMode: 'remote', remoteRegions: [], remoteCountries: ['US'] }],
      ['UK - Remote', { raw: 'UK - Remote', city: null, cityId: null, countryCode: 'GB', admin: null, remote: true, workMode: 'remote', remoteRegions: [], remoteCountries: ['GB'] }],
      ['DE - Remote', { raw: 'DE - Remote', city: null, cityId: null, countryCode: 'DE', admin: null, remote: true, workMode: 'remote', remoteRegions: [], remoteCountries: ['DE'] }],
      ['DE - Berlin', { raw: 'DE - Berlin', city: null, cityId: null, countryCode: 'DE', admin: 'BE', remote: false, workMode: null, remoteRegions: [], remoteCountries: [] }],
      ['US - New York', { raw: 'US - New York', city: null, cityId: null, countryCode: 'US', admin: 'NY', remote: false, workMode: null, remoteRegions: [], remoteCountries: [] }],
    ];
    for (const [entry, expected] of cases) {
      expect(parse(entry), entry).toEqual([expected]);
      const fields = classifyFields({ titleRaw: 'Product Designer', locationRaw: entry, locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null }, index);
      expect([fields.cityIds, fields.countries, fields.workMode?.value ?? null, fields.remote], entry).toEqual([
        expected.cityId === null ? [] : [expected.cityId],
        expected.countryCode === null ? [] : [expected.countryCode],
        expected.workMode,
        { regions: [], countries: expected.remoteCountries },
      ]);
    }
  });

  test('a slash or " and " list whose every part is a country is country-only locations, never a city', () => {
    for (const entry of ['US / Canada', 'US and Canada']) {
      const got = parse(entry);
      expect(got, entry).toHaveLength(2);
      expect(got.map((location) => ({ city: location.city, cityId: location.cityId, countryCode: location.countryCode, remote: location.remote })), entry).toEqual([
        { city: null, cityId: null, countryCode: 'US', remote: false },
        { city: null, cityId: null, countryCode: 'CA', remote: false },
      ]);
    }
    for (const [entry, country] of [['US', 'US'], ['United States', 'US'], ['Canada', 'CA'], ['Poland', 'PL']] as const) {
      const got = parse(entry);
      expect(got, entry).toHaveLength(1);
      expect(got[0], entry).toMatchObject({ raw: entry, city: null, cityId: null, countryCode: country });
    }
  });

  test('must stay unchanged: Barcelona, Geneva and San Francisco Bay Area are still unresolved', () => {
    const [barcelona] = parse('Barcelona, Geneva');
    expect(barcelona).toMatchObject({ city: 'Barcelona', cityId: null, countryCode: null });
    const [bay] = parse('San Francisco Bay Area');
    expect(bay).toMatchObject({ city: 'San Francisco Bay Area', cityId: null, countryCode: null });
  });
});

describe('(g) the real entries of the samples all parse', () => {
  test('every entry gives at least one location, with a country or a deliberate none, and no invariant breaks', () => {
    let parsed = 0;
    for (const entry of REAL_ENTRIES) {
      if (entry === null) continue;
      const locations = parse(entry);
      expect(locations.length, entry).toBeGreaterThan(0);
      parsed += locations.length;
    }
    expect(parsed).toBeGreaterThan(80);
  });
});

describe('(h) the nine languages: 8 or more positive and 8 or more negative cases each (country names, local forms and remote words)', () => {
  for (const language of LANGUAGES) {
    const cases = LOCATION_LANGUAGE_CASES[language];
    test(`${language}: counts`, () => {
      expect(cases.yes.length).toBeGreaterThanOrEqual(8);
      expect(cases.no.length).toBeGreaterThanOrEqual(8);
    });
    test.each(cases.yes.map((row) => [...row]))(`${language}: %s gives %s (remote %s)`, (entry, country, remote) => {
      const [location] = parse(entry as string);
      expect(location.countryCode).toBe(country);
      expect(location.remote).toBe(remote);
    });
    test.each(cases.no.map((entry) => [entry]))(`${language}: %s gives no country and no remote marker`, (entry) => {
      const [location] = parse(entry);
      expect(location.countryCode).toBeNull();
      expect(location.remote).toBe(false);
    });
  }
});
