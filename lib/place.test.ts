import { describe, expect, test } from 'vitest';
import {
  countryDisplayName,
  orderPlaceCities,
  placeText,
  remoteFromLabel,
  REMOTE_NOT_STATED,
} from './place';

describe('placeText (C1 amendment ca, decision 1)', () => {
  test('remote-only with one stated country reads "Remote · Germany"', () => {
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: null,
        remoteCountries: ['DE'],
      }),
    ).toBe('Remote · Germany');
  });

  test('remote-only with countries lists ISO country names up to three', () => {
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: null,
        remoteCountries: ['DE', 'FR'],
      }),
    ).toBe('Remote · Germany, France');
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: null,
        remoteCountries: ['DE', 'ES', 'FR'],
      }),
    ).toBe('Remote · Germany, Spain, France');
  });

  test('remote-only with four countries shows three then "+1"', () => {
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: null,
        remoteCountries: ['DE', 'ES', 'FR', 'NL'],
      }),
    ).toBe('Remote · Germany, Spain, France +1');
  });

  test('countries win over remote_from', () => {
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: 'Europe',
        remoteCountries: ['DE', 'FR'],
      }),
    ).toBe('Remote · Germany, France');
  });

  test('region only uses the remote_from label ("Europe", "Anywhere" -> "Worldwide")', () => {
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: 'Europe',
        remoteCountries: [],
      }),
    ).toBe('Remote · Europe');
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: 'Anywhere',
        remoteCountries: [],
      }),
    ).toBe('Remote · Worldwide');
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: 'Spain',
        remoteCountries: [],
      }),
    ).toBe('Remote · Spain');
  });

  test('remote-only with neither countries nor remote_from reads the exact "Remote · Not stated"', () => {
    expect(REMOTE_NOT_STATED).toBe('Remote · Not stated');
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: null,
        remoteCountries: [],
      }),
    ).toBe('Remote · Not stated');
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: 'Not stated',
        remoteCountries: [],
      }),
    ).toBe('Remote · Not stated');
  });

  test('cities win for any work mode, also when remote', () => {
    expect(
      placeText({
        cities: ['Berlin'],
        workMode: 'remote',
        remoteFrom: 'Europe',
        remoteCountries: ['DE', 'FR'],
      }),
    ).toBe('Berlin');
    expect(
      placeText({
        cities: ['Oslo', 'Stockholm', 'Copenhagen', 'Helsinki'],
        workMode: 'remote',
        remoteFrom: 'Europe',
      }),
    ).toBe('Oslo, Stockholm, Copenhagen +1');
    expect(
      placeText(
        {
          cities: ['Rotterdam', 'Amsterdam', 'Utrecht'],
          workMode: 'hybrid',
        },
        { maxCities: 2, matchedCity: 'Amsterdam' },
      ),
    ).toBe('Amsterdam, Rotterdam +1');
  });

  test('a non-remote posting with no city has no place text', () => {
    expect(
      placeText({ cities: [], workMode: 'onsite', remoteFrom: null }),
    ).toBeNull();
    expect(placeText({ cities: [], workMode: null })).toBeNull();
  });

  test('country-only roles (no city, not remote) read the country names with no prefix (LOC2)', () => {
    expect(
      placeText({
        cities: [],
        workMode: null,
        placeCountries: ['PL'],
      }),
    ).toBe('Poland');
    expect(
      placeText({
        cities: [],
        workMode: 'hybrid',
        placeCountries: ['US', 'CA'],
      }),
    ).toBe('United States, Canada');
    expect(
      placeText({
        cities: [],
        workMode: 'onsite',
        placeCountries: ['DE', 'ES', 'FR', 'NL'],
      }),
    ).toBe('Germany, Spain, France +1');
  });

  test('country-only with an empty list has no place text', () => {
    expect(placeText({ cities: [], workMode: null, placeCountries: [] })).toBeNull();
    expect(placeText({ cities: [], workMode: 'onsite' })).toBeNull();
    expect(placeText({ cities: [], workMode: 'hybrid', placeCountries: null })).toBeNull();
  });

  test('cities win over placeCountries, and remote keeps the W14 rules over placeCountries', () => {
    expect(
      placeText({
        cities: ['Berlin'],
        workMode: null,
        placeCountries: ['PL'],
      }),
    ).toBe('Berlin');
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: 'Europe',
        remoteCountries: [],
        placeCountries: ['PL'],
      }),
    ).toBe('Remote · Europe');
    expect(
      placeText({
        cities: [],
        workMode: 'remote',
        remoteFrom: null,
        remoteCountries: ['DE', 'FR'],
        placeCountries: ['PL'],
      }),
    ).toBe('Remote · Germany, France');
  });

  test('placeCountries trims, uppercases, drops duplicates and invalid codes', () => {
    expect(
      placeText({
        cities: [],
        workMode: null,
        placeCountries: ['pl', ' PL ', 'ZZ?', 'ca'],
      }),
    ).toBe('Poland, Canada');
  });

  test('country names follow ISO English names and unknown codes stay the code', () => {
    expect(countryDisplayName('DE')).toBe('Germany');
    expect(countryDisplayName('FR')).toBe('France');
    expect(countryDisplayName('NL')).toBe('Netherlands');
    expect(countryDisplayName('ZZ')).toBe('ZZ');
  });

  test('remoteFromLabel keeps a stated country and maps Anywhere to Worldwide', () => {
    expect(remoteFromLabel('Europe')).toBe('Europe');
    expect(remoteFromLabel('anywhere')).toBe('Worldwide');
    expect(remoteFromLabel('Worldwide')).toBe('Worldwide');
    expect(remoteFromLabel('Netherlands')).toBe('Netherlands');
    expect(remoteFromLabel('Not stated')).toBeNull();
    expect(remoteFromLabel('   ')).toBeNull();
    expect(remoteFromLabel(null)).toBeNull();
  });

  test('orderPlaceCities trims blanks and puts the matched city first', () => {
    expect(orderPlaceCities([' Rotterdam ', ' ', 'Amsterdam'])).toEqual([
      'Rotterdam',
      'Amsterdam',
    ]);
    expect(
      orderPlaceCities(['Rotterdam', 'Amsterdam', 'Utrecht'], 'amsterdam'),
    ).toEqual(['Amsterdam', 'Rotterdam', 'Utrecht']);
    expect(orderPlaceCities(null)).toEqual([]);
  });
});
