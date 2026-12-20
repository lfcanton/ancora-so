import { describe, expect, test } from 'vitest';
import { slugifyFixtureTitle } from '../data/fixture';
import { THREE_FIELD_TAXONOMY } from '@/tests/fixtures/taxonomy';
import {
  FALLBACK_JOB_SLUG,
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
      'p1-slug_extra',
      'p 1-slug',
    ]) {
      expect(parseJobIdSlug(value), value).toBeNull();
    }
  });

  test('mixed-case slugs are accepted so the page can 308 to the canonical slug (W4a-2)', () => {
    expect(parseJobIdSlug('p1-Senior-Product-Designer')).toEqual({
      id: 'p1',
      slug: 'Senior-Product-Designer',
    });
    expect(
      canonicalJobRedirect('p1', 'Senior Product Designer'),
    ).toBe('/jobs/p1-senior-product-designer');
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

  test('a title with no Latin letters or digits falls back to the stable job slug (W4a-1)', () => {
    for (const title of ['Дизайнер продукта', 'デザイナー', '设计师', '!!!']) {
      expect(slugifyJobTitle(title), title).toBe(FALLBACK_JOB_SLUG);
      expect(slugifyFixtureTitle(title), title).toBe(FALLBACK_JOB_SLUG);
    }
    expect(slugifyJobTitle('')).toBe('job');
    expect(canonicalJobPath('p1', 'Дизайнер продукта')).toBe('/jobs/p1-job');
    expect(parseJobIdSlug('p1-job')).toEqual({ id: 'p1', slug: 'job' });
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
