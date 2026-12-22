import { describe, expect, test } from 'vitest';
import { PRODUCT_NAME, PRODUCT_ORIGIN } from './brand';
import {
  CONTACT_EMAIL,
  CONTROLLER_DETAILS,
  CONTROLLER_DETAILS_MISSING_LINE,
  DATA_IS_SAMPLE,
  DEFAULT_SITE_ORIGIN,
  SITE_NAME,
  SITE_ORIGIN,
  absoluteUrl,
} from './site';

describe('lib/site', () => {
  test('constants: ancora, contact email and the production origin from lib/brand', () => {
    expect(SITE_NAME).toBe(PRODUCT_NAME);
    expect(SITE_NAME).toBe('ancora');
    expect(CONTACT_EMAIL).toBe('hello@ancora.so');
    expect(DEFAULT_SITE_ORIGIN).toBe(PRODUCT_ORIGIN);
    expect(DEFAULT_SITE_ORIGIN).toBe('https://ancora.so');
    expect(SITE_ORIGIN).toBe('https://ancora.so');
    expect(DATA_IS_SAMPLE).toBe(true);
    expect(CONTROLLER_DETAILS).toEqual({
      legalName: 'Luis Fernando Cantón Balcázar',
      postalAddress: null,
    });
    expect(CONTROLLER_DETAILS_MISSING_LINE).toBe(
      'Operator details: added before launch.',
    );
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
