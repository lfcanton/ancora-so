import { describe, expect, test } from 'vitest';
import {
  allRolesFilters,
  resolveRoute,
  type Region,
  type ResolvedRoute,
} from '../filters';
import { TAXONOMY, liveFields, rolesOfField } from '../taxonomy';
import { FIXTURE_NOW, FIXTURE_SOURCE } from '../data/fixture';
import { getResults, type TimeInput } from '../data';
import { createRolesState } from './controller';
import {
  DELAYED_AFTER_MS,
  ageMinutesAt,
  checkedFallbackLabel,
  expiryNeedsRefresh,
  loadResults,
  pendingNumbers,
} from './load';

const fieldKey = liveFields(TAXONOMY)[0].key;
const roleKey = rolesOfField(fieldKey, TAXONOMY)[0].key;
const HOUR_MS = 60 * 60 * 1000;

function routeFrom(
  url: string,
  regionFromLocation: Region | null = 'Europe',
): ResolvedRoute {
  const parsed = new URL(url, 'https://example.test');
  return resolveRoute({
    pathname: parsed.pathname,
    params: parsed.searchParams,
    regionFromLocation,
  });
}

function stateFrom(url: string, regionFromLocation: Region | null = 'Europe') {
  return createRolesState(routeFrom(url, regionFromLocation), {
    regionFromLocation,
  });
}

function expectedPrimary(
  state: ReturnType<typeof stateFrom>,
  now: TimeInput,
  region?: Region,
): number {
  const result = getResults(
    {
      scope: state.scope,
      filters: {
        ...state.filters,
        roles: [...state.scope.roles],
        ...(region ? { region } : {}),
      },
      q: state.q,
    },
    { now },
  );
  if (result.status !== 'ok') throw new Error(`expected ok, got ${result.status}`);
  return result.data.facets.total;
}

function expectedAllRoles(
  state: ReturnType<typeof stateFrom>,
  now: TimeInput,
): number {
  const result = getResults(
    {
      scope: { fields: [...state.scope.fields], roles: [] },
      filters: allRolesFilters(),
      q: '',
    },
    { now },
  );
  if (result.status !== 'ok') throw new Error(`expected ok, got ${result.status}`);
  return result.data.facets.total;
}

