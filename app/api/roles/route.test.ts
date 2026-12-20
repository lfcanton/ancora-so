import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW, FIXTURE_SOURCE } from '@/lib/data/fixture';
import { GET } from './route';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(FIXTURE_NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

async function get(path: string, headers: Record<string, string> = {}) {
  return GET(
    new Request(`http://localhost${path}`, {
      method: 'GET',
      headers,
    }),
  );
}

describe('GET /api/roles', () => {
  test('returns the view model for a canonical query with private, no-store caching', async () => {
    const response = await get('/api/roles?roles=research&modes=remote');
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await response.json();
    expect(Array.isArray(body.rows)).toBe(true);
    expect(typeof body.total).toBe('number');
    expect(body.rows.length).toBe(body.total);
    expect(typeof body.cutAt).toBe('string');
  });

  test('the bucket header supplies the implicit region default', async () => {
    const all = await get('/api/roles');
    const europe = await get('/api/roles', {
      'x-jb-region-bucket': 'europe',
    });
    const allBody = await all.json();
    const europeBody = await europe.json();
    expect(europeBody.total).not.toBe(allBody.total);
    expect(europeBody.total).toBeLessThan(allBody.total);
  });

  test('filters rows whose expires_at has passed at request time', async () => {
    const baselineResponse = await get('/api/roles');
    const baseline = await baselineResponse.json();
    const baseMs = Date.parse(FIXTURE_NOW);
    const expiryOf = (id: string): number =>
      Date.parse(FIXTURE_SOURCE.receipts.members[id].expires_at);
    const withExpiry = (baseline.rows as Array<{ id: string }>)
      .map((row) => ({ id: row.id, expiresAt: expiryOf(row.id) }))
      .sort((a, b) => a.expiresAt - b.expiresAt);
    const target = withExpiry[0];
    expect(target.expiresAt).toBeGreaterThan(baseMs);

    const uptimeSpy = vi
      .spyOn(process, 'uptime')
      .mockReturnValue((target.expiresAt - baseMs) / 1000 + 1);
    try {
      const laterResponse = await get('/api/roles');
      expect(laterResponse.status).toBe(200);
      expect(laterResponse.headers.get('Cache-Control')).toBe(
        'private, no-store',
      );
      const later = await laterResponse.json();
      const ids = (later.rows as Array<{ id: string }>).map((row) => row.id);
      expect(ids).not.toContain(target.id);
      const nowMs = baseMs + (uptimeSpy.mock.results[0].value as number) * 1000;
      for (const id of ids) {
        expect(expiryOf(id)).toBeGreaterThan(nowMs);
      }
      expect(ids.length).toBeLessThan(baseline.rows.length);
    } finally {
      uptimeSpy.mockRestore();
    }
  });

  test('rejects junk with 400 and no-store', async () => {
    for (const path of [
      '/api/roles?foo=bar',
      '/api/roles?region=Mars',
      '/api/roles?region=',
      '/api/roles?posted=999',
      '/api/roles?salary=yes',
      '/api/roles?q=',
      '/api/roles?roles=nonsense',
      '/api/roles?fields=marketing',
    ]) {
      const response = await get(path);
      expect(response.status, path).toBe(400);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    }
  });
});
