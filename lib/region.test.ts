import { describe, expect, test } from 'vitest';
import {
  THREE_FIELD_TAXONOMY,
  withFieldStatuses,
} from '../tests/fixtures/taxonomy';
import {
  REGION_BUCKETS,
  bucketSlug,
  decideRegionRewrite,
  publicPathKind,
  regionFromBucketSlug,
  regionFromCountry,
} from './region';

describe('regionFromCountry', () => {
  test.each([
    ['DE', 'Europe'],
    ['fr', 'Europe'],
    ['  gb  ', 'Europe'],
    ['US', 'North America'],
    ['ca', 'North America'],
    ['GL', 'North America'],
    ['BR', 'Latin America'],
    ['mx', 'Latin America'],
    ['AR', 'Latin America'],
    ['JP', 'Asia-Pacific'],
    ['in', 'Asia-Pacific'],
    ['AU', 'Asia-Pacific'],
    ['NG', 'Middle East & Africa'],
    ['za', 'Middle East & Africa'],
    ['AE', 'Middle East & Africa'],
  ] as const)('%s -> %s', (code, expected) => {
    expect(regionFromCountry(code)).toBe(expected);
  });

  test('missing, empty, invalid and three-letter codes are all', () => {
    expect(regionFromCountry(null)).toBe('all');
    expect(regionFromCountry(undefined)).toBe('all');
    expect(regionFromCountry('')).toBe('all');
    expect(regionFromCountry('   ')).toBe('all');
    expect(regionFromCountry('XX')).toBe('all');
    expect(regionFromCountry('USA')).toBe('all');
    expect(regionFromCountry('DEU')).toBe('all');
    expect(regionFromCountry('D1')).toBe('all');
    expect(regionFromCountry('A')).toBe('all');
    expect(regionFromCountry('DE ')).toBe('Europe');
  });

  test('documented assumption countries are stable', () => {
    expect(regionFromCountry('RU')).toBe('Europe');
    expect(regionFromCountry('TR')).toBe('Middle East & Africa');
    expect(regionFromCountry('CY')).toBe('Europe');
    expect(regionFromCountry('IL')).toBe('Middle East & Africa');
    expect(regionFromCountry('EG')).toBe('Middle East & Africa');
    expect(regionFromCountry('MX')).toBe('Latin America');
    expect(regionFromCountry('AM')).toBe('Middle East & Africa');
    expect(regionFromCountry('AZ')).toBe('Middle East & Africa');
    expect(regionFromCountry('GE')).toBe('Middle East & Africa');
    expect(regionFromCountry('KZ')).toBe('Asia-Pacific');
    expect(regionFromCountry('IR')).toBe('Middle East & Africa');
    expect(regionFromCountry('AQ')).toBe('all');
  });
});

describe('bucket slugs', () => {
  test('every bucket round-trips through its slug', () => {
    expect(REGION_BUCKETS).toEqual([
      'Europe',
      'North America',
      'Latin America',
      'Asia-Pacific',
      'Middle East & Africa',
      'all',
    ]);
    for (const region of REGION_BUCKETS) {
      expect(regionFromBucketSlug(bucketSlug(region))).toBe(region);
    }
    expect(bucketSlug('Europe')).toBe('europe');
    expect(bucketSlug('North America')).toBe('north-america');
    expect(bucketSlug('Latin America')).toBe('latin-america');
    expect(bucketSlug('Asia-Pacific')).toBe('asia-pacific');
    expect(bucketSlug('Middle East & Africa')).toBe('middle-east-africa');
    expect(bucketSlug('all')).toBe('all');
  });

  test('unknown slugs are undefined', () => {
    expect(regionFromBucketSlug('')).toBeUndefined();
    expect(regionFromBucketSlug('Mars')).toBeUndefined();
    expect(regionFromBucketSlug('EUROPE')).toBeUndefined();
    expect(regionFromBucketSlug('europe/extra')).toBeUndefined();
  });
});

