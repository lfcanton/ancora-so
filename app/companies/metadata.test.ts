import { describe, expect, test } from 'vitest';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import { loadCompaniesView } from './load';
import { companiesMetadata } from './metadata';

describe('Companies page metadata and loader', () => {
  test('metadata is indexable with title, description and a relative canonical', () => {
    const metadata = companiesMetadata();
    expect(metadata.title).toBe('Companies we check · Job Board');
    expect(metadata.description).toBe(
      'Every company we follow, where its roles come from and when we last read them.',
    );
    expect(metadata.alternates).toEqual({ canonical: '/companies' });
    expect(metadata.robots).toEqual({ index: true, follow: true });
  });

  test('loader returns the worldwide coverage view; an invalid now fails closed to unavailable', () => {
    const view = loadCompaniesView({ now: FIXTURE_NOW });
    expect(view.status).toBe('ready');
    expect(view.companies).toHaveLength(20);
    expect(view.serverNow).toBe(FIXTURE_NOW);
    expect(view.companies.every((company) => !('boards' in company))).toBe(true);

    const unavailable = loadCompaniesView({ now: 'not-a-date' });
    expect(unavailable).toEqual({
      status: 'unavailable',
      companies: [],
      serverNow: '',
    });
  });
});
