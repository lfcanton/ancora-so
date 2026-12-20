import { beforeEach, describe, expect, test, vi } from 'vitest';
import { allRolesFilters } from '../filters';

const queue = vi.hoisted(() => ({ items: [] as unknown[] }));

vi.mock('../data', () => ({
  getResults: () => queue.items.shift(),
}));

import { loadResults } from './load';

function emptyFacets(total: number) {
  return {
    total,
    fields: [],
    roles: [],
    levels: [],
    modes: [],
    remoteFrom: [],
    countries: [],
    cities: [],
    industries: [],
    types: [],
    sources: [],
    regions: [],
    posted: [],
    salary: 0,
  };
}

function okView(now: string, earliest: string | null, generation = 3) {
  return {
    status: 'ok',
    data: {
      generation,
      cut_at: now,
      rows: [],
      facets: emptyFacets(0),
      earliest_expires_at: earliest,
    },
  };
}

const state = {
  scope: { fields: [] as string[], roles: [] as string[] },
  filters: allRolesFilters(),
  q: '',
  explicitRegion: false,
  resolvedRegion: 'all' as const,
};

beforeEach(() => {
  queue.items = [];
});

describe('loadResults status edges', () => {
  test('marks needsRefresh when now >= earliestExpiresAt from the response', () => {
    const now = '2026-12-20T12:00:00.000Z';
    queue.items = [okView(now, now), okView(now, null)];
    const view = loadResults(state, { now });
    expect(view.status).toBe('empty');
    expect(view.earliestExpiresAt).toBe(now);
    expect(view.needsRefresh).toBe(true);
    expect(view.revisions).toEqual({
      snapshotRevision: '3',
      taxonomyRevision: expect.any(String),
    });

    queue.items = [okView(now, '2026-12-20T12:00:00.001Z'), okView(now, null)];
    expect(loadResults(state, { now }).needsRefresh).toBe(false);
  });

  test('maps non-ok read results to unavailable', () => {
    queue.items = [
      {
        status: 'unavailable',
        reason: 'missing_asset',
        last_checked_at: null,
        verified_at: null,
        expires_at: null,
        checked_age_minutes: null,
      },
    ];
    const view = loadResults(state, { now: '2026-12-20T12:00:00.000Z' });
    expect(view.status).toBe('unavailable');
    expect(view.rows).toEqual([]);
    expect(view.total).toBe(0);
  });
});