describe('loadResults', () => {
  test('maps rows for the UI, carries distinct-card facets and totals, and fills allRolesTotal', () => {
    const state = stateFrom('/');
    const view = loadResults(state, { now: FIXTURE_NOW });
    expect(view.status).toBe('ready');
    expect(view.rows.length).toBeGreaterThan(0);
    expect(view.total).toBe(expectedPrimary(state, FIXTURE_NOW));
    expect(view.total).toBe(view.rows.length);
    expect(view.facets.total).toBe(view.total);
    expect(view.allRolesTotal).toBe(expectedAllRoles(state, FIXTURE_NOW));
    expect(view.earliestExpiresAt).not.toBeNull();
    expect(view.revisions).toEqual({
      snapshotRevision: '1',
      taxonomyRevision: TAXONOMY.revision,
    });
    expect(view.delayed).toBe(false);
    expect(view.needsRefresh).toBe(false);

    const raw = getResults(
      { scope: state.scope, filters: { ...state.filters, roles: [] }, q: '' },
      { now: FIXTURE_NOW },
    );
    if (raw.status !== 'ok') throw new Error('expected ok fixture');
    const rawRow = raw.data.rows[0];
    const uiRow = view.rows[0];
    expect(uiRow).toEqual({
      id: rawRow.id,
      title: rawRow.title,
      company: rawRow.company,
      logo: rawRow.logo,
      locations: rawRow.locations.map((location) => location.city),
      workMode: rawRow.work_mode,
      remoteFrom: rawRow.remote_from,
      remoteCountries: rawRow.remote_countries,
      placeCountries: rawRow.place_countries,
      level: rawRow.level,
      salary: rawRow.salary_text,
      postedAt: rawRow.posted_at,
      firstSeenAt: rawRow.first_seen_at,
      checkedAgeMinutes: rawRow.checked_age_minutes,
      verifiedAt: rawRow.verified_at,
      href: rawRow.href,
    });
    expect(view.cutAt).toBe(FIXTURE_SOURCE.manifest.cut_at);
    expect(view.serverNow).toBe(FIXTURE_NOW);
    for (const row of raw.data.rows) {
      expect(view.checkedAgeMinutes[row.id]).toBe(row.checked_age_minutes);
    }
  });

  test('a narrowed scope and filters change total but allRolesTotal clears filters, narrowing and text', () => {
    const narrowed = stateFrom(`/?roles=${roleKey}&levels=Senior&q=senior`);
    const view = loadResults(narrowed, { now: FIXTURE_NOW });
    expect(view.status).not.toBe('error');
    expect(view.total).toBe(expectedPrimary(narrowed, FIXTURE_NOW));
    expect(view.allRolesTotal).toBe(expectedAllRoles(narrowed, FIXTURE_NOW));
    expect(view.allRolesTotal).toBeGreaterThanOrEqual(view.total);

    const filtered = stateFrom('/?levels=Senior&q=senior');
    const filterView = loadResults(filtered, { now: FIXTURE_NOW });
    expect(filterView.total).toBe(expectedPrimary(filtered, FIXTURE_NOW));
    expect(filterView.allRolesTotal).toBe(expectedAllRoles(filtered, FIXTURE_NOW));
    expect(filterView.allRolesTotal).toBeGreaterThanOrEqual(filterView.total);
  });

  test('returns empty when the query matches nothing and error for an invalid clock', () => {
    const emptyState = stateFrom('/?q=zzzz-no-match');
    const empty = loadResults(emptyState, { now: FIXTURE_NOW });
    expect(empty.status).toBe('empty');
    expect(empty.rows).toEqual([]);
    expect(empty.total).toBe(0);
    expect(empty.allRolesTotal).toBe(expectedAllRoles(emptyState, FIXTURE_NOW));

    const error = loadResults(stateFrom('/'), { now: 'not-a-time' as TimeInput });
    expect(error.status).toBe('error');
    expect(error.rows).toEqual([]);
    expect(error.total).toBe(0);
    expect(error.allRolesTotal).toBe(0);
    expect(error.needsRefresh).toBe(false);
  });

  test('delayed is true only when the snapshot is older than 6 h at now', () => {
    const state = stateFrom('/');
    const nowMs = Date.parse(FIXTURE_NOW);
    const atBoundary = structuredClone(FIXTURE_SOURCE);
    atBoundary.manifest.cut_at = new Date(nowMs - DELAYED_AFTER_MS).toISOString();
    const boundaryView = loadResults(state, {
      now: FIXTURE_NOW,
      source: atBoundary,
    });
    expect(boundaryView.delayed).toBe(false);

    const older = structuredClone(FIXTURE_SOURCE);
    older.manifest.cut_at = new Date(
      nowMs - DELAYED_AFTER_MS - 60 * 1000,
    ).toISOString();
    const olderView = loadResults(state, { now: FIXTURE_NOW, source: older });
    expect(olderView.status).toBe('ready');
    expect(olderView.delayed).toBe(true);

    const stillFreshSnapshot = structuredClone(FIXTURE_SOURCE);
    stillFreshSnapshot.manifest.cut_at = new Date(
      nowMs - DELAYED_AFTER_MS + 60 * 1000,
    ).toISOString();
    const freshView = loadResults(state, {
      now: FIXTURE_NOW,
      source: stillFreshSnapshot,
    });
    expect(freshView.delayed).toBe(false);
    expect(
      loadResults(state, {
        now: new Date(nowMs + 7 * HOUR_MS).toISOString(),
      }).delayed,
    ).toBe(true);
  });

  test('expiry marks needsRefresh when now reaches earliestExpiresAt', () => {
    const state = stateFrom('/');
    const view = loadResults(state, { now: FIXTURE_NOW });
    expect(view.earliestExpiresAt).not.toBeNull();
    const earliest = view.earliestExpiresAt as string;
    const earliestMs = Date.parse(earliest);
    expect(view.needsRefresh).toBe(false);
    expect(
      expiryNeedsRefresh(earliest, new Date(earliestMs - 1).toISOString()),
    ).toBe(false);
    expect(expiryNeedsRefresh(earliest, earliest)).toBe(true);
    expect(expiryNeedsRefresh(earliest, new Date(earliestMs).toISOString())).toBe(
      true,
    );
    expect(expiryNeedsRefresh(earliest, new Date(earliestMs + 1).toISOString())).toBe(
      true,
    );
    expect(expiryNeedsRefresh(null, FIXTURE_NOW)).toBe(false);
    expect(expiryNeedsRefresh(earliest, 'not-a-time')).toBe(false);
  });

  test('regionBucket supplies the location-derived effective region but an explicit region wins', () => {
    const implicit = stateFrom('/', 'all');
    expect(implicit.explicitRegion).toBe(false);
    const bucketed = loadResults(implicit, {
      now: FIXTURE_NOW,
      regionBucket: 'europe',
    });
    expect(bucketed.total).toBe(expectedPrimary(implicit, FIXTURE_NOW, 'Europe'));
    const bucketedRegionName = loadResults(implicit, {
      now: FIXTURE_NOW,
      regionBucket: 'North America',
    });
    expect(bucketedRegionName.total).toBe(
      expectedPrimary(implicit, FIXTURE_NOW, 'North America'),
    );

    const explicit = stateFrom('/?region=North+America', 'Europe');
    expect(explicit.explicitRegion).toBe(true);
    const kept = loadResults(explicit, {
      now: FIXTURE_NOW,
      regionBucket: 'europe',
    });
    expect(kept.total).toBe(
      expectedPrimary(explicit, FIXTURE_NOW, 'North America'),
    );
  });
});

