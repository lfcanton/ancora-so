import { describe, expect, test } from 'vitest';
import {
  CONTACT_EMAIL,
  CONTROLLER_DETAILS,
  CONTROLLER_DETAILS_MISSING_LINE,
  DATA_IS_SAMPLE,
  DEFAULT_SITE_ORIGIN,
  SITE_NAME,
  SITE_ORIGIN,
  absoluteUrl,
  resolveSiteOrigin,
} from './site';

describe('lib/site', () => {
  test('constants: ancora, contact email and the https default origin', () => {
    expect(SITE_NAME).toBe('ancora');
    expect(CONTACT_EMAIL).toBe('hello@ancora.so');
    expect(DEFAULT_SITE_ORIGIN).toBe('https://ancora.so');
    expect(SITE_ORIGIN).toBe('https://ancora.so');
    expect(DATA_IS_SAMPLE).toBe(true);
    expect(CONTROLLER_DETAILS).toBeNull();
    expect(CONTROLLER_DETAILS_MISSING_LINE).toBe(
      'Operator details: added before launch.',
    );
  });

  test('origin override accepts a valid https origin and normalises a trailing slash', () => {
    expect(resolveSiteOrigin(undefined)).toBe('https://ancora.so');
    expect(resolveSiteOrigin('')).toBe('https://ancora.so');
    expect(resolveSiteOrigin('   ')).toBe('https://ancora.so');
    expect(resolveSiteOrigin('https://staging.ancora.so')).toBe(
      'https://staging.ancora.so',
    );
    expect(resolveSiteOrigin('https://staging.ancora.so/')).toBe(
      'https://staging.ancora.so',
    );
    expect(resolveSiteOrigin(' https://staging.ancora.so/ ')).toBe(
      'https://staging.ancora.so',
    );
    expect(resolveSiteOrigin('https://ancora.so:443/')).toBe(
      'https://ancora.so',
    );
    expect(resolveSiteOrigin('https://preview.example.com:8443')).toBe(
      'https://preview.example.com:8443',
    );
  });

  test('origin override rejects http, a path, credentials, query/hash and junk', () => {
    for (const raw of [
      'http://ancora.so',
      'http://ancora.so/',
      'https://ancora.so/about',
      'https://ancora.so/about/',
      'https://ancora.so//',
      'https://user:pass@ancora.so',
      'https://ancora.so?x=1',
      'https://ancora.so#top',
      'ftp://ancora.so',
      'javascript:alert(1)',
      'ancora.so',
      'not a url',
      'https://',
    ]) {
      expect(resolveSiteOrigin(raw), raw).toBe('https://ancora.so');
    }
  });

  test('absoluteUrl joins the origin with a path and keeps a leading slash single', () => {
    expect(absoluteUrl('/')).toBe('https://ancora.so/');
    expect(absoluteUrl('/about')).toBe('https://ancora.so/about');
    expect(absoluteUrl('about')).toBe('https://ancora.so/about');
    expect(absoluteUrl('/jobs/p1-senior-product-designer')).toBe(
      'https://ancora.so/jobs/p1-senior-product-designer',
    );
  });
});
