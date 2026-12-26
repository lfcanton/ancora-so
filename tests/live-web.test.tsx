import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW, FIXTURE_SOURCE } from '@/lib/data/fixture';
import { getJob, getResults } from '@/lib/data';
import { SnapshotReader } from '@/lib/data/snapshot/reader';
import {
  InMemoryBlobPort,
  InMemoryPointerPort,
  createControlledClock,
} from '@/lib/data/snapshot/testing/fakes';
import {
  installTestSnapshotReader,
  resetTestSnapshotSeams,
} from '@/lib/data/snapshot/testing/registry';
import { openRequestSnapshot } from '@/lib/data/snapshot/request';
import { canonicalJobPath } from '@/lib/job-page';
import {
  FAKE_LIVE_ORIGIN,
  buildFixtureLivePublication,
  loadPublicationIntoBlobs,
  type FixtureLivePublication,
} from './__tests__/liveSnapshot';
import RolesPage from '@/app/(roles)/RolesPage';
import { rolesMetadataForRequest } from '@/app/(roles)/metadata';
import {
  ROLES_DELAYED_EMPTY_TITLE,
  ROLES_ERROR_TITLE,
} from '@/app/(roles)/RolesPageClient';
import { GET as rolesGet } from '@/app/api/roles/route';
import JobPage from '@/app/jobs/[idslug]/page';
import { jobMetadataForRequest } from '@/app/jobs/[idslug]/metadata';
import CompaniesPage, { generateMetadata as companiesGenerateMetadata } from '@/app/companies/page';
import RootPage, { generateMetadata as rootGenerateMetadata } from '../app/page';
import BucketPage from '../app/r/[bucket]/page';
import sitemap from '@/app/sitemap';
import { loadCompaniesView } from '@/app/companies/load';
import {
  GET as outGet,
} from '@/app/out/[id]/route';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  notFound: vi.fn((): never => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  permanentRedirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
}));

const PUBLICATION = buildFixtureLivePublication();
const CORE_URL = PUBLICATION.pointer.core.url;
const PACK_URLS = PUBLICATION.plan.core.value.details.packs.map((ref) => ref.url);
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface LiveSetup {
  publication: FixtureLivePublication;
  pointer: InMemoryPointerPort;
  blobs: InMemoryBlobPort;
  clock: ReturnType<typeof createControlledClock>;
  reader: SnapshotReader;
}

function installLive(
  options: {
    publication?: FixtureLivePublication;
    clockIso?: string;
    keepLastGoodOnRedisFailure?: boolean;
    blobMutator?: (blobs: InMemoryBlobPort) => void;
    pointerMutator?: (pointer: InMemoryPointerPort) => void;
  } = {},
): LiveSetup {
  const publication = options.publication ?? PUBLICATION;
  const pointer = new InMemoryPointerPort(publication.pointerJson);
  const blobs = loadPublicationIntoBlobs(publication);
  options.blobMutator?.(blobs);
  options.pointerMutator?.(pointer);
  const clock = createControlledClock(options.clockIso ?? FIXTURE_NOW);
  const reader = new SnapshotReader({
    pointer,
    blobs,
    now: clock.now,
    allowedOrigin: FAKE_LIVE_ORIGIN,
    keepLastGoodOnRedisFailure: options.keepLastGoodOnRedisFailure,
  });
  installTestSnapshotReader(reader);
  return { publication, pointer, blobs, clock, reader };
}

function fixtureReceipt(id: string): { verified_at: string; expires_at: string } {
  const boardId = FIXTURE_SOURCE.results.receipts_index.members[id];
  return (
    FIXTURE_SOURCE.receipts.members[id] ??
    FIXTURE_SOURCE.receipts.boards[boardId]
  );
}

function rolesListHeading(html: string): string {
  const headings = [
    ...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g),
  ].map((match) => match[1].replace(/<[^>]+>/g, ''));
  return headings.find((heading) => heading.startsWith('Roles')) ?? '';
}

function jobSlug(id: string): string {
  const row = FIXTURE_SOURCE.results.rows.find((item) => item.id === id);
  if (!row) throw new Error(`no fixture row ${id}`);
  return canonicalJobPath(id, row.title).slice('/jobs/'.length);
}