describe('decideRegionRewrite', () => {
  test('/ without a region rewrites by country and keeps the query', () => {
    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: new URLSearchParams(),
        country: 'DE',
      }),
    ).toEqual({ rewriteTo: '/r/europe' });

    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: new URLSearchParams('role=research&mode=remote'),
        country: 'DE',
      }),
    ).toEqual({ rewriteTo: '/r/europe?role=research&mode=remote' });

    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: '?role=research&mode=remote',
        country: 'DE',
      }),
    ).toEqual({ rewriteTo: '/r/europe?role=research&mode=remote' });
  });

  test('/ maps US to north-america and a missing header to all', () => {
    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: '',
        country: 'US',
      }),
    ).toEqual({ rewriteTo: '/r/north-america' });

    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: '',
        country: null,
      }),
    ).toEqual({ rewriteTo: '/r/all' });

    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: new URLSearchParams(),
      }),
    ).toEqual({ rewriteTo: '/r/all' });

    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: '',
        country: 'XX',
      }),
    ).toEqual({ rewriteTo: '/r/all' });
  });

  test('a valid region parameter is not rewritten', () => {
    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: new URLSearchParams('region=Europe'),
        country: 'US',
      }),
    ).toEqual({ pass: true });

    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: new URLSearchParams('role=research&region=all'),
        country: 'US',
      }),
    ).toEqual({ pass: true });

    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: new URLSearchParams('region=Mars&region=Europe'),
        country: 'US',
      }),
    ).toEqual({ pass: true });
  });

  test('empty or invalid region counts as absent', () => {
    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: new URLSearchParams('region='),
        country: 'DE',
      }),
    ).toEqual({ rewriteTo: '/r/europe?region=' });

    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: new URLSearchParams('region=Mars'),
        country: 'DE',
      }),
    ).toEqual({ rewriteTo: '/r/europe?region=Mars' });

    expect(
      decideRegionRewrite({
        pathname: '/',
        searchParams: new URLSearchParams('region=Mars&role=research'),
        country: 'DE',
      }),
    ).toEqual({ rewriteTo: '/r/europe?region=Mars&role=research' });
  });

  test('other paths and internal /r paths pass', () => {
    expect(
      decideRegionRewrite({
        pathname: '/companies',
        searchParams: new URLSearchParams(),
        country: 'DE',
      }),
    ).toEqual({ pass: true });

    expect(
      decideRegionRewrite({
        pathname: '/jobs/1-role',
        searchParams: new URLSearchParams(),
        country: 'DE',
      }),
    ).toEqual({ pass: true });

    expect(
      decideRegionRewrite({
        pathname: '/r/europe',
        searchParams: new URLSearchParams(),
        country: 'DE',
      }),
    ).toEqual({ pass: true });

    expect(
      decideRegionRewrite({
        pathname: '/r/europe/extra',
        searchParams: new URLSearchParams(),
        country: 'DE',
      }),
    ).toEqual({ pass: true });
  });
});

describe('publicPathKind', () => {
  test('root and field paths are recognised; later and withdrawn keys are still taxonomy fields', () => {
    expect(publicPathKind('/')).toBe('root');
    expect(publicPathKind('/design-jobs')).toBe('field');
    expect(publicPathKind('/marketing-jobs')).toBe('other');
    expect(
      publicPathKind('/marketing-jobs', THREE_FIELD_TAXONOMY),
    ).toBe('field');
    expect(
      publicPathKind(
        '/marketing-jobs',
        withFieldStatuses(THREE_FIELD_TAXONOMY, { marketing: 'later' }),
      ),
    ).toBe('field');
    expect(publicPathKind('/nope-jobs')).toBe('other');
    expect(publicPathKind('/design')).toBe('other');
    expect(publicPathKind('/companies')).toBe('other');
    expect(publicPathKind('/design-jobs/extra')).toBe('other');
  });
});
