import { describe, expect, test } from 'vitest';
import { resolveRolesPage } from './routeState';

describe('resolveRolesPage', () => {
  test('the J-B shared link shorthand resolves to the same filters with no region override', () => {
    const params = Object.fromEntries(
      new URLSearchParams('role=research&mode=remote&remote_from=eu'),
    );
    const resolved = resolveRolesPage({
      searchParams: params,
      pathname: '/',
      regionBucket: 'europe',
    });
    expect(resolved.route.scope.roles).toEqual(['research']);
    expect(resolved.route.filters.modes).toEqual(['remote']);
    expect(resolved.route.filters.remoteFrom).toEqual(['Europe']);
    expect(resolved.route.hasExplicitRegion).toBe(false);
    expect(resolved.regionFromLocation).toBe('Europe');
    expect(resolved.state.resolvedRegion).toBe('Europe');
    expect(resolved.state.explicitRegion).toBe(false);
  });

  test('canonical keys win over legacy aliases and an explicit region wins over the bucket', () => {
    const params = Object.fromEntries(
      new URLSearchParams(
        'roles=product&modes=hybrid&remoteFrom=Anywhere&role=research&region=North+America',
      ),
    );
    const resolved = resolveRolesPage({
      searchParams: params,
      pathname: '/',
      regionBucket: 'europe',
    });
    expect(resolved.route.scope.roles).toEqual(['product']);
    expect(resolved.route.filters.modes).toEqual(['hybrid']);
    expect(resolved.route.filters.remoteFrom).toEqual(['Anywhere']);
    expect(resolved.route.filters.region).toBe('North America');
    expect(resolved.route.hasExplicitRegion).toBe(true);
    expect(resolved.state.explicitRegion).toBe(true);
  });
});
