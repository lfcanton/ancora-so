import { describe, expect, test } from 'vitest';
import { getResults } from '@/lib/data';
import { FIXTURE_NOW, FIXTURE_SOURCE } from '@/lib/data/fixture';
import type { SnapshotSource } from '@/lib/data/source';
import { canonicalJobPath, slugifyJobTitle } from '@/lib/job-page/slug';
import { absoluteUrl } from '@/lib/site';
import sitemap, { buildSitemap, dynamic } from './sitemap';

const STATIC_URLS = [
  'https://ancora.so/',
  'https://ancora.so/companies',
  'https://ancora.so/about',
];

function openRowsAt(now: string) {
  const result = getResults({}, { now });
  if (result.status !== 'ok') throw new Error(`Expected ok, got ${result.status}`);
  return result.data.rows;
}

describe('sitemap', () => {
  test('is force-dynamic and lists the static pages plus every open fixture job', () => {
    expect(dynamic).toBe('force-dynamic');
    const entries = buildSitemap({ now: FIXTURE_NOW });
    expect(entries.slice(0, 3).map((entry) => entry.url)).toEqual(STATIC_URLS);
    for (const entry of entries.slice(0, 3)) {
      expect(entry).not.toHaveProperty('lastModified');
    }

    const rows = openRowsAt(FIXTURE_NOW);
    const jobEntries = entries.slice(3);
    expect(jobEntries).toHaveLength(rows.length);
    expect(jobEntries.map((entry) => entry.url)).toEqual(
      rows.map((row) => absoluteUrl(canonicalJobPath(row.id, row.title))),
    );
    expect(new Set(jobEntries.map((entry) => entry.url)).size).toBe(
      jobEntries.length,
    );
  });

  test('default export uses the request clock and returns the same open set shape', () => {
    const entries = sitemap();
    expect(entries.slice(0, 3).map((entry) => entry.url)).toEqual(STATIC_URLS);
    expect(entries.every((entry) => entry.url.startsWith('https://ancora.so/'))).toBe(
      true,
    );
  });

  test('never includes expired, unavailable, closed or unknown ids, and has no parameters', () => {
    const entries = buildSitemap({ now: FIXTURE_NOW });
    const urls = entries.map((entry) => entry.url);
    const joined = urls.join('\n');
    // p18 expired at the fixture clock, p98 is unavailable, p99 is closed.
    for (const id of ['p18', 'p98', 'p99', 'p-unknown']) {
      expect(joined).not.toMatch(new RegExp(`/jobs/${id}(?:-|$)`));
    }
    expect(joined).not.toContain('?');
    for (const url of urls) {
      expect(url).toMatch(/^https:\/\/ancora\.so\/(?:$|companies$|about$|jobs\/[^/?#]+$)/);
    }
    expect(urls).toContain(
      absoluteUrl(canonicalJobPath('p1', 'Senior Product Designer')),
    );
  });

  test('canonical slugs come from the job title and one entry per posting id (no duplicates)', () => {
    const rows = openRowsAt(FIXTURE_NOW);
    const entries = buildSitemap({ now: FIXTURE_NOW }).slice(3);
    for (const entry of entries) {
      const path = entry.url.replace('https://ancora.so', '');
      const row = rows.find((candidate) =>
        path === canonicalJobPath(candidate.id, candidate.title),
      );
      expect(row, entry.url).toBeDefined();
      expect(path).toContain(`-${slugifyJobTitle(row!.title)}`);
    }

    // Duplicate rows in a source still yield one entry per posting id.
    const duplicated: SnapshotSource = {
      ...FIXTURE_SOURCE,
      results: {
        ...FIXTURE_SOURCE.results,
        rows: [...FIXTURE_SOURCE.results.rows, FIXTURE_SOURCE.results.rows[0]],
      },
    };
    const urls = buildSitemap({ now: FIXTURE_NOW, source: duplicated }).map(
      (entry) => entry.url,
    );
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toHaveLength(3 + rows.length);
  });

  test('a job that expires between two requests disappears at the next request', () => {
    const rows = openRowsAt(FIXTURE_NOW);
    const earliest = [...rows].sort(
      (a, b) => Date.parse(a.expires_at) - Date.parse(b.expires_at),
    )[0];
    expect(earliest).toBeDefined();
    const url = absoluteUrl(canonicalJobPath(earliest.id, earliest.title));
    const before = buildSitemap({ now: FIXTURE_NOW }).map((entry) => entry.url);
    expect(before).toContain(url);
    const after = buildSitemap({
      now: new Date(Date.parse(earliest.expires_at) + 1).toISOString(),
    }).map((entry) => entry.url);
    expect(after).not.toContain(url);
    // Other jobs stay listed at that next request.
    expect(after.length).toBeGreaterThan(3);
  });

  test('lastModified is the member verified_at when real and omitted otherwise', () => {
    const rows = openRowsAt(FIXTURE_NOW);
    const entries = buildSitemap({ now: FIXTURE_NOW });
    for (const [index, row] of rows.entries()) {
      const entry = entries[index + 3];
      expect(entry.url).toBe(
        absoluteUrl(canonicalJobPath(row.id, row.title)),
      );
      expect(entry.lastModified).toBeInstanceOf(Date);
      expect((entry.lastModified as Date).toISOString()).toBe(row.verified_at);
    }

    const target = rows[0];
    const boardId = FIXTURE_SOURCE.results.receipts_index.members[target.id];
    const member = FIXTURE_SOURCE.receipts.members[target.id];
    const withVerifiedAt = (verifiedAt: string): SnapshotSource => ({
      ...FIXTURE_SOURCE,
      receipts: {
        ...FIXTURE_SOURCE.receipts,
        members: {
          ...FIXTURE_SOURCE.receipts.members,
          [target.id]: {
            ...(member ?? FIXTURE_SOURCE.receipts.boards[boardId]),
            verified_at: verifiedAt,
          },
        },
      },
    });
    const targetUrl = absoluteUrl(
      canonicalJobPath(target.id, target.title),
    );
    // A verified_at far in the future is invalid freshness (W11-2): the row
    // is excluded entirely, not listed without lastModified.
    const future = buildSitemap({
      now: FIXTURE_NOW,
      source: withVerifiedAt('2099-01-01T00:00:00.000Z'),
    }).find((candidate) => candidate.url === targetUrl);
    expect(future).toBeUndefined();
    for (const bad of ['not-a-date', '']) {
      const entry = buildSitemap({
        now: FIXTURE_NOW,
        source: withVerifiedAt(bad),
      }).find((candidate) => candidate.url === targetUrl);
      expect(entry, bad).toBeDefined();
      expect(entry, bad).not.toHaveProperty('lastModified');
    }
  });

  const OFFSETS = [
    { label: '+4:59', seconds: 4 * 60 + 59, fresh: true },
    { label: '+5:00', seconds: 5 * 60, fresh: true },
    { label: '+5:01', seconds: 5 * 60 + 1, fresh: false },
    { label: '+6 min', seconds: 6 * 60, fresh: false },
    { label: '+1 day', seconds: 24 * 60 * 60, fresh: false },
  ] as const;

  test.each(OFFSETS)(
    'W11-2 sitemap $label: a future verified_at at +5:00 or less lists the job, beyond excludes it',
    ({ seconds, fresh }) => {
      const rows = openRowsAt(FIXTURE_NOW);
      const target = rows.find((row) => row.id === 'p5');
      expect(target).toBeDefined();
      if (!target) return;
      const targetUrl = absoluteUrl(canonicalJobPath(target.id, target.title));
      const nowMs = Date.parse(FIXTURE_NOW);
      const verifiedAt = new Date(nowMs + seconds * 1000).toISOString();
      const source: SnapshotSource = {
        ...FIXTURE_SOURCE,
        receipts: {
          ...FIXTURE_SOURCE.receipts,
          members: {
            ...FIXTURE_SOURCE.receipts.members,
            p5: {
              verified_at: verifiedAt,
              expires_at: new Date(
                Date.parse(verifiedAt) + 8 * 60 * 60 * 1000,
              ).toISOString(),
            },
          },
        },
      };
      const entries = buildSitemap({ now: FIXTURE_NOW, source }).map(
        (entry) => entry.url,
      );
      if (fresh) {
        expect(entries).toContain(targetUrl);
      } else {
        expect(entries).not.toContain(targetUrl);
        expect(entries).toHaveLength(3 + rows.length - 1);
      }
    },
  );

  test('a data error fails closed to the static pages only', () => {
    for (const entries of [
      buildSitemap({ now: 'not-a-date' }),
      buildSitemap({
        now: FIXTURE_NOW,
        source: {
          ...FIXTURE_SOURCE,
          manifest: { ...FIXTURE_SOURCE.manifest, taxonomy_revision: 'broken' },
        },
      }),
    ]) {
      expect(entries.map((entry) => entry.url)).toEqual(STATIC_URLS);
    }
  });
});