async function renderRoles(now: string): Promise<string> {
  const element = await RolesPage({
    searchParams: {},
    pathname: '/',
    regionBucket: null,
    now,
  });
  return renderToStaticMarkup(element).replace(/&#x27;/g, "'");
}

async function renderJob(id: string): Promise<string> {
  const element = await JobPage({
    params: Promise.resolve({ idslug: jobSlug(id) }),
    searchParams: Promise.resolve({}),
  });
  return renderToStaticMarkup(element);
}

describe('row W10a: live source through the whole web matrix', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXTURE_NOW));
    vi.stubEnv('SNAPSHOT_SOURCE', 'live');
  });

  afterEach(() => {
    resetTestSnapshotSeams();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test('AC-RD-13 live publication (same fixture data through the real packer) matches the fixture source on roles, job, companies and /out', async () => {
    const live = installLive();

    // Contract: results and facets from the published core equal the fixture source's.
    const opened = await openRequestSnapshot();
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const fixtureResults = getResults(
      {},
      { now: FIXTURE_NOW, source: FIXTURE_SOURCE },
    );
    const liveResults = getResults(
      {},
      { now: FIXTURE_NOW, source: opened.source },
    );
    expect(fixtureResults.status).toBe('ok');
    expect(liveResults.status).toBe('ok');
    if (fixtureResults.status === 'ok' && liveResults.status === 'ok') {
      expect(liveResults.data.rows).toEqual(fixtureResults.data.rows);
      expect(liveResults.data.facets).toEqual(fixtureResults.data.facets);
      expect(liveResults.data.generation).toBe(fixtureResults.data.generation);
    }
    expect(live.blobs.fetches.map((call) => call.url)).toEqual([CORE_URL]);

    // Roles page SSR and JSON loader both read the published core.
    const rolesHtml = await renderRoles(FIXTURE_NOW);
    expect(rolesHtml).toContain('Senior Product Designer');
    expect(rolesHtml).not.toContain(ROLES_ERROR_TITLE);
    expect(rolesHtml).not.toContain(ROLES_DELAYED_EMPTY_TITLE);
    const rolesResponse = await rolesGet(
      new Request('http://localhost/api/roles', { method: 'GET' }),
    );
    expect(rolesResponse.status).toBe(200);
    const liveApi = await rolesResponse.json();
    const fixtureApi = getResults(
      {},
      { now: FIXTURE_NOW, source: FIXTURE_SOURCE },
    );
    if (fixtureApi.status !== 'ok') throw new Error('fixture not ok');
    expect(liveApi.rows.map((row: { id: string }) => row.id)).toEqual(
      fixtureApi.data.rows.map((row) => row.id),
    );
    expect(liveApi.facets).toEqual(fixtureApi.data.facets);
    expect(liveApi.status).toBe('ready');
    const rolesMeta = await rolesMetadataForRequest({
      searchParams: {},
      pathname: '/',
      regionBucket: null,
    });
    expect(rolesMeta.robots).toBeUndefined();

    // Job page: same open member and facts as the fixture path.
    const jobHtml = await renderJob('p1');
    expect(jobHtml).toContain('Senior Product Designer');
    expect(jobHtml).toContain('Lumen Health');
    expect(jobHtml).toContain('/out/p1?loc=0');
    expect(jobHtml).not.toContain('careers.lumenhealth.example');
    expect(jobHtml).not.toContain('data-job-state="unavailable"');
    const jobMeta = await jobMetadataForRequest({
      idslug: jobSlug('p1'),
    });
    expect(jobMeta.robots).toEqual({ index: true, follow: true });
    expect(await opened.ensureDetails(['p1'])).toBe(true);
    const liveJob = getJob('p1', {
      now: FIXTURE_NOW,
      source: opened.source,
    });
    const fixtureJob = getJob('p1', {
      now: FIXTURE_NOW,
      source: FIXTURE_SOURCE,
    });
    expect(liveJob).toEqual(fixtureJob);
    expect(liveJob.status).toBe('ok');

    // Companies page: same coverage view and rows as the fixture source.
    const companiesEl = await CompaniesPage({
      searchParams: Promise.resolve({}),
    });
    const companiesHtml = renderToStaticMarkup(companiesEl);
    const companyName = FIXTURE_SOURCE.companies.companies[0]?.name;
    expect(companyName).toBeDefined();
    expect(companiesHtml).toContain(companyName as string);
    expect(companiesHtml).not.toContain('data-companies-state="unavailable"');
    expect(
      loadCompaniesView({ now: FIXTURE_NOW, source: opened.source }),
    ).toEqual(
      loadCompaniesView({ now: FIXTURE_NOW, source: FIXTURE_SOURCE }),
    );

    // /out resolves the detail blob's apply_url from the pinned pack.
    const outResponse = await outGet(
      new Request('http://localhost/out/p1?loc=0', {
        headers: { 'user-agent': BROWSER_UA },
      }),
      { params: Promise.resolve({ id: 'p1' }) },
    );
    expect(outResponse.status).toBe(302);
    expect(outResponse.headers.get('location')).toBe(
      FIXTURE_SOURCE.details.p1.apply_url,
    );
    expect(outResponse.headers.get('cache-control')).toBe('no-store');

    // Sitemap default export reads the same pinned publication in live mode.
    const siteEntries = await sitemap();
    expect(
      siteEntries.some((entry) => entry.url.includes('/jobs/p1-senior-product-designer')),
    ).toBe(true);
    expect(siteEntries.some((entry) => entry.url.includes('/jobs/p18-'))).toBe(false);

    // Lazy details: roles fetched the core only; the job and click-out each
    // used the pack, memoised by hash (never fetched twice).
    expect(live.blobs.fetches.filter((call) => call.url === CORE_URL)).toHaveLength(1);
    for (const packUrl of PACK_URLS) {
      expect(live.blobs.fetches.filter((call) => call.url === packUrl)).toHaveLength(1);
    }
  });

  test('W10a-1 the default route components (/ and /r/[bucket]) render live rows, never the error state', async () => {
    installLive();
    const rootMeta = await rootGenerateMetadata({
      searchParams: Promise.resolve({}),
    });
    expect(rootMeta.robots).toBeUndefined();
    const rootHtml = renderToStaticMarkup(
      await RootPage({ searchParams: Promise.resolve({}) }),
    );
    expect(rootHtml).toContain('Senior Product Designer');
    expect(rootHtml).toContain('data-row-link');
    expect(rootHtml).not.toContain(ROLES_ERROR_TITLE);
    expect(rootHtml).not.toContain(ROLES_DELAYED_EMPTY_TITLE);
    expect(rootHtml).not.toContain('Data delayed');

    const bucketHtml = renderToStaticMarkup(
      await BucketPage({
        params: Promise.resolve({ bucket: 'europe' }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(bucketHtml).toContain('data-row-link');
    expect(bucketHtml).toContain('Senior Product Designer');
    expect(bucketHtml).not.toContain(ROLES_ERROR_TITLE);
  });

  test('AC-RD-5 metrics: repeated requests fetch nothing new; countFetch once per Blob fetch; a throwing metric never fails a request', async () => {
    const live = installLive();
    live.pointer.failCountFetch = new Error('metric store down');

    const roles1 = await rolesGet(new Request('http://localhost/api/roles'));
    const roles2 = await rolesGet(new Request('http://localhost/api/roles'));
    expect(roles1.status).toBe(200);
    expect(roles2.status).toBe(200);
    expect(live.blobs.fetches).toHaveLength(1);
    expect(live.pointer.countFetchCalls).toEqual([FIXTURE_NOW.slice(0, 10)]);

    const jobHtml = await renderJob('p1');
    expect(jobHtml).toContain('Senior Product Designer');
    expect(live.blobs.fetches).toHaveLength(2);
    expect(live.pointer.countFetchCalls).toHaveLength(2);

    // Same pack for the click-out: memoised, no third Blob fetch or count.
    const out = await outGet(
      new Request('http://localhost/out/p1?loc=0', {
        headers: { 'user-agent': BROWSER_UA },
      }),
      { params: Promise.resolve({ id: 'p1' }) },
    );
    expect(out.status).toBe(302);
    expect(live.blobs.fetches).toHaveLength(2);
    expect(live.pointer.countFetchCalls).toHaveLength(2);
  });

  test('AC-RD-9/J165 a core that cannot load with a pointer read renders the delayed state with no list and no zero count, noindex; /out 503', async () => {
    const live = installLive({
      blobMutator: (blobs) => {
        blobs.files.delete(CORE_URL);
      },
    });
    const html = await renderRoles(FIXTURE_NOW);
    expect(html).toContain(ROLES_DELAYED_EMPTY_TITLE);
    expect(html).toContain('Data delayed, last update');
    expect(html).not.toContain(ROLES_ERROR_TITLE);
    expect(html).not.toContain('data-row-link');
    expect(html).not.toContain('No roles match');
    expect(html).not.toContain('Widest filter to drop');
    const listHeading = /<h2[^>]*>(.*?)<\/h2>/.exec(html)?.[1] ?? '';
    expect(listHeading.replace(/<[^>]+>/g, '')).not.toMatch(/\d/);
    const meta = await rolesMetadataForRequest({
      searchParams: {},
      pathname: '/',
      regionBucket: null,
    });
    expect(meta.robots).toEqual({ index: false });
    const api = await rolesGet(new Request('http://localhost/api/roles'));
    const body = await api.json();
    expect(body.status).toBe('unavailable');
    expect(body.delayed).toBe(true);
    expect(body.cutAt).toBe(FIXTURE_SOURCE.manifest.cut_at);
    expect(body.rows).toEqual([]);
    expect(body.total).toBe(0);

    // The job page closed the error to the unavailable state with no Apply.
    const jobHtml = await renderJob('p1');
    expect(jobHtml).toContain('data-job-state="unavailable"');
    expect(jobHtml).not.toContain('/out/p1');
    expect(jobHtml).not.toContain('Last checked');
    const jobMeta = await jobMetadataForRequest({ idslug: jobSlug('p1') });
    expect(jobMeta.robots).toEqual({ index: false });

    // Companies fails closed with no stale numbers and noindex; /out answers 503.
    const companiesEl = await CompaniesPage({
      searchParams: Promise.resolve({}),
    });
    const companiesHtml = renderToStaticMarkup(companiesEl);
    expect(companiesHtml).toContain('data-companies-state="unavailable"');
    const companiesMeta = await companiesGenerateMetadata();
    expect(companiesMeta.robots).toEqual({ index: false });
    const out = await outGet(
      new Request('http://localhost/out/p1?loc=0', {
        headers: { 'user-agent': BROWSER_UA },
      }),
      { params: Promise.resolve({ id: 'p1' }) },
    );
    expect(out.status).toBe(503);
    expect(out.headers.get('location')).toBeNull();
    expect(out.headers.get('cache-control')).toBe('no-store');
    expect(out.headers.get('x-robots-tag')).toBe('noindex');
    expect(await out.text()).toBe('Service Unavailable');
    expect(
      live.blobs.fetches.filter((call) => call.url === CORE_URL).length,
    ).toBeGreaterThanOrEqual(1);
  });

  test('J165 when no pointer was ever read Roles shows the generic unavailable state without Data delayed', async () => {
    const live = installLive({
      pointerMutator: (pointer) => pointer.setPointer(null),
    });
    const html = await renderRoles(FIXTURE_NOW);
    expect(html).toContain(ROLES_ERROR_TITLE);
    expect(html).not.toContain(ROLES_DELAYED_EMPTY_TITLE);
    expect(html).not.toContain('Data delayed');
    expect(html).not.toContain('data-row-link');
    const listHeading = /<h2[^>]*>(.*?)<\/h2>/.exec(html)?.[1] ?? '';
    expect(listHeading.replace(/<[^>]+>/g, '')).not.toMatch(/\d/);
    const meta = await rolesMetadataForRequest({
      searchParams: {},
      pathname: '/',
      regionBucket: null,
    });
    expect(meta.robots).toEqual({ index: false });
    expect(
      live.blobs.fetches.filter((call) => call.url === CORE_URL),
    ).toHaveLength(0);
  });

  test('AC-RD-7/9 a missing core whose pointer cut_at is over 6 h old renders the delayed state with no list and no zero count', async () => {
    const lateNow = new Date(
      Date.parse(FIXTURE_NOW) + 7 * 60 * 60 * 1000,
    ).toISOString();
    vi.setSystemTime(new Date(lateNow));
    const live = installLive({
      blobMutator: (blobs) => {
        blobs.files.delete(CORE_URL);
      },
    });
    const html = await renderRoles(lateNow);
    expect(html).toContain(ROLES_DELAYED_EMPTY_TITLE);
    expect(html).toContain('Data delayed, last update');
    expect(html).not.toContain(ROLES_ERROR_TITLE);
    expect(html).not.toContain('data-row-link');
    expect(html).not.toContain('No roles match');
    expect(html).not.toContain('Widest filter to drop');
    const listHeading = /<h2[^>]*>(.*?)<\/h2>/.exec(html)?.[1] ?? '';
    expect(listHeading.replace(/<[^>]+>/g, '')).not.toMatch(/\d/);
    const meta = await rolesMetadataForRequest({
      searchParams: {},
      pathname: '/',
      regionBucket: null,
    });
    expect(meta.robots).toEqual({ index: false });
    expect(
      live.blobs.fetches.filter((call) => call.url === CORE_URL).length,
    ).toBeGreaterThanOrEqual(1);
  });

  test('AC-RD-7 a loadable core older than 6 h shows the Data delayed banner and keeps live rows', async () => {
    const oldCut = new Date(
      Date.parse(FIXTURE_NOW) - 7 * 60 * 60 * 1000,
    ).toISOString();
    const oldPublication = buildFixtureLivePublication({ cutAt: oldCut });
    installLive({ publication: oldPublication });
    const html = await renderRoles(FIXTURE_NOW);
    expect(html).toContain('data-roles-delayed');
    expect(html).toContain('Data delayed, last update');
    expect(html).toContain('data-row-link');
    const meta = await rolesMetadataForRequest({
      searchParams: {},
      pathname: '/',
      regionBucket: null,
    });
    expect(meta.robots).toBeUndefined();
  });

  test('AC-RD-7/AC-RD-11 pointer older than 6 h with a loadable core: banner, list still shown, expiry still applied', async () => {
    const oldCut = new Date(
      Date.parse(FIXTURE_NOW) - 7 * 60 * 60 * 1000,
    ).toISOString();
    const laterNow = new Date(
      Date.parse(FIXTURE_NOW) + 60 * 60 * 1000,
    ).toISOString();
    const oldPublication = buildFixtureLivePublication({ cutAt: oldCut });
    const live = installLive({ publication: oldPublication, clockIso: laterNow });
    vi.setSystemTime(new Date(laterNow));

    const opened = await openRequestSnapshot();
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const before = getResults(
      {},
      { now: FIXTURE_NOW, source: opened.source },
    );
    const expected = getResults(
      {},
      { now: laterNow, source: opened.source },
    );
    expect(before.status).toBe('ok');
    expect(expected.status).toBe('ok');
    if (before.status !== 'ok' || expected.status !== 'ok') return;
    const beforeIds = before.data.rows.map((row) => row.id);
    const expectedIds = expected.data.rows.map((row) => row.id);
    expect(expectedIds.length).toBeGreaterThan(0);
    expect(expectedIds.length).toBeLessThan(beforeIds.length);
    const droppedIds = beforeIds.filter((id) => !expectedIds.includes(id));
    expect(droppedIds.length).toBeGreaterThan(0);
    expect(droppedIds).toContain('p5');

    const html = await renderRoles(laterNow);
    expect(html).toContain('data-roles-delayed');
    expect(html).toContain('Data delayed, last update');
    expect(html).toContain('data-row-link');
    for (const id of droppedIds) {
      const row = FIXTURE_SOURCE.results.rows.find((item) => item.id === id);
      expect(row, id).toBeDefined();
      expect(html, id).not.toContain(`href="${row!.href}"`);
    }
    for (const id of expectedIds) {
      const row = FIXTURE_SOURCE.results.rows.find((item) => item.id === id);
      expect(row, id).toBeDefined();
      expect(html, id).toContain(`href="${row!.href}"`);
    }
    expect(rolesListHeading(html)).toMatch(
      new RegExp(`^Roles\\s*${expectedIds.length}$`),
    );
    expect(
      live.blobs.fetches.filter(
        (call) => call.url === oldPublication.pointer.core.url,
      ),
    ).toHaveLength(1);
    const meta = await rolesMetadataForRequest({
      searchParams: {},
      pathname: '/',
      regionBucket: null,
    });
    expect(meta.robots).toBeUndefined();
  });

  test('AC-RD-7/AC-RD-9 expired-everything core: delayed empty state that says why, no list, no zero count, noindex', async () => {
    const laterNow = new Date(
      Date.parse(FIXTURE_NOW) + 24 * 60 * 60 * 1000,
    ).toISOString();
    const live = installLive({ clockIso: laterNow });
    vi.setSystemTime(new Date(laterNow));

    const opened = await openRequestSnapshot();
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      const results = getResults(
        {},
        { now: laterNow, source: opened.source },
      );
      expect(results.status).toBe('ok');
      if (results.status === 'ok') expect(results.data.rows).toEqual([]);
    }

    const html = await renderRoles(laterNow);
    expect(html).toContain(ROLES_DELAYED_EMPTY_TITLE);
    expect(html).toContain('Data delayed, last update');
    expect(html).not.toContain(ROLES_ERROR_TITLE);
    expect(html).not.toContain('No roles match');
    expect(html).not.toContain('Widest filter to drop');
    expect(html).not.toContain('data-row-link');
    expect(html).not.toMatch(/0 roles/i);
    expect(rolesListHeading(html)).toBe('Roles');
    expect(rolesListHeading(html)).not.toMatch(/\d/);

    const api = await rolesGet(new Request('http://localhost/api/roles'));
    expect(api.status).toBe(200);
    const body = await api.json();
    expect(body.status).toBe('empty');
    expect(body.delayed).toBe(true);
    expect(body.rows).toEqual([]);

    const meta = await rolesMetadataForRequest({
      searchParams: {},
      pathname: '/',
      regionBucket: null,
    });
    expect(meta.robots).toEqual({ index: false });
    expect(
      live.blobs.fetches.filter((call) => call.url === CORE_URL).length,
    ).toBeGreaterThanOrEqual(1);
  });

  test('AC-RD-3 a missing detail pack makes the job page unavailable and /out answer 503 while roles still loads', async () => {
    const packUrl = PACK_URLS[0];
    expect(packUrl).toBeDefined();
    const live = installLive({
      blobMutator: (blobs) => {
        blobs.files.delete(packUrl);
      },
    });

    const rolesHtml = await renderRoles(FIXTURE_NOW);
    expect(rolesHtml).toContain('data-row-link');
    expect(rolesHtml).not.toContain(ROLES_ERROR_TITLE);

    const jobHtml = await renderJob('p1');
    expect(jobHtml).toContain('data-job-state="unavailable"');
    expect(jobHtml).not.toContain('data-facts-body');
    expect(jobHtml).not.toContain('/out/p1');
    expect(jobHtml).not.toContain('careers.lumenhealth.example');
    const jobMeta = await jobMetadataForRequest({ idslug: jobSlug('p1') });
    expect(jobMeta.robots).toEqual({ index: false });

    const out = await outGet(
      new Request('http://localhost/out/p1?loc=0', {
        headers: { 'user-agent': BROWSER_UA },
      }),
      { params: Promise.resolve({ id: 'p1' }) },
    );
    expect(out.status).toBe(503);
    expect(out.headers.get('location')).toBeNull();
    expect(out.headers.get('cache-control')).toBe('no-store');
    expect(await out.text()).toBe('Service Unavailable');
    // The missing pack was fetched once for job and once for /out? The job
    // page and /out each attempt the failed pack because failures are not cached.
    expect(live.blobs.fetches.filter((call) => call.url === packUrl).length).toBeGreaterThanOrEqual(1);
  });

  test('AC-RD-1/6 expiry is applied per member per request on the same live instance (no stale-while-revalidate)', async () => {
    const live = installLive();
    const baseline = await (
      await rolesGet(new Request('http://localhost/api/roles'))
    ).json();
    expect(baseline.status).toBe('ready');
    const target = (baseline.rows as Array<{ id: string }>)[0];
    expect(target).toBeDefined();
    const expiresAt = fixtureReceipt(target.id).expires_at;
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.parse(FIXTURE_NOW));

    const afterExpiry = new Date(Date.parse(expiresAt) + 1).toISOString();
    vi.setSystemTime(new Date(afterExpiry));
    const later = await (
      await rolesGet(new Request('http://localhost/api/roles'))
    ).json();
    expect(
      (later.rows as Array<{ id: string }>).some((row) => row.id === target.id),
    ).toBe(false);
    // Same pinned core: fetched once for both requests.
    expect(live.blobs.fetches.filter((call) => call.url === CORE_URL)).toHaveLength(1);
  });

  test('AC-RD-6 Redis failure: the last good pointer keeps serving with per-request expiry; fail-closed switch renders unavailable', async () => {
    const live = installLive();
    const first = await (
      await rolesGet(new Request('http://localhost/api/roles'))
    ).json();
    expect(first.status).toBe('ready');
    expect(live.pointer.reads).toHaveLength(1);

    // Past the 30 s memo, Redis starts failing: the last good pointer is used.
    live.clock.advance(31_000);
    vi.setSystemTime(new Date(Date.parse(FIXTURE_NOW) + 31_000));
    live.pointer.failRead = new Error('redis down');
    const second = await (
      await rolesGet(new Request('http://localhost/api/roles'))
    ).json();
    expect(second.status).toBe('ready');
    expect(second.rows.map((row: { id: string }) => row.id)).toEqual(
      first.rows.map((row: { id: string }) => row.id),
    );
    expect(live.pointer.reads).toHaveLength(2);

    // Advance past the first member's expiry; expiry still applies per request.
    const target = (first.rows as Array<{ id: string }>)[0];
    const expiresAt = fixtureReceipt(target.id).expires_at;
    const afterExpiryMs = Date.parse(expiresAt) + 1;
    live.clock.set(new Date(afterExpiryMs).toISOString());
    vi.setSystemTime(new Date(afterExpiryMs));
    const third = await (
      await rolesGet(new Request('http://localhost/api/roles'))
    ).json();
    expect(
      (third.rows as Array<{ id: string }>).some(
        (row: { id: string }) => row.id === target.id,
      ),
    ).toBe(false);

    // Fail-closed reading: same outage is unavailable, noindex, /out 503.
    resetTestSnapshotSeams();
    const closed = installLive({ keepLastGoodOnRedisFailure: false });
    expect(
      (await (await rolesGet(new Request('http://localhost/api/roles'))).json())
        .status,
    ).toBe('ready');
    closed.clock.advance(31_000);
    closed.pointer.failRead = new Error('redis down');
    const unavailableApi = await (
      await rolesGet(new Request('http://localhost/api/roles'))
    ).json();
    expect(unavailableApi.status).toBe('unavailable');
    expect(unavailableApi.rows).toEqual([]);
    const html = await renderRoles(FIXTURE_NOW);
    expect(html).toContain(ROLES_ERROR_TITLE);
    expect(html).not.toContain('data-row-link');
    const meta = await rolesMetadataForRequest({
      searchParams: {},
      pathname: '/',
      regionBucket: null,
    });
    expect(meta.robots).toEqual({ index: false });
    const out = await outGet(
      new Request('http://localhost/out/p1?loc=0', {
        headers: { 'user-agent': BROWSER_UA },
      }),
      { params: Promise.resolve({ id: 'p1' }) },
    );
    expect(out.status).toBe(503);
  });
});

describe('row W10a: fixture path remains the default (AC-RD-13)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-06-01T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test('with SNAPSHOT_SOURCE unset, requests read the fixture source and its clock, never the wall clock', async () => {
    vi.stubEnv('SNAPSHOT_SOURCE', '');
    const opened = await openRequestSnapshot();
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(opened.source).toBe(FIXTURE_SOURCE);
    const html = await renderRoles(FIXTURE_NOW);
    expect(html).toContain('Senior Product Designer');
    expect(html).not.toContain(ROLES_ERROR_TITLE);
    const out = await outGet(
      new Request('http://localhost/out/p1?loc=0', {
        headers: { 'user-agent': BROWSER_UA },
      }),
      { params: Promise.resolve({ id: 'p1' }) },
    );
    expect(out.status).toBe(302);
    const jobHtml = renderToStaticMarkup(
      await JobPage({
        params: Promise.resolve({ idslug: jobSlug('p1') }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(jobHtml).toContain('/out/p1?loc=0');
  });
});