describe('client freshness helpers', () => {
  test('ageMinutesAt recomputes minutes from verified_at against a client clock', () => {
    expect(ageMinutesAt('2026-12-20T10:00:00.000Z', FIXTURE_NOW)).toBe(120);
    expect(
      ageMinutesAt('2026-12-20T10:00:00.000Z', '2026-12-20T10:10:00.000Z'),
    ).toBe(10);
    expect(ageMinutesAt('not-a-time', FIXTURE_NOW)).toBeNull();
    expect(ageMinutesAt('2026-12-20T10:00:00.000Z', 'nope')).toBeNull();
  });

  test('W11-2 ageMinutesAt is 0 up to +5:00 and null beyond (+5:01, +6 min, +1 day)', () => {
    const nowMs = Date.parse(FIXTURE_NOW);
    const at = (seconds: number) =>
      new Date(nowMs + seconds * 1000).toISOString();
    expect(ageMinutesAt(at(4 * 60 + 59), nowMs)).toBe(0);
    expect(ageMinutesAt(at(5 * 60), nowMs)).toBe(0);
    expect(ageMinutesAt(at(5 * 60 + 1), nowMs)).toBeNull();
    expect(ageMinutesAt(at(6 * 60), nowMs)).toBeNull();
    expect(ageMinutesAt(at(24 * 60 * 60), nowMs)).toBeNull();
  });

  test('checkedFallbackLabel is an absolute UTC label labelled UTC with no relative wording', () => {
    const label = checkedFallbackLabel('2026-12-20T10:42:00.000Z');
    expect(label).toBe('Dec 20, 10:42 UTC');
    expect(label.toLowerCase()).not.toContain('ago');
    expect(checkedFallbackLabel('bad')).toBe('');
  });
});

describe('pendingNumbers', () => {
  test('blanks every count and total while keeping rows, status, focus data and revisions', () => {
    const view = loadResults(stateFrom('/'), { now: FIXTURE_NOW });
    expect(pendingNumbers(view, false)).toBe(view);
    expect(pendingNumbers(null, true)).toBeNull();

    const blank = pendingNumbers(view, true);
    expect(blank.total).toBeNull();
    expect(blank.allRolesTotal).toBeNull();
    expect(blank.facets.total).toBeNull();
    expect(blank.facets.salary).toBeNull();
    const groups = [
      'fields',
      'roles',
      'levels',
      'modes',
      'remoteFrom',
      'countries',
      'cities',
      'industries',
      'types',
      'sources',
      'regions',
      'posted',
    ] as const;
    for (const group of groups) {
      for (const option of blank.facets[group]) {
        expect(option.count).toBeNull();
      }
    }
    expect(blank.status).toBe(view.status);
    expect(blank.rows).toBe(view.rows);
    expect(blank.checkedAgeMinutes).toBe(view.checkedAgeMinutes);
    expect(blank.cutAt).toBe(view.cutAt);
    expect(blank.serverNow).toBe(view.serverNow);
    expect(blank.earliestExpiresAt).toBe(view.earliestExpiresAt);
    expect(blank.revisions).toBe(view.revisions);
    expect(blank.delayed).toBe(view.delayed);
    expect(blank.needsRefresh).toBe(view.needsRefresh);
  });
});
