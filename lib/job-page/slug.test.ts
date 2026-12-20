import { describe, expect, test } from 'vitest';
import { THREE_FIELD_TAXONOMY } from '@/tests/fixtures/taxonomy';
import {
  allRolesHrefForField,
  canonicalJobPath,
  canonicalJobRedirect,
  parseJobIdSlug,
  searchQueryString,
  slugifyJobTitle,
} from './slug';

describe('job route slug helpers', () => {
  test('parseJobIdSlug takes the leading token as id and the rest as slug', () => {
    expect(parseJobIdSlug('p1-senior-product-designer')).toEqual({
      id: 'p1',
      slug: 'senior-product-designer',
    });
    expect(parseJobIdSlug('p22-senior-product-designer-onboarding')).toEqual({
      id: 'p22',
      slug: 'senior-product-designer-onboarding',
    });
  });

  test('malformed paths are rejected', () => {
    for (const value of [
      'p1',
      'p1-',
      '-slug',
      'p1--slug',
      'p1-Senior-Product',
      'p 1-slug',
      'p1-slug_extra',
    ]) {
      expect(parseJobIdSlug(value), value).toBeNull();
    }
  });

  test('slugifyJobTitle matches fixture hrefs and strips accents', () => {
    expect(slugifyJobTitle('Senior Product Designer')).toBe(
      'senior-product-designer',
    );
    expect(slugifyJobTitle('Diseñador/a de Producto Senior')).toBe(
      'disenador-a-de-producto-senior',
    );
    expect(slugifyJobTitle('UX Designer (m/w/d)')).toBe(
      'ux-designer-m-w-d',
    );
  });

  test('canonicalJobPath and redirect keep the query', () => {
    expect(canonicalJobPath('p1', 'Senior Product Designer')).toBe(
      '/jobs/p1-senior-product-designer',
    );
    expect(
      searchQueryString({ levels: 'Senior', roles: ['product', 'uxui'] }),
    ).toBe('?levels=Senior&roles=product&roles=uxui');
    expect(searchQueryString({})).toBe('');
    expect(
      canonicalJobRedirect('p1', 'Senior Product Designer', {
        levels: 'Senior',
        region: 'Europe',
      }),
    ).toBe('/jobs/p1-senior-product-designer?levels=Senior&region=Europe');
  });

  test('allRolesHrefForField comes from the route codec: / in R1, field path with multiple live fields', () => {
    expect(allRolesHrefForField('design')).toBe('/');
    expect(allRolesHrefForField('design', THREE_FIELD_TAXONOMY)).toBe(
      '/design-jobs',
    );
    expect(allRolesHrefForField('marketing', THREE_FIELD_TAXONOMY)).toBe(
      '/marketing-jobs',
    );
  });
});
